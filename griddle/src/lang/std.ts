// std.ts — the standard shapes, written in the kernel language. They go through the same instrumenter and front end as a
// user's lambdas; a shape verb is "inline this function on p and my numbers". The comment `lip 1` is a promise the
// compiler uses (see the `bound` op) and test/lang.test.ts checks by sampling.
import { FIELD, units } from './builtins.ts';
import { runModule } from './instrument.ts';

export const STD_SOURCE = `import { length, max, min, abs, clamp, sqrt, dot, floor, fract } from "griddle";

// distances, in metres, negative inside; k rounds the edges
export const sphere = (p, r) => length(p) - r;
export const box = (p, w, h, d, k) => {
  const q = abs(p) - [w / 2 - k, h / 2 - k, d / 2 - k];
  return length(max(q, 0)) + min(max(q.x, q.y, q.z), 0) - k;
};
export const cylinder = (p, r, h, k) => {
  const q = [length(p.xz) - r + k, abs(p.y) - h / 2 + k];
  return min(max(q.x, q.y), 0) + length(max(q, 0)) - k;
};
export const capsule = (p, r, h) => length([p.x, p.y - clamp(p.y, -h / 2, h / 2), p.z]) - r;
export const torus = (p, R, r) => length([length(p.xz) - R, p.y]) - r;
export const cone = (p, r1, r2, h, k) => {
  const q = [length(p.xz), p.y];
  const R1 = r1 - k, R2 = r2 - k, H = h / 2 - k;
  const caps = [q.x - min(q.x, q.y < 0 ? R1 : R2), abs(q.y) - H];
  const e = [R2 - R1, 2 * H];
  const t = clamp(dot([R2 - q.x, H - q.y], [-R1 + R2, 2 * H]) / dot(e, e), 0, 1);
  const side = [q.x - R2 + e.x * t, q.y - H + e.y * t];
  const inside = side.x < 0 && caps.y < 0;
  return (inside ? -1 : 1) * sqrt(min(dot(caps, caps), dot(side, side)) + 1e-18) - k;
};
// a profile [[radius, height], …] turned around the y axis, as a shell of the given thickness
export const lathe = (p, points, thick) => {
  const q = [length(p.xz), p.y];
  let best = 1e6;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    const e = [b[0] - a[0], b[1] - a[1]], w = [q.x - a[0], q.y - a[1]];
    const t = clamp(dot(w, e) / dot(e, e), 0, 1);
    best = min(best, length([w.x - e.x * t, w.y - e.y * t]));
  }
  return best - thick / 2;
};
// an n-sided prism, n fixed when the code is built
export const prism = (p, n, r, h, k) => {
  let d = abs(p.y) - h / 2 + k;
  for (let i = 0; i < n; i++) {
    const a = (i + 0.5) * 2 * Math.PI / n;
    d = max(d, p.x * Math.cos(a) + p.z * Math.sin(a) - r * Math.cos(Math.PI / n) + k);
  }
  return d - k;
};

// combining
export const blend = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k / 4; };
export const carve = (a, b, k) => { const h = max(k - abs(a + b), 0) / k; return max(a, -b) + h * h * k / 4; };
`;
export const LIP1 = new Set(['sphere', 'box', 'cylinder', 'capsule', 'torus', 'cone', 'lathe', 'prism']);
export const STD = runModule('std.js', STD_SOURCE, { griddle: { ...FIELD, ...units } }) as Record<string, Function>;
