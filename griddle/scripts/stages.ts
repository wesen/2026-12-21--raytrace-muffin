// stages.ts — where the time goes: node scripts/stages.ts <scene.js> [liquid frames] [WxH]. Prints as it goes
import { readFileSync, writeFileSync } from 'node:fs'; import { load } from '../src/api/index.ts'; import { nodeEngine, png } from '../src/node.ts';
let t = performance.now(); const lap = (s: string) => { const n = performance.now(); console.log(`${s}: ${(n - t).toFixed(0)} ms`); t = performance.now(); };
const d = load('x', readFileSync(process.argv[2], 'utf8')).build({}), e = await nodeEngine(), [w, h] = (process.argv[4] ?? '320x200').split('x').map(Number); e.resize(w, h); lap('build + device');
await e.load(d); await e.idle(); lap(`load (${e.asm!.nObjects} objects, ${e.asm!.nLights} lights, ${e.asm!.shader.split('\n').length} lines)`);
e.sample(1); await e.idle(); lap('sample without liquid');
const f = +(process.argv[3] ?? 24); await e.reach(f / 24); await e.idle(); lap(`${f} liquid frames + surface`);
for (let i = 0; i < 4; i++) { e.sample(1); await e.idle(); lap(`sample ${i} with liquid`); }
await e.meter(); lap('meter'); e.restart(); for (let i = 0; i < 12; i++) { e.sample(1); await e.idle(); } lap('12 samples');
writeFileSync('out/stages.png', png(w, h, await e.pixels())); lap('denoise + png'); process.exit();
