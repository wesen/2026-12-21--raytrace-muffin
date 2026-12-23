// What a liquid can feel beyond gravity, pressure and a constant viscosity: each effect against a result known on paper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/api/index.ts';
import { assemble } from '../src/render/assemble.ts';
import { FIELD } from '../src/lang/builtins.ts';
import { runModule } from '../src/lang/instrument.ts';
import { Compiled } from '../src/sim/compiled.ts';
import { plan } from '../src/sim/run.ts';
import { SKIN } from '../src/sim/physics.ts';
import type { Physics } from '../src/sim/physics.ts';
import { device, pipes } from '../scripts/sweep-dev.ts';

const dev = await device(), pipe = pipes(dev), HEAD = 'import { scene, shape, liquid, matter, mm, cm, ml } from "griddle";\nimport { syrup } from "griddle/pantry";\n';
/** functions as a scene file would define them */
const user = (source: string) => runModule('user.js', `import { exp, max, min, clamp, length } from "griddle";\n${source}`, { griddle: FIELD }) as Record<string, Function>;
type Look = (at: { t: number; x: (i: number, k: number) => number; v: (i: number, k: number) => number; f: Float32Array; T?: Float32Array; c: Compiled }) => void;
async function run(body: string, physics: Physics, frames: number, look: Look) {
  const d = load('t', `${HEAD}export default scene("t", s => {\n${body}\n});`).build({}), a = assemble(d), p = plan(d, a, physics)!, c = await Compiled.create(dev, p, a, pipe);
  for (let f = 0; f <= frames; f++) { const P = await c.read(); look({ t: f / 24, f: P, c, x: (i, k) => p.lo[k] + P[i * 20 + k] * p.h, v: (i, k) => P[i * 20 + 4 + k], T: physics.heat ? await c.field('T') : undefined }); if (f < frames) c.frame(); }
  const n = c.sim.S; c.destroy(); return { p, n };
}
/** how open the surroundings of a particle are at a depth of i / PER cells: a step seen through the kernel twice */
const PER = 200, OPEN = (() => { const box = (a: number[]) => { const o: number[] = []; let s = 0; for (let i = 0; i < a.length; i++) { s += a[i] - (i >= PER ? a[i - PER] : 0); o.push(s / PER); } return o; }; let p = new Array(8 * PER).fill(0); p[0] = 1; for (let k = 0; k < 6; k++) p = box(p); let s = 0; const tail: number[] = []; for (let i = p.length - 1; i >= 3 * PER; i--) { s += p[i]; tail.unshift(s); } return tail; })();
const mean = (n: number, f: (i: number) => number) => { let s = 0; for (let i = 0; i < n; i++) s += f(i); return s / n; };
const BLOB = (at: string, more = '') => `s.put("floor", shape.box(cm(6), mm(4), cm(6)).at(0, mm(-2), 0)); s.put("syrup", liquid(syrup).fill(shape.sphere(mm(8)).at(${at})).detail(mm(2)).within(mm(4))${more}); s.clock({ seconds: 1 });`;

