// sweep-compare.ts — the compiled solver against the hand-written one on a scene: the same start, a film frame each in turn.
// node scripts/sweep-compare.ts <scene.js> <last frame> [schedule json]
import { LiquidRun } from '../src/sim/run.ts'; import { FORGET, PER_CELL } from '../src/sim/liquid.ts';
import { sweep } from '../src/sweep/front.ts'; import { MPM, MPM_STATE } from '../src/sweep/mpm.ts'; import { lower } from '../src/sweep/nest.ts'; import { Sim, solidGrid } from '../src/sweep/run.ts';
import { device, med, pipes, profile, read, sceneOf } from './sweep-dev.ts';
const dev = await device(), pipe = pipes(dev), { a, p } = sceneOf(process.argv[2]), last = +process.argv[3], schedule = JSON.parse(process.argv[4] ?? '{}');
const hand = await LiquidRun.create(dev, p, a, pipe), O = new Float32Array(await read(dev, (hand as any).b.O)), n = p.n;
const X = new Float32Array(n * 3), V = new Float32Array(n * 3), born = new Uint32Array(n); for (let i = 0; i < n; i++) { born[i] = p.particles[i * 20 + 3]; for (let k = 0; k < 3; k++) { X[i * 3 + k] = p.particles[i * 20 + k]; V[i * 3 + k] = p.particles[i * 20 + 4 + k]; } }
const t0 = performance.now(), s = sweep(MPM_STATE, p.h, q => MPM.step(q, { h: p.h, dt: p.dt, g: 9.81, nu: p.mu / p.rho, c2: p.c * p.c, tension: 0.0004 * p.c * p.c, forget: FORGET, limit: 0.12, full: PER_CELL, dim: p.dim })), l = lower(s), t1 = performance.now();
const sim = await Sim.create(dev, pipe, l, MPM_STATE, s.params, { dim: p.dim, n, init: { x: X, v: V }, born, solid: solidGrid(dev, p.dim, O) }, schedule);
console.log(`compiled in ${(t1 - t0).toFixed(0)} ms, shaders in ${(performance.now() - t1).toFixed(0)} ms; ${n} particles, ${p.dim.join(' x ')} cells, ${p.perFrame} steps a frame`);
const wait = () => dev.queue.onSubmittedWorkDone(), clock = async (f: () => void) => { const t = performance.now(); f(); await wait(); return performance.now() - t; };
await wait();
for (let f = 1; f <= last; f++) {
  const both = f % 2 ? [await clock(() => hand.advance()), await clock(() => sim.advance(p.perFrame))] : [await clock(() => sim.advance(p.perFrame)), await clock(() => hand.advance())].reverse();
  if (f > 4 && f % Math.ceil(last / 6) && f !== last) continue;
  const g = await sim.read(), P = new Float32Array(await read(dev, (hand as any).b.P)), d: number[] = []; let mh = [0, 0, 0], mc = [0, 0, 0], live = 0;
  for (let i = 0; i < n; i++) if (born[i] < f * p.perFrame) { live++; d.push(Math.hypot(...[0, 1, 2].map(k => g.fields.x[i * 3 + k] - P[i * 20 + k]))); for (let k = 0; k < 3; k++) { mh[k] += P[i * 20 + k]; mc[k] += g.fields.x[i * 3 + k]; } }
  d.sort((x, y) => x - y); console.log(`frame ${f}: ${live} live; hand ${both[0].toFixed(0)} ms, compiled ${both[1].toFixed(0)} ms, ${(both[0] / both[1]).toFixed(2)}x | apart: median ${med(d).toExponential(1)}, 99% ${d[Math.floor(d.length * 0.99)].toExponential(1)}, max ${d.at(-1)!.toExponential(1)} cells; centre of mass ${Math.hypot(...mh.map((x, k) => (x - mc[k]) / live)).toExponential(1)} | lost ${g.lost} full ${g.full} bins ${g.home} active ${g.active} slots ${g.slots}`);
}
// GPU time at this state: one cycle of each in turn, every dispatch in a pass of its own, medians
const H = hand as any, K = sim.S.refresh, wg = Math.ceil(sim.live / 64), nb = Math.ceil(p.dim.map(x => Math.ceil(x / 4)).reduce((x, y) => x * y) / 64);
const t = await profile(dev, 40, (go, enc, k) => {
  const one = (name: string, n: number | null) => go(`hand ${name}`, c => { c.setPipeline(H.pipes[name]); c.setBindGroup(0, H.groups[name]); n === null ? c.dispatchWorkgroupsIndirect(H.b.ARGS, 0) : c.dispatchWorkgroups(n); });
  enc.copyBufferToBuffer(H.b.ZERO, 0, H.b.ARGS, 0, 16); one('mark', wg); one('collect', nb); for (let q = 0; q < 2; q++) { one('splat', wg); one('push', wg); one('grid', null); one('gather', wg); one('tick', 1); }
  sim.cycle(enc, K, go);
}, 12);
const r1 = (x: number) => +x.toFixed(1), part = (h: boolean) => Object.fromEntries(Object.entries(t).filter(([k]) => k.startsWith('hand') === h).map(([k, v]) => [k.replace('hand ', ''), r1(v)]));
const th = part(true), tc = part(false), hs = (th.mark + th.collect) / 16 + th.splat + th.push + th.grid + th.gather + th.tick, pick = (w: string) => Object.entries(tc).filter(([k]) => k.startsWith(w)).reduce((q, [, v]) => q + v, 0);
const setup = tc.begin + tc.count + tc.alloc + tc.place + tc.activate + pick('still') + pick('first'), cs = (setup + pick('again') * (K - 1) + pick('last') + pick('born') * (K - 1) * 0.6) / K;
console.log('hand', th, `\ncompiled`, tc, `\n${sim.live} live: hand ${r1(hs)} us a step, compiled ${r1(cs)} (binning ${r1(setup / K)}): ${(hs / cs).toFixed(2)}x`);
process.exit();
