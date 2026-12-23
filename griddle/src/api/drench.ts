// drench.ts — a thick liquid poured over a pile, as a film. The particle solver cannot show syrup half a millimetre deep:
// its cells are 2 mm wide. A film that thin has only one unknown per place, its depth h, and moves by the lubrication law
//   flux = h³ / 3 mu · grad( rho g · height  +  sigma · curvature of its top )
// Every piece of the pile gets a flat map of its own surface (a chart, with the side of a cake unrolled outside its rim).
// On it the depth moves from cell to cell, upwind, so none is lost. What reaches the lower edge falls on whatever is below.
//   contact line    its edge pulls itself straight, so ribbons are wide and do not fray into single cells
//   contact angle   a film enters a dry cell only if its mean pressure, rho g h / 2, is more than sigma (1 - cos theta) / h:
//                   edges stop, stand up and break into tongues
//   soaking         the crumb drinks a little all the time, so thin places fall dry
//   butter          a second number per cell travels along: how much melted butter is in the syrup there. It clouds it
// The result is two charts per piece, depth and cloudiness. `filmed` in the pantry makes them part of shape and matter.
import { compile, hash } from '../lang/program.ts';
import { chartOf } from '../lang/builtins.ts';
import type { Chart } from '../lang/builtins.ts';
import { makeGrid } from '../lang/ops.ts';
import { ShapeImpl, apply3, applyT, group } from './shape.ts';
import type { Group, Shape } from './shape.ts';
import { rng } from './random.ts';
import { noise1 } from '../lang/ops.ts';
import { Griddled, callSite, settings } from '../problem.ts';

export interface Drench {
  /** the dish it all stands on; it gets the puddle */ on: Shape;
  /** where the stream goes, in turn: points [x, z] in the scene, or [x, z, b] where the share b of it is melted butter */ pour: number[][];
  /** how much, in m³: ml(50) */ volume: number;
  /** how long it is poured, and how long it runs in all */ pouring?: number; seconds?: number;
  /** Pa·s, N/m, degrees, m/s */ viscosity?: number; tension?: number; angle?: number; soak?: number;
  /** a piece of butter that melts into it, and how much of it has */ butter?: Shape | null; melted?: number;
  cell?: number; seed?: number;
}
export interface Film { top: Chart; level: Chart; cloud: Chart; from: number; to: number; under: Function | null }
/** a ribbon that runs off a rim: which piece, where, the height of what it falls on, 0 to 1, how wide in metres, m³ a second */
export interface Drip { from: number; at: number[]; to: number; size: number; width: number; rate: number }
/** what was solved, for looking at it (scripts/film.ts) and for tests: 1 is open, 2 covered, 3 the edge it drips from */
export interface Sheet { n: number; dx: number; half: number; ok: Uint8Array; depth: Float64Array; bend: Float64Array; ny: Float64Array }
export interface Drenched { films: Film[]; sheets: Sheet[]; drips: Drip[]; report: { ms: number; steps: number; poured: number; left: number[]; soaked: number; lost: number } }
const NONE = new Int32Array(0), RHO = 1330, G = 9.81, BUCKETS = 30;
/** how much of the contact force a dry cell with so many wet neighbours puts up. A slanted edge is a staircase whose steps have four: they must count almost in full */
const NOTCH = [2, 2, 1.4, 1, 0.92, 0.5, 0, 0, 0];
interface Fall { bucket: number; x: number; y: number; z: number; v: number; c: number }

/** @internal */
export const DONE = new Map<string, Drenched>();
/** @internal the films of a pile, given bottom to top. The dish comes first */
export function flow(pile: Shape[], o: Drench): Drenched {
  settings('drench', 'on pour volume pouring seconds viscosity tension angle soak butter melted cell seed', o);
  if (!(o.on instanceof ShapeImpl)) throw new Griddled({ code: 'not-solid', message: 'drench needs to know the dish: { on: … }', ...callSite() });
  const say = (s: ShapeImpl) => { const c = s._compiled().sdf; return `${c.program.id}:${hash(Array.from(c.data).join())}:${s.pos}:${s.rot}`; };
  const { on, butter = null, ...rest } = o, key = [on, ...pile, ...(butter ? [butter] : [])].map(say).join('|') + JSON.stringify(rest);
  let d = DONE.get(key); if (!d) { d = solve([on, ...pile], o); DONE.set(key, d); if (DONE.size > 12) DONE.delete(DONE.keys().next().value!); }
  return d;
}

