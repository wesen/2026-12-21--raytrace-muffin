// inspect.ts — a look at the simulation instead of the picture: the solids as plain clay with one ray a pixel, the liquid's
// particles as dots coloured by a quantity, and a cut through everything that shows the solver's cells. It costs a few
// milliseconds, so it can follow the simulation while that runs.
export const SHOW = ['speed', 'distance', 'age'] as const;
export interface Inspect {
  /** what the colour of a particle means: its speed, how far it is from the nearest solid, or how long ago it was poured */
  by: (typeof SHOW)[number];
  /** cut the scene open at right angles to this axis, at this place in metres. Only the particles in that layer of cells are drawn */
  cut?: { axis: 'x' | 'y' | 'z'; at: number } | null;
  /** also show the surface that the picture is made from */
  surface?: boolean;
}
export interface InspectReport { by: Inspect['by']; drawn: number; median: number; most: number; inside: number; unit: string; legend: [number, string][] }

/** where a value lies on the colour scale, from 0 to 1, and back. Speeds span four powers of ten, so theirs is logarithmic */
export const scale = (by: Inspect['by'], h: number, seconds: number) => by === 'speed' ? { lo: 1e-4, hi: 1, log: true, unit: 'm/s' } : by === 'distance' ? { lo: 0, hi: 4 * h, log: false, unit: 'm' } : { lo: 0, hi: seconds, log: false, unit: 's' };
export const BINS = 256;
/** viridis, as a polynomial fit by Matt Zucker */
const V = [[0.2777273272234177, 0.005407344544966578, 0.3340998053353061], [0.1050930431085774, 1.404613529898575, 1.384590162594685], [-0.3308618287255563, 0.214847559468213, 0.09509516302823659], [-4.634230498983486, -5.799100973351585, -19.33244095627987], [6.228269936347081, 14.17993336680509, 56.69055260068105], [4.776384997670288, -13.74514537774601, -65.35303263337234], [-5.435455855934631, 4.645852612178535, 26.3124352495832]];
export const viridis = (t: number): number[] => [0, 1, 2].map(c => Math.min(1, Math.max(0, V.reduceRight((s, v) => s * t + v[c], 0))));

