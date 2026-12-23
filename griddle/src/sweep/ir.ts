// ir.ts — SW, the sweep IR: one step of a simulation as a dataflow graph whose values are whole fields. A field holds one
// value per particle or one per grid cell. An op says how a field is made from others, and carries the arithmetic at one
// particle or cell as a GK kernel (src/lang) in its attribute `body`; the two IRs nest and neither knows the other's ops.
//
//   field                       a field of the state (x, v, …), or one that never changes during a run (solid)
//   scatter(particle fields…)   → cells       every particle adds to its 27 cells; the sum has no order
//   gather(any fields…)         → particles   every particle sums over its 27 cells
//   each(particle fields…)      → particles   one particle at a time
//   cells(cell fields…)         → cells       one cell at a time; may read neighbours of a field, field.at(1, 0, 0)
//   plus(a, b)                  → cells       the sum of two scatters, before anyone has decided how to add them up
//   reduce(field)               → one number  the largest or the total
//
// What WGSL text no longer says and this does: which cells a particle can touch, that a sum's order is free, which fields
// are alive when, and that a value read in the next step is the one written in this.
import { tk } from '@go-go-golems/compiler-toolkit';
import type { AnyValue } from '@go-go-golems/compiler-toolkit';

export type SV = AnyValue;
export type On = 'particle' | 'cell' | 'one';
export type FTy = 'f' | 'v3' | 'm3';
export const lanesOf = (t: FTy): number => (t === 'f' ? 1 : t === 'v3' ? 3 : 9);
const A = { ty: 'str', on: 'str', label: 'str' } as const;
const B = { ...A, body: 'str', names: 'any' } as const;
const show = (v: any) => `${v.kind} ${v.attrs.label}:${v.attrs.ty}${v.args.length ? ` (${v.args.map((a: any, i: number) => `${v.attrs.names?.[i] ?? ''}=${a.ref}`).join(', ')})` : ''}`;
const I: any = tk.ir('sweep').use(tk.frag.cfg);
I.op('field', { attrs: { ...A, key: 'str', still: 'bool' }, format: (v: any) => `field ${v.attrs.key}:${v.attrs.ty} on ${v.attrs.on}s${v.attrs.still ? ', constant' : ''}` });
for (const k of ['scatter', 'gather', 'each', 'cells']) I.op(k, { args: '*', attrs: B, format: show });
I.op('plus', { args: 2, attrs: A, format: show });
I.op('reduce', { args: 1, attrs: { ...A, how: 'str' }, format: show });
I.op('out', { args: '*', attrs: { keys: 'any' }, terminator: true, control: (a: unknown[]) => ({ ret: a }), format: (v: any) => `out ${v.args.map((a: any, i: number) => `${v.attrs.keys[i]}=${a.ref}`).join(', ')}` });
export const SW = I;
export const at = (v: SV): any => (v as any).attrs;
export const args = (v: SV): SV[] => (v as any).args;
/** every op that some output needs, arguments first */
export function order(roots: SV[]): SV[] { const seen = new Set<SV>(), out: SV[] = []; const go = (v: SV) => { if (seen.has(v)) return; seen.add(v); args(v).forEach(go); out.push(v); }; roots.forEach(go); return out; }
/** does a field stay the same for the whole run? Then it is computed once, when its block of the grid is first touched */
export function still(v: SV, memo = new Map<SV, boolean>()): boolean { let r = memo.get(v); if (r === undefined) { r = v.kind === 'field' ? at(v).still : v.kind === 'cells' && args(v).every(a => still(a, memo)); memo.set(v, r!); } return r!; }
