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
export const COST: Record<string, number> = { const: 0, in: 0, bound: 0, vec: 0, splat: 0, swz: 0, slot: 1, div: 3, sqrt: 3, length: 6, dot: 4, cross: 6, rem: 4, exp: 6, log: 6, pow: 12, sin: 8, cos: 8, tan: 14, asin: 12, acos: 12, atan: 12, atan2: 16, smoothstep: 6, mix: 2, noise: 170, noiseg: 170, noisehv: 330, cell: 30 };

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
/** value and gradient of the noise at (x, y, z): [n, dx, dy, dz] */
export function noised(x: number, y: number, z: number): [number, number, number, number] {
  const i = [Math.floor(x), Math.floor(y), Math.floor(z)], f = [x - i[0], y - i[1], z - i[2]];
  const u = f.map(t => t * t * t * (t * (t * 6 - 15) + 10)), du = f.map(t => 30 * t * t * (t * (t - 2) + 1));
  let n = 0, dx = 0, dy = 0, dz = 0;
  for (let k = 0; k < 8; k++) {
    const o = [k & 1, (k >> 1) & 1, k >> 2];
    const h = pcg3(i[0] + o[0], i[1] + o[1], i[2] + o[2]);
    const g = h.map(v => (v >>> 16) / 32767.5 - 1);
    const w = [0, 1, 2].map(a => (o[a] ? u[a] : 1 - u[a])), dw = [0, 1, 2].map(a => (o[a] ? du[a] : -du[a]));
    const v = g[0] * (f[0] - o[0]) + g[1] * (f[1] - o[1]) + g[2] * (f[2] - o[2]);
    const W = w[0] * w[1] * w[2];
    n += W * v;
    dx += W * g[0] + dw[0] * w[1] * w[2] * v;
    dy += W * g[1] + w[0] * dw[1] * w[2] * v;
    dz += W * g[2] + w[0] * w[1] * dw[2] * v;
  }
  return [n, dx, dy, dz];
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

/** helpers the generated CPU code calls */
export const H = { noised, noisehv, cell, smoothstep: LANES.smoothstep.js as (a: number, b: number, x: number) => number };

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
