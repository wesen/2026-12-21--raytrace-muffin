// grad.ts — derivatives of a kernel with respect to the point p, by forward mode on the IR. A scalar's derivative is one
// v3 (d/dx, d/dy, d/dz); a vector's is one v3 per component. The renderer uses it for exact surface normals: one
// combined evaluation instead of the four or six a finite difference needs, and no step size to tune against thin
// features. bounds.ts gives the matching upper bound on its length.
import { constOf, isConst, tyOf } from './ir.ts';
import type { V } from './ir.ts';
import { size } from './ops.ts';

/** null: the value does not depend on p. 'none': it does, but has no useful derivative (random cells) */
type D = V[] | null;
export class NoGradient extends Error { op: string; constructor(op: string) { super(`${op} has no derivative`); this.op = op; } }

/** append to `b` the values computing d(root)/dp; returns a v3 value, or null when root does not depend on p */
export const gradient = (b: any, root: V): V | null => tangents(b, root, null)?.[0] ?? null;
/** how the vector `root` changes when p moves along u: with a gradient as the root, the Hessian times u. One tangent, so it
 *  costs about as much as evaluating the root twice, where the whole Hessian would cost six times that */
export function along(b: any, root: V, u: V): V | null {
  const d = tangents(b, root, u); return d && (d.length === 1 ? d[0] : b.vec(...d, { ty: tyOf(root) }));
}
/** forward mode. Without u, p's tangent is the identity and derivatives are v3; with u it is u and they are numbers */
function tangents(b: any, root: V, u: V | null): D {
  const memo = new Map<V, D>();
  const F = { ty: 'f' }, V3 = { ty: u ? 'f' : 'v3' };
  const k = (x: number) => b.const({ value: x, ty: 'f' });
  const s3 = (x: V) => (u ? x : b.splat(x, V3));
  const scale = (d: V, x: V): V => b.mul(d, s3(x), V3);
  const plus = (a: V | null, c: V | null): V | null => (!a ? c : !c ? a : b.add(a, c, V3));
  const comp = (v: V, i: number): V => (tyOf(v) === 'f' ? v : isConst(v) ? k((constOf(v) as number[])[i]) : b.swz(v, { of: 'xyzw'[i], ty: 'f' }));
  const at = (d: D, i: number): V | null => (!d ? null : d[Math.min(i, d.length - 1)]);
  const zero = () => (u ? k(0) : b.const({ value: [0, 0, 0], ty: 'v3' }));
  /** per component: f(i) gives that component's derivative */
  const each = (v: V, f: (i: number) => V | null): D => { const r = Array.from({ length: size(tyOf(v)) }, (_, i) => f(i)); return r.every(x => !x) ? null : r.map(x => x ?? zero()); };

  const d = (v: V): D => {
    if (memo.has(v)) return memo.get(v)!;
    const r = rule(v); memo.set(v, r); return r;
  };
  const rule = (v: V): D => {
    const a = (v as any).args as V[], [x, y, z] = a;
    switch (v.kind) {
      case 'const': case 'slot': return null;
      case 'in': return (v as any).attrs.key === 'p' ? [0, 1, 2].map(i => (u ? comp(u, i) : b.const({ value: [0, 1, 2].map(j => +(i === j)), ty: 'v3' }))) : null;
      case 'bound': return d(x);
      // a condition is constant except where it flips: the arms carry the derivative
      case 'lt': case 'le': case 'gt': case 'ge': case 'eq': case 'ne': case 'and': case 'or': case 'not': return null;
    }
    const ds = a.map(d);
    if (ds.every(q => !q)) return null;
    const [dx, dy, dz] = ds;
    const c = comp;
    switch (v.kind) {
      case 'add': return each(v, i => plus(at(dx, i), at(dy, i)));
      case 'sub': return each(v, i => plus(at(dx, i), at(dy, i) && b.neg(at(dy, i), V3)));
      case 'neg': return each(v, i => at(dx, i) && b.neg(at(dx, i), V3));
      case 'mul': return each(v, i => plus(at(dx, i) && scale(at(dx, i)!, c(y, i)), at(dy, i) && scale(at(dy, i)!, c(x, i))));
      case 'div': return each(v, i => plus(at(dx, i) && scale(at(dx, i)!, b.div(k(1), c(y, i), F)), at(dy, i) && scale(at(dy, i)!, b.neg(b.div(c(x, i), b.mul(c(y, i), c(y, i), F), F), F))));
      case 'min': case 'max': return each(v, i => b.select(b[v.kind === 'min' ? 'lt' : 'gt'](c(x, i), c(y, i), { ty: 'b' }), at(dx, i) ?? zero(), at(dy, i) ?? zero(), V3));
      case 'abs': return each(v, i => scale(at(dx, i)!, b.sign(c(x, i), F)));
      case 'sqrt': return each(v, i => scale(at(dx, i)!, b.div(k(0.5), b.max(c(v, i), k(1e-9), F), F)));
      case 'sin': return each(v, i => scale(at(dx, i)!, b.cos(c(x, i), F)));
      case 'cos': return each(v, i => scale(at(dx, i)!, b.neg(b.sin(c(x, i), F), F)));
      case 'tan': return each(v, i => scale(at(dx, i)!, b.add(k(1), b.mul(c(v, i), c(v, i), F), F)));
      case 'asin': case 'acos': return each(v, i => { const q = b.div(k(v.kind === 'asin' ? 1 : -1), b.sqrt(b.max(b.sub(k(1), b.mul(c(x, i), c(x, i), F), F), k(1e-9), F), F), F); return scale(at(dx, i)!, q); });
      case 'atan': return each(v, i => scale(at(dx, i)!, b.div(k(1), b.add(k(1), b.mul(c(x, i), c(x, i), F), F), F)));
      case 'exp': return each(v, i => scale(at(dx, i)!, c(v, i)));
      case 'log': return each(v, i => scale(at(dx, i)!, b.div(k(1), c(x, i), F)));
      case 'atan2': return each(v, i => { const n = b.max(b.add(b.mul(c(x, i), c(x, i), F), b.mul(c(y, i), c(y, i), F), F), k(1e-12), F); return plus(at(dx, i) && scale(at(dx, i)!, b.div(c(y, i), n, F)), at(dy, i) && scale(at(dy, i)!, b.neg(b.div(c(x, i), n, F), F))); });
      case 'pow': {
        if (dy) throw new NoGradient('pow with a varying exponent');
        return each(v, i => scale(at(dx, i)!, b.mul(c(y, i), b.pow(b.max(c(x, i), k(1e-9), F), b.sub(c(y, i), k(1), F), F), F)));
      }
      case 'fract': case 'rem': if (v.kind === 'rem' && dy) throw new NoGradient('% by a varying number'); return dx;
      case 'floor': case 'ceil': case 'trunc': case 'sign': return null;
      case 'mix': return each(v, i => plus(plus(at(dx, i) && scale(at(dx, i)!, b.sub(k(1), c(z, i), F)), at(dy, i) && scale(at(dy, i)!, c(z, i))), at(dz, i) && scale(at(dz, i)!, b.sub(c(y, i), c(x, i), F))));
      case 'smoothstep': {
        if (dx || dy) throw new NoGradient('smoothstep with moving edges');
        return each(v, i => { const w = b.sub(c(y, i), c(x, i), F), t = b.min(b.max(b.div(b.sub(c(z, i), c(x, i), F), w, F), k(0), F), k(1), F); return scale(at(dz, i)!, b.div(b.mul(k(6), b.mul(t, b.sub(k(1), t, F), F), F), w, F)); });
      }
      case 'select': return each(v, i => b.select(x, at(dy, i) ?? zero(), at(dz, i) ?? zero(), V3));
      case 'vec': return a.map((q, i) => ds[i]?.[0] ?? zero());
      case 'splat': return each(v, () => dx![0]);
      case 'swz': return [...(v as any).attrs.of].map(q => dx!['xyzw'.indexOf(q)]);
      case 'dot': { let s: V | null = null; for (let i = 0; i < size(tyOf(x)); i++) s = plus(s, plus(at(dx, i) && scale(at(dx, i)!, c(y, i)), at(dy, i) && scale(at(dy, i)!, c(x, i)))); return s && [s]; }
      case 'length': { let s: V | null = null; for (let i = 0; i < size(tyOf(x)); i++) s = plus(s, scale(at(dx, i)!, c(x, i))); return s && [scale(s, b.div(k(1), b.max(v, k(1e-9), F), F))]; }
      case 'noise': { const g = b.noiseg(x, { ty: 'v3' }); let s: V | null = null; for (let i = 0; i < 3; i++) s = plus(s, scale(at(dx, i)!, c(g, i))); return s && [s]; }
      case 'noiseg': { if (!u) throw new NoGradient(v.kind); const h = b.noisehv(x, b.vec(...[0, 1, 2].map(i => at(dx, i) ?? zero()), { ty: 'v3' }), { ty: 'v3' }); return [0, 1, 2].map(i => c(h, i)); }
      case 'chart': { const g = b.chartg(x, y, z, { ty: 'v2' }); return [plus(at(dy, 0) && scale(at(dy, 0)!, c(g, 0)), at(dz, 0) && scale(at(dz, 0)!, c(g, 1)))]; }
      case 'cross': return [[1, 2], [2, 0], [0, 1]].map(([i, j]) => { const t = (p: V | null, q: V) => p && scale(p, q), s = plus(plus(t(at(dx, i), c(y, j)), t(at(dy, j), c(x, i))), plus(t(at(dx, j), c(y, i)), t(at(dy, i), c(x, j))) && b.neg(plus(t(at(dx, j), c(y, i)), t(at(dy, i), c(x, j))), V3)); return s ?? zero(); });
      case 'cell': return null; // constant inside each cell
    }
    throw new NoGradient(v.kind);
  };
  return d(root);
}
