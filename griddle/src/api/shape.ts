// shape.ts — solids. A Shape is an immutable tree of distance functions plus a placement; every verb returns a new one.
import { STD, LIP1 } from '../lang/std.ts';
import { compile, boundsOf, hash, signature, withGradient } from '../lang/program.ts';
import type { Instance, Path } from '../lang/program.ts';
import { NoGradient } from '../lang/grad.ts';
import type { KernelBuilder, Val } from '../lang/front.ts';
import type { V } from '../lang/ir.ts';
import { Griddled, callSite, guard } from '../problem.ts';
import type { Matter } from './matter.ts';

export type P3 = [number, number, number];
export type Box = [P3, P3];
type Arg = number | number[] | number[][];
export interface Node { op: string; args: Arg[]; kids: Node[]; fn?: Function; box: Box; slope?: number; /** a displacement of x and z alone, which drench can lay a film over */ relief?: boolean }

const grow = (b: Box, d: number): Box => [b[0].map(x => x - d) as P3, b[1].map(x => x + d) as P3];
const union = (a: Box, b: Box): Box => [a[0].map((x, i) => Math.min(x, b[0][i])) as P3, a[1].map((x, i) => Math.max(x, b[1][i])) as P3];
const cube = (x: number, y: number, z: number): Box => [[-x, -y, -z], [x, y, z]];
export const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const mul3 = (a: number[], b: number[]) => Array.from({ length: 9 }, (_, i) => { const r = Math.floor(i / 3), c = i % 3; return a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; });
export const apply3 = (m: number[], v: number[]): P3 => [0, 3, 6].map(r => m[r] * v[0] + m[r + 1] * v[1] + m[r + 2] * v[2]) as P3;
export const applyT = (m: number[], v: number[]): P3 => [0, 1, 2].map(c => m[c] * v[0] + m[3 + c] * v[1] + m[6 + c] * v[2]) as P3;
export const rotation = (axis: number[], a: number): number[] => { const l = Math.hypot(...axis), [x, y, z] = axis.map(v => v / l), c = Math.cos(a), s = Math.sin(a), t = 1 - c; return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c]; };

/** numbers are metres. 75 for a radius in a scene of plates and spoons is a forgotten mm(), so say so */
export function metres(what: string, x: number, max = 3): number {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Griddled({ code: 'not-a-length', message: `${what} is ${x === undefined ? 'missing' : String(x)}: give a length, as in mm(75)`, ...callSite() });
  if (Math.abs(x) > max) throw new Griddled({ code: 'huge', message: `${what} is ${+x.toPrecision(4)} m: did you mean mm(${+x.toPrecision(4)})?`, hint: 'plain numbers are metres; mm(75) is 0.075', ...callSite() });
  return x;
}

function emitNode(kb: KernelBuilder, n: Node, p: V, path: Path): V {
  const arg = (i: number): Val => ({ host: n.args[i], path: [...path, 'args', i] });
  const kid = (i: number, q = p) => emitNode(kb, n.kids[i], q, [...path, 'kids', i]);
  const std = (name: string, args: Val[]) => kb.apply(STD[name], args, ['std', name], 'f');
  switch (n.op) {
    case 'displace': return kb.lane('sub', [kid(0), kb.apply(n.fn!, [{ v: p }], [...path, 'fn'], 'f')]);
    case 'field': return kb.apply(n.fn!, [{ v: p }], [...path, 'fn'], 'f');
    case 'join': return kb.lane('min', [kid(0), kid(1)]);
    case 'both': return kb.lane('max', [kid(0), kid(1)]);
    case 'blend': case 'carve': return std(n.op, [{ v: kid(0) }, { v: kid(1) }, arg(0)]);
    case 'shell': return kb.lane('sub', [kb.lane('abs', [kid(0)]), kb.val(arg(0))]);
    case 'stretch': { const s = kb.val(arg(0)); return kb.lane('mul', [kid(0, kb.lane('div', [p, s])), kb.val(arg(1))]); }
    case 'warp': return kid(0, kb.apply(n.fn!, [{ v: p }], [...path, 'fn'], 'v3'));
    case 'place': {
      const q = kb.lane('sub', [p, kb.val(arg(0))]);
      if (n.args.length === 1) return kid(0, q);
      return kid(0, kb.op('vec', [1, 2, 3].map(i => kb.op('dot', [q, kb.val(arg(i))], { ty: 'f' })), { ty: 'v3' }));
    }
  }
  const d = std(n.op, [{ v: p }, ...n.args.map((_, i) => arg(i))]);
  return LIP1.has(n.op) ? kb.op('bound', [d, p], { lip: 1, ty: 'f' }) : d;
}

