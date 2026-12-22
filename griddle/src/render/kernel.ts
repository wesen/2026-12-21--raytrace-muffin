// kernel.ts — the path tracer, in WGSL. Generated code (one function per distinct shape and matter) goes in front of it.
//
// Three ideas carry most of the weight:
//   1. A surface is found by a change of sign of the distance, not by "close enough". Rays that start on a surface, inside
//      glass, or in the sliver between syrup and pancake need no special cases.
//   2. Media are stateless. mediumAt(p) asks the distance functions which clear thing p is inside. Where two overlap, the
//      one with the higher rank wins, so liquids may overlap their glass and no path has to remember what it entered.
//   3. Scattering solids are walked with the distance function: if the next free flight is shorter than the distance to
//      the surface, it cannot leave, and one evaluation settles it.

import { LOSS } from './loss.ts';

export const STRUCTS = /* wgsl */ `
struct Obj { r0: vec4f, r1: vec4f, r2: vec4f, lo: vec4f, hi: vec4f, med: vec4f, ix: vec4u, fl: vec4u, bk: vec4f, }
struct Light { a: vec4f, b: vec4f, c: vec4f, n: vec4f, L: vec4f, }
struct Mat { color: vec3f, rough: f32, metal: f32, ior: f32, coat: f32, coatRough: f32, sheen: vec3f, film: f32, glow: vec3f, depth: f32, inside: vec3f, clear: f32, sigma: vec3f, bumpg: vec3f, }
struct Uni {
  res: vec2f, frame: f32, seed: f32,
  camP: vec4f, camX: vec4f, camY: vec4f, camZ: vec4f,     // w: aperture radius, tan(half width), focus distance, blades
  skyT: vec4f, skyH: vec4f, skyG: vec4f,                   // w: bounces, straight shadows, clamp
  liqLo: vec4f, liqHi: vec4f,                              // w: liquid present, cell size
  liqMed: vec4f, liqIx: vec4u,                             // sigma + ior, material id and slots
  count: vec4u,                                            // objects, lights
}
`;
const PI = 'const PI: f32 = 3.14159265; const EPS: f32 = 3e-5; const FAR: f32 = 1e6; const HAIR: f32 = 1.5e-4; const LIQ: i32 = 1000;\n';

/** distances, shared by the tracer and by the solver's obstacle pass */
export const FIELD = /* wgsl */ `
fn toLocal(ob: Obj, p: vec3f) -> vec3f { let q = p - vec3f(ob.r0.w, ob.r1.w, ob.r2.w); return vec3f(dot(ob.r0.xyz, q), dot(ob.r1.xyz, q), dot(ob.r2.xyz, q)); }
fn dirLocal(ob: Obj, d: vec3f) -> vec3f { return vec3f(dot(ob.r0.xyz, d), dot(ob.r1.xyz, d), dot(ob.r2.xyz, d)); }
fn dirWorld(ob: Obj, d: vec3f) -> vec3f { return ob.r0.xyz * d.x + ob.r1.xyz * d.y + ob.r2.xyz * d.z; }
fn slab(ro: vec3f, inv: vec3f, lo: vec3f, hi: vec3f) -> vec2f {
  let a = (lo - ro) * inv; let b = (hi - ro) * inv; let mn = min(a, b); let mx = max(a, b);
  return vec2f(max(max(mn.x, mn.y), mn.z), min(min(mx.x, mx.y), mx.z));
}
`;

