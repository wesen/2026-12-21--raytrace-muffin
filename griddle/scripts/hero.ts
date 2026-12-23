// hero.ts — a long render that shares the GPU: node scripts/hero.ts <scene.js> [--size 800x1200] [--spp 2048] [--t seconds] [--out file.png] [--turn 45] [--denoise]
// It takes the lock by itself, for one turn at a time, so start it WITHOUT lockf. After every turn the picture is saved and the
// lock is free for a moment. Stop it whenever the picture is good enough
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { load } from '../src/api/index.ts';
import { nodeEngine, png } from '../src/node.ts';
const arg = (k: string, d: string) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const file = process.argv[2], [w, h] = arg('size', '800x1200').split('x').map(Number), spp = +arg('spp', '2048'), turn = +arg('turn', '45') * 1000, out = arg('out', `out/${basename(file).replace(/\..*/, '')}-hero.png`);
/** hold the lock until the returned function is called: a child holds it for as long as its input is open */
const lock = () => new Promise<() => Promise<void>>(ok => { const c = spawn('lockf', ['-k', 'out/gpu.lock', 'sh', '-c', 'echo ours; cat > /dev/null'], { stdio: ['pipe', 'pipe', 'inherit'] }); c.stdout!.once('data', () => ok(() => new Promise(done => { c.once('exit', () => done()); c.stdin!.end(); }))); });
const d = load(basename(file), readFileSync(file, 'utf8')).build({}); let free = await lock(); const e = await nodeEngine(); e.resize(w, h); await e.load(d); await e.reach(+arg('t', String(d.show))); e.sample(2); if (!e.metered) await e.meter(); await e.idle(); e.restart(); let spent = 0;
while (e.spp < spp) {
  const t0 = performance.now(); while (e.spp < spp && performance.now() - t0 < turn) { e.sample(2); await e.idle(); } spent += performance.now() - t0;
  writeFileSync(out, png(w, h, await e.pixels({ denoise: process.argv.includes('--denoise') }))); console.log(`${out}  ${e.spp} of ${spp} samples, ${(spent / e.spp).toFixed(0)} ms each, ${(((spp - e.spp) * spent) / e.spp / 60000).toFixed(0)} min to go`);
  await free(); await new Promise(r => setTimeout(r, 1500)); if (e.spp < spp) free = await lock();
}
process.exit();