export interface Placed { shape: ShapeImpl; sdf: Instance; exact: boolean; lip: number; world: Box }
const COMPILED = new WeakMap<Node, { sdf: Instance; exact: boolean; lip: number }>();

export class ShapeImpl {
  node: Node; pos: P3; rot: number[]; matter: Matter | null; tag: string;
  constructor(node: Node, pos: P3 = [0, 0, 0], rot: number[] = I3, matter: Matter | null = null, tag = '') { this.node = node; this.pos = pos; this.rot = rot; this.matter = matter; this.tag = tag; }
  /** @internal */ _with(o: Partial<ShapeImpl>): Shape { return wrap(new ShapeImpl(o.node ?? this.node, o.pos ?? this.pos, o.rot ?? this.rot, o.matter ?? this.matter, o.tag ?? this.tag)); }
  /** @internal */ _node(op: string, args: Arg[], kids: Node[], box: Box, fn?: Function): Shape { return this._with({ node: { op, args, kids, box, fn } }); }
  /** @internal this shape as a part of another one: its placement becomes part of its distance function */
  _part(): Node {
    if (this.rot === I3 && this.pos.every(x => x === 0)) return this.node;
    const cols = [0, 1, 2].map(c => [this.rot[c], this.rot[3 + c], this.rot[6 + c]]);
    return { op: 'place', args: this.rot === I3 ? [this.pos] : [this.pos, ...cols], kids: [this.node], box: worldBox(this.node.box, this.pos, this.rot) };
  }

  /** @internal another shape as this one sees it, so that parts meet where they were placed */
  _seen(o: Shape): Node {
    if (this.rot === I3 && this.pos.every(x => x === 0)) return o._part();
    const T = [0, 1, 2].flatMap(r => [this.rot[r], this.rot[3 + r], this.rot[6 + r]]);
    return o._with({ pos: applyT(this.rot, o.pos.map((x, i) => x - this.pos[i])), rot: this.rot === I3 ? o.rot : mul3(T, o.rot) })._part();
  }

  // ---- form
  /** move the surface out by a field of heights: p => metres */
  displace(f: Function): Shape {
    const probe = compile({ fn: f }, 'field', 'displace', kb => [kb.apply(f, [{ v: kb.input('p', 'v3') }], ['fn'], 'f')]);
    const b = boundsOf(probe, grow(this.node.box, 0.02))[0];
    if (!Number.isFinite(b.hi[0])) throw new Griddled({ code: 'unbounded', message: 'this displacement has no largest value, so the object has no size', hint: 'a division by something that can be zero is the usual cause', ...callSite() });
    return this._node('displace', [], [this.node], grow(this.node.box, Math.max(0, b.hi[0])), f);
  }
  /** the small things on a surface, as a height: p => metres. Like displace, but remembered: settle bends what is under it, and a film from drench fills its hollows and shines in one piece */
  relief(f: Function): Shape { const s = this.displace(f); return s._with({ node: { ...s.node, relief: true } }); }
  /** melt together with another shape over a width k. Both stay where they were placed */
  blend(o: Shape, k: number): Shape { const n = this._seen(o); return this._node('blend', [metres('the blend width', k)], [this.node, n], grow(union(this.node.box, n.box), k / 4)); }
  /** one shape made of two */
  join(o: Shape): Shape { const n = this._seen(o); return this._node('join', [], [this.node, n], union(this.node.box, n.box)); }
  /** take another shape away; k softens the cut's edge */
  cut(o: Shape, k = 1e-4): Shape { return this._node('carve', [metres('the edge softness', k)], [this.node, this._seen(o)], this.node.box); }
  /** keep only what is inside both */
  keep(o: Shape): Shape { const n = this._seen(o); return this._node('both', [], [this.node, n], this.node.box); }
  /** a hollow skin, `thick` metres wide */
  shell(thick: number): Shape { return this._node('shell', [metres('the skin', thick) / 2], [this.node], grow(this.node.box, thick / 2)); }
  /** scale each axis; one number squashes the height */
  squash(y: number): Shape { return this.stretch(1, y, 1); }
  /** stretch along x, y and z */
  stretch(x: number, y = x, z = x): Shape { return this._node('stretch', [[x, y, z], Math.min(x, y, z)], [this.node], this.node.box.map(c => [c[0] * x, c[1] * y, c[2] * z]) as Box); }
  /** bend space before measuring: p => another point. Give the box if the shape grows */
  warp(f: Function, grown = 0): Shape { return this._node('warp', [], [this.node], grow(this.node.box, grown), f); }

