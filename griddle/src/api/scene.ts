// scene.ts — a scene is a function that puts named things. The workbench runs it again whenever a knob moves, so inside it
// knobs are plain numbers and everything is ordinary JavaScript.
import { ShapeImpl, GroupImpl, group, metres } from './shape.ts';
import type { Group, P3, Shape } from './shape.ts';
import { LightImpl } from './light.ts';
import type { Light } from './light.ts';
import { LiquidImpl } from './liquid.ts';
import type { Liquid } from './liquid.ts';
import { rng } from './random.ts';
import type { Rng } from './random.ts';
import { Griddled, callSite, guard, near, settings } from '../problem.ts';
import type { Problem } from '../problem.ts';
import { parseColor } from '../lang/builtins.ts';

export type KnobValue = number | string | boolean;
export interface Knob { name: string; kind: 'range' | 'count' | 'color' | 'toggle' | 'pick'; value: KnobValue; initial: KnobValue; min?: number; max?: number; step?: number; log?: boolean; unit?: string; options?: string[]; swatches?: string[]; about?: string }
export interface Camera { focal: number; f: number; pos: P3; look: P3; focus: P3; blades: number }
export interface Sky { top: P3; horizon: P3; ground: P3; power: number }
export interface Look { exposure: number | 'auto'; ev: number; tone: 'film' | 'agx' | 'plain'; warm: number; grain: number; bounces: number; caustics: 'auto' | 'photons' | 'path' | 'off'; vignette: number }
export interface SceneData {
  name: string; about: string; knobs: Knob[]; solids: ShapeImpl[]; lights: LightImpl[]; liquids: { name: string; liquid: LiquidImpl }[];
  camera: Camera; sky: Sky; look: Look; seconds: number; show: number; problems: Problem[]; names: string[];
}
type Thing = Shape | Group | Light | Light[] | Liquid;
/** warnings from functions that do not know the scene they run in, such as scatter */
let building: SceneBuilder | null = null;
const warn = (p: Omit<Problem, 'severity'>) => building?._d.problems.push({ severity: 'warning', ...p, ...callSite() });
type Solid = Shape | Group;
const axes = (pos: P3, look: P3) => { const n = (v: number[]) => { const l = Math.hypot(...v) || 1; return v.map(x => x / l) as P3; }, x3 = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; const z = n(look.map((v, i) => v - pos[i])), x = n(x3(z, [0, 1, 0])); return { x, y: x3(x, z), z }; };

class CameraBuilder {
  c: Camera = { focal: 0.05, f: 4, pos: [0, 0.25, 0.7], look: [0, 0.03, 0], focus: [0, 0.03, 0], blades: 0 };
  focused = false;
  /** focal length and f-number: lens(mm(85), 2.8) */
  lens(focal: number, f = this.c.f): this { this.c.focal = metres('the focal length', focal, 1); this.c.f = f; return this; }
  /** where the camera stands */
  at(x: number, y: number, z: number): this { this.c.pos = [x, y, z]; return this; }
  /** the point it looks at */
  look(p: P3 | { center: P3 }): this { this.c.look = Array.isArray(p) ? p : p.center; if (!this.focused) this.c.focus = this.c.look; return this; }
  /** the point that is sharp */
  focus(p: P3 | { center: P3 }): this { this.focused = true; this.c.focus = Array.isArray(p) ? p : p.center; return this; }
  /** stand where the thing fills this share of the picture, and focus on its front. turn: around it, up: above it, in radians */
  frame(what: Solid | Solid[], o: { turn?: number; up?: number; fill?: number } = {}): this { settings('frame', 'turn up fill', o); this.framed = { what: Array.isArray(what) ? what : [what], turn: 0, up: 0.35, fill: 0.6, ...o }; return this; }
  framed: { what: Solid[]; turn: number; up: number; fill: number } | null = null;
  /** @internal done last, when the lens is known */
  _settle(): void {
    if (!this.framed) return; const { what, turn, up, fill } = this.framed, S = what.flatMap(w => w._solids() as ShapeImpl[]), bs = S.map(s => s.box);
    const lo = [0, 1, 2].map(i => Math.min(...bs.map(b => b[0][i]))), hi = [0, 1, 2].map(i => Math.max(...bs.map(b => b[1][i]))), mid = lo.map((x, i) => (x + hi[i]) / 2) as P3;
    const away: P3 = [Math.cos(up) * Math.sin(turn), Math.sin(up), Math.cos(up) * Math.cos(turn)], { x, y, z } = axes(mid.map((v, i) => v + away[i]) as P3, mid), tx = (fill * 0.018) / this.c.focal, ty = tx / 1.6; let far = 0;
    for (let k = 0; k < 8; k++) { const q = [0, 1, 2].map(i => (k >> i & 1 ? hi[i] : lo[i]) - mid[i]), on = (a: P3) => a[0] * q[0] + a[1] * q[1] + a[2] * q[2]; far = Math.max(far, Math.abs(on(x)) / tx - on(z), Math.abs(on(y)) / ty - on(z)); }
    this.c.pos = mid.map((v, i) => v + away[i] * far) as P3; this.c.look = mid;
    if (this.focused) return; let p = this.c.pos; // walk towards the middle until something is there
    for (let i = 0; i < 300; i++) { const d = Math.min(...S.map(s => s._dist(p[0], p[1], p[2]))); if (d < 1e-4) break; p = p.map((v, k) => v + z[k] * d * 0.5) as P3; if (p.reduce((a, v, k) => a + (v - mid[k]) * z[k], 0) > 0) { p = mid; break; } }
    this.c.focus = p;
  }
  /** an iris with n straight sides, for polygonal highlights */
  /** the number of blades of the iris: lamps out of focus take its shape */
  blades(n: number): this { this.c.blades = n; return this; }
}

