// passes.ts — the optimiser. Kernels compute approximate f32 numbers, so unlike ctk-fx these rules may ignore -0 and
// the last bit; they may not change a value by more than rounding. Written with the toolkit's passes and rules, so every
// value keeps a history (which rule made it, from what) that the workbench shows.
import { tk } from '@go-go-golems/compiler-toolkit';
import { EVAL, GK, constOf, isConst, tyOf } from './ir.ts';
import type { V } from './ir.ts';
import { size } from './ops.ts';

const all = (v: V, x: number): boolean => { const c = isConst(v) ? constOf(v) : null; return Array.isArray(c) ? c.every(y => y === x) : c === x; };

export const fold = tk.pass('fold').each((v: any) => {
  if (!v.hasResult || !v.args.length || v.kind === 'bound' || !v.args.every(isConst)) return;
  const value = EVAL[v.kind](v.args.map(constOf), v.attrs, null), ty = v.attrs.ty;
  v.replaceWith((b: any) => b.const({ value, ty }));
});

const rules = (tk as any).rules('identities', GK)
  .rule('add-0').match('add(x, k)').when(({ k }: any) => all(k, 0)).to(({ x }: any) => x)
  .rule('0-add').match('add(k, x)').when(({ k }: any) => all(k, 0)).to(({ x }: any) => x)
  .rule('sub-0').match('sub(x, k)').when(({ k }: any) => all(k, 0)).to(({ x }: any) => x)
  .rule('mul-1').match('mul(x, k)').when(({ k }: any) => all(k, 1)).to(({ x }: any) => x)
  .rule('1-mul').match('mul(k, x)').when(({ k }: any) => all(k, 1)).to(({ x }: any) => x)
  .rule('mul-0').match('mul(x, k)').when(({ k }: any) => all(k, 0)).to(({ k }: any) => k)
  .rule('0-mul').match('mul(k, x)').when(({ k }: any) => all(k, 0)).to(({ k }: any) => k)
  .rule('div-1').match('div(x, k)').when(({ k }: any) => all(k, 1)).to(({ x }: any) => x)
  .rule('neg-neg').match('neg(neg(x))').to(({ x }: any) => x)
  .rule('sub-neg').match('sub(x, neg(y))').to(({ x, y }: any, b: any) => b.add(x, y, { ty: tyOf(x) }))
  .rule('add-neg').match('add(x, neg(y))').to(({ x, y }: any, b: any) => b.sub(x, y, { ty: tyOf(x) }))
  .rule('select-same').match('select(c, x, x)').to(({ x }: any) => x)
  .rule('select-known').match('select(k, x, y)').when(({ k }: any) => isConst(k)).to(({ k, x, y }: any) => (constOf(k) ? x : y))
  .rule('select-not').match('select(not(c), x, y)').to(({ c, x, y }: any, b: any) => b.select(c, y, x, { ty: tyOf(x) }))
  .rule('max-same').match('max(x, x)').to(({ x }: any) => x);
export const simplify = tk.pass('simplify').rules(rules);

// one component of a vector that was just put together is that component
export const project = tk.pass('project').each((v: any) => {
  if (v.kind !== 'swz' || v.attrs.of.length !== 1) return;
  const a = v.arg(0);
  if (a.kind === 'splat') v.replaceWith(a.arg(0)); else if (a.kind === 'vec') v.replaceWith(a.arg('xyzw'.indexOf(v.attrs.of)));
});

// a division by a slot costs more than a multiplication, and its reciprocal can be computed once per object
export const reciprocal = tk.pass('reciprocal').each((v: any) => {
  if (v.kind !== 'div') return;
  const d = v.arg(1), from = d.kind === 'splat' ? d.arg(0) : d;
  if (isConst(v.arg(0)) || !(isConst(from) || from.kind === 'slot')) return;
  const ty = tyOf(v);
  v.replaceWith((b: any) => {
    const one = b.const({ value: size(tyOf(from)) === 1 ? 1 : new Array(size(tyOf(from))).fill(1), ty: tyOf(from) });
    const r = b.div(one, from, { ty: tyOf(from) });
    return b.mul(v.arg(0), d.kind === 'splat' ? b.splat(r, { ty }) : r, { ty });
  });
});

export const cse = tk.pass('cse').run((fn: any) => {
  const seen = new Map<string, V>();
  for (const v of fn.values()) {
    if (v.erased || !v.hasResult) continue;
    const key = `${v.kind}|${JSON.stringify(v.attrs)}|${v.args.map((a: any) => a.id).join(',')}`;
    const got = seen.get(key);
    if (got) v.replaceWith(got); else seen.set(key, v);
  }
});
export const pipeline = tk.fixpoint(tk.seq(fold, simplify, project, reciprocal, cse, (tk as any).std.dce), { max: 24 });