  /** a promise about your own field: moving 1 m changes it by at most k. The tracer then takes steps that suit k instead
   *  of its own careful measurement. Too small a k shows as holes */
  slope(k: number): Shape { return this._with({ node: { ...this.node, slope: k } }); }

  // ---- place
  /** put its middle there */
  at(x: number, y = 0, z = 0): Shape { [x, y, z].forEach(v => metres('a position', v, 20)); return this._with({ pos: [x, y, z] }); }
  /** slide on the table: right, then towards you */
  nudge(dx: number, dz = 0): Shape { return this._with({ pos: [this.pos[0] + dx, this.pos[1], this.pos[2] + dz] }); }
  /** move it up */
  lift(dy: number): Shape { return this._with({ pos: [this.pos[0], this.pos[1] + dy, this.pos[2]] }); }
  /** turn about the vertical */
  spin(a: number): Shape { return this._with({ rot: mul3(rotation([0, 1, 0], a), this.rot) }); }
  /** lean over by `a`, towards the compass direction `dir` */
  tilt(a: number, dir = 0): Shape { return this._with({ rot: mul3(rotation([Math.cos(dir), 0, -Math.sin(dir)], a), this.rot) }); }
  /** lower (or raise) until it just touches what is below */
  /** put it on something: over its middle, moved by dx and dz, and lowered until they touch */
  on(what: Shape | Group, dx = 0, dz = 0): Shape { const c = what.center, b = this.box; return this._with({ pos: [c[0] + dx, this.pos[1] + what.box[1][1] - b[0][1] + 0.01, c[2] + dz] }).restOn(what); }
  /** lower it from where it is until it touches */
  restOn(...what: (Shape | Group)[]): Shape { return this.lift(-dropGap([this], solids(what))); }

  /** what it is made of */
  of(m: Matter): Shape { return this._with({ matter: m }); }
  /** a name for messages and for the Kernels tab */
  named(tag: string): Shape { return this._with({ tag }); }

  // ---- questions
  /** the corners of a box around it */
  get box(): Box { return worldBox(this.node.box, this.pos, this.rot); }
  /** the highest point above its middle */
  get top(): P3 { const q = this.pos; return [q[0], heightAt([this], q[0], q[2]), q[2]]; }
  /** the middle of its box */
  get center(): P3 { const b = this.box; return b[0].map((x, i) => (x + b[1][i]) / 2) as P3; }

