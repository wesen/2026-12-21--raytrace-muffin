// rate.ts — move work to where it is cheapest. A value that depends only on slots is the same for every point of an
// object, so it is computed once on the CPU, when the object is packed, and the shader reads the answer. The slots are
// then renumbered in the order the code uses them, which makes two objects that differ only in their numbers print the
// same code and share one GPU function.
import { evalValue } from './run.ts';
import { tyOf } from './ir.ts';
import type { Num, V } from './ir.ts';
import type { Ty } from './ops.ts';

/** a slot of the finished code: a value of the scene, or something computed from several of them */
export interface OutSlot { ty: Ty; from: V }

export function splitRates(fn: any, clone: any): { slots: OutSlot[]; hoisted: number } {
  const rate = new Map<V, number>();
  const rateOf = (v: V): number => { let r = rate.get(v); if (r === undefined) { r = v.kind === 'const' ? 0 : v.kind === 'slot' ? 1 : v.kind === 'in' ? 2 : Math.max(0, ...(v as any).args.map(rateOf)); rate.set(v, r!); } return r!; };
  const values = [...fn.values()], twin = new Map<number, V>([...clone.values()].map((v: any) => [v.id, v]));
  for (const v of values) rateOf(v);
  const slots: OutSlot[] = [], by = new Map<V, number>();
  let hoisted = 0;
  const edges: { user: any; i: number; v: V }[] = [];
  for (const u of values) if (!u.hasResult || rateOf(u) === 2) u.args.forEach((a: V, i: number) => { if (rateOf(a) === 1) edges.push({ user: u, i, v: a }); });
  for (const { v } of edges) if (!by.has(v)) { by.set(v, slots.length); slots.push({ ty: tyOf(v), from: twin.get((v as any).id)! }); if (v.kind !== 'slot') hoisted++; }
  for (const [v, ix] of by) (v as any).replaceWith((b: any) => b.slot({ ix, ty: tyOf(v) }));
  return { slots, hoisted };
}
/** the numbers to upload for one object */
export function slotValues(slots: OutSlot[], given: Num[]): Num[] {
  const memo = new Map<V, Num>();
  return slots.map(s => evalValue(s.from, { in: {}, slots: given }, memo));
}
