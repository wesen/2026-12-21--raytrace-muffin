// ops.ts — the one table of kernel operations. Everything that needs to know what an op means reads it here:
// the reference interpreter (js), the WGSL printer (wgsl), the CPU code generator (js again, as text) and the front end.
// Values are f32-like numbers, booleans, or vectors of 2 to 4 numbers. Vector ops work component by component.

export type Ty = 'f' | 'b' | 'v2' | 'v3' | 'v4';
export const size = (t: Ty): number => (t === 'v2' ? 2 : t === 'v3' ? 3 : t === 'v4' ? 4 : 1);
export const vecTy = (n: number): Ty => (n === 1 ? 'f' : (`v${n}` as Ty));
export const WGSL_TY: Record<Ty, string> = { f: 'f32', b: 'bool', v2: 'vec2f', v3: 'vec3f', v4: 'vec4f' };

/** a component-wise op: its meaning on numbers, the same as JS text, and as WGSL text */
export interface Lane {
  n: number;
  js: (...a: number[]) => number | boolean;
  text: (...a: string[]) => string;
  wgsl: (...a: string[]) => string;
  bool?: boolean;
}
const call = (name: string) => (...a: string[]) => `${name}(${a.join(', ')})`;
const inf = (op: string) => (a: string, b: string) => `(${a} ${op} ${b})`;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export const LANES: Record<string, Lane> = {
  add: { n: 2, js: (a, b) => a + b, text: inf('+'), wgsl: inf('+') },
  sub: { n: 2, js: (a, b) => a - b, text: inf('-'), wgsl: inf('-') },
  mul: { n: 2, js: (a, b) => a * b, text: inf('*'), wgsl: inf('*') },
  div: { n: 2, js: (a, b) => a / b, text: inf('/'), wgsl: inf('/') },
  // JS % and WGSL % agree on floats: both truncate towards zero
  rem: { n: 2, js: (a, b) => a % b, text: inf('%'), wgsl: inf('%') },
  // WGSL pow is undefined for a negative base; the front end only lets a non-negative base through (see bounds)
  pow: { n: 2, js: Math.pow, text: call('Math.pow'), wgsl: call('pow') },
  min: { n: 2, js: Math.min, text: call('Math.min'), wgsl: call('min') },
  max: { n: 2, js: Math.max, text: call('Math.max'), wgsl: call('max') },
  atan2: { n: 2, js: Math.atan2, text: call('Math.atan2'), wgsl: call('atan2') },
  neg: { n: 1, js: a => -a, text: a => `(-${a})`, wgsl: a => `(-${a})` },
  ...Object.fromEntries(['abs', 'floor', 'ceil', 'trunc', 'sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'log', 'sign'].map(k =>
    [k, { n: 1, js: (Math as any)[k], text: call(`Math.${k}`), wgsl: call(k) }])),
  fract: { n: 1, js: a => a - Math.floor(a), text: a => `(${a} - Math.floor(${a}))`, wgsl: call('fract') },
  // mix and smoothstep stay whole so that derivatives and bounds can use what is special about them
  mix: { n: 3, js: (a, b, t) => a + (b - a) * t, text: (a, b, t) => `(${a} + (${b} - ${a}) * ${t})`, wgsl: call('mix') },
  smoothstep: {
    n: 3, js: (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); },
    text: call('H.smoothstep'), wgsl: call('smoothstep'),
  },
  lt: { n: 2, bool: true, js: (a, b) => a < b, text: inf('<'), wgsl: inf('<') },
  le: { n: 2, bool: true, js: (a, b) => a <= b, text: inf('<='), wgsl: inf('<=') },
  gt: { n: 2, bool: true, js: (a, b) => a > b, text: inf('>'), wgsl: inf('>') },
  ge: { n: 2, bool: true, js: (a, b) => a >= b, text: inf('>='), wgsl: inf('>=') },
  eq: { n: 2, bool: true, js: (a, b) => a === b, text: inf('==='), wgsl: inf('==') },
  ne: { n: 2, bool: true, js: (a, b) => a !== b, text: inf('!=='), wgsl: inf('!=') },
};

/** roughly what an op costs on a GPU, in additions of one component. For comparing programs, not for predicting time */
export const COST: Record<string, number> = { const: 0, in: 0, bound: 0, vec: 0, splat: 0, swz: 0, slot: 1, div: 3, sqrt: 3, length: 6, dot: 4, cross: 6, rem: 4, exp: 6, log: 6, pow: 12, sin: 8, cos: 8, tan: 14, asin: 12, acos: 12, atan: 12, atan2: 16, smoothstep: 6, mix: 2, noise: 170, noiseg: 170, chart: 60, chartg: 60, noisehv: 330, cell: 30 };

