// run.ts — the reference interpreter: evaluate one IR value on the CPU from the ops' own definitions. Slow and simple on
// purpose; the CPU code generator and the shaders are both tested against it.
import { EVAL } from './ir.ts';
import type { Ctx, Num, V } from './ir.ts';
export function evalValue(root: V, ctx: Ctx, memo = new Map<V, Num>()): Num {
  const go = (v: V): Num => { let r = memo.get(v); if (r === undefined) { r = EVAL[v.kind]((v as any).args.map(go), (v as any).attrs, ctx); memo.set(v, r); } return r; };
  return go(root);
}
