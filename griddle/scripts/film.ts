// film.ts — look at the films drench() makes, as flat maps: node scripts/film.ts <scene.js> [--set '{"syrup":40}'] [--deep 2] [--out out/film.png]
// One column for each piece, the dish first. Above: depth (yellow is --deep mm), grey what is covered, red the edge it drips from. Below: curvature in red, slope in green
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'; import { dirname } from 'node:path';
import { load } from '../src/api/index.ts'; import { DONE } from '../src/api/drench.ts'; import { png } from '../src/node.ts'; import { viridis } from '../src/render/inspect.ts';
const arg = (k: string, d: string) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; }, deep = +arg('deep', '2') * 1e-3, out = arg('out', 'out/film.png');
load('x', readFileSync(process.argv[2], 'utf8')).build(JSON.parse(arg('set', '{}'))); const d = [...DONE.values()].at(-1); if (!d) { console.log('this scene does not call drench()'); process.exit(1); }
const M = d.sheets, k = 3, W = Math.max(...M.map(m => m.n)) * k, w = W * M.length, h = W * 2, px = new Uint8Array(w * h * 4).fill(255);
M.forEach((m, q) => { for (let j = 0; j < m.n * k; j++) for (let i = 0; i < m.n * k; i++) {
  const id = Math.floor(j / k) * m.n + Math.floor(i / k), o = m.ok[id], a = (j * w + q * W + i) * 4, b = ((j + W) * w + q * W + i) * 4;
  px.set(o === 1 ? viridis(Math.min(1, m.depth[id] / deep)).map(x => x * 255) : o === 2 ? [120, 120, 120] : o === 3 ? [255, 80, 80] : [20, 20, 20], a); px.set(o ? [128 + 127 * Math.max(-1, Math.min(1, m.bend[id] / 200)), 255 * Math.max(0, m.ny[id]), 128] : [0, 0, 0], b);
} });
const R = d.report, ml = (x: number) => (x * 1e6).toFixed(1); console.log(`${(R.ms / 1000).toFixed(1)} s, ${R.steps} steps; poured ${ml(R.poured)} ml; left, dish first: ${R.left.map(ml).join(' + ')}; soaked in ${ml(R.soaked)}; missed the dish ${ml(R.lost)}; ${d.drips.length} drops hanging`);
mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, png(w, h, px)); console.log(out); process.exit();
