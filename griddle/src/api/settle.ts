// settle.ts — gravity for soft, flat things. Each is treated as a thin elastic plate lying on whatever is below, and the
// whole pile is solved at once for the shape it comes to rest in.
//
// A plate's sag is a polynomial of degree 4 over its own disc: 15 numbers, which include its height and its tilt. That is
// enough for draping and drooping, and small enough that a pile of 12 is a system of 180 unknowns. The energy is
//   weight            rho g t  ∫ w
//   bending           D/2      ∫ (w_xx + w_zz)² - 2 (1 - nu)(w_xx w_zz - w_xz²),     D = E t³ / 12 (1 - nu²)
//   squeezing         k/2      ∫ overlap²      only where two things touch
// It is convex, so Newton's method with a line search finds the one minimum. The 15 numbers then bend the distance function
// (see `bent` in the pantry); they are data, so a pile that settles differently needs no new shader.
import { GroupImpl, group, surface } from './shape.ts';
import type { Group, Shape, ShapeImpl } from './shape.ts';

export const TERMS: [number, number][] = []; for (let d = 0; d <= 4; d++) for (let i = 0; i <= d; i++) TERMS.push([d - i, i]);
const N = TERMS.length, NU = 0.3, G = 9.81;
export interface Soft { density?: number; stiffness?: number; points?: number; on: Shape | Group; bend: (s: Shape, c: number[], r: number, most: number) => Shape }
export interface Settled { group: Group; report: { weight: number[]; carried: number[]; sag: number[]; steps: number } }
const pw = (x: number, n: number) => (n <= 0 ? (n === 0 ? 1 : 0) : x ** n);

