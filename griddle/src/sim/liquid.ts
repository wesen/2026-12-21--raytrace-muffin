// liquid.ts — a weakly compressible MLS-MPM liquid (Hu et al. 2018) on the GPU, for pours a few hundred millilitres big.
//
// Particles carry mass, velocity and a local velocity gradient C; a grid is rebuilt every step to exchange momentum.
//   splat    mass and momentum of each particle onto its 27 nearest cells        (integers, so the sum has no order)
//   push     pressure and viscosity as forces, now that each cell's mass is known
//   grid     gravity; cells inside a solid stop the liquid; clear the accumulators
//   gather   velocity and C back to the particles, and move them
// Adding integers is associative, so a run gives the same bits every time on one machine: a frame can be cached by the
// hash of its inputs. Units are SI except positions, which are in cells.
export const PER_CELL = 8;
const FIX = 1048576; // 2^20
export const REFRESH = 16;
/** seconds after which a particle's own count of its compression fades: long against a pressure wave, short against drift */
export const FORGET = 0.03;

export const SIM_STRUCTS = /* wgsl */ `
struct Part { x: vec4f, v: vec4f, c0: vec4f, c1: vec4f, c2: vec4f, }   // x: position (cells), birth step · v: velocity, age
struct SimU { dim: vec3u, n: u32, lo: vec3f, h: f32, dt: f32, g: f32, rho: f32, mu: f32, c2: f32, steps: u32, tension: f32, pad: f32, }
@group(0) @binding(0) var<uniform> U: SimU;
@group(0) @binding(1) var<storage, read_write> P: array<Part>;
@group(0) @binding(2) var<storage, read_write> G: array<atomic<i32>>;   // momentum x, y, z and mass, times 2^20
@group(0) @binding(3) var<storage, read_write> V: array<vec4f>;          // cell velocity
@group(0) @binding(4) var<storage, read> O: array<f32>;                  // distance to the nearest solid, metres
@group(0) @binding(5) var<storage, read_write> K: array<u32>;            // step counter
fn cellIx(c: vec3u) -> u32 { return (c.z * U.dim.y + c.y) * U.dim.x + c.x; }
`;
// The kernel is centred on the nearest cell: f is the offset from the lower neighbour's centre, in 0.5 .. 1.5
const COMMON = SIM_STRUCTS.replace(/struct W3[\s\S]*$/, '') + /* wgsl */ `
struct Near { base: vec3i, f: vec3f, w: array<vec3f, 3>, }
fn near(x: vec3f) -> Near {
  var r: Near; r.base = vec3i(floor(x)) - 1; r.f = x - vec3f(r.base) - 0.5;
  let f = r.f; r.w[0] = 0.5 * (1.5 - f) * (1.5 - f); r.w[1] = 0.75 - (f - 1.0) * (f - 1.0); r.w[2] = 0.5 * (f - 0.5) * (f - 0.5); return r;
}
// The part of a cell's kernel that lies inside a solid, d metres away: the B-spline's integral. A wall counts as full of
// resting liquid; otherwise the liquid beside it looks half empty and packs until its level has sunk.
fn wallShare(d: f32) -> f32 {
  let t = clamp(-d / U.h, -1.5, 1.5); let u = 1.5 - abs(t); let tail = u * u * u / 6.0;
  if (abs(t) < 0.5) { return 0.5 + 0.75 * t - t * t * t / 3.0; } return select(tail, 1.0 - tail, t > 0.0);
}
fn alive(p: Part) -> bool { return p.x.w >= 0.0 && f32(K[0]) >= p.x.w; }
const FIX: f32 = ${FIX}.0;
fn add(i: u32, q: vec4f) { let k = vec4i(round(q * FIX)); atomicAdd(&G[i * 4u], k.x); atomicAdd(&G[i * 4u + 1u], k.y); atomicAdd(&G[i * 4u + 2u], k.z); if (k.w != 0) { atomicAdd(&G[i * 4u + 3u], k.w); } }
`;
const EACH = (body: string) => `for (var a = 0; a < 3; a++) { for (var b = 0; b < 3; b++) { for (var c = 0; c < 3; c++) {
      let w = q.w[a].x * q.w[b].y * q.w[c].z; let i = cellIx(vec3u(q.base + vec3i(a, b, c))); let d = (vec3f(f32(a), f32(b), f32(c)) - q.f) * U.h;
      ${body}
    } } }`;