  /** @internal lip: the slope the tracer steps by; proved: the bound interval arithmetic can guarantee */
  _compiled(): { sdf: Instance; exact: boolean; lip: number; proved: number } {
    let c = COMPILED.get(this.node);
    if (!c) {
      let exact = true;
      const make = (grad: boolean) => compile(this.node, grad ? 'sdf' : 'sdf-plain', this.tag || this.node.op, kb => { const d = emitNode(kb, this.node, kb.input('p', 'v3'), []); return grad ? withGradient(kb, d) : [d]; });
      let sdf: Instance;
      try { sdf = make(true); } catch (e) { if (!(e instanceof NoGradient)) throw e; exact = false; sdf = make(false); }
      const box = grow(this.node.box, 0.005), proved = boundsOf(sdf, box)[0].lip, lip = this.node.slope ? this.node.slope : proved <= 1.3 ? proved : Math.min(proved, Math.max(1, 1.2 * steepest(sdf, box) + 0.05));
      c = { sdf, exact: exact && sdf.program.roots.length === 2, lip, proved };
      COMPILED.set(this.node, c);
    }
    return c;
  }
  /** @internal distance from a world point */
  _dist(x: number, y: number, z: number): number { const c = this._compiled(), q = applyT(this.rot, [x - this.pos[0], y - this.pos[1], z - this.pos[2]]); return c.sdf.program.js()(q[0], q[1], q[2], c.sdf.data); }
  /** @internal */ _solids(): ShapeImpl[] { return [this]; }
}
const spread = (box: Box, i: number) => [0.8191725134, 0.6710436067, 0.5497004779].map((g, k) => box[0][k] + ((i * g) % 1) * (box[1][k] - box[0][k]));
/** the steepest slope found at 700 points of the box. The proof adds up terms that never peak together and is often four
 *  times too careful, which costs four times the steps. The tracer looks for a change of sign, so should a sharper spot
 *  hide between the points, what can go wrong is a missed sliver, not a hole */
function steepest(sdf: Instance, box: Box): number {
  const f = sdf.program.js(), d = sdf.data, e = 1e-5; let most = 0;
  for (let i = 1; i <= 700; i++) {
    const [x, y, z] = spread(box, i);
    const g = Math.hypot(f(x + e, y, z, d) - f(x - e, y, z, d), f(x, y + e, z, d) - f(x, y - e, z, d), f(x, y, z + e, d) - f(x, y, z - e, d)) / (2 * e);
    if (g > most) most = g;
  }
  return most;
}
export type Shape = ShapeImpl;
const wrap = (s: ShapeImpl): Shape => guard(s, 'a shape');

export function worldBox(b: Box, pos: P3, rot: number[]): Box {
  const c = b[0].map((x, i) => (x + b[1][i]) / 2), h = b[0].map((x, i) => (b[1][i] - x) / 2), w = apply3(rot, c);
  const e = [0, 3, 6].map(r => Math.abs(rot[r]) * h[0] + Math.abs(rot[r + 1]) * h[1] + Math.abs(rot[r + 2]) * h[2]);
  return [w.map((x, i) => x - e[i] + pos[i]) as P3, w.map((x, i) => x + e[i] + pos[i]) as P3];
}

