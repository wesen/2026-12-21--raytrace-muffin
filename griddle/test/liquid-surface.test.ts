// Particles → the surface that is drawn. Films thinner than a cell must be as thick as they are and smooth, threads must hold
// together, drops keep their volume. And building only near the liquid must give the texture that visiting every cell gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/api/index.ts';
import { rng } from '../src/api/random.ts';
import { assemble } from '../src/render/assemble.ts';
import { sceneSolid } from '../src/sim/compiled.ts';
import { LiquidRun, plan } from '../src/sim/run.ts';
import { Surface } from '../src/sim/surface.ts';
import { device, pipes, read } from '../scripts/sweep-dev.ts';

const dev = await device(), pipe = pipes(dev), HEAD = 'import { scene, shape, liquid, mm, cm, ml } from "griddle";\nimport { syrup } from "griddle/pantry";\n';
async function texels(s: Surface): Promise<Uint16Array> {
  const row = Math.ceil((s.dim[0] * 8) / 256) * 256, b = dev.createBuffer({ size: row * s.dim[1] * s.dim[2], usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), e = dev.createCommandEncoder();
  e.copyTextureToBuffer({ texture: s.tex }, { buffer: b, bytesPerRow: row, rowsPerImage: s.dim[1] }, s.dim); dev.queue.submit([e.finish()]); await b.mapAsync(GPUMapMode.READ);
  const all = new Uint16Array(b.getMappedRange().slice(0)), out = new Uint16Array(s.dim[0] * s.dim[1] * s.dim[2] * 4); b.destroy(); for (let k = 0; k < s.dim[1] * s.dim[2]; k++) out.set(all.subarray((k * row) / 2, (k * row) / 2 + s.dim[0] * 4), k * s.dim[0] * 4); return out;
}
/** the distance at a point, both in solver cells, filtered as the tracer filters it */
async function reader(s: Surface): Promise<(x: number, y: number, z: number) => number> {
  const v = new Float16Array((await texels(s)).buffer), [X, Y] = s.dim, H = s.h * s.fine;
  return (x, y, z) => { const p = [x, y, z].map(q => q * s.fine - 0.5), i = p.map(Math.floor), t = p.map((q, k) => q - i[k]); let sum = 0; for (let c = 0; c < 8; c++) { const o = [c & 1, (c >> 1) & 1, c >> 2], q = i.map((a, k) => Math.min(s.dim[k] - 1, Math.max(0, a + o[k]))); sum += v[((q[2] * Y + q[1]) * X + q[0]) * 4] * o.reduce((m, u, k) => m * (u ? t[k] : 1 - t[k]), 1); } return sum / H; };
}
/** how far along a ray the surface is, or null */
const hit = (d: (t: number) => number, far: number): number | null => { let a = d(0); for (let t = 0.02; t <= far; t += 0.02) { const b = d(t); if (b < 0) return t - (0.02 * b) / Math.min(b - a, -1e-9); a = b; } return null; };
const stats = (x: number[]) => { const mean = x.reduce((a, b) => a + b, 0) / x.length; return { mean, rough: Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / x.length), worst: Math.max(...x.map(v => Math.abs(v - mean))) }; };
/** particles that keep apart as those of a liquid do, inside a region */
function settled(n: number, lo: number[], hi: number[], inside: (p: number[]) => boolean): number[][] {
  const r = rng(5), q: number[][] = []; while (q.length < n) { const p = lo.map((a, k) => a + r() * (hi[k] - a)); if (inside(p)) q.push(p); }
  for (let s = 0; s < 12; s++) { const g = new Map<string, number[]>(); q.forEach((p, i) => { const k = p.map(x => Math.floor(x * 2)).join(); (g.get(k) ?? g.set(k, []).get(k)!).push(i); }); q.forEach((p, i) => { const c = p.map(x => Math.floor(x * 2)), m = [0, 0, 0]; for (let k = 0; k < 27; k++) for (const j of g.get([c[0] + (k % 3) - 1, c[1] + (Math.floor(k / 3) % 3) - 1, c[2] + Math.floor(k / 9) - 1].join()) ?? []) if (j !== i) { const e = p.map((x, a) => x - q[j][a]), l = Math.hypot(...e); if (l < 0.5) e.forEach((x, a) => { m[a] += (x / Math.max(l, 1e-6)) * (0.5 - l) * 0.3; }); } const u = p.map((x, a) => x + m[a]); if (inside(u)) q[i] = u; }); }
  return q;
}
const frameOf = (q: number[][]) => { const P = new Float32Array(q.length * 4); q.forEach((p, i) => P.set([...p, 1], i * 4)); const b = dev.createBuffer({ size: P.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); dev.queue.writeBuffer(b, 0, P); return b; };
const DIM = [32, 24, 32];
/** a floor whose top is y cells up */
const floor = (y: number) => (cell: number) => ({ code: `fn solidAt(c: vec3i) -> f32 { return (f32(c.y) + 0.5) * ${cell} - ${y * 0.002}; }\n`, buffers: {} });

for (const T of [0.25, 0.5, 1]) test(`a film ${T} cells thick on a floor is that thick, flat and whole, and ends where it ends`, async t => {
  const q = settled(16 * 24 * T * 8, [4, 8, 4], [20, 8 + T, 28], p => p[0] > 4 && p[0] < 20 && p[1] >= 8 && p[1] <= 8 + T && p[2] > 4 && p[2] < 28), s = await Surface.create(dev, DIM, 0.002, q.length, pipe, { solid: floor(8) }); s.build(frameOf(q));
  const d = await reader(s), up: number[] = []; let holes = 0; for (let x = 8; x < 16; x += 0.21) for (let z = 8; z < 24; z += 0.21) { const h = hit(k => d(x, 11 - k, z), 2.99); if (h === null) holes++; else up.push(3 - h); }
  const r = stats(up); t.diagnostic(`${r.mean.toFixed(3)} cells thick, rough ${r.rough.toFixed(3)}, worst ${r.worst.toFixed(2)}, ${holes} holes`);
  assert.equal(holes, 0); assert.ok(Math.abs(r.mean - T) < 0.1, `${r.mean}`); assert.ok(r.rough < 0.08);
  for (let z = 6; z < 26; z += 0.37) for (let x = 25; x < 30; x += 0.37) assert.ok(d(x, 8, z) > 0, `a skin on the dry floor at ${x}, ${z}`); s.destroy();
});
test('a sheet that hangs under a cell away from a solid is drawn on it, as thick as it is; one further away stays where it is', async t => {
  for (const [off, on] of [[0.4, true], [0.8, true], [3, false]] as const) {
    const y = 8 + off, q = settled(16 * 24 * 0.5 * 8, [4, y, 4], [20, y + 0.5, 28], p => p[0] > 4 && p[0] < 20 && p[1] >= y && p[1] <= y + 0.5 && p[2] > 4 && p[2] < 28), s = await Surface.create(dev, DIM, 0.002, q.length, pipe, { solid: floor(8) }); s.build(frameOf(q));
    const d = await reader(s), up: number[] = []; let under = 0, n = 0; for (let x = 8; x < 16; x += 0.31) for (let z = 8; z < 24; z += 0.31) { n++; const h = hit(k => d(x, 14 - k, z), 5.95); assert.ok(h !== null, `a hole at ${x}, ${z}`); up.push(6 - h!); under += +(d(x, 8.1, z) > 0); }
    const r = stats(up); t.diagnostic(`${off} cells away: its top is ${r.mean.toFixed(3)} cells up, rough ${r.rough.toFixed(3)}, with air under ${((100 * under) / n).toFixed(0)}% of it`);
    if (on) { assert.equal(under, 0); assert.ok(Math.abs(r.mean - 0.5) < 0.1, `${r.mean}`); assert.ok(r.rough < 0.1); } else { assert.equal(under, n); assert.ok(r.mean > 3.25 && r.mean < 4, `${r.mean}`); } s.destroy();
  }
});
test('a sheet and a thin thread in the air have no holes', async t => {
  for (const [what, n, lo, hi, inside, rays] of [
    ['sheet of 0.5 cells', 24 * 24 * 4, [4, 11.75, 4], [28, 12.25, 28], (p: number[]) => Math.abs(p[1] - 12) <= 0.25 && Math.abs(p[0] - 16) < 12 && Math.abs(p[2] - 16) < 12, Array.from({ length: 4000 }, (_, i) => [8 + (i % 63) * 0.25, 8 + Math.floor(i / 63) * 0.25])],
    ['thread of 0.35 cells radius', Math.round(Math.PI * 0.35 ** 2 * 24 * 8), [15.9, 11.8, 4], [16.7, 12.6, 28], (p: number[]) => Math.hypot(p[0] - 16.3, p[1] - 12.2) <= 0.35 && p[2] > 4 && p[2] < 28, Array.from({ length: 300 }, (_, i) => [16.3, 7 + i * 0.06])],
  ] as [string, number, number[], number[], (p: number[]) => boolean, number[][]][]) {
    const q = settled(n, lo, hi, inside), s = await Surface.create(dev, DIM, 0.002, q.length, pipe); s.build(frameOf(q)); const d = await reader(s), holes = rays.filter(([x, z]) => hit(k => d(x, 15 - k, z), 6) === null).length;
    t.diagnostic(`${what}: ${holes} of ${rays.length} rays go through`); assert.equal(holes, 0); s.destroy();
  }
});
const run = async (body: string, seconds: number) => { const d = load('t', `${HEAD}export default scene("t", s => { ${body}; s.clock({ seconds: ${seconds} }); });`).build({}), a = assemble(d), p = plan(d, a)!, r = await LiquidRun.create(dev, p, a, pipe); for (let f = 0; f < p.frames; f++) { r.advance(); if (f % 4 === 3) await dev.queue.onSubmittedWorkDone(); } r.show(p.frames - 1); return { a, p, r, d: await reader(r.surface), P: new Float32Array(await read(dev, r.frames.at(-1)!)) }; };
test('a drop from the solver keeps its radius and its volume', async t => {
  for (const R of [4, 7]) {
    const { p, r, d, P } = await run(`s.put("floor", shape.box(cm(5), mm(4), cm(5)).at(0, mm(-2), 0)); s.put("drop", liquid(syrup.flow({ density: 1330, viscosity: 0.05 })).fill(shape.sphere(mm(${2 * R})).at(0, cm(2.4), 0), [0.02, 0, 0.01]).push((p, v) => [v.x * -2, 9.81 - v.y * 2, v.z * -2]).tension(0.08).detail(mm(2)).within(mm(4)))`, 0.5);
    const c = [0, 1, 2].map(k => { let s = 0; for (let i = 0; i < p.n; i++) s += P[i * 4 + k]; return s / p.n; }), want = Math.cbrt((3 * p.n) / 8 / 4 / Math.PI), out: number[] = [];
    for (let i = 0; i < 2000; i++) { const y = 1 - (2 * i + 1) / 2000, g = Math.sqrt(1 - y * y), n = [Math.cos(i * 2.399963) * g, y, Math.sin(i * 2.399963) * g], h = hit(k => d(c[0] + n[0] * (want + 2 - k), c[1] + n[1] * (want + 2 - k), c[2] + n[2] * (want + 2 - k)), want + 2); assert.ok(h !== null); out.push(want + 2 - h!); }
    const q = stats(out), volume = out.reduce((s, x) => s + x ** 3, 0) / out.length / want ** 3; t.diagnostic(`radius ${q.mean.toFixed(3)} cells, from its volume ${want.toFixed(3)}; volume ${volume.toFixed(3)}; rough ${q.rough.toFixed(3)}`);
    assert.ok(Math.abs(q.mean - want) < 0.1); assert.ok(Math.abs(volume - 1) < 0.06); assert.ok(q.rough < 0.06); r.destroy();
  }
});
test('a puddle from the solver, under a cell deep, is as thick as its particles say', async t => {
  const { p, r, d, P } = await run('s.put("dish", shape.box(mm(76), mm(20), mm(76)).cut(shape.box(mm(64), mm(20), mm(64)).at(0, mm(6), 0))); s.put("syrup", liquid(syrup.flow({ density: 1330, viscosity: 0.15 })).fill(shape.box(mm(44), mm(2), mm(44)).at(mm(-3), mm(-3), mm(2)), [0.1, 0, -0.1]).detail(mm(2)).within(mm(4)))', 2);
  const y0 = (-0.004 - p.lo[1]) / p.h, mid = p.dim[0] / 2, up: number[] = [], step: number[] = []; let holes = 0, n = 0; for (let i = 0; i < p.n; i++) n += +(Math.abs(P[i * 4] - mid) < 9 && Math.abs(P[i * 4 + 2] - mid) < 9);
  for (let x = mid - 9; x < mid + 9; x += 0.2) { let last: number | null = null; for (let z = mid - 9; z < mid + 9; z += 0.2) { const h = hit(k => d(x, y0 + 3 - k, z), 2.99); if (h === null) { holes++; last = null; continue; } up.push(3 - h); if (last !== null) step.push(Math.atan((3 - h - last) / 0.2)); last = 3 - h; } }
  const want = n / 8 / 18 ** 2, q = stats(up), tilt = (Math.sqrt(step.reduce((s, x) => s + x * x, 0) / step.length) * 180) / Math.PI; t.diagnostic(`${q.mean.toFixed(3)} cells thick, its particles say ${want.toFixed(3)}; normals are off by ${tilt.toFixed(1)} degrees; ${holes} holes`);
  assert.equal(holes, 0); assert.ok(want < 1 && Math.abs(q.mean - want) < 0.1); assert.ok(tilt < 3); r.destroy();
});
for (const [what, body, seconds] of [
  ['a stream', 's.put("floor", shape.box(cm(4), mm(6), cm(4)).at(0, 0, 0)); s.put("syrup", liquid(syrup).pour(j => j.from([0, cm(9), 0]).nozzle(mm(5)).perSecond(ml(14))).detail(mm(2.2)).within(mm(4)))', 1],
  ['a drop near the edge', 's.put("floor", shape.box(cm(5), mm(6), cm(5)).at(0, mm(-3), 0)); s.put("syrup", liquid(syrup).fill(shape.box(mm(12), mm(12), mm(12)).at(mm(17), mm(20), mm(-17)), [0.3, -0.5, 0]).detail(mm(2)).within(mm(2)))', 0.5],
] as const) test(`${what}: near the liquid only, and everywhere, give the same texture`, async t => {
  const d = load('t', `${HEAD}export default scene("t", s => { ${body}; s.clock({ seconds: ${seconds} }); });`).build({}), a = assemble(d), p = plan(d, a)!, r = await LiquidRun.create(dev, p, a, pipe), all = await Surface.create(dev, p.dim, p.h, p.n, pipe, { dense: true, solid: cell => sceneSolid(dev, { ...p, h: cell }, a) });
  for (let i = 0; i < 10; i++) r.advance(); let inside = 0;
  for (const f of [0, 1, 9, 4, 0]) { r.show(f); all.build(r.frames[f]); const x = await texels(r.surface), y = await texels(all); let differ = 0; inside = 0; for (let i = 0; i < x.length; i++) { differ += +(x[i] !== y[i]); if (i % 4 === 0) inside += +(y[i] >= 0x8000); } assert.equal(differ, 0, `frame ${f}: ${differ} of ${x.length} numbers differ`); assert.ok(inside > 20, 'there is liquid to see'); }
  t.diagnostic(`${p.dim.join(' x ')} solver cells, ${r.surfDim.join(' x ')} in the texture, ${inside} of them inside the liquid in frame 0`); r.destroy(); all.destroy();
});
test('what fill() puts inside a solid is left out', () => {
  const make = (y: number) => { const d = load('t', `${HEAD}export default scene("t", s => { s.put("block", shape.box(cm(4), cm(2), cm(4)).at(0, 0, 0)); s.put("syrup", liquid(syrup).fill(shape.box(cm(2), cm(1), cm(2)).at(0, mm(${y}), 0)).detail(mm(2)).within(mm(4))); s.clock({ seconds: 1 }); });`).build({}); return plan(d, assemble(d))!; };
  const free = make(16), half = make(10), most = make(7); assert.equal(free.problems.length, 0); assert.ok(Math.abs(half.n / free.n - 0.5) < 0.05, `${half.n} of ${free.n}`); assert.deepEqual(most.problems.map(q => q.code), ['fill-in-solid']);
  for (let i = 0; i < half.n; i++) assert.ok(half.particles[i * 20 + 1] * half.h + half.lo[1] >= 0.01 - 1e-6);
});
test.after(() => setTimeout(() => process.exit(), 50));
