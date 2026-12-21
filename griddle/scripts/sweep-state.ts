// sweep-state.ts — save the hand-written solver's particles and solids at some frames, so variants are timed on real states
// node scripts/sweep-state.ts <scene.js> <out dir> <frame ...>
import { mkdirSync, writeFileSync } from 'node:fs'; import { LiquidRun } from '../src/sim/run.ts'; import { device, pipes, read, sceneOf } from './sweep-dev.ts';
const dev = await device(), { a, p } = sceneOf(process.argv[2]), out = process.argv[3], r = await LiquidRun.create(dev, p, a, pipes(dev)), R = r as any; mkdirSync(out, { recursive: true });
for (const f of process.argv.slice(4).map(Number)) {
  while (r.done < f) { r.advance(); if (r.done % 4 === 0) await dev.queue.onSubmittedWorkDone(); }
  writeFileSync(`${out}/P${f}.bin`, new Uint8Array(await read(dev, R.b.P))); writeFileSync(`${out}/O.bin`, new Uint8Array(await read(dev, R.b.O)));
  const { particles, problems, ...rest } = p; writeFileSync(`${out}/plan.json`, JSON.stringify(rest)); console.log(`frame ${f} saved`);
}
process.exit();
