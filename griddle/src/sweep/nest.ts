// nest.ts — SW → loop nests. Three rewrites on whole fields, then one GK function per nest.
//
//   merge     plus(scatter A, scatter B) → scatter (A + B). Legal because a sum has no order: the first contribution may
//             wait until the second is known. Two passes over 27 cells become one.
//   rotate    what the first pass of a step computes depends only on the state the last pass of the previous step wrote.
//             So the last pass computes it, and the two loops over the particles become one.
//   stage     an op that reads a scattered field must wait until every particle has added to it. Between two such waits,
//             all work on particles shares one pass, and all work on cells another.
import { GK } from '../lang/ir.ts';
import type { V } from '../lang/ir.ts';
import type { Num } from '../lang/ir.ts';
import { slotValues, splitRates } from '../lang/rate.ts';
import type { OutSlot } from '../lang/rate.ts';
import { tk } from '@go-go-golems/compiler-toolkit';
import { cse } from '../lang/passes.ts';
import { args, at, lanesOf, order, still } from './ir.ts';
import type { FTy, SV } from './ir.ts';
import type { Param, Sweep } from './front.ts';
import { ranges, scales } from './range.ts';
import type { Ranges } from './range.ts';
import { Scalars, numOf } from './scalar.ts';

export interface GridField { name: string; ty: FTy; kind: 'sum' | 'plain' | 'still' }
/** one loop over the 27 cells around a position. `sums` are factored by loop: inner[i] is added over x, mid over y, outer over z */
export interface Round { pos: number[]; frac: number[]; inner: number[]; mid: { of: number; times: number }[]; outer: { of: number; times: number }[]; adds: { field: string; c: number; root: number }[]; reads: string[] }
export interface Nest {
  domain: 'particle' | 'cell' | 'still'; label: string;
  fn: any; roots: () => V[];
  rounds: Round[];
  /** particle fields written at the end, and grid fields written by a cell nest: component → root */
  writes: { field: string; c: number; root: number }[];
  reads: string[]; clears: string[];
  slots: OutSlot[]; pack: (params: Param[]) => number[];
  stats: { sumsMerged: number; ops: number };
}
export interface Lowered { first: Nest[]; again: Nest[]; last: Nest[]; still: Nest | null; grid: GridField[]; text: string[]; ranges: Ranges; /** bits after the point of each sum */ fix: Record<string, number>; occupancy: number }

// ------------------------------------------------------------------ rewrites on fields
/** copy a GK function's values into another function */
function graft(b: any, fn: any, input: (v: V) => V): V[] {
  const memo = new Map<V, V>(), go = (v: V): V => { let r = memo.get(v); if (!r) { r = v.kind === 'in' ? input(v) : b[v.kind](...(v as any).args.map(go), { ...(v as any).attrs }); memo.set(v, r!); } return r!; };
  return fn.entry.terminator.args.map(go);
}
export const merge = (s: Sweep) => (tk as any).pass('merge scatters').each((v: any) => {
  if (v.kind !== 'plus') return;
  const [p, q] = args(v) as any[]; if (p.kind !== 'scatter' || q.kind !== 'scatter' || p.uses.length > 1 || q.uses.length > 1 || args(p)[0] !== args(q)[0]) return;
  const names = [...at(p).names] as string[], from = [...args(p)], rename: Record<string, string> = {};
  args(q).forEach((a, i) => { const n = at(q).names[i]; if (n === '@') return; const have = from.indexOf(a); if (have > 0) { rename[n] = names[have]; return; } let m = n; while (names.includes(m)) m += '_'; rename[n] = m; names.push(m); from.push(a); });
  const id = `${at(p).body}+${at(q).body}`;
  s.bodies.fn(id, [], (b: any) => {
    const seen = new Map<string, V>(), get = (key: string, ty: string) => { let r = seen.get(key); if (!r) { r = b.in({ key, ty }) as V; seen.set(key, r); } return r; };
    const key = (k: string) => { const [n, c] = k.split('.'); return (rename[n] ?? n) + (c ? `.${c}` : ''); };
    const x = graft(b, s.bodies.fn(at(p).body), i => get(at(i).key, at(i).ty)), y = graft(b, s.bodies.fn(at(q).body), i => get(key(at(i).key), at(i).ty));
    b.out(...x.map((u, i) => b.add(u, y[i], { ty: (u as any).attrs.ty })));
  });
  v.replaceWith((b: any) => b.scatter(...from, { ty: at(v).ty, on: 'cell', label: at(v).label, body: id, names }));
});

