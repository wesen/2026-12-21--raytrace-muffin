// noise-bounds.ts — the two constants bounds.ts relies on: the largest |noise| and the largest |gradient| over every
// possible choice of corner gradients in [-1, 1]^3. For a fixed position f and direction u the quantity is linear in
// each corner's gradient, so its maximum is a sum of 1-norms; the script maximises that over a fine grid of f and u.
const s = (t: number) => t * t * t * (t * (t * 6 - 15) + 10), ds = (t: number) => 30 * t * t * (t * (t - 2) + 1);
let val = 0, lip = 0;
const dirs: number[][] = [];
for (let a = 0; a < 24; a++) for (let b = 0; b < 24; b++) { const z = 1 - (a + 0.5) / 24, p = (Math.PI * 2 * b) / 24, r = Math.sqrt(1 - z * z); dirs.push([r * Math.cos(p), r * Math.sin(p), z]); }
for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) dirs.push(d);
for (const a of [-1, 1]) for (const b of [-1, 1]) dirs.push([a, b, 1].map(x => x / Math.sqrt(3)));
const N = 20;
for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) for (let k = 0; k <= N; k++) {
  const f = [i / N, j / N, k / N], u = f.map(s), du = f.map(ds);
  const corner = Array.from({ length: 8 }, (_, c) => {
    const o = [c & 1, (c >> 1) & 1, c >> 2];
    const w = o.map((x, a) => (x ? u[a] : 1 - u[a])), dw = o.map((x, a) => (x ? du[a] : -du[a]));
    return { W: w[0] * w[1] * w[2], d: o.map((x, a) => f[a] - x), G: [dw[0] * w[1] * w[2], w[0] * dw[1] * w[2], w[0] * w[1] * dw[2]] };
  });
  val = Math.max(val, corner.reduce((t, c) => t + c.W * (Math.abs(c.d[0]) + Math.abs(c.d[1]) + Math.abs(c.d[2])), 0));
  for (const v of dirs) {
    let t = 0;
    for (const c of corner) { const g = v[0] * c.G[0] + v[1] * c.G[1] + v[2] * c.G[2]; for (let a = 0; a < 3; a++) t += Math.abs(c.W * v[a] + g * c.d[a]); }
    lip = Math.max(lip, t);
  }
}
console.log(JSON.stringify({ maxValue: +val.toFixed(4), maxGradient: +lip.toFixed(4) }));