// ---------------------------------------------------------------- noise
// Gradient noise over an integer hash. The hash is pcg3d (Jarzynski and Olano 2020) on 32-bit integers, so the CPU and
// every GPU agree on it bit for bit; the usual fract(sin(x) * 43758.5) does not survive a change of precision.
export function pcg3(x: number, y: number, z: number): [number, number, number] {
  let a = (Math.imul(x, 1664525) + 1013904223) >>> 0, b = (Math.imul(y, 1664525) + 1013904223) >>> 0, c = (Math.imul(z, 1664525) + 1013904223) >>> 0;
  a = (a + Math.imul(b, c)) >>> 0; b = (b + Math.imul(c, a)) >>> 0; c = (c + Math.imul(a, b)) >>> 0;
  a = (a ^ (a >>> 16)) >>> 0; b = (b ^ (b >>> 16)) >>> 0; c = (c ^ (c >>> 16)) >>> 0;
  a = (a + Math.imul(b, c)) >>> 0; b = (b + Math.imul(c, a)) >>> 0; c = (c + Math.imul(a, b)) >>> 0;
  return [a, b, c];
}
// The next two are one sum over the corners of a cell, written out: charts, settle() and every distance asked for on the CPU
// spend most of their time here, and loops over little arrays took ten times as long. pcg3 is written out as well
/** value and gradient of the noise at (x, y, z): [n, dx, dy, dz] */
export function noised(x: number, y: number, z: number): [number, number, number, number] {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), fx = x - X, fy = y - Y, fz = z - Z;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10), uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10), vx = 1 - ux, vy = 1 - uy, vz = 1 - uz;
  const dux = 30 * fx * fx * (fx * (fx - 2) + 1), duy = 30 * fy * fy * (fy * (fy - 2) + 1), duz = 30 * fz * fz * (fz * (fz - 2) + 1);
  const i0 = (Math.imul(X, 1664525) + 1013904223) | 0, i1 = (Math.imul(X + 1, 1664525) + 1013904223) | 0, j0 = (Math.imul(Y, 1664525) + 1013904223) | 0, j1 = (Math.imul(Y + 1, 1664525) + 1013904223) | 0, k0 = (Math.imul(Z, 1664525) + 1013904223) | 0, k1 = (Math.imul(Z + 1, 1664525) + 1013904223) | 0;
  let n = 0, dx = 0, dy = 0, dz = 0, a = 0, b = 0, c = 0, gx = 0, gy = 0, gz = 0, v = 0, W = 0;
  a = i0; b = j0; c = k0; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 0) + gy * (fy - 0) + gz * (fz - 0); W = vx * vy * vz; n += W * v; dx += W * gx + -dux * vy * vz * v; dy += W * gy + vx * -duy * vz * v; dz += W * gz + vx * vy * -duz * v;
  a = i1; b = j0; c = k0; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 1) + gy * (fy - 0) + gz * (fz - 0); W = ux * vy * vz; n += W * v; dx += W * gx + dux * vy * vz * v; dy += W * gy + ux * -duy * vz * v; dz += W * gz + ux * vy * -duz * v;
  a = i0; b = j1; c = k0; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 0) + gy * (fy - 1) + gz * (fz - 0); W = vx * uy * vz; n += W * v; dx += W * gx + -dux * uy * vz * v; dy += W * gy + vx * duy * vz * v; dz += W * gz + vx * uy * -duz * v;
  a = i1; b = j1; c = k0; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 1) + gy * (fy - 1) + gz * (fz - 0); W = ux * uy * vz; n += W * v; dx += W * gx + dux * uy * vz * v; dy += W * gy + ux * duy * vz * v; dz += W * gz + ux * uy * -duz * v;
  a = i0; b = j0; c = k1; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 0) + gy * (fy - 0) + gz * (fz - 1); W = vx * vy * uz; n += W * v; dx += W * gx + -dux * vy * uz * v; dy += W * gy + vx * -duy * uz * v; dz += W * gz + vx * vy * duz * v;
  a = i1; b = j0; c = k1; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 1) + gy * (fy - 0) + gz * (fz - 1); W = ux * vy * uz; n += W * v; dx += W * gx + dux * vy * uz * v; dy += W * gy + ux * -duy * uz * v; dz += W * gz + ux * vy * duz * v;
  a = i0; b = j1; c = k1; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 0) + gy * (fy - 1) + gz * (fz - 1); W = vx * uy * uz; n += W * v; dx += W * gx + -dux * uy * uz * v; dy += W * gy + vx * duy * uz * v; dz += W * gz + vx * uy * duz * v;
  a = i1; b = j1; c = k1; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 1) + gy * (fy - 1) + gz * (fz - 1); W = ux * uy * uz; n += W * v; dx += W * gx + dux * uy * uz * v; dy += W * gy + ux * duy * uz * v; dz += W * gz + ux * uy * duz * v;
  return [n, dx, dy, dz];
}
/** its value alone */
export function noise1(x: number, y: number, z: number): number {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), fx = x - X, fy = y - Y, fz = z - Z;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10), uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10), vx = 1 - ux, vy = 1 - uy, vz = 1 - uz;
  const i0 = (Math.imul(X, 1664525) + 1013904223) | 0, i1 = (Math.imul(X + 1, 1664525) + 1013904223) | 0, j0 = (Math.imul(Y, 1664525) + 1013904223) | 0, j1 = (Math.imul(Y + 1, 1664525) + 1013904223) | 0, k0 = (Math.imul(Z, 1664525) + 1013904223) | 0, k1 = (Math.imul(Z + 1, 1664525) + 1013904223) | 0;
  let n = 0, a = 0, b = 0, c = 0, gx = 0, gy = 0, gz = 0, v = 0, W = 0;
  a = i0; b = j0; c = k0; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 0) + gy * (fy - 0) + gz * (fz - 0); W = vx * vy * vz; n += W * v;
  a = i1; b = j0; c = k0; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 1) + gy * (fy - 0) + gz * (fz - 0); W = ux * vy * vz; n += W * v;
  a = i0; b = j1; c = k0; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 0) + gy * (fy - 1) + gz * (fz - 0); W = vx * uy * vz; n += W * v;
  a = i1; b = j1; c = k0; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 1) + gy * (fy - 1) + gz * (fz - 0); W = ux * uy * vz; n += W * v;
  a = i0; b = j0; c = k1; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 0) + gy * (fy - 0) + gz * (fz - 1); W = vx * vy * uz; n += W * v;
  a = i1; b = j0; c = k1; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 1) + gy * (fy - 0) + gz * (fz - 1); W = ux * vy * uz; n += W * v;
  a = i0; b = j1; c = k1; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 0) + gy * (fy - 1) + gz * (fz - 1); W = vx * uy * uz; n += W * v;
  a = i1; b = j1; c = k1; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0; a ^= a >>> 16; b ^= b >>> 16; c ^= c >>> 16; a = (a + Math.imul(b, c)) | 0; b = (b + Math.imul(c, a)) | 0; c = (c + Math.imul(a, b)) | 0;
  gx = (a >>> 16) / 32767.5 - 1; gy = (b >>> 16) / 32767.5 - 1; gz = (c >>> 16) / 32767.5 - 1; v = gx * (fx - 1) + gy * (fy - 1) + gz * (fz - 1); W = ux * uy * uz; n += W * v;
  return n;
}
/** the noise's second derivatives at (x, y, z), times the vector q */
export function noisehv(x: number, y: number, z: number, q: number[]): [number, number, number] {
  const i = [Math.floor(x), Math.floor(y), Math.floor(z)], f = [x - i[0], y - i[1], z - i[2]];
  const u = f.map(t => t * t * t * (t * (t * 6 - 15) + 10)), du = f.map(t => 30 * t * t * (t * (t - 2) + 1)), ddu = f.map(t => 60 * t * (t * (2 * t - 3) + 1));
  const r: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 8; k++) {
    const o = [k & 1, (k >> 1) & 1, k >> 2], g = pcg3(i[0] + o[0], i[1] + o[1], i[2] + o[2]).map(v => (v >>> 16) / 32767.5 - 1);
    const w = o.map((s, a) => (s ? u[a] : 1 - u[a])), d = o.map((s, a) => (s ? du[a] : -du[a])), e = o.map((s, a) => (s ? ddu[a] : -ddu[a]));
    const v = g[0] * (f[0] - o[0]) + g[1] * (f[1] - o[1]) + g[2] * (f[2] - o[2]), D = [d[0] * w[1] * w[2], w[0] * d[1] * w[2], w[0] * w[1] * d[2]];
    const gq = g[0] * q[0] + g[1] * q[1] + g[2] * q[2], Dq = D[0] * q[0] + D[1] * q[1] + D[2] * q[2], xy = d[0] * d[1] * w[2], xz = d[0] * w[1] * d[2], yz = w[0] * d[1] * d[2];
    r[0] += D[0] * gq + g[0] * Dq + v * (e[0] * w[1] * w[2] * q[0] + xy * q[1] + xz * q[2]);
    r[1] += D[1] * gq + g[1] * Dq + v * (xy * q[0] + w[0] * e[1] * w[2] * q[1] + yz * q[2]);
    r[2] += D[2] * gq + g[2] * Dq + v * (xz * q[0] + yz * q[1] + w[0] * w[1] * e[2] * q[2]);
  }
  return r;
}
/** three numbers in [0, 1), constant over each unit cell */
export function cell(x: number, y: number, z: number): [number, number, number] {
  return pcg3(Math.floor(x), Math.floor(y), Math.floor(z)).map(v => (v >>> 8) / 16777216) as [number, number, number];
}
// Bounds over every possible choice of corner gradients, from scripts/noise-bounds.ts (rounded up).
export const NOISE_MAX = 1.5;
export const NOISE_LIP = 4.8;

