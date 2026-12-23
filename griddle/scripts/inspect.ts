// inspect.ts — look at a simulation without tracing light: node scripts/inspect.ts <scene.js> [--t seconds] [--by speed|distance|age] [--cut x=0.01] [--surface] [--close 1.5] [--size 960x640] [--out file.png]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'; import { dirname } from 'node:path';
import { load } from '../src/api/index.ts'; import { nodeEngine, png } from '../src/node.ts';
const arg = (k: string, d: string) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; }, has = (k: string) => process.argv.includes('--' + k);
const d = load('x', readFileSync(process.argv[2], 'utf8')).build({}), e = await nodeEngine(), [w, h] = arg('size', '960x640').split('x').map(Number); e.resize(w, h); await e.load(d); if (!e.run) { console.log('this scene has no liquid'); process.exit(1); }
let t0 = performance.now(); const T = +arg('t', String(d.show)); await e.reach(T); console.log(`simulated to ${T} s in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${e.run.plan.n} particles, ${e.run.plan.dim.join(' × ')} cells of ${(e.run.plan.h * 1e3).toFixed(2)} mm`);
const c = arg('cut', ''), cut = c ? { axis: c[0] as 'x', at: +c.slice(2) } : null, zoom = +arg('close', '1');
if (cut || zoom !== 1) { // look at the cut face straight on, or closer
  const b = [e.run.plan.lo, e.run.plan.hi], mid = b[0].map((x, i) => (x + b[1][i]) / 2), far = Math.hypot(...b[0].map((x, i) => b[1][i] - x)) * 2.1 / zoom, pos = d.camera.pos, look = c ? mid : [...d.camera.look];
  if (cut) { const k = 'xyz'.indexOf(cut.axis), v = [0, 0, 0]; v[k] = far; if (k === 1) v[2] = far * 0.02; look[k] = cut.at; e.cam = { look, pos: look.map((x, i) => x + v[i]) }; } else e.cam = { look, pos: pos.map((x, i) => look[i] + (x - look[i]) / zoom) };
}
const o = { by: arg('by', 'speed') as 'speed', cut, surface: has('surface') }; t0 = performance.now(); let r = (await e.inspect(o)).report!; const first = performance.now() - t0; t0 = performance.now(); for (let i = 0; i < 5; i++) r = (await e.inspect(o)).report!;
const mm = (x: number) => (r.unit === 's' ? `${x.toFixed(2)} s` : `${(x * 1e3).toPrecision(3)} ${r.unit === 'm' ? 'mm' : 'mm/s'}`);
console.log(`${r.drawn} particles drawn, ${r.inside} of them inside solids; ${r.by}: median ${mm(r.median)}, most ${mm(r.most)}\nscale: ${r.legend.map(l => l[1]).join('  ')}\none view: ${((performance.now() - t0) / 5).toFixed(1)} ms (the first ${first.toFixed(0)} ms)`);
const out = arg('out', 'out/inspect.png'); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, png(w, h, await e.pixels({ inspect: o }))); console.log(out); process.exit();