/** the mean of the clipped spectrum over 400 to 700 nm: dividing by it makes all wavelengths together white */
const WHITE = (() => {
  const g = (w: number, m: number, a: number, b: number) => Math.exp(-0.5 * ((w - m) / (w < m ? a : b)) ** 2), s = [0, 0, 0], N = 3000;
  for (let i = 0; i < N; i++) {
    const w = 400 + (300 * (i + 0.5)) / N, x = 1.056 * g(w, 599.8, 37.9, 31) + 0.362 * g(w, 442, 16, 26.7) - 0.065 * g(w, 501.1, 20.4, 26.2), y = 0.821 * g(w, 568.8, 46.9, 40.5) + 0.286 * g(w, 530.9, 16.3, 31.1), z = 1.217 * g(w, 437, 11.8, 36) + 0.681 * g(w, 459, 26, 13.8);
    [3.2406 * x - 1.5372 * y - 0.4986 * z, -0.9689 * x + 1.8758 * y + 0.0415 * z, 0.0557 * x - 0.204 * y + 1.057 * z].forEach((q, k) => { s[k] += Math.max(0, q) / N; });
  }
  return `const WHITE = vec3f(${s.map(q => q.toFixed(6)).join(', ')});\n`;
})();
export const TRACER = PI + WHITE + LOSS + /* wgsl */ `
// ---------------------------------------------------------------- baked shapes
// A shape that costs a lot is sampled into blocks along its surface when the scene loads (see bake.ts). ob.bk: the corner of its box in
// its own space, and where its part of the index begins, plus one; 0 if it is not sampled.
fn sampled(ob: Obj) -> bool { return bitcast<u32>(ob.bk.w) != 0u; }
fn entry(i: u32) -> vec2u { return textureLoad(index, vec2u(i % 2048u, i / 2048u), 0).xy; }
/** how far one can go from q, in the shape's own space, and not meet its surface; negative inside. A costly shape is asked by
 *  its blocks alone (bake.ts): along the surface by the samples and how steep they are, elsewhere by how far the next block is.
 *  Others are asked by their formula, which only knows how steep they could be at worst */
fn near(ob: Obj, q: vec3f) -> f32 {
  if (!sampled(ob)) { return sdfR(ob.ix.x, q, ob.ix.y) * ob.lo.w; }
  let at = bitcast<u32>(ob.bk.w) - 1u; let H = entry(at); let size = 8.0 * bitcast<f32>(H.y); let dim = vec3u(H.x & 1023u, (H.x >> 10u) & 1023u, H.x >> 20u);
  let c = clamp((q - ob.bk.xyz) / size, vec3f(0.0), vec3f(dim) - 1e-3); let i = vec3u(c); let e = entry(at + 1u + i.x + dim.x * (i.y + dim.y * i.z));
  if (e.x == 0u) { return size * max(f32(e.y >> 2u) / 64.0, 0.25) * select(1.0, -1.0, (e.y & 3u) == 2u); }
  let n = textureDimensions(pool); let w = n / 9u; let k = e.x - 1u; let b = k >> 2u; let o = 9u * vec3u(b % w.x, (b / w.x) % w.y, b / (w.x * w.y));
  let v = textureSampleLevel(pool, liqSmp, (vec3f(o) + (c - vec3f(i)) * 8.0 + 0.5) / vec3f(n), 0.0)[k & 3u];
  return clamp(v * 1000.0 / f32(e.y), -size, size);
}
var<private> rs: u32;
fn rnd() -> f32 { rs = rs * 747796405u + 2891336453u; let w = ((rs >> ((rs >> 28u) + 4u)) ^ rs) * 277803737u; return f32(((w >> 22u) ^ w) >> 8u) / 16777216.0; }
fn rnd2() -> vec2f { let a = rnd(); return vec2f(a, rnd()); }
// Numbers that cover the square evenly, whatever the count so far: a Sobol sequence, scrambled anew for every pixel and every
// use (Burley 2020, after Owen and Laine-Karras). Half-shadows, blur and edges then settle many times faster than with dice.
// Each use shuffles the order of the samples too, so no two uses move in step
var<private> pix: vec2u;
fn scrambled(x0: u32, seed: u32) -> u32 { var x = reverseBits(x0); x ^= x * 0x3d20adeau; x += seed; x *= (seed >> 16u) | 1u; x ^= x * 0x05526c56u; x ^= x * 0x53a22864u; return reverseBits(x); }
fn even2(turn: u32) -> vec2f {
  let h = pcg3(vec3u(pix, turn + 977u * u32(U.seed))); var i = scrambled(u32(U.frame), h.x); let a = reverseBits(i);
  var b = 0u; for (var v = 0x80000000u; i != 0u; i >>= 1u) { if ((i & 1u) != 0u) { b ^= v; } v ^= v >> 1u; }
  return vec2f(vec2u(scrambled(a, h.y), scrambled(b, h.z)) >> vec2u(8u)) / 16777216.0;
}
/** even numbers where they matter, at the first two surfaces, and dice after that */
fn pick2(b: i32, turn: u32) -> vec2f { if (b < 2) { return even2(2u + u32(b) * 5u + turn); } return rnd2(); }
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn basis(n: vec3f) -> mat3x3f { let s = select(-1.0, 1.0, n.z >= 0.0); let a = -1.0 / (s + n.z); let b = n.x * n.y * a; return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n); }
fn cosine(n: vec3f, u: vec2f) -> vec3f { let r = sqrt(u.x); let a = 2.0 * PI * u.y; return basis(n) * vec3f(r * cos(a), r * sin(a), sqrt(max(0.0, 1.0 - u.x))); }

// ---------------------------------------------------------------- the liquid's grid
fn liqAt(p: vec3f) -> vec4f { return textureSampleLevel(liqTex, liqSmp, (p - U.liqLo.xyz) / (U.liqHi.xyz - U.liqLo.xyz), 0.0); }
// quadratic B-spline over 27 cells: a gradient that is continuous across cells, which trilinear filtering is not
fn liqGrad(p: vec3f) -> vec3f {
  let dim = vec3i(textureDimensions(liqTex)); let h = U.liqHi.w;
  let x = (p - U.liqLo.xyz) / h - 0.5; let i = round(x); let f = x - i;
  var w: array<vec3f, 3>; var d: array<vec3f, 3>;
  w[0] = 0.5 * (0.5 - f) * (0.5 - f); w[1] = 0.75 - f * f; w[2] = 0.5 * (0.5 + f) * (0.5 + f);
  d[0] = f - 0.5; d[1] = -2.0 * f; d[2] = f + 0.5;
  var g = vec3f(0.0);
  for (var a = 0; a < 3; a++) { for (var b = 0; b < 3; b++) { for (var c = 0; c < 3; c++) {
    let v = textureLoad(liqTex, clamp(vec3i(i) + vec3i(a, b, c) - 1, vec3i(0), dim - 1), 0).x;
    g += v * vec3f(d[a].x * w[b].y * w[c].z, w[a].x * d[b].y * w[c].z, w[a].x * w[b].y * d[c].z);
  } } }
  return g / max(length(g), 1e-9);
}
fn marchLiquid(ro: vec3f, rd: vec3f, inv: vec3f, tmin: f32, tmax: f32) -> f32 {
  let s = slab(ro, inv, U.liqLo.xyz + U.liqHi.w, U.liqHi.xyz - U.liqHi.w);
  var t = max(s.x, tmin); let t1 = min(s.y, tmax);
  if (t >= t1) { return FAR; }
  var d = liqAt(ro + rd * t).x; let side = select(-1.0, 1.0, d >= 0.0);
  for (var i = 0; i < 160; i++) {
    let dt = max(abs(d) * 0.85, U.liqHi.w * 0.06); let n = t + dt;
    if (n > t1) { return FAR; }
    let e = liqAt(ro + rd * n).x;
    if (e * side < 0.0) { return t + dt * abs(d) / max(abs(d) + abs(e), 1e-12); }
    t = n; d = e;
  }
  return FAR;
}

// ---------------------------------------------------------------- solids
struct Hit { t: f32, obj: i32, }
/** The nearest solid along a ray; with "any", the first one found that lets no light through.
 *  One loop for all of it: every turn asks one distance, for whichever object this ray has come to. Were it a loop over objects
 *  with a loop of steps inside, all rays of a group would wait at every object for the slowest of them, and a stack of pancakes
 *  has forty objects. The nearest box comes first, so that most of those behind a hit are never asked */
fn solids(ro: vec3f, rd: vec3f, tmax: f32, any: bool) -> Hit {
  let inv = 1.0 / select(rd, vec3f(1e-9), abs(rd) < vec3f(1e-9)); var h = Hit(tmax, -1);
  for (var base = 0u; base < U.count.x; base += 32u) {
    var open = 0u; for (var k = 0u; k < min(32u, U.count.x - base); k++) { let s = slab(ro, inv, OBJ[base + k].lo.xyz, OBJ[base + k].hi.xyz); if (max(s.x, 0.0) < min(s.y, h.t)) { open |= 1u << k; } }
    var i = -1; var o = vec3f(0.0); var v = vec3f(0.0); var t = 0.0; var t1 = 0.0; var last = 0.0; var d = 0.0; var side = 0.0; var steps = 0;
    var phase = 0;        // 0: first look, 1: stepping, 2 and 3: closing in on a crossing (regula falsi)
    var a = 0.0; var b = 0.0; var fa = 0.0; var fb = 0.0;
    loop {
      if (i < 0) {
        var best = h.t; var rest = open;
        while (rest != 0u) { let k = firstTrailingBit(rest); rest &= rest - 1u; let s = slab(ro, inv, OBJ[base + k].lo.xyz, OBJ[base + k].hi.xyz); let e = max(s.x, 0.0); if (e < best) { best = e; i = i32(base + k); t1 = s.y; } }
        if (i < 0) { break; }
        open &= ~(1u << (u32(i) - base)); o = toLocal(OBJ[i], ro); v = dirLocal(OBJ[i], rd); t = best; t1 = min(t1, h.t); phase = 0; steps = 0;
      }
      // the only call to the shapes in here: a GPU compiler copies all of them into each place that asks for a distance
      let e = near(OBJ[i], o + v * t); var end = -1.0; steps++;
      if (phase >= 2) {
        if (e * side < 0.0) { b = t; fb = e; } else { a = t; fa = e; }
        if (phase == 3) { end = a; } phase = 3; t = a + (b - a) * abs(fa) / max(abs(fa) + abs(fb), 1e-12);
      } else if (phase == 1 && e * side < 0.0) { a = last; b = t; fa = d; fb = e; phase = 2; t = a + (b - a) * abs(fa) / max(abs(fa) + abs(fb), 1e-12); }
      else {
        if (phase == 0) {
          side = select(-1.0, 1.0, e >= -2.0 * EPS); phase = 1;
          // starting inside something solid: a contact point. It is dark there. But a ray that sets out from a sampled surface was
          // pushed off along the exact normal, and may still be a hair inside: it gets a few steps to come out
          if (side < 0.0 && (OBJ[i].fl.x & 1u) == 0u) { if (sampled(OBJ[i]) && e > -HAIR && steps < 10) { phase = 0; } else { end = 0.0; } }
        }
        last = t; d = e; t += max(abs(d), 0.4 * EPS + t * 1e-5);
        if (end < 0.0 && (t > t1 || steps > 224)) { i = -1; }
      }
      if (end >= 0.0) { if (end < h.t) { h = Hit(end, i); if (any && (OBJ[i].fl.x & 1u) == 0u) { return h; } } i = -1; }
    }
  }
  return h;
}
fn trace(ro: vec3f, rd: vec3f, tmax: f32, any: bool) -> Hit {
  var h = solids(ro, rd, tmax, any);
  if (U.liqLo.w > 0.5) { let t = marchLiquid(ro, rd, 1.0 / select(rd, vec3f(1e-9), abs(rd) < vec3f(1e-9)), 0.0, h.t); if (t < h.t) { h = Hit(t, LIQ); } }
  return h;
}
/** the way out, from four distances. One place asks for them, or the shapes would be copied in four times */
fn around(ob: Obj, q: vec3f) -> vec3f { var g = vec3f(0.0); for (var k = 0; k < 4; k++) { let c = vec3f(select(-1.0, 1.0, k == 0 || k == 3), select(-1.0, 1.0, k == 2 || k == 3), select(-1.0, 1.0, k == 1 || k == 3)); g += c * near(ob, q + c * 1e-4); } return g; }
/** the outward normal of what was hit */
fn normalAt(obj: i32, p: vec3f) -> vec3f {
  if (obj == LIQ) { return liqGrad(p); }
  let ob = OBJ[obj]; let q = toLocal(ob, p);
  var g: vec3f;
  if ((ob.fl.x & 2u) != 0u) { g = sdfG(ob.ix.x, q, ob.ix.y); }
  // on a flat face the distance can be exactly 0, and max(q, 0) and min(q, 0) both have slope 0 there: ask the neighbourhood.
  // A made-up normal is worse than a coarse one: light in glass is moved along it, and got stuck in the wall for good
  if (!(dot(g, g) > 1e-12)) { g = around(ob, q); }
  let l = length(g); return select(vec3f(0.0, 1.0, 0.0), dirWorld(ob, g / max(l, 1e-12)), l > 1e-12);
}
/** which clear thing contains p: solids before liquids, earlier before later */
fn mediumAt(p: vec3f) -> i32 {
  for (var i = 0u; i < U.count.x; i++) {
    let ob = OBJ[i]; if ((ob.fl.x & 1u) == 0u || any(p < ob.lo.xyz) || any(p > ob.hi.xyz)) { continue; }
    if (near(ob, toLocal(ob, p)) < 0.0) { return i32(i); }
  }
  if (U.liqLo.w > 0.5 && all(p > U.liqLo.xyz + U.liqHi.w) && all(p < U.liqHi.xyz - U.liqHi.w)) { if (liqAt(p).x < 0.0) { return LIQ; } }
  return -1;
}
fn med(i: i32) -> vec4f { if (i < 0) { return vec4f(0.0, 0.0, 0.0, 1.0); } if (i == LIQ) { return U.liqMed; } return OBJ[i].med; }
// colours part only once a path meets something that spreads them; from then on it carries a single wavelength
var<private> shift: f32; var<private> parted: bool; var<private> hue: f32; // hue steps by the golden ratio from sample to sample: an even spread
fn spreadOf(i: i32) -> f32 { if (i < 0) { return 0.0; } if (i == LIQ) { return bitcast<f32>(U.liqIx.z); } return OBJ[i].hi.w; }
fn iorOf(i: i32) -> f32 { return med(i).w + spreadOf(i) * shift; }
fn lobe(w: f32, m: f32, a: f32, b: f32) -> f32 { let t = (w - m) / select(b, a, w < m); return exp(-0.5 * t * t); }
fn spectrum(w: f32) -> vec3f { // Wyman, Sloan and Shirley 2013, to linear sRGB, scaled so that all wavelengths together are white
  let x = 1.056 * lobe(w, 599.8, 37.9, 31.0) + 0.362 * lobe(w, 442.0, 16.0, 26.7) - 0.065 * lobe(w, 501.1, 20.4, 26.2);
  let y = 0.821 * lobe(w, 568.8, 46.9, 40.5) + 0.286 * lobe(w, 530.9, 16.3, 31.1); let z = 1.217 * lobe(w, 437.0, 11.8, 36.0) + 0.681 * lobe(w, 459.0, 26.0, 13.8);
  return max(vec3f(3.2406 * x - 1.5372 * y - 0.4986 * z, -0.9689 * x + 1.8758 * y + 0.0415 * z, 0.0557 * x - 0.204 * y + 1.057 * z), vec3f(0.0)) / WHITE;
}
/** at an interface that spreads colours: pick a wavelength, return what it carries */
fn part(a: i32, b: i32) -> vec3f { if (parted || spreadOf(a) + spreadOf(b) <= 0.0) { return vec3f(1.0); } parted = true; let w = 400.0 + 300.0 * hue; shift = 1e6 / (w * w) - 2.8796; return spectrum(w); }
fn isClear(i: i32) -> bool { if (i == LIQ) { return U.liqMed.w > 0.0; } return (OBJ[i].fl.x & 1u) != 0u; }
fn matter(i: i32, p: vec3f, n: vec3f) -> Mat {
  if (i == LIQ) { return matAt(U.liqIx.x, p, n, liqAt(p).y, U.liqIx.y); }
  let ob = OBJ[i]; return matAt(ob.ix.z, toLocal(ob, p), dirLocal(ob, n), 0.0, ob.ix.w);
}

// ---------------------------------------------------------------- light
fn sky(d: vec3f) -> vec3f { let y = d.y; if (y < 0.0) { return mix(U.skyH.xyz, U.skyG.xyz, smoothstep(0.0, 0.25, -y)); } return mix(U.skyH.xyz, U.skyT.xyz, pow(y, 0.55)); }
/** A small lamp far out of focus: few rays through the lens would find it, so its disc would be grainy. For these the lamp is
 *  sampled instead and joined to the pixel through the lens. The value is what such a sample weighs; 0: leave it to chance */
fn irisArea() -> f32 { let b = U.camZ.w; return U.camP.w * U.camP.w * select(0.5 * b * sin(2.0 * PI / max(b, 1.0)), PI, b < 3.0); }
fn throughLens(i: i32) -> f32 {
  let l = LIT[i]; if (l.a.w > 0.5 || U.camP.w <= 0.0) { return 0.0; }
  let z = dot(l.a.xyz - U.camP.xyz, U.camZ.xyz); if (z < 0.1) { return 0.0; }
  let k = U.camY.w / max(abs(z - U.camY.w), 1e-6); let w = k * k * PI * l.b.w * l.b.w / irisArea(); return select(0.0, w, w < 0.5);
}
struct LHit { t: f32, i: i32, }
fn hitLight(ro: vec3f, rd: vec3f, tmax: f32, camera: bool) -> LHit {
  var h = LHit(tmax, -1);
  for (var i = 0u; i < U.count.y; i++) {
    let l = LIT[i]; if (camera && (l.L.w < 0.5 || throughLens(i32(i)) > 0.0)) { continue; }
    if (l.a.w < 0.5) {
      let q = ro - l.a.xyz; let b = dot(q, rd); let c = dot(q, q) - l.b.w * l.b.w; let k = b * b - c;
      if (k > 0.0) { let t = -b - sqrt(k); if (t > 0.0 && t < h.t) { h = LHit(t, i32(i)); } }
    } else {
      let dn = dot(rd, l.n.xyz); if (dn >= 0.0) { continue; }
      let t = dot(l.a.xyz - ro, l.n.xyz) / dn; if (t <= 0.0 || t >= h.t) { continue; }
      let q = ro + rd * t - l.a.xyz; if (abs(dot(q, l.b.xyz)) < l.b.w && abs(dot(q, l.c.xyz)) < l.c.w) { h = LHit(t, i32(i)); }
    }
  }
  return h;
}
/** a direction towards light i, with its density per solid angle in w */
fn aimAt(i: i32, p: vec3f, u: vec2f) -> vec4f {
  let l = LIT[i];
  if (l.a.w < 0.5) {
    let q = l.a.xyz - p; let d2 = dot(q, q); let s2 = min(l.b.w * l.b.w / d2, 0.9999);
    let om = s2 / (1.0 + sqrt(1.0 - s2)); // 1 - cos, without losing it when the lamp is small
    let z = 1.0 - u.x * om; let r = sqrt(max(0.0, 1.0 - z * z)); let a = 2.0 * PI * u.y;
    return vec4f(basis(q / sqrt(d2)) * vec3f(r * cos(a), r * sin(a), z), 1.0 / (2.0 * PI * om));
  }
  let q = l.a.xyz + l.b.xyz * l.b.w * (2.0 * u.x - 1.0) + l.c.xyz * l.c.w * (2.0 * u.y - 1.0) - p;
  let d2 = dot(q, q); let w = q / sqrt(d2); let c = -dot(w, l.n.xyz);
  return vec4f(w, select(0.0, d2 / max(c * 4.0 * l.b.w * l.c.w, 1e-9), c > 1e-4));
}
/** roughly how much light i can bring to p: lamps are asked in this proportion, so nine faint ones do not drown the window */
fn reach(i: i32, p: vec3f) -> f32 {
  let l = LIT[i]; let q = l.a.xyz - p; let d2 = max(dot(q, q), 1e-8); let e = lum(l.L.xyz);
  if (l.a.w < 0.5) { return e * min(l.b.w * l.b.w / d2, 1.0) * PI; }
  if (dot(q, l.n.xyz) >= 0.0) { return 0.0; } // behind a panel there is nothing
  let area = 4.0 * l.b.w * l.c.w; return e * min(area * max(-dot(q, l.n.xyz) / sqrt(d2), 0.05) / d2, 2.0 * PI);
}
fn reachAll(p: vec3f) -> f32 { var s = 0.0; for (var i = 0; i < i32(U.count.y); i++) { s += reach(i, p); } return s; }
fn pdfLight(i: i32, p: vec3f, w: vec3f, t: f32) -> f32 {
  let l = LIT[i];
  if (l.a.w < 0.5) { let q = l.a.xyz - p; let s2 = min(l.b.w * l.b.w / dot(q, q), 0.9999); return 1.0 / (2.0 * PI * s2 / (1.0 + sqrt(1.0 - s2))); }
  return t * t / max(-dot(w, l.n.xyz) * 4.0 * l.b.w * l.c.w, 1e-9);
}

// ---------------------------------------------------------------- surfaces
fn fresnel(c0: f32, eta: f32) -> f32 { // eta: the far side's index over the near side's
  let c = abs(c0); let g2 = eta * eta - 1.0 + c * c; if (g2 <= 0.0) { return 1.0; }
  let g = sqrt(g2); let a = (g - c) / (g + c); let b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0); return 0.5 * a * a * (1.0 + b * b);
}
fn schlick(f0: vec3f, c: f32) -> vec3f { let m = clamp(1.0 - c, 0.0, 1.0); let m2 = m * m; return f0 + (1.0 - f0) * m2 * m2 * m; }
/** light reflected by a film nm thick, by summing every pass between its two faces (Airy), at three wavelengths */
fn film(c: f32, nm: f32, f0: vec3f) -> vec3f {
  let n = 1.4; let ct = sqrt(1.0 - (1.0 - c * c) / (n * n)); let r1 = fresnel(c, n); let r2 = schlick(f0, ct);
  let ph = 4.0 * PI * n * nm * ct / vec3f(630.0, 532.0, 465.0); let a = sqrt(r1 * r2);
  return clamp((r1 + r2 + 2.0 * a * cos(ph + PI)) / (1.0 + r1 * r2 + 2.0 * a * cos(ph + PI)), vec3f(0.0), vec3f(1.0));
}
fn ggxD(h: f32, a: f32) -> f32 { let k = h * h * (a * a - 1.0) + 1.0; return a * a / (PI * k * k); }
fn smithL(c: f32, a: f32) -> f32 { return 0.5 * (sqrt(1.0 + a * a * (1.0 - c * c) / max(c * c, 1e-9)) - 1.0); }
/** a visible facet's normal (Dupuy and Benyoub 2023: a spherical cap, no change of basis) */
fn facet(v: vec3f, a: f32, u: vec2f) -> vec3f { let w = normalize(vec3f(v.xy * a, v.z)); let ph = 2.0 * PI * u.x; let z = (1.0 - u.y) * (1.0 + w.z) - w.z; let s = sqrt(clamp(1.0 - z * z, 0.0, 1.0)); let h = vec3f(s * cos(ph), s * sin(ph), z) + w; return normalize(vec3f(h.xy * a, max(h.z, 1e-6))); }
/** how much of the light one bounce off rough facets returns, from a table; the rest is given back as further bounces */
fn oneBounce(c: f32, r: f32) -> f32 {
  let q = clamp(vec2f(sqrt(clamp(c, 0.0, 1.0)), r), vec2f(0.0), vec2f(1.0)) * 15.0; let i = min(vec2u(q), vec2u(14u)); let f = q - vec2f(i);
  return 1.0 - mix(mix(lossAt(i.x, i.y), lossAt(i.x + 1u, i.y), f.x), mix(lossAt(i.x, i.y + 1u), lossAt(i.x + 1u, i.y + 1u), f.x), f.y);
}

struct Lobes { f0: vec3f, a: f32, ca: f32, pc: f32, ps: f32, F: vec3f, Fc: f32, ms: vec3f, }
fn lobes(m: Mat, c: f32) -> Lobes {
  var l: Lobes; let r0 = (m.ior - 1.0) / (m.ior + 1.0);
  l.f0 = mix(vec3f(r0 * r0), m.color, m.metal); l.a = max(m.rough * m.rough, 0.0015); l.ca = max(m.coatRough * m.coatRough, 0.0015);
  l.F = schlick(l.f0, c); if (m.film > 0.0) { l.F = film(c, m.film, l.f0); l.f0 = l.F; }
  l.Fc = m.coat * schlick(vec3f(0.04), c).x;
  l.ms = 1.0 + l.f0 * (1.0 / oneBounce(c, m.rough) - 1.0);
  let d = (1.0 - m.metal) * (lum(m.color) + lum(m.sheen)) * (1.0 - lum(l.F)); let s = lum(l.F); let k = max(d + s, 1e-6);
  l.pc = clamp(l.Fc * 1.5, 0.0, 0.9); l.ps = (1.0 - l.pc) * clamp(s / k, 0.08, 0.98);
  return l;
}
/** what the surface sends from wi to wo, times the cosine (rgb), and the density of choosing wi (w); local frame */
fn evalSurface(m: Mat, l: Lobes, wo: vec3f, wi: vec3f, body: bool) -> vec4f {
  if (wi.z <= 0.0 || wo.z <= 0.0) { return vec4f(0.0); }
  let h = normalize(wo + wi); let ch = clamp(dot(wo, h), 0.0, 1.0);
  var F = schlick(l.f0, ch); if (m.film > 0.0) { F = l.F; }
  let D = ggxD(h.z, l.a); let lo = smithL(wo.z, l.a); let li = smithL(wi.z, l.a);
  let keep = 1.0 - m.coat * schlick(vec3f(0.04), wi.z).x;
  var f = F * l.ms * (D / (4.0 * wo.z * (1.0 + lo + li)));
  var pdf = l.ps * D / (4.0 * wo.z * (1.0 + lo));
  if (body) {
    f += m.color * (1.0 - m.metal) * (1.0 - F) * wi.z / PI;
    let sh = 1.0 - h.z * h.z; f += m.sheen * pow(sh, 2.0) * wi.z * 0.5; // a rim that grows as facets turn sideways
  }
  pdf += (1.0 - l.pc - l.ps) * wi.z / PI;
  f *= keep * (1.0 - l.Fc);
  if (m.coat > 0.0) { let Dc = ggxD(h.z, l.ca); let co = smithL(wo.z, l.ca); f += m.coat * schlick(vec3f(0.04), ch).x * Dc / (4.0 * wo.z * (1.0 + co + smithL(wi.z, l.ca))); pdf += l.pc * Dc / (4.0 * wo.z * (1.0 + co)); }
  return vec4f(f, pdf);
}
fn sampleSurface(l: Lobes, wo: vec3f, u: f32, v: vec2f) -> vec3f {
  if (u < l.pc) { return reflect(-wo, facet(wo, l.ca, v)); }
  if (u < l.pc + l.ps) { return reflect(-wo, facet(wo, l.a, v)); }
  let r = sqrt(v.x); let a = 2.0 * PI * v.y; return vec3f(r * cos(a), r * sin(a), sqrt(max(0.0, 1.0 - v.x)));
}

// ---------------------------------------------------------------- shadows
/** how much light arrives along a segment. Solids stop it. Clear things either stop it too (their light then has to be
 *  found by the path itself: slow, right), or let it through in a straight line, coloured by what it crossed */
fn arrives(p: vec3f, w: vec3f, dist: f32, start: i32) -> vec3f {
  var ro = p; var left = dist; var T = vec3f(1.0); var m = start;
  for (var k = 0; k < 10; k++) {
    let h = trace(ro, w, left, true);
    if (m >= 0) { T *= exp(-med(m).xyz * min(h.t, left)); }
    if (h.obj < 0) { return T; }
    if (!isClear(h.obj) || U.skyH.w < 0.5 || U.skyH.w > 1.5) { return vec3f(0.0); }
    let q = ro + w * h.t; var n = liqGrad(q); if (h.obj != LIQ) { n = normalize(dirWorld(OBJ[h.obj], around(OBJ[h.obj], toLocal(OBJ[h.obj], q))) + vec3f(1e-12)); } let into = dot(w, n) < 0.0;
    let nq = q - n * select(-1.0, 1.0, into) * 2.0 * EPS; let nm = mediumAt(nq);
    if (nm != m) { T *= 1.0 - fresnel(dot(w, n), max(med(nm).w / med(m).w, med(m).w / med(nm).w)); }
    m = nm; left -= h.t; ro = nq;
    if (left <= 0.0 || lum(T) < 1e-3) { return T; }
  }
  return vec3f(0.0);
}
struct Walk { p: vec3f, n: vec3f, beta: vec3f, ok: bool, }
/** wander inside a scattering solid until it lets go */
fn walk(i: i32, p0: vec3f, n0: vec3f, mfp: f32, tint: vec3f) -> Walk {
  let ob = OBJ[i];
  // the colour you see after many bounces → the chance of surviving one (Chiang, Kutz and Burley 2016)
  let A = clamp(tint, vec3f(0.0), vec3f(0.98)); let q = 4.09712 + 4.20863 * A - sqrt(9.59217 + 41.6808 * A + 17.7126 * A * A); let alb = 1.0 - q * q;
  var p = toLocal(ob, p0 - n0 * 2.0 * EPS); var d = dirLocal(ob, cosine(-n0, rnd2())); var beta = vec3f(1.0); var left = -log(1.0 - rnd()) * mfp; var hits = 0;
  // One question a step: is the next place still inside? Safe steps, as rays take them, are cut short by how steep the shape
  // might be anywhere, and under a film of syrup most walks then ran out of steps and came back black. A step is never longer
  // than the mean path, so a gap that is missed is one that light would cross anyway. The distance is asked for in one place
  // only, whatever the walk is doing: Metal copies the whole scene into every place that asks
  var ask = p; var doing = 0; var a = p; var b = p; var halved = 0; var go = 0.0; // doing: 0 getting in, 1 wandering, 2 finding the way out
  // The last answer also says how far away the surface is at least: inside that ball nothing needs to be asked. And a graphics
  // card waits for the slowest of its pixels, so the longest walks, one in twelve, end early (see the last line)
  var home = p; var free = -1.0;
  for (var k = 0; k < 90 && hits < 160; k++) {
    if (doing == 1) { for (var j = 0; j < 40; j++) {
      if (length(ask - home) >= free) { break; }
      p = ask; left -= go;
      if (left <= 0.0) { left = -log(1.0 - rnd()) * mfp; beta *= alb; hits++; let z = 1.0 - 2.0 * rnd(); let t = 2.0 * PI * rnd(); let s = sqrt(max(0.0, 1.0 - z * z)); d = vec3f(s * cos(t), s * sin(t), z); }
      go = min(left, mfp); ask = p + d * go;
    } }
    let far = near(ob, ask); let within = far < 0.0;
    if (doing == 2) {
      if (within) { a = ask; } else { b = ask; } halved++;
      if (halved > 8) { let w = dirWorld(ob, b) + vec3f(ob.r0.w, ob.r1.w, ob.r2.w); return Walk(w, normalAt(i, w), beta, true); }
      ask = 0.5 * (a + b); continue;
    }
    if (!within) {
      if (doing == 0) { if (k > 3) { break; } ask -= dirLocal(ob, n0) * EPS * 2.0; continue; }
      a = p; b = ask; doing = 2; ask = 0.5 * (a + b); continue;
    }
    p = ask; left -= go; doing = 1; home = p; free = -far;
    if (left <= 0.0) {
      left = -log(1.0 - rnd()) * mfp; beta *= alb; hits++;
      let z = 1.0 - 2.0 * rnd(); let t = 2.0 * PI * rnd(); let s = sqrt(max(0.0, 1.0 - z * z)); d = vec3f(s * cos(t), s * sin(t), z);
      if (hits > 12) { let m = max(max(beta.x, beta.y), beta.z); if (rnd() > m) { return Walk(p0, n0, vec3f(0.0), false); } beta /= m; }
    }
    go = min(left, mfp); ask = p + d * go;
  }
  return Walk(p0, n0, beta, true); // one that is still lost in there comes out where it went in, so no light goes missing
}

// ---------------------------------------------------------------- the path
// ---------------------------------------------------------------- caustics
// Progressive photon mapping (Hachisuka et al. 2008) over a hashed grid. Every pass sends fresh photons from the lamps to
// whatever bends or mirrors light, keeps those that then land on something matt, and looks them up within a radius that
// shrinks from pass to pass: blur turns into noise, and noise averages out. A bucket keeps a fair sample of 8 photons and
// counts them all, so a bright focus costs no more to look up than a dim one.
const PHOTONS: u32 = 131072u; const BUCKETS: u32 = 262144u; const KEEP: u32 = 8u;
fn bucket(c: vec3i) -> u32 { return (pcg3(vec3u(c)).x % BUCKETS) * (KEEP + 1u); }
fn gathered(p: vec3f, n: vec3f, coat: f32) -> vec3f { // light arriving per area, less what a coat sends back
  let r = bitcast<f32>(U.count.w); if (r <= 0.0 || U.count.z == 0u) { return vec3f(0.0); }
  let b = vec3i(floor(p / (2.0 * r) - 0.5)); var sum = vec3f(0.0);
  for (var k = 0; k < 8; k++) {
    let at = bucket(b + vec3i(k & 1, (k >> 1u) & 1, k >> 2u)); let all = atomicLoad(&GRID[at]); let kept = min(all, KEEP); var here = vec3f(0.0);
    for (var j = 0u; j < kept; j++) {
      let i = atomicLoad(&GRID[at + 1u + j]); let q = PHO[i * 3u]; let d = q.xyz - p; let d2 = dot(d, d); let off = dot(d, n);
      if (d2 < r * r && abs(off) < 0.35 * r && dot(PHO[i * 3u + 2u].xyz, n) > 0.5) { here += PHO[i * 3u + 1u].xyz * (1.0 - d2 / (r * r)) * (1.0 - coat * schlick(vec3f(0.04), PHO[i * 3u + 2u].w).x); }
    }
    if (kept > 0u) { sum += here * f32(all) / f32(kept); }
  }
  return sum * 2.0 / (PI * r * r);
}
fn lampArea(l: Light) -> f32 { return select(4.0 * l.b.w * l.c.w, 4.0 * PI * l.b.w * l.b.w, l.a.w < 0.5); }
@compute @workgroup_size(64)
fn photons(@builtin(global_invocation_id) id: vec3u) {
  let me = id.x; rs = pcg3(vec3u(me, u32(U.frame), 7919u + u32(U.seed))).x; hue = fract(f32(me) * 0.61803399 + U.frame * 0.7548777); let nl = U.count.y; let nt = U.count.z; if (nl == 0u || nt == 0u) { return; }
  var all = 0.0; for (var i = 0u; i < nl; i++) { all += lum(LIT[i].L.xyz) * lampArea(LIT[i]); }
  var u = rnd() * all; var i = 0u; for (; i < nl - 1u; i++) { u -= lum(LIT[i].L.xyz) * lampArea(LIT[i]); if (u < 0.0) { break; } }
  let l = LIT[i]; let area = lampArea(l); let v = rnd2(); var ro: vec3f; var n: vec3f;
  if (l.a.w < 0.5) { let z = 1.0 - 2.0 * v.x; let r = sqrt(max(0.0, 1.0 - z * z)); n = vec3f(r * cos(2.0 * PI * v.y), r * sin(2.0 * PI * v.y), z); ro = l.a.xyz + n * l.b.w; }
  else { n = l.n.xyz; ro = l.a.xyz + l.b.xyz * l.b.w * (2.0 * v.x - 1.0) + l.c.xyz * l.c.w * (2.0 * v.y - 1.0); }
  let t = LIT[nl + min(u32(rnd() * f32(nt)), nt - 1u)].a; let w = rnd2(); let toT = t.xyz - ro; let o0 = opening(toT, t.w);
  let z = 1.0 - w.x * o0; let r = sqrt(max(0.0, 1.0 - z * z)); var rd = basis(normalize(toT)) * vec3f(r * cos(2.0 * PI * w.y), r * sin(2.0 * PI * w.y), z);
  if (dot(rd, n) <= 0.0) { return; }
  var pdf = 0.0; for (var j = 0u; j < nt; j++) { let q = LIT[nl + j].a; let d = q.xyz - ro; let o = opening(d, q.w); if (dot(rd, normalize(d)) >= 1.0 - o) { pdf += 1.0 / (2.0 * PI * o * f32(nt)); } }
  if (pdf <= 0.0) { return; }
  var beta = l.L.xyz * dot(rd, n) * all / (lum(l.L.xyz) * pdf * f32(PHOTONS)); var m = mediumAt(ro); var met = false;
  for (var step = 0; step < 32; step++) {
    let h = trace(ro, rd, FAR, false); if (h.obj < 0) { return; } if (m >= 0) { beta *= exp(-med(m).xyz * min(h.t, 10.0)); }
    let p = ro + rd * h.t; let g = normalAt(h.obj, p); let side = select(-1.0, 1.0, dot(rd, g) < 0.0);
    if (isClear(h.obj)) {
      let far = p - g * side * 2.0 * EPS; let to = mediumAt(far); if (to == m) { ro = far; continue; }
      var f = g * side; let rough = roughOf(h.obj); if (rough > 0.02) { let B = basis(f); f = B * facet(-rd * B, rough * rough, rnd2()); }
      beta *= part(m, to); let eta = iorOf(to) / iorOf(m); met = true;
      if (rnd() < fresnel(dot(rd, f), eta)) { rd = reflect(rd, f); if (dot(rd, g * side) <= 0.0) { return; } ro = p + g * side * 2.0 * EPS; }
      else { rd = normalize(refract(rd, f, 1.0 / eta)); if (dot(rd, g * side) >= 0.0) { return; } ro = far; m = to; }
    } else {
      if (side < 0.0) { return; }
      if (h.obj != LIQ && (OBJ[h.obj].fl.x & 4u) != 0u) {
        let M = matter(h.obj, p, g); let B = basis(g); let wo = -rd * B; let s = lobes(M, max(wo.z, 0.0)); let a = facet(wo, s.a, rnd2()); let wi = reflect(-wo, a); if (wi.z <= 0.0) { return; }
        beta *= schlick(s.f0, dot(wo, a)) * s.ms * (1.0 + smithL(wo.z, s.a)) / (1.0 + smithL(wo.z, s.a) + smithL(wi.z, s.a)); rd = B * wi; ro = p + g * 2.0 * EPS; met = true;
      } else {
        if (!met) { return; } // straight from the lamp: the camera's own paths ask for that light
        PHO[me * 3u] = vec4f(p, 0.0); PHO[me * 3u + 1u] = vec4f(beta, 0.0); PHO[me * 3u + 2u] = vec4f(g, -dot(rd, g));
        let at = bucket(vec3i(floor(p / (2.0 * bitcast<f32>(U.count.w))))); let c = atomicAdd(&GRID[at], 1u);
        if (c < KEEP) { atomicStore(&GRID[at + 1u + c], me); } else { let k = u32(rnd() * f32(c + 1u)); if (k < KEEP) { atomicStore(&GRID[at + 1u + k], me); } }
        return;
      }
    }
    if (step > 6) { let q = clamp(lum(beta) / max(lum(l.L.xyz * all / (lum(l.L.xyz) * pdf * f32(PHOTONS))), 1e-20), 0.1, 1.0); if (rnd() > q) { return; } beta /= q; }
  }
}
/** 1 - cos of the half angle under which a ball is seen; all round when inside it */
fn opening(d: vec3f, r: f32) -> f32 { let s2 = r * r / dot(d, d); if (s2 >= 1.0) { return 2.0; } return max(s2 / (1.0 + sqrt(1.0 - s2)), 1e-7); }
struct Sample { L: vec3f, alb: vec3f, n: vec3f, depth: f32, }
fn radiance(ro0: vec3f, rd0: vec3f) -> Sample {
  var ro = ro0; var rd = rd0; var beta = vec3f(1.0); var out: Sample; out.alb = vec3f(1.0); out.n = -rd0; out.depth = 1e3;
  var m = mediumAt(ro0); var guides = false; var see = vec3f(1.0); var dist = 0.0;
  var pdf = 0.0;       // density of the last scattered direction
  var asked = false; var askP = ro0;  // lamps were already sampled from the last rough point
  var bent = false;    // and the path has been refracted since
  var own = vec3f(0.0); // of the light a bent path finds, the share the photon map does not hold: what a varnish mirrors
  let nl = i32(U.count.y); let mode = U.skyH.w; let straight = mode > 0.5; let photons = mode > 1.5; // photons: bent light from lamps comes from the map
  var landed = false;  // the path has touched something matt, and only mirrors and glass since
  var b = 0;
  for (var step = 0; step < 48; step++) {
    let h = trace(ro, rd, FAR, false); let lh = hitLight(ro, rd, h.t, step == 0);
    let t = min(h.t, lh.t); dist += min(t, 1e3);
    if (m >= 0) { beta *= exp(-med(m).xyz * min(t, 10.0)); if (!guides) { see *= exp(-med(m).xyz * min(t, 10.0)); } }
    if (lh.i >= 0) {
      var w = vec3f(1.0);
      if (asked) { if (!bent) { let q = pdfLight(lh.i, askP, rd, distance(ro + rd * lh.t, askP)) * reach(lh.i, askP) / max(reachAll(askP), 1e-20); w = vec3f(pdf * pdf / (pdf * pdf + q * q)); } else { w = own; } }
      out.L += min(beta * LIT[lh.i].L.xyz * w, vec3f(select(U.skyG.w, 1e6, b == 0)));
      if (!guides) { out.n = -rd; out.depth = dist; }
      break;
    }
    if (h.obj < 0) { out.L += min(beta * sky(rd), vec3f(select(U.skyG.w, 1e6, b == 0))); if (!guides) { out.n = -rd; } break; }
    let p = ro + rd * h.t; var n = normalAt(h.obj, p);

    if (isClear(h.obj)) {
      // an interface, if the media on its two sides differ; an inner wall of the losing one otherwise
      let into = dot(rd, n) < 0.0; let side = select(-1.0, 1.0, into);
      let far = p - n * side * 2.0 * EPS; let to = mediumAt(far);
      if (to == m) { ro = far; continue; }
      var f = n * side; let rough = roughOf(h.obj);
      if (rough > 0.02) { let B = basis(f); f = B * facet(-rd * B, rough * rough, rnd2()); }
      beta *= part(m, to); let eta = iorOf(to) / iorOf(m); let c = -dot(rd, f); let F = fresnel(c, eta);
      if (!guides && (F > 0.5 || step > 6)) { out.alb = see; out.n = n * side; out.depth = dist; guides = true; }
      // 4% of the light is mirrored, but it may be a window's. Asked one time in 25 it is grain, so the first two surfaces the camera
      // sees are asked more often, and what comes back counts for less
      var ask = F; if (b == 0 && step < 2) { ask = max(F, select(0.15, 0.35, step == 0)); }
      var dice = rnd(); if (step < 2) { dice = even2(12u + u32(step)).x; } let mirror = dice < ask; beta *= select((1.0 - F) / max(1.0 - ask, 1e-6), F / ask, mirror);
      if (mirror) { rd = reflect(rd, f); if (dot(rd, n * side) <= 0.0) { break; } ro = p + n * side * 2.0 * EPS; if (photons && landed) { bent = true; } else { asked = false; } }
      else { rd = normalize(refract(rd, f, 1.0 / eta)); if (dot(rd, n * side) >= 0.0) { break; } ro = far; m = to; if (straight && landed) { bent = true; } else { asked = false; } }
      continue;
    }
    if (dot(n, rd) > 0.0) { if (h.t < 1e-6) { break; } n = -n; }
    var M = matter(h.obj, p, n);
    if (any(M.bumpg != vec3f(0.0))) { var g = M.bumpg; if (h.obj != LIQ) { g = dirWorld(OBJ[h.obj], g); } let q = normalize(n - (g - n * dot(g, n))); if (dot(q, rd) < 0.0) { n = q; } }
    // What a glaze mirrors onto something matt is soft by the time it gets there. A lamp in it is found one time in 17 and is very
    // bright: that was all the grain on plate and marble. So from the second bounce on a glaze is rougher, and lamps are found by
    // asking them. Not metal, which throws caustics, and not in plain path tracing, which the tests measure against
    if (landed && straight && M.metal < 0.5) { M.coatRough = max(M.coatRough, 0.45); M.rough = max(M.rough, 0.45); }
    if (!guides) { out.alb = see * max(mix(M.color, vec3f(0.6), 0.0), vec3f(0.02)); out.n = n; out.depth = dist; guides = true; }
    out.L += min(beta * M.glow * 2.0, vec3f(select(U.skyG.w, 1e6, b == 0)));
    if (b >= i32(U.skyT.w)) { break; }

    var B = basis(n); let wo = -rd * B; var l = lobes(M, max(wo.z, 0.0)); if (wo.z <= 0.0) { break; }
    // A smooth coat sends back 4% of the light, but it may be a window's. Asked 6% of the time, it is a sprinkle of white
    // dots; so where the camera looks straight at one, a third of the samples go there
    if (b == 0 && M.coatRough < 0.25 && l.pc > 0.0) { let q = max(l.pc, 0.34 * M.coat); l.ps *= (1.0 - q) / (1.0 - l.pc); l.pc = q; }
    var at = p; // light wanders inside only where the camera can see it do so; later bounces get a matt surface of the same colour
    if (b > 0 && M.depth > 0.0) { M.color *= 0.5 + 0.5 * M.inside; M.depth = 0.0; }
    let through = M.depth > 0.0 && h.obj != LIQ; var tone = vec3f(1.0); var inside = false;
    let sent = clamp(l.Fc + (1.0 - l.Fc) * lum(l.F), 1e-3, 0.5); let bounce = max(sent, select(0.0, 0.34 * M.coat, b == 0 && M.coatRough < 0.25));
    let way = pick2(b, 0u); if (through) { inside = way.x > bounce; if (inside) {
      // what the shine leaves for the body depends on the facets, as for a matt surface: one direction, drawn at random, stands
      // for all. Taking it off for the surface as a whole is far too much where a rough skin is seen from the side, and crumb was dark there
      let v = pick2(b, 4u); let c = sqrt(v.x); let q = vec3f(c * cos(2.0 * PI * v.y), c * sin(2.0 * PI * v.y), sqrt(max(0.0, 1.0 - v.x)));
      var F = schlick(l.f0, clamp(dot(wo, normalize(wo + q)), 0.0, 1.0)); if (M.film > 0.0) { F = l.F; } beta *= (1.0 - l.Fc) * (1.0 - F) / (1.0 - bounce); } else { beta /= bounce; let on = l.pc + l.ps; l.pc /= on; l.ps /= on; } }
    if (inside) {
      // into the body: come out somewhere else as soft light, tinted by the skin on the way in and on the way out
      let w = walk(h.obj, p, n, M.depth, M.inside); if (!w.ok) { break; }
      let E = matter(h.obj, w.p, w.n); tone = w.beta * sqrt(max(M.color * E.color, vec3f(0.0))); at = w.p; n = w.n; B = basis(n); m = mediumAt(at + n * 2.0 * EPS);
    }
    let fromA = at + n * 2.0 * EPS;
    let mirror = photons && h.obj != LIQ && (OBJ[max(h.obj, 0) % 1000].fl.x & 4u) != 0u; let mapped = mirror && landed;
    if (photons && !mirror && (inside || !through)) { let e = gathered(at, n, select(M.coat, 0.0, inside)); if (inside) { out.L += beta * tone * e / PI; } else { out.L += beta * M.color * (1.0 - M.metal) * (1.0 - l.F) * (1.0 - l.Fc) * e / PI; } }
    // lamps, asked directly
    let total = reachAll(fromA);
    if (total > 0.0 && !mapped) {
      var i = 0; let spot = pick2(b, 1u); var u = pick2(b, 2u).x * total; for (; i < nl - 1; i++) { u -= reach(i, fromA); if (u < 0.0) { break; } }
      let share = reach(i, fromA) / total; let a = aimAt(i, fromA, spot); let wi = a.xyz * B;
      if (a.w > 0.0 && wi.z > 0.0 && share > 0.0) {
        var f: vec4f;
        if (inside) { f = vec4f(tone * wi.z / PI, wi.z / PI); } else { f = evalSurface(M, l, wo, wi, !through); }
        if (lum(f.xyz) > 0.0) {
          let lhit = hitLight(fromA, a.xyz, FAR, false);
          if (lhit.i == i) { let q = a.w * share; let T = arrives(fromA, a.xyz, lhit.t, m); let w = q * q / (q * q + f.w * f.w); out.L += min(beta * f.xyz * T * LIT[i].L.xyz * w / q, vec3f(select(U.skyG.w, 1e6, b == 0))); }
        }
      }
    }
    // and on
    if (inside) { rd = cosine(n, pick2(b, 3u)); pdf = max(dot(rd, n), 0.0) / PI; beta *= tone; own = vec3f(0.0); }
    else {
      let wi = sampleSurface(l, wo, way.y, pick2(b, 3u)); if (wi.z <= 0.0) { break; }
      let f = evalSurface(M, l, wo, wi, !through); if (f.w <= 0.0) { break; }
      beta *= f.xyz / f.w; pdf = f.w; rd = B * wi;
      if (photons && !mirror) { // exactly what the gathered light was multiplied by, taken off
        let matt = select(M.color * (1.0 - M.metal) * (1.0 - l.F) * (1.0 - l.Fc) * (1.0 - M.coat * schlick(vec3f(0.04), wi.z).x) * wi.z / PI, vec3f(0.0), through);
        own = (f.xyz - matt) / max(f.xyz, vec3f(1e-9));
      }
    }
    ro = fromA; askP = fromA; asked = total > 0.0 || mapped; bent = mapped; landed = landed || !mirror; b++;
    if (b > 2) { let q = clamp(max(max(beta.x, beta.y), beta.z), 0.05, 0.95); if (rnd() > q) { break; } beta /= q; }
  }
  return out;
}
fn insideIris(x: vec2f) -> bool { let b = U.camZ.w; if (b < 3.0) { return dot(x, x) < 1.0; } let s = 2.0 * PI / b; let a = fract(atan2(x.y, x.x) / s + 1.0) * s - 0.5 * s; return length(x) * cos(a) < cos(0.5 * s); }
fn lampsThroughLens(f: vec3f) -> vec3f { // f: the point in focus that this pixel looks at
  var sum = vec3f(0.0);
  for (var i = 0; i < i32(U.count.y); i++) {
    if (LIT[i].L.w < 0.5) { continue; } let w = throughLens(i); if (w <= 0.0) { continue; }
    let l = LIT[i]; let u = rnd2(); let r = l.b.w * sqrt(u.x); let a = 2.0 * PI * u.y; let q = l.a.xyz + (U.camX.xyz * cos(a) + U.camY.xyz * sin(a)) * r;
    let z = dot(q - U.camP.xyz, U.camZ.xyz); let x = f - (q - f) * U.camY.w / (z - U.camY.w); let o = x - U.camP.xyz;
    if (!insideIris(vec2f(dot(o, U.camX.xyz), dot(o, U.camY.xyz)) / U.camP.w)) { continue; }
    let d = q - x; let far = length(d); if (trace(x, d / far, far - 1.01 * l.b.w, true).obj < 0) { sum += l.L.xyz * w; }
  }
  return sum;
}
fn iris(u: vec2f, blades: f32) -> vec2f {
  if (blades < 3.0) { let r = sqrt(u.x); let a = 2.0 * PI * u.y; return r * vec2f(cos(a), sin(a)); }
  let k = floor(u.x * blades); let f = fract(u.x * blades); let a = 2.0 * PI * k / blades; let c = 2.0 * PI * (k + 1.0) / blades; let s = sqrt(f);
  return (1.0 - s) * vec2f(0.0) + s * (1.0 - u.y) * vec2f(cos(a), sin(a)) + s * u.y * vec2f(cos(c), sin(c));
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (f32(id.x) >= U.res.x || f32(id.y) >= U.res.y) { return; }
  let ix = id.y * u32(U.res.x) + id.x;
  rs = pcg3(vec3u(id.x, id.y, u32(U.frame) + u32(U.seed) * 65536u)).x;
  pix = id.xy; hue = fract(f32(pcg3(vec3u(id.xy, 5u)).x >> 8u) / 16777216.0 + U.frame * 0.61803399);
  let q = ((vec2f(id.xy) + even2(0u)) / U.res * 2.0 - 1.0) * vec2f(1.0, -U.res.y / U.res.x) * U.camX.w;
  let d = U.camZ.xyz + U.camX.xyz * q.x + U.camY.xyz * q.y; let lens = iris(even2(1u), U.camZ.w) * U.camP.w;
  let ro = U.camP.xyz + U.camX.xyz * lens.x + U.camY.xyz * lens.y; let rd = normalize(U.camP.xyz + d * U.camY.w - ro);
  var s = radiance(ro, rd); s.L += lampsThroughLens(U.camP.xyz + d * U.camY.w); if (any(s.L != s.L)) { s.L = vec3f(0.0); }
  let first = U.frame < 0.5;
  ACC[ix] = select(ACC[ix], vec4f(0.0), first) + vec4f(s.L, 1.0);
  AOA[ix] = select(AOA[ix], vec4f(0.0), first) + vec4f(s.alb, min(s.depth, 100.0));
  AON[ix] = select(AON[ix], vec4f(0.0), first) + vec4f(s.n, lum(s.L) * lum(s.L));
}
`;

