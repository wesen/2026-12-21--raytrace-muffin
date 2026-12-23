// program.ts — from a tree of the scene (a shape, a matter) to finished code, through a cache.
//
//   tree ──signature──► template cache ──hit──► read the slot values again from the tree        (microseconds)
//                            └──────────miss──► front end → passes → rate split → print, once   (milliseconds)
//
// The signature is the tree with every number replaced by "#". Two pancakes of different sizes have one signature, and so
// do the scenes before and after a knob moved. Only a change of structure reaches the compiler, and only new code text
// reaches the GPU driver.
import { GK, tyOf } from './ir.ts';
import { COST, LANES, size } from './ops.ts';
import type { Num, V } from './ir.ts';
import { KernelBuilder } from './front.ts';
import type { Path, Slot, Val } from './front.ts';
import { parseColor, builtinName } from './builtins.ts';
import { lambdaOf } from './instrument.ts';
import { pipeline } from './passes.ts';
import { along, gradient } from './grad.ts';
import { splitRates, slotValues } from './rate.ts';
import type { OutSlot } from './rate.ts';
import { jsFunction, layout, wgslBody } from './print.ts';
import { bounds } from './bounds.ts';
import type { Bound } from './bounds.ts';

export interface Program {
  key: string;
  label: string;
  slots: OutSlot[];
  given: Slot[];
  at: number[];
  /** which of its numbers are ids of charts: assemble.ts replaces them by where the chart lies in the buffer */
  charts: number[];
  floats: number;
  roots: V[];
  code: { lines: string[]; out: string[]; map: { line: number; v: V }[] };
  /** hash of the finished code: programs with one id share a GPU function */
  id: string;
  before: string;
  after: string;
  stats: { built: number; kept: number; hoisted: number; ms: number; /** estimated cost of each root, in additions (see COST) */ cost: number[] };
  js: () => (x: number, y: number, z: number, S: ArrayLike<number>) => number;
}
export interface Instance { program: Program; values: Num[]; data: Float32Array }
export type Emit = (kb: KernelBuilder) => V[];

const CACHE = new Map<string, { program: Program; frozen: { path: Path; value: unknown }[] }[]>();
export const cacheStats = { hits: 0, misses: 0, reset() { this.hits = 0; this.misses = 0; } };

export function hash(s: string): string { let a = 0x811c9dc5, b = 0x1000193; for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x01000193); b = Math.imul(b + s.charCodeAt(i), 0x85ebca6b) ^ (b >>> 13); } return (a >>> 0).toString(36) + (b >>> 0).toString(36); }

/** the shape of a value: what the compiler would do with it, without its numbers */
export function signature(x: unknown, depth = 0): string {
  if (typeof x === 'number') return '#';
  if (typeof x === 'string') return x.startsWith('#') ? '#3' : JSON.stringify(x);
  if (typeof x === 'boolean') return String(x);
  if (x === undefined || x === null) return '-';
  if (typeof x === 'function') {
    const b = builtinName(x); if (b) return b;
    const l = lambdaOf(x); if (!l) return 'fn';
    if (depth > 8) return '…';
    const c = l.captures(), n = l.node, text = l.module.source.slice(n.start, n.end);
    return `λ${hash(text)}@${l.module.name}:${n.loc.start.line}:${n.loc.start.column}{${Object.keys(c).map(k => { let v: unknown; try { v = c[k]; } catch { return `${k}!`; } return `${k}:${signature(v, depth + 1)}`; }).join(',')}}`;
  }
  if (Array.isArray(x)) return x.every(v => typeof v === 'number') ? `#${x.length}` : `[${x.map(v => signature(v, depth + 1)).join(',')}]`;
  const o = x as any;
  if (o.signature) return o.signature();
  if (Object.getPrototypeOf(o) === Object.prototype) return `{${Object.keys(o).map(k => `${k}:${signature(o[k], depth + 1)}`).join(',')}}`;
  return 'obj';
}
export function read(root: any, path: Path): unknown {
  let x = root;
  for (const p of path) x = typeof p === 'object' ? lambdaOf(x)!.captures()[p.cap] : x[p];
  return x;
}
/** an estimate of what one evaluation costs. A noise and its gradient at one point are one walk */
export function costOf(root: V): number {
  const seen = new Set<V>(), walks = new Set<V>(); let sum = 0;
  const go = (v: V) => { if (seen.has(v)) return; seen.add(v); (v as any).args.forEach(go); if (v.kind === 'noise' || v.kind === 'noiseg') { const p = (v as any).arg(0); if (walks.has(p)) return; walks.add(p); } sum += (COST[v.kind] ?? 1) * (v.kind in LANES ? size(tyOf(v)) : 1); };
  go(root); return sum;
}
const asNum = (x: unknown): Num => (typeof x === 'string' ? parseColor(x) : (x as Num));

