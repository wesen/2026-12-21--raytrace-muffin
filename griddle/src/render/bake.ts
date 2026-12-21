// bake.ts — expensive shapes, sampled into one 3D texture. Nothing in a scene asks for this: assemble.ts picks shapes by the
// cost of their compiled code, and every value read back is held to an error that was measured, not assumed.
import type { Assembled } from './assemble.ts';
import { FIELD, STRUCTS } from './kernel.ts';

// Four shapes share a slab, one in each channel of a voxel. Slabs are stacked along the shapes' y: things on tables are flat.
const HEAD = (field: string) => STRUCTS + /* wgsl */ `
struct Job { lo: array<vec4f, 4>, what: array<vec4u, 4>, dim: vec4u, h: f32, row: u32, n: u32, pad: u32, }
@group(0) @binding(0) var<uniform> J: Job;
@group(0) @binding(1) var<storage, read> S: array<f32>;
` + field + FIELD + /* wgsl */ `
fn four(c: vec3f) -> vec4f { var d = vec4f(1.0); for (var k = 0; k < 4; k++) { let w = J.what[k]; if (w.z != 0u) { d[k] = clamp(sdfD(w.x, J.lo[k].xyz + c * J.h, w.y), -1.0, 1.0); } } return d; }
`;
const FILL = (field: string) => HEAD(field) + /* wgsl */ `
@group(0) @binding(2) var T: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) { // id: x, z, y
  if (any(id >= J.dim.xzy)) { return; } textureStore(T, id + vec3u(0u, 0u, J.row), four(vec3f(id.xzy) + 0.5));
}`;
// the error, at 131072 points a slab between the samples, near the surface where it matters
const CHECK = (field: string) => HEAD(field) + /* wgsl */ `
@group(0) @binding(2) var T: texture_3d<f32>; @group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var<storage, read_write> E: array<atomic<u32>>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let u = vec3f(pcg3(vec3u(id.x, 11u, J.row)) >> vec3u(8u)) / 16777216.0; let c = 0.5 + u * (vec3f(J.dim.xyz) - 1.0);
  let d = four(c); let b = textureSampleLevel(T, smp, (c.xzy + vec3f(0.0, 0.0, f32(J.row))) / vec3f(textureDimensions(T)), 0.0);
  for (var k = 0u; k < 4u; k++) { if (abs(d[k]) < 6.0 * J.h) { atomicMax(&E[J.n * 4u + k], u32(abs(b[k] - d[k]) * 1e8)); } }
}`;
const FINEST = 0.0005, MOST = 16_000_000;
export async function bake(dev: GPUDevice, a: Assembled, pipe: (code: string, label: string) => Promise<GPUComputePipeline>): Promise<{ atlas: GPUTexture; info: string } | null> {
  if (!a.bakes.length) return null;
  const O = new Uint32Array(a.objects), F = new Float32Array(a.objects), limit = dev.limits.maxTextureDimension3D;
  const ext = (b: number[][]) => b[1].map((x, i) => x - b[0][i]), sorted = [...a.bakes].sort((p, q) => ext(q.box)[1] - ext(p.box)[1]);
  const slabs = Array.from({ length: Math.ceil(sorted.length / 4) }, (_, i) => sorted.slice(i * 4, i * 4 + 4)), room = slabs.map(s => [0, 1, 2].map(i => Math.max(...s.map(b => ext(b.box)[i]))));
  let h = FINEST, dims: number[][] = [], W = 0, H = 0, D = 0;
  for (;; h *= 1.06) { dims = room.map(r => r.map(x => Math.ceil(x / h) + 1)); W = Math.max(...dims.map(d => d[0])); H = Math.max(...dims.map(d => d[2])); D = dims.reduce((s, d) => s + d[1], 0); if (W * H * D <= MOST && Math.max(W, H, D) <= limit) break; }
  const atlas = dev.createTexture({ label: 'atlas', size: [W, H, D], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const [fill, check] = await Promise.all([pipe(FILL(a.field), 'bake'), pipe(CHECK(a.field), 'bake-check')]);
  const buf = (d: ArrayBuffer | ArrayBufferView, usage: number) => { const b = dev.createBuffer({ size: Math.max(16, d.byteLength), usage: usage | GPUBufferUsage.COPY_DST }); dev.queue.writeBuffer(b, 0, d as any); return b; };
  const S = buf(a.slots, GPUBufferUsage.STORAGE), E = dev.createBuffer({ size: slabs.length * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }), R = dev.createBuffer({ size: E.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const smp = dev.createSampler({ magFilter: 'linear', minFilter: 'linear' }), view = atlas.createView(), enc = dev.createCommandEncoder(), used = [S, E, R], rows: number[] = []; let row = 0;
  const jobs = slabs.map((s, n) => {
    const j = new ArrayBuffer(160), f = new Float32Array(j), u = new Uint32Array(j);
    s.forEach((b, k) => { f.set(b.box[0], k * 4); u.set([O[b.object * 40 + 24], O[b.object * 40 + 25], 1, 0], 16 + k * 4); });
    u.set(dims[n], 32); f[36] = h; u[37] = row; u[38] = n; rows.push(row); row += dims[n][1]; const J = buf(j, GPUBufferUsage.UNIFORM); used.push(J); return J;
  });
  let c = enc.beginComputePass(); c.setPipeline(fill);
  jobs.forEach((J, n) => { c.setBindGroup(0, dev.createBindGroup({ layout: fill.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: J } }, { binding: 1, resource: { buffer: S } }, { binding: 2, resource: view }] })); const d = dims[n].map(x => Math.ceil(x / 4)); c.dispatchWorkgroups(d[0], d[2], d[1]); });
  c.end(); c = enc.beginComputePass(); c.setPipeline(check);
  jobs.forEach(J => { c.setBindGroup(0, dev.createBindGroup({ layout: check.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: J } }, { binding: 1, resource: { buffer: S } }, { binding: 2, resource: view }, { binding: 3, resource: smp }, { binding: 4, resource: { buffer: E } }] })); c.dispatchWorkgroups(2048); });
  c.end(); enc.copyBufferToBuffer(E, 0, R, 0, E.size); dev.queue.submit([enc.finish()]);
  await R.mapAsync(GPUMapMode.READ); const worst = new Uint32Array(R.getMappedRange().slice(0)); used.forEach(b => b.destroy());
  // a margin on the measured error; where even that is a large part of the object, the texture is of no use
  let top = 0;
  slabs.forEach((s, n) => s.forEach((b, k) => { const seen = worst[n * 4 + k] / 1e8, err = seen * 1.5 + 1e-5; top = Math.max(top, seen); if (err > 0.004) return; for (const i of b.users) { const o = i * 40; F.set([...b.box[0], err], o + 32); F.set([h, ...dims[n]], o + 36); F[o + 30] = rows[n]; O[o + 31] = k; } }));
  return { atlas, info: `${a.bakes.length} shapes baked at ${(h * 1000).toFixed(2)} mm, ${((W * H * D * 8) / 1e6).toFixed(0)} MB, worst error ${(top * 1000).toFixed(3)} mm` };
}
