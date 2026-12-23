// surface.ts — particles → the distance texture the tracer reads.
//
// Syrup on a pancake is often half a cell thick: one layer of particles. Three ideas make a smooth surface of that.
//
//   shape   Every particle is an ellipsoid shaped like its neighbourhood (Yu and Turk 2013): across a sheet as narrow as the
//           texture can hold, along it up to three times as wide. So noise is averaged along the sheet, not across it.
//   full    The ellipsoids add up to how full space is, and a solid counts as full. A film on a solid is then no thin thing
//           but one step from full to empty, and the kernel's own profile, inverted, says how far away the step is: exact for
//           a flat film of any thickness. The tracer lets solids win where both are, so the surface may lie inside one.
//   thin    A thread or sheet in the air can be too thin for the texture. Its particles are made to count for more, until
//           it is just thick enough to have no holes.
//
// Only blocks with a kernel or a surface near them are visited (`dense` visits all: the texture is the same, bit for bit).
import type { MakePipe } from './run.ts';
import type { SimGiven } from '../sweep/run.ts';

const FAR = 7, ROW = 256, ONE = 2 ** 20;
export const TUNE = { /** spacing of the grid that neighbourhoods are summed on, in solver cells: they reach three times as far */ near: Math.SQRT2, /** least radius of a kernel, in texels */ narrow: 1.9, /** limits how long an ellipsoid gets */ ridge: 0.06, /** how full a particle must find its place */ least: 0.7, /** a film thinner than this many cells ends */ edge: 0.12, /** loose liquid may count for this many times its volume */ loose: 4, /** a thin sheet that lies along a solid at most this many cells away from it is drawn on it */ cling: 1.25 };
const f = (x: number) => { const s = String(x); return /[.e]/.test(s) ? s : `${s}.0`; };
type T = typeof TUNE;
const HEAD = /* wgsl */ `struct SurfU { dim: vec3u, n: u32, ldim: vec3u, step: u32, fine: f32, h: f32, a: f32, b: f32, }
@group(0) @binding(0) var<uniform> U: SurfU;
fn cellIx(c: vec3u) -> u32 { return (c.z * U.dim.y + c.y) * U.dim.x + c.x; }
`;
/** the share of a kernel that lies below a plane z radii away: its profile, integrated */
const SHARE = 'fn share(z0: f32) -> f32 { let z = clamp(z0, -1.0, 1.0); let q = z * z; return clamp(0.5 + 1.09375 * z * (1.0 - q * (1.0 - q * (0.6 - q / 7.0))), 0.0, 1.0); }\n';
const EVERY = '@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) li: u32) {';
const LISTED = /* wgsl */ `@group(0) @binding(10) var<storage, read> LIST: array<u32>;
@group(0) @binding(11) var<storage, read> COUNT: array<u32>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) lid: vec3u, @builtin(local_invocation_index) li: u32) {
  let at = wg.y * ${ROW}u + wg.x; if (at >= COUNT[1]) { return; } let bk = LIST[at]; let bd = (U.dim + 3u) / 4u; let id = vec3u(bk % bd.x, (bk / bd.x) % bd.y, bk / (bd.x * bd.y)) * 4u + lid;`;
