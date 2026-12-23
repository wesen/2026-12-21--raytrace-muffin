// scalar.ts — GK kernels on vectors → scalar GK values, inside one function per loop nest. GPUs have scalar arithmetic, so
// nothing is lost, and three things are won: unused components disappear, each component moves out of the loops on its
// own, and a loop body can be read as a polynomial.
//
// A value's *level* says which loop it belongs to. In a particle nest with rounds r = 0, 1, … over the 27 cells:
//     4r        before the loops of round r (once per particle)
//     4r + 1    in its z loop (3 times), 4r + 2: y loop (9 times), 4r + 3: x loop (27 times)
import { EVAL, constOf, isConst, tyOf } from '../lang/ir.ts';
import type { Num, V } from '../lang/ir.ts';
import { size } from '../lang/ops.ts';

const F = { ty: 'f' }, C3 = 'xyz';
export class Scalars {
  b: any; memo = new Map<string, V>(); levels = new Map<V, number>(); slots: { param: number; c: number }[] = [];
  /** the level of an input, by its key */
  levelOf: (key: string) => number;
  constructor(b: any, levelOf: (key: string) => number) { this.b = b; this.levelOf = levelOf; }
  level(v: V): number { return this.levels.get(v)!; }
  private keep(key: string, level: number, make: () => V): V { let v = this.memo.get(key); if (!v) { v = make(); this.memo.set(key, v); this.levels.set(v, level); } return v; }
  k(x: number | boolean): V { return this.keep(`k${Object.is(x, -0) ? '-0' : x}`, -2, () => this.b.const({ value: x, ty: typeof x === 'boolean' ? 'b' : 'f' })); }
  in(key: string, ty = 'f'): V { return this.keep(`i${key}`, this.levelOf(key), () => this.b.in({ key, ty })); }
  slot(param: number, c: number): V { return this.keep(`s${param}.${c}`, -1, () => { const ix = this.slots.push({ param, c }) - 1; return this.b.slot({ ix, ty: 'f' }); }); }
  /** an op on scalars: folded, simplified, and made once */
  op(kind: string, a: V[], attrs: any = F): V {
    if (a.every(isConst) && kind !== 'bound') return this.k(EVAL[kind](a.map(constOf), attrs, null) as number);
    const is = (v: V, x: number | boolean) => isConst(v) && constOf(v) === x, [x, y, z] = a;
    switch (kind) {
      case 'add': if (is(x, 0)) return y; if (is(y, 0)) return x; if (y.kind === 'neg') return this.op('sub', [x, (y as any).arg(0)]); break;
      case 'sub': if (is(y, 0)) return x; if (is(x, 0)) return this.op('neg', [y]); if (x === y) return this.k(0); if (y.kind === 'neg') return this.op('add', [x, (y as any).arg(0)]); break;
      case 'mul': if (is(x, 1)) return y; if (is(y, 1)) return x; if (is(x, 0) || is(y, 0)) return this.k(0); if (is(x, -1)) return this.op('neg', [y]); if (is(y, -1)) return this.op('neg', [x]); break;
      case 'div': if (is(y, 1)) return x; if (is(x, 0)) return x; if (this.level(y) < 0 && !is(x, 1)) return this.op('mul', [x, this.op('div', [this.k(1), y])]); break;
      case 'neg': if (x.kind === 'neg') return (x as any).arg(0); break;
      case 'select': if (isConst(x)) return constOf(x) ? y : z; if (y === z) return y; break;
      case 'not': if (x.kind === 'not') return (x as any).arg(0); break;
      case 'and': if (is(x, false) || is(y, false)) return this.k(false); if (is(x, true)) return y; if (is(y, true) || x === y) return x; break;
      case 'or': if (is(x, true) || is(y, true)) return this.k(true); if (is(x, false)) return y; if (is(y, false) || x === y) return x; break;
      case 'min': case 'max': if (x === y) return x; break;
    }
    // order what commutes, so that a * b and b * a are one value; low levels first
    const args = ['add', 'mul', 'min', 'max', 'and', 'or', 'eq', 'ne'].includes(kind) ? [...a].sort((p, q) => this.level(p) - this.level(q) || (p as any).id - (q as any).id) : a;
    const at = { ...attrs, ty: attrs.ty ?? 'f' };
    return this.keep(`${kind}(${args.map((v: any) => v.id).join()})${kind === 'swz' ? at.of : ''}${at.ty}`, Math.max(-2, ...args.map(v => this.level(v))), () => this.b[kind](...args, at));
  }
  sum(vs: V[]): V { return vs.length ? vs.reduce((p, q) => this.op('add', [p, q])) : this.k(0); }
  /** a kernel's outputs, by component, with its inputs given by component */
  lower(roots: V[], input: (key: string, ty: string) => V[]): V[][] {
    const memo = new Map<V, V[]>(), go = (v: V): V[] => { let r = memo.get(v); if (!r) { r = one(v); memo.set(v, r); } return r; };
    const pick = (a: V[], i: number) => a[Math.min(i, a.length - 1)];
    const one = (v: V): V[] => {
      const t = (v as any).attrs, n = size(tyOf(v));
      if (v.kind === 'const') { const c = constOf(v); return (Array.isArray(c) ? c : [c as number | boolean]).map(x => this.k(x)); }
      if (v.kind === 'in') return input(t.key, t.ty);
      if (v.kind === 'slot') return Array.from({ length: n }, (_, c) => this.slot(t.ix, c));
      const a = ((v as any).args as V[]).map(go), P = this;
      const dot = (p: V[], q: V[]) => P.sum(p.map((x, i) => P.op('mul', [x, q[i]])));
      switch (v.kind) {
        case 'bound': return a[0];
        case 'vec': return a.map(x => x[0]);
        case 'splat': return new Array(n).fill(a[0][0]);
        case 'swz': return [...t.of].map((q: string) => a[0]['xyzw'.indexOf(q)]);
        case 'dot': return [dot(a[0], a[1])];
        case 'length': return [this.op('sqrt', [dot(a[0], a[0])])];
        case 'cross': return [[1, 2], [2, 0], [0, 1]].map(([i, j]) => this.op('sub', [this.op('mul', [a[0][i], a[1][j]]), this.op('mul', [a[0][j], a[1][i]])]));
        case 'select': return Array.from({ length: n }, (_, i) => this.op('select', [a[0][0], pick(a[1], i), pick(a[2], i)], { ty: tyOf(v) === 'b' ? 'b' : 'f' }));
        case 'and': case 'or': case 'not': return [this.op(v.kind, a.map(x => x[0]), { ty: 'b' })];
        // noise takes a point: the only place where a vector survives
        case 'noise': case 'noiseg': case 'cell': case 'noisehv': {
          const whole = this.op(v.kind, a.map(x => this.op('vec', x, { ty: 'v3' })), { ty: tyOf(v) });
          return n === 1 ? [whole] : Array.from({ length: n }, (_, i) => this.op('swz', [whole], { of: C3[i], ty: 'f' }));
        }
      }
      return Array.from({ length: n }, (_, i) => this.op(v.kind, a.map(x => pick(x, i)), { ty: tyOf(v) === 'b' ? 'b' : 'f' }));
    };
    return roots.map(go);
  }

