// The film solver against theory. It runs on the CPU
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/api/index.ts';
import { DONE, draw } from '../src/api/drench.ts';

const RHO = 1330, G = 9.81;
let scene: any = null;
function pour(things: string, o: string) {
  scene = load('t', `import { scene, shape, group, matter, mm, cm, ml, noise, length } from "griddle"; import { drench } from "griddle/pantry";
export default scene("t", s => { const clay = matter("clay").color("#888888"), dish = shape.cylinder(cm(13), cm(1), mm(1)).at(0, cm(-0.5), 0).of(clay); ${things}
  s.put("all", drench(pile, { on: dish, pour: [[0, 0]], ${o} })); });`).build({});
  return [...DONE.values()].at(-1)!;
}
const NONE = 'const pile = [];';

test('a viscous puddle spreads as Huppert found in 1982', t => {
  // R = 0.894 (rho g V^3 / 3 mu)^(1/8) t^(1/8), without surface tension or a contact angle
  // (6 ml, because the solver slows what is deeper than 1.6 mm, and a larger puddle starts deeper than that)
  const V = 6e-6, mu = 1, radius = (T: number) => { const { sheets: [s] } = pour(NONE, `volume: ${V}, viscosity: ${mu}, seconds: ${T}, pouring: ${T / 1000}, tension: 0, angle: 0, soak: 0`); let a = 0; for (let i = 0; i < s.n ** 2; i++) if (s.depth[i] > 6e-5) a += s.dx ** 2; return Math.sqrt(a / Math.PI); };
  const theory = (T: number) => 0.894 * ((RHO * G * V ** 3) / (3 * mu)) ** (1 / 8) * T ** (1 / 8), T = [60, 240], R = T.map(radius);
  t.diagnostic(T.map((x, i) => `${x} s: ${(R[i] * 1e3).toFixed(1)} mm, theory ${(theory(x) * 1e3).toFixed(1)}`).join('; '));
  T.forEach((x, i) => assert.ok(Math.abs(R[i] - theory(x)) < 2.2e-3, // one cell of the dish: the radius is counted in cells
    `${R[i]} against ${theory(x)}`)); assert.ok(Math.abs(Math.log(R[1] / R[0]) / Math.log(4) - 1 / 8) < 0.02);
});
test('a puddle at rest is as deep as its contact angle says', t => {
  // 2 sqrt(sigma / rho g) sin(theta / 2). The angle varies from place to place in the solver, as on real food, so the match is rough
  const sigma = 0.05, angle = 40, deep = (V: number) => { const { sheets: [s] } = pour(NONE, `volume: ${V}, viscosity: 0.1, seconds: 40, pouring: 5, tension: ${sigma}, angle: ${angle}, soak: 0`); const h = Array.from(s.depth).filter(x => x > 2e-4).sort((a, b) => a - b); return h[Math.floor(h.length * 0.6)]; };
  const want = 2 * Math.sqrt(sigma / (RHO * G)) * Math.sin((angle * Math.PI) / 360), a = deep(1.2e-5), b = deep(2.4e-5); t.diagnostic(`${(a * 1e3).toFixed(2)} and ${(b * 1e3).toFixed(2)} mm, theory ${(want * 1e3).toFixed(2)} mm`);
  assert.ok(Math.abs(a / want - 1) < 0.15, String(a / want)); assert.ok(Math.abs(b / a - 1) < 0.2, 'twice the syrup makes it wider, not deeper');
});
const PILE = 'const cake = r => shape.cylinder(mm(r), mm(14), mm(5)).of(clay); const low = cake(60).on(dish), high = cake(45).on(low, mm(20)); const pile = [low, high];';
test('no syrup is made or lost, from the top cake to the dish', t => {
  const d = pour(PILE, 'volume: ml(30), seconds: 25, pour: [[mm(0), 0], [mm(30), mm(10)]]'), r = d.report, all = r.left.reduce((a, b) => a + b, 0) + r.soaked + r.lost;
  t.diagnostic(`${r.left.map(x => (x * 1e6).toFixed(2)).join(' + ')} ml, soaked ${(r.soaked * 1e6).toFixed(2)}, lost ${(r.lost * 1e6).toFixed(2)}`);
  assert.ok(Math.abs(all / 3e-5 - 1) < 2e-3, `${all}`); assert.equal(r.lost, 0); r.left.forEach((v, i) => assert.ok(v > 1e-7, `piece ${i} stayed dry`));
});
test('nothing flows uphill or through a wall: what is covered stays dry, and syrup falls from the rim only', () => {
  const d = [...DONE.values()].at(-1)!; for (const s of d.sheets) for (let i = 0; i < s.n ** 2; i++) { assert.ok(s.depth[i] >= 0 && s.depth[i] < 0.012, `${s.depth[i]}`); if (s.ok[i] !== 1) assert.equal(s.depth[i], 0); }
});
test('the surface that is drawn is the film that was solved', t => {
  const T = 'volume: ml(30), seconds: 25, pour: [[mm(0), 0], [mm(30), mm(10)]]'; const d = pour(PILE, T); let worst = 0, n = 0;
  // on the top cake, away from the rim: how much higher does the wet one stand than the dry one?
  const wet = scene.solids[2], s = d.sheets[2], c = wet.pos, height = (f: (y: number) => number) => { let y = c[1] + 0.03; for (let i = 0; i < 200; i++) { const q = f(y); if (q < 1e-6) return y; y -= q * 0.9; } return NaN; };
  for (let i = 0; i < 60; i++) { const a = i * 2.4, r = 0.024 * Math.sqrt((i + 0.5) / 60), x = r * Math.cos(a), z = r * Math.sin(a), id = Math.round((z + s.half) / s.dx) * s.n + Math.round((x + s.half) / s.dx), top = height(y => wet._dist(c[0] + x, y, c[2] + z)), deep = d.films[2].level(x, z);
    if (s.depth[id] < 3e-4) continue; n++; worst = Math.max(worst, Math.abs(top - (c[1] + 0.007) - deep)); }
  t.diagnostic(`${n} places, off by at most ${(worst * 1e3).toFixed(3)} mm`); assert.ok(n > 30); assert.ok(worst < 2e-5, String(worst));
});

