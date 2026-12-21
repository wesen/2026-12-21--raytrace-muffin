// emit.ts — a nest → text. The loops are the same for both targets; a Dialect says how to write a variable, read a cell
// or add to one. Each value is written in the loop its level names, so what does not change inside a loop is outside it.
import { constOf, isConst } from '../lang/ir.ts';
import type { V } from '../lang/ir.ts';
import { LANES } from '../lang/ops.ts';
import { levelOf } from './nest.ts';
import type { Nest } from './nest.ts';

export interface Dialect {
  js: boolean;
  slot: (ix: number) => string;
  /** an input that is not a loop variable: a particle's or a cell's own number, or a grid field at the current cell */
  input: (key: string) => string;
  /** declare the position's first cell, given the three components */
  base: (r: number, pos: string[]) => string[];
  /** declare what the reads and adds of one cell need */
  here: (r: number) => string[];
  add: (field: string, c: number, value: string) => string;
}
const num = (x: number, js: boolean): string => { if (js) return x < 0 ? `(${x})` : String(x); const s = Number.isInteger(x) && Math.abs(x) < 1e15 ? x.toFixed(1) : String(+x.toPrecision(9)); const t = /e/.test(s) && !/\./.test(s) ? s.replace('e', '.0e') : s; return x < 0 ? `(${t})` : t; };
export const AX = ['x', 'y', 'z'] as const;
/** r0.g.vel.1 → r0_g_vel_1 */
export const ident = (key: string) => key.replace(/-/g, 'm').replace(/[^\w]/g, '_').replace(/^_/, 'in_');

export class Printer {
  n: Nest; D: Dialect; roots: V[]; level = new Map<V, number>(); done = new Set<V>(); used = new Set<string>(); values: V[];
  constructor(n: Nest, D: Dialect) {
    this.n = n; this.D = D; this.roots = n.roots(); this.values = n.fn.values().filter((v: any) => v.hasResult);
    for (const v of this.values) { const a = (v as any).args as V[]; this.level.set(v, isConst(v) ? -2 : v.kind === 'slot' ? -1 : v.kind === 'in' ? levelOf((v as any).attrs.key) : Math.max(...a.map(x => this.level.get(x)!))); if (v.kind === 'in') this.used.add((v as any).attrs.key); }
  }
  get let(): string { return this.D.js ? 'const' : 'let'; }
  get var(): string { return this.D.js ? 'let' : 'var'; }
  ref(v: V): string {
    const t = (v as any).attrs;
    if (isConst(v)) { const c = constOf(v); return typeof c === 'boolean' ? String(c) : num(c as number, this.D.js); }
    if (v.kind === 'slot') return this.D.slot(t.ix);
    if (v.kind === 'in') return ident(t.key);
    return `v${(v as any).id}`;
  }
  root(i: number): string { return this.ref(this.roots[i]); }
  text(v: V): string {
    const a = ((v as any).args as V[]).map(x => this.ref(x)), t = (v as any).attrs, js = this.D.js;
    switch (v.kind) {
      case 'and': return `(${a[0]} && ${a[1]})`; case 'or': return `(${a[0]} || ${a[1]})`; case 'not': return `(!${a[0]})`;
      case 'select': return js ? `(${a[0]} ? ${a[1]} : ${a[2]})` : `select(${a[2]}, ${a[1]}, ${a[0]})`;
      case 'vec': return js ? `[${a.join(', ')}]` : `vec3f(${a.join(', ')})`;
      case 'swz': return js ? `${a[0]}[${'xyzw'.indexOf(t.of)}]` : `${a[0]}.${t.of}`;
      case 'noise': return js ? `H.noised(...${a[0]})[0]` : `noised(${a[0]}).x`; case 'noiseg': return js ? `H.noised(...${a[0]}).slice(1)` : `noised(${a[0]}).yzw`; case 'cell': return js ? `H.cell(...${a[0]})` : `cell3(${a[0]})`;
    }
    return LANES[v.kind][js ? 'text' : 'wgsl'](...a);
  }
  /** the values of one level, or only those that `need` depends on */
  section(level: number, need?: V[]): string[] {
    let set: Set<V> | null = null; if (need) { set = new Set(); const go = (v: V) => { if (set!.has(v)) return; set!.add(v); (v as any).args.forEach(go); }; need.forEach(go); }
    const out: string[] = [];
    for (const v of this.values) { if (this.done.has(v) || this.level.get(v) !== level || ['const', 'slot', 'in'].includes(v.kind) || (set && !set.has(v))) continue; this.done.add(v); out.push(`${this.let} v${(v as any).id} = ${this.text(v)};`); }
    return out;
  }
  inputs(test: (key: string) => boolean): string[] { return [...this.used].filter(test).map(k => `${this.let} ${ident(k)} = ${this.D.input(k)};`); }

