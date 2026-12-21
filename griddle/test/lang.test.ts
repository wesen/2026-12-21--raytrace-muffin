// The kernel compiler against itself: every way of running a kernel must agree with the reference interpreter, every
// derivative with a finite difference, every bound with samples.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runModule } from '../src/lang/instrument.ts';
import { FIELD, units } from '../src/lang/builtins.ts';
import { cacheStats, compile, boundsOf, withCurvature, withGradient } from '../src/lang/program.ts';
import type { Instance } from '../src/lang/program.ts';
import { evalValue } from '../src/lang/run.ts';
import { jsFunction, wgslBody } from '../src/lang/print.ts';
import { NOISE_WGSL } from '../src/lang/ops.ts';
import { tyOf } from '../src/lang/ir.ts';
import type { Num } from '../src/lang/ir.ts';
import { LIP1, STD } from '../src/lang/std.ts';
import { rng } from '../src/api/random.ts';
import { nodeEngine } from '../src/node.ts';

const SRC = `import { fbm, noise, cells, mix, smoothstep, clamp, length, dot, min, max, abs, normalize, mm } from "griddle";
const amount = 0.4, size = 0.3, tint = [0.2, 0.5, 0.9], pts = [[0.1, 0.2], [0.4, -0.3], [0.8, 0.5]], on = true;
const wave = (q, k) => Math.sin(q.x * k) * Math.cos(q.z * k);
export const all = {
  arithmetic: p => (p.x * 3 - p.y / 1.7 + 2) * (p.z - 0.25) - -p.x,
  lanes: p => length(abs(p * [1, 2, 3]) - 0.3) + max(p.x, p.y, p.z),
  captured: p => amount * wave(p, 7) + dot(tint, p) / size,
  branches: p => { let d = p.x; if (p.y > 0.1) { d += p.y; if (p.z < 0) return d * 2; } else d = d - p.z; return d; },
  loop: p => { let best = 1e3; for (const q of pts) best = min(best, length(p.xy - q)); return best; },
  leave: p => { let s = 0; for (let i = 0; i < 6; i++) { if (s > 1) break; if (p.x > 0 && i === 2) continue; s += abs(p.y) + 0.1 * i; } return s; },
  fbm: p => fbm(p, { size, octaves: 3, seed: 2 }) * (on ? 1 : 0),
  noise: p => noise(p * 5 + 3) * noise(p.zxy * 2),
  cells: p => cells(p, { size: 0.21 }).y,
  steps: p => smoothstep(-0.4, 0.6, p.x) * mix(0.2, p.y, 0.3) + clamp(p.z, -0.2, 0.2),
  powers: p => Math.pow(abs(p.x) + 0.1, 1.7) + Math.sqrt(p.y * p.y + 0.01) + Math.exp(p.z) + Math.log(p.x * p.x + 1),
  angles: p => Math.atan2(p.z, p.x + 0.013) + Math.asin(p.y * 0.5) + Math.acos(p.x * 0.4) + Math.atan(p.z * 3) + Math.tan(p.y * 0.7),
  rounding: p => Math.floor(p.x * 5) + Math.ceil(p.y * 5) + Math.trunc(p.z * 5) + Math.sign(p.x) + (p.x * 3 - Math.floor(p.x * 3)) + (p.y * 7) % 1.5,
  unit: p => dot(normalize(p + [0, 0, 2]), [0.6, 0, 0.8]) + mm(3) * p.x,
  colour: p => mix("#c08040", tint, clamp(p.y, 0, 1)),
};`;
const K = runModule('k.js', SRC, { griddle: { ...FIELD, ...units } }).all as Record<string, Function>;
type Grad = boolean | 'curve';
const roots = (kb: any, v: any, g: Grad) => (g === 'curve' ? withCurvature(kb, v) : g ? withGradient(kb, v) : [v]);
const make = (name: string, f: Function, grad: Grad = false): Instance => compile(f, 'test' + grad, name, kb => { const v = kb.apply(f, [{ v: kb.input('p', 'v3') }], []); return roots(kb, v, grad); });
const shapes: Record<string, unknown[]> = { sphere: [0.3], box: [0.5, 0.4, 0.6, 0.05], cylinder: [0.3, 0.4, 0.05], capsule: [0.2, 0.5], torus: [0.4, 0.1], cone: [0.4, 0.2, 0.6, 0.03], lathe: [[[0, 0], [0.3, 0], [0.5, 0.2]], 0.05], prism: [5, 0.4, 0.3, 0.04] };
const shape = (name: string, grad: Grad = false): Instance => { const root = { f: STD[name], a: shapes[name], signature: () => name + JSON.stringify(shapes[name]).replace(/[\d.]+/g, '#') }; return compile(root, 'std' + grad, name, kb => { const v = kb.apply(STD[name], [{ v: kb.input('p', 'v3') }, ...shapes[name].map((host, i) => ({ host, path: ['a', i] }))], ['f']); return roots(kb, v, grad); }); };
const all: [string, (g?: Grad) => Instance][] = [...Object.keys(K).map(k => [k, (g?: Grad) => make(k, K[k], g)] as [string, (g?: Grad) => Instance]), ...Object.keys(shapes).map(k => [k, (g?: Grad) => shape(k, g)] as [string, (g?: Grad) => Instance])];
const r = rng(7), P = Array.from({ length: 512 }, () => [r.pm(1), r.pm(1), r.pm(1)]);
const interp = (i: Instance, p: number[], root = 0): number[] => { const v = evalValue(i.program.roots[root], { in: { p, n: [0, 1, 0], age: 0 }, slots: i.values }); return (Array.isArray(v) ? v : [+v]) as number[]; };

