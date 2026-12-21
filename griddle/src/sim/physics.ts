// physics.ts — what a liquid feels beyond gravity, pressure and a constant viscosity. All of it is optional, and what is
// left out costs nothing: the solver is compiled without it. Functions are ordinary lambdas from a scene file; they are
// compiled into the pass that needs them (a force into the grid pass, a viscosity into the pass that computes stress).
import { bounds } from '../lang/bounds.ts';
import { compile, signature } from '../lang/program.ts';
import type { KernelBuilder } from '../lang/front.ts';
import { lambdaOf } from '../lang/instrument.ts';
import { Griddled } from '../problem.ts';

export interface Physics {
  /** an acceleration in m/s², added to gravity: (p, v) => [x, y, z], p in the scene's metres and v in m/s */
  force?: Function;
  /** surface tension in N/m: water 0.072, sugar syrup about 0.08, oil 0.03 */
  tension?: number;
  /** Temperatures in kelvin. With heat, a viscosity that is a function of T follows each particle's own temperature */
  heat?: {
    /** when it is poured */ start: number; air: number; solid: number;
    /** W/m²K. Still air takes 5 to 25; contact with a solid, a few hundred */ toAir?: number; toSolid?: number;
    /** J/kgK: water 4186, syrup about 2500 */ capacity?: number;
  };
}
/** The integral of how open a particle's surroundings are, along a line into a flat surface, in cells. It turns a loss per
 *  second into one per square metre that does not depend on the size of the cells. Fullness passes through the kernel twice,
 *  onto the grid and back: this is E[max(x, 0)] for a sum x of six numbers drawn from -1/2 .. 1/2 */
export const SKIN = 0.28377;
const range = (what: string, f: Function, args: Record<string, [string, [number, number]]>, p?: [number[], number[]]): [number, number] => {
  const root = { f }, k = compile(root, what, what, (kb: KernelBuilder) => { const { r, l } = kb.open(f, Object.entries(args).map(([key, [ty]]) => ({ v: kb.input(key, ty as any) })), ['f']); kb.frame = { ret: null, lambda: l, path: ['f'] }; return [kb.val(r, l.node.body)]; });
  const [b] = bounds(k.program.roots, { p: p ?? [[0, 0, 0], [0, 0, 0]], slots: k.values, in: Object.fromEntries(Object.entries(args).map(([key, [, r]]) => [key, r])) }), lo = Math.min(...b.lo), hi = Math.max(...b.hi);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) throw new Griddled({ code: 'unbounded', message: `the ${what} can become infinitely large here, so no time step is safe`, hint: 'limit it with clamp(…), or keep divisors away from zero with max(…, 0.001)' });
  return [lo, hi];
};
/** the strongest acceleration a force can give inside a box, for liquid no faster than `v` */
export const strongest = (force: Function, lo: number[], hi: number[], v: number): number => { const [a, b] = range('force', force, { p: ['v3', [0, 0]], v: ['v3', [-v, v]] }, [lo, hi]); return Math.sqrt(3) * Math.max(Math.abs(a), Math.abs(b)); };
/** the thinnest and the thickest a liquid can get between two temperatures */
export const viscosities = (viscosity: Function, T: [number, number]): [number, number] => { const r = range('viscosity', viscosity, { T: ['f', T] }); if (r[0] < 0) throw new Griddled({ code: 'negative-viscosity', message: `the viscosity can fall below zero between ${T[0]} and ${T[1]} K`, hint: 'use max(…, 0.001)' }); return r; };
export const describe = (q: Physics, viscosity: unknown): string => { const numbers = (f: unknown) => (typeof f === 'function' ? signature(f) + JSON.stringify(captured(f)) : JSON.stringify(f) ?? ''); return [numbers(q.force), q.tension ?? 0, JSON.stringify(q.heat ?? null), q.heat ? numbers(viscosity) : ''].join('|'); };
/** the numbers a function captured, also through functions it calls: they decide the run, and its cache key */
function captured(f: Function, depth = 0): unknown { const c = lambdaOf(f)?.captures() ?? {}; return Object.fromEntries(Object.keys(c).map(k => { let v: unknown; try { v = c[k]; } catch { return [k, null]; } return [k, typeof v === 'function' ? (depth < 8 ? captured(v, depth + 1) : null) : v]; })); }