export class SceneBuilder {
  _d: SceneData; _given: Record<string, KnobValue>; _things = new Map<string, Thing>();
  constructor(name: string, given: Record<string, KnobValue>) {
    this._given = given;
    this._d = { name, about: '', knobs: [], solids: [], lights: [], liquids: [], camera: new CameraBuilder().c, sky: { top: [0.35, 0.42, 0.55], horizon: [0.75, 0.72, 0.68], ground: [0.22, 0.19, 0.16], power: 0.6 }, look: { exposure: 'auto', ev: 0, tone: 'film', warm: 0, grain: 0, bounces: 10, caustics: 'auto', vignette: 0.15 }, seconds: 0, show: 0, problems: [], names: [] };
  }
  _knob<T extends KnobValue>(k: Omit<Knob, 'value'>): T {
    if (this._d.knobs.some(q => q.name === k.name)) throw new Griddled({ code: 'knob-twice', message: `there are two knobs called "${k.name}"`, ...callSite() });
    const value = this._given[k.name] !== undefined && typeof this._given[k.name] === typeof k.initial ? this._given[k.name] : k.initial;
    if (k.kind === 'color') parseColor(value as string);
    this._d.knobs.push({ ...k, value });
    return value as T;
  }
  /** a slider. Inside the scene it is just its value */
  range(name: string, o: { min: number; max: number; value: number; step?: number; log?: boolean; unit?: string; about?: string }): number { settings('range', 'min max value step log unit about', o); return this._knob({ name, kind: 'range', initial: o.value, ...o } as any); }
  /** a knob for a whole number */
  count(name: string, o: { min: number; max: number; value: number; about?: string }): number { settings('count', 'min max value about', o); return this._knob({ name, kind: 'count', initial: o.value, step: 1, ...o } as any); }
  /** a knob for a colour: anywhere a colour can stand, its value can. swatches are a few more to choose from with one click */
  color(name: string, value: string, o: string | { about?: string; swatches?: string[] } = {}): string {
    const { about, swatches = [] } = typeof o === 'string' ? { about: o } as { about?: string; swatches?: string[] } : (settings('color', 'about swatches', o), o);
    const [initial, ...more] = [value, ...swatches].map(c => { parseColor(c); return (c.length === 4 ? `#${[...c.slice(1)].map(x => x + x).join('')}` : c).toLowerCase(); });
    return this._knob({ name, kind: 'color', initial, swatches: [...new Set([initial, ...more])], about });
  }
  /** a knob that is on or off */
  toggle(name: string, value: boolean, about?: string): boolean { return this._knob({ name, kind: 'toggle', initial: value, about }); }
  /** a knob with a few named choices */
  pick(name: string, options: string[], value = options[0], about?: string): string { return this._knob({ name, kind: 'pick', initial: value, options, about }); }

