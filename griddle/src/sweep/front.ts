// front.ts — a step written in JavaScript → SW. The step function runs once, as ordinary JavaScript: scatter, gather, each
// and cells record an op and return a handle to the field it makes. The lambdas they receive are compiled by the same
// front end as a scene's lambdas, so captured numbers become data, and a user's lambda (a viscosity, a force) called
// inside one is inlined there.
import { GK } from '../lang/ir.ts';
import type { Num, V } from '../lang/ir.ts';
import { KernelBuilder } from '../lang/front.ts';
import type { Path, Val } from '../lang/front.ts';
import { BUILTIN, FIELD } from '../lang/builtins.ts';
import { lambdaOf } from '../lang/instrument.ts';
import { vecTy } from '../lang/ops.ts';
import { pipeline } from '../lang/passes.ts';
import { Griddled } from '../problem.ts';
import { SW } from './ir.ts';
import type { FTy, On, SV } from './ir.ts';

/** a number the step captured: one table for the whole program, so that merged kernels can share it */
export interface Param { key: string; name: string; value: Num }
export class Field { v: SV; ty: FTy; on: On; label: string; constructor(v: SV, ty: FTy, on: On, label: string) { this.v = v; this.ty = ty; this.on = on; this.label = label; } }
/** `place` marks the particles' position, in cells: scatter and gather use it to find a particle's 27 cells */
export interface StateSpec { [key: string]: { ty: FTy; on: On; still?: boolean; place?: boolean; /** values it can have; range.ts checks that the step keeps to it */ range?: [number, number] } }
export interface Sweep { mod: any; fn: any; bodies: any; params: Param[]; state: StateSpec; before: string }

class BodyBuilder extends KernelBuilder {
  params: Param[]; seen = new Map<number, V>();
  constructor(b: any, params: Param[]) { super(b); this.params = params; }
  slot(value: Num, path: Path, name: string): V {
    let key = `${this.frame?.lambda.module.name}:${JSON.stringify(path)}`;
    // two variables of one name in different scopes: keep them apart
    while (this.params.some(p => p.key === key && JSON.stringify(p.value) !== JSON.stringify(value))) key += "'";
    let ix = this.params.findIndex(p => p.key === key);
    if (ix < 0) ix = this.params.push({ key, name, value }) - 1;
    let v = this.seen.get(ix);
    if (!v) { v = this.b.slot({ ix, ty: vecTy(Array.isArray(value) ? value.length : 1) }); this.seen.set(ix, v!); }
    return v!;
  }
}
let now: { b: any; bodies: any; params: Param[]; count: number; place: SV } | null = null;
const MAT = ['0', '1', '2'];
/** the inputs a body has besides the fields it asked for */
const OWN: Record<string, string[]> = { scatter: ['w', 'd'], gather: ['w', 'd'], each: [], cells: ['cell'] };