export const SIM = {
  splat: COMMON + /* wgsl */ `@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= U.n) { return; } let p = P[id.x]; if (!alive(p)) { return; }
    let q = near(p.x.xyz); let C = mat3x3f(p.c0.xyz, p.c1.xyz, p.c2.xyz);
    ${EACH('add(i, vec4f(w * (p.v.xyz + C * d), w));')}
  }`,
  push: COMMON + /* wgsl */ `@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= U.n) { return; } let p = P[id.x]; if (!alive(p)) { return; }
    let q = near(p.x.xyz); var m = 0.0;
    ${EACH(`m += w * (f32(atomicLoad(&G[i * 4u + 3u])) / FIX + ${PER_CELL}.0 * wallShare(O[i]));`)}
    // how full the neighbourhood is, against ${PER_CELL} particles a cell. Near a free surface it is never full: no pressure
    // A stream thinner than the kernel never looks full, and would be squeezed to a thread. So each particle also keeps count
    // of its own compression (c0.w, from the divergence it has seen), and the larger of the two estimates holds
    let J = max(m / ${PER_CELL}.0, 1.0 + p.c0.w); let pr = max(U.c2 * U.rho * (J - 1.0), -U.tension);
    let C = mat3x3f(p.c0.xyz, p.c1.xyz, p.c2.xyz); let D = C + transpose(C);
    let s = mat3x3f(D[0] * U.mu - vec3f(pr, 0.0, 0.0), D[1] * U.mu - vec3f(0.0, pr, 0.0), D[2] * U.mu - vec3f(0.0, 0.0, pr));
    let k = -U.dt * 4.0 / (U.h * U.h) / (U.rho * max(J, 0.6));
    ${EACH('add(i, vec4f(w * k * (s * d), 0.0));')}
  }`,
  // one workgroup is one block of 4 x 4 x 4 cells, and only blocks near a particle are visited (see blocks below)
  grid: COMMON + /* wgsl */ `@group(0) @binding(7) var<storage, read> LIST: array<u32>;
  @compute @workgroup_size(4, 4, 4) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) lid: vec3u) {
    let bk = LIST[wg.x + wg.y * 32768u]; let bd = (U.dim + 3u) / 4u; let id = vec3u(bk % bd.x, (bk / bd.x) % bd.y, bk / (bd.x * bd.y)) * 4u + lid;
    if (any(id >= U.dim)) { return; } let i = cellIx(id);
    let m = f32(atomicExchange(&G[i * 4u + 3u], 0));
    let mv = vec3f(f32(atomicExchange(&G[i * 4u], 0)), f32(atomicExchange(&G[i * 4u + 1u], 0)), f32(atomicExchange(&G[i * 4u + 2u], 0)));
    if (m <= 0.0) { V[i] = vec4f(0.0); return; }
    var v = mv / m; v.y -= U.g * U.dt;
    let o = O[i];
    if (o < 0.0) { v = vec3f(0.0); } // a viscous liquid sticks to what it touches
    else if (o < U.h) { // the last cell before the wall: never move into it
      let x = vec3i(id); let e = vec3i(1, 0, 0); let D = vec3i(U.dim) - 1;
      let g = vec3f(O[cellIx(vec3u(min(x + e.xyy, D)))] - O[cellIx(vec3u(max(x - e.xyy, vec3i(0))))], O[cellIx(vec3u(min(x + e.yxy, D)))] - O[cellIx(vec3u(max(x - e.yxy, vec3i(0))))], O[cellIx(vec3u(min(x + e.yyx, D)))] - O[cellIx(vec3u(max(x - e.yyx, vec3i(0))))]);
      let n = g / max(length(g), 1e-9); let into = min(dot(v, n), 0.0); v -= n * into;
      // The stopped cell's centre lies behind the wall, so on the grid the wall sits too deep and a film runs too fast. Add
      // the drag that is missing: a wall o away pulls with mu v / o, the grid only with mu v / h. Implicit, so always stable
      v /= 1.0 + U.dt * U.mu / U.rho * (1.0 / max(o, 0.02 * U.h) - 1.0 / U.h) / U.h;
    }
    let edge = (vec3i(id) < vec3i(3)) | (vec3i(id) >= vec3i(U.dim) - 3);
    if (any(edge)) { v = vec3f(0.0); }
    V[i] = vec4f(v, m / FIX);
  }`,
  gather: COMMON + /* wgsl */ `@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= U.n) { return; } var p = P[id.x]; if (!alive(p)) { return; }
    let q = near(p.x.xyz); var v = vec3f(0.0); var C = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
    ${EACH('let vi = V[i].xyz * w; v += vi; C[0] += vi * d.x; C[1] += vi * d.y; C[2] += vi * d.z;')}
    C = C * (4.0 / (U.h * U.h));
    let own = clamp((1.0 + p.c0.w) * (1.0 - U.dt * (C[0].x + C[1].y + C[2].z)) * (1.0 - U.dt / ${FORGET}) + U.dt / ${FORGET}, 0.9, 1.1) - 1.0;
    let lim = 0.12 * U.h / U.dt; /* 16 steps stay under two cells: the margin mark relies on */ let sp = length(v); if (sp > lim) { v *= lim / sp; }
    var x = p.x.xyz + v * (U.dt / U.h);
    x = clamp(x, vec3f(3.0), vec3f(U.dim) - 3.0);
    P[id.x].x = vec4f(x, p.x.w); P[id.x].v = vec4f(v, p.v.w + U.dt); P[id.x].c0 = vec4f(C[0], own); P[id.x].c1 = vec4f(C[1], 0.0); P[id.x].c2 = vec4f(C[2], 0.0);
  }`,
  // Every REFRESH steps: which blocks can a particle touch until next time? A particle moves less than a tenth of a cell a
  // step, so a margin of two cells beyond its own 3 x 3 x 3 neighbourhood is safe. Every other cell stays zero.
  mark: COMMON + /* wgsl */ `@group(0) @binding(8) var<storage, read_write> FLAG: array<atomic<u32>>;
  @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= U.n) { return; } let p = P[id.x]; if (p.x.w < 0.0 || f32(K[0] + ${REFRESH}u) < p.x.w) { return; }
    let bd = vec3i((U.dim + 3u) / 4u); let a = max(vec3i(floor(p.x.xyz)) - 3, vec3i(0)) / 4; let b = min(vec3i(floor(p.x.xyz)) + 3, vec3i(U.dim) - 1) / 4;
    for (var z = a.z; z <= b.z; z++) { for (var y = a.y; y <= b.y; y++) { for (var x = a.x; x <= b.x; x++) { atomicStore(&FLAG[(z * bd.y + y) * bd.x + x], 1u); } } }
  }`,
  collect: COMMON + /* wgsl */ `@group(0) @binding(7) var<storage, read_write> LIST: array<u32>;
  @group(0) @binding(8) var<storage, read_write> FLAG: array<atomic<u32>>;
  @group(0) @binding(9) var<storage, read_write> ARGS: array<atomic<u32>>;
  @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
    let bd = (U.dim + 3u) / 4u; if (id.x >= bd.x * bd.y * bd.z) { return; }
    if (atomicExchange(&FLAG[id.x], 0u) != 0u) { LIST[atomicAdd(&ARGS[0], 1u)] = id.x; }
  }`,
  tick: COMMON + `@compute @workgroup_size(1) fn main() { K[0] += 1u; }`,
};