/** scatters that are only ever added together add into one field: give them its name */
const aim = (tk as any).pass('aim scatters').each((v: any) => {
  if (v.kind !== 'scatter' || v.uses.length !== 1 || v.uses[0].kind !== 'plus' || at(v).label === at(v.uses[0]).label) return;
  const label = at(v.uses[0]).label; v.replaceWith((b: any) => b.scatter(...args(v), { ...at(v), label }));
});
const particleOp = (v: SV) => v.kind === 'scatter' || v.kind === 'gather' || v.kind === 'each';
/** Which stage does an op run in? At first the earliest possible: how many times must everything before it have finished?
 *  Then each op moves as late as its readers allow, so that small ops join a pass that exists instead of having their own.
 *  New state is always written in the last stage: until then every pass may still read the old one */
export function stages(roots: SV[]): Map<SV, number> {
  const st = new Map<SV, number>(), quiet = new Map<SV, boolean>();
  for (const v of order(roots)) {
    let s = 0;
    for (const a of args(v)) {
      if (a.kind === 'field' || still(a, quiet)) continue;
      const t = st.get(a)!; s = Math.max(s, a.kind === 'scatter' ? t + 1 : t); // in a stage, cells go first: particles may read what they made
    }
    st.set(v, s);
  }
  const all = order(roots), last = Math.max(0, ...st.values()), outs = new Set(roots), end = new Set(roots.filter(v => v.kind !== 'scatter'));
  for (const v of [...all].reverse()) {
    if (!st.has(v) || v.kind === 'field' || still(v, quiet)) continue;
    const readers = all.filter(q => args(q).includes(v)); let s = end.has(v) ? last : outs.has(v) ? st.get(v)! : Infinity;
    for (const q of readers) s = Math.min(s, still(q, quiet) ? 0 : v.kind === 'scatter' ? st.get(q)! - 1 : st.get(q)!);
    if (s !== Infinity) st.set(v, Math.max(s, st.get(v)!));
  }
  return st;
}
/** the step again as a new function, with some values replaced */
function remake(s: Sweep, name: string, make: (b: any, copy: (v: SV, swap: Map<SV, SV>) => SV, field: (attrs: any) => SV) => Record<string, SV>): any {
  s.mod.fn(name, [], (b: any) => {
    const fields = new Map<string, SV>(), memos = new Map<Map<SV, SV>, Map<SV, SV>>();
    const field = (attrs: any) => { let f = fields.get(attrs.key); if (!f) { f = b.field({ ...attrs }) as SV; fields.set(attrs.key, f); } return f; };
    const copy = (v: SV, swap: Map<SV, SV>): SV => {
      let memo = memos.get(swap); if (!memo) memos.set(swap, (memo = new Map()));
      let r = swap.get(v) ?? memo.get(v); if (!r) { r = v.kind === 'field' ? field(at(v)) : (b[v.kind](...args(v).map(a => copy(a, swap)), { ...at(v) }) as SV); memo.set(v, r); } return r;
    };
    const out = make(b, copy, field); b.out(...Object.values(out), { keys: Object.keys(out) });
  });
  return s.mod.fn(name);
}
const outs = (fn: any): Record<string, SV> => { const t = fn.entry.terminator; return Object.fromEntries(t.args.map((a: SV, i: number) => [t.attrs.keys[i], a])); };

