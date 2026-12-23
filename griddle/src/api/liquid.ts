// liquid.ts — what pours. A Liquid is a matter with flow(), one or more jets or filled shapes, and a cell size.
import type { Matter } from './matter.ts';
import type { P3, Shape } from './shape.ts';
import { Griddled, callSite, guard, settings } from '../problem.ts';
import type { Physics } from '../sim/physics.ts';

type Of<T> = T | ((c: { t: number }) => T);
const at = <T>(x: Of<T>, t: number): T => (typeof x === 'function' ? (x as any)({ t }) : x);
export class JetImpl {
  p: Of<P3> = [0, 0.2, 0]; d = 0.004; q: Of<number> = 1e-5; dir: P3 = [0, -1, 0];
  /** where the nozzle is: a point, or ({ t }) => point */
  from(p: Of<P3>): this { this.p = p; return this; }
  /** the hole's diameter */
  nozzle(d: number): this { this.d = d; return this; }
  /** how much, per second: ml(12), or ({ t }) => ml(t < 5 ? 12 : 0) */
  perSecond(q: Of<number>): this { this.q = q; return this; }
  /** the direction it leaves in; straight down if not said */
  aim(x: number, y: number, z: number): this { const l = Math.hypot(x, y, z); this.dir = [x / l, y / l, z / l]; return this; }
  /** @internal */ _at(t: number) { const q = at(this.q, t); return { p: at(this.p, t), q, v: q / (Math.PI * (this.d / 2) ** 2) }; }
}
export class LiquidImpl {
  matter: Matter; jets: JetImpl[]; fills: { shape: Shape; v: P3 }[]; cell: number; T: number; reach: number; physics: Physics;
  constructor(o: Partial<LiquidImpl> & { matter: Matter }) { this.matter = o.matter; this.jets = o.jets ?? []; this.fills = o.fills ?? []; this.cell = o.cell ?? 0.0025; this.T = o.T ?? 308.15; this.reach = o.reach ?? 0; this.physics = o.physics ?? {}; }
  /** @internal */ _with(o: Partial<LiquidImpl>): Liquid { return guard(new LiquidImpl({ ...(this as any), ...o }), 'a liquid'); }
  /** a jet of it: j => j.from([x, y, z]).nozzle(mm(4)).perSecond(ml(12)) */
  pour(f: (j: JetImpl) => unknown): Liquid { const j = guard(new JetImpl(), 'a jet'); f(j); return this._with({ jets: [...this.jets, j] }); }
  /** start with this shape full of it, optionally already moving */
  fill(shape: Shape, v: P3 = [0, 0, 0]): Liquid { return this._with({ fills: [...this.fills, { shape, v }] }); }
  /** the size of the solver's cells; halving it costs about 16 times the work */
  detail(d: number): Liquid { return this._with({ cell: d }); }
  /** its temperature in kelvin: warm(degC(60)). A viscosity given as T => … is read there */
  warm(T: number): Liquid { return this._with({ T }); }
  /** something that pushes it: (p, v) => acceleration in m/s², added to gravity. wind, a spinning bowl, a magnet */
  push(f: Function): Liquid { return this._with({ physics: { ...this.physics, force: f } }); }
  /** surface tension in N/m: water 0.072, syrup about 0.08, oil 0.03 */
  tension(n: number): Liquid { return this._with({ physics: { ...this.physics, tension: n } }); }
  /** let it cool as it flows, so that a viscosity given as T => … changes with it: { air, solid } in kelvin, { toAir, toSolid } in W/m²K */
  cool(o: { air?: number; solid?: number; toAir?: number; toSolid?: number; capacity?: number } = {}): Liquid { settings('cool', 'air solid toAir toSolid capacity', o); return this._with({ physics: { ...this.physics, heat: { start: this.T, air: 294, solid: 294, ...o } } }); }
  /** how far around the solids to simulate, beyond what they cover */
  within(r: number): Liquid { return this._with({ reach: r }); }
  /** @internal */ _viscosity(): number { const v = this.matter.flowing!.viscosity; return typeof v === 'function' ? v(this.T) : v; }
}
export type Liquid = LiquidImpl;
export function liquid(m: Matter): Liquid {
  if (!m.flowing) throw new Griddled({ code: 'does-not-flow', message: `"${m.name}" does not flow`, hint: `${m.name}.flow({ density: 1330, viscosity: 0.8 }) makes it a liquid`, ...callSite() });
  return guard(new LiquidImpl({ matter: m }), 'a liquid');
}