  /** place a thing under a name; it is then s.<name> */
  put<T extends Thing>(name: string, thing: T): T {
    if (this._things.has(name)) throw new Griddled({ code: 'name-twice', message: `there is already something called "${name}"`, ...callSite() });
    if (name in this) throw new Griddled({ code: 'name-taken', message: `"${name}" is a verb of the scene: pick another name`, ...callSite() });
    const d = this._d;
    if (thing instanceof ShapeImpl) d.solids.push(thing.named(name));
    else if (thing instanceof GroupImpl) thing.items.forEach((s, i) => d.solids.push(s.named(`${name}[${i}]`)));
    else if (thing instanceof LightImpl) d.lights.push(thing);
    else if (Array.isArray(thing)) d.lights.push(...(thing as LightImpl[]));
    else if (thing instanceof LiquidImpl) d.liquids.push({ name, liquid: thing });
    else throw new Griddled({ code: 'not-a-thing', message: `put("${name}", …) needs a shape, a group, a light or a liquid`, ...callSite() });
    this._things.set(name, thing); d.names.push(name);
    return thing;
  }
  /** the camera: s.camera(c => c.lens(mm(85), 4).frame(s.cup)) */
  camera(f: (c: CameraBuilder) => unknown): void { if (typeof f !== 'function') throw new Griddled({ code: 'not-a-function', message: 'camera(…) takes a function that is handed the camera', hint: 's.camera(c => c.lens(mm(50), 4).at(0, cm(10), cm(30)).look([0, 0, 0]))', ...callSite() }); const c = new CameraBuilder(); f(guard(c, 'the camera')); c._settle(); this._d.camera = c.c; }
  /** the point that appears at (x, y) in the picture, `far` metres away: x from -1 (left edge) to 1, y upwards on the same scale. Call it after camera() */
  inView(x: number, y: number, far: number): P3 { const c = this._d.camera, A = axes(c.pos, c.look), t = 0.018 / c.focal; return c.pos.map((v, i) => v + far * (A.z[i] + t * (x * A.x[i] + y * A.y[i]))) as P3; }
  /** the light from all around: { top, horizon, ground, power } */
  sky(o: { top?: string; horizon?: string; ground?: string; power?: number }): void { settings('sky', 'top horizon ground power', o); const s = this._d.sky; this._d.sky = { top: o.top ? parseColor(o.top) : s.top, horizon: o.horizon ? parseColor(o.horizon) : s.horizon, ground: o.ground ? parseColor(o.ground) : s.ground, power: o.power ?? s.power }; }
  /** how the picture is taken: { exposure, ev, tone: film | agx | plain, warm, grain, vignette, bounces, caustics: auto | photons | path | off } */
  look(o: Partial<Look>): void { settings('look', Object.keys(this._d.look).join(' '), o); Object.assign(this._d.look, o); }
  /** how long the liquid runs, and the moment to show first */
  clock(o: { seconds: number; show?: number }): void { settings('clock', 'seconds show', o); this._d.seconds = o.seconds; this._d.show = o.show ?? o.seconds; }
  /** one line about the scene, shown in the gallery */
  about(text: string): void { this._d.about = text; }
}
export interface SceneDef { name: string; build(given?: Record<string, KnobValue>): SceneData }
export function scene(name: string, f: (s: any) => void): SceneDef {
  return {
    name,
    build(given = {}) {
      const b = new SceneBuilder(name, given);
      const s = new Proxy(b, {
        get(t: any, k) {
          if (typeof k !== 'string' || k in t) return typeof t[k] === 'function' ? t[k].bind(t) : t[k];
          if (t._things.has(k)) return t._things.get(k);
          const c = near(k, [...t._things.keys(), 'put', 'range', 'count', 'color', 'toggle', 'pick', 'camera', 'inView', 'sky', 'look', 'clock', 'about']);
          throw new Griddled({ code: 'no-thing', message: `nothing called "${k}" has been put in the scene yet${c ? `: did you mean ${c}?` : ''}`, ...callSite() });
        },
      });
      const outer = building; building = b; try { f(s); } finally { building = outer; }
      return b._d;
    },
  };
}

