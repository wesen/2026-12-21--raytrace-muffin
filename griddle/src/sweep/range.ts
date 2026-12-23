// range.ts — how large can every field get? From the declared range of the state, through each op, to the sums on the grid.
// Sums are integers, so that their order cannot matter; the largest possible sum decides how many bits stand for the part
// after the point. Two facts that shader text does not contain do the work:
//   gather   the 27 weights add up to 1, so a sum of w · e lies within the range of e
//   scatter  a cell's sum of w · e is at most (the sum of w) · (the largest e), and the sum of w is how full the cell is
// Both need the body to be proportional to w, which is checked, not assumed.
import { bounds } from '../lang/bounds.ts';
import type { V } from '../lang/ir.ts';
import type { Num } from '../lang/ir.ts';
import { args, at, lanesOf, order } from './ir.ts';
import type { SV } from './ir.ts';
import type { Sweep } from './front.ts';

export type Range = [number, number];
export interface Ranges { of: Map<string, Range>; /** the largest |e| of each sum's w · e */ sums: Map<string, number>; /** state whose declared range does not follow from the step */ open: string[]; /** the sum that is just w: how full a cell is */ weight: string | null }
/** how a value grows with w: 0 not at all, 1 in proportion, null neither */
function power(v: V, memo = new Map<V, number | null>()): number | null {
  let r = memo.get(v); if (r !== undefined) return r;
  const a = ((v as any).args as V[]).map(x => power(x, memo)), same = (q: (number | null)[]) => (q.every(x => x === q[0]) ? q[0] : null), zero = (x: V) => x.kind === 'const' && [(x as any).attrs.value].flat().every((c: unknown) => c === 0);
  if (v.kind === 'in') r = (v as any).attrs.key === 'w' ? 1 : 0;
  else if (a.every(x => x === 0)) r = 0;
  else if (v.kind === 'mul') r = a[0] === null || a[1] === null ? null : a[0] + a[1];
  else if (v.kind === 'div') r = a[1] === 0 ? a[0] : null;
  else if (['add', 'sub', 'neg', 'vec', 'splat', 'swz'].includes(v.kind)) r = same(a.filter((_, i) => !zero((v as any).args[i])));
  else r = null;
  memo.set(v, r!); return r!;
}
export function ranges(s: Sweep, occupancy: number, cell: number): Ranges {
  const of = new Map<SV, Range>(), names = new Map<string, Range>(), sums = new Map<string, number>(), open: string[] = []; let weight: string | null = null;
  const slots = s.params.map(p => p.value) as Num[], roots = s.fn.entry.terminator.args as SV[], keys = s.fn.entry.terminator.attrs.keys as string[];
  for (const v of order(roots)) {
    let r: Range = [-Infinity, Infinity];
    if (v.kind === 'field') r = s.state[at(v).key].range ?? r;
    else if (v.kind === 'plus') { const [a, b] = args(v).map(x => of.get(x)!); r = [a[0] + b[0], a[1] + b[1]]; sums.set(at(v).label, args(v).reduce((q, x) => q + sums.get(at(x).label)!, 0)); }
    else if (at(v).body) {
      const body = s.bodies.fn(at(v).body).entry.terminator.args as V[], near = v.kind === 'scatter' || v.kind === 'gather', given: Record<string, Range> = { w: near ? [1, 1] : [0, 1], d: [-1.5 * cell, 1.5 * cell], cell: [0, 4096] };
      args(v).forEach((a, i) => { const n = at(v).names[i], q = of.get(a)!; for (const k of [n, `${n}.0`, `${n}.1`, `${n}.2`]) given[k] = q; });
      // neighbours have their field's range too
      const seen = new Set<V>(), walk = (x: V) => { if (seen.has(x)) return; seen.add(x); if (x.kind === 'in') { const k = (x as any).attrs.key as string, m = /^(.*)@/.exec(k); if (m && given[m[1]]) given[k] = given[m[1]]; } (x as any).args.forEach(walk); }; body.forEach(walk);
      const b = bounds(body, { p: [[0], [0]], slots, in: given }), lo = Math.min(...b.flatMap(q => q.lo)), hi = Math.max(...b.flatMap(q => q.hi));
      const fair = !near || body.every(x => power(x) === 1); // proportional to w
      if (v.kind === 'scatter') {
        if (!fair) throw new Error(`${at(v).label}: what a particle adds must be proportional to w, or the size of the sum is unknown`);
        const m = Math.max(Math.abs(lo), Math.abs(hi)); sums.set(at(v).label, m); r = [occupancy * Math.min(lo, 0), occupancy * Math.max(hi, 0)];
        if (body.length === 1 && body[0].kind === 'in' && (body[0] as any).attrs.key === 'w') weight = at(v).label;
      } else r = fair ? [lo, hi] : [27 * Math.min(lo, 0), 27 * Math.max(hi, 0)];
    }
    of.set(v, r); names.set(at(v).label, r);
  }
  keys.forEach((k, i) => { const want = s.state[k]?.range, got = of.get(roots[i])!; if (want && !(got[0] >= want[0] - 1e-9 * Math.abs(want[0]) && got[1] <= want[1] + 1e-9 * Math.abs(want[1]))) open.push(`${k}: declared ${want.join(' to ')}, the step gives ${got.join(' to ')}`); });
  void lanesOf; return { of: names, sums, open, weight };
}
/** bits after the point for each sum: as many as fit when a cell holds up to `occupancy`, and no more than a float has */
export const scales = (r: Ranges, occupancy: number): Record<string, number> => Object.fromEntries([...r.sums].map(([k, m]) => [k, Math.max(0, Math.min(k === r.weight ? 24 : 30, Math.floor(Math.log2((2 ** 31 - 1) / (occupancy * Math.max(m, 1e-30))))))]));
