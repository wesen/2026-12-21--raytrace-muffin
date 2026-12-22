// render.ts — node scripts/render.ts <scene.js | preset id> [--size 640x400] [--spp 64] [--t seconds] [--set knob=value] [--out file.png] [--view 1] [--raw: without the denoiser] [--secs 40: stop sampling after so long]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { load, toProblem } from '../src/api/index.ts';
import { nodeEngine, png } from '../src/node.ts';
const arg = (k: string, d: string) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const file = process.argv[2], [w, h] = arg('size', '640x400').split('x').map(Number), spp = +arg('spp', '64');
const set: Record<string, any> = {}; process.argv.forEach((a, i) => { if (a === '--set') { const [k, v] = process.argv[i + 1].split('='); set[k] = v === 'true' ? true : v === 'false' ? false : isNaN(+v) ? v : +v; } });
try {
  const t0 = performance.now(), d = load(basename(file).replace(/\..*/, ''), readFileSync(file, 'utf8')).build(set), t1 = performance.now();
  const e = await nodeEngine(); e.resize(w, h); const r = await e.load(d), t2 = performance.now();
  for (const p of [...d.problems, ...e.problems]) console.log(`${p.severity}: ${p.message}${p.hint ? ` (${p.hint})` : ''}`);
  const T = +arg('t', String(d.show)); await e.reach(T); const t3 = performance.now();
  // the driver compiles a shader when it first runs: that is waited for here, or it would count as sampling
  e.sample(1); await e.idle(); const warm = performance.now(); if (!e.metered) { e.sample(1); await e.meter(); } e.restart(); const t3b = performance.now();
  const until = performance.now() + 1000 * +arg('secs', '40'); for (let i = 0; i < spp && performance.now() < until; i += 4) { e.sample(Math.min(4, spp - i)); await e.idle(); } const t4 = performance.now();
  const out = arg('out', `out/${basename(file).replace(/\..*/, '')}.png`); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, png(w, h, await e.pixels({ view: +arg('view', '0') as any, denoise: !process.argv.includes('--raw') })));
  console.log(`${out}  build ${(t1 - t0).toFixed(0)} ms · shader+load ${(t2 - t1).toFixed(0)} ms · liquid ${(t3 - t2).toFixed(0)} ms${e.run ? ` (${e.run.plan.n} particles, ${e.run.plan.dim.join('×')} cells, ${e.run.plan.perFrame} steps/frame, dt ${(e.run.plan.dt * 1e6).toFixed(0)} µs)` : ''} · first run ${(warm - t3).toFixed(0)} ms · ${e.spp} samples, ${((t4 - t3b) / e.spp).toFixed(1)} ms each · ${e.asm!.nObjects} objects, ${e.asm!.programs.length} programs, ${e.asm!.shader.split('\n').length} lines · exposure ${e.exposure.toFixed(3)}`);
} catch (x: any) { const p = toProblem(x); console.error(`${p.severity} ${p.code}${p.line ? ` at ${p.file ?? ''}:${p.line}:${p.col}` : ''}: ${p.message}${p.hint ? `\n  ${p.hint}` : ''}`); if (p.code === 'thrown') console.error(x.stack); process.exit(1); }
process.exit();
