// sweep-scenes.ts — run the compiled solver on scenes and look for trouble: lost contributions, blocks running out, wild speeds.
// node scripts/sweep-scenes.ts <film frames> <scene.js> ...
import { basename } from 'node:path'; import { Compiled } from '../src/sim/compiled.ts'; import { device, pipes, sceneOf } from './sweep-dev.ts';
const dev = await device(), pipe = pipes(dev);
for (const file of process.argv.slice(3)) {
  const { a, p } = sceneOf(file); if (!p) continue;
  const c = await Compiled.create(dev, p, a, pipe), t = performance.now(), F = Math.min(+process.argv[2], p.frames);
  for (let f = 0; f < F; f++) { c.frame(); if (f % 4 === 3) await dev.queue.onSubmittedWorkDone(); }
  const g = await c.sim.read(), ms = performance.now() - t; let top = 0, bad = 0, live = 0; for (let i = 0; i < p.n; i++) { if (c.sim.given.born[i] >= F * p.perFrame) continue; live++; const s = Math.hypot(...g.fields.v.subarray(i * 3, i * 3 + 3)); if (!(s < 1e3)) bad++; else top = Math.max(top, s); }
  console.log(`${basename(file).padEnd(30)} ${String(live).padStart(6)} of ${String(p.n).padStart(6)} particles, ${p.dim.join(' x ')} cells, ${p.perFrame} steps a frame: ${(ms / F).toFixed(0)} ms a frame; fastest ${top.toFixed(2)} m/s of ${p.vmax.toFixed(2)}, ${((top * p.dt) / p.h).toFixed(3)} cells a step; lost ${g.lost}, full ${g.full}, not a number ${bad}; blocks ${g.slots} of ${c.sim.cap}`);
  c.destroy();
}
process.exit();