/** split the step where the loop between steps can be fused: first · (again …) · last */
export function rotate(s: Sweep): { first: any; again: any; last: any } | null {
  const o = outs(s.fn), st = stages(Object.values(o)), early = [...st].filter(([v, n]) => n === 0 && v.kind === 'scatter').map(([v]) => v);
  const finalStage = Math.max(...Object.values(o).map(v => (v.kind === 'field' ? 0 : st.get(v)!)));
  if (!early.length || finalStage === 0 || !Object.values(o).every(v => v.kind === 'field' || (particleOp(v) && st.get(v) === finalStage))) return null;
  const first = remake(s, 'first', (_, copy) => Object.fromEntries(early.map(v => [`+${at(v).label}`, copy(v, new Map())])));
  const body = (carry: boolean) => (_: any, copy: any, field: any) => {
    const held = new Map(early.map(v => [v, field({ key: `+${at(v).label}`, ty: at(v).ty, on: 'cell', still: false, label: at(v).label })]));
    const next = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, copy(v, held)])) as Record<string, SV>;
    if (!carry) return next;
    const later = new Map<SV, SV>(); for (const v of order(early)) if (v.kind === 'field' && next[at(v).key]) later.set(v, next[at(v).key]);
    return { ...next, ...Object.fromEntries(early.map(v => [`+${at(v).label}`, copy(v, later)])) };
  };
  return { first, again: remake(s, 'again', body(true)), last: remake(s, 'last', body(false)) };
}

// ------------------------------------------------------------------ nests
export const levelOf = (key: string): number => {
  const m = /^r(\d+)\.(?:([wo])([xyz])|(g)\.|(S))/.exec(key); if (!m) return 0;
  const r = +m[1]; return m[5] ? 4 * (r + 1) : m[4] ? 4 * r + 3 : 4 * r + { z: 1, y: 2, x: 3 }[m[3] as 'x']!;
};
const AX = ['x', 'y', 'z'];
function finish(label: string, domain: Nest['domain'], build: (S: Scalars, root: (v: V) => number) => Omit<Nest, 'fn' | 'roots' | 'slots' | 'pack' | 'stats' | 'label' | 'domain'>): Nest {
  const mod = (GK as any).module(); let S!: Scalars, shape!: ReturnType<typeof build>; const roots: V[] = [];
  mod.fn('nest', [], (b: any) => { S = new Scalars(b, levelOf); shape = build(S, v => roots.push(v) - 1); b.out(...roots); });
  const tidy = (tk as any).seq(cse, (tk as any).std.dce); mod.apply(tidy);
  const whole = mod.clone(), { slots } = splitRates(mod.fn('nest'), whole.fn('nest')); mod.apply(tidy);
  const fn = mod.fn('nest'), given = S.slots;
  return { label, domain, fn, roots: () => [...fn.entry.terminator.args], ...shape, slots, pack: params => slotValues(slots, given.map(g => numOf(params[g.param].value, g.c)) as Num[]).map(Number), stats: { sumsMerged: shape.rounds.reduce((n, r) => n + r.outer.length, 0), ops: fn.values().length } };
}
const comps = (S: Scalars, key: string, ty: FTy) => Array.from({ length: lanesOf(ty) }, (_, c) => S.in(`${key}.${c}`));
/** hand a body its inputs by component: `C.1` of a matrix is its second column */
const feeder = (S: Scalars, get: (name: string) => V[], extra: (key: string) => V[] | null) => (key: string, ty: string): V[] => {
  const e = extra(key); if (e) return e;
  const m = /^(.*)\.(\d)$/.exec(key); if (m) return get(m[1]).slice(+m[2] * 3, +m[2] * 3 + 3);
  void S; void ty; return get(key);
};