  /** one particle: load, loop over cells, store */
  particle(store: (writes: { field: string; c: number; value: string }[]) => string[]): string[] {
    const { js } = this.D, { let: L, var: M } = this, loop = (v: string) => (js ? `for (let ${v} = 0; ${v} < 3; ${v}++) {` : `for (var ${v} = 0; ${v} < 3; ${v}++) {`), zero = '0' + (js ? '' : '.0'), f = (x: string) => (js ? x : `f32(${x})`), on = (s: string[]) => s.map(x => '  ' + x);
    const out = [...this.inputs(k => k.startsWith('P.')), ...this.section(0)];
    this.n.rounds.forEach((r, i) => {
      const w = AX.map((_, a) => { const fr = this.root(r.frac[a]), u = (k: number) => num(k, js); return [`${u(0.5)} * (${u(1.5)} - ${fr}) * (${u(1.5)} - ${fr})`, `${u(0.75)} - (${fr} - ${u(1)}) * (${fr} - ${u(1)})`, `${u(0.5)} * (${fr} - ${u(0.5)}) * (${fr} - ${u(0.5)})`]; });
      out.push(...this.D.base(i, r.pos.map(p => this.root(p))));
      AX.forEach((x, a) => out.push(js ? `const W${i}${x} = [${w[a].join(', ')}];` : `var W${i}${x} = array<f32, 3>(${w[a].join(', ')});`));
      r.outer.forEach((_, s) => out.push(`${M} r${i}_S${s} = ${zero};`));
      const enter = (x: string) => [...(this.used.has(`r${i}.w${x}`) ? [`${L} r${i}_w${x} = W${i}${x}[${x}];`] : []), ...(this.used.has(`r${i}.o${x}`) ? [`${L} r${i}_o${x} = ${f(x)};`] : [])];
      const xs = [...enter('x'), ...this.D.here(i), ...this.inputs(k => k.startsWith(`r${i}.g.`)), ...this.section(4 * i + 3), ...r.inner.map((v, k) => `i${i}_${k} += ${this.root(v)};`), ...r.adds.map(a => this.D.add(a.field, a.c, this.root(a.root)))];
      // sections are printed from the inside out here, so take them in the order they are needed
      const ys = [...enter('y'), ...this.section(4 * i + 2), ...r.inner.map((_, k) => `${M} i${i}_${k} = ${zero};`), loop('x'), ...on(xs), '}', ...r.mid.map((m, k) => `m${i}_${k} += ${this.times(m.times, `i${i}_${m.of}`)};`)];
      const zs = [...enter('z'), ...this.section(4 * i + 1), ...r.mid.map((_, k) => `${M} m${i}_${k} = ${zero};`), loop('y'), ...on(ys), '}', ...r.outer.map((m, k) => `r${i}_S${k} += ${this.times(m.times, `m${i}_${m.of}`)};`)];
      out.push(loop('z'), ...on(zs), '}', ...this.section(4 * (i + 1)));
    });
    out.push(...store(this.n.writes.map(w => ({ field: w.field, c: w.c, value: this.root(w.root) }))));
    return out;
  }
  times(root: number, x: string): string { const v = this.roots[root]; return isConst(v) && constOf(v) === 1 ? x : `${this.root(root)} * ${x}`; }
  /** one cell. When every result is one constant under one condition, test it first and skip the rest */
  cell(store: (writes: { field: string; c: number; value: string }[]) => string[]): string[] {
    const head = this.inputs(k => k.startsWith('C.') || k.startsWith('cell')), w = this.n.writes.map(q => ({ ...q, v: this.roots[q.root] })), c0 = w[0].v.kind === 'select' ? (w[0].v as any).arg(0) : null;
    if (c0 && w.every(q => q.v.kind === 'select' && (q.v as any).arg(0) === c0 && isConst((q.v as any).arg(1)))) {
      const pre = this.section(0, [c0]); w.forEach(q => this.done.add(q.v)); // printed as the branch
      const body = this.section(0, w.map(q => (q.v as any).arg(2)));
      return [...head, ...pre, `if (${this.ref(c0)}) {`, ...store(w.map(q => ({ field: q.field, c: q.c, value: this.ref((q.v as any).arg(1)) }))).map(x => '  ' + x), '} else {', ...[...body, ...store(w.map(q => ({ field: q.field, c: q.c, value: this.ref((q.v as any).arg(2)) })))].map(x => '  ' + x), '}'];
    }
    return [...head, ...this.section(0), ...store(w.map(q => ({ field: q.field, c: q.c, value: this.ref(q.v) })))];
  }
}