export const POST = /* wgsl */ `
struct Post { res: vec2f, step: f32, exposure: f32, spp: f32, tone: f32, warm: f32, grain: f32, vignette: f32, view: f32, sigma: f32, pad: f32, }
@group(0) @binding(0) var<uniform> P: Post;
@group(0) @binding(1) var<storage, read> SRC: array<vec4f>;
@group(0) @binding(2) var<storage, read> AOA: array<vec4f>;
@group(0) @binding(3) var<storage, read> AON: array<vec4f>;
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn alb(i: u32) -> vec4f { return AOA[i] / P.spp; }
fn nrm(i: u32) -> vec3f { let n = AON[i].xyz; return n / max(length(n), 1e-6); }
`;
export const DENOISE = POST + /* wgsl */ `
@group(0) @binding(4) var<storage, read_write> DST: array<vec4f>;
// an edge-avoiding a-trous wavelet (Dammertz et al. 2010) on light divided by surface colour, so texture stays sharp
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let R = vec2i(P.res); let q = vec2i(id.xy); if (any(q >= R)) { return; }
  let i = u32(q.y * R.x + q.x); let first = P.step < 1.5;
  let a0 = alb(i); let n0 = nrm(i); var c0 = SRC[i];
  if (first) { c0 = vec4f(c0.xyz / c0.w / max(a0.xyz, vec3f(0.02)), 0.0); }
  // how noisy is this pixel? the spread of its own samples; smooth areas are then left alone
  let mean = SRC[i].xyz / max(SRC[i].w, 1.0);
  var s = 0.0; if (first) { s = sqrt(max(AON[i].w / P.spp - lum(mean) * lum(mean), 0.0) / P.spp) / max(lum(a0.xyz), 0.02); } else { s = c0.w; }
  // one pixel's spread is itself a guess from few samples: take the average with its neighbours
  if (first) { var t = 0.0; var m = 0.0; for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let r = q + vec2i(x, y); if (any(r < vec2i(0)) || any(r >= R)) { continue; } let j = u32(r.y * R.x + r.x); let mj = lum(SRC[j].xyz) / max(SRC[j].w, 1.0);
    t += sqrt(max(AON[j].w / P.spp - mj * mj, 0.0) / P.spp) / max(lum(alb(j).xyz), 0.02); m += 1.0; } } s = min(t / m, 4.0 * s + 0.5 * lum(c0.xyz)); }
  var sum = vec3f(0.0); var W = 0.0; var S = 0.0;
  let k = array<f32, 3>(0.375, 0.25, 0.0625);
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let r = q + vec2i(x, y) * i32(P.step); if (any(r < vec2i(0)) || any(r >= R)) { continue; }
    let j = u32(r.y * R.x + r.x); var c = SRC[j]; let a = alb(j);
    if (first) { let mj = c.xyz / c.w; let v = sqrt(max(AON[j].w / P.spp - lum(mj) * lum(mj), 0.0) / P.spp) / max(lum(a.xyz), 0.02); c = vec4f(mj / max(a.xyz, vec3f(0.02)), v); }
    let dn = max(dot(n0, nrm(j)), 0.0); let dz = abs(a0.w - a.w) / max(a0.w * 0.02 * P.step, 1e-4);
    // a neighbour's own noise is an excuse to differ, but only so far: the edge of a lamp is noisy and must not leak into the calm around it
    let dl = abs(lum(c.xyz) - lum(c0.xyz)) / (P.sigma * (s + min(c.w, 3.0 * s + 0.3 * lum(c0.xyz))) + 1e-4); let da = length(a.xyz - a0.xyz);
    let w = k[abs(x)] * k[abs(y)] * pow(dn, 48.0) * exp(-dz - dl - da * 6.0);
    sum += w * c.xyz; W += w; S += w * w * c.w * c.w;
  } }
  DST[i] = vec4f(sum / max(W, 1e-9), sqrt(S) / max(W, 1e-9));
}
`;
export const DISPLAY = POST + /* wgsl */ `
@group(0) @binding(4) var OUTT: texture_storage_2d<rgba8unorm, write>;
fn film(c: vec3f) -> vec3f { let x = c * 0.72; return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)); }
// AgX (Troy Sobotka), the polynomial version by Benjamin Wrensch
fn agx(c0: vec3f) -> vec3f {
  let A = mat3x3f(vec3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051), vec3f(0.0784335999999992, 0.878468636469772, 0.0784336), vec3f(0.0792237451477643, 0.0791661274605434, 0.879142973793104));
  let I = mat3x3f(vec3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438), vec3f(-0.0980208811401368, 1.15190312990417, -0.0980434501171241), vec3f(-0.0990297440797205, -0.0989611768448433, 1.15107367264116));
  let x = (clamp(log2(max(A * c0, vec3f(1e-10))), vec3f(-12.47393), vec3f(4.026069)) + 12.47393) / 16.5; let x2 = x * x; let x4 = x2 * x2;
  let y = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  return pow(max(I * y, vec3f(0.0)), vec3f(2.2));
}
fn srgb(c: vec3f) -> vec3f { return select(1.055 * pow(max(c, vec3f(0.0031308)), vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
fn hash(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (f32(id.x) >= P.res.x || f32(id.y) >= P.res.y) { return; }
  let i = id.y * u32(P.res.x) + id.x; let a = alb(i); var c = SRC[i].xyz;
  if (P.step > 0.5) { c *= max(a.xyz, vec3f(0.02)); } else { c /= max(SRC[i].w, 1.0); }
  if (P.view > 2.5) { c = vec3f(1.0 - exp(-a.w)); } else if (P.view > 1.5) { c = nrm(i) * 0.5 + 0.5; } else if (P.view > 0.5) { c = a.xyz; }
  else {
    let q = (vec2f(id.xy) + 0.5) / P.res - 0.5; c *= P.exposure * (1.0 - P.vignette * 4.0 * dot(q, q) * dot(q, q) * 2.0);
    c *= vec3f(1.0 + P.warm, 1.0, 1.0 - P.warm);
    if (P.tone < 0.5) { c = film(c); } else if (P.tone < 1.5) { c = agx(c); } else { c = clamp(c, vec3f(0.0), vec3f(1.0)); }
  }
  c = srgb(c); if (P.view < 0.5) { c += (hash(vec2f(id.xy)) - 0.5) * (P.grain + 1.0 / 255.0); }
  textureStore(OUTT, id.xy, vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), 1.0));
}
`;
