// sweep-scatter.ts — what does adding particles onto a grid cost, by strategy? Hand-written WGSL on saved states, to choose
// the schedules the compiler should be able to produce. node scripts/sweep-scatter.ts <state dir> <frame ...>
import { readFileSync } from 'node:fs'; import { SIM } from '../src/sim/liquid.ts'; import { device, pipes, profile, read } from './sweep-dev.ts';
const dev = await device(), pipe = pipes(dev), dir = process.argv[2], plan = JSON.parse(readFileSync(`${dir}/plan.json`, 'utf8')), [X, Y, Z] = plan.dim as number[], N = X * Y * Z;
const f32 = (f: string) => { const b = readFileSync(`${dir}/${f}`); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const O = f32('O.bin'), HEAD = /* wgsl */ `
const DIM = vec3u(${X}u, ${Y}u, ${Z}u); const H: f32 = ${plan.h}; const DT: f32 = ${plan.dt}; const RHO: f32 = ${plan.rho}.0; const MU: f32 = ${plan.mu}; const C2: f32 = ${plan.c ** 2}; const TEN: f32 = ${0.0004 * plan.rho * plan.c ** 2};
const FIX: f32 = 1048576.0;
fn ix(c: vec3u) -> u32 { return (c.z * DIM.y + c.y) * DIM.x + c.x; }
struct Near { base: vec3i, f: vec3f, w: array<vec3f, 3>, }
fn near(x: vec3f) -> Near { var r: Near; r.base = vec3i(floor(x)) - 1; r.f = x - vec3f(r.base) - 0.5; let f = r.f; r.w[0] = 0.5 * (1.5 - f) * (1.5 - f); r.w[1] = 0.75 - (f - 1.0) * (f - 1.0); r.w[2] = 0.5 * (f - 0.5) * (f - 0.5); return r; }
fn spline(d: vec3f) -> f32 { let a = abs(d); let u = max(1.5 - a, vec3f(0.0)); let q = select(0.5 * u * u, 0.75 - a * a, a < vec3f(0.5)); return q.x * q.y * q.z; }
fn block(b: u32) -> vec3u { let bd = (DIM + 3u) / 4u; return vec3u(b % bd.x, (b / bd.x) % bd.y, b / (bd.x * bd.y)) * 4u; }
`;
const EACH = (s: string) => `for (var a = 0; a < 3; a++) { for (var b = 0; b < 3; b++) { let wab = q.w[a].x * q.w[b].y; for (var c = 0; c < 3; c++) { let w = wab * q.w[c].z; let i = ix(vec3u(q.base + vec3i(a, b, c))); let o = vec3f(f32(a), f32(b), f32(c)); ${s} } } }`;
const affine = (mass: string) => HEAD + /* wgsl */ `
@group(0) @binding(0) var<storage, read> P: array<vec4f>;
@group(0) @binding(1) var<storage, read> M: array<${mass}>;
@group(0) @binding(2) var<storage, read> WALL: array<f32>;
@group(0) @binding(3) var<storage, read_write> A: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { let k = id.x; if (k * 5u >= arrayLength(&P)) { return; }
  let x = P[k * 5u].xyz; let v = P[k * 5u + 1u].xyz; let c0 = P[k * 5u + 2u]; let C = mat3x3f(c0.xyz, P[k * 5u + 3u].xyz, P[k * 5u + 4u].xyz);
  let q = near(x); var m = 0.0; ${EACH(`m += w * (f32(M[i]) / FIX + WALL[i]);`)}
  let J = max(m / 8.0, 1.0 + c0.w); let pr = max(C2 * RHO * (J - 1.0), -TEN); let D = C + transpose(C); let g = -DT * 4.0 / (H * H) / (RHO * max(J, 0.6));
  let T = (C + mat3x3f(D[0] * MU - vec3f(pr, 0.0, 0.0), D[1] * MU - vec3f(0.0, pr, 0.0), D[2] * MU - vec3f(0.0, 0.0, pr)) * g) * H;
  A[k * 4u] = vec4f(v - T * q.f, x.x); A[k * 4u + 1u] = vec4f(T[0], x.y); A[k * 4u + 2u] = vec4f(T[1], x.z); A[k * 4u + 3u] = vec4f(T[2], 0.0); }`;
const code: Record<string, string> = {
  // one atomic channel for mass, then three for momentum with the forces already in it
  'mass atomic': HEAD + /* wgsl */ `@group(0) @binding(0) var<storage, read> P: array<vec4f>; @group(0) @binding(1) var<storage, read_write> M: array<atomic<i32>>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { if (id.x * 5u >= arrayLength(&P)) { return; } let q = near(P[id.x * 5u].xyz); ${EACH('atomicAdd(&M[i], i32(round(w * FIX)));')} }`,
  affine: affine('i32'),
  'momentum atomic': HEAD + /* wgsl */ `@group(0) @binding(0) var<storage, read> A: array<vec4f>; @group(0) @binding(1) var<storage, read_write> G: array<atomic<i32>>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { let k = id.x * 4u; if (k >= arrayLength(&A)) { return; } let a0 = A[k]; let a1 = A[k + 1u]; let a2 = A[k + 2u]; let a3 = A[k + 3u].xyz; let q = near(vec3f(a0.w, a1.w, a2.w));
  ${EACH('let r = vec3i(round(w * (a0.xyz + a1.xyz * o.x + a2.xyz * o.y + a3 * o.z) * FIX)); atomicAdd(&G[i * 4u], r.x); atomicAdd(&G[i * 4u + 1u], r.y); atomicAdd(&G[i * 4u + 2u], r.z);')} }`,
  // each cell adds up the particles of the 27 cells around it, found through a cell-sorted order: no atomics
  'mass pull': HEAD + /* wgsl */ `@group(0) @binding(0) var<storage, read> P: array<vec4f>; @group(0) @binding(1) var<storage, read_write> M: array<i32>; @group(0) @binding(2) var<storage, read> START: array<u32>; @group(0) @binding(3) var<storage, read> LIST: array<u32>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) lid: vec3u) { let c = block(LIST[wg.x]) + lid; if (any(c >= DIM - 1u) || any(c < vec3u(1u))) { return; }
  var s = 0; for (var z = 0u; z < 3u; z++) { for (var y = 0u; y < 3u; y++) { let r = ix(c + vec3u(0u, y, z) - 1u); let e = START[r + 3u]; for (var k = START[r]; k < e; k++) { s += i32(round(spline(P[k * 5u].xyz - vec3f(c) - 0.5) * FIX)); } } }
  M[ix(c)] = s; }`,
  'momentum pull': HEAD + /* wgsl */ `@group(0) @binding(0) var<storage, read> A: array<vec4f>; @group(0) @binding(1) var<storage, read_write> G: array<vec4i>; @group(0) @binding(2) var<storage, read> START: array<u32>; @group(0) @binding(3) var<storage, read> LIST: array<u32>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) lid: vec3u) { let c = block(LIST[wg.x]) + lid; if (any(c >= DIM - 1u) || any(c < vec3u(1u))) { return; }
  var s = vec3i(0); for (var z = 0u; z < 3u; z++) { for (var y = 0u; y < 3u; y++) { let r = ix(c + vec3u(0u, y, z) - 1u); let e = START[r + 3u]; for (var k = START[r] * 4u; k < e * 4u; k += 4u) {
    let a0 = A[k]; let a1 = A[k + 1u]; let a2 = A[k + 2u]; let x = vec3f(a0.w, a1.w, a2.w); let o = vec3f(c) - (floor(x) - 1.0); s += vec3i(round(spline(x - vec3f(c) - 0.5) * (a0.xyz + a1.xyz * o.x + a2.xyz * o.y + A[k + 3u].xyz * o.z) * FIX)); } } }
  G[ix(c)] = vec4i(s, 0); }`,
  // a workgroup per block of particles sums into its own memory, then adds each touched cell once
  'mass local': HEAD + /* wgsl */ `@group(0) @binding(0) var<storage, read> P: array<vec4f>; @group(0) @binding(1) var<storage, read_write> M: array<atomic<i32>>; @group(0) @binding(2) var<storage, read> CHUNK: array<vec4u>;
var<workgroup> L: array<atomic<i32>, 216>;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) { let ch = CHUNK[wg.x]; let org = vec3i(block(ch.x)) - 1;
  for (var k = ch.y + li; k < ch.z; k += 64u) { let q = near(P[k * 5u].xyz); let l = vec3u(q.base - org); ${EACH('let j = l + vec3u(vec3i(a, b, c)); atomicAdd(&L[(j.z * 6u + j.y) * 6u + j.x], i32(round(w * FIX)));').replace(/let i = ix\([^;]*;/, '')} }
  workgroupBarrier(); for (var j = li; j < 216u; j += 64u) { let s = atomicLoad(&L[j]); if (s != 0) { atomicAdd(&M[ix(vec3u(org) + vec3u(j % 6u, (j / 6u) % 6u, j / 36u))], s); } } }`,
  'momentum local': HEAD + /* wgsl */ `@group(0) @binding(0) var<storage, read> A: array<vec4f>; @group(0) @binding(1) var<storage, read_write> G: array<atomic<i32>>; @group(0) @binding(2) var<storage, read> CHUNK: array<vec4u>;
var<workgroup> L: array<atomic<i32>, 648>;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) { let ch = CHUNK[wg.x]; let org = vec3i(block(ch.x)) - 1;
  for (var k = ch.y + li; k < ch.z; k += 64u) { let a0 = A[k * 4u]; let a1 = A[k * 4u + 1u]; let a2 = A[k * 4u + 2u]; let a3 = A[k * 4u + 3u].xyz; let q = near(vec3f(a0.w, a1.w, a2.w)); let l = vec3u(q.base - org);
    ${EACH('let j = l + vec3u(vec3i(a, b, c)); let t = ((j.z * 6u + j.y) * 6u + j.x) * 3u; let r = vec3i(round(w * (a0.xyz + a1.xyz * o.x + a2.xyz * o.y + a3 * o.z) * FIX)); atomicAdd(&L[t], r.x); atomicAdd(&L[t + 1u], r.y); atomicAdd(&L[t + 2u], r.z);').replace(/let i = ix\([^;]*;/, '')} }
  workgroupBarrier(); for (var j = li; j < 216u; j += 64u) { let s = vec3i(atomicLoad(&L[j * 3u]), atomicLoad(&L[j * 3u + 1u]), atomicLoad(&L[j * 3u + 2u])); if (any(s != vec3i(0))) { let i = ix(vec3u(org) + vec3u(j % 6u, (j / 6u) % 6u, j / 36u)) * 4u; atomicAdd(&G[i], s.x); atomicAdd(&G[i + 1u], s.y); atomicAdd(&G[i + 2u], s.z); } } }`,
};
const P = Object.fromEntries(await Promise.all([...Object.entries(code), ['splat', SIM.splat], ['push', SIM.push]].map(async ([k, c]) => [k, await pipe(c, k)])));
const buf = (d: ArrayBufferView | number, usage = GPUBufferUsage.STORAGE) => { const b = dev.createBuffer({ size: Math.max(16, typeof d === 'number' ? d : d.byteLength), usage: usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }); if (typeof d !== 'number') dev.queue.writeBuffer(b, 0, d as any); return b; };
const share = (d: number) => { const t = Math.min(1.5, Math.max(-1.5, -d / plan.h)), tail = (1.5 - Math.abs(t)) ** 3 / 6; return 8 * (Math.abs(t) < 0.5 ? 0.5 + 0.75 * t - t ** 3 / 3 : t > 0 ? 1 - tail : tail); };
for (const f of process.argv.slice(3).map(Number)) {
  const all = f32(`P${f}.bin`), step = f * plan.perFrame, live: number[] = []; for (let i = 0; i < plan.n; i++) if (all[i * 20 + 3] >= 0 && all[i * 20 + 3] <= step) live.push(i);
  const cellOf = (i: number) => (Math.floor(all[i * 20 + 2]) * Y + Math.floor(all[i * 20 + 1])) * X + Math.floor(all[i * 20]), bx = Math.ceil(X / 4), by = Math.ceil(Y / 4), blockOf = (i: number) => ((Math.floor(all[i * 20 + 2]) >> 2) * by + (Math.floor(all[i * 20 + 1]) >> 2)) * bx + (Math.floor(all[i * 20]) >> 2);
  const pack = (o: number[]) => { const r = new Float32Array(o.length * 20); o.forEach((i, k) => r.set(all.subarray(i * 20, i * 20 + 20), k * 20)); return r; };
  const byCell = [...live].sort((a, b) => cellOf(a) - cellOf(b) || a - b), byBlock = [...live].sort((a, b) => blockOf(a) - blockOf(b) || cellOf(a) - cellOf(b) || a - b);
  const start = new Uint32Array(N + 1); for (const i of byCell) start[cellOf(i) + 1]++; for (let i = 0; i < N; i++) start[i + 1] += start[i];
  const act = new Set<number>(); for (const i of live) for (let z = -1; z < 2; z++) for (let y = -1; y < 2; y++) for (let x = -1; x < 2; x++) act.add((((Math.floor(all[i * 20 + 2]) + z) >> 2) * by + ((Math.floor(all[i * 20 + 1]) + y) >> 2)) * bx + ((Math.floor(all[i * 20]) + x) >> 2));
  const list = new Uint32Array([...act].sort((a, b) => a - b)), chunks: number[] = []; for (let k = 0; k < byBlock.length;) { const b = blockOf(byBlock[k]); let e = k; while (e < byBlock.length && blockOf(byBlock[e]) === b) e++; chunks.push(b, k, e, 0); k = e; }
  const u = new ArrayBuffer(64), F = new Float32Array(u), W = new Uint32Array(u); W.set([X, Y, Z, live.length]); F.set([...plan.lo, plan.h, plan.dt, 9.81, plan.rho, plan.mu, plan.c ** 2], 4); F[14] = 0.0004 * plan.rho * plan.c ** 2;
  const U = buf(new Uint8Array(u), GPUBufferUsage.UNIFORM), unsorted = buf(pack(live)), cells = buf(pack(byCell)), blocks = buf(pack(byBlock)), G = buf(N * 16), G2 = buf(N * 16), G3 = buf(N * 16), G4 = buf(N * 16), M = buf(N * 4), M2 = buf(N * 4), M3 = buf(N * 4), OO = buf(O), WALL = buf(O.map(share)), K = buf(new Uint32Array([1e9, 0, 0, 0])), A = buf(live.length * 64), AB = buf(live.length * 64), START = buf(start), LIST = buf(list), CH = buf(new Uint32Array(chunks));
  const g = (k: string, m: [number, GPUBuffer][]) => dev.createBindGroup({ layout: P[k].getBindGroupLayout(0), entries: m.map(([binding, buffer]) => ({ binding, resource: { buffer } })) }), ls = (...b: GPUBuffer[]) => b.map((x, i) => [i, x] as [number, GPUBuffer]), wg = Math.ceil(live.length / 64);
  const runs: [string, string, GPUBindGroup, number][] = [
    ['today: splat', 'splat', g('splat', [[0, U], [1, unsorted], [2, G], [5, K]]), wg], ['today: push', 'push', g('push', [[0, U], [1, unsorted], [2, G], [4, OO], [5, K]]), wg],
    ['today, sorted: splat', 'splat', g('splat', [[0, U], [1, cells], [2, G], [5, K]]), wg], ['today, sorted: push', 'push', g('push', [[0, U], [1, cells], [2, G], [4, OO], [5, K]]), wg],
    ['split: mass', 'mass atomic', g('mass atomic', ls(cells, M)), wg], ['split: affine', 'affine', g('affine', ls(cells, M2, WALL, A)), wg], ['split: momentum', 'momentum atomic', g('momentum atomic', ls(A, G2)), wg],
    ['pull: mass', 'mass pull', g('mass pull', ls(cells, M2, START, LIST)), list.length], ['pull: momentum', 'momentum pull', g('momentum pull', ls(A, G3, START, LIST)), list.length],
    ['local: mass', 'mass local', g('mass local', ls(blocks, M3, CH)), chunks.length / 4], ['local: affine', 'affine', g('affine', ls(blocks, M2, WALL, AB)), wg], ['local: momentum', 'momentum local', g('momentum local', ls(AB, G4, CH)), chunks.length / 4]];
  const t = await profile(dev, 96, go => { for (const [name, k, bg, n] of runs) go(name, c => { c.setPipeline(P[k]); c.setBindGroup(0, bg); c.dispatchWorkgroups(n); }); });
  console.log(`frame ${f}: ${live.length} particles in ${chunks.length / 4} blocks (largest ${Math.max(...chunks.filter((_, i) => i % 4 === 2).map((e, i) => e - chunks[i * 4 + 1]))}), ${list.length} active blocks`);
  for (const [k, v] of Object.entries(t)) console.log(`  ${k.padEnd(24)} ${v.toFixed(1).padStart(8)} µs`);
  // the sums must agree whatever the strategy (atomic ones ran several times, so compare against one fresh run)
  const enc = dev.createCommandEncoder(); enc.clearBuffer(M); enc.clearBuffer(M3); enc.clearBuffer(G2); enc.clearBuffer(G4); const c = enc.beginComputePass(); for (const [name, k, bg, n] of runs) if (/split|local/.test(name)) { c.setPipeline(P[k]); c.setBindGroup(0, bg); c.dispatchWorkgroups(n); } c.end(); dev.queue.submit([enc.finish()]);
  const I = async (b: GPUBuffer) => new Int32Array(await read(dev, b)), diff = (a: Int32Array, b: Int32Array) => { let n = 0, w = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { n++; w = Math.max(w, Math.abs(a[i] - b[i])); } return `${n} differ, by at most ${w}`; }, m = await I(M), g2 = await I(G2);
  console.log(`  mass: pull vs atomic ${diff(await I(M2), m)}; local vs atomic ${diff(await I(M3), m)}\n  momentum: pull ${diff(await I(G3), g2)}; local ${diff(await I(G4), g2)}  (units of 2^-20)`);
  [U, unsorted, cells, blocks, G, G2, G3, G4, M, M2, M3, OO, WALL, K, A, AB, START, LIST, CH].forEach(b => b.destroy());
}
process.exit();
