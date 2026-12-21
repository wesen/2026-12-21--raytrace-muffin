// sweep-schedules.ts — time schedules of the compiled solver on saved particle states (scripts/sweep-state.ts), in turn.
// node scripts/sweep-schedules.ts <state dir> <frame,frame> '<schedule json>' '<schedule json>' ...
import { readFileSync } from 'node:fs';
import { FORGET, PER_CELL } from '../src/sim/liquid.ts'; import { sweep } from '../src/sweep/front.ts'; import { MPM, MPM_STATE } from '../src/sweep/mpm.ts'; import { lower } from '../src/sweep/nest.ts'; import { Sim, solidGrid } from '../src/sweep/run.ts'; import { device, pipes, profile } from './sweep-dev.ts';
const dev = await device(), pipe = pipes(dev), dir = process.argv[2], frames = process.argv[3].split(',').map(Number), want = process.argv.slice(4).map(x => JSON.parse(x)), p = JSON.parse(readFileSync(`${dir}/plan.json`, 'utf8'));
const f32 = (f: string) => { const b = readFileSync(`${dir}/${f}.bin`); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); }, O = f32('O');
for (const f of frames) {
  // only the particles that are alive, all there from the start
  const P = f32(`P${f}`), alive: number[] = []; for (let i = 0; i < p.n; i++) if (P[i * 20 + 3] >= 0 && P[i * 20 + 3] < f * p.perFrame) alive.push(i);
  const n = alive.length, x = new Float32Array(n * 3), v = new Float32Array(n * 3), C = new Float32Array(n * 9), own = new Float32Array(n);
  alive.forEach((i, j) => { for (let k = 0; k < 3; k++) { x[j * 3 + k] = P[i * 20 + k]; v[j * 3 + k] = P[i * 20 + 4 + k]; for (let c = 0; c < 3; c++) C[j * 9 + c * 3 + k] = P[i * 20 + 8 + c * 4 + k]; } own[j] = P[i * 20 + 11]; });
  const sims: Sim[] = [];
  for (const o of want) { const s = sweep(MPM_STATE, p.h, q => MPM.step(q, { h: p.h, dt: p.dt, g: 9.81, nu: p.mu / p.rho, c2: p.c * p.c, tension: 0.0004 * p.c * p.c, forget: FORGET, limit: o.limit ?? 0.12, full: PER_CELL, dim: p.dim })); sims.push(await Sim.create(dev, pipe, lower(s), MPM_STATE, s.params, { dim: p.dim, n, init: { x, v, C, own }, born: new Uint32Array(n), solid: solidGrid(dev, p.dim, O) }, o)); }
  sims.forEach(s => s.advance(s.S.refresh * 6)); await dev.queue.onSubmittedWorkDone();
  const t = await profile(dev, 60, (go, enc, k) => sims.forEach((_, i) => { const j = (i + k) % sims.length; sims[j].cycle(enc, sims[j].S.refresh, (name, run) => go(`${j}|${name}`, run)); }), Math.max(1, Math.floor(1000 / want.reduce((q, o) => q + 8 + 3 * (o.refresh ?? 8), 0))));
  console.log(`frame ${f}: ${n} particles`); let base = 0;
  for (let i = 0; i < sims.length; i++) {
    const K = sims[i].S.refresh, my = Object.entries(t).filter(([k]) => k.startsWith(`${i}|`)).map(([k, x]) => [k.slice(2), x] as const), sum = (w: RegExp) => my.filter(([k]) => w.test(k)).reduce((q, [, x]) => q + x, 0), setup = sum(/^(begin|count|alloc|place|activate|still|first)/), step = (setup + sum(/^again/) * (K - 1) + sum(/^last/)) / K; if (!i) base = step; const g = await sims[i].read();
    console.log(`  ${JSON.stringify(want[i]).padEnd(44)} ${step.toFixed(1).padStart(6)} us a step (${(base / step).toFixed(2)}x): ${my.filter(([k]) => /^again/.test(k)).map(([k, x]) => `${k.slice(6)} ${x.toFixed(1)}`).join(', ')}; binning ${(setup / K).toFixed(1)}; lost ${g.lost}`); sims[i].destroy();
  }
}
process.exit();