  // ---------------------------------------------------------------- polynomials
  /** v as a sum of coefficient × monomial: a coefficient is known before the loops (level ≤ base), a monomial is a product
   *  of values that vary inside them */
  poly(v: V, base: number, memo = new Map<V, Poly>()): Poly {
    const have = memo.get(v); if (have) return have;
    const MAX = 48, one = this.k(1), atom = (): Poly => new Map([[String((v as any).id), { of: [v], coef: one }]]);
    const add = (p: Poly, q: Poly, sign: 'add' | 'sub'): Poly => { const r = new Map(p); for (const [k, t] of q) { const s = r.get(k), c = s ? this.op(sign, [s.coef, t.coef]) : sign === 'add' ? t.coef : this.op('neg', [t.coef]); if (isConst(c) && constOf(c) === 0) r.delete(k); else r.set(k, { of: t.of, coef: c }); } return r; };
    const times = (p: Poly, q: Poly): Poly => { let r: Poly = new Map(); for (const s of p.values()) for (const t of q.values()) { const of = [...s.of, ...t.of].sort((x, y) => this.level(x) - this.level(y) || (x as any).id - (y as any).id); r = add(r, new Map([[of.map((x: any) => x.id).join('*'), { of, coef: this.op('mul', [s.coef, t.coef]) }]]), 'add'); } return r; };
    const go = (x: V) => this.poly(x, base, memo);
    let r: Poly;
    if (this.level(v) <= base) r = new Map([['', { of: [], coef: v }]]);
    else {
      const [x, y] = (v as any).args as V[];
      switch (v.kind) {
        case 'add': case 'sub': r = add(go(x), go(y), v.kind); break;
        case 'neg': r = add(new Map(), go(x), 'sub'); break;
        case 'mul': { const p = go(x), q = go(y); r = p.size * q.size <= MAX ? times(p, q) : atom(); break; }
        case 'div': r = this.level(y) <= base ? times(go(x), new Map([['', { of: [], coef: this.op('div', [one, y]) }]])) : atom(); break;
        default: r = atom();
      }
      if (r.size > MAX) r = atom();
    }
    memo.set(v, r); return r;
  }
  /** back to a value, with what all terms share taken out and the rest added from the outer loops inwards */
  horner(p: Poly): V {
    const terms = [...p.values()]; if (!terms.length) return this.k(0);
    const shared: V[] = []; for (const x of new Set(terms[0].of)) { let n = Infinity; for (const t of terms) n = Math.min(n, t.of.filter(y => y === x).length); for (let i = 0; i < n; i++) shared.push(x); }
    const rest = terms.map(t => { const of = [...t.of]; for (const x of shared) of.splice(of.indexOf(x), 1); return { of, coef: t.coef }; });
    const level = (t: { of: V[] }) => Math.max(-1, ...t.of.map(x => this.level(x)));
    rest.sort((a, b) => level(a) - level(b));
    const product = (of: V[], c?: V) => { const o = [...of].sort((a, b) => this.level(a) - this.level(b) || (a as any).id - (b as any).id); return (c ? [c, ...o] : o).reduce((a, b) => this.op('mul', [a, b]), this.k(1)); };
    const s = this.sum(rest.map(t => product(t.of, t.coef)));
    return shared.length ? this.op('mul', [product(shared), s]) : s;
  }
}
export type Poly = Map<string, { of: V[]; coef: V }>;
export const numOf = (x: Num, c: number): number => (Array.isArray(x) ? x[c] : +x);