test('generated JavaScript computes what the interpreter does', () => {
  for (const [name, get] of all) { const i = get(); if (tyOf(i.program.roots[0]) !== 'f') continue; const f = jsFunction(i.program.roots[0], i.program.at); for (const p of P) { const a = interp(i, p)[0], b = f(p[0], p[1], p[2], i.data); assert.ok(Math.abs(a - b) <= 1e-5 * (1 + Math.abs(a)), `${name} at ${p}: interpreter ${a}, JavaScript ${b}`); } }
});
test('the GPU computes what the interpreter does', async t => {
  const e = await nodeEngine(), dev = e.dev; let worst = 0, where = '';
  const buf = (d: Float32Array, u = GPUBufferUsage.STORAGE) => { const b = dev.createBuffer({ size: Math.max(16, d.byteLength), usage: u | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }); dev.queue.writeBuffer(b, 0, d as any); return b; };
  const pts = buf(new Float32Array(P.flatMap(p => [...p, 0])));
  for (const [name, get] of all) {
    const i = get(), n = tyOf(i.program.roots[0]) === 'f' ? 1 : 3, c = wgslBody([i.program.roots[0]], i.program.at, { p: 'p', n: 'vec3f(0.0, 1.0, 0.0)', age: '0.0' });
    const code = `${NOISE_WGSL}\n@group(0) @binding(0) var<storage, read> PTS: array<vec4f>;\n@group(0) @binding(1) var<storage, read> S: array<f32>;\n@group(0) @binding(2) var<storage, read_write> OUT: array<vec4f>;\nfn k(p: vec3f, o: u32) -> ${n === 1 ? 'f32' : 'vec3f'} {\n${c.lines.join('\n')}\nreturn ${c.out[0]};\n}\n@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { let z = S[0]; OUT[id.x] = vec4f(k(PTS[id.x].xyz, 0u)${n === 1 ? ', 0.0, 0.0' : ''}, z); }`;
    const pipe = await e.pipeline(code, name), out = buf(new Float32Array(P.length * 4)), S = buf(new Float32Array([...i.data, 0]));
    const g = dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [pts, S, out].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const m = dev.createBuffer({ size: out.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), enc = dev.createCommandEncoder(), ps = enc.beginComputePass(); ps.setPipeline(pipe); ps.setBindGroup(0, g); ps.dispatchWorkgroups(8); ps.end(); enc.copyBufferToBuffer(out, 0, m, 0, out.size); dev.queue.submit([enc.finish()]);
    await m.mapAsync(GPUMapMode.READ); const got = new Float32Array(m.getMappedRange());
    // floor, sign and cells jump: a point within rounding of a jump may fall on either side, so a few may disagree
    let bad = 0; P.forEach((p, k) => { const want = interp(i, p); for (let c = 0; c < n; c++) { const d = Math.abs(got[k * 4 + c] - want[c]) / (1 + Math.abs(want[c])); if (d > 2e-4) bad++; else if (d > worst) { worst = d; where = name; } } });
    assert.ok(bad <= (['cells', 'rounding', 'leave'].includes(name) ? 3 : 0), `${name}: ${bad} of ${P.length} points differ`);
  }
  t.diagnostic(`${all.length} kernels, ${P.length} points each: largest relative difference ${worst.toExponential(1)} (${where})`);
});
test('gradients match finite differences', t => {
  let worst = 0, where = '';
  for (const [name, get] of all) {
    if (['colour', 'cells', 'rounding'].includes(name)) continue;
    const i = get(true); assert.equal(i.program.roots.length, 2, `${name} has no gradient`);
    let bad = 0; const e = 1e-5;
    for (const p of P) {
      const g = interp(i, p, 1), fd = (h: number) => [0, 1, 2].map(k => { const a = [...p], b = [...p]; a[k] += h; b[k] -= h; return (interp(i, a)[0] - interp(i, b)[0]) / (2 * h); }), d = fd(e), d2 = fd(e / 2);
      if (Math.hypot(...d.map((x, k) => x - d2[k])) > 1e-3 * (1 + Math.hypot(...d))) continue; // a crease
      const err = Math.hypot(...g.map((x, k) => x - d[k])) / (1 + Math.hypot(...d)); if (err > 1e-3) bad++; else if (err > worst) { worst = err; where = name; }
    }
    assert.equal(bad, 0, `${name}: ${bad} of ${P.length} gradients are wrong`);
  }
  t.diagnostic(`largest relative error ${worst.toExponential(1)} (${where})`);
});
test('the Hessian times a vector matches a difference of gradients, on the CPU and the GPU', async t => {
  let worst = 0, where = '', gpuWorst = 0; const e = await nodeEngine(), dev = e.dev, U = P.map(() => { const v = [r.pm(1), r.pm(1), r.pm(1)], l = Math.hypot(...v); return v.map(x => x / l); });
  const buf = (d: Float32Array) => { const b = dev.createBuffer({ size: Math.max(16, d.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }); dev.queue.writeBuffer(b, 0, d as any); return b; }, pts = buf(new Float32Array(P.flatMap((p, i) => [...p, 0, ...U[i], 0])));
  for (const [name, get] of all) {
    if (['colour', 'cells', 'rounding'].includes(name)) continue;
    const i = get('curve'); assert.equal(i.program.roots.length, 3, name); let bad = 0, used = 0;
    const hv = (p: number[], u: number[]) => evalValue(i.program.roots[2], { in: { p, u }, slots: i.values }) as number[], step = (p: number[], u: number[], h: number) => { const a = interp(i, p.map((x, k) => x + h * u[k]), 1), b = interp(i, p.map((x, k) => x - h * u[k]), 1); return a.map((x, k) => (x - b[k]) / (2 * h)); };
    P.forEach((p, k) => { const d = step(p, U[k], 1e-5), d2 = step(p, U[k], 5e-6), size = 1 + Math.hypot(...d); if (Math.hypot(...d.map((x, c) => x - d2[c])) > 1e-3 * size || size > 1e4) return; used++; const err = Math.hypot(...hv(p, U[k]).map((x, c) => x - d[c])) / size; if (err > 1e-3) bad++; else if (err > worst) { worst = err; where = name; } });
    assert.equal(bad, 0, `${name}: ${bad} of ${used} are wrong`); assert.ok(used > P.length / 2, `${name}: only ${used} points usable`);
    const c = wgslBody([i.program.roots[2]], i.program.at, { p: 'p', u: 'u' }), out = buf(new Float32Array(P.length * 4)), S = buf(new Float32Array([...i.data, 0]));
    const pipe = await e.pipeline(`${NOISE_WGSL}\n@group(0) @binding(0) var<storage, read> PTS: array<vec4f>;\n@group(0) @binding(1) var<storage, read> S: array<f32>;\n@group(0) @binding(2) var<storage, read_write> OUT: array<vec4f>;\nfn k(p: vec3f, u: vec3f, o: u32) -> vec3f {\n${c.lines.join('\n')}\nreturn ${c.out[0]};\n}\n@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { let z = S[0]; OUT[id.x] = vec4f(k(PTS[id.x * 2u].xyz, PTS[id.x * 2u + 1u].xyz, 0u), z); }`, name);
    const g = dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [pts, S, out].map((buffer, binding) => ({ binding, resource: { buffer } })) }), m = dev.createBuffer({ size: out.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), enc = dev.createCommandEncoder(), ps = enc.beginComputePass(); ps.setPipeline(pipe); ps.setBindGroup(0, g); ps.dispatchWorkgroups(8); ps.end(); enc.copyBufferToBuffer(out, 0, m, 0, out.size); dev.queue.submit([enc.finish()]); await m.mapAsync(GPUMapMode.READ);
    const got = new Float32Array(m.getMappedRange()), off = P.map((p, k) => { const w = hv(p, U[k]), s = 1 + Math.hypot(...w); return Math.hypot(...w.map((x, c) => x - got[k * 4 + c])) / s; }).sort((a, b) => a - b); gpuWorst = Math.max(gpuWorst, off[Math.floor(off.length * 0.98)]); assert.ok(off[Math.floor(off.length * 0.98)] < 5e-3, `${name}: the GPU differs by ${off[Math.floor(off.length * 0.98)]}`);
  }
  t.diagnostic(`largest relative error ${worst.toExponential(1)} (${where}); GPU against interpreter, 98th percentile ${gpuWorst.toExponential(1)}`);
});
test('no value leaves its bounds, and none changes faster than its Lipschitz constant', t => {
  const slack: string[] = [];
  for (const [name, get] of all) {
    const i = get(), [b] = boundsOf(i, [[-1, -1, -1], [1, 1, 1]]); let fast = 0;
    for (let k = 0; k < P.length; k++) {
      const v = interp(i, P[k]); v.forEach((x, c) => assert.ok(x >= b.lo[c] - 1e-9 && x <= b.hi[c] + 1e-9, `${name}: ${x} is outside [${b.lo[c]}, ${b.hi[c]}]`));
      const q = P[k].map(x => Math.min(1, Math.max(-1, x + r.pm(k % 2 ? 0.5 : 0.002)))), w = interp(i, q), s = Math.hypot(...v.map((x, c) => x - w[c])) / Math.hypot(...P[k].map((x, c) => x - q[c])); fast = Math.max(fast, s);
    }
    assert.ok(fast <= b.lip * (1 + 1e-6) + 1e-9, `${name}: changes at ${fast}, promised at most ${b.lip}`);
    if (LIP1.has(name)) { assert.ok(fast <= 1 + 1e-6, `${name} is not a distance: it changes at ${fast}`); slack.push(`${name} ${fast.toFixed(2)}`); }
  }
  t.diagnostic(`fastest change found in shapes that promise 1: ${slack.join(', ')}`);
});
test('a changed number is data: no compiler run, the same code', () => {
  const mod = (a: number) => runModule('n.js', `import { noise } from "griddle";\nconst a = ${a.toFixed(2)};\nexport const f = p => noise(p * a) * a + p.x / a;`, { griddle: FIELD }).f;
  const one = make('n', mod(0.25)); cacheStats.reset(); const two = make('n', mod(0.75));
  assert.equal(cacheStats.misses, 0); assert.equal(one.program.id, two.program.id); assert.notDeepEqual([...one.data], [...two.data]);
  assert.ok(Math.abs(interp(two, [0.1, 0.2, 0.3])[0] - (FIELD.noise([0.075, 0.15, 0.225]) * 0.75 + 0.1 / 0.75)) < 1e-9);
});
test('problems point at the line and column, and suggest', () => {
  const bad = (body: string) => { const f = runModule('bad.js', `import { length } from "griddle";\nexport const f = p => {\n  ${body}\n};`, { griddle: FIELD }).f; try { make('bad', f); } catch (e: any) { return e.problem ?? e; } return assert.fail(`${body} was accepted`); };
  for (const [body, code, col] of [['return lenght(p);', 'unknown-name', 10], ['return p.q;', 'no-property', 10], ['while (p.x > 0) {} return 1;', 'while', 3], ['return p.x ? 1 : 2;', 'not-a-condition', 10], ['if (p.x > 0) return 1;', 'no-return', 3]] as const) { const p = bad(body); assert.equal(p.code, code, body); assert.equal(p.line, 3, body); assert.equal(p.col, col, body); }
});
test.after(() => setTimeout(() => process.exit(), 50));
