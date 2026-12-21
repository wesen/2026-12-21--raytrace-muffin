// sweep-profile.ts — microseconds per pass of the hand-written solver: node scripts/sweep-profile.ts <scene.js> [frame ...]
import { LiquidRun } from '../src/sim/run.ts'; import { REFRESH } from '../src/sim/liquid.ts'; import { device, pipes, profile, read, sceneOf } from './sweep-dev.ts';
const dev = await device(), { a, p } = sceneOf(process.argv[2]), at = process.argv.slice(3).map(Number), r = await LiquidRun.create(dev, p, a, pipes(dev)), R = r as any;
console.log(`features ${[...dev.features].join(' ')}; ${p.n} particles, ${p.dim.join('×')} cells, ${p.perFrame} steps/frame`);
for (const f of at.length ? at : [8, 26]) {
  let t0 = performance.now(); while (r.done < f) r.advance(); await dev.queue.onSubmittedWorkDone(); const wall = performance.now() - t0;
  const live = p.particles.reduce((s, _, i) => s + +(i % 20 === 3 && p.particles[i] < r.done * p.perFrame), 0), wg = Math.ceil(live / 64), blocks = Math.ceil(p.dim.map(x => Math.ceil(x / 4)).reduce((x, y) => x * y) / 64);
  const t = await profile(dev, 96, (go, enc, k) => {
    const d = (n: string, w: number) => go(n, c => { c.setPipeline(R.pipes[n]); c.setBindGroup(0, R.groups[n]); w < 0 ? c.dispatchWorkgroupsIndirect(R.b.ARGS, 0) : c.dispatchWorkgroups(w); });
    if (k % REFRESH === 0) { enc.copyBufferToBuffer(R.b.ZERO, 0, R.b.ARGS, 0, 16); d('mark', wg); d('collect', blocks); }
    d('splat', wg); d('push', wg); d('grid', -1); d('gather', wg); d('tick', 1);
  });
  const nb = new Uint32Array(await read(dev, R.b.ARGS))[0], per = t.splat + t.push + t.grid + t.gather + t.tick + (t.mark + t.collect) / REFRESH;
  console.log(`frame ${f}: ${live} particles, ${nb} blocks (${nb * 64} cells); wall ${(wall * 1000 / (p.perFrame * (f - (f === at[0] || !at.length && f === 8 ? 0 : (at[at.indexOf(f) - 1] ?? 8))))).toFixed(0)} µs/step since the last line`);
  console.log('  ' + Object.entries(t).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' · ') + `  → ${per.toFixed(0)} µs/step`);
}
process.exit();