/** several solids that belong together: a stack, a handful of berries */
export class GroupImpl {
  items: Shape[];
  constructor(items: Shape[]) { this.items = items; }
  /** @internal */ _map(f: (s: Shape) => Shape): Group { return guard(new GroupImpl(this.items.map(f)), 'a group'); }
  /** put all of it on something, over its middle, moved by dx and dz, and lowered until they touch */
  on(what: Shape | Group, dx = 0, dz = 0): Group { const c = what.center, b = this.box, m = this.center; return this.at(c[0] + dx - m[0], what.box[1][1] - b[0][1] + 0.01, c[2] + dz - m[2]).restOn(what); }
  /** let it down until it touches */
  restOn(...what: (Shape | Group)[]): Group { const d = dropGap(this.items, solids(what)); return this._map(s => s.lift(-d)); }
  /** move all of it there */
  at(x: number, y = 0, z = 0): Group { return this._map(s => s._with({ pos: [s.pos[0] + x, s.pos[1] + y, s.pos[2] + z] })); }
  /** move it sideways */
  nudge(dx: number, dz = 0): Group { return this._map(s => s.nudge(dx, dz)); }
  /** move it up */
  lift(dy: number): Group { return this._map(s => s.lift(dy)); }
  /** turn it about the vertical */
  spin(a: number): Group { const r = rotation([0, 1, 0], a); return this._map(s => s._with({ rot: mul3(r, s.rot), pos: apply3(r, s.pos) })); }
  /** lean all of it over by `a`, towards the compass direction `dir` */
  tilt(a: number, dir = 0): Group { const r = rotation([Math.cos(dir), 0, -Math.sin(dir)], a); return this._map(s => s._with({ rot: mul3(r, s.rot), pos: apply3(r, s.pos) })); }
  /** what all of it is made of */
  of(m: Matter): Group { return this._map(s => s.of(m)); }
  /** the corners of a box around it */
  get box(): Box { return this.items.map(s => s.box).reduce(union); }
  /** the highest point of its last piece */
  get top(): P3 { const b = this.box, x = this.items.at(-1)!.pos[0], z = this.items.at(-1)!.pos[2]; return [x, heightAt(this.items, x, z) || b[1][1], z]; }
  /** the middle of its box */
  get center(): P3 { const b = this.box; return b[0].map((x, i) => (x + b[1][i]) / 2) as P3; }
  /** @internal */ _solids(): ShapeImpl[] { return this.items; }
}
export type Group = GroupImpl;
/** a smooth line through the points, as more points: for the profile of a lathe */
export const curve = (points: number[][], steps = 4): number[][] => {
  const at = (i: number) => points[Math.max(0, Math.min(points.length - 1, i))], out: number[][] = [];
  for (let i = 0; i < points.length - 1; i++) for (let k = 0; k < steps; k++) { const t = k / steps, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]; out.push(b.map((_, j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3))); }
  return [...out, points.at(-1)!].map(([r, y]) => [Math.max(0, r), y]);
};
/** several shapes, or groups, as one thing */
export const group = (items: (Shape | Group)[]): Group => guard(new GroupImpl(items.flatMap(s => (s instanceof GroupImpl ? s.items : [s as Shape]))), 'a group');
const solids = (w: (Shape | Group)[]): ShapeImpl[] => w.flatMap(x => { if (!x || typeof (x as any)._solids !== 'function') throw new Griddled({ code: 'not-solid', message: 'restOn needs something solid that is already in the scene', hint: 'put the thing below first, then use s.<its name>', ...callSite() }); return x._solids(); });

// ---- resting: the smallest vertical gap between the underside of some shapes and the top of others
const RESTS = new Map<string, number>();
const keyOf = (s: ShapeImpl) => `${s._compiled().sdf.program.id}:${Array.from(s._compiled().sdf.data).join()}:${s.rot.join()}`;
/** the highest (dir -1, looking down) or lowest (dir 1, looking up) surface at (x, z) */
export function surface(list: ShapeImpl[], x: number, z: number, dir: 1 | -1): number {
  let best = dir < 0 ? -Infinity : Infinity;
  for (const s of list) {
    const b = s.box; if (x < b[0][0] || x > b[1][0] || z < b[0][2] || z > b[1][2]) continue;
    const step = 1 / Math.max(1, Math.min(4, s._compiled().lip));
    let y = dir < 0 ? b[1][1] + 1e-3 : b[0][1] - 1e-3;
    for (let i = 0; i < 200; i++) {
      const d = s._dist(x, y, z);
      if (d < 3e-5) { best = dir < 0 ? Math.max(best, y) : Math.min(best, y); break; }
      y += dir * d * step;
      if (dir < 0 ? y < b[0][1] || y < best : y > b[1][1] || y > best) break;
    }
  }
  return best;
}
export function heightAt(list: ShapeImpl[], x: number, z: number): number { const y = surface(list, x, z, -1); return Number.isFinite(y) ? y : Math.max(...list.map(s => s.box[1][1])); }
function dropGap(items: ShapeImpl[], onto: ShapeImpl[]): number {
  const o = items[0].pos;
  const rel = (s: ShapeImpl) => `${keyOf(s)}@${s.pos.map((v, i) => (v - (i === 1 ? items[0].pos[1] : o[i])).toFixed(6)).join()}`;
  const key = hash(items.map(rel).join('|') + '=>' + onto.map(rel).join('|'));
  const known = RESTS.get(key); if (known !== undefined) return known;
  const b = items.map(s => s.box).reduce(union);
  let gap = Infinity;
  const n = 17;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = b[0][0] + ((i + 0.5) / n) * (b[1][0] - b[0][0]), z = b[0][2] + ((j + 0.5) / n) * (b[1][2] - b[0][2]);
    const under = surface(items, x, z, 1); if (under === Infinity) continue;
    const over = surface(onto, x, z, -1); if (over === -Infinity) continue;
    gap = Math.min(gap, under - over);
  }
  if (gap === Infinity) throw new Griddled({ code: 'nothing-below', message: 'there is nothing below this to rest on', hint: 'a.on(b, dx, dz) moves it over b first; or place it above with at() yourself', ...callSite() });
  if (RESTS.size > 5000) RESTS.clear();
  RESTS.set(key, gap);
  return gap;
}