export function compile(root: object, kind: string, label: string, emit: Emit): Instance {
  const key = `${kind}|${signature(root)}`;
  const known = CACHE.get(key)?.find(e => e.frozen.every(f => read(root, f.path) === f.value));
  let program = known?.program;
  if (program) cacheStats.hits++;
  else {
    cacheStats.misses++;
    const t0 = performance.now();
    let kb!: KernelBuilder;
    const mod = (GK as any).module();
    mod.fn('kernel', [], (b: any) => { kb = new KernelBuilder(b); b.out(...emit(kb)); });
    const built = mod.fn('kernel').values().length, before = String(mod.fn('kernel'));
    mod.apply(pipeline);
    const original = mod.clone();
    const { slots, hoisted } = splitRates(mod.fn('kernel'), original.fn('kernel'));
    mod.apply(pipeline);
    const fn = mod.fn('kernel'), roots = [...fn.entry.terminator.args] as V[];
    const { at, floats } = layout(slots.map(s => s.ty));
    const code = wgslBody(roots, at, { p: 'p', n: 'n', age: 'age', u: 'u' });
    const isChart = (v: any) => v.kind === 'slot' && kb.slots[v.attrs.ix].path.length > 1 && kb.slots[v.attrs.ix].path.at(-1) === 'id';
    let js: any;
    program = {
      key, label, slots, given: kb.slots, at, floats, charts: slots.flatMap((q, i) => (isChart(q.from) ? [at[i]] : [])), roots, code,
      id: hash(code.lines.join('\n') + '|' + code.out.join('|')),
      before, after: String(fn),
      stats: { built, kept: fn.values().length, hoisted, ms: performance.now() - t0, cost: roots.map(costOf) },
      js: () => (js ??= jsFunction(roots[0], at)),
    };
    const list = CACHE.get(key) ?? []; list.push({ program, frozen: kb.frozen }); CACHE.set(key, list);
    if (CACHE.size > 2000) CACHE.delete(CACHE.keys().next().value!);
  }
  const given = program.given.map(s => asNum(read(root, s.path)));
  const values = slotValues(program.slots, given);
  const data = new Float32Array(program.floats);
  values.forEach((v, i) => (Array.isArray(v) ? data.set(v, program!.at[i]) : (data[program!.at[i]] = +v)));
  return { program, values, data };
}
export const boundsOf = (i: Instance, p: [number[], number[]], note?: (code: string, v: V) => void): Bound[] => bounds(i.program.roots, { p, slots: i.values }, note);

/** a distance program with its gradient: outputs [distance, dx, dy, dz] as one v4, or the distance alone when it has none */
export function withGradient(kb: KernelBuilder, d: V): V[] {
  const g = gradient(kb.b, d);
  return g ? [d, g] : [d];
}
/** distance, gradient, and the gradient's change along the input `u` (the Hessian times u): three roots, or fewer when the
 *  distance has no gradient. Print the third with wgslBody([roots[2]], at, { p: 'p', u: 'u' }) */
export function withCurvature(kb: KernelBuilder, d: V): V[] {
  const g = gradient(kb.b, d); if (!g) return [d];
  return [d, g, along(kb.b, g, kb.input('u', 'v3')) ?? kb.k([0, 0, 0])];
}
export type { Path, Val };
