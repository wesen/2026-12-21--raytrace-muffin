// fit-loss.ts — how much light one bounce off GGX facets loses, integrated numerically, and written to src/render/loss.ts as a table.
// The loss is 1 - E(c, a), E being the mean of G2/G1 over visible normals of white facets; a = rough². Used by oneBounce().
import { writeFileSync } from 'node:fs';
const lam = (c: number, a: number) => 0.5 * (Math.sqrt(1 + a * a * (1 / (c * c) - 1)) - 1);
export function kept(c: number, a: number, N = 160): number {
  const sx = Math.sqrt(1 - c * c); let vx = a * sx, vz = c; const k = Math.hypot(vx, vz); vx /= k; vz /= k; const lo = lam(c, a); let sum = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const ph = (2 * Math.PI * (i + 0.5)) / N, z = (1 - (j + 0.5) / N) * (1 + vz) - vz, s = Math.sqrt(Math.max(0, 1 - z * z));
    let x = (s * Math.cos(ph) + vx) * a, y = s * Math.sin(ph) * a, w = Math.max(z + vz, 0); const l = Math.hypot(x, y, w); x /= l; y /= l; w /= l;
    const wz = 2 * (sx * x + c * w) * w - c; if (wz > 1e-6) sum += (1 + lo) / (1 + lo + lam(wz, a));
  }
  return sum / (N * N);
}
const N = 16, cAt = (i: number) => Math.max(1e-3, (i / (N - 1)) ** 2), rAt = (j: number) => Math.max(0.02, j / (N - 1));
const T = Array.from({ length: N * N }, (_, k) => 1 - kept(cAt(k % N), rAt(Math.floor(k / N)) ** 2, 240));
const look = (c: number, r: number) => { const x = Math.sqrt(c) * (N - 1), y = r * (N - 1), i = Math.min(N - 2, Math.floor(x)), j = Math.min(N - 2, Math.floor(y)), u = x - i, v = y - j, t = (a: number, b: number) => T[b * N + a]; return (t(i, j) * (1 - u) + t(i + 1, j) * u) * (1 - v) + (t(i, j + 1) * (1 - u) + t(i + 1, j + 1) * u) * v; };
let worst = 0, sq = 0, old = 0, n = 0, where = ''; for (let i = 0; i < 37; i++) for (let j = 0; j < 31; j++) { const c = 0.02 + 0.98 * ((i + 0.37) / 37), r = 0.03 + 0.97 * ((j + 0.61) / 31), L = 1 - kept(c, r * r, 120), e = Math.abs(look(c, r) - L); if (e > worst) { worst = e; where = `c ${c.toFixed(2)}, rough ${r.toFixed(2)}`; } sq += e * e; old = Math.max(old, Math.abs(0.55 * r - L)); n++; }
console.log(`between the nodes: worst ${worst.toFixed(4)} (${where}), rms ${Math.sqrt(sq / n).toFixed(4)}; the old formula: worst ${old.toFixed(4)}`);
console.log('at a = 1, straight down, the loss is ln 2:', (1 - kept(1, 1)).toFixed(5), Math.LN2.toFixed(5));
const rows = Array.from({ length: N * N / 4 }, (_, k) => `vec4f(${T.slice(k * 4, k * 4 + 4).map(v => Math.max(0, v).toFixed(4)).join(', ')})`), lines = []; for (let i = 0; i < rows.length; i += 4) lines.push('  ' + rows.slice(i, i + 4).join(', ') + ',');
writeFileSync('src/render/loss.ts', `// loss.ts — written by scripts/fit-loss.ts: the share of light one bounce off rough facets loses.\n// Columns: the square root of the cosine, 0 to 1. Rows: roughness, 0 to 1.\nexport const LOSS = /* wgsl */ \`const LOSS = array<vec4f, ${rows.length}>(\n${lines.join('\n')}\n);\nfn lossAt(i: u32, j: u32) -> f32 { let k = j * ${N}u + i; return LOSS[k / 4u][k % 4u]; }\`;\n`);