// ---------------------------------------------------------------- charts
// A chart is a grid of numbers over a rectangle: something a scene has computed, such as how deep the syrup lies. A kernel
// reads it as a quadratic B-spline, so the value and its slope are both continuous. In the code a chart is one number: its id
// on the CPU, and on the GPU the place in the slot buffer where assemble.ts has put it.
export interface Grid { id: number; nx: number; ny: number; x0: number; y0: number; h: number; data: Float32Array; lo: number; hi: number; /** the steepest slope between neighbours */ lip: number }
const GRIDS = new Map<number, WeakRef<Grid>>(); let nextGrid = 1;
/** the numbers of the grid run along x first; (x0, y0) is the first one's place */
export function makeGrid(nx: number, ny: number, x0: number, y0: number, h: number, data: Float32Array): Grid {
  let lo = Infinity, hi = -Infinity, dx = 0, dy = 0;
  for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) {
    const v = data[k]; if (v < lo) lo = v; if (v > hi) hi = v;
    if (i) dx = Math.max(dx, Math.abs(v - data[k - 1])); if (j) dy = Math.max(dy, Math.abs(v - data[k - nx]));
  }
  const g = { id: nextGrid++, nx, ny, x0, y0, h, data, lo, hi, lip: Math.hypot(dx, dy) / h };
  GRIDS.set(g.id, new WeakRef(g)); if (nextGrid % 64 === 0) for (const [k, r] of GRIDS) if (!r.deref()) GRIDS.delete(k);
  return g;
}
export const gridOf = (id: number): Grid | undefined => GRIDS.get(id)?.deref();
/** value and slope of a chart at (x, y): [v, dv/dx, dv/dy]. Outside it goes on as it was at the border */
export function chart3(id: number, x: number, y: number): [number, number, number] {
  const g = gridOf(id); if (!g) return [0, 0, 0];
  const u = Math.min(g.nx - 1, Math.max(0, (x - g.x0) / g.h)), v = Math.min(g.ny - 1, Math.max(0, (y - g.y0) / g.h)), i = Math.floor(u + 0.5), j = Math.floor(v + 0.5), f = u - i, e = v - j;
  const wx = [0.5 * (0.5 - f) ** 2, 0.75 - f * f, 0.5 * (0.5 + f) ** 2], dx = [f - 0.5, -2 * f, f + 0.5], wy = [0.5 * (0.5 - e) ** 2, 0.75 - e * e, 0.5 * (0.5 + e) ** 2], dy = [e - 0.5, -2 * e, e + 0.5];
  let a = 0, b = 0, c = 0;
  for (let q = 0; q < 3; q++) for (let p = 0; p < 3; p++) {
    const s = g.data[Math.min(g.ny - 1, Math.max(0, j + q - 1)) * g.nx + Math.min(g.nx - 1, Math.max(0, i + p - 1))];
    a += wx[p] * wy[q] * s; b += dx[p] * wy[q] * s; c += wx[p] * dy[q] * s;
  }
  const inX = (x - g.x0) / g.h === u ? 1 : 0, inY = (y - g.y0) / g.h === v ? 1 : 0;
  return [a, (b / g.h) * inX, (c / g.h) * inY];
}
/** a chart in the slot buffer: nx, ny, x0, y0, 1/h, then its numbers */
export const CHART_WGSL = /* wgsl */ `
fn chart3(at: f32, x: f32, y: f32) -> vec3f {
  let o = u32(at); let n = vec2f(S[o], S[o + 1u]); let r = (vec2f(x, y) - vec2f(S[o + 2u], S[o + 3u])) * S[o + 4u];
  let u = clamp(r, vec2f(0.0), n - 1.0); let i = floor(u + 0.5); let f = u - i; let inside = select(vec2f(0.0), vec2f(1.0), r == u);
  let a = 0.5 - f; let b = 0.5 + f; let wx = vec3f(0.5 * a.x * a.x, 0.75 - f.x * f.x, 0.5 * b.x * b.x); let wy = vec3f(0.5 * a.y * a.y, 0.75 - f.y * f.y, 0.5 * b.y * b.y);
  let dx = vec3f(-a.x, -2.0 * f.x, b.x); let dy = vec3f(-a.y, -2.0 * f.y, b.y); var s = vec3f(0.0); let m = vec2i(n) - 1; let c = vec2i(i); let w = i32(n.x);
  let X = clamp(vec3i(c.x - 1, c.x, c.x + 1), vec3i(0), vec3i(m.x));
  for (var q = 0; q < 3; q++) {
    let row = i32(o) + 5 + clamp(c.y + q - 1, 0, m.y) * w; let v = vec3f(S[row + X.x], S[row + X.y], S[row + X.z]);
    let p = dot(wx, v); s += vec3f(p * wy[q], dot(dx, v) * wy[q], p * dy[q]);
  }
  return vec3f(s.x, s.yz * inside * S[o + 4u]);
}
`;

