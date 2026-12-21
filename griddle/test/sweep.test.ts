// The sweep compiler: the solver written once in src/sweep/mpm.ts, compiled for the CPU and the GPU, against the
// reference written by hand from the equations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sweep } from '../src/sweep/front.ts';
import { lower } from '../src/sweep/nest.ts';
import type { Options } from '../src/sweep/nest.ts';
import { Cpu } from '../src/sweep/cpu.ts';
import { MPM, MPM_STATE } from '../src/sweep/mpm.ts';
import { reference } from '../src/sim/reference.ts';
import { rng } from '../src/api/random.ts';

// a small block of syrup thrown at a floor, off the axes, so that every term of the equations matters
const dim: [number, number, number] = [22, 20, 21], h = 0.002, rho = 1330, mu = 0.8, c = 6, dt = 9e-5, solid = new Float32Array(dim[0] * dim[1] * dim[2]);
for (let z = 0; z < dim[2]; z++) for (let y = 0; y < dim[1]; y++) for (let x = 0; x < dim[0]; x++) solid[(z * dim[1] + y) * dim[0] + x] = Math.min((y + 0.5 - 5.3) * h, Math.hypot(x - 14, y - 6, z - 11) * h - 0.004);
const r = rng(3), rows: number[] = []; for (let x = 0; x < 9; x++) for (let y = 0; y < 8; y++) for (let z = 0; z < 8; z++) rows.push(6 + x / 2 + r.pm(0.1), 7.5 + y / 2 + r.pm(0.1), 7 + z / 2 + r.pm(0.1), 0, 0.4, -0.9, 0.2, 0, ...new Array(12).fill(0));
const particles = new Float32Array(rows), n = rows.length / 20;
const given = { h, dt, g: 9.81, nu: mu / rho, c2: c * c, tension: (0.0004 * rho * c * c) / rho, forget: 0.03, limit: 1e9, full: 8, dim };
const compile = (o: Options = {}) => { const s = sweep(MPM_STATE, h, q => MPM.step(q, given)); return { s, l: lower(s, o) }; };
const STEPS = 150, want = reference({ dim, h, dt, g: 9.81, rho, mu, c2: c * c, tension: 0.0004 * rho * c * c, particles, obstacle: solid }, STEPS);

test('compiled for the CPU, the step equals the reference, with and without each rewrite', t => {
  for (const o of [{ merge: false, rotate: false }, { rotate: false }, { merge: false }, {}] as Options[]) {
    const { s, l } = compile(o), cpu = new Cpu(l, MPM_STATE, s.params, { dim, n, solid });
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { cpu.P.x[i * 3 + k] = particles[i * 20 + k]; cpu.P.v[i * 3 + k] = particles[i * 20 + 4 + k]; }
    const t0 = performance.now(); cpu.advance(STEPS); const ms = performance.now() - t0;
    let dx = 0, dv = 0, moved = 0; for (let i = 0; i < n * 3; i++) { dx = Math.max(dx, Math.abs(cpu.P.x[i] - want.x[i])); dv = Math.max(dv, Math.abs(cpu.P.v[i] - want.v[i])); moved = Math.max(moved, Math.abs(want.x[i] - particles[Math.floor(i / 3) * 20 + (i % 3)])); }
    t.diagnostic(`${JSON.stringify(o)}: ${l.first.length ? `${l.first.length} + ` : ''}${l.again.length} passes a step, ${ms.toFixed(0)} ms; moved ${moved.toFixed(2)} cells, differs by ${dx.toExponential(1)} cells and ${dv.toExponential(1)} m/s`);
    assert.ok(moved > 2); assert.ok(dx < 1e-9, `positions differ by ${dx}`); assert.ok(dv < 1e-8, `velocities differ by ${dv}`);
  }
});
test.after(() => setTimeout(() => process.exit(), 50));