export function nests(s: Sweep, fn: any, tag: string): { list: Nest[]; grid: GridField[] } {
  const o = outs(fn), roots = Object.values(o), st = stages(roots), quiet = new Map<SV, boolean>(), all = order(roots), list: Nest[] = [], grid = new Map<string, GridField>();
  const name = (v: SV): string => at(v).label, isStill = (v: SV) => still(v, quiet);
  const use = (v: SV) => { const n = name(v); grid.set(n, { name: n, ty: at(v).ty, kind: isStill(v) ? 'still' : v.kind === 'scatter' || v.kind === 'plus' || at(v).key?.startsWith('+') ? 'sum' : 'plain' }); return n; };
  const last = Math.max(0, ...st.values());
  for (let k = 0; k <= last; k++) {
    // cells first: they never read what a particle pass of the same stage writes
    const cellOps = all.filter(v => v.kind === 'cells' && !isStill(v) && st.get(v) === k);
    if (cellOps.length) list.push(finish(cellOps.map(name).join(', '), 'cell', (S, root) => {
      const reads = new Set<string>(), memo = new Map<SV, V[]>(), here = new Set(cellOps);
      const value = (v: SV): V[] => { let r = memo.get(v); if (!r) { r = here.has(v) ? S.lower(s.bodies.fn(at(v).body).entry.terminator.args, feeder(S, n => { const m = /^(.*)@(.*)$/.exec(n), a = args(v)[at(v).names.indexOf(m ? m[1] : n)]; if (m) { reads.add(use(a)); return comps(S, `C.${name(a)}@${m[2]}`, at(a).ty); } return value(a); }, key => (key === 'cell' ? comps(S, 'cell', 'v3') : null))).flat() : (reads.add(use(v)), comps(S, `C.${name(v)}`, at(v).ty)); memo.set(v, r); } return r; };
      // a value that only this pass reads need not be stored
      const kept = cellOps.filter(v => all.some(q => args(q).includes(v) && !here.has(q)));
      const writes = kept.flatMap(v => { use(v); return value(v).map((x, c) => ({ field: name(v), c, root: root(x) })); });
      return { rounds: [], writes, reads: [...reads], clears: [] };
    }));
    const adds = all.filter(v => v.kind === 'scatter' && st.get(v) === k), state = Object.entries(o).filter(([, v]) => v.kind !== 'field' && particleOp(v) && v.kind !== 'scatter' && st.get(v) === k);
    if (!adds.length && !state.length) continue;
    list.push(finish([...new Set([...state.map(([key]) => key), ...adds.map(name)])].join(', '), 'particle', (S, root) => {
      // which loop over the 27 cells does each gather and scatter belong to?
      const rounds: { pos: SV; ops: SV[] }[] = [], roundOf = new Map<SV, number>(), after = (v: SV, seen = new Set<SV>()): number => { if (seen.has(v) || !particleOp(v)) return 0; seen.add(v); return Math.max(0, roundOf.has(v) ? roundOf.get(v)! + 1 : 0, ...args(v).filter(a => a.kind !== 'scatter').map(a => after(a, seen))); };
      const need = order([...state.map(([, v]) => v), ...adds]).filter(v => particleOp(v) && !(v.kind === 'scatter' && !adds.includes(v)));
      for (const v of [...need.filter(v => v.kind === 'gather'), ...adds]) { const least = Math.max(0, ...args(v).map(a => after(a))), pos = args(v)[0]; let i = rounds.findIndex((r, j) => j >= least && r.pos === pos); if (i < 0) i = rounds.push({ pos, ops: [] }) - 1; rounds[i].ops.push(v); roundOf.set(v, i); }
      const memo = new Map<SV, V[]>(), reads = new Set<string>(), made: Round[] = rounds.map(() => null!), h = S.slot(0, 0);
      const inputs = (v: SV, r: number, f: V[]) => feeder(S, n => { const a = args(v)[at(v).names.indexOf(n)]; if (at(a).on === 'cell') { const g = use(a); made[r].reads.includes(g) || made[r].reads.push(g); reads.add(g); return comps(S, `r${r}.g.${g}`, at(a).ty); } return value(a); },
        key => (key === 'w' ? [S.op('mul', [S.op('mul', [S.in(`r${r}.wz`), S.in(`r${r}.wy`)]), S.in(`r${r}.wx`)])] : key === 'd' ? AX.map((x, i) => S.op('mul', [S.op('sub', [S.in(`r${r}.o${x}`), f[i]]), h])) : null));
      const fracs: V[][] = [];
      const open = (r: number): V[] => { if (!made[r]) { const p = value(rounds[r].pos), f = p.map(x => S.op('add', [S.op('sub', [x, S.op('floor', [x])]), S.k(0.5)])); fracs[r] = f; made[r] = { pos: p.map(root), frac: f.map(root), inner: [], mid: [], outer: [], adds: [], reads: [] }; } return fracs[r]; };
      const sums: { inner: Map<V, number>; mid: Map<string, number>; outer: Map<string, V> }[] = rounds.map(() => ({ inner: new Map(), mid: new Map(), outer: new Map() }));
      const total = (r: number, of: V[]): V => { // the sum over 27 cells of a product, one loop at a time
        const L = 4 * r, part = (l: number) => of.filter(x => S.level(x) === L + l).reduce((a, b) => S.op('mul', [a, b]), S.k(1)), t = sums[r], m = made[r], x = part(3), y = part(2), z = part(1);
        let i = t.inner.get(x); if (i === undefined) { i = m.inner.push(root(x)) - 1; t.inner.set(x, i); }
        const ky = `${i}|${(y as any).id}`; let j = t.mid.get(ky); if (j === undefined) { j = m.mid.push({ of: i, times: root(y) }) - 1; t.mid.set(ky, j); }
        const kz = `${j}|${(z as any).id}`; let s = t.outer.get(kz); if (!s) { s = S.in(`r${r}.S${m.outer.push({ of: j, times: root(z) }) - 1}`); t.outer.set(kz, s); } return s;
      };
      const value = (v: SV): V[] => {
        let x = memo.get(v); if (x) return x;
        if (v.kind === 'field') x = comps(S, `P.${at(v).key}`, at(v).ty);
        else if (v.kind === 'each') x = S.lower(s.bodies.fn(at(v).body).entry.terminator.args, feeder(S, n => value(args(v)[at(v).names.indexOf(n)]), () => null)).flat();
        else if (v.kind === 'gather') {
          if (st.get(v) !== k) throw new Error(`${name(v)} is gathered in one pass and read in a later one: keeping a value per particle between passes is not implemented`);
          const r = roundOf.get(v)!, f = open(r), memoP = new Map();
          x = S.lower(s.bodies.fn(at(v).body).entry.terminator.args, inputs(v, r, f)).flat().map(c => {
            // terms that differ only in what varies along x are added there: one running sum instead of several
            const by = new Map<string, { coef: V; outer: V[]; inner: V[] }>();
            for (const t of S.poly(c, 4 * r, memoP).values()) { const deep = t.of.filter(q => S.level(q) === 4 * r + 3), rest = t.of.filter(q => S.level(q) !== 4 * r + 3), k = `${(t.coef as any).id}|${rest.map((q: any) => q.id).join()}`, e = by.get(k) ?? { coef: t.coef, outer: rest, inner: [] }; by.set(k, e); const wx = deep.filter(q => q.kind === 'in' && /\.w[xyz]$/.test(at(q).key)), g = deep.filter(q => !wx.includes(q)); e.inner.push(S.op('mul', [wx.reduce((a, b) => S.op('mul', [a, b]), S.k(1)), S.k(1)]), g.reduce((a, b) => S.op('mul', [a, b]), S.k(1))); }
            return S.sum([...by.values()].map(e => { const w = new Map<V, V[]>(); for (let i = 0; i < e.inner.length; i += 2) w.set(e.inner[i], [...(w.get(e.inner[i]) ?? []), e.inner[i + 1]]); return S.op('mul', [e.coef, total(r, [...e.outer, S.sum([...w].map(([x, g]) => S.op('mul', [x, S.sum(g)])))])]); }));
          });
        } else throw new Error(`${name(v)}: ${v.kind} has no value per particle`);
        memo.set(v, x); return x;
      };
      for (const v of adds) { const r = roundOf.get(v)!, f = open(r), memoP = new Map(); use(v); S.lower(s.bodies.fn(at(v).body).entry.terminator.args, inputs(v, r, f)).flat().forEach((c, i) => made[r].adds.push({ field: name(v), c: i, root: root(S.horner(S.poly(c, 4 * r, memoP))) })); }
      const writes = state.flatMap(([key, v]) => value(v).map((x, c) => ({ field: key, c, root: root(x) })));
      rounds.forEach((_, r) => open(r));
      return { rounds: made, writes, reads: [...reads], clears: [] };
    }));
  }
  void tag; return { list, grid: [...grid.values()] };
}