/** helpers the generated CPU code calls */
export const H = { noised, noise1, noisehv, chart3, cell, smoothstep: LANES.smoothstep.js as (a: number, b: number, x: number) => number };

export const NOISE_WGSL = /* wgsl */ `
fn pcg3(v0: vec3u) -> vec3u {
  var v = v0 * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
// value in x, gradient in yzw
fn noised(p: vec3f) -> vec4f {
  let i = floor(p); let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  var r = vec4f(0.0);
  for (var k = 0u; k < 8u; k++) {
    let o = vec3f(f32(k & 1u), f32((k >> 1u) & 1u), f32(k >> 2u));
    let g = vec3f(pcg3(vec3u(vec3i(i + o))) >> vec3u(16u)) / 32767.5 - 1.0;
    let w = mix(1.0 - u, u, o); let dw = mix(-du, du, o);
    let v = dot(g, f - o); let W = w.x * w.y * w.z;
    r += vec4f(W * v, W * g + v * vec3f(dw.x * w.y * w.z, w.x * dw.y * w.z, w.x * w.y * dw.z));
  }
  return r;
}
// the noise's Hessian times q
fn noisehv(p: vec3f, q: vec3f) -> vec3f {
  let i = floor(p); let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let du = 30.0 * f * f * (f * (f - 2.0) + 1.0); let ddu = 60.0 * f * (f * (2.0 * f - 3.0) + 1.0);
  var r = vec3f(0.0);
  for (var k = 0u; k < 8u; k++) {
    let o = vec3f(f32(k & 1u), f32((k >> 1u) & 1u), f32(k >> 2u));
    let g = vec3f(pcg3(vec3u(vec3i(i + o))) >> vec3u(16u)) / 32767.5 - 1.0;
    let w = mix(1.0 - u, u, o); let d = mix(-du, du, o); let e = mix(-ddu, ddu, o); let v = dot(g, f - o);
    let D = vec3f(d.x * w.y * w.z, w.x * d.y * w.z, w.x * w.y * d.z); let xy = d.x * d.y * w.z; let xz = d.x * w.y * d.z; let yz = w.x * d.y * d.z;
    r += D * dot(g, q) + g * dot(D, q) + v * vec3f(e.x * w.y * w.z * q.x + xy * q.y + xz * q.z, xy * q.x + w.x * e.y * w.z * q.y + yz * q.z, xz * q.x + yz * q.y + w.x * w.y * e.z * q.z);
  }
  return r;
}
fn cell3(p: vec3f) -> vec3f { return vec3f(pcg3(vec3u(vec3i(floor(p)))) >> vec3u(8u)) / 16777216.0; }
`;