function op(kind: string, fields: Record<string, Field>, f: Function, label?: string): Field {
  if (!now) throw new Error(`${kind} is only available while a step is being compiled`);
  const names = Object.keys(fields), l = lambdaOf(f), here = now;
  for (const [k, x] of Object.entries(fields)) {
    const want = kind === 'scatter' || kind === 'each' ? 'particle' : kind === 'cells' ? 'cell' : null;
    if (!(x instanceof Field)) throw new Griddled({ code: 'not-a-field', message: `${kind}: ${k} is not a field` });
    if (want && x.on !== want) throw new Griddled({ code: 'wrong-domain', message: `${kind} reads one ${want} at a time, and ${k} has one value per ${x.on}`, hint: x.on === 'cell' ? 'gather it first' : 'scatter it first' });
    if (OWN[kind].includes(k)) throw new Griddled({ code: 'taken', message: `${kind} already gives its function a value called ${k}` });
  }
  const id = `b${here.count++}`; let ty: FTy = 'f';
  here.bodies.fn(id, [], (b: any) => {
    const kb = new BodyBuilder(b, here.params), rec: Record<string, Val> = {};
    for (const [k, x] of Object.entries(fields)) { rec[k] = x.ty === 'm3' ? { mat: MAT.map(i => kb.input(`${k}.${i}`, 'v3')) } : { v: kb.input(k, x.ty) }; if (kind === 'cells') kb.stencils.add(k); }
    if (kind === 'scatter' || kind === 'gather') { rec.w = { v: kb.input('w', 'f') }; rec.d = { v: kb.input('d', 'v3') }; }
    if (kind === 'cells') rec.cell = { v: kb.input('cell', 'v3') };
    const { r } = kb.open(f, [{ rec }], []);
    if ('mat' in r) { ty = 'm3'; b.out(...r.mat); return; }
    kb.frame = { ret: null, lambda: l!, path: [] };
    const v = kb.val(r, l!.node.body); ty = (v as any).attrs.ty;
    if (ty !== 'f' && ty !== 'v3') kb.fail(l!.node.body, 'result', 'a field holds a number, a vector of 3 or a 3 x 3 matrix');
    b.out(v);
  });
  const on: On = kind === 'scatter' || kind === 'cells' ? 'cell' : 'particle', lab = label ?? id;
  if (l) here.b.loc(`${l.module.name}:${l.node.loc.start.line}:${l.node.loc.start.column + 1}`, lab);
  const near = kind === 'scatter' || kind === 'gather';
  return new Field(here.b[kind](...(near ? [here.place] : []), ...names.map(n => fields[n].v), { ty, on, label: lab, body: id, names: near ? ['@', ...names] : names }), ty, on, lab);
}
const mark = <F extends Function>(name: string, f: F): F => Object.assign(f, { [BUILTIN]: name });
const host = (name: string) => mark(name, () => { throw new Error(`${name} works inside the functions given to scatter, gather, each and cells`); });
/** what `import … from "griddle/sweep"` provides */
export const SWEEP = {
  ...FIELD, transpose: host('transpose'), trace: host('trace'), outer: host('outer'), diagonal: host('diagonal'), cross: host('cross'),
  scatter: (fields: Record<string, Field>, f: Function, label?: string) => op('scatter', fields, f, label),
  gather: (fields: Record<string, Field>, f: Function, label?: string) => op('gather', fields, f, label),
  each: (fields: Record<string, Field>, f: Function, label?: string) => op('each', fields, f, label),
  cells: (fields: Record<string, Field>, f: Function, label?: string) => op('cells', fields, f, label),
  /** two contributions to one grid field */
  plus: (a: Field, b: Field, label = `${a.label}+${b.label}`) => { if (a.on !== 'cell' || b.on !== 'cell' || a.ty !== b.ty) throw new Griddled({ code: 'wrong-domain', message: 'plus adds two grid fields of one type' }); return new Field(now!.b.plus(a.v, b.v, { ty: a.ty, on: 'cell', label }), a.ty, 'cell', label); },
  largest: (a: Field, label = `largest ${a.label}`) => new Field(now!.b.reduce(a.v, { ty: 'f', on: 'one', label, how: 'max' }), 'f', 'one', label),
};
/** run `step(state, …given)` and record what it does */
export function sweep(state: StateSpec, cell: number, step: (s: Record<string, Field>) => Record<string, Field>): Sweep {
  const mod = (SW as any).module(), bodies = (GK as any).module(), params: Param[] = [{ key: '@h', name: 'cell size', value: cell }];
  mod.fn('step', [], (b: any) => {
    try {
      const s = Object.fromEntries(Object.entries(state).map(([key, q]) => [key, new Field(b.field({ key, ty: q.ty, on: q.on, still: !!q.still, label: key }), q.ty, q.on, key)]));
      now = { b, bodies, params, count: 0, place: s[Object.keys(state).find(k => state[k].place)!].v };
      const r = step(s), keys = Object.keys(r);
      for (const k of keys) if (state[k] && (state[k].ty !== r[k].ty || state[k].on !== r[k].on)) throw new Griddled({ code: 'state-type', message: `the next ${k} is ${r[k].ty} per ${r[k].on}, but ${k} is ${state[k].ty} per ${state[k].on}` });
      b.out(...keys.map(k => r[k].v), { keys });
    } finally { now = null; }
  });
  bodies.apply(pipeline);
  return { mod, fn: mod.fn('step'), bodies, params, state, before: String(mod.fn('step')) };
}