const prim = (op: string, args: Arg[], box: Box): Shape => wrap(new ShapeImpl({ op, args, kids: [], box }));
export const shape = guard({
  /** a ball around the origin */
  sphere: (r: number) => prim('sphere', [metres('the radius', r)], cube(r, r, r)),
  /** width, height and depth, and how far the edges are rounded */
  box: (w: number, h: number, d: number, round = 0) => { [w, h, d].forEach((x, i) => metres(['the width', 'the height', 'the depth'][i], x, 20)); return prim('box', [w, h, d, Math.min(round, Math.min(w, h, d) / 2.01)], cube(w / 2, h / 2, d / 2)); },
  /** standing upright */
  cylinder: (r: number, h: number, round = 0) => prim('cylinder', [metres('the radius', r), metres('the height', h), Math.min(round, h / 2.01, r / 1.01)], cube(r, h / 2, r)),
  /** an upright cylinder with half a ball on each end; h is the length between the balls */
  capsule: (r: number, h: number) => prim('capsule', [metres('the radius', r), metres('the height', h)], cube(r, h / 2 + r, r)),
  /** a lying ring: from the middle to the middle of the tube, and the radius of the tube */
  torus: (R: number, r: number) => prim('torus', [metres('the ring', R), metres('the thickness', r)], cube(R + r, r, R + r)),
  /** an upright cone, cut off at the top: the radius at the bottom and at the top */
  cone: (bottom: number, top: number, h: number, round = 0) => { const r = Math.max(metres('the bottom radius', bottom), metres('the top radius', top)); return prim('cone', [bottom, top, metres('the height', h), Math.min(round, h / 2.01, bottom / 1.01, top / 1.01)], cube(r, h / 2, r)); },
  /** an upright column with so many sides */
  prism: (sides: number, r: number, h: number, round = 0) => prim('prism', [sides, metres('the radius', r), metres('the height', h), round], cube(r, h / 2, r)),
  /** a profile [[radius, height], …] turned around the vertical */
  lathe: (points: number[][], thick: number) => { const r = Math.max(...points.map(p => p[0])) + thick / 2, y = points.map(p => p[1]); return prim('lathe', [points, metres('the thickness', thick)], [[-r, Math.min(...y) - thick / 2, -r], [r, Math.max(...y) + thick / 2, r]]); },
  /** your own distance function, and the box it lives in */
  field: (f: Function, w: number, h = w, d = w) => wrap(new ShapeImpl({ op: 'field', args: [], kids: [], fn: f, box: cube(w / 2, h / 2, d / 2) })),
  /** a table top: a wide slab whose upper face is at y = 0 */
  table: (w = 1.6, d = w) => prim('box', [w, 0.04, d, 0.002], cube(w / 2, 0.02, d / 2)).at(0, -0.02, 0),
}, 'shape');
export { signature };
