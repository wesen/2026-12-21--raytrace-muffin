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
import { Griddled, callSite, guard, near } from '../problem.ts';
import type { Problem } from '../problem.ts';
import { parseColor } from '../lang/builtins.ts';

export type KnobValue = number | string | boolean;
export interface Knob { name: string; kind: 'range' | 'count' | 'color' | 'toggle' | 'pick'; value: KnobValue; initial: KnobValue; min?: number; max?: number; step?: number; log?: boolean; unit?: string; options?: string[]; about?: string }
export interface Camera { focal: number; f: number; pos: P3; look: P3; focus: P3; blades: number }
export interface Sky { top: P3; horizon: P3; ground: P3; power: number }
export interface Look { exposure: number | 'auto'; ev: number; tone: 'film' | 'agx' | 'plain'; warm: number; grain: number; bounces: number; shadows: 'straight' | 'path' | 'photons'; vignette: number }
export interface SceneData {
  name: string; about: string; knobs: Knob[]; solids: ShapeImpl[]; lights: LightImpl[]; liquids: { name: string; liquid: LiquidImpl }[];
  camera: Camera; sky: Sky; look: Look; seconds: number; show: number; problems: Problem[]; names: string[];
}
type Thing = Shape | Group | Light | Light[] | Liquid;
const SCALE: Record<string, [string, number]> = {};
void SCALE;

class CameraBuilder {
  c: Camera = { focal: 0.05, f: 4, pos: [0, 0.25, 0.7], look: [0, 0.03, 0], focus: [0, 0.03, 0], blades: 0 };
  focused = false;
  /** focal length and f-number: lens(mm(85), 2.8) */
  lens(focal: number, f = this.c.f): this { this.c.focal = metres('the focal length', focal, 1); this.c.f = f; return this; }
  at(x: number, y: number, z: number): this { this.c.pos = [x, y, z]; return this; }
  look(p: P3 | { center: P3 }): this { this.c.look = Array.isArray(p) ? p : p.center; if (!this.focused) this.c.focus = this.c.look; return this; }
  focus(p: P3 | { center: P3 }): this { this.focused = true; this.c.focus = Array.isArray(p) ? p : p.center; return this; }
  /** an iris with n straight sides, for polygonal highlights */
  blades(n: number): this { this.c.blades = n; return this; }
}

export class SceneBuilder {
  _d: SceneData; _given: Record<string, KnobValue>; _things = new Map<string, Thing>();
  constructor(name: string, given: Record<string, KnobValue>) {
    this._given = given;
    this._d = { name, about: '', knobs: [], solids: [], lights: [], liquids: [], camera: new CameraBuilder().c, sky: { top: [0.35, 0.42, 0.55], horizon: [0.75, 0.72, 0.68], ground: [0.22, 0.19, 0.16], power: 0.6 }, look: { exposure: 'auto', ev: 0, tone: 'film', warm: 0, grain: 0, bounces: 10, shadows: 'straight', vignette: 0.15 }, seconds: 0, show: 0, problems: [], names: [] };
  }
  _knob<T extends KnobValue>(k: Omit<Knob, 'value'>): T {
    if (this._d.knobs.some(q => q.name === k.name)) throw new Griddled({ code: 'knob-twice', message: `there are two knobs called "${k.name}"`, ...callSite() });
    const value = this._given[k.name] !== undefined && typeof this._given[k.name] === typeof k.initial ? this._given[k.name] : k.initial;
    this._d.knobs.push({ ...k, value });
    return value as T;
  }
  /** a slider. Inside the scene it is just its value */
  range(name: string, o: { min: number; max: number; value: number; step?: number; log?: boolean; unit?: string; about?: string }): number { return this._knob({ name, kind: 'range', initial: o.value, ...o } as any); }
  count(name: string, o: { min: number; max: number; value: number; about?: string }): number { return this._knob({ name, kind: 'count', initial: o.value, step: 1, ...o } as any); }
  color(name: string, value: string, about?: string): string { parseColor(value); return this._knob({ name, kind: 'color', initial: value, about }); }
  toggle(name: string, value: boolean, about?: string): boolean { return this._knob({ name, kind: 'toggle', initial: value, about }); }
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
  camera(f: (c: CameraBuilder) => unknown): void { const c = guard(new CameraBuilder(), 'the camera'); f(c); this._d.camera = c.c; }
  sky(o: { top?: string; horizon?: string; ground?: string; power?: number }): void { const s = this._d.sky; this._d.sky = { top: o.top ? parseColor(o.top) : s.top, horizon: o.horizon ? parseColor(o.horizon) : s.horizon, ground: o.ground ? parseColor(o.ground) : s.ground, power: o.power ?? s.power }; }
  look(o: Partial<Look>): void { Object.assign(this._d.look, o); }
  /** how long the liquid runs, and the moment to show first */
  clock(o: { seconds: number; show?: number }): void { this._d.seconds = o.seconds; this._d.show = o.show ?? o.seconds; }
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
          const c = near(k, [...t._things.keys(), 'put', 'range', 'count', 'color', 'toggle', 'pick', 'camera', 'sky', 'look', 'clock', 'about']);
          throw new Griddled({ code: 'no-thing', message: `nothing called "${k}" has been put in the scene yet${c ? `: did you mean ${c}?` : ''}`, ...callSite() });
        },
      });
      f(s);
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
/** n things strewn over something, not touching each other or `avoid` */
export function scatter(n: number, o: { on: Shape | Group; avoid?: Shape | Group | (Shape | Group)[]; from?: number; to?: number; around?: number[]; seed?: number }, f: (i: number, r: Rng) => Shape): Group {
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
      try { items.push(above.restOn(o.on)); } catch { continue; }
      break;
    }
  }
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