/** the surface of one piece as a map: for every cell the point, its area, and how it is joined to its neighbours */
interface Map2 { n: number; dx: number; half: number; k: [number, number]; top: Chart; ok: Uint8Array; P: Float64Array; ny: Float64Array; A: Float64Array; wx: Float64Array; wz: Float64Array; bend: Float64Array; R: Float64Array; deep: Float64Array; nor: Float64Array; radius: number }
const FREE = 1, WALL = 2, EDGE = 3; // 0: nothing there
function unroll(s: ShapeImpl, others: ShapeImpl[], dx: number, flat: boolean): Map2 {
  const rel = s.node.relief ? s.node : null, base = (rel ? s._with({ node: rel.kids[0] }) : s) as ShapeImpl, c = base._compiled(), js = c.sdf.program.js(), f = (x: number, y: number, z: number) => js(x, y, z, c.sdf.data);
  const rc = rel && compile({ fn: rel.fn }, 'field', 'relief', kb => [kb.apply(rel.fn!, [{ v: kb.input('p', 'v3') }], ['fn'], 'f')]), rj = rc?.program.js(), relief = (x: number, y: number, z: number) => (rj ? rj(x, y, z, rc!.data) : 0);
  if (Math.abs(s.rot[4] - 1) > 1e-6) throw new Griddled({ code: 'tilted', message: `${s.tag || 'a piece'} is tilted, and drench can only unroll what stands upright`, hint: 'let settle() lean it: it bends the shape and keeps it upright' });
  const b = base.node.box, yTop = b[1][1] + 1e-3, tall = b[1][1] - b[0][1], roomy = Math.hypot(b[1][0], b[1][2]);
  const down = (x: number, z: number, from: number, to: number) => { let y = from; for (let i = 0; i < 80 && y > to; i++) { const d = f(x, y, z); if (d < 2e-5) return y; y -= Math.max(d * 0.8, 2e-5); } return NaN; };
  let radius = 0.004; for (let k = 0; k < 48; k++) { const a = (k * Math.PI) / 24; for (let r = roomy; r > radius; r -= roomy / 100) if (Number.isFinite(down(r * Math.cos(a), r * Math.sin(a), yTop, b[0][1]))) { radius = r; break; } }
  let thick = 0; for (let y = b[0][1]; y < yTop; y += 2e-4) if (f(0, y, 0) < 0) thick += 2e-4;
  // ---- the height of the top face, carried on smoothly past the rim
  const half = flat ? radius + 0.004 : radius + thick + 0.006, m = 44, th = (2 * half) / (m - 1), Y = new Float32Array(m * m), known = new Uint8Array(m * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const x = i * th - half, z = j * th - half; if (Math.hypot(x, z) > radius) continue; const y = down(x, z, yTop, b[0][1]), e = 1e-3, q = down(x + e, z, yTop, b[0][1]), w = down(x, z + e, yTop, b[0][1]); if (Math.hypot(q - y, w - y) < 0.55 * e) { known[j * m + i] = 1; Y[j * m + i] = y; } }
  { let mean = 0, c = 0; Y.forEach((y, i) => { if (known[i]) { mean += y; c++; } }); mean /= Math.max(1, c); Y.forEach((_, i) => { if (!known[i]) Y[i] = mean; }); for (let r = 0; r < 400; r++) for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const k = j * m + i; if (known[k]) continue; let s = 0, c = 0; for (const [a, e] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const u = i + a, v = j + e; if (u >= 0 && v >= 0 && u < m && v < m) { s += Y[v * m + u]; c++; } } Y[k] = s / c; } }
  const top = chartOf(makeGrid(m, m, -half, -half, th, Y)), k: [number, number] = flat ? [10, 11] : [0.3 * radius, 0.55 * radius], ss = (r: number) => { const t = Math.min(1, Math.max(0, (r - k[0]) / (k[1] - k[0]))); return t * t * (3 - 2 * t); };
  // ---- the point of every cell: down from above on top, and along lines slanting inwards on the side
  const n = Math.ceil((2 * half) / dx) + 1, N = n * n, ok = new Uint8Array(N), P = new Float64Array(3 * N), ny = new Float64Array(N), A = new Float64Array(N), wx = new Float64Array(N), wz = new Float64Array(N), bend = new Float64Array(N), R = new Float64Array(N), deep = new Float64Array(N), nor = new Float64Array(3 * N), h2 = ((n - 1) * dx) / 2;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const X = i * dx - h2, Z = j * dx - h2, rho = Math.hypot(X, Z) + 1e-9, id = j * n + i; if (rho > half) continue; const u = X / rho, w = Z / rho;
    let t = -0.004, r = rho; for (let s = 0; s < 60 && t < thick + 0.008; s++) {
      r = rho; if (rho > k[0]) for (let q = 0; q < 6; q++) r = rho - ss(r) * Math.max(0, t); if (r < 0) break; const x = u * r, z = w * r, y = top(x, z) - t, d = f(x, y, z);
      if (d < 3e-5) { ok[id] = FREE; P[3 * id] = x; P[3 * id + 1] = y; P[3 * id + 2] = z; deep[id] = t; R[id] = [-1, 0, 1].reduce((s, a) => s + [-1, 0, 1].reduce((s, b) => s + relief(x + (a * dx) / 3, y, z + (b * dx) / 3), 0), 0) / 9; break; }
      t += Math.max(d * 0.62, 3e-5);
    }
  }
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= n || j >= n || !ok[j * n + i] ? -1 : j * n + i), V = (a: number, b: number) => [P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]];
  const along = (id: number, a: number, b: number) => { const q = a >= 0 && b >= 0 ? V(a, b).map(v => v / 2) : a >= 0 ? V(a, id) : b >= 0 ? V(id, b) : [0, 0, 0]; return q; }, lx = new Float64Array(N), lz = new Float64Array(N);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const id = j * n + i; if (!ok[id]) continue; const x0 = at(i - 1, j), x1 = at(i + 1, j), z0 = at(i, j - 1), z1 = at(i, j + 1), a = along(id, x0, x1), b = along(id, z0, z1);
    const N3 = [b[1] * a[2] - b[2] * a[1], b[2] * a[0] - b[0] * a[2], b[0] * a[1] - b[1] * a[0]], len = Math.hypot(...N3) || 1e-12; ny[id] = N3[1] / len; for (let q = 0; q < 3; q++) nor[3 * id + q] = N3[q] / len; A[id] = Math.min(3 * dx * dx, Math.max(0.35 * dx * dx, len)); lx[id] = Math.hypot(...a); lz[id] = Math.hypot(...b);
    if (x0 >= 0 && x1 >= 0 && z0 >= 0 && z1 >= 0) { let c = 0; for (let q = 0; q < 3; q++) c += (N3[q] / len) * ((P[3 * x1 + q] - 2 * P[3 * id + q] + P[3 * x0 + q]) / Math.max(1e-9, lx[id] ** 2) + (P[3 * z1 + q] - 2 * P[3 * id + q] + P[3 * z0 + q]) / Math.max(1e-9, lz[id] ** 2)); bend[id] = Math.max(-300, Math.min(300, c)); }
    // covered by another piece? On top that is a wall; low on the side it is where this piece ends
    const e = 9e-4, q = apply3(s.rot, [P[3 * id] + (N3[0] / len) * e, P[3 * id + 1] + (N3[1] / len) * e, P[3 * id + 2] + (N3[2] / len) * e]).map((v, i) => v + s.pos[i]);
    for (const t of others) { const B = t.box; if (q[0] < B[0][0] || q[1] < B[0][1] || q[2] < B[0][2] || q[0] > B[1][0] || q[1] > B[1][1] || q[2] > B[1][2]) continue; if (t._dist(q[0], q[1], q[2]) < 3e-4) { ok[id] = !flat && deep[id] > 0.45 * thick ? EDGE : WALL; break; } }
    if (ok[id] === FREE && !flat && ny[id] < -0.35) ok[id] = EDGE;
  }
  // smooth what the relief of the side does to the curvature, and mark the cells beyond the last one as edge
  for (let r = 0; r < 2; r++) { const o = bend.slice(); for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) { const id = j * n + i; if (ok[id]) bend[id] = (o[id] * 2 + o[id - 1] + o[id + 1] + o[id - n] + o[id + n]) / 6; } }
  if (!flat) { const o = ok.slice(); for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) { const id = j * n + i; if (o[id]) continue; for (const e of [1, -1, n, -n]) if (o[id + e] === FREE) { ok[id] = EDGE; for (let q = 0; q < 3; q++) P[3 * id + q] = P[3 * (id + e) + q]; P[3 * id + 1] -= dx; A[id] = dx * dx; break; } } }
  // a few free cells between places that are covered: a drop could land there and never leave, and one stood 14 cm high
  { const seen = new Uint8Array(N); for (let first = 0; first < N; first++) { if (ok[first] !== FREE || seen[first]) continue; const own = [first]; let way = false; seen[first] = 1; for (let q = 0; q < own.length; q++) for (const e of [1, -1, n, -n]) { const id = own[q] + e; if (ok[id] === EDGE) way = true; if (ok[id] === FREE && !seen[id]) { seen[id] = 1; own.push(id); } } if (!way && own.length < 60) for (const id of own) ok[id] = WALL; } }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const id = j * n + i; if (!ok[id]) continue; const w = (o: number, len: Float64Array) => { const d = Math.hypot(...V(id, o)); return Math.min(2.5, Math.max(0.2, (0.5 * (len[id] + len[o] || 2 * dx)) / Math.max(d, 0.3 * dx))); }; if (i < n - 1 && ok[id + 1]) wx[id] = w(id + 1, lz); if (j < n - 1 && ok[id + n]) wz[id] = w(id + n, lx); }
  return { n, dx, half: h2, k, top, ok, P, ny, A, wx, wz, bend, R, deep, nor, radius };
}

