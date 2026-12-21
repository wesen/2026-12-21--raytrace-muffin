// The sweep compiler: the solver written once in src/sweep/mpm.ts, compiled for the CPU and the GPU, against the
// reference written by hand from the equations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lower } from '../src/sweep/nest.ts';
import type { Options } from '../src/sweep/nest.ts';
import { Cpu } from '../src/sweep/cpu.ts';
import { mpm } from '../src/sweep/mpm.ts';
import { reference } from '../src/sim/reference.ts';
import { rng } from '../src/api/random.ts';
import { Sim, solidGrid } from '../src/sweep/run.ts';
import type { Schedule } from '../src/sweep/wgsl.ts';
import { device, pipes } from '../scripts/sweep-dev.ts';

// a small block of syrup thrown at a floor, off the axes, so that every term of the equations matters
const dim: [number, number, number] = [22, 20, 21], h = 0.002, rho = 1330, mu = 0.8, c = 6, dt = 9e-5, solid = new Float32Array(dim[0] * dim[1] * dim[2]);
for (let z = 0; z < dim[2]; z++) for (let y = 0; y < dim[1]; y++) for (let x = 0; x < dim[0]; x++) solid[(z * dim[1] + y) * dim[0] + x] = Math.min((y + 0.5 - 5.3) * h, Math.hypot(x - 14, y - 6, z - 11) * h - 0.004);
const r = rng(3), rows: number[] = []; for (let x = 0; x < 9; x++) for (let y = 0; y < 8; y++) for (let z = 0; z < 8; z++) rows.push(6 + x / 2 + r.pm(0.1), 7.5 + y / 2 + r.pm(0.1), 7 + z / 2 + r.pm(0.1), 0, 0.4, -0.9, 0.2, 0, ...new Array(12).fill(0));
const particles = new Float32Array(rows), n = rows.length / 20;
const given = { h, dt, g: 9.81, nu: mu / rho, c2: c * c, tension: (0.0004 * rho * c * c) / rho, forget: 0.03, limit: 1e9, full: 8, dim };
const compile = (o: Options = {}) => { const s = mpm(given); return { s, l: lower(s, o) }; };
const STEPS = 150, want = reference({ dim, h, dt, g: 9.81, rho, mu, c2: c * c, tension: 0.0004 * rho * c * c, particles, obstacle: solid }, STEPS);

test('compiled for the CPU, the step equals the reference, with and without each rewrite', t => {
  for (const o of [{ merge: false, rotate: false }, { rotate: false }, { merge: false }, {}] as Options[]) {
    const { s, l } = compile(o), cpu = new Cpu(l, s.state, s.params, { dim, n, solid });
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { cpu.P.x[i * 3 + k] = particles[i * 20 + k]; cpu.P.v[i * 3 + k] = particles[i * 20 + 4 + k]; }
    const t0 = performance.now(); cpu.advance(STEPS); const ms = performance.now() - t0;
    let dx = 0, dv = 0, moved = 0; for (let i = 0; i < n * 3; i++) { dx = Math.max(dx, Math.abs(cpu.P.x[i] - want.x[i])); dv = Math.max(dv, Math.abs(cpu.P.v[i] - want.v[i])); moved = Math.max(moved, Math.abs(want.x[i] - particles[Math.floor(i / 3) * 20 + (i % 3)])); }
    t.diagnostic(`${JSON.stringify(o)}: ${l.first.length ? `${l.first.length} + ` : ''}${l.again.length} passes a step, ${ms.toFixed(0)} ms; moved ${moved.toFixed(2)} cells, differs by ${dx.toExponential(1)} cells and ${dv.toExponential(1)} m/s`);
    assert.ok(moved > 2); assert.ok(dx < 1e-9, `positions differ by ${dx}`); assert.ok(dv < 1e-8, `velocities differ by ${dv}`);
  }
});
const X = new Float32Array(n * 3), V = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { X[i * 3 + k] = particles[i * 20 + k]; V[i * 3 + k] = particles[i * 20 + 4 + k]; }
const dev = await device(), pipe = pipes(dev);
const gpu = async (steps: number, born = new Uint32Array(n), schedule: Partial<Schedule> = {}, limit = 0.12) => {
  const s = mpm({ ...given, limit }), sim = await Sim.create(dev, pipe, lower(s), s.state, s.params, { dim, n, init: { x: X, v: V }, born, solid: solidGrid(dev, dim, solid) }, schedule);
  sim.advance(steps); const r = await sim.read(); sim.destroy(); return r;
};
const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => { let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i])); return d; };
const words = (a: Record<string, Float32Array>, b: Record<string, Float32Array>) => { let d = 0; for (const k of Object.keys(a)) { const x = new Uint32Array(a[k].buffer), y = new Uint32Array(b[k].buffer); for (let i = 0; i < x.length; i++) d += +(x[i] !== y[i]); } return d; };

