// bake.ts — expensive shapes, sampled into blocks along their surface. Nothing in a scene asks for this: assemble.ts picks the
// shapes, by the cost and the steepness of their formula.
//
// The box of a shape is divided into cells of 8 steps. A cell that the surface passes gets a block of 9×9×9 samples, and with
// it how wrong the block is (measured, at 64 places) and how steep. An empty cell only knows which side it is on, and how far
// the nearest block is, in cells. That is geometry, and leads a ray through empty space in a few long steps; a coarse grid of
// distances used to, and one jump in a shape made all of them so short that rays gave up and flew through a cake.
//
// The blocks are the surface from then on: at half a millimetre a step they are off by a thirtieth of one on crumb, and the
// colour, the normal and the relief still come from the formula at the place that was hit. So no ray needs the formula, and
// the tracer's shader does not hold it, which alone makes the whole of it more than twice as fast.
import { STRIDE, type Assembled } from './assemble.ts';
import { FIELD, STRUCTS } from './kernel.ts';

export interface Baked { index: GPUTexture; pool: GPUTexture; step: number; info: string; free: () => void }
/** steps per block; a block holds one sample more on each axis, so that it can be read without its neighbours */
const B = 8, N = B + 1, FINEST = 0.0004, BLOCKS = 120_000, CHUNK = 2048, WIDE = 2048;

const HEAD = (field: string) => STRUCTS + /* wgsl */ `
@group(0) @binding(1) var<storage, read> S: array<f32>;
` + field + FIELD;
// which cells the surface passes, asked at 27 places. A bulge can poke in between them; how near the values then come to 0
// depends on how steep the shape is, and that is what they span. 1: a surface, 2: all inside, 3: all outside
const FIND = (field: string) => HEAD(field) + /* wgsl */ `
struct Job { lo: vec3f, size: f32, cells: vec3u, first: u32, ix: u32, iy: u32, a: u32, b: u32, }
@group(0) @binding(0) var<uniform> J: Job;
@group(0) @binding(2) var<storage, read_write> F: array<u32>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= J.cells)) { return; } var lo = 1e3; var hi = -1e3;
  for (var q = 0u; q < 27u; q++) { let d = sdfD(J.ix, J.lo + (vec3f(id) + vec3f(vec3u(q % 3u, (q / 3u) % 3u, q / 9u)) * 0.5) * J.size, J.iy); lo = min(lo, d); hi = max(hi, d); }
  let near = max(0.2 * J.size, 0.22 * (hi - lo));
  F[J.first + id.x + J.cells.x * (id.y + J.cells.y * id.z)] = select(select(3u, 2u, hi < 0.0), 1u, lo < near && hi > -near);
}`;
// four blocks share a texel, one in each channel
const BLOCK = (field: string) => HEAD(field) + /* wgsl */ `
struct Block { lo: vec3f, h: f32, ix: u32, iy: u32, on: u32, pad: u32, }
@group(0) @binding(0) var<uniform> C: vec4u; // the first group of four blocks in this pass
@group(0) @binding(2) var<storage, read> L: array<Block>;
fn four(b: u32, c: vec3f) -> vec4f { var d = vec4f(1.0); for (var k = 0u; k < 4u; k++) { let w = L[b * 4u + k]; if (w.on != 0u) { d[k] = clamp(sdfD(w.ix, w.lo + c * w.h, w.iy), -1.0, 1.0); } } return d; }
fn corner(b: u32, n: vec3u) -> vec3u { let w = n / ${N}u; return ${N}u * vec3u(b % w.x, (b / w.x) % w.y, b / (w.x * w.y)); }
`;
const FILL = (field: string) => BLOCK(field) + /* wgsl */ `
@group(0) @binding(3) var T: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(${N}, ${N}, 3) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let b = C.x + w.x; let c = vec3u(l.xy, l.z + 3u * w.z); textureStore(T, corner(b, textureDimensions(T)) + c, four(b, vec3f(c)));
}`;
// each block against the formula, and the slope between all of its samples
const CHECK = (field: string) => BLOCK(field) + /* wgsl */ `
@group(0) @binding(3) var T: texture_3d<f32>; @group(0) @binding(4) var smp: sampler;
@group(0) @binding(5) var<storage, read_write> E: array<atomic<u32>>;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = C.x + w.x; let n = textureDimensions(T); let o = corner(b, n);
  let c = (vec3f(vec3u(i, i >> 2u, i >> 4u) & vec3u(3u)) + vec3f(pcg3(vec3u(i, b, 7u)) >> vec3u(8u)) / 16777216.0) * ${B / 4}.0;
  let e = abs(textureSampleLevel(T, smp, (vec3f(o) + c + 0.5) / vec3f(n), 0.0) - four(b, c)); var g = vec4f(0.0);
  for (var j = i; j < ${B * B * B}u; j += 64u) { let q = o + vec3u(j % ${B}u, (j / ${B}u) % ${B}u, j / ${B * B}u); let v = textureLoad(T, q, 0); let x = textureLoad(T, q + vec3u(1u, 0u, 0u), 0) - v; let y = textureLoad(T, q + vec3u(0u, 1u, 0u), 0) - v; let z = textureLoad(T, q + vec3u(0u, 0u, 1u), 0) - v; g = max(g, sqrt(x * x + y * y + z * z)); }
  for (var k = 0u; k < 4u; k++) { let s = L[b * 4u + k]; if (s.on == 0u) { continue; } atomicMax(&E[(b * 4u + k) * 2u], u32(min(e[k], 1.0) * 1e7)); atomicMax(&E[(b * 4u + k) * 2u + 1u], u32(min(g[k] / s.h, 1e3) * 1e4)); }
}`;

