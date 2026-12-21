// surface.ts — particles → the distance texture the tracer reads. The algorithm is SURFACE in liquid.ts; this file decides
// which cells it visits. A cell further from every particle than the splat's radius plus the seven spreading sweeps always
// ends as "8 cells away". So only blocks within that reach are visited, and blocks that a shown frame leaves behind are set
// back to that value. The result is the same texture, bit for bit, as visiting every cell (which `dense` still does).
import { SURFACE, SURF_STRUCT } from './liquid.ts';
import type { MakePipe } from './run.ts';

const SWEEPS = 7, ROW = 256;
const EVERY = '@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {';
const LISTED = /* wgsl */ `@group(0) @binding(10) var<storage, read> LIST: array<u32>;
@group(0) @binding(11) var<storage, read> COUNT: array<u32>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) lid: vec3u) {
  let at = wg.y * ${ROW}u + wg.x; if (at >= COUNT[1]) { return; } let bk = LIST[at]; let bd = (U.dim + 3u) / 4u; let id = vec3u(bk % bd.x, (bk / bd.x) % bd.y, bk / (bd.x * bd.y)) * 4u + lid;`;
/** the same body, run over listed blocks */
const listed = (code: string) => { if (!code.includes(EVERY)) throw new Error('a surface pass over cells no longer starts as expected'); return code.replace(EVERY, LISTED); };
const EPOCH = 'struct Epoch { now: u32, reach: i32, a: u32, b: u32, }\n@group(0) @binding(12) var<uniform> E: Epoch;\n';
const LISTS: Record<string, string> = {
  begin: `@group(0) @binding(1) var<storage, read_write> COUNT: array<u32>;\n@group(0) @binding(2) var<storage, read_write> HARGS: array<u32>;
@compute @workgroup_size(1) fn main() { COUNT[0] = 0u; COUNT[1] = 0u; HARGS[0] = 0u; HARGS[1] = 1u; HARGS[2] = 1u; }`,
  // blocks that hold a particle, each once
  homes: `${SURF_STRUCT}${EPOCH}@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> FLAG: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> HOME: array<u32>;
@group(0) @binding(4) var<storage, read_write> HARGS: array<atomic<u32>>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= U.n) { return; } let p = P[id.x]; if (p.w < 0.0) { return; }
  let bd = (U.dim + 3u) / 4u; let b = min(vec3u(max(p.xyz * U.scale, vec3f(0.0))) / 4u, bd - 1u); let i = (b.z * bd.y + b.y) * bd.x + b.x;
  if (atomicLoad(&FLAG[i]) != E.now && atomicExchange(&FLAG[i], E.now) != E.now) { HOME[atomicAdd(&HARGS[0], 1u)] = i; }
}`,
  // and every block within reach of those
  near: `${SURF_STRUCT}${EPOCH}@group(0) @binding(1) var<storage, read> HOME: array<u32>;
@group(0) @binding(2) var<storage, read_write> NEARBY: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> LIST: array<u32>;
@group(0) @binding(4) var<storage, read_write> COUNT: array<atomic<u32>>;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let bk = HOME[wg.x]; let bd = vec3i((U.dim + 3u) / 4u); let b = vec3i(vec3u(bk % u32(bd.x), (bk / u32(bd.x)) % u32(bd.y), bk / u32(bd.x * bd.y))); let side = u32(2 * E.reach + 1);
  for (var k = li; k < side * side * side; k += 64u) {
    let q = b + vec3i(vec3u(k % side, (k / side) % side, k / (side * side))) - E.reach; if (any(q < vec3i(0)) || any(q >= bd)) { continue; }
    let i = u32((q.z * bd.y + q.y) * bd.x + q.x); if (atomicLoad(&NEARBY[i]) != E.now && atomicExchange(&NEARBY[i], E.now) != E.now) { LIST[atomicAdd(&COUNT[1], 1u)] = i; }
  }
}`,
  // a dispatch has at most 65535 groups along one side, so lay the list out in rows
  size: `@group(0) @binding(1) var<storage, read> COUNT: array<u32>;\n@group(0) @binding(2) var<storage, read_write> ARGS: array<u32>;
@compute @workgroup_size(1) fn main() { ARGS[0] = ${ROW}u; ARGS[1] = (COUNT[1] + ${ROW - 1}u) / ${ROW}u; ARGS[2] = 1u; }`,
  reset: listed(`${SURF_STRUCT}@group(0) @binding(1) var<storage, read_write> D0: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> D1: array<vec2f>;
@group(0) @binding(3) var T: texture_storage_3d<rgba16float, write>;
${EVERY} if (any(id >= U.dim)) { return; } let i = cellIx(id); D0[i] = vec2f(8.0, 0.0); D1[i] = vec2f(8.0, 0.0); textureStore(T, id, vec4f(8.0 * U.h, 0.0, 0.0, 0.0)); }`),
};
type Res = GPUBuffer | GPUTextureView;
export class Surface {
  dev: GPUDevice; dim: [number, number, number]; h: number; fine: number; tex: GPUTexture; dense: boolean; n: number;
  private pipes: Record<string, GPUComputePipeline>; private b: Record<string, GPUBuffer> = {}; private view: GPUTextureView; private epoch = 0;
  private constructor(dev: GPUDevice, dim: number[], h: number, n: number, dense: boolean, pipes: Record<string, GPUComputePipeline>) {
    this.dev = dev; this.pipes = pipes; this.dense = dense; this.n = n;
    // a finer grid for the surface than for the motion, if there is room: a stream is often under two solver cells wide
    this.fine = dim[0] * dim[1] * dim[2] * 3.375 < 9e6 ? 1.5 : 1; this.dim = dim.map(x => Math.ceil(x * this.fine)) as [number, number, number]; this.h = h / this.fine;
    this.tex = dev.createTexture({ size: this.dim, dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC }); this.view = this.tex.createView();
    const M = this.dim[0] * this.dim[1] * this.dim[2], B = this.dim.map(x => Math.ceil(x / 4)).reduce((x, y) => x * y), S = GPUBufferUsage.STORAGE, Un = GPUBufferUsage.UNIFORM, reach = Math.ceil((Math.ceil(2.2361 * this.fine - 0.5) + SWEEPS) / 4);
    this.buf('A', M * 20, S); this.buf('D0', M * 8, S); this.buf('D1', M * 8, S); this.buf('E', 16, Un); dev.queue.writeBuffer(this.b.E, 0, new Uint32Array([0, reach, 0, 0]));
    if (!dense) { for (const k of ['FLAG', 'NEARBY', 'HOME', 'LIST', 'OLD']) this.buf(k, B * 4, S); for (const k of ['COUNT', 'OLDCOUNT']) this.buf(k, 16, S); for (const k of ['ARGS', 'HARGS', 'OLDARGS']) this.buf(k, 16, S | GPUBufferUsage.INDIRECT); }
    for (const [k, step] of [['SU0', 0], ['SU1', 1]] as const) { const su = new ArrayBuffer(32); new Uint32Array(su).set([...this.dim, n]); new Float32Array(su).set([this.fine, 0.72 * this.fine, this.h, step], 4); this.buf(k, 32, Un); dev.queue.writeBuffer(this.b[k], 0, su); }
    if (!dense) { // before the first frame, everything is far away
      const all = new Uint32Array(B); for (let i = 0; i < B; i++) all[i] = i; dev.queue.writeBuffer(this.b.LIST, 0, all); dev.queue.writeBuffer(this.b.COUNT, 0, new Uint32Array([0, B, 0, 0])); dev.queue.writeBuffer(this.b.ARGS, 0, new Uint32Array([ROW, Math.ceil(B / ROW), 1, 0]));
    }
  }
  static async create(dev: GPUDevice, dim: number[], h: number, n: number, pipe: MakePipe, dense = false): Promise<Surface> {
    const text: Record<string, string> = { splat: SURFACE.splat, ...Object.fromEntries((['field', 'relax', 'store'] as const).map(k => [k, dense ? SURFACE[k] : listed(SURFACE[k])])), ...(dense ? {} : LISTS) };
    const made = await Promise.all(Object.entries(text).map(([k, c]) => pipe(c, `surf-${k}`))); return new Surface(dev, dim, h, n, dense, Object.fromEntries(Object.keys(text).map((k, i) => [k, made[i]])));
  }
  private buf(name: string, size: number, usage: number): void { this.b[name] = this.dev.createBuffer({ label: name, size: Math.max(16, Math.ceil(size / 16) * 16), usage: usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }); }
  private bind(pipe: string, e: [number, Res][]): GPUBindGroup { return this.dev.createBindGroup({ layout: this.pipes[pipe].getBindGroupLayout(0), entries: e.map(([binding, r]) => ({ binding, resource: 'size' in r ? { buffer: r as GPUBuffer } : (r as GPUTextureView) })) }); }
  /** the passes for one frame's particles, by name */
  encode(enc: GPUCommandEncoder, frame: GPUBuffer, go: (name: string, run: (c: GPUComputePassEncoder) => void) => void): void {
    const b = this.b, cells = this.dim.map(x => Math.ceil(x / 4)) as [number, number, number], parts = Math.max(1, Math.ceil(this.n / 64));
    const run = (k: string, e: [number, Res][], how: (c: GPUComputePassEncoder) => void, name = k) => { const g = this.bind(k, e), p = this.pipes[k]; go(name, c => { c.setPipeline(p); c.setBindGroup(0, g); how(c); }); };
    const over = (k: string, e: [number, Res][], name = k) => run(k, this.dense ? e : [...e, [10, b.LIST], [11, b.COUNT]], c => (this.dense ? c.dispatchWorkgroups(...cells) : c.dispatchWorkgroupsIndirect(b.ARGS, 0)), name);
    if (!this.dense) {
      enc.copyBufferToBuffer(b.LIST, 0, b.OLD, 0, b.OLD.size); enc.copyBufferToBuffer(b.COUNT, 0, b.OLDCOUNT, 0, 16); enc.copyBufferToBuffer(b.ARGS, 0, b.OLDARGS, 0, 16); this.dev.queue.writeBuffer(b.E, 0, new Uint32Array([++this.epoch]));
      run('reset', [[0, b.SU0], [1, b.D0], [2, b.D1], [3, this.view], [10, b.OLD], [11, b.OLDCOUNT]], c => c.dispatchWorkgroupsIndirect(b.OLDARGS, 0));
      run('begin', [[1, b.COUNT], [2, b.HARGS]], c => c.dispatchWorkgroups(1));
      run('homes', [[0, b.SU0], [12, b.E], [1, frame], [2, b.FLAG], [3, b.HOME], [4, b.HARGS]], c => c.dispatchWorkgroups(parts));
      run('near', [[0, b.SU0], [12, b.E], [1, b.HOME], [2, b.NEARBY], [3, b.LIST], [4, b.COUNT]], c => c.dispatchWorkgroupsIndirect(b.HARGS, 0));
      run('size', [[1, b.COUNT], [2, b.ARGS]], c => c.dispatchWorkgroups(1));
    }
    run('splat', [[0, b.SU0], [1, frame], [2, b.A]], c => c.dispatchWorkgroups(parts));
    over('field', [[0, b.SU0], [1, b.A], [2, b.D0]]); over('relax', [[0, b.SU0], [1, b.D0], [2, b.D1]], 'blur');
    for (let i = 0; i < SWEEPS; i++) over('relax', [[0, b.SU1], [1, i % 2 ? b.D0 : b.D1], [2, i % 2 ? b.D1 : b.D0]], 'spread');
    over('store', [[0, b.SU0], [1, b.D0], [2, this.view]]);
  }
  build(frame: GPUBuffer): void { const enc = this.dev.createCommandEncoder(); let c: GPUComputePassEncoder | null = null; this.encode(enc, frame, (_, run) => run((c ??= enc.beginComputePass()))); c!.end(); this.dev.queue.submit([enc.finish()]); }
  destroy(): void { Object.values(this.b).forEach(x => x.destroy()); this.tex.destroy(); }
}