/** @internal Tension on the top of a film that has come to rest. While it flows the solver sees the curvature of a cake only blunted, or the
 *  bumps would tear the film, so at the end the film copies them, and a window mirrored in it falls into ragged splinters. Here
 *  syrup goes from humps to hollows until the curvature of the real top, cake and film together, is even. A deep film is quick
 *  and a thin one slow, by the cube of its depth. A wave of 7 mm in half a millimetre of syrup takes about a second in
 *  reality, and is gone after 60 rounds; one of 14 mm takes seven, and 400 rounds. What leaves one cell enters another */
export function draw(M: Pick<Map2, 'n' | 'ok' | 'P' | 'nor' | 'R' | 'A' | 'wx' | 'wz'>, h: Float64Array, thin: number, rounds = 300) {
  const { n, ok, P, nor, R, A, wx, wz } = M, N = n * n, wet: number[] = [], near = new Set<number>(); for (let id = n + 1; id < N - n - 1; id++) if (ok[id] === FREE && h[id] > thin) { wet.push(id); for (const e of [0, 1, -1, n, -n]) if (ok[id + e] === FREE) near.add(id + e); }
  const S = new Float64Array(3 * N), k = new Float64Array(N), dv = new Float64Array(N), is = new Uint8Array(N), all = [...near]; for (const id of wet) is[id] = 1; const w1 = (w: number) => (w < 1 ? w : 1);
  const pull = (id: number, e: number, w: number) => (ok[e] === FREE ? w1(w) * ((S[3 * e] - S[3 * id]) * nor[3 * id] + (S[3 * e + 1] - S[3 * id + 1]) * nor[3 * id + 1] + (S[3 * e + 2] - S[3 * id + 2]) * nor[3 * id + 2]) : 0);
  const pass = (a: number, b: number) => { if (!is[b]) return; const d = k[b] - k[a], from = d > 0 ? a : b, x = h[from]; if (x <= thin) return; const m = x / 4e-4, area = Math.min(A[a], A[b]), most = 0.2 * (x - thin) * A[from], q = Math.max(-most, Math.min(most, 0.03 * (m < 1 ? m * m * m : 1) * d * area)); dv[a] -= q; dv[b] += q; };
  for (let r = 0; r < rounds; r++) {
    for (const id of all) { const l = R[id] + h[id]; S[3 * id] = P[3 * id] + nor[3 * id] * l; S[3 * id + 1] = P[3 * id + 1] + nor[3 * id + 1] * l; S[3 * id + 2] = P[3 * id + 2] + nor[3 * id + 2] * l; }
    for (const id of wet) k[id] = pull(id, id + 1, wx[id]) + pull(id, id - 1, wx[id - 1]) + pull(id, id + n, wz[id]) + pull(id, id - n, wz[id - n]);
    for (const id of wet) { pass(id, id + 1); pass(id, id + n); }
    for (const id of wet) { h[id] += dv[id] / A[id]; dv[id] = 0; }
  }
}

