// sweep-surface.ts — time to build the surface, visiting every cell and only those near the liquid, in turn.
// node scripts/sweep-surface.ts <scene.js>:<film frame> ...
import { LiquidRun } from '../src/sim/run.ts'; import { Surface } from '../src/sim/surface.ts'; import { sceneSolid } from '../src/sim/compiled.ts'; import { device, med, pipes, profile, read, sceneOf } from './sweep-dev.ts';
const dev = await device(), pipe = pipes(dev);
for (const [file, F] of process.argv.slice(2).map(x => x.split(':')).map(([a, b]) => [a, +b] as const)) {
  const { a, p } = sceneOf(file), r = await LiquidRun.create(dev, p, a, pipe), all = await Surface.create(dev, p.dim, p.h, p.n, pipe, { dense: true, solid: cell => sceneSolid(dev, { ...p, h: cell }, a) }); for (let f = 0; f < F; f++) { r.advance(); if (f % 4 === 3) await dev.queue.onSubmittedWorkDone(); }
  r.show(F - 1); await dev.queue.onSubmittedWorkDone();
  // one compute pass for the whole build: passes that share no data overlap, so their times must not be added up. The epoch
  // goes through a queue write, so each build needs a submission of its own
  const t: Record<string, number[]> = { a: [], b: [] }; for (let k = 0; k < 40; k++) for (const [n, s] of (k % 2 ? [['a', all], ['b', r.surface]] : [['b', r.surface], ['a', all]]) as [string, Surface][]) t[n].push((await profile(dev, 1, (go, enc) => { const runs: ((c: GPUComputePassEncoder) => void)[] = []; s.encode(enc, r.frames[F - 1], (_, run) => runs.push(run)); go('all', c => runs.forEach(q => q(c))); })).all / 1000);
  const [A, B] = [med(t.a), med(t.b)], n = new Uint32Array(await read(dev, (r.surface as any).b.COUNT))[1], N = r.surfDim.map(x => Math.ceil(x / 4)).reduce((x, y) => x * y);
  console.log(`${file} frame ${F}: ${r.surfDim.join(' x ')} cells, ${((100 * n) / N).toFixed(1)}% of blocks visited; every cell ${A.toFixed(1)} ms, near the liquid ${B.toFixed(1)} ms: ${(A / B).toFixed(1)}x`); r.destroy(); all.destroy();
}
process.exit();
