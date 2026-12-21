// The liquid against physics, and against the same algorithm in double precision. Run on the real GPU through Dawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/api/index.ts';
import { nodeEngine } from '../src/node.ts';
import { reference } from '../src/sim/reference.ts';
import { PER_CELL } from '../src/sim/liquid.ts';
import { LiquidRun, TUNE } from '../src/sim/run.ts';
import { Hand, readBuffer } from '../src/sim/hand.ts';

const HEAD = 'import { scene, shape, liquid, matter, mm, cm, ml } from "griddle";\nimport { syrup, water } from "griddle/pantry";\n';
const e = await nodeEngine(); e.resize(16, 16);
// SOLVER=hand runs the same checks on the solver written by hand
if (process.env.COURANT) TUNE.courant = +process.env.COURANT;
const BY = process.env.SOLVER === 'hand' ? 'hand' : 'compiled';
async function run(body: string, frames: number, by: 'compiled' | 'hand' = BY) {
  e.run?.destroy(); e.run = null; // equal scenes would otherwise keep, and continue, the previous run
  await e.load(load('t', `${HEAD}export default scene("t", s => {\n${body}\n});`).build({}));
  const pipe = (e as any).pipeline.bind(e), r = by === 'compiled' ? e.run! : await LiquidRun.create(e.dev, e.run!.plan, e.asm!, pipe, by); const start = r.plan.particles;
  for (let i = 0; i < frames; i++) r.advance();
  const P = await r.solver.read(); if (r !== e.run) r.destroy();
  return { plan: r.plan, start, P, y: (f: Float32Array, i: number) => r.plan.lo[1] + f[i * 20 + 1] * r.plan.h, solids: async () => { const h = await Hand.create(e.dev, r.plan, e.asm!, pipe), O = await readBuffer(e.dev, h.b.O); h.destroy(); return O; } };
}
const mean = (n: number, f: (i: number) => number) => { let s = 0; for (let i = 0; i < n; i++) s += f(i); return s / n; };

const DROP = 's.put("floor", shape.box(cm(4), mm(6), cm(4)).at(0, mm(-3), 0)); s.put("syrup", liquid(syrup).fill(shape.box(mm(10), mm(10), mm(10)).at(0, mm(7), 0), [0.1, -0.3, 0]).detail(mm(2)).within(mm(4))); s.clock({ seconds: 0.5 });';

