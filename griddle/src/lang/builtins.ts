// builtins.ts — the functions a kernel can call by name. Each works twice: called from build-time JavaScript it computes
// (on numbers and arrays); called inside a kernel lambda the front end recognises the function object and emits an op.
import { H, LANES, chart3, makeGrid } from './ops.ts';
import type { Grid } from './ops.ts';
import { lanes } from './ir.ts';
import type { Num } from './ir.ts';
import { Griddled } from '../problem.ts';

export const BUILTIN = Symbol('griddle.builtin');
const mark = <F extends Function>(name: string, f: F): F => Object.assign(f, { [BUILTIN]: name });
export const builtinName = (f: any): string | undefined => (typeof f === 'function' ? f[BUILTIN] : undefined);

const srgb = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** "#rrggbb" or "#rgb" → linear RGB */
export function parseColor(s: string): [number, number, number] {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (!m) throw new Griddled({ code: 'not-a-colour', message: `"${s}" is not a colour: write "#rrggbb"` });
  const h = m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1];
  return [0, 2, 4].map(i => srgb(parseInt(h.slice(i, i + 2), 16) / 255)) as [number, number, number];
}
const l = (name: string) => mark(name, (...a: Num[]) => lanes(LANES[name].js, a) as any);
export const rgb = mark('rgb', (s: string) => parseColor(s));
export const mix = l('mix'), smoothstep = l('smoothstep'), min = l('min'), max = l('max'), abs = l('abs'), sin = l('sin'), cos = l('cos'),
  exp = l('exp'), sqrt = l('sqrt'), floor = l('floor'), fract = l('fract'), pow = l('pow'), sign = l('sign');
export const clamp = mark('clamp', (x: Num, lo: Num = 0, hi: Num = 1) => lanes((a, b, c) => Math.min(Math.max(a, b), c), [x, lo, hi]) as any);
export const length = mark('length', (v: number[]) => Math.hypot(...v));
export const dot = mark('dot', (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0));
export const normalize = mark('normalize', (v: number[]) => { const k = Math.hypot(...v) || 1; return v.map(x => x / k); });
/** gradient noise, about -0.7 to 0.7 in practice */
export const noise = mark('noise', (p: number[]) => H.noised(p[0], p[1], p[2])[0]);
/** octaves of noise. size: the width of the largest lumps, in metres */
export const fbm = mark('fbm', (p: number[], o: { size?: number; octaves?: number; seed?: number } = {}) => {
  let s = 0, a = 1, q = p.map(x => x / (o.size ?? 1) + (o.seed ?? 0) * 17.31);
  for (let i = 0; i < (o.octaves ?? 4); i++) { s += a * H.noised(q[0], q[1], q[2])[0]; a *= 0.5; q = q.map(x => x * 2 + 5.2); }
  return s;
});
/** three random numbers, constant over each cell of width `size` */
export const cells = mark('cells', (p: number[], o: { size?: number } = {}) => H.cell(p[0] / (o.size ?? 1), p[1] / (o.size ?? 1), p[2] / (o.size ?? 1)));

export interface Chart extends Grid { (x: number, y: number): number }
/** numbers over a rectangle as a function (x, y) => value, smooth between them. Kernels can call it */
export const chartOf = (g: Grid): Chart => mark('chart', Object.assign((x: number, y: number) => chart3(g.id, x, y)[0], g)) as any;
/** compute something once on a grid and use it in any kernel: chart(width, cells, (x, z) => value), over the middle; h(p.x, p.z) reads it */
export function chart(width: number, cells: number, f: (x: number, y: number) => number): Chart {
  const n = Math.max(3, Math.round(cells)), h = width / (n - 1), data = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[j * n + i] = f(i * h - width / 2, j * h - width / 2);
  return chartOf(makeGrid(n, n, -width / 2, -width / 2, h, data));
}

// Units: SI in, SI out, plain numbers. mm(16) * 0.45 is just arithmetic.
export const UNITS: Record<string, [number, number]> = { mm: [1e-3, 0], cm: [1e-2, 0], m: [1, 0], um: [1e-6, 0], ml: [1e-6, 0], sec: [1, 0], ms: [1e-3, 0], watt: [1, 0], deg: [Math.PI / 180, 0], degC: [1, 273.15], kelvin: [1, 0] };
export const units = Object.fromEntries(Object.entries(UNITS).map(([k, [s, o]]) => [k, mark(`unit:${k}`, (x: number) => x * s + o)])) as Record<string, (x: number) => number>;

export const FIELD = { rgb, mix, smoothstep, min, max, abs, sin, cos, exp, sqrt, floor, fract, pow, sign, clamp, length, dot, normalize, noise, fbm, cells };