/** the same body, run over listed blocks */
const listed = (code: string) => { if (!code.includes(EVERY)) throw new Error('a surface pass over cells no longer starts as expected'); return code.replace(EVERY, LISTED); };
/** the quadratic B-spline over 27 nodes, as in the solver */
const NODES = (s: number) => `struct Nodes { base: vec3i, f: vec3f, w: array<vec3f, 3>, }
fn nodes(p: vec3f) -> Nodes { let x = p * ${f(1 / s)} + 1.0; var r: Nodes; r.base = vec3i(floor(x)) - 1; r.f = x - vec3f(r.base) - 0.5; let f = r.f; r.w[0] = 0.5 * (1.5 - f) * (1.5 - f); r.w[1] = 0.75 - (f - 1.0) * (f - 1.0); r.w[2] = 0.5 * (f - 0.5) * (f - 0.5); return r; }
fn nodeIx(c: vec3i) -> u32 { let q = min(vec3u(max(c, vec3i(0))), U.ldim - 1u); return ((q.z * U.ldim.y + q.y) * U.ldim.x + q.x) * 10u; }
`;
const EPOCH = 'struct Epoch { now: u32, reach: i32, a: u32, b: u32, }\n@group(0) @binding(12) var<uniform> E: Epoch;\n';
/** put a block on the list, once a frame */
const MARK = `${EPOCH}@group(0) @binding(7) var<storage, read_write> FLAG: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read_write> LIST: array<u32>;
@group(0) @binding(9) var<storage, read_write> COUNT: array<atomic<u32>>;
fn mark(b: vec3i) { let bd = vec3i((U.dim + 3u) / 4u); let i = u32((b.z * bd.y + b.y) * bd.x + b.x); if (atomicLoad(&FLAG[i]) != E.now && atomicExchange(&FLAG[i], E.now) != E.now) { LIST[atomicAdd(&COUNT[1], 1u)] = i; } }
`;
const particles = (t: T, R: number, dense: boolean): Record<string, string> => ({
  // The neighbourhood's mass, mean and spread, through a coarse grid: each particle adds to 27 nodes and reads from 27, about the node
  // and then moved to the particle. Sums are integers, so their order cannot matter
  moments: `${HEAD}${NODES(t.near)}@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> M: array<atomic<i32>>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= U.n) { return; } let p = P[id.x]; if (p.w < 0.0) { return; } let q = nodes(p.xyz);
  for (var a = 0; a < 3; a++) { for (var b = 0; b < 3; b++) { for (var c = 0; c < 3; c++) {
    let w = q.w[a].x * q.w[b].y * q.w[c].z * ${ONE}.0; let d = (q.f - vec3f(vec3i(a, b, c))) * ${f(t.near)}; let i = nodeIx(q.base + vec3i(a, b, c));
    let u = vec4i(round(vec4f(d, 1.0) * w)); let v = vec3i(round(d * d * w)); let o = vec3i(round(d.xxy * d.yzz * w));
    atomicAdd(&M[i], u.w); atomicAdd(&M[i + 1u], u.x); atomicAdd(&M[i + 2u], u.y); atomicAdd(&M[i + 3u], u.z); atomicAdd(&M[i + 4u], v.x); atomicAdd(&M[i + 5u], v.y); atomicAdd(&M[i + 6u], v.z); atomicAdd(&M[i + 7u], o.x); atomicAdd(&M[i + 8u], o.y); atomicAdd(&M[i + 9u], o.z);
  } } }
}`,
  // SHAPE: centre and height of the kernel; the diagonal of Q and the extra height; the rest of Q and the age. A point d from the
  // centre lies within the kernel when d Q d < 1
  shape: `${HEAD}${NODES(t.near)}${dense ? '' : MARK}@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read> M: array<i32>;
@group(0) @binding(3) var<storage, read_write> SHAPE: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= U.n) { return; } let p = P[id.x]; if (p.w < 0.0) { SHAPE[id.x * 3u] = vec4f(0.0); SHAPE[id.x * 3u + 1u] = vec4f(0.0); return; }
  let n = nodes(p.xyz); var m = 0.0; var m1 = vec3f(0.0); var s = vec3f(0.0); var o = vec3f(0.0);
  for (var a = 0; a < 3; a++) { for (var b = 0; b < 3; b++) { for (var c = 0; c < 3; c++) {
    let w = n.w[a].x * n.w[b].y * n.w[c].z * ${1 / ONE}; let e = (vec3f(vec3i(a, b, c)) - n.f) * ${f(t.near)}; let i = nodeIx(n.base + vec3i(a, b, c)); let u = f32(M[i]); let v = vec3f(f32(M[i + 1u]), f32(M[i + 2u]), f32(M[i + 3u]));
    m += w * u; m1 += w * (v + u * e); s += w * (vec3f(f32(M[i + 4u]), f32(M[i + 5u]), f32(M[i + 6u])) + e * (2.0 * v + u * e)); o += w * (vec3f(f32(M[i + 7u]), f32(M[i + 8u]), f32(M[i + 9u])) + v.xxy * e.yzz + e.xxy * v.yzz + u * e.xxy * e.yzz);
  } } }
  let k = 1.0 / m; let mean = m1 * k; let raw = s * k - mean * mean; let off = o * k - mean.xxy * mean.yzz;
  // the least of the three spreads, from the characteristic polynomial
  let q = (raw.x + raw.y + raw.z) / 3.0; let v = raw - q; let l = sqrt((dot(v, v) + 2.0 * dot(off, off)) / 6.0); var least = q;
  if (l > 1e-6) { let B = v / l; let O = off / l; let det = B.x * (B.y * B.z - O.z * O.z) - O.x * (O.x * B.z - O.z * O.y) + O.y * (O.x * O.z - B.y * O.y); least = q + 2.0 * l * cos(acos(clamp(det * 0.5, -1.0, 1.0)) / 3.0 + 2.0943951); }
  least = max(least, 0.0); let D = raw + ${f(t.ridge)}; let g = least + ${f(t.ridge)};
  // Q is the inverse of the spread, scaled so that its narrowest radius is R
  let co = vec3f(D.y * D.z - off.z * off.z, D.x * D.z - off.y * off.y, D.x * D.y - off.x * off.x); let cx = vec3f(off.y * off.z - off.x * D.z, off.x * off.z - off.y * D.y, off.x * off.y - off.z * D.x);
  let det = D.x * co.x + off.x * cx.x + off.y * cx.y; let z = g / (det * ${f(R * R)}); let A = co * z; let X = cx * z;
  // Liquid that has just landed lies loose, with gaps the solver has not closed yet. Its outline says how much would fit there,
  // its mass how much there is: what is missing is made up for, with a kernel as much wider. The surface of a deep pool looks
  // up to 1.2 times too empty to this estimate, so that much is let pass
  let inside = raw.x * (raw.y * raw.z - off.z * off.z) - off.x * (off.x * raw.z - off.z * off.y) + off.y * (off.x * off.z - raw.y * off.y);
  let gaps = mix(1.0, clamp(${f((8 * t.near ** 3) / (0.5 * t.near ** 2) ** 1.5 / 1.2)} * sqrt(max(inside, 0.0)) * k, 1.0, ${f(t.loose)}), smoothstep(0.03, 0.08, least)); let wide = pow(gaps, -0.6667);
  // in a thin sheet or thread the particle moves to its middle, across it only: g times the inverse is 1 across and small along
  let thin = 1.0 - smoothstep(0.05, 0.11, least); let to = vec3f(A.x * mean.x + X.x * mean.y + X.y * mean.z, X.x * mean.x + A.y * mean.y + X.z * mean.z, X.y * mean.x + X.z * mean.y + A.z * mean.z) * ${f(R * R)};
  let vol = A.x * (A.y * A.z - X.z * X.z) - X.x * (X.x * A.z - X.z * X.y) + X.y * (X.x * X.z - A.y * X.y);
  SHAPE[id.x * 3u] = vec4f(p.xyz + to * thin * 0.9, ${f((0.125 * 105) / (32 * Math.PI))} * gaps * wide * sqrt(wide) * sqrt(max(vol, 0.0))); SHAPE[id.x * 3u + 1u] = vec4f(A * wide, least); SHAPE[id.x * 3u + 2u] = vec4f(X * wide, min(p.w, 60.0));
${dense ? '' : `  let ext = ${f(R)} * sqrt(D / (g * wide)) + thin * ${f(t.cling)}; let at = p.xyz + to * thin * 0.9; let b0 = vec3i(max((at - ext) * U.fine - 0.5, vec3f(0.0))) / 4; let b1 = min(vec3i(max((at + ext) * U.fine + 0.5, vec3f(0.0))) / 4, vec3i((U.dim + 3u) / 4u) - 1);
  for (var c = b0.z; c <= b1.z; c++) { for (var b = b0.y; b <= b1.y; b++) { for (var a = b0.x; a <= b1.x; a++) { mark(vec3i(a, b, c)); } } }
`}}`,
  // The grid keeps liquid that runs down a wall up to a cell away from it, and nothing in the solver pulls it closer. So a thin
  // sheet that lies along a solid moves over by the empty distance between them
  cling: `${HEAD}@group(0) @binding(1) var<storage, read_write> SHAPE: array<vec4f>;
@group(0) @binding(3) var<storage, read> SOLID: array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= U.n) { return; } let s = SHAPE[id.x * 3u]; if (s.w <= 0.0) { return; } let s1 = SHAPE[id.x * 3u + 1u]; let thin = 1.0 - smoothstep(0.05, 0.11, s1.w); if (thin <= 0.0) { return; } let o2 = SHAPE[id.x * 3u + 2u].xyz;
  let x = clamp(s.xyz * U.fine - 0.5, vec3f(0.0), vec3f(U.dim) - 2.001); let b = vec3u(x); let t = x - vec3f(b); var wall = 0.0; var up = vec3f(0.0);
  for (var i = 0u; i < 8u; i++) { let o = vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u); let d = SOLID[cellIx(b + o)]; let w = mix(1.0 - t, t, vec3f(o)); let e = vec3f(o) * 2.0 - 1.0; wall += w.x * w.y * w.z * d; up += d * vec3f(e.x * w.y * w.z, w.x * e.y * w.z, w.x * w.y * e.z); }
  let n = up / max(length(up), 1e-6); let gap = wall - sqrt(3.0 * s1.w); if (gap <= 0.0) { return; }
  let flat = smoothstep(0.5, 0.9, (dot(n * n, s1.xyz) + 2.0 * dot(n.xxy * n.yzz, o2)) * ${f(R * R)});
  SHAPE[id.x * 3u] = vec4f(s.xyz - n * min(gap * (1.0 - smoothstep(${f(t.cling * 0.8)}, ${f(t.cling * 1.4)}, gap)), ${f(t.cling)}) * thin * flat, s.w);
}`,
  splat: SPLAT('s0.w'), more: SPLAT('s0.w * s1.w'),
  // how full does each particle find the middle of its kernel, solids included? If too little, it will count for more
  sense: `${HEAD}${SHARE}@group(0) @binding(1) var<storage, read_write> SHAPE: array<vec4f>;
@group(0) @binding(2) var<storage, read> A: array<i32>;
@group(0) @binding(3) var<storage, read> SOLID: array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= U.n) { return; } let s = SHAPE[id.x * 3u]; if (s.w <= 0.0) { return; }
  let x = clamp(s.xyz * U.fine - 0.5, vec3f(0.0), vec3f(U.dim) - 2.001); let b = vec3u(x); let t = x - vec3f(b); var full = 0.0;
  for (var i = 0u; i < 8u; i++) { let o = vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u); let k = cellIx(b + o); let w = mix(1.0 - t, t, vec3f(o)); full += w.x * w.y * w.z * (f32(A[k * 2u]) * ${1 / ONE} + share(-SOLID[k] * ${f(1 / R)})); }
  SHAPE[id.x * 3u + 1u].w = clamp(${f(t.least)} / max(full, 0.01) - 1.0, 0.0, 12.0);
}`,
});
/** each particle adds its kernel to the texels inside its ellipsoid, a row at a time: the ends of a row come from a quadratic */
const SPLAT = (height: string) => `${HEAD}@group(0) @binding(1) var<storage, read> SHAPE: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> A: array<atomic<i32>>;     // how full, and that times age
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= U.n) { return; } let s0 = SHAPE[id.x * 3u]; let s1 = SHAPE[id.x * 3u + 1u]; let k = ${height}; if (k <= 0.0) { return; } let s2 = SHAPE[id.x * 3u + 2u];
  let g = 1.0 / (U.fine * U.fine); let q = s1.xyz * g; let o = s2.xyz * g; let x = s0.xyz * U.fine - 0.5; let hi = vec3f(U.dim) - 1.0;
  let det = q.x * (q.y * q.z - o.z * o.z) - o.x * (o.x * q.z - o.z * o.y) + o.y * (o.x * o.z - q.y * o.y); let ext = sqrt(vec2f(q.x * q.z - o.y * o.y, q.x * q.y - o.x * o.x) / det);
  for (var c = i32(ceil(max(x.z - ext.y, 0.0))); c <= i32(min(x.z + ext.y, hi.z)); c++) { let dz = f32(c) - x.z; for (var b = i32(ceil(max(x.y - ext.x, 0.0))); b <= i32(min(x.y + ext.x, hi.y)); b++) { let dy = f32(b) - x.y;
    let m = (o.x * dy + o.y * dz) / q.x; let e = q.y * dy * dy + q.z * dz * dz + 2.0 * o.z * dy * dz; let w = (1.0 - e) / q.x + m * m; if (w <= 0.0) { continue; } let r = sqrt(w);
    for (var a = i32(ceil(max(x.x - m - r, 0.0))); a <= i32(min(x.x - m + r, hi.x)); a++) { let dx = f32(a) - x.x + m; let u = (w - dx * dx) * q.x; if (u <= 0.0) { continue; }
      let v = k * u * u; let i = ((u32(c) * U.dim.y + u32(b)) * U.dim.x + u32(a)) * 2u; atomicAdd(&A[i], i32(round(v * ${ONE}.0))); atomicAdd(&A[i + 1u], i32(round(v * s2.w * ${ONE / 4}.0))); }
  } }
}`;
const cells = (t: T, R: number, dense: boolean): Record<string, string> => ({
  field: `${HEAD}${SHARE}${dense ? '' : `${EPOCH}@group(0) @binding(4) var<storage, read_write> SEEN: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> HOME: array<u32>;
@group(0) @binding(6) var<storage, read_write> HOMES: array<atomic<u32>>;
`}@group(0) @binding(1) var<storage, read_write> A: array<i32>;
@group(0) @binding(2) var<storage, read> SOLID: array<f32>;
@group(0) @binding(3) var<storage, read_write> D: array<vec2f>;
/** the inverse of share, by Newton's method from the shape it has near its ends */
fn plane(s: f32) -> f32 { let q = min(s, 1.0 - s); if (q <= 0.0) { return select(-1.0, 1.0, s > 0.5); } var z = 1.0 - pow(q / 2.1875, 0.25); for (var i = 0; i < 5; i++) { let e = 1.0 - z * z; z = clamp(z - (share(z) - 1.0 + q) / max(1.09375 * e * e * e, 1e-5), 0.0, 1.0); } return select(-z, z, s > 0.5); }
${EVERY} if (any(id >= U.dim)) { return; } let i = cellIx(id); let w = f32(A[i * 2u]) * ${1 / ONE}; let ag = f32(A[i * 2u + 1u]) * ${4 / ONE}; A[i * 2u] = 0; A[i * 2u + 1u] = 0;
  if (w < 0.002) { D[i] = vec2f(8.0, 0.0); return; }
  let wall = SOLID[i]; var d = -${f(R)} * plane(clamp(w + share(-wall * ${f(1 / R)}), 0.0, 1.0));
  // where the film thins out to nothing it dips below the solid, or rounding would leave a skin on everything
  let deep = wall - d; if (deep < ${f(t.edge)}) { let u = 1.0 - max(deep, 0.0) * ${f(1 / t.edge)}; d += ${f(t.edge)} * u * u; }
  d *= U.fine; if (d >= 1.0) { D[i] = vec2f(8.0, 0.0); return; } D[i] = vec2f(d, ag / w);
${dense ? '' : '  let hd = (U.dim + 3u) / 4u; let hb = id / 4u; let me = (hb.z * hd.y + hb.y) * hd.x + hb.x; if (atomicLoad(&SEEN[me]) != E.now && atomicExchange(&SEEN[me], E.now) != E.now) { HOME[atomicAdd(&HOMES[1], 1u)] = me; }\n'}}`,
  // true distances spread outwards, so rays may take long steps through empty air: one axis at a time, by Pythagoras
  ...Object.fromEntries(['x', 'y', 'z'].map(k => [`spread ${k}`, `${HEAD}@group(0) @binding(1) var<storage, read> A: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> B: array<vec2f>;
${EVERY} if (any(id >= U.dim)) { return; } let i = cellIx(id); var best = A[i]; if (best.x < 1.0) { B[i] = best; return; }
  let step = ${{ x: '1', y: 'i32(U.dim.x)', z: 'i32(U.dim.x * U.dim.y)' }[k as 'x']}; let here = i32(id.${k}); let hi = min(${FAR}, i32(U.dim.${k}) - 1 - here);
  for (var o = max(-${FAR}, -here); o <= hi; o++) { let v = A[i32(i) + o * step]; if (v.x >= 8.0) { continue; } let u = max(v.x, 0.0); let d = sqrt(u * u + f32(o * o)); if (d < best.x) { best = vec2f(d, v.y); } }
  B[i] = best;
}`])),
  store: `${HEAD}@group(0) @binding(1) var<storage, read> A: array<vec2f>;
@group(0) @binding(2) var T: texture_storage_3d<rgba16float, write>;
${EVERY} if (any(id >= U.dim)) { return; } let v = A[cellIx(id)]; textureStore(T, id, vec4f(v.x * U.h, v.y, 0.0, 0.0)); }`,
});
const LISTS: Record<string, string> = {
  begin: `@group(0) @binding(1) var<storage, read_write> COUNT: array<u32>;\n@group(0) @binding(2) var<storage, read_write> HOMES: array<u32>;\n@compute @workgroup_size(1) fn main() { COUNT[1] = 0u; HOMES[1] = 0u; }`,
  // blocks that a long step may start from: within reach of one with a surface. They join the list of those with kernels in them
  near: `${HEAD}${MARK}@group(0) @binding(1) var<storage, read> HOME: array<u32>;
@group(0) @binding(2) var<storage, read> HOMES: array<u32>;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let at = wg.y * ${ROW}u + wg.x; if (at >= HOMES[1]) { return; } let bk = HOME[at]; let bd = vec3i((U.dim + 3u) / 4u); let b = vec3i(vec3u(bk % u32(bd.x), (bk / u32(bd.x)) % u32(bd.y), bk / u32(bd.x * bd.y))); let side = u32(2 * E.reach + 1);
  for (var k = li; k < side * side * side; k += 64u) { let q = b + vec3i(vec3u(k % side, (k / side) % side, k / (side * side))) - E.reach; if (all(q >= vec3i(0)) && all(q < bd)) { mark(q); } }
}`,
  // a dispatch has at most 65535 groups along one side, so lay the list out in rows
  size: `@group(0) @binding(1) var<storage, read> COUNT: array<u32>;\n@group(0) @binding(2) var<storage, read_write> ARGS: array<u32>;
@compute @workgroup_size(1) fn main() { ARGS[0] = ${ROW}u; ARGS[1] = (COUNT[1] + ${ROW - 1}u) / ${ROW}u; ARGS[2] = 1u; }`,
  reset: listed(`${HEAD}@group(0) @binding(1) var<storage, read_write> D0: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> D1: array<vec2f>;
@group(0) @binding(3) var T: texture_storage_3d<rgba16float, write>;
${EVERY} if (any(id >= U.dim)) { return; } let i = cellIx(id); D0[i] = vec2f(8.0, 0.0); D1[i] = vec2f(8.0, 0.0); textureStore(T, id, vec4f(8.0 * U.h, 0.0, 0.0, 0.0)); }`),
};
type Res = GPUBuffer | GPUTextureView;
export type Solid = (cell: number) => SimGiven['solid'];
const NOTHING: Solid = () => ({ code: 'fn solidAt(c: vec3i) -> f32 { return 1e3; }\n', buffers: {} });
export class Surface {
  dev: GPUDevice; dim: [number, number, number]; h: number; fine: number; tex: GPUTexture; dense: boolean; n: number;
  private pipes: Record<string, GPUComputePipeline>; private b: Record<string, GPUBuffer> = {}; private view: GPUTextureView; private epoch = 0; private ldim: number[]; private solid: SimGiven['solid'];
  private constructor(dev: GPUDevice, dim: number[], h: number, fine: number, n: number, dense: boolean, t: T, solid: SimGiven['solid'], pipes: Record<string, GPUComputePipeline>) {
    this.dev = dev; this.pipes = pipes; this.dense = dense; this.n = n; this.fine = fine; this.solid = solid; this.dim = dim.map(x => Math.ceil(x * fine)) as [number, number, number]; this.h = h / fine; this.ldim = dim.map(x => Math.ceil(x / t.near) + 3);
    this.tex = dev.createTexture({ size: this.dim, dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC }); this.view = this.tex.createView();
    const M = this.dim[0] * this.dim[1] * this.dim[2], B = this.dim.map(x => Math.ceil(x / 4)).reduce((x, y) => x * y), S = GPUBufferUsage.STORAGE, Un = GPUBufferUsage.UNIFORM;
    this.buf('A', M * 8, S); this.buf('SOLID', M * 4, S); this.buf('D0', M * 8, S); this.buf('D1', M * 8, S); this.buf('KNOWN', B * 4, S); this.buf('M', this.ldim[0] * this.ldim[1] * this.ldim[2] * 40, S); this.buf('SHAPE', n * 48, S);
    this.buf('E', 16, Un); dev.queue.writeBuffer(this.b.E, 0, new Uint32Array([0, Math.ceil(FAR / 4), 0, 0]));
    if (!dense) { for (const k of ['FLAG', 'SEEN', 'HOME', 'LIST', 'OLD']) this.buf(k, B * 4, S); for (const k of ['COUNT', 'HOMES', 'OLDCOUNT']) this.buf(k, 16, S); for (const k of ['ARGS', 'HARGS', 'OLDARGS']) this.buf(k, 16, S | GPUBufferUsage.INDIRECT); }
    const u = new ArrayBuffer(48); new Uint32Array(u).set([...this.dim, n, ...this.ldim, 0]); new Float32Array(u).set([fine, this.h, 0, 0], 8); this.buf('U', 48, Un); dev.queue.writeBuffer(this.b.U, 0, u);
    if (!dense) { // before the first frame, everything is far away
      const all = new Uint32Array(B); for (let i = 0; i < B; i++) all[i] = i; dev.queue.writeBuffer(this.b.LIST, 0, all); dev.queue.writeBuffer(this.b.COUNT, 0, new Uint32Array([0, B, 0, 0])); dev.queue.writeBuffer(this.b.ARGS, 0, new Uint32Array([ROW, Math.ceil(B / ROW), 1, 0]));
    }
  }
  static async create(dev: GPUDevice, dim: number[], h: number, n: number, pipe: MakePipe, o: { solid?: Solid; dense?: boolean; tune?: Partial<T> } = {}): Promise<Surface> {
    // a finer grid for the surface than for the motion, if there is room
    const fine = dim[0] * dim[1] * dim[2] * 3.375 < 9e6 ? 1.5 : 1, t = { ...TUNE, ...o.tune }, R = t.narrow / fine, solid = (o.solid ?? NOTHING)(h / fine), over = cells(t, R, !!o.dense);
    over.solid = SOLID(solid.code, h);
    const text: Record<string, string> = { ...particles(t, R, !!o.dense), ...Object.fromEntries(Object.entries(over).map(([k, c]) => [k, o.dense ? c : listed(c)])), ...(o.dense ? {} : LISTS) };
    const made = await Promise.all(Object.entries(text).map(([k, c]) => pipe(c, `surf-${k}`))); return new Surface(dev, dim, h, fine, n, !!o.dense, t, solid, Object.fromEntries(Object.keys(text).map((k, i) => [k, made[i]])));
  }
  private buf(name: string, size: number, usage: number): void { this.b[name] = this.dev.createBuffer({ label: name, size: Math.max(16, Math.ceil(size / 16) * 16), usage: usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }); }
  private bind(pipe: string, e: [number, Res][]): GPUBindGroup { return this.dev.createBindGroup({ layout: this.pipes[pipe].getBindGroupLayout(0), entries: e.map(([binding, r]) => ({ binding, resource: 'size' in r ? { buffer: r as GPUBuffer } : (r as GPUTextureView) })) }); }
  /** the passes for one frame's particles, by name */
  encode(enc: GPUCommandEncoder, frame: GPUBuffer, go: (name: string, run: (c: GPUComputePassEncoder) => void) => void): void {
    const b = this.b, groups = this.dim.map(x => Math.ceil(x / 4)) as [number, number, number], parts = Math.max(1, Math.ceil(this.n / 64)), u: [number, Res] = [0, b.U];
    const run = (k: string, e: [number, Res][], how: (c: GPUComputePassEncoder) => void, name = k) => { const g = this.bind(k, e), p = this.pipes[k]; go(name, c => { c.setPipeline(p); c.setBindGroup(0, g); how(c); }); };
    const over = (k: string, e: [number, Res][]) => run(k, this.dense ? e : [...e, [10, b.LIST], [11, b.COUNT]], c => (this.dense ? c.dispatchWorkgroups(...groups) : c.dispatchWorkgroupsIndirect(b.ARGS, 0))), all = (k: string, e: [number, Res][]) => run(k, [u, ...e], c => c.dispatchWorkgroups(parts));
    const marks: [number, Res][] = this.dense ? [] : [[12, b.E], [7, b.FLAG], [8, b.LIST], [9, b.COUNT]], size = (count: GPUBuffer, args: GPUBuffer) => { if (!this.dense) run('size', [[1, count], [2, args]], c => c.dispatchWorkgroups(1)); };
    enc.clearBuffer(b.M);
    if (!this.dense) {
      enc.copyBufferToBuffer(b.LIST, 0, b.OLD, 0, b.OLD.size); enc.copyBufferToBuffer(b.COUNT, 0, b.OLDCOUNT, 0, 16); enc.copyBufferToBuffer(b.ARGS, 0, b.OLDARGS, 0, 16); this.dev.queue.writeBuffer(b.E, 0, new Uint32Array([++this.epoch]));
      run('reset', [u, [1, b.D0], [2, b.D1], [3, this.view], [10, b.OLD], [11, b.OLDCOUNT]], c => c.dispatchWorkgroupsIndirect(b.OLDARGS, 0)); run('begin', [[1, b.COUNT], [2, b.HOMES]], c => c.dispatchWorkgroups(1));
    }
    all('moments', [[1, frame], [2, b.M]]); all('shape', [[1, frame], [2, b.M], [3, b.SHAPE], ...marks]); size(b.COUNT, b.ARGS);
    over('solid', [u, [1, b.KNOWN], [2, b.SOLID], ...(['S', 'OBJ'].flatMap((k, i) => (this.solid.buffers[k] ? [[14 + i, this.solid.buffers[k]]] : [])) as [number, Res][])]);
    all('cling', [[1, b.SHAPE], [3, b.SOLID]]); all('splat', [[1, b.SHAPE], [2, b.A]]); all('sense', [[1, b.SHAPE], [2, b.A], [3, b.SOLID]]); all('more', [[1, b.SHAPE], [2, b.A]]);
    over('field', [u, [1, b.A], [2, b.SOLID], [3, b.D0], ...(this.dense ? [] : [[12, b.E], [4, b.SEEN], [5, b.HOME], [6, b.HOMES]] as [number, Res][])]);
    if (!this.dense) { size(b.HOMES, b.HARGS); run('near', [u, ...marks, [1, b.HOME], [2, b.HOMES]], c => c.dispatchWorkgroupsIndirect(b.HARGS, 0)); size(b.COUNT, b.ARGS); }
    over('spread x', [u, [1, b.D0], [2, b.D1]]); over('spread y', [u, [1, b.D1], [2, b.D0]]); over('spread z', [u, [1, b.D0], [2, b.D1]]);
    over('store', [u, [1, b.D1], [2, this.view]]);
  }
  build(frame: GPUBuffer): void { const enc = this.dev.createCommandEncoder(), runs: ((c: GPUComputePassEncoder) => void)[] = []; this.encode(enc, frame, (_, run) => runs.push(run)); const c = enc.beginComputePass(); runs.forEach(r => r(c)); c.end(); this.dev.queue.submit([enc.finish()]); }
  destroy(): void { Object.values(this.b).forEach(x => x.destroy()); Object.values(this.solid.buffers).forEach(x => x.destroy()); this.tex.destroy(); }
}
/** the solids never move, so each block asks once: its count is full only after all 64 of its cells have asked */
const SOLID = (solid: string, h: number) => `${HEAD}${solid}@group(0) @binding(1) var<storage, read_write> KNOWN: array<atomic<u32>>;
@group(0) @binding(2) var<storage, read_write> SOLID: array<f32>;
${EVERY} if (any(id >= U.dim)) { return; } let bn = (U.dim + 3u) / 4u; let bi = id / 4u; let kn = (bi.z * bn.y + bi.y) * bn.x + bi.x;
  if (atomicLoad(&KNOWN[kn]) >= 64u) { return; } SOLID[cellIx(id)] = solidAt(vec3i(id)) * ${f(1 / h)}; atomicAdd(&KNOWN[kn], 1u);
}`;