export const INSPECT = /* wgsl */ `
struct Look { lo: vec4f, dim: vec4f, tn: f32, tf: f32, a: f32, b: f32, axis: i32, at: f32, by: u32, n: u32, dt: f32, log: u32, surface: u32, pad: u32, }
@group(0) @binding(12) var<uniform> I: Look;                               // lo.w: cell size; tn, tf: the depths the box spans; a, b: ends of the scale
@group(0) @binding(13) var<storage, read_write> CLAY: array<vec4f>;        // colour, distance along the ray
@group(0) @binding(14) var<storage, read> NOW: array<vec4f>;               // in cells; w: age, or -1 before it is poured
@group(0) @binding(15) var<storage, read> BEFORE: array<vec4f>;            // a film frame earlier
@group(0) @binding(16) var<storage, read_write> DOT: array<atomic<u32>>;   // depth above, value below, so that the smaller one is the nearer one
@group(0) @binding(17) var<storage, read_write> TALLY: array<atomic<u32>>; // how many fall on each step of the scale; then drawn, inside, most
@group(0) @binding(18) var SCREEN: texture_storage_2d<rgba8unorm, write>;
fn eyeRay(id: vec2u) -> vec3f { let q = ((vec2f(id) + 0.5) / U.res * 2.0 - 1.0) * vec2f(1.0, -U.res.y / U.res.x) * U.camX.w; return normalize(U.camZ.xyz + U.camX.xyz * q.x + U.camY.xyz * q.y); }
fn toSolids(p: vec3f) -> vec2f { // the distance to the nearest solid, and which
  var d = vec2f(1e3, -1.0); for (var i = 0u; i < U.count.x; i++) { let ob = OBJ[i]; let far = length(max(max(ob.lo.xyz - p, p - ob.hi.xyz), vec3f(0.0))); if (far > d.x) { continue; }
    let e = sdfD(ob.ix.x, toLocal(ob, p), ob.ix.y); if (e < d.x) { d = vec2f(e, f32(i)); } }
  return d;
}
fn clay(i: i32) -> vec3f { let k = vec3f(pcg3(vec3u(u32(i), 7u, 3u)) >> vec3u(24u)) / 255.0; return mix(vec3f(0.62, 0.6, 0.57), vec3f(0.5) + 0.35 * k, 0.35); }
@compute @workgroup_size(8, 8) fn inspectClay(@builtin(global_invocation_id) id: vec3u) {
  if (f32(id.x) >= U.res.x || f32(id.y) >= U.res.y) { return; }
  let ro = U.camP.xyz; let rd = eyeRay(id.xy); let inv = 1.0 / select(rd, vec3f(1e-9), abs(rd) < vec3f(1e-9)); let pixel = 2.0 * U.camX.w / U.res.x;
  var from0 = 0.0; var seen = vec3f(0.12, 0.13, 0.15); var depth = FAR; var over = vec4f(0.0);
  if (I.axis >= 0) {
    let t = (I.at - ro[I.axis]) * inv[I.axis]; if (t <= 0.0) { CLAY[id.y * u32(U.res.x) + id.x] = vec4f(seen, FAR); return; }
    from0 = t; let p = ro + rd * t; let s = toSolids(p); let c = (p - I.lo.xyz) / I.lo.w; let inBox = all(c >= vec3f(0.0)) && all(c <= I.dim.xyz); let px = pixel * t / I.lo.w;
    if (inBox) {
      if (U.liqLo.w > 0.5 && I.surface != 0u) { let l = liqAt(p).x; let e = pixel * t; if (l < 0.0) { over = vec4f(0.25, 0.55, 0.95, 0.35); } if (abs(l) < 1.2 * e) { over = vec4f(0.45, 0.75, 1.0, 1.0); } }
      var line = 0.0; for (var k = 0; k < 3; k++) { if (k != I.axis) { let f = abs(c[k] - round(c[k])); line = max(line, 1.0 - smoothstep(0.5 * px, 1.5 * px, f)); } }
      let seenAt = 0.4 * (1.0 - smoothstep(0.07, 0.16, px)); // lines closer than some six pixels are only a pattern if (over.a < 1.0) { over = mix(over, vec4f(0.85, 0.88, 0.92, 1.0), line * seenAt); }
      // what the solver takes for solid is decided at the middle of a cell
      var m = floor(c) + 0.5; m[I.axis] = c[I.axis]; if (px < 0.3 && length((c - m) * select(vec3f(1.0), vec3f(0.0), vec3<bool>(I.axis == 0, I.axis == 1, I.axis == 2))) < max(0.1, 0.6 * px)) { let q = toSolids(I.lo.xyz + m * I.lo.w).x; if (q < 0.0) { over = vec4f(0.95, 0.45, 0.3, 1.0); } }
    }
    if (s.x < 0.0) { let ring = 1.0 - 0.12 * step(0.9, fract(-s.x / 0.002)); seen = clay(i32(s.y)) * 0.55 * ring; if (s.x > -1.2 * pixel * t) { seen = vec3f(0.95); } CLAY[id.y * u32(U.res.x) + id.x] = vec4f(mix(seen, over.rgb, over.a), t); return; }
  }
  var hit = -1;
  for (var i = 0u; i < U.count.x; i++) { let ob = OBJ[i]; let s = slab(ro, inv, ob.lo.xyz, ob.hi.xyz); let t0 = max(s.x, from0); let t1 = min(s.y, depth); if (t0 >= t1) { continue; } let t = march(ob, ro, rd, t0, t1); if (t < depth) { depth = t; hit = i32(i); } }
  if (hit >= 0) { let n = normalAt(hit, ro + rd * depth); let l = 0.35 + 0.65 * max(0.0, dot(n, normalize(vec3f(-0.4, 0.8, 0.35)))); seen = clay(hit) * l * mix(1.0, 0.75, step(0.0, -dot(n, -rd))); }
  if (I.surface != 0u && I.axis < 0 && U.liqLo.w > 0.5) { let t = marchLiquid(ro, rd, inv, 0.0, depth); if (t < depth) { let n = liqGrad(ro + rd * t); let k = abs(dot(n, rd)); over = vec4f(mix(vec3f(0.8, 0.9, 1.0), vec3f(0.2, 0.45, 0.85), k), 0.75 - 0.45 * k); } }
  CLAY[id.y * u32(U.res.x) + id.x] = vec4f(mix(seen, over.rgb, over.a), depth);
}
@compute @workgroup_size(64) fn inspectDots(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x + id.y * 65535u * 64u; if (i >= I.n) { return; } let q = NOW[i]; if (q.w < 0.0) { return; }
  let h = I.lo.w; let p = I.lo.xyz + q.xyz * h; if (I.axis >= 0 && abs(p[I.axis] - I.at) > 0.5 * h) { return; }
  let near0 = toSolids(p).x; var v = q.w; if (I.by == 0u) { let o = BEFORE[i]; if (o.w < 0.0) { return; } v = length(q.xyz - o.xyz) * h / I.dt; } else if (I.by == 1u) { v = near0; }
  var u = (v - I.a) / (I.b - I.a); if (I.log != 0u) { u = log(max(v, 1e-9) / I.a) / log(I.b / I.a); } u = clamp(u, 0.0, 1.0);
  atomicAdd(&TALLY[u32(u * ${BINS - 1}.0 + 0.5)], 1u); atomicAdd(&TALLY[${BINS}], 1u); if (near0 < -0.25 * h) { atomicAdd(&TALLY[${BINS + 1}], 1u); } atomicMax(&TALLY[${BINS + 2}], bitcast<u32>(max(v, 0.0)));
  let e = p - U.camP.xyz; let z = dot(e, U.camZ.xyz); if (z <= 1e-3) { return; }
  let c = (vec2f(dot(e, U.camX.xyz), -dot(e, U.camY.xyz) * U.res.x / U.res.y) / (z * U.camX.w) * 0.5 + 0.5) * U.res; let r = clamp(0.22 * h / (z * 2.0 * U.camX.w / U.res.x), 0.8, 9.0);
  let far = u32(clamp((length(e) - I.tn) / (I.tf - I.tn), 0.0, 1.0) * 65534.0) << 16u; let key = far | (u32(u * 32767.0) << 1u) | select(0u, 1u, near0 < -0.25 * h);
  for (var y = i32(floor(c.y - r)); y <= i32(ceil(c.y + r)); y++) { for (var x = i32(floor(c.x - r)); x <= i32(ceil(c.x + r)); x++) {
    if (x < 0 || y < 0 || x >= i32(U.res.x) || y >= i32(U.res.y)) { continue; } let g = vec2f(f32(x), f32(y)) + 0.5 - c; if (dot(g, g) > r * r + 0.3) { continue; } atomicMin(&DOT[y * i32(U.res.x) + x], key);
  } }
}
fn viridis(t: f32) -> vec3f { return clamp(${V.map(v => `vec3f(${v.map(x => x.toFixed(6)).join(', ')})`).reduceRight((s, v) => (s ? `(${v} + t * ${s})` : v), '')}, vec3f(0.0), vec3f(1.0)); }
@compute @workgroup_size(8, 8) fn inspectShow(@builtin(global_invocation_id) id: vec3u) {
  if (f32(id.x) >= U.res.x || f32(id.y) >= U.res.y) { return; } let i = id.y * u32(U.res.x) + id.x; let s = CLAY[i]; var c = s.rgb; let d = atomicLoad(&DOT[i]);
  if (d != 0xffffffffu) {
    let t = I.tn + f32(d >> 16u) / 65534.0 * (I.tf - I.tn); let v = f32((d >> 1u) & 0x7fffu) / 32767.0; let hidden = t > s.w + 0.6 * I.lo.w;
    // inside a solid is where none should be: those shine through in magenta
    if ((d & 1u) != 0u) { c = mix(c, vec3f(1.0, 0.1, 0.75), select(0.95, 0.6, hidden)); } else if (!hidden) { c = viridis(v); }
  }
  textureStore(SCREEN, id.xy, vec4f(c, 1.0));
}
`;