test('as much runs down a side as is poured, and it does not pile up there', t => {
  // Nusselt: a film that carries q per metre of width is (3 mu q / rho g)^(1/3) deep. The solver once let at most 0.9 mm of it flow, and the rest stood 11 mm deep
  const d = pour('const pile = [shape.cylinder(mm(40), mm(24), mm(4)).at(0, mm(12), 0).of(clay)];', 'volume: ml(40), viscosity: 0.5, seconds: 30, pouring: 30, soak: 0, pour: [[mm(30), 0], [mm(30), mm(1)]]'), s = d.sheets[1]; let deep = 0, wide = 0;
  for (let i = 0; i < s.n ** 2; i++) if (s.ok[i] === 1 && s.ny[i] < 0.3 && s.depth[i] > 1e-4) deep = Math.max(deep, s.depth[i]);
  for (let j = 0; j < s.n; j++) { let on = false; for (let i = 0; i < s.n; i++) { const k = j * s.n + i; if (s.ok[k] === 1 && Math.abs(s.ny[k]) < 0.2 && s.depth[k] > 5e-4) on = true; } if (on) wide += s.dx; }
  const want = ((3 * 0.5 * (4e-5 / 30)) / Math.max(wide, 1e-3) / (RHO * G)) ** (1 / 3); t.diagnostic(`${(wide * 1e3).toFixed(0)} mm wide, ${(deep * 1e3).toFixed(2)} mm deep at most, theory ${(want * 1e3).toFixed(2)} mm on average`);
  assert.ok(deep < 2.4 * want, `${deep} against ${want}`);
});
test('surface tension levels short waves under a film, leaves long ones, and moves syrup without making any', t => {
  const n = 80, dx = 1.25e-3, N = n * n, left = (wave: number, deep: number) => {
    const P = new Float64Array(3 * N), nor = new Float64Array(3 * N), one = new Float64Array(N).fill(1), h = new Float64Array(N).fill(deep), ground = (x: number) => 1e-4 * Math.sin((6.2832 * x) / wave); let was = 0, is = 0, v = 0;
    for (let id = 0; id < N; id++) { P.set([(id % n) * dx, ground((id % n) * dx), Math.floor(id / n) * dx], 3 * id); nor[3 * id + 1] = 1; }
    draw({ n, ok: new Uint8Array(N).fill(1), P, nor, R: new Float64Array(N), A: new Float64Array(N).fill(dx * dx), wx: one, wz: one }, h, 5e-5);
    for (let id = 0; id < N; id++) { const i = id % n, j = Math.floor(id / n), f = Math.sin((6.2832 * i * dx) / wave); v += h[id]; if (i > 12 && i < n - 12 && j > 12 && j < n - 12) { was += f * ground(i * dx); is += f * (ground(i * dx) + h[id] - deep); } } assert.ok(Math.abs(v / (N * deep) - 1) < 1e-9, 'none is made or lost'); return is / was; };
  const [short, thin, long] = [left(7e-3, 6e-4), left(7e-3, 1.4e-4), left(40e-3, 6e-4)]; t.diagnostic(`of 7 mm waves ${(short * 100).toFixed(0)}% is left under 0.6 mm of syrup and ${(thin * 100).toFixed(0)}% under 0.14 mm; of 40 mm waves ${(long * 100).toFixed(0)}%`);
  assert.ok(Math.abs(short) < 0.05); assert.ok(thin > 0.2); assert.ok(long > 0.8);
});
test('there is no place that syrup can enter and never leave', () => {
  // a cover that rests on some of the bumps below it: between them 61 pockets stayed open, and one filled up to 14 cm
  const d = pour('const pile = [shape.field(p => 0.7 * (Math.max(length([p.x, p.z]) - mm(50), Math.abs(p.y) - mm(6)) + mm(0.8) * noise(p / mm(4))), cm(11), mm(15), cm(11)).at(0, mm(7), 0).of(clay), shape.cylinder(mm(44), mm(10), mm(2)).at(0, mm(18.8), 0).of(clay)];', 'volume: ml(1), seconds: 1, soak: 0'), s = d.sheets[1], seen = new Set<number>(); let small = 0, all = 0;
  for (let first = 0; first < s.n ** 2; first++) { if (s.ok[first] !== 1 || seen.has(first)) continue; const own = [first]; let way = false; seen.add(first); for (let q = 0; q < own.length; q++) for (const e of [1, -1, s.n, -s.n]) { const id = own[q] + e; if (s.ok[id] === 3) way = true; if (s.ok[id] === 1 && !seen.has(id)) { seen.add(id); own.push(id); } } all++; if (!way && own.length < 60) small++; }
  assert.ok(all > 0); assert.ok(s.ok.filter(x => x === 2).length > 1000, 'the cover touches'); assert.equal(small, 0);
});
