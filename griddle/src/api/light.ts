// light.ts — lamps. Power is in watts of light, spread evenly over the lamp's surface; colour is a temperature.
import type { P3 } from './shape.ts';
import { guard } from '../problem.ts';
import { rng } from './random.ts';
import type { Rng } from './random.ts';

/** a black body's colour as linear RGB with luminance 1 (Kim et al. 2002 fit of the Planckian locus) */
export function kelvinRGB(T: number): P3 {
  const t = Math.min(25000, Math.max(1667, T)), i = 1e3 / t;
  const x = t <= 4000 ? -0.2661239 * i ** 3 - 0.2343589 * i ** 2 + 0.8776956 * i + 0.17991 : -3.0258469 * i ** 3 + 2.1070379 * i ** 2 + 0.2226347 * i + 0.24039;
  const y = t <= 2222 ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683 : t <= 4000 ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867 : 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  const X = x / y, Z = (1 - x - y) / y;
  const c = [3.2404542 * X - 1.5371385 - 0.4985314 * Z, -0.969266 * X + 1.8760108 + 0.041556 * Z, 0.0556434 * X - 0.2040259 + 1.0572252 * Z].map(v => Math.max(0, v));
  const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return c.map(v => v / l) as P3;
}
export class LightImpl {
  kind: 'sphere' | 'panel'; r: number; w: number; h: number; T: number; tint: P3 | null; P: number; pos: P3; target: P3; shown: boolean;
  constructor(o: Partial<LightImpl> & { kind: 'sphere' | 'panel' }) { this.kind = o.kind; this.r = o.r ?? 0.05; this.w = o.w ?? 0.5; this.h = o.h ?? 0.5; this.T = o.T ?? 5500; this.tint = o.tint ?? null; this.P = o.P ?? 10; this.pos = o.pos ?? [0, 1, 0]; this.target = o.target ?? [0, 0, 0]; this.shown = o.shown ?? true; }
  /** @internal */ _with(o: Partial<LightImpl>): Light { return guard(new LightImpl({ ...(this as any), ...o }), 'a light'); }
  /** its colour as a temperature: candle 1900, bulb 2700, noon 5500, shade 7500 */
  kelvin(T: number): Light { return this._with({ T, tint: null }); }
  /** the colour of the light, instead of a temperature */
  color(rgb: number[]): Light { return this._with({ tint: rgb as P3 }); }
  /** how much light it sends, in watts of light */
  power(P: number): Light { return this._with({ P }); }
  /** where it is */
  at(x: number, y = 0, z = 0): Light { return this._with({ pos: [x, y, z] }); }
  /** turn a panel towards a point or a thing */
  aim(p: P3 | { center: P3 }): Light { return this._with({ target: Array.isArray(p) ? p : p.center }); }
  /** light the scene but stay out of the picture */
  hidden(): Light { return this._with({ shown: false }); }
  /** @internal radiance */ _L(): P3 { const area = this.kind === 'sphere' ? 4 * Math.PI * this.r ** 2 : this.w * this.h; return (this.tint ?? kelvinRGB(this.T)).map(c => (c * this.P) / (Math.PI * area)) as P3; }
}
export type Light = LightImpl;
export const light = guard({
  /** a glowing ball */
  sphere: (r: number): Light => guard(new LightImpl({ kind: 'sphere', r }), 'a light'),
  /** a glowing rectangle, a window for example; aim() turns it */
  panel: (w: number, h: number): Light => guard(new LightImpl({ kind: 'panel', w, h }), 'a light'),
  /** several lamps: (i, r) => a lamp, where r gives random numbers */
  many: (n: number, f: (i: number, r: Rng) => Light, seed = 1): Light[] => Array.from({ length: n }, (_, i) => f(i, rng(seed * 7919 + i))),
}, 'light');
