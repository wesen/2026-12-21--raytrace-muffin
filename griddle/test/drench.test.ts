// The film solver against theory. It runs on the CPU
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/api/index.ts';
import { DONE } from '../src/api/drench.ts';

const RHO = 1330, G = 9.81;
let scene: any = null;
function pour(things: string, o: string) {
  scene = load('t', `import { scene, shape, group, matter, mm, cm, ml, noise } from "griddle"; import { drench } from "griddle/pantry";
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
