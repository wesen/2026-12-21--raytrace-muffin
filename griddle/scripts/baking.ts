// baking.ts — does baking shapes pay, and does the picture stay the same? Interleaved in one process: node scripts/baking.ts <scene.js>
import { readFileSync } from 'node:fs'; import { load } from '../src/api/index.ts'; import { nodeEngine } from '../src/node.ts';
const d = load('x', readFileSync(process.argv[2], 'utf8')).build({}), e = await nodeEngine(); e.resize(400, 300); d.liquids.length = 0;
let t = performance.now(); await e.load(d); await e.idle(); console.log(`load ${(performance.now() - t).toFixed(0)} ms; ${e.bakeInfo}`);
const on = e.asm!.objects, off = on.slice(0), F = new Float32Array(off); for (let i = 0; i < e.asm!.nObjects; i++) F[i * 40 + 35] = 0;
const T: number[][] = [[], []], pic: Float32Array[] = [];
for (let k = 0; k < 7; k++) for (const w of [0, 1]) { e.dev.queue.writeBuffer((e as any).b.objs, 0, w ? on : off); e.restart(); await e.idle(); t = performance.now(); e.sample(8); await e.idle(); T[w].push((performance.now() - t) / 8); if (k === 6) pic[w] = await e.read('acc'); }
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]; let s = 0, q = 0; for (let i = 0; i < pic[0].length; i += 4) { s += pic[0][i + 1]; q += pic[1][i + 1]; }
console.log(`computed ${med(T[0]).toFixed(1)} ms/sample, baked ${med(T[1]).toFixed(1)} ms/sample: ${(med(T[0]) / med(T[1])).toFixed(2)}x; mean brightness differs by ${((q / s - 1) * 100).toFixed(2)}%`); process.exit();
