// bounds.ts — for one object, with its slot values known: how large every value can get over the object's box, and how
// fast it can change as p moves (its Lipschitz constant). Sphere tracing is safe when each step is distance / L, so L is
// what lets a user displace a surface by any lambda without the renderer tearing holes in it, or being told a "step
// scale" by hand. It also finds divisions by zero and albedos above 1 before a pixel is drawn.
import { tyOf } from './ir.ts';
import type { Num, V } from './ir.ts';
import { NOISE_LIP, NOISE_MAX, gridOf, size } from './ops.ts';

export interface Bound { lo: number[]; hi: number[]; lip: number }
export interface BoundEnv { p: [number[], number[]]; slots: Num[]; in?: Record<string, [number, number]> }
const INF = Infinity;
const mag = (b: Bound) => b.lo.map((l, i) => Math.max(Math.abs(l), Math.abs(b.hi[i])));
const times = (a: number, b: number) => (a === 0 || b === 0 ? 0 : a * b); // 0 · ∞ is 0 here: a value that never varies

export function bounds(roots: V[], env: BoundEnv, note?: (code: string, v: V) => void): Bound[] {
  const memo = new Map<V, Bound>();
  const of = (v: V): Bound => { let r = memo.get(v); if (!r) { r = calc(v); memo.set(v, r); } return r; };
  const calc = (v: V): Bound => {
    const at = (v as any).attrs, n = size(tyOf(v));
    const args = (v as any).args as V[];
    if (v.kind === 'const' || v.kind === 'slot') { const x = v.kind === 'const' ? at.value : env.slots[at.ix]; const a = (Array.isArray(x) ? x : [+x]) as number[]; return { lo: a, hi: a, lip: 0 }; }
    if (v.kind === 'in') {
      if (at.key === 'p') return { lo: env.p[0], hi: env.p[1], lip: 1 };
      const r = env.in?.[at.key] ?? (at.key === 'n' ? [-1, 1] : [0, 1e3]);
      return { lo: new Array(n).fill(r[0]), hi: new Array(n).fill(r[1]), lip: 0 };
    }
    const a = args.map(of), [x, y, z] = a, L = a.map(q => q.lip);
    const pt = (f: (i: number) => [number, number], lip: number): Bound => { const r = Array.from({ length: n }, (_, i) => f(i)); return { lo: r.map(q => q[0]), hi: r.map(q => q[1]), lip }; };
    const corners = (i: number, f: (p: number, q: number) => number): [number, number] => { const c = [f(x.lo[i], y.lo[i]), f(x.lo[i], y.hi[i]), f(x.hi[i], y.lo[i]), f(x.hi[i], y.hi[i])].map(q => (Number.isNaN(q) ? 0 : q)); return [Math.min(...c), Math.max(...c)]; };
    const mono = (f: (q: number) => number, lip: number) => pt(i => [f(x.lo[i]), f(x.hi[i])], lip);
    const Mx = () => Math.max(...mag(x)), My = () => Math.max(...mag(y));
    switch (v.kind) {
      case 'add': {
        // x + (y - x) t with t in 0 .. 1 lies between x and y, though x appears twice
        for (const [p, q] of [[args[0], args[1]], [args[1], args[0]]]) if (q.kind === 'mul') for (const [s, t] of [[0, 1], [1, 0]].map(ix => ix.map(j => (q as any).arg(j) as V))) if (s.kind === 'sub' && (s as any).arg(1) === p) {
          const u = of(t), from = of(p), to = of((s as any).arg(0)); if (u.lo.every(l => l >= 0) && u.hi.every(h => h <= 1)) return pt(i => [Math.min(from.lo[i], to.lo[i]), Math.max(from.hi[i], to.hi[i])], L[0] + L[1]);
        }
        return pt(i => [x.lo[i] + y.lo[i], x.hi[i] + y.hi[i]], L[0] + L[1]);
      }
      case 'sub': return pt(i => [x.lo[i] - y.hi[i], x.hi[i] - y.lo[i]], L[0] + L[1]);
      case 'neg': return pt(i => [-x.hi[i], -x.lo[i]], L[0]);
      case 'mul': {
        if (args[0] === args[1]) return pt(i => { const m = mag(x)[i]; return [x.lo[i] > 0 || x.hi[i] < 0 ? Math.min(x.lo[i] ** 2, x.hi[i] ** 2) : 0, m * m]; }, times(2 * Mx(), L[0]));
        // one number times a vector: every component moves with it, by its own size
        const one = (k: number, other: Bound) => (args[k].kind === 'splat' ? times(Math.hypot(...mag(other)), of((args[k] as any).arg(0)).lip) : times(Math.max(...mag(other)), L[k]));
        return pt(i => corners(i, (p, q) => p * q), one(0, y) + one(1, x));
      }
      case 'div': {
        const least = Math.min(...y.lo.map((l, i) => (l > 0 ? l : y.hi[i] < 0 ? -y.hi[i] : 0)));
        // x / length(x) is a direction: no component can pass 1, however little is known about x
        const by = args[1].kind === 'splat' ? (args[1] as any).arg(0) as V : args[1], long = by.kind === 'max' ? ((by as any).args as V[]) : [by];
        const unit = long.some(q => q.kind === 'length' && (q as any).arg(0) === args[0]);
        if (unit && least > 0) return pt(i => { const c = corners(i, (p, q) => p / q); return [Math.max(-1, c[0]), Math.min(1, c[1])]; }, L[0] / least + times(Mx(), L[1]) / least ** 2);
        if (least === 0) { note?.('div-by-zero', v); return { lo: new Array(n).fill(-INF), hi: new Array(n).fill(INF), lip: INF }; }
        return pt(i => corners(i, (p, q) => p / q), L[0] / least + times(Mx(), L[1]) / least ** 2);
      }
      case 'min': return pt(i => [Math.min(x.lo[i], y.lo[i]), Math.min(x.hi[i], y.hi[i])], n === 1 || !L[0] || !L[1] ? Math.max(L[0], L[1]) : Math.hypot(L[0], L[1]));
      case 'max': return pt(i => [Math.max(x.lo[i], y.lo[i]), Math.max(x.hi[i], y.hi[i])], n === 1 || !L[0] || !L[1] ? Math.max(L[0], L[1]) : Math.hypot(L[0], L[1]));
      case 'abs': return pt(i => [x.lo[i] > 0 ? x.lo[i] : x.hi[i] < 0 ? -x.hi[i] : 0, mag(x)[i]], L[0]);
      case 'sqrt': { const lo = Math.min(...x.lo); if (lo < 0) note?.('sqrt-negative', v); return pt(i => [Math.sqrt(Math.max(0, x.lo[i])), Math.sqrt(Math.max(0, x.hi[i]))], lo > 0 ? L[0] / (2 * Math.sqrt(lo)) : L[0] ? INF : 0); }
      case 'sin': case 'cos': return pt(() => [-1, 1], L[0]);
      case 'exp': return mono(Math.exp, times(Math.exp(Math.max(...x.hi)), L[0]));
      case 'log': return mono(q => Math.log(Math.max(q, 1e-30)), L[0] / Math.max(1e-30, Math.min(...x.lo)));
      case 'pow': {
        if (Math.min(...x.lo) < 0) note?.('pow-negative', v);
        const e = Math.max(...y.hi), hi = Math.max(...x.hi, 0), lo = Math.max(0, Math.min(...x.lo));
        return pt(i => { const c = corners(i, (p, q) => Math.max(0, p) ** q); return c; }, L[1] ? INF : times(L[0], Math.max(e * hi ** (e - 1), lo > 0 || e >= 1 ? e * lo ** (e - 1) : INF)));
      }
      case 'smoothstep': { const w = Math.min(...y.lo.map((l, i) => l - x.hi[i])); return pt(() => [0, 1], L[0] || L[1] ? INF : L[2] ? (1.5 * L[2]) / Math.max(w, 1e-30) : 0); }
      case 'mix': return pt(i => { const lo = Math.min(x.lo[i], y.lo[i]), hi = Math.max(x.hi[i], y.hi[i]), inside = z.lo[i] >= 0 && z.hi[i] <= 1, w = inside ? 0 : (hi - lo) * Math.max(-z.lo[i], z.hi[i] - 1); return [lo - w, hi + w]; }, Math.max(L[0], L[1]) * Math.max(1, ...mag(z)) + (() => { const gap = y.hi.map((h, i) => Math.max(Math.abs(h - x.lo[i]), Math.abs(y.lo[i] - x.hi[i]))); return args[2].kind === 'splat' ? times(Math.hypot(...gap), of((args[2] as any).arg(0)).lip) : times(Math.max(...gap), L[2]); })());
      // where the condition flips the value may jump from one arm to the other, and nothing here proves that the arms meet
      case 'select': if (L[0]) note?.('jump', v); return pt(i => [Math.min(y.lo[i], z.lo[i]), Math.max(y.hi[i], z.hi[i])], L[0] ? INF : Math.max(L[1], L[2]));
      case 'floor': case 'ceil': case 'trunc': case 'sign': return mono((Math as any)[v.kind], L[0] ? INF : 0);
      case 'fract': return pt(() => [0, 1], L[0] ? INF : 0);
      case 'vec': return { lo: a.map(q => q.lo[0]), hi: a.map(q => q.hi[0]), lip: new Set(args.map(q => (q as any).attrs.of)).size === args.length && a.every((q, i) => args[i].kind === 'swz' && (args[i] as any).arg(0) === (args[0] as any).arg?.(0)) ? of((args[0] as any).arg(0)).lip : Math.hypot(...L) };
      case 'splat': return { lo: new Array(n).fill(x.lo[0]), hi: new Array(n).fill(x.hi[0]), lip: x.lip * Math.sqrt(n) }; // in length: n components that move together
      case 'swz': { const ix = [...at.of].map((c: string) => 'xyzw'.indexOf(c)); return { lo: ix.map(i => x.lo[i]), hi: ix.map(i => x.hi[i]), lip: x.lip * Math.sqrt(Math.max(...ix.map(i => ix.filter(j => j === i).length))) }; }
      case 'length': { const m = mag(x), l = x.lo.map((q, i) => (q > 0 ? q : x.hi[i] < 0 ? -x.hi[i] : 0)); return { lo: [Math.hypot(...l)], hi: [Math.hypot(...m)], lip: x.lip }; }
      case 'dot': { let lo = 0, hi = 0; for (let i = 0; i < x.lo.length; i++) { const c = corners(i, (p, q) => p * q); lo += c[0]; hi += c[1]; } return { lo: [lo], hi: [hi], lip: times(Math.hypot(...mag(y)), L[0]) + times(Math.hypot(...mag(x)), L[1]) }; }
      case 'noise': return { lo: [-NOISE_MAX], hi: [NOISE_MAX], lip: NOISE_LIP * L[0] };
      case 'chart': { const g = gridOf(x.lo[0]); return g ? { lo: [g.lo], hi: [g.hi], lip: g.lip * Math.hypot(L[1], L[2]) } : { lo: [-INF], hi: [INF], lip: INF }; }
      case 'cell': return { lo: [0, 0, 0], hi: [1, 1, 1], lip: L[0] ? INF : 0 };
      case 'bound': return { ...x, lip: Math.min(x.lip, at.lip * L[1]) };
      case 'lt': case 'le': case 'gt': case 'ge': case 'eq': case 'ne': case 'and': case 'or': case 'not': return { lo: [0], hi: [1], lip: Math.max(...L) ? INF : 0 };
    }
    return { lo: new Array(n).fill(-INF), hi: new Array(n).fill(INF), lip: INF };
  };
  return roots.map(of);
}