/** the fields that never change, for one cell, from the solid's distance at any cell */
function stillNest(s: Sweep, fields: SV[]): Nest {
  return finish(fields.map(v => at(v).label).join(', '), 'still', (S, root) => {
    const memo = new Map<string, V[]>();
    const value = (v: SV, by: number[]): V[] => { const k = `${(v as any).id}@${by}`; let r = memo.get(k); if (!r) { r = v.kind === 'field' ? comps(S, `C.${at(v).key}@${by.join()}`, at(v).ty) : S.lower(s.bodies.fn(at(v).body).entry.terminator.args, feeder(S, n => { const m = /^(.*)@(.*)$/.exec(n), a = args(v)[at(v).names.indexOf(m ? m[1] : n)], q = m ? m[2].split(',').map(Number) : [0, 0, 0]; return value(a, by.map((x, i) => x + q[i])); }, key => (key === 'cell' ? comps(S, 'cell', 'v3').map((x, i) => S.op('add', [x, S.k(by[i])])) : null))).flat(); memo.set(k, r); } return r; };
    return { rounds: [], writes: fields.flatMap(v => value(v, [0, 0, 0]).map((x, c) => ({ field: at(v).label, c, root: root(x) }))), reads: [], clears: [] };
  });
}
export interface Options { merge?: boolean; rotate?: boolean; /** the most that particles' weights may add up to in one cell. The solver reports it when a cell holds more */ occupancy?: number }
export function lower(s: Sweep, opt: Options = {}): Lowered {
  // before any rewrite: the ranges belong to the equations
  const occupancy = opt.occupancy ?? 16, r = ranges(s, occupancy, s.params[0].value as number), fix = scales(r, occupancy);
  if (opt.merge !== false) { for (let k = 0; k < 4; k++) s.mod.apply(merge(s)); s.mod.apply((tk as any).std.dce); }
  s.mod.apply(aim);
  const text = [String(s.mod.fn('step'))], cut = opt.rotate === false ? null : rotate(s), grid = new Map<string, GridField>();
  const go = (fn: any, tag: string) => { const r = nests(s, fn, tag); r.grid.forEach(g => { const have = grid.get(g.name); if (!have || g.kind === 'sum') grid.set(g.name, g); }); return r.list; };
  const step = s.mod.fn('step'); let first: Nest[] = [], again: Nest[], last: Nest[];
  if (cut) { first = go(cut.first, 'first'); again = go(cut.again, 'again'); last = go(cut.last, 'last'); text.push(String(cut.again)); } else again = last = go(step, 'step');
  // a sum starts from zero: the last pass that reads it, if it walks the cells, leaves zeros behind
  for (const l of new Set([again, last])) for (const g of grid.values()) if (g.kind === 'sum') { const readers = l.filter(n => n.reads.includes(g.name)), end = readers.at(-1); if (!end) continue; if (end.domain !== 'cell') throw new Error(`${g.name} is last read by a pass over particles: clearing it needs a pass of its own, which is not implemented`); end.clears.push(g.name); }
  const quiet = new Map<SV, boolean>(), fields = order(Object.values(outs(step))).filter(v => still(v, quiet) && [...grid.keys()].includes(at(v).label));
  return { first, again, last, still: fields.length ? stillNest(s, fields) : null, grid: [...grid.values()], text, ranges: r, fix, occupancy };
}
