// simtime.ts — how long a pour takes, per film frame, for a few cell sizes: node scripts/simtime.ts <scene.js> [frames]
import { readFileSync } from 'node:fs'; import { load } from '../src/api/index.ts'; import { nodeEngine } from '../src/node.ts';
const d = load('x', readFileSync(process.argv[2], 'utf8')).build(), e = await nodeEngine(); e.resize(64, 64); await e.load(d); const r = e.run!, frames = +(process.argv[3] ?? 12);
console.log(`${r.plan.n} particles in all, ${r.plan.dim.join('×')} cells, ${r.plan.perFrame} steps/frame, dt ${(r.plan.dt * 1e6).toFixed(1)} µs, c ${r.plan.c.toFixed(1)} m/s`);
for (let i = 0; i < frames; i++) { const t = performance.now(); r.advance(); await e.idle(); const ms = performance.now() - t; if (i % 4 === 3) console.log(`frame ${i + 1}: ${ms.toFixed(0)} ms, ${((ms * 1000) / r.plan.perFrame).toFixed(0)} µs/step`); }
process.exit();
