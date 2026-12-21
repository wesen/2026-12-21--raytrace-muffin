// The surface is built only near the liquid. The texture must be the one that visiting every cell gives, whatever was shown
// before: forwards, a jump, and back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/api/index.ts';
import { assemble } from '../src/render/assemble.ts';
import { LiquidRun, plan } from '../src/sim/run.ts';
import { Surface } from '../src/sim/surface.ts';
import { device, pipes } from '../scripts/sweep-dev.ts';

const dev = await device(), pipe = pipes(dev);
async function texels(s: Surface): Promise<Uint16Array> {
  const row = Math.ceil((s.dim[0] * 8) / 256) * 256, b = dev.createBuffer({ size: row * s.dim[1] * s.dim[2], usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), e = dev.createCommandEncoder();
  e.copyTextureToBuffer({ texture: s.tex }, { buffer: b, bytesPerRow: row, rowsPerImage: s.dim[1] }, s.dim); dev.queue.submit([e.finish()]); await b.mapAsync(GPUMapMode.READ);
  const all = new Uint16Array(b.getMappedRange().slice(0)), out = new Uint16Array(s.dim[0] * s.dim[1] * s.dim[2] * 4); b.destroy(); for (let k = 0; k < s.dim[1] * s.dim[2]; k++) out.set(all.subarray((k * row) / 2, (k * row) / 2 + s.dim[0] * 4), k * s.dim[0] * 4); return out;
}
for (const [what, body, seconds] of [
  ['a stream', 's.put("floor", shape.box(cm(4), mm(6), cm(4)).at(0, 0, 0)); s.put("syrup", liquid(syrup).pour(j => j.from([0, cm(9), 0]).nozzle(mm(5)).perSecond(ml(14))).detail(mm(2.2)).within(mm(4)))', 1],
  ['a drop near the edge', 's.put("floor", shape.box(cm(5), mm(6), cm(5)).at(0, mm(-3), 0)); s.put("syrup", liquid(syrup).fill(shape.box(mm(12), mm(12), mm(12)).at(mm(17), mm(20), mm(-17)), [0.3, -0.5, 0]).detail(mm(2)).within(mm(2)))', 0.5],
] as const) test(`${what}: near the liquid only, and everywhere, give the same texture`, async t => {
  const d = load('t', `import { scene, shape, liquid, mm, cm, ml } from "griddle";\nimport { syrup } from "griddle/pantry";\nexport default scene("t", s => { ${body}; s.clock({ seconds: ${seconds} }); });`).build({}), a = assemble(d), p = plan(d, a)!, r = await LiquidRun.create(dev, p, a, pipe), all = await Surface.create(dev, p.dim, p.h, p.n, pipe, true);
  for (let i = 0; i < 10; i++) r.advance(); let inside = 0;
  for (const f of [0, 1, 9, 4, 0]) { r.show(f); all.build(r.frames[f]); const x = await texels(r.surface), y = await texels(all); let differ = 0; inside = 0; const near = 0x8000; for (let i = 0; i < x.length; i++) { differ += +(x[i] !== y[i]); if (i % 4 === 0) inside += +(y[i] >= near); } assert.equal(differ, 0, `frame ${f}: ${differ} of ${x.length} numbers differ`); assert.ok(inside > 20, 'there is liquid to see'); }
  t.diagnostic(`${p.dim.join(' x ')} solver cells, ${r.surfDim.join(' x ')} in the texture, ${inside} of them inside the liquid in frame 0`); r.destroy(); all.destroy();
});
test.after(() => setTimeout(() => process.exit(), 50));