export function settlePile(items: ShapeImpl[], o: Soft): Settled {
  const rho = o.density ?? 480, E = o.stiffness ?? 9000, M = items.length, below = o.on._solids() as ShapeImpl[], P = o.points ?? 96;
  const disc = items.map(s => { const b = s.box, far = Math.hypot(b[1][0] - b[0][0], b[1][2] - b[0][2]) / 2; let r = 0.002; // the farthest there is anything of it: the box may be roomy
    for (let k = 0; k < 64; k++) { const a = (k * Math.PI) / 32; for (let q = far; q > r; q -= far / 120) if (Number.isFinite(surface([s], s.pos[0] + q * Math.cos(a), s.pos[2] + q * Math.sin(a), -1))) { r = q; break; } }
    return { r: r * 1.01, c: s.pos, rot: s.rot }; });
  // a point of the pile, in the coordinates of plate i: -1 .. 1 over its disc
  const local = (i: number, x: number, z: number): [number, number] => { const { r, c, rot } = disc[i], a = x - c[0], b = z - c[2]; return [(rot[0] * a + rot[6] * b) / r, (rot[2] * a + rot[8] * b) / r]; };
  const phi = (u: number, v: number) => TERMS.map(([a, b]) => pw(u, a) * pw(v, b));
  const n = M * N, H0 = new Float64Array(n * n), f = new Float64Array(n), weight: number[] = [];
  interface Touch { upper: number; lower: number; pu: number[]; pl: number[]; gap: number; k: number }
  const touches: Touch[] = [];
  for (let i = 0; i < M; i++) {
    const { r, c } = disc[i], dA = (Math.PI * r * r) / P; let w = 0;
    for (let j = 0; j < P; j++) {
      const q = Math.sqrt((j + 0.5) / P), a = j * 2.399963, x = c[0] + r * q * Math.cos(a), z = c[2] + r * q * Math.sin(a);
      const top = surface([items[i]], x, z, -1), foot = surface([items[i]], x, z, 1); if (!Number.isFinite(top) || !Number.isFinite(foot)) continue;
      const [u, v] = local(i, x, z), t = Math.max(top - foot, 1e-3), D = (E * t ** 3) / (12 * (1 - NU * NU)), ph = phi(u, v);
      w += rho * G * t * dA; ph.forEach((y, k) => (f[i * N + k] += rho * G * t * dA * y));
      const xx = TERMS.map(([a, b]) => (a * (a - 1) * pw(u, a - 2) * pw(v, b)) / (r * r)), zz = TERMS.map(([a, b]) => (b * (b - 1) * pw(u, a) * pw(v, b - 2)) / (r * r)), xz = TERMS.map(([a, b]) => (a * b * pw(u, a - 1) * pw(v, b - 1)) / (r * r));
      for (let k = 0; k < N; k++) for (let l = 0; l < N; l++) H0[(i * N + k) * n + i * N + l] += D * dA * ((xx[k] + zz[k]) * (xx[l] + zz[l]) - (1 - NU) * (xx[k] * zz[l] + zz[k] * xx[l] - 2 * xz[k] * xz[l]));
      // what this point can land on: the plate below, or the ground
      // the highest thing under it here: in a fanned pile that need not be the piece before, and at the edge it is the dish
      let s = surface(below, x, z, -1), lower = -1; for (let j = 0; j < i; j++) { const h = surface([items[j]], x, z, -1); if (h > s) { s = h; lower = j; } }
      if (Number.isFinite(s)) touches.push({ upper: i, lower, pu: ph, pl: lower < 0 ? [] : phi(...local(lower, x, z)), gap: foot - s, k: ((lower < 0 ? 4 : 1) * E / t) * dA });
    }
    weight.push(w); for (let k = 0; k < N; k++) H0[(i * N + k) * (n + 1)] += 1e-7; // a trace of stiffness, so that a plate touching nothing still has an answer
  }
  const q = new Float64Array(n), open = (t: Touch, y: Float64Array) => { let g = t.gap; for (let k = 0; k < N; k++) g += t.pu[k] * y[t.upper * N + k] - (t.lower < 0 ? 0 : t.pl[k] * y[t.lower * N + k]); return g; };
  const energy = (y: Float64Array) => { let e = 0; for (let a = 0; a < n; a++) { let s = 0; for (let b = 0; b < n; b++) s += H0[a * n + b] * y[b]; e += 0.5 * y[a] * s + f[a] * y[a]; } for (const t of touches) { const g = open(t, y); if (g < 0) e += 0.5 * t.k * g * g; } return e; };
  let steps = 0, e = energy(q);
  for (; steps < 60; steps++) {
    const H = H0.slice(), g = f.slice();
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) g[a] += H0[a * n + b] * q[b];
    for (const t of touches) {
      const d = open(t, q); if (d >= 1e-6) continue;
      const ix: number[] = [], c: number[] = []; for (let k = 0; k < N; k++) { ix.push(t.upper * N + k); c.push(t.pu[k]); if (t.lower >= 0) { ix.push(t.lower * N + k); c.push(-t.pl[k]); } }
      for (let a = 0; a < ix.length; a++) { g[ix[a]] += t.k * d * c[a]; for (let b = 0; b < ix.length; b++) H[ix[a] * n + ix[b]] += t.k * c[a] * c[b]; }
    }
    const dq = solve(H, g, n); let s = 1, moved = false;
    // no single step may move anything far: the set of touching points changes on the way
    const far = Math.max(...Array.from(dq, Math.abs)); if (far > 0.01) s = 0.01 / far;
    for (let k = 0; k < 30; k++, s *= 0.5) { const y = q.map((v, i) => v - s * dq[i]), ey = energy(y); if (ey < e - 1e-16) { const gain = e - ey; q.set(y); e = ey; moved = gain > 1e-13 * Math.max(1e-6, Math.abs(e)); break; } }
    if (!moved) break;
  }
  // each interface should now carry exactly the weight of everything above it
  const carried = new Array(M).fill(0); for (const t of touches) { const g = open(t, q); if (g < 0) carried[t.upper] -= t.k * g; }
  const coef = items.map((_, i) => Array.from(q.subarray(i * N, i * N + N)));
  const sag = coef.map(c => { let lo = Infinity, hi = -Infinity; for (let a = 0; a < 40; a++) { const w = phi(Math.cos(a), Math.sin(a)).reduce((s, y, k) => s + y * c[k], 0); lo = Math.min(lo, w); hi = Math.max(hi, w); } return Math.max(Math.abs(c[0] - lo), Math.abs(hi - c[0])); });
  // a relief depends on x and z alone and bending moves things only up and down, so the relief may stay outermost
  const bend = (s: Shape, c: number[], r: number, m: number): Shape => (s.node.relief ? o.bend(s._with({ node: s.node.kids[0] }), c, r, m).relief(s.node.fn!) : o.bend(s, c, r, m));
  // height goes into the position; only what is left bends the shape, so that its box stays tight
  const most = coef.map(c => { let m = 0; for (let u = -1.15; u <= 1.16; u += 0.1) for (let v = -1.15; v <= 1.16; v += 0.1) if (u * u + v * v < 1.09) m = Math.max(m, Math.abs(phi(u, v).reduce((s, y, k) => s + (k ? y * c[k] : 0), 0))); return m; });
  return { group: group(items.map((s, i) => bend(s.lift(coef[i][0]), [0, ...coef[i].slice(1)], disc[i].r, 1.05 * most[i]))), report: { weight, carried, sag, steps } };
}
/** Cholesky, in place */
function solve(H: Float64Array, g: Float64Array, n: number): Float64Array {
  for (let j = 0; j < n; j++) { let d = H[j * n + j]; for (let k = 0; k < j; k++) d -= H[j * n + k] ** 2; d = Math.sqrt(Math.max(d, 1e-18)); H[j * n + j] = d; for (let i = j + 1; i < n; i++) { let s = H[i * n + j]; for (let k = 0; k < j; k++) s -= H[i * n + k] * H[j * n + k]; H[i * n + j] = s / d; } }
  const x = Float64Array.from(g);
  for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) x[i] -= H[i * n + k] * x[k]; x[i] /= H[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) x[i] -= H[k * n + i] * x[k]; x[i] /= H[i * n + i]; }
  return x;
}
void GroupImpl;