// ---------------------------------------------------------------- particles → a surface
// Zhu and Bridson's surface: at each grid point, the distance to the weighted average of nearby particle positions, less a
// radius. Then a few sweeps spread true distances outwards, so rays may take long steps through empty air.
export const SURF_STRUCT = /* wgsl */ `
struct SurfU { dim: vec3u, n: u32, scale: f32, radius: f32, h: f32, step: f32, }
@group(0) @binding(0) var<uniform> U: SurfU;
fn cellIx(c: vec3u) -> u32 { return (c.z * U.dim.y + c.y) * U.dim.x + c.x; }
`;
export const SURFACE = {
  splat: SURF_STRUCT + /* wgsl */ `
@group(0) @binding(1) var<storage, read> P: array<vec4f>;                 // position in solver cells, age (or -1)
@group(0) @binding(2) var<storage, read_write> A: array<atomic<i32>>;     // weighted offset x, y, z, weight, weighted age
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= U.n) { return; } let p = P[id.x]; if (p.w < 0.0) { return; }
  let x = p.xyz * U.scale; let base = vec3i(floor(x));
  let R = i32(ceil(2.2361 * U.scale)); let far2 = 5.0 * U.scale * U.scale;
  for (var a = -R; a <= R; a++) { for (var b = -R; b <= R; b++) { for (var c = -R; c <= R; c++) {
    let q = base + vec3i(a, b, c); if (any(q < vec3i(0)) || any(q >= vec3i(U.dim))) { continue; }
    let d = x - vec3f(q) - 0.5; let r2 = dot(d, d) / far2; if (r2 >= 1.0) { continue; }
    let w = (1.0 - r2) * (1.0 - r2) * (1.0 - r2); let i = cellIx(vec3u(q)) * 5u; let k = vec4i(vec4f(d * w, w) * 65536.0);
    atomicAdd(&A[i], k.x); atomicAdd(&A[i + 1u], k.y); atomicAdd(&A[i + 2u], k.z); atomicAdd(&A[i + 3u], k.w); atomicAdd(&A[i + 4u], i32(w * min(p.w, 60.0) * 256.0));
  } } }
}`,
  field: SURF_STRUCT + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> A: array<atomic<i32>>;
@group(0) @binding(2) var<storage, read_write> D: array<vec2f>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= U.dim)) { return; } let i = cellIx(id); let k = i * 5u;
  let w = f32(atomicExchange(&A[k + 3u], 0)); let o = vec3f(f32(atomicExchange(&A[k], 0)), f32(atomicExchange(&A[k + 1u], 0)), f32(atomicExchange(&A[k + 2u], 0))); let ag = f32(atomicExchange(&A[k + 4u], 0)) * 256.0;
  if (w < 65536.0 * 0.004) { D[i] = vec2f(8.0, 0.0); return; }
  // few particles: the average jumps about, so let the radius shrink with the weight
  let thin = smoothstep(0.0, 1.2, w / 65536.0);
  D[i] = vec2f(length(o / w) - U.radius * mix(0.55, 1.0, thin), ag / w);
}`,
  // blur (step 0) and spreading of distances (step > 0) share one shape: read A, write B
  relax: SURF_STRUCT + /* wgsl */ `