test('the GPU follows the double-precision reference through an impact', async t => {
  const g = await run(DROP, 1), p = g.plan;
  const c = reference({ dim: p.dim, h: p.h, dt: p.dt, g: 9.81, rho: p.rho, mu: p.mu, c2: p.c * p.c, tension: 0.0004 * p.rho * p.c * p.c, particles: g.start, obstacle: await g.solids() }, p.perFrame);
  let worst = 0, moved = 0; for (let i = 0; i < p.n; i++) for (let k = 0; k < 3; k++) { worst = Math.max(worst, Math.abs(g.P[i * 20 + k] - c.x[i * 3 + k])); moved = Math.max(moved, Math.abs(c.x[i * 3 + k] - g.start[i * 20 + k])); }
  t.diagnostic(`${p.n} particles, ${p.perFrame} steps: moved up to ${moved.toFixed(2)} cells, differ by at most ${worst.toExponential(2)} cells`);
  assert.ok(moved > 1); assert.ok(worst < 0.02, `differs by ${worst} cells`);
});
test('two runs give the same bits', async () => {
  const a = await run(DROP, 2); const b = await run(DROP, 2);
  const x = new Uint32Array(a.P.buffer), y = new Uint32Array(b.P.buffer); let differ = 0; for (let i = 0; i < x.length; i++) differ += +(x[i] !== y[i]);
  assert.equal(differ, 0, `${differ} of ${x.length} words differ`);
});
test('a blob in the air falls as g says', async t => {
  const g = await run('s.put("floor", shape.box(cm(4), mm(6), cm(4)).at(0, 0, 0)); s.put("syrup", liquid(syrup).fill(shape.sphere(mm(9)).at(0, cm(14), 0)).detail(mm(2)).within(mm(4))); s.clock({ seconds: 0.5 });', 3), p = g.plan, N = 3 * p.perFrame;
  const fell = mean(p.n, i => g.y(g.start, i) - g.y(g.P, i)), want = (9.81 * p.dt * p.dt * N * (N + 1)) / 2;
  t.diagnostic(`fell ${(fell * 1000).toFixed(3)} mm, expected ${(want * 1000).toFixed(3)} mm`);
  assert.ok(Math.abs(fell / want - 1) < 0.002);
});
test('liquid at rest in a box keeps its volume and stays inside', async t => {
  const g = await run('s.put("box", shape.box(mm(40), mm(40), mm(40)).cut(shape.box(mm(24), mm(40), mm(24)).at(0, mm(8), 0)).at(0, mm(20), 0)); s.put("syrup", liquid(syrup).fill(shape.box(mm(24), mm(20), mm(24)).at(0, mm(18), 0)).detail(mm(2)).within(mm(4))); s.clock({ seconds: 1 });', 14), p = g.plan;
  const h = 2 * mean(p.n, i => g.y(g.P, i) - 0.008), speed = mean(p.n, i => Math.hypot(g.P[i * 20 + 4], g.P[i * 20 + 5], g.P[i * 20 + 6]));
  let out = 0; for (let i = 0; i < p.n; i++) { const x = p.lo[0] + g.P[i * 20] * p.h, z = p.lo[2] + g.P[i * 20 + 2] * p.h; if (Math.abs(x) > 0.013 || Math.abs(z) > 0.013 || g.y(g.P, i) < 0.007) out++; }
  t.diagnostic(`level ${(h * 1000).toFixed(2)} mm, expected 20 mm; ${out} of ${p.n} particles outside; mean speed ${(speed * 1000).toFixed(2)} mm/s`);
  assert.ok(Math.abs(h / 0.02 - 1) < 0.06); assert.equal(out, 0); assert.ok(speed < 0.01);
});
test('syrup runs down a wall as fast as theory says', async t => {
  // a film of thickness d has surface speed rho g d^2 / (2 mu)
  const film = async (cell: number) => {
    const g = await run(`s.put("wall", shape.box(mm(12), mm(94), mm(24)).at(mm(-6), mm(47), 0)); s.put("syrup", liquid(syrup).fill(shape.box(mm(6), mm(60), mm(14)).at(mm(3), mm(60), 0)).detail(mm(${cell})).within(mm(6))); s.clock({ seconds: 0.5 });`, 2), p = g.plan;
    let s = 0, n = 0; for (let i = 0; i < p.n; i++) { const x = p.lo[0] + g.P[i * 20] * p.h, y = g.y(g.P, i), z = p.lo[2] + g.P[i * 20 + 2] * p.h; if (x > 0.0025 && x < 0.0035 && Math.abs(z) < 0.004 && y > 0.045 && y < 0.06) { s -= g.P[i * 20 + 5]; n++; } }
    const d = 0.006, x = 0.003, tau = (4 * d * d * p.rho) / (Math.PI ** 2 * p.mu); // starting from rest, the slowest mode dies as exp(-t / tau)
    const want = ((p.rho * 9.81) / p.mu) * (d * x - (x * x) / 2 - ((16 * d * d) / Math.PI ** 3) * Math.sin(Math.PI / 4) * Math.exp(-(2 / 24) / tau)); return { ratio: s / n / want, want, n };
  };
  const a = await film(1.5), b = await film(1);
  t.diagnostic(`mid-film speed over theory (${(a.want * 1000).toFixed(0)} mm/s): ${a.ratio.toFixed(3)} with 1.5 mm cells, ${b.ratio.toFixed(3)} with 1 mm cells`);
  assert.ok(Math.abs(a.ratio - 1) < 0.2); assert.ok(Math.abs(b.ratio - 1) < 0.12);
});
test('a falling stream thins as it speeds up, and no further', async t => {
  const g = await run('s.put("floor", shape.box(cm(4), mm(6), cm(4)).at(0, 0, 0)); s.put("syrup", liquid(syrup).pour(j => j.from([0, cm(11), 0]).nozzle(mm(5)).perSecond(ml(14))).detail(mm(2.2)).within(mm(4))); s.clock({ seconds: 1 });', 5), p = g.plan, out: number[] = [];
  for (const y of [0.09, 0.07, 0.05, 0.035]) {
    let n = 0, x = 0, z = 0, xx = 0, v = 0; const at: number[] = []; for (let i = 0; i < p.n; i++) if (g.P[i * 20 + 7] > 0 && Math.abs(g.y(g.P, i) - y) < 0.004) at.push(i);
    for (const i of at) { n++; x += g.P[i * 20]; z += g.P[i * 20 + 2]; v -= g.P[i * 20 + 5]; } x /= n; z /= n; v /= n;
    for (const i of at) xx += (g.P[i * 20] - x) ** 2 + (g.P[i * 20 + 2] - z) ** 2;
    const width = 2 * Math.sqrt((2 * xx) / n) * p.h, want = Math.sqrt((4 * 14e-6) / (Math.PI * v)); out.push(width / want);
    t.diagnostic(`${y * 1000} mm up: ${v.toFixed(2)} m/s, ${(width * 1000).toFixed(2)} mm wide, continuity says ${(want * 1000).toFixed(2)} mm`);
  }
  for (const q of out) assert.ok(q > 0.7 && q < 1.35, `width is ${q.toFixed(2)} of what it should be`);
});
test('a jet delivers the volume asked for', async t => {
  const g = await run('s.put("floor", shape.box(cm(4), mm(6), cm(4)).at(0, 0, 0)); s.put("syrup", liquid(syrup).pour(j => j.from([0, cm(10), 0]).nozzle(mm(5)).perSecond(ml(12))).detail(mm(2)).within(mm(4))); s.clock({ seconds: 1 });', 0), p = g.plan;
  const got = (p.n * p.h ** 3) / PER_CELL; t.diagnostic(`${(got * 1e6).toFixed(3)} ml in 1 s, asked for 12`); assert.ok(Math.abs(got / 12e-6 - 1) < 0.002);
});
test.after(() => setTimeout(() => process.exit(), 50));
