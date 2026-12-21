// reference.ts — the solver again, in plain JavaScript and double precision: the yardstick for the GPU version, and later
// for any solver a compiler produces. Slow, small and written straight from the equations; do not optimise it.
import { FORGET, PER_CELL } from './liquid.ts';
export interface RefSetup { dim: [number, number, number]; h: number; dt: number; g: number; rho: number; mu: number; c2: number; tension: number; particles: Float32Array; obstacle?: Float32Array }
export function reference(s: RefSetup, steps: number): { x: Float64Array; v: Float64Array } {
  const [X, Y, Z] = s.dim, N = X * Y * Z, n = s.particles.length / 20, ix = (a: number, b: number, c: number) => (c * Y + b) * X + a;
  const x = new Float64Array(n * 3), v = new Float64Array(n * 3), C = new Float64Array(n * 9), birth = new Float64Array(n), own = new Float64Array(n);
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) { x[i * 3 + k] = s.particles[i * 20 + k]; v[i * 3 + k] = s.particles[i * 20 + 4 + k]; } birth[i] = s.particles[i * 20 + 3]; }
  const m = new Float64Array(N), p = new Float64Array(N * 3);
  const each = (i: number, f: (cell: number, w: number, d: number[]) => void) => {
    const b = [0, 1, 2].map(k => Math.floor(x[i * 3 + k]) - 1), o = b.map((q, k) => x[i * 3 + k] - q - 0.5);
    const w = o.map(t => [0.5 * (1.5 - t) ** 2, 0.75 - (t - 1) ** 2, 0.5 * (t - 0.5) ** 2]);
    for (let a = 0; a < 3; a++) for (let q = 0; q < 3; q++) for (let c = 0; c < 3; c++) f(ix(b[0] + a, b[1] + q, b[2] + c), w[0][a] * w[1][q] * w[2][c], [(a - o[0]) * s.h, (q - o[1]) * s.h, (c - o[2]) * s.h]);
  };
  const share = (d: number) => { const t = Math.min(1.5, Math.max(-1.5, -d / s.h)), tail = (1.5 - Math.abs(t)) ** 3 / 6; return Math.abs(t) < 0.5 ? 0.5 + 0.75 * t - t ** 3 / 3 : t > 0 ? 1 - tail : tail; };
  for (let t = 0; t < steps; t++) {
    m.fill(0); p.fill(0);
    const live = (i: number) => birth[i] >= 0 && t >= birth[i];
    // C is stored by columns: C[col * 3 + row] = d v_row / d x_col
    for (let i = 0; i < n; i++) if (live(i)) each(i, (j, w, d) => { m[j] += w; for (let r = 0; r < 3; r++) p[j * 3 + r] += w * (v[i * 3 + r] + C[i * 9 + r] * d[0] + C[i * 9 + 3 + r] * d[1] + C[i * 9 + 6 + r] * d[2]); });
    for (let i = 0; i < n; i++) if (live(i)) {
      let M = 0; each(i, (j, w) => { M += w * (m[j] + PER_CELL * share(s.obstacle?.[j] ?? 1)); });
      const J = Math.max(M / PER_CELL, 1 + own[i]), pr = Math.max(s.c2 * s.rho * (J - 1), -s.tension), k = (-s.dt * 4) / (s.h * s.h) / (s.rho * Math.max(J, 0.6));
      each(i, (j, w, d) => { for (let r = 0; r < 3; r++) { let q = -pr * d[r]; for (let c = 0; c < 3; c++) q += s.mu * (C[i * 9 + c * 3 + r] + C[i * 9 + r * 3 + c]) * d[c]; p[j * 3 + r] += w * k * q; } });
    }
    for (let c = 0; c < Z; c++) for (let b = 0; b < Y; b++) for (let a = 0; a < X; a++) {
      const j = ix(a, b, c); if (m[j] <= 0) { p[j * 3] = p[j * 3 + 1] = p[j * 3 + 2] = 0; continue; }
      const u = [p[j * 3] / m[j], p[j * 3 + 1] / m[j] - s.g * s.dt, p[j * 3 + 2] / m[j]], o = s.obstacle?.[j] ?? 1;
      if (o < 0 || a < 3 || b < 3 || c < 3 || a >= X - 3 || b >= Y - 3 || c >= Z - 3) u.fill(0);
      else if (o < s.h && s.obstacle) {
        const O = s.obstacle, cl = (q: number, hi: number) => Math.min(hi - 1, Math.max(0, q));
        const g = [O[ix(cl(a + 1, X), b, c)] - O[ix(cl(a - 1, X), b, c)], O[ix(a, cl(b + 1, Y), c)] - O[ix(a, cl(b - 1, Y), c)], O[ix(a, b, cl(c + 1, Z))] - O[ix(a, b, cl(c - 1, Z))]], l = Math.max(Math.hypot(...g), 1e-9);
        const into = Math.min(0, (u[0] * g[0] + u[1] * g[1] + u[2] * g[2]) / l); for (let r = 0; r < 3; r++) u[r] -= (g[r] / l) * into;
        const drag = 1 + ((s.dt * s.mu) / s.rho) * ((1 / Math.max(o, 0.02 * s.h) - 1 / s.h) / s.h); for (let r = 0; r < 3; r++) u[r] /= drag;
      }
      p[j * 3] = u[0]; p[j * 3 + 1] = u[1]; p[j * 3 + 2] = u[2];
    }
    for (let i = 0; i < n; i++) if (live(i)) {
      const nv = [0, 0, 0], nc = new Array(9).fill(0);
      each(i, (j, w, d) => { for (let r = 0; r < 3; r++) { const q = w * p[j * 3 + r]; nv[r] += q; for (let c = 0; c < 3; c++) nc[c * 3 + r] += q * d[c]; } });
      for (let k = 0; k < 9; k++) C[i * 9 + k] = (nc[k] * 4) / (s.h * s.h);
      own[i] = Math.min(1.1, Math.max(0.9, (1 + own[i]) * (1 - s.dt * (C[i * 9] + C[i * 9 + 4] + C[i * 9 + 8])) * (1 - s.dt / FORGET) + s.dt / FORGET)) - 1;
      for (let r = 0; r < 3; r++) { v[i * 3 + r] = nv[r]; x[i * 3 + r] = Math.min(s.dim[r] - 3, Math.max(3, x[i * 3 + r] + (nv[r] * s.dt) / s.h)); }
    }
  }
  return { x, v };
}