test('a force that undoes gravity leaves a blob hanging in the air', async t => {
  const { force } = user('export const force = () => [0, 9.81, 0];'); let y0 = 0, y = 0, v = 0;
  await run(BLOB('0, cm(3), 0'), { force }, 6, q => { const n = q.c.plan.n; y = mean(n, i => q.x(i, 1)); if (!q.t) y0 = y; v = Math.max(v, Math.abs(mean(n, i => q.v(i, 1)))); });
  t.diagnostic(`moved ${((y - y0) * 1e6).toFixed(2)} um in 0.25 s; without the force it would have fallen ${(0.5 * 9.81 * 0.0625 * 1000).toFixed(0)} mm`);
  assert.ok(Math.abs(y - y0) < 2e-5); assert.ok(v < 2e-4);
});
test('a force that grows with distance makes a blob swing with the period of a spring', async t => {
  // x'' = -k x from x0 at rest: x0 cos(sqrt(k) t). A captured number and a helper function, as in a scene
  const { force } = user('const k = 400, pull = x => -k * x;\nexport const force = (p, v) => [pull(p.x), 9.81 + pull(p.y - 0.03), pull(p.z)];'); let worst = 0; const rows: string[] = [];
  await run(BLOB('mm(12), cm(3), 0'), { force }, 8, q => { const x = mean(q.c.plan.n, i => q.x(i, 0)), want = 0.012 * Math.cos(20 * q.t); worst = Math.max(worst, Math.abs(x - want)); rows.push(`${(x * 1000).toFixed(2)}/${(want * 1000).toFixed(2)}`); });
  t.diagnostic(`mm off centre, found/expected: ${rows.join(' ')}`); assert.ok(worst < 0.012 * 0.03, `off by ${worst} m`);
});
test('a viscosity that follows temperature: a film runs as fast as theory says for its temperature', async t => {
  const { viscosity } = user('export const viscosity = T => 0.8 * exp((308 - T) / 20);'), ratios: number[] = [];
  for (const T of [308, 300, 318]) {
    const mu = 0.8 * Math.exp((308 - T) / 20), d = 0.006, x = 0.003, tm = 2 / 24; let ratio = 0;
    const file = load('t', `${HEAD}export default scene("t", s => { s.put("wall", shape.box(mm(12), mm(94), mm(24)).at(mm(-6), mm(47), 0)); s.put("syrup", liquid(syrup).fill(shape.box(mm(6), mm(60), mm(14)).at(mm(3), mm(60), 0)).detail(mm(1.5)).within(mm(6))); s.clock({ seconds: 0.5 }); });`).build({}), L = file.liquids[0].liquid as any, was = L.matter.flowing.viscosity; L.matter.flowing.viscosity = viscosity;
    const a = assemble(file), p = plan(file, a, { heat: { start: T, air: T, solid: T } })!; L.matter.flowing.viscosity = was; const c = await Compiled.create(dev, p, a, pipe); c.frame(); await dev.queue.onSubmittedWorkDone(); c.frame(); const P = await c.read(); c.destroy();
    let s = 0, n = 0; for (let i = 0; i < p.n; i++) { const X = p.lo[0] + P[i * 20] * p.h, y = p.lo[1] + P[i * 20 + 1] * p.h, z = p.lo[2] + P[i * 20 + 2] * p.h; if (X > 0.0025 && X < 0.0035 && Math.abs(z) < 0.004 && y > 0.04 && y < 0.06) { s -= P[i * 20 + 5]; n++; } }
    let want = d * x - (x * x) / 2; for (let k = 0; k < 8; k++) { const w = (2 * k + 1) * Math.PI; want -= ((16 * d * d) / w ** 3) * Math.sin((w * x) / (2 * d)) * Math.exp((-tm * p.mu * w * w) / (4 * d * d * p.rho)); } want *= (p.rho * 9.81) / mu;
    ratio = s / n / want; ratios.push(ratio); t.diagnostic(`${T} K, ${mu.toFixed(2)} Pa s: ${((s / n) * 1000).toFixed(0)} mm/s, theory ${(want * 1000).toFixed(0)}: ${ratio.toFixed(3)}`);
  }
  for (const r of ratios) assert.ok(Math.abs(r - 1) < 0.2, `${r}`);
});
test('heat leaves through the surface, watt for watt, whatever the cell size', async t => {
  // a box of syrup, 24 x 24 x 16 mm, with air above at first, then with walls that take heat and air that does not
  for (const cell of [2, 1.5]) for (const [what, toAir, toSolid, area] of [['air', 400, 0, 0.024 ** 2], ['walls', 0, 400, 0.024 ** 2 + 4 * 0.024 * 0.016]] as const) {
    let T0 = 0, T1 = 0, mass = 0; const seconds = 4 / 24;
    const { p } = await run(`s.put("box", shape.box(mm(40), mm(36), mm(40)).cut(shape.box(mm(24), mm(36), mm(24)).at(0, mm(8), 0)).at(0, mm(18), 0)); s.put("syrup", liquid(syrup).fill(shape.box(mm(24), mm(16), mm(24)).at(0, mm(16), 0)).detail(mm(${cell})).within(mm(4))); s.clock({ seconds: 1 });`, { heat: { start: 340, air: 300, solid: 300, toAir, toSolid, capacity: 2500 } }, 4, q => { const T = mean(q.c.plan.n, i => q.T![i]); if (!q.t) T0 = T; T1 = T; mass = (q.c.plan.n * q.c.plan.h ** 3 * q.c.plan.rho) / 8; });
    // the solver has no conduction, so the outer layer cools by itself: over its depth the loss dies off as exp(-r t)
    const lost = (T0 - T1) * mass * 2500, r = 400 / (p.rho * 2500 * SKIN * p.h), full = 400 * area * 40 * seconds; let fade = 0; for (let i = 0; i < OPEN.length; i++) fade += (1 - Math.exp(-r * OPEN[i] * seconds)) / (r * seconds) / PER / SKIN;
    t.diagnostic(`${what}, ${cell} mm cells: lost ${lost.toFixed(4)} J of ${full.toFixed(4)} J at a steady surface temperature, ${(full * fade).toFixed(4)} J with the cooling of the layer: ${(lost / full / fade).toFixed(3)}`);
    assert.ok(Math.abs(lost / full / fade - 1) < 0.15, `${lost / full / fade}`);
  }
});
test('a drop pulled long swings back at the rate surface tension sets', async t => {
  // Rayleigh: the second mode of a drop of radius R has frequency sqrt(8 s / (rho R^3)). Alone in the air, gravity undone
  const { force } = user('export const force = () => [0, 9.81, 0];'), shape = (sx: number, sy: number) => `shape.sphere(mm(9)).stretch(${sx}, ${sy}, ${sx}).at(0, cm(3), 0)`;
  const swing = async (cell: number, tension: number, stretch: [number, number]) => {
    const d = load('t', `${HEAD}export default scene("t", s => { s.put("floor", shape.box(cm(6), mm(4), cm(6)).at(0, mm(-2), 0)); s.put("drop", liquid(matter("thin").flow({ density: 1000, viscosity: 0.001 })).fill(${shape(...stretch)}).detail(mm(${cell})).within(mm(4))); s.clock({ seconds: 1 }); });`).build({}), a = assemble(d), p = plan(d, a, { force, tension })!, c = await Compiled.create(dev, p, a, pipe);
    const R = Math.cbrt((3 * p.n * p.h ** 3) / 8 / (4 * Math.PI)), w = Math.sqrt((8 * tension) / (1000 * R ** 3)), every = Math.round(((2 * Math.PI) / (w || 25) / 24) / p.dt), long: number[] = [];
    for (let k = 0; k < 30; k++) { const P = await c.read(), m = [0, 1, 2].map(q => mean(p.n, i => P[i * 20 + q])), v = [0, 1, 2].map(q => mean(p.n, i => (P[i * 20 + q] - m[q]) ** 2)); long.push(v[1] / ((v[0] + v[2]) / 2) - 1); c.sim.advance(every); }
    c.destroy(); const dt = every * p.dt;
    // fit a damped cosine around zero
    let best = { e: Infinity, w: 0, b: 0 }; for (let W = 0.4 * w; W < 1.6 * w; W += 0.005 * w) for (let b = 0; b < 1.2 * w; b += 0.02 * w) { let cc = 0, cs = 0, ss = 0, yc = 0, ys = 0, yy = 0; long.forEach((y, k) => { const q = Math.exp(-b * k * dt), C = q * Math.cos(W * k * dt), S = q * Math.sin(W * k * dt); cc += C * C; cs += C * S; ss += S * S; yc += y * C; ys += y * S; yy += y * y; }); const D = cc * ss - cs * cs, A = (yc * ss - ys * cs) / D, B = (ys * cc - yc * cs) / D, e = yy - A * yc - B * ys; if (e < best.e) best = { e, w: W, b }; }
    return { ratio: best.w / w, damping: best.b / w, long, w, R };
  };
  for (const cell of [2, 1.5]) { const q = await swing(cell, 0.072, [0.96, 1.085]); t.diagnostic(`${cell} mm cells: ${(q.R * 1000).toFixed(2)} mm drop, period ${((2 * Math.PI * 1000) / q.w / q.ratio).toFixed(0)} ms, Rayleigh ${((2 * Math.PI * 1000) / q.w).toFixed(0)} ms, frequency ratio ${q.ratio.toFixed(3)}, damping ${q.damping.toFixed(2)}; long by ${q.long.filter((_, i) => i % 4 === 0).map(x => x.toFixed(2)).join(' ')}`); assert.ok(Math.abs(q.ratio - 1) < 0.15, `${q.ratio}`); }
});
test.after(() => setTimeout(() => process.exit(), 50));