/** for every cell how far the nearest block is, in cells: the least gap between any point of the one and any of the other, squared */
export function gaps(what: Uint32Array, first: number, [X, Y, Z]: number[]): Float32Array {
  let d = Float32Array.from({ length: X * Y * Z }, (_, i) => (what[first + i] === 1 ? 0 : 1e6));
  for (const [n, step, other] of [[X, 1, [Y, X, Z, X * Y]], [Y, X, [X, 1, Z, X * Y]], [Z, X * Y, [X, 1, Y, X]]] as [number, number, number[]][]) {
    const out = new Float32Array(d.length); for (let b = 0; b < other[2]; b++) for (let a = 0; a < other[0]; a++) { const at = a * other[1] + b * other[3];
      for (let i = 0; i < n; i++) { let m = d[at + i * step]; for (let r = 1; r < n && (r - 1) * (r - 1) < m; r++) { const g = (r - 1) * (r - 1); if (i >= r) m = Math.min(m, d[at + (i - r) * step] + g); if (i + r < n) m = Math.min(m, d[at + (i + r) * step] + g); } out[at + i * step] = m; } } d = out;
  }
  return d;
}

export async function bake(dev: GPUDevice, a: Assembled, pipe: (code: string, label: string) => Promise<GPUComputePipeline>): Promise<Baked | null> {
  if (!a.bakes.length) return null;
  const O = new Uint32Array(a.objects), F = new Float32Array(a.objects), U = GPUBufferUsage, used: { destroy: () => void }[] = [];
  const [find, fill, check] = await Promise.all(([[FIND, 'bake-find'], [FILL, 'bake-fill'], [CHECK, 'bake-check']] as [(f: string) => string, string][]).map(([code, label]) => pipe(code(a.field), label)));
  const mine = <T extends { destroy: () => void }>(x: T): T => { used.push(x); return x; };
  const buf = (d: ArrayBuffer | ArrayBufferView, usage: number) => { const b = mine(dev.createBuffer({ size: Math.max(16, d.byteLength), usage: usage | U.COPY_DST })); dev.queue.writeBuffer(b, 0, d as any); return b; };
  const zeros = (n: number) => mine(dev.createBuffer({ size: Math.max(16, n * 4), usage: U.STORAGE | U.COPY_SRC }));
  const run = (p: GPUComputePipeline, what: (GPUBuffer | GPUTexture | GPUSampler)[], x: number, y = 1, z = 1) => {
    const enc = dev.createCommandEncoder(), c = enc.beginComputePass(); c.setPipeline(p);
    c.setBindGroup(0, dev.createBindGroup({ layout: p.getBindGroupLayout(0), entries: what.map((w, binding) => ({ binding, resource: 'createView' in w ? w.createView() : 'size' in w ? { buffer: w as GPUBuffer } : (w as GPUSampler) })) }));
    c.dispatchWorkgroups(x, y, z); c.end(); dev.queue.submit([enc.finish()]);
  };
  const read = async (b: GPUBuffer): Promise<Uint32Array> => { const r = mine(dev.createBuffer({ size: b.size, usage: U.COPY_DST | U.MAP_READ })), enc = dev.createCommandEncoder(); enc.copyBufferToBuffer(b, 0, r, 0, b.size); dev.queue.submit([enc.finish()]); await r.mapAsync(GPUMapMode.READ); return new Uint32Array(r.getMappedRange().slice(0)); };
  const S = buf(a.slots, U.STORAGE), smp = dev.createSampler({ magFilter: 'linear', minFilter: 'linear' }), program = (o: number) => [O[o * STRIDE + 24], O[o * STRIDE + 25]];

  // the cells that a surface passes. If they are more than fit, larger ones
  let size = Math.max(FINEST * B, ...a.bakes.map(b => Math.max(...b.box[1].map((x, i) => x - b.box[0][i])) / 1000)), cells: number[][] = [], first: number[] = [], what = new Uint32Array(0), count = 0;
  for (let round = 0; round < 8; round++) {
    let all = 0; cells = a.bakes.map(b => b.box[1].map((x, i) => Math.max(1, Math.ceil((x - b.box[0][i]) / size)))); first = cells.map(c => { const at = all; all += c[0] * c[1] * c[2]; return at; }); const G = zeros(all);
    a.bakes.forEach((b, n) => { const j = new ArrayBuffer(48), f = new Float32Array(j), u = new Uint32Array(j); f.set([...b.box[0], size]); u.set([...cells[n], first[n], ...program(b.object)], 4); const c = cells[n].map(x => Math.ceil(x / 4)); run(find, [buf(j, U.UNIFORM), S, G], c[0], c[1], c[2]); });
    what = await read(G); count = 0; for (const w of what) if (w === 1) count++; if (count <= BLOCKS) break; size *= Math.sqrt(count / BLOCKS) * 1.04;
  }

  // the blocks, and how good they are
  const step = size / B, groups = Math.max(1, Math.ceil(count / 4)), list = new ArrayBuffer(groups * 128), LF = new Float32Array(list), LU = new Uint32Array(list), made = new Uint32Array(what.length); let n0 = 0;
  a.bakes.forEach((b, n) => { const [X, Y, Z] = cells[n], p = program(b.object); for (let i = 0; i < X * Y * Z; i++) if (what[first[n] + i] === 1) { LF.set([b.box[0][0] + (i % X) * size, b.box[0][1] + (Math.floor(i / X) % Y) * size, b.box[0][2] + Math.floor(i / (X * Y)) * size, step], n0 * 8); LU.set([...p, 1], n0 * 8 + 4); made[first[n] + i] = ++n0; } });
  const nx = Math.ceil(Math.cbrt(groups)), nz = Math.ceil(groups / (nx * nx)), pool = dev.createTexture({ label: 'blocks', size: [nx * N, nx * N, nz * N], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING }), L = buf(list, U.STORAGE), M = zeros(groups * 8);
  for (let at = 0; at < groups; at += CHUNK) { const C = buf(new Uint32Array([at, 0, 0, 0]), U.UNIFORM), n = Math.min(CHUNK, groups - at); run(fill, [C, S, L, pool], n, 1, 3); run(check, [C, S, L, pool, smp, M], n); }
  const found = await read(M);

  // the index. For each shape: its cells on each axis and the step, then two numbers for every cell. With a block: which one, and
  // how steep it is. Without: 0, then the side and how far it is to a block
  const I = new Uint32Array(2 * (what.length + a.bakes.length)); let at = 0; const bits = new Uint32Array(new Float32Array([step]).buffer)[0];
  a.bakes.forEach((b, n) => {
    const c = cells[n], all = c[0] * c[1] * c[2], gap = gaps(what, first[n], c); for (const i of b.users) { const o = i * STRIDE; F.set(b.box[0], o + 32); O[o + 35] = at + 1; }
    I[2 * at] = c[0] | (c[1] << 10) | (c[2] << 20); I[2 * at + 1] = bits; at++;
    for (let i = 0; i < all; i++, at++) { const k = made[first[n] + i]; I[2 * at] = k; I[2 * at + 1] = k ? Math.ceil(Math.max(0.5, found[(k - 1) * 2 + 1] / 1e4) * 1000) : what[first[n] + i] | (Math.min(65535, Math.floor(Math.sqrt(gap[i]) * 64)) << 2); }
  });
  const tall = Math.ceil(I.length / 2 / WIDE), index = dev.createTexture({ label: 'index', size: [WIDE, tall], format: 'rg32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }), whole = new Uint32Array(WIDE * tall * 2); whole.set(I);
  dev.queue.writeTexture({ texture: index }, whole, { bytesPerRow: WIDE * 8 }, [WIDE, tall]); used.forEach(b => b.destroy());
  const errors = Float64Array.from({ length: count }, (_, i) => found[i * 2] / 1e4).sort(), off = (q: number) => (errors[Math.min(count - 1, Math.floor(q * count))] ?? 0).toFixed(2);
  return { index, pool, step, free: () => { index.destroy(); pool.destroy(); },
    info: `${a.bakes.length} shapes in ${count} blocks along their surfaces at ${(step * 1000).toFixed(2)} mm, half of them off by less than ${off(0.5)} mm, 99% by less than ${off(0.99)} mm, ${((nx * nx * nz * N ** 3 * 8 + WIDE * tall * 8) / 1e6).toFixed(0)} MB` };
}