test('compiled for the GPU, the step follows the reference under every schedule, and one schedule always gives the same bits', async t => {
  const r = new Map<string, Awaited<ReturnType<typeof gpu>>>();
  for (const unroll of [0, 1, 2, 3]) for (const read of ['cache', 'direct'] as const) {
    const g = await gpu(STEPS, undefined, { unroll, read }), dx = apart(g.fields.x, want.x), dv = apart(g.fields.v, want.v); r.set(`${unroll} ${read}`, g);
    t.diagnostic(`${unroll} loops written out, ${read}: differs by ${dx.toExponential(1)} cells and ${dv.toExponential(1)} m/s`);
    assert.ok(dx < 1e-3, `positions differ by ${dx}`); assert.ok(dv < 1e-3); assert.equal(g.lost, 0); assert.equal(g.full, false);
  }
  const same = (a: string, b: { fields: Record<string, Float32Array> }) => assert.equal(words(r.get(a)!.fields, b.fields), 0);
  same('2 cache', await gpu(STEPS)); same('2 cache', await gpu(STEPS)); // the schedule the solver uses, twice
  same('2 cache', await gpu(STEPS, undefined, { group: 64 }));            // sums have no order, so neither does the work
  // equal arithmetic, other storage. (Loops written out differently are rounded differently: there only closeness holds)
  same('0 cache', r.get('0 direct')!);
});
test('particles that appear in the middle of a cycle are felt from their first step', async t => {
  // one particle in three is there at the start, the others come one by one: the unfused steps on the CPU say what is right
  const born = Uint32Array.from({ length: n }, (_, i) => (i % 3 ? Math.floor((i * 7919) % 101) : 0)), s = mpm(given), cpu = new Cpu(lower(s, { rotate: false }), s.state, s.params, { dim, n, solid, born });
  assert.throws(() => new Cpu(lower(mpm(given)), s.state, s.params, { dim, n, solid, born }), /not fused/);
  cpu.P.x.set(X); cpu.P.v.set(V); cpu.advance(STEPS); const g = await gpu(STEPS, born), dx = apart(g.fields.x, cpu.P.x);
  t.diagnostic(`differs by ${dx.toExponential(1)} cells`); assert.ok(dx < 1e-3, `positions differ by ${dx}`); assert.equal(g.lost, 0);
});
test('nothing moves further in a step than the bins allow for, and the limit is the same on both targets', async t => {
  // the block starts at 1.0 m/s; the limit here is 0.67 m/s, so every particle meets it
  const limit = 0.03, top = (limit * h) / dt, s = mpm({ ...given, limit }), cpu = new Cpu(lower(s), s.state, s.params, { dim, n, solid }); cpu.P.x.set(X); cpu.P.v.set(V); cpu.advance(STEPS);
  const early = await gpu(5, undefined, {}, limit), g = await gpu(STEPS, undefined, {}, limit), fast = (v: ArrayLike<number>) => { let m = 0; for (let i = 0; i < n; i++) m = Math.max(m, Math.hypot(v[i * 3], v[i * 3 + 1], v[i * 3 + 2])); return m; }, dx = apart(g.fields.x, cpu.P.x), slower = apart(cpu.P.x, want.x);
  t.diagnostic(`fastest after 5 steps ${fast(early.fields.v).toFixed(4)} m/s, limit ${top.toFixed(4)}; ${slower.toFixed(2)} cells from the run without a limit; the targets differ by ${dx.toExponential(1)} cells`);
  assert.ok(slower > 0.5, 'the limit did something'); assert.ok(fast(early.fields.v) > 0.95 * top, 'the block runs at the limit'); for (const v of [early.fields.v, g.fields.v, cpu.P.v]) assert.ok(fast(v) < top * 1.00001); assert.ok(dx < 1e-3, `positions differ by ${dx}`); assert.equal(g.lost, 0);
});
test('a cell fuller than the proof of the sums allows for is reported, and a normal run reports nothing', async () => {
  // the block holds about 8 particles a cell: a proof for 4 does not cover it
  for (const [occupancy, want] of [[16, null], [4, /more than 4 particles/]] as const) {
    const s = mpm({ ...given, limit: 0.12 }), sim = await Sim.create(dev, pipe, lower(s, { occupancy }), s.state, s.params, { dim, n, init: { x: X, v: V }, born: new Uint32Array(n), solid: solidGrid(dev, dim, solid) });
    sim.advance(8); const what = await sim.trouble(); sim.destroy(); if (want) assert.match(what ?? '', want); else assert.equal(what, null);
  }
});
test.after(() => setTimeout(() => process.exit(), 50));