/** one on top of the other: each is lowered until it touches the one below */
export function pile(n: number, f: (i: number, r: Rng) => Shape, seed = 1): Group {
  const items: Shape[] = [];
  for (let i = 0; i < n; i++) { const s = f(i, rng(seed * 1009 + i)); items.push(i ? s.lift(items[i - 1].box[1][1] - s.box[0][1] + 0.002).restOn(items[i - 1]) : s); }
  return group(items);
}
/** n places in a line along x, `step` apart and centred: f(x, i, u), u from 0 to 1 */
export const row = (n: number, step: number, f: (x: number, i: number, u: number) => Solid): Group => group(Array.from({ length: n }, (_, i) => f((i - (n - 1) / 2) * step, i, n > 1 ? i / (n - 1) : 0)));
/** n places on a circle: f(x, z, angle, i) */
export const around = (n: number, r: number, f: (x: number, z: number, a: number, i: number) => Solid): Group => group(Array.from({ length: n }, (_, i) => { const a = (2 * Math.PI * i) / n; return f(r * Math.sin(a), r * Math.cos(a), a, i); }));
/** n things strewn over something, not touching each other or `avoid`. Says so when there is no room for all of them */
export function scatter(n: number, o: { on: Shape | Group; avoid?: Shape | Group | (Shape | Group)[]; from?: number; to?: number; around?: number[]; seed?: number }, f: (i: number, r: Rng) => Shape): Group { settings('scatter', 'on avoid from to around seed', o);
  const items: Shape[] = [], c = o.around ?? [0, 0], r = rng((o.seed ?? 1) * 104729);
  const avoid = o.avoid ? (Array.isArray(o.avoid) ? o.avoid : [o.avoid]).flatMap(a => a._solids()) : [];
  const half = (s: ShapeImpl) => Math.max(s.box[1][0] - s.box[0][0], s.box[1][2] - s.box[0][2]) / 2;
  const reach = o.to ?? half(o.on._solids()[0] as ShapeImpl) * 0.85;
  for (let i = 0; i < n; i++) {
    const s = f(i, rng((o.seed ?? 1) * 7907 + i)), hs = half(s);
    for (let k = 0; k < 60; k++) {
      const a = r.angle(), d = Math.sqrt(r.in((o.from ?? 0) ** 2, reach ** 2)), x = c[0] + d * Math.cos(a), z = c[1] + d * Math.sin(a);
      const clear = items.every(q => Math.hypot(q.pos[0] - x, q.pos[2] - z) > (half(q) + hs) * 0.98) && avoid.every(q => q._dist(x, Math.min(Math.max(s.center[1], q.box[0][1] + hs), q.box[1][1]), z) > hs);
      if (!clear) continue;
      const above = s._with({ pos: [x, o.on.box[1][1] + 0.05, z] });
      try { items.push(above.restOn(o.on)); } catch (e) { if ((e as any)?.problem?.code !== 'nothing-below') throw e; continue; }
      break;
    }
  }
  if (items.length < n) warn({ code: 'no-room', message: `scatter found room for ${items.length} of ${n}`, hint: 'make the things smaller, the area larger (to), or ask for fewer' });
  if (!items.length) throw new Griddled({ code: 'no-room', message: `scatter found no room for any of the ${n} things`, hint: 'the area is from `from` to `to` metres around the middle', ...callSite() });
  return group(items);
}
/** a recipe for a shape, with named settings and their defaults */
export function asset<T extends Record<string, unknown>>(name: string, f: (set: T, r: Rng) => Shape | Group, defaults: T = {} as T) {
  return (o: Partial<T> & { seed?: number } = {}) => {
    for (const k of Object.keys(o)) if (k !== 'seed' && !(k in defaults)) { const s = near(k, Object.keys(defaults)); throw new Griddled({ code: 'no-setting', message: `${name} has no setting "${k}"${s ? `: did you mean "${s}"?` : ''}`, ...callSite() }); }
    const made = f({ ...defaults, ...o } as T, rng(((o.seed ?? 0) + 1) * 6133));
    if (!made) throw new Griddled({ code: 'asset-empty', message: `the asset "${name}" returned nothing`, hint: 'end its function with return', ...callSite() });
    return made;
  };
}