function solve(things: ShapeImpl[], o: Drench): Drenched {
  const t0 = performance.now(), mu = o.viscosity ?? 0.35, sigma = o.tension ?? 0.045, T = o.seconds ?? 22, pouring = Math.min(T, o.pouring ?? 0.4 * T), dx = o.cell ?? 0.00125, soak = o.soak ?? 6e-6, theta = ((o.angle ?? 20) * Math.PI) / 180, butter = (o.butter ?? null) as ShapeImpl | null, r = rng(o.seed ?? 1);
  const solids = [...things, ...(butter ? [butter] : [])], falls: Fall[][] = things.map(() => []), left: number[] = []; let steps = 0, soaked = 0, lost = 0;
  const maps = things.map((s, i) => unroll(s, solids.filter(t => t !== s), i ? dx : 1.7 * dx, i === 0)); // the dish holds a puddle, which has no fine detail
  const cellOf = (i: number, x: number, z: number) => { const M = maps[i], s = things[i], q = applyT(s.rot, [x - s.pos[0], 0, z - s.pos[2]]); return { M, i: Math.round((q[0] + M.half) / M.dx), j: Math.round((q[2] + M.half) / M.dx), r: Math.hypot(q[0], q[2]) }; };
  /** what a drop at (x, y, z) falls on */
  const land = (f: Fall, from: number) => { for (let i = Math.min(from, things.length) - 1; i >= 0; i--) { const c = cellOf(i, f.x, f.z); if (c.r > c.M.radius * (i ? 0.985 : 1)) continue; falls[i].push(f); return; } lost += f.v; };
  // ---- the stream: a line through the points at even speed
  const seg = o.pour.slice(1).map((p, i) => Math.hypot(p[0] - o.pour[i][0], p[1] - o.pour[i][1])), len = seg.reduce((a, b) => a + b, 0), along = (s: number) => { let i = 0; while (i < seg.length - 1 && s > seg[i]) s -= seg[i++]; const u = seg.length ? Math.min(1, s / Math.max(seg[i], 1e-9)) : 0, a = o.pour[i], b = o.pour[Math.min(i + 1, o.pour.length - 1)]; return [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1]), (a[2] ?? 0) + u * ((b[2] ?? 0) - (a[2] ?? 0))]; };
  const K = 1200; for (let i = 0; i < K; i++) { const u = (i + 0.5) / K, p = along(u * len), a = 6.2832 * r(), q = (p[2] > 0.3 ? 0.0012 : 0.003) * Math.sqrt(r()); land({ bucket: Math.floor((u * pouring * BUCKETS) / T), x: p[0] + q * Math.cos(a), y: 1, z: p[1] + q * Math.sin(a), v: o.volume / K, c: p[2] }, things.length); }
  const films: Film[] = new Array(things.length), sheets: Sheet[] = new Array(things.length), drips: Drip[] = [];
  for (let w = things.length - 1; w >= 0; w--) {
    const M = maps[w], { n, ok, P, ny, A, wx, wz, bend, R } = M, N = n * n, s = things[w], h = new Float64Array(N), c = new Float64Array(N), phi = new Float64Array(N), dh = new Float64Array(N), dc = new Float64Array(N), out = new Float64Array(N), outC = new Float64Array(N), ran = new Float64Array(N);
    const world = (id: number) => apply3(s.rot, [P[3 * id], P[3 * id + 1], P[3 * id + 2]]).map((v, i) => v + s.pos[i]);
    // where the melted butter comes from: all around the piece, and it runs out of one side more than the others
    if (butter && o.melted !== 0) { const by: [number, number][] = []; let sum = 0; for (let id = 0; id < N; id++) if (ok[id] === FREE) { const q = world(id), d = butter._dist(q[0], q[1], q[2]); if (d < 0.0035 && ny[id] > 0.7) { const k = Math.max(0.02, 3 * noise1(q[0] / 0.008 + 5, 0.5, q[2] / 0.008) - 0.35); by.push([id, k]); sum += k; } } if (sum > 0) for (const [id, k] of by) { const q = world(id); for (let b = 0; b < BUCKETS; b++) falls[w].push({ bucket: b, x: q[0], y: q[1], z: q[2], v: ((o.melted ?? 2.5e-6) * k) / sum / BUCKETS, c: 1 }); } }
    // ---- what arrives when, on which free cell
    const src: { id: number; v: number; c: number }[][] = Array.from({ length: BUCKETS }, () => []);
    for (const f of falls[w]) { const C = cellOf(w, f.x, f.z); let best = -1, bd = 1e9; for (let q = 0; q <= 12 && best < 0; q++) for (let b = -q; b <= q; b++) for (let a = -q; a <= q; a++) { if (Math.max(Math.abs(a), Math.abs(b)) !== q) continue; const i = C.i + a, j = C.j + b; if (i < 0 || j < 0 || i >= n || j >= n || ok[j * n + i] !== FREE) continue; const d = a * a + b * b; if (d < bd) { bd = d; best = j * n + i; } } if (best < 0) lost += f.v; else src[Math.min(BUCKETS - 1, f.bucket)].push({ id: best, v: f.v, c: f.c }); }
    // ---- the time step: surface tension on this grid sets it, by the cube of the greatest depth. Deeper than `cap` counts as
    // `cap`. For tension that does no harm, but under a stream gravity must carry the syrup away, or it stands in a jagged
    // mountain: what the few deep cells could move beyond `cap` they move in small steps of their own (sink). On a side too:
    // with `cap` alone only so much can run off, and more than that would pile up. The curvature is taken from heights that were smoothed once:
    // the shortest waves on the grid, which no film has but which set the limit, then do not count, and the step can be long
    // On an upright side gravity does not level those waves either, and a ribbon came out striped. (top - even) is that wave
    // alone, and is levelled there as fast as on a flat face
    const cap = w ? 9e-4 : 1.6e-3, full = 2.2e-3, cube = 1 / (3 * mu), thin = 5e-5, dx = M.dx, rg = RHO * G; let dt = 0, now = 0, deepest = 0;
    const grip = new Float64Array(N), top = new Float64Array(N), even = new Float64Array(N), drink = new Float64Array(N);
    for (let id = 0; id < N; id++) { const x = P[3 * id], z = P[3 * id + 2]; top[id] = R[id]; drink[id] = w ? soak * (0.4 + 6.4 * noise1(x / 0.02, w, z / 0.02) ** 2) : 0; grip[id] = 2 * sigma * (1 - Math.cos(theta * Math.min(1.7, Math.max(0.35, 1 + 0.9 * noise1(x / 0.009 + 3 * w, 0.3, z / 0.009) + 0.5 * noise1(x / 0.003, 4.3 + w, z / 0.003))))); }
    // a cell outside the map or behind a wall has no height of its own; the smoothing then uses the middle one
    const open = new Float64Array(N); for (let id = 0; id < N; id++) open[id] = ok[id] === FREE ? 1 : 0;
    let L = new Int32Array(0), m = 0; const mark = new Uint8Array(N), touched = new Int32Array(N); let nt = 0; const inT = new Uint8Array(N);
    const refresh = () => { mark.fill(0); const T: number[] = []; for (let id = n; id < N - n; id++) if (h[id] > 1e-6) for (const q of [id, id - 1, id + 1, id - n, id + n]) if (!mark[q] && ok[q] === FREE) { mark[q] = 1; T.push(q); } L = Int32Array.from(T); m = L.length; };
    // the edge of a film pulls itself straight. A dry cell in front of a straight edge has three wet neighbours of eight,
    // whichever way the edge runs, and has to be won in full. In a notch there are more, and it closes; before a tip fewer
    const damp = (id: number) => (h[id] > thin ? 1 : 0), notch = (id: number) => { const k = damp(id - 1) + damp(id + 1) + damp(id - n) + damp(id + n) + damp(id - n - 1) + damp(id - n + 1) + damp(id + n - 1) + damp(id + n + 1); return NOTCH[k]; };
    const flux = (a: number, b: number, wt: number) => {
      let d = phi[a] - phi[b], from = a, to = b; if (d < 0) { d = -d; from = b; to = a; }
      const x = h[from]; if (x <= thin) return; if (h[to] <= thin) { d -= ((grip[to] > grip[from] ? grip[to] : grip[from]) * notch(to)) / x; if (d <= 0) return; }
      move(from, to, x, d, wt);
    };
    const run = (from: number, edge: number, wt: number) => { const x = h[from]; if (x > 1.2e-4) move(from, edge, x, rg * dx * 0.8 + Math.max(0, phi[from] - rg * P[3 * from + 1]), wt); };
    let deepCells = NONE; const isDeep = new Uint8Array(N), ground = Float64Array.from(R, (r, id) => P[3 * id + 1] + ny[id] * r), height = (id: number) => ground[id] + ny[id] * h[id], least = cap * cap * cap;
    // two cells that exchange syrup can only come to one height, however long the step: (1 - exp(-z)) / z of the plain amount, here as a
    // fraction. So the steps can be three times as long as a plain one could be
    const sink = (a: number, b: number, wt: number, t: number) => {
      const ha = h[a], hb = h[b]; if ((ha <= cap && hb <= cap) || ok[a] !== FREE || ok[b] !== FREE) return; let d = ground[a] + ny[a] * ha - ground[b] - ny[b] * hb, from = a, to = b; if (d < 0) { d = -d; from = b; to = a; } const x = h[from]; if (x <= cap || h[to] <= thin) return;
      const y = x < full ? x : full, can = (y * y * y - least) * cube * rg * wt * t, z = can * (ny[a] / A[a] + ny[b] / A[b]), want = (can * d) / (1 + z * (0.5 + z / 12)), most = 0.2 * (x - thin) * A[from], q = want < most ? want : most, cc = (q * c[from]) / x; h[from] -= q / A[from]; h[to] += q / A[to]; c[from] -= cc / A[from]; c[to] += cc / A[to];
    };
    const spill = (id: number, e: number, wt: number, t: number) => { const x = h[id]; if (ok[e] !== EDGE || x <= cap) return; const y = x < full ? x : full, q = Math.min(0.2 * x * A[id], (y * y * y - least) * cube * rg * dx * 0.8 * wt * t), cc = (q * c[id]) / x; h[id] -= q / A[id]; c[id] -= cc / A[id]; out[e] += q; outC[e] += cc; };
    const settleDeep = () => { const n0 = Math.ceil((dt * rg * Math.min(1.1 * deepest, full) ** 3 * cube) / (0.36 * dx * dx)), t = dt / n0; for (let r = 0; r < n0; r++) for (let q = 0; q < deepCells.length; q++) { const id = deepCells[r & 1 ? deepCells.length - 1 - q : q]; sink(id, id + 1, wx[id], t); sink(id, id + n, wz[id], t); if (!isDeep[id - 1]) sink(id - 1, id, wx[id - 1], t); if (!isDeep[id - n]) sink(id - n, id, wz[id - n], t); spill(id, id + 1, wx[id], t); spill(id, id - 1, wx[id - 1], t); spill(id, id + n, wz[id], t); spill(id, id - n, wz[id - n], t); } };
    const move = (from: number, to: number, x: number, d: number, wt: number) => { const y = x < cap ? x : cap; let q = y * y * y * cube * wt * d * dt; const most = 0.2 * (x - thin) * A[from]; if (q > most) q = most; const cc = (q * c[from]) / x; dh[from] -= q; dc[from] -= cc; dh[to] += q; dc[to] += cc; if (!inT[to]) { inT[to] = 1; touched[nt++] = to; } if (!inT[from]) { inT[from] = 1; touched[nt++] = from; } };
    for (let k = 0; now < T; k++) {
      if (k % 12 === 0) { refresh(); deepest = 3e-4; for (let i = 0; i < m; i++) if (h[L[i]] > deepest) deepest = h[L[i]]; dt = Math.min(0.1, (0.13 * dx ** 4) / (sigma * Math.min(1.1 * deepest, cap) ** 3 * cube), (0.12 * dx * dx) / (rg * Math.min(1.1 * deepest, cap) ** 3 * cube)); deepCells = deepest > cap ? L.slice(0, m).filter(id => h[id] > cap && [1, -1, n, -n].some(e => ok[id + e] === EDGE || ok[id + e] === FREE && Math.abs(height(id) - height(id + e)) > 0.02 * dx)) : NONE; isDeep.fill(0); for (const id of deepCells) isDeep[id] = 1; }
      dt = Math.min(dt, T - now); now = now + dt > T - 1e-9 ? T : now + dt; steps++; const b = Math.min(BUCKETS - 1, Math.floor((now * BUCKETS) / T)), last = now >= T;
      // a step that reaches into the next bucket takes from both what is due, or syrup would be made and lost at every change
      for (let at = now - dt; at < now;) { const e = Math.min(BUCKETS - 1, Math.floor((at * BUCKETS) / T + 1e-9)), to = e === BUCKETS - 1 ? now : Math.min(now, ((e + 1) * T) / BUCKETS), per = ((to - at) * BUCKETS) / T; at = to;
      for (const q of src[e]) { h[q.id] += (q.v * per) / A[q.id]; c[q.id] += (q.v * q.c * per) / A[q.id]; if (!mark[q.id]) { mark[q.id] = 1; const l = new Int32Array(m + 1); l.set(L); l[m++] = q.id; L = l; } } }
      for (let i = 0; i < m; i++) { const id = L[i]; top[id] = R[id] + h[id]; }
      for (let i = 0; i < m; i++) { const id = L[i], z = top[id], e = open[id + 1], u = open[id - 1], f = open[id + n], g = open[id - n]; even[id] = z + 0.125 * (e * (top[id + 1] - z) + u * (top[id - 1] - z) + f * (top[id + n] - z) + g * (top[id - n] - z)) + 0.0625 * (e * f * (top[id + n + 1] - z) + u * f * (top[id + n - 1] - z) + e * g * (top[id - n + 1] - z) + u * g * (top[id - n - 1] - z)); }
      for (let i = 0; i < m; i++) { const id = L[i], z = even[id]; let lap = 0; if (mark[id + 1]) lap += wx[id] * (even[id + 1] - z); if (mark[id - 1]) lap += wx[id - 1] * (even[id - 1] - z); if (mark[id + n]) lap += wz[id] * (even[id + n] - z); if (mark[id - n]) lap += wz[id - n] * (even[id - n] - z); phi[id] = rg * (P[3 * id + 1] + ny[id] * top[id] + (1 - ny[id]) * (top[id] - z)) - sigma * (lap / A[id] + bend[id]); }
      for (let i = 0; i < m; i++) { const id = L[i]; if (mark[id + 1]) flux(id, id + 1, wx[id]); else if (ok[id + 1] === EDGE) run(id, id + 1, wx[id]); if (mark[id + n]) flux(id, id + n, wz[id]); else if (ok[id + n] === EDGE) run(id, id + n, wz[id]); if (ok[id - 1] === EDGE) run(id, id - 1, wx[id - 1]); if (ok[id - n] === EDGE) run(id, id - n, wz[id - n]); }
      for (let i = 0; i < nt; i++) { const q = touched[i]; inT[q] = 0; if (ok[q] === EDGE) { out[q] += dh[q]; outC[q] += dc[q]; } else { h[q] += dh[q] / A[q]; const y = c[q] + dc[q] / A[q]; c[q] = y > 0 ? y : 0; } dh[q] = 0; dc[q] = 0; } nt = 0;
      if (deepCells.length) settleDeep();
      if (w > 0 && soak > 0) for (let i = 0; i < m; i++) { const id = L[i], x = Math.min(h[id], dt * drink[id]); if (x > 0) { soaked += x * A[id]; c[id] *= 1 - x / h[id]; h[id] -= x; } }
      if (k % 40 === 39 || last) for (let id = n; id < N - n; id++) if (out[id] > 0) { const q = world(id); if (w > 0) land({ bucket: Math.min(BUCKETS - 1, b + 1), x: q[0], y: q[1], z: q[2], v: out[id], c: outC[id] / out[id] }, w); else lost += out[id]; ran[id] += now > 0.6 * T ? out[id] : 0; out[id] = 0; outC[id] = 0; }
    }
    let v = 0; for (let id = 0; id < N; id++) if (ok[id] === FREE) v += h[id] * A[id]; left.push(v);
    // ---- where it still runs off: cells side by side are one ribbon, with a width and so much a second
    // A small piece, such as butter, hangs nothing: it is no higher than a drop, and the syrup runs down its side
    if (w > 0 && M.radius > 0.035) {
      const seen = new Uint8Array(N), order = Array.from({ length: N }, (_, i) => i).filter(i => ran[i] > 0).sort((a, b) => ran[b] - ran[a]), least = Math.max(1e-10, 0.03 * (ran[order[0]] ?? 0)); let kept = 0;
      for (const first of order) {
        if (kept >= 9 || ran[first] < least) break; if (seen[first]) continue; seen[first] = 1; const own = [first]; let sum = 0, mx = 0, mz = 0;
        for (let q = 0; q < own.length; q++) for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const e = own[q] + a + b * n; if (e >= 0 && e < N && !seen[e] && ran[e] > 0.12 * ran[first]) { seen[e] = 1; own.push(e); } }
        for (const id of own) { sum += ran[id]; mx += ran[id] * P[3 * id]; mz += ran[id] * P[3 * id + 2]; } mx /= sum; mz /= sum; let mid = first, near = 1e9, wide = 0;
        for (const id of own) { const d = Math.hypot(P[3 * id] - mx, P[3 * id + 2] - mz); wide += (ran[id] * d * d) / sum; if (d < near) { near = d; mid = id; } }
        if (sum < 4e-9) continue; kept++; drips.push({ from: w, at: world(mid), to: 0, size: Math.min(1, sum / 2e-8), width: dx + 3.4 * Math.sqrt(wide), rate: sum / (0.4 * T) });
      }
    }
    draw(M, h, thin); sheets[w] = { n, dx, half: M.half, ok, depth: h, bend, ny };
    const level = new Float32Array(N), cloud = new Float32Array(N); for (let id = 0; id < N; id++) { const x = ok[id] === FREE ? h[id] : 0; level[id] = R[id] + x - 2.6e-4 * Math.exp(-x / 5e-5); cloud[id] = x > 2e-5 ? c[id] / x : 0; }
    // an edge stops at a cell, and would show as stairs. Smoothing the level across it, dry side included, draws the line between
    for (let q = 0; q < (w ? 1 : 2); q++) { const old = level.slice(); for (let id = n; id < N - n; id++) { if (ok[id] !== FREE) continue; let wet = h[id] > thin ? 1 : 0, a = 0, b = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const e = id + i + j * n; if (ok[e] !== FREE) continue; const k = (2 - Math.abs(i)) * (2 - Math.abs(j)); a += k * (old[e] - R[e]); b += k; if (h[e] > thin) wet |= 2; else wet |= 4; } if ((wet & 6) === 6 || !w) level[id] = R[id] + a / b; } }
    // against another piece the film stands as high as beside it: the level runs on into the wall, or it would end there in teeth
    { const known = new Uint8Array(N); for (let id = 0; id < N; id++) known[id] = +(ok[id] === FREE); for (let q = 0; q < 3; q++) { const was = known.slice(), old = level.slice(), oc = cloud.slice(); for (let id = n + 1; id < N - n - 1; id++) if (ok[id] === WALL && !was[id]) { let a = 0, b = 0, k = 0; for (const e of [1, -1, n, -n, n + 1, n - 1, -n - 1, 1 - n]) if (was[id + e]) { a += old[id + e] - R[id + e]; b += oc[id + e]; k++; } if (k) { level[id] = R[id] + a / k; cloud[id] = b / k; known[id] = 1; } } } }
    for (let q = 0; q < 2; q++) { const old = cloud.slice(); for (let id = n; id < N - n; id++) if (h[id] <= 2e-5) { let a = 0, b = 0; for (const e of [1, -1, n, -n]) if (old[id + e] > 0) { a += old[id + e]; b++; } if (b) cloud[id] = a / b; } }
    films[w] = { top: M.top, level: chartOf(makeGrid(n, n, -M.half, -M.half, M.dx, level)), cloud: chartOf(makeGrid(n, n, -M.half, -M.half, M.dx, cloud)), from: M.k[0], to: M.k[1], under: s.node.relief ? s.node.fn! : null };
  }
  // what is under each ribbon: straight down until something is near
  for (const d of drips) { let y = d.at[1] - 4e-4; const floor = things[0].box[0][1]; while (y > floor) { let q = 1; for (let i = 0; i < d.from; i++) { const B = things[i].box; if (d.at[0] > B[0][0] && d.at[0] < B[1][0] && d.at[2] > B[0][2] && d.at[2] < B[1][2]) q = Math.min(q, y > B[1][1] + 1e-3 ? y - B[1][1] : things[i]._dist(d.at[0], y, d.at[2])); } if (q < 2e-4) break; y -= Math.max(2e-4, 0.7 * Math.min(q, 0.01)); } d.to = y; }
  return { films, sheets, drips, report: { ms: performance.now() - t0, steps, poured: o.volume, left: left.reverse(), soaked, lost } };
}
/** @internal a piece without its relief: what the film is measured from */
export const bare = (s: Shape): Shape => (s.node.relief ? s._with({ node: s.node.kids[0] }) : s);
export const pieces = (pile: Shape | Group | (Shape | Group)[]): Shape[] => group(Array.isArray(pile) ? pile : [pile]).items;
