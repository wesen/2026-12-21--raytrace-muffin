// ir.ts — GK, the kernel IR, defined on @go-go-golems/compiler-toolkit. A kernel is one block: the front end unrolls
// loops and turns branches into select, so it is a dataflow graph from its inputs to its outputs.
//
// Every value carries its type in the attribute `ty`. Three ops read something from outside:
//   in      a per-point input: the position p, the surface normal, a liquid's age
//   slot    a number the scene's JavaScript computed and the lambda captured; it lives in a buffer, not in the code
//   const   a number written in the lambda itself, or one the front end had to freeze (a loop bound)
import { tk } from '@go-go-golems/compiler-toolkit';
import type { AnyValue } from '@go-go-golems/compiler-toolkit';
import { LANES, cell, chart3, noised, noisehv, size } from './ops.ts';
import type { Ty } from './ops.ts';

export type V = AnyValue;
export type Num = number | boolean | number[];
/** what the reference interpreter reads */
export interface Ctx { in: Record<string, Num>; slots: Num[] }

/** apply a scalar function component by component; a scalar argument is repeated */
export function lanes(f: (...a: number[]) => number | boolean, a: Num[]): Num {
  const n = Math.max(...a.map(x => (Array.isArray(x) ? x.length : 1)));
  if (a.every(x => !Array.isArray(x))) return f(...(a as number[]));
  return Array.from({ length: n }, (_, i) => f(...a.map(x => (Array.isArray(x) ? x[i] : (x as number)))) as number);
}
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
const T = { ty: 'str' as const };

/** each op's meaning, by name (the published toolkit, 0.2.0, has no way to ask an IR for an op's spec) */
export const EVAL: Record<string, (a: any[], attrs: any, c: any) => Num> = {};
const G: any = tk.ir('gk').use(tk.frag.cfg);
const add = (name: string, spec: any) => { if (spec.eval) EVAL[name] = spec.eval; G.op(name, spec); return ir; };
const ir = { op: add };

ir
  .op('const', { attrs: { value: 'any', ty: 'str' }, eval: (_: any, { value }: any) => value, format: (v: any) => `const ${JSON.stringify(v.attrs.value)}` })
  .op('in', { attrs: { key: 'str', ty: 'str' }, eval: (_: any, { key }: any, c: Ctx) => c.in[key], format: (v: any) => `in ${v.attrs.key}:${v.attrs.ty}` })
  .op('slot', { attrs: { ix: 'int', ty: 'str' }, eval: (_: any, { ix }: any, c: Ctx) => c.slots[ix], format: (v: any) => `slot ${v.attrs.ix}:${v.attrs.ty}` })
  .op('and', { args: 2, attrs: T, eval: ([a, b]: any) => a && b })
  .op('or', { args: 2, attrs: T, eval: ([a, b]: any) => a || b })
  .op('not', { args: 1, attrs: T, eval: ([a]: any) => !a })
  .op('select', { args: 3, attrs: T, eval: ([c, a, b]: any) => (c ? a : b) })
  .op('vec', { args: '*', attrs: T, eval: (a: any) => a.slice() })
  .op('splat', { args: 1, attrs: T, eval: ([a]: any, { ty }: any) => new Array(size(ty)).fill(a) })
  .op('swz', { args: 1, attrs: { of: 'str', ty: 'str' }, eval: ([a]: any, { of }: any) => (of.length === 1 ? a['xyzw'.indexOf(of)] : [...of].map(c => a['xyzw'.indexOf(c)])), format: (v: any) => `${v.arg(0).ref}.${v.attrs.of}` })
  .op('dot', { args: 2, attrs: T, eval: ([a, b]: any) => dot(a, b) })
  .op('cross', { args: 2, attrs: T, eval: ([a, b]: any) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] })
  .op('length', { args: 1, attrs: T, eval: ([a]: any) => Math.hypot(...a) })
  .op('noise', { args: 1, attrs: T, eval: ([p]: any) => noised(p[0], p[1], p[2])[0] })
  .op('noiseg', { args: 1, attrs: T, eval: ([p]: any) => noised(p[0], p[1], p[2]).slice(1) })
  .op('noisehv', { args: 2, attrs: T, eval: ([p, q]: any) => noisehv(p[0], p[1], p[2], q) })
  .op('cell', { args: 1, attrs: T, eval: ([p]: any) => cell(p[0], p[1], p[2]) })
  .op('chart', { args: 3, attrs: T, eval: ([g, x, y]: any) => chart3(g, x, y)[0] })
  .op('chartg', { args: 3, attrs: T, eval: ([g, x, y]: any) => chart3(g, x, y).slice(1) })
  // bound(x, q): x itself, plus the promise that x changes no faster than `lip` times q does. Only bounds.ts reads it;
  // the printers drop it. test/lang.test.ts checks every promise the standard library makes by sampling.
  .op('bound', { args: 2, attrs: { lip: 'num', ty: 'str' }, eval: ([a]: any) => a })
  .op('out', { args: '*', terminator: true, control: (a: unknown[]) => ({ ret: a }) });
for (const [name, l] of Object.entries(LANES)) ir.op(name, { args: l.n, attrs: T, eval: (a: any) => lanes(l.js, a) });
export const GK = G;

export const tyOf = (v: V): Ty => (v as any).attrs.ty;
export const isConst = (v: V): boolean => v.kind === 'const';
export const constOf = (v: V): Num => (v as any).attrs.value;

/** where a value came from in the source: its own position, or the first one among the values it was made from */
export function locOf(v: V, seen = new Set<V>()): { where: string; text: string } | null {
  if ((v as any).loc) return (v as any).loc;
  if (seen.has(v)) return null;
  seen.add(v);
  for (const o of (v as any).origin()) { const l = locOf(o, seen); if (l) return l; }
  return null;
}
