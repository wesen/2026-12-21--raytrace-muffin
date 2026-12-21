// Charts: a grid of numbers that kernels read. The CPU, the GPU, the slope and the bound must all speak of one function
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/api/index.ts';
import { assemble } from '../src/render/assemble.ts';
import { cacheStats, boundsOf } from '../src/lang/program.ts';
import { chart } from '../src/lang/builtins.ts';
import { noise1, noised } from '../src/lang/ops.ts';
import { nodeEngine } from '../src/node.ts';
import { rng } from '../src/api/random.ts';

const scene = (k: number, more = '') => load('t', `import { scene, shape, chart, mm, cm } from "griddle";
export default scene("t", s => { const h = chart(cm(10), 41, (x, z) => mm(3) * Math.sin(x * ${k}) * Math.cos(z * 90)); s.put("a", shape.box(cm(12), cm(2), cm(12)).displace(p => h(p.x, p.z))); ${more} s.camera(c => c.lens(mm(50), 8).at(0, cm(20), cm(30)).look([0, 0, 0])); });`).build({});
const r = rng(3), P = Array.from({ length: 400 }, () => [r.pm(0.07), 0.01 + r.pm(0.004), r.pm(0.07)]);

test('a chart is smooth, close to what it was made from, and constant outside', () => {
  const f = (x: number, y: number) => Math.sin(3 * x) * Math.cos(2 * y), c = chart(2, 101, f); let worst = 0;
  for (let i = 0; i < 300; i++) { const x = r.pm(0.95), y = r.pm(0.95); worst = Math.max(worst, Math.abs(c(x, y) - f(x, y))); }
  assert.ok(worst < 1e-3, `off by ${worst}`); assert.equal(c(5, 0.2), c(1, 0.2)); assert.equal(c(0.3, -9), c(0.3, -1));
});
test('its slope is the slope, and its bound holds', () => {
  const s: any = scene(70).solids[0], c = s._compiled(), S = c.sdf.program, js = S.js(), g = boundsOf(c.sdf, s.box)[0]; let steep = 0;
  assert.ok(c.exact, 'the gradient was not derived');
  for (const p of P) { const d = (q: number[]) => js(q[0], q[1], q[2], c.sdf.data), e = 1e-5, G = [0, 1, 2].map(k => { const a = [...p], b = [...p]; a[k] += e; b[k] -= e; return (d(a) - d(b)) / (2 * e); }); steep = Math.max(steep, Math.hypot(...G)); }
  assert.ok(g.lip >= steep * 0.999, `bound ${g.lip} is below a slope of ${steep}`); assert.ok(Number.isFinite(g.lip) && g.lip < 3, `bound ${g.lip}`);
});
test('the GPU reads the same distance and slope, with several charts in one scene', async t => {
  const d = scene(70, 'const q = chart(cm(8), 30, (x, z) => mm(2) * Math.cos(x * 60)); s.put("b", shape.box(cm(12), cm(2), cm(12)).displace(p => q(p.x, p.z)).at(0, cm(5), 0)); s.put("c", shape.box(cm(12), cm(2), cm(12)).displace(p => h(p.x, p.z)).at(0, cm(9), 0));'), a = assemble(d), e = await nodeEngine(), dev = e.dev;
  assert.equal(a.slots.length < 41 * 41 + 30 * 30 + 200, true, 'a chart used twice lies in the buffer once');
  const buf = (x: any, u: number) => { const b = dev.createBuffer({ size: Math.max(16, x.byteLength), usage: u | GPUBufferUsage.COPY_DST }); dev.queue.writeBuffer(b, 0, x); return b; };
  const from = a.shader.indexOf('fn sdfG'), slope = a.shader.slice(from, a.shader.indexOf('fn ', from + 5)), code = `${a.field}${slope}\n@group(0) @binding(0) var<storage, read> S: array<f32>;\n@group(0) @binding(1) var<storage, read> Q: array<vec4f>;\n@group(0) @binding(2) var<storage, read_write> O: array<vec4f>;\n@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) i: vec3u) { let k = u32(Q[i.x].w) & 255u; let o = u32(Q[i.x].w) >> 8u; O[i.x] = vec4f(sdfD(k, Q[i.x].xyz, o), sdfG(k, Q[i.x].xyz, o)); }`;
  const W = new Uint32Array(a.objects), pipe = await e.pipeline(code, 'chart'), n = P.length; let worst = 0;
  for (let k = 0; k < 3; k++) {
    const s: any = d.solids[k], js = s._compiled().sdf.program.js(), pts = buf(new Float32Array(P.flatMap(p => [...p, W[k * 40 + 24] + 256 * W[k * 40 + 25]])), GPUBufferUsage.STORAGE), out = dev.createBuffer({ size: n * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }), m = dev.createBuffer({ size: n * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = dev.createCommandEncoder(), c = enc.beginComputePass(); c.setPipeline(pipe); c.setBindGroup(0, dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [buf(a.slots, GPUBufferUsage.STORAGE), pts, out].map((buffer, binding) => ({ binding, resource: { buffer } })) })); c.dispatchWorkgroups(n); c.end(); enc.copyBufferToBuffer(out, 0, m, 0, n * 16); dev.queue.submit([enc.finish()]);
    await m.mapAsync(GPUMapMode.READ); const f = new Float32Array(m.getMappedRange());
    P.forEach((p, i) => { const want = js(p[0], p[1], p[2], s._compiled().sdf.data), h = 1e-5, G = [0, 1, 2].map(q => { const u = [...p], v = [...p]; u[q] += h; v[q] -= h; return (js(u[0], u[1], u[2], s._compiled().sdf.data) - js(v[0], v[1], v[2], s._compiled().sdf.data)) / (2 * h); }); worst = Math.max(worst, Math.abs(f[i * 4] - want) * 1e3); if (i % 7 === 0) G.forEach((x, q) => { if (Math.abs(f[i * 4 + 1 + q] - x) > 0.02) worst = Math.max(worst, Math.abs(f[i * 4 + 1 + q] - x)); }); });
  }
  t.diagnostic(`largest difference ${worst.toExponential(1)}`); assert.ok(worst < 0.02, String(worst));
});
test('a chart may be written like any kernel, is computed once, and noise has one value', () => {
  const make = (k: number) => (load('t', `import { scene, shape, chart, noise, length, mm, cm } from "griddle";
export default scene("t", s => { const k = ${k}, h = chart(cm(10), 41, p => mm(k) * noise(p / cm(1) + [0, k, 0]) + 0.1 * length(p.xz)); s.about(String(h.id) + " " + h(cm(1), cm(2))); s.put("a", shape.box(cm(12), cm(2), cm(12)).displace(p => h(p.x, p.z))); });`).build({}) as any).about.split(' ').map(Number);
  const a = make(3), b = make(3), c = make(4); assert.equal(a[0], b[0], 'the same chart was computed twice'); assert.notEqual(a[0], c[0]);
  for (const [k, v] of [[3, a[1]], [4, c[1]]]) assert.ok(Math.abs(v - (k * 1e-3 * noise1(1, k, 2) + 0.1 * Math.hypot(0.01, 0.02))) < 1e-4, String(v));
  for (let i = 0; i < 2000; i++) { const p = [r.pm(50), r.pm(50), r.pm(50)]; assert.equal(noise1(p[0], p[1], p[2]), noised(p[0], p[1], p[2])[0]); }
});
test('another chart is only data', () => {
  assemble(scene(70)); cacheStats.reset(); const a = assemble(scene(70)), b = assemble(scene(40));
  assert.equal(cacheStats.misses, 0); assert.equal(a.shader, b.shader); assert.notDeepEqual(a.slots, b.slots);
});
test.after(() => setTimeout(() => process.exit(), 50));