@group(0) @binding(1) var<storage, read> A: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> B: array<vec2f>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= U.dim)) { return; } let i = cellIx(id); let me = A[i]; let x = vec3i(id); let hi = vec3i(U.dim) - 1;
  if (U.step < 0.5) {
    if (me.x > 2.5) { B[i] = me; return; }
    var s = 0.0; var W = 0.0;
    for (var a = -1; a <= 1; a++) { for (var b = -1; b <= 1; b++) { for (var c = -1; c <= 1; c++) { let q = x + vec3i(a, b, c); if (any(q < vec3i(0)) || any(q > hi)) { continue; } let w = 1.0 / f32(1 << u32(abs(a) + abs(b) + abs(c))); s += w * min(A[cellIx(vec3u(q))].x, 1.5); W += w; } } }
    B[i] = vec2f(min(s / W, me.x + 0.12), me.y); return; // smooths dents, but may not erase a thin stream
  }
  if (me.x < 1.0) { B[i] = me; return; }
  var r = 8.0; var ag = me.y;
  for (var a = -1; a <= 1; a++) { for (var b = -1; b <= 1; b++) { for (var c = -1; c <= 1; c++) { let q = x + vec3i(a, b, c); if (any(q < vec3i(0)) || any(q > hi) || (a == 0 && b == 0 && c == 0)) { continue; } let v = A[cellIx(vec3u(q))]; let d = v.x + 0.9 * length(vec3f(f32(a), f32(b), f32(c))); if (d < r) { r = d; if (v.y > 0.0) { ag = v.y; } } } } }
  B[i] = vec2f(min(r, max(me.x, r)), ag);
}`,
  store: SURF_STRUCT + /* wgsl */ `
@group(0) @binding(1) var<storage, read> A: array<vec2f>;
@group(0) @binding(2) var T: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= U.dim)) { return; } let v = A[cellIx(id)]; textureStore(T, id, vec4f(v.x * U.h, v.y, 0.0, 0.0));
}`,
};
/** particle positions packed for drawing and for the frame cache */
export const PACK = COMMON + /* wgsl */ `
@group(0) @binding(6) var<storage, read_write> Q: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { if (id.x >= U.n) { return; } let p = P[id.x]; Q[id.x] = vec4f(p.x.xyz, select(-1.0, p.v.w, alive(p))); }`;
