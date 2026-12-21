// hand.ts — the solver of liquid.ts as first written by hand, one shader per pass on a dense grid. The compiled solver
// (compiled.ts) replaced it; this one stays as an oracle for tests and timings, and still runs a whole pour.
import type { Assembled } from '../render/assemble.ts';
import { FIELD, STRUCTS } from '../render/kernel.ts';
import { PACK, REFRESH, SIM } from './liquid.ts';
import type { MakePipe, Plan, Solver } from './run.ts';

const G = 9.81;
const OBSTACLES = (field: string) => STRUCTS + /* wgsl */ `
struct ObU { dim: vec3u, n: u32, lo: vec3f, h: f32, }
@group(0) @binding(0) var<uniform> U: ObU;
@group(0) @binding(1) var<storage, read> S: array<f32>;
@group(0) @binding(2) var<storage, read> OBJ: array<Obj>;
@group(0) @binding(3) var<storage, read_write> O: array<f32>;
` + field + FIELD + /* wgsl */ `
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= U.dim)) { return; } let p = U.lo + (vec3f(id) + 0.5) * U.h; var d = 1e3;
  for (var i = 0u; i < U.n; i++) { let ob = OBJ[i]; let far = length(max(max(ob.lo.xyz - p, p - ob.hi.xyz), vec3f(0.0))); if (far > 4.0 * U.h) { d = min(d, far); continue; } d = min(d, sdfD(ob.ix.x, toLocal(ob, p), ob.ix.y)); }
  O[(id.z * U.dim.y + id.y) * U.dim.x + id.x] = d;
}`;

export class Hand implements Solver {
  plan: Plan; dev: GPUDevice; done = 0; pipes: Record<string, GPUComputePipeline>; b: Record<string, GPUBuffer> = {}; groups: Record<string, GPUBindGroup> = {};
  private constructor(dev: GPUDevice, p: Plan, pipes: Record<string, GPUComputePipeline>) { this.dev = dev; this.plan = p; this.pipes = pipes; }
  static async create(dev: GPUDevice, p: Plan, a: Assembled, pipe: MakePipe): Promise<Hand> {
    if (p.physics.force || p.physics.tension || p.physics.heat) throw new Error('the hand-written solver knows only gravity, pressure and a constant viscosity');
    const names = [...Object.entries(SIM), ['pack', PACK], ['obstacles', OBSTACLES(a.field)]] as [string, string][], made = await Promise.all(names.map(([n, c]) => pipe(c, n)));
    const r = new Hand(dev, p, Object.fromEntries(names.map(([n], i) => [n, made[i]]))); r.setup(a); return r;
  }
  private buf(name: string, size: number, usage: number = GPUBufferUsage.STORAGE): GPUBuffer { return (this.b[name] = this.dev.createBuffer({ label: name, size: Math.max(16, Math.ceil(size / 16) * 16), usage: usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC })); }
  private setup(a: Assembled): void {
    const p = this.plan, N = p.dim[0] * p.dim[1] * p.dim[2], q = this.dev.queue;
    const u = new ArrayBuffer(64), F = new Float32Array(u), W = new Uint32Array(u);
    W.set([...p.dim, p.n]); F.set([...p.lo, p.h, p.dt, G, p.rho, p.mu, p.c * p.c], 4); W[13] = p.perFrame; F[14] = 0.02 * p.rho * p.c * p.c * 0.02; // F[13] is steps, F[14] tension
    const U = this.buf('U', 64, GPUBufferUsage.UNIFORM); q.writeBuffer(U, 0, u);
    const P = this.buf('P', p.particles.byteLength); q.writeBuffer(P, 0, p.particles as any);
    const g = this.buf('G', N * 16), V = this.buf('V', N * 16), O = this.buf('O', N * 4), K = this.buf('K', 16), Q = this.buf('Q', Math.max(1, p.n) * 16);
    const blocks = p.dim.map(x => Math.ceil(x / 4)).reduce((x, y) => x * y), LIST = this.buf('LIST', blocks * 4), FLAG = this.buf('FLAG', blocks * 4), ARGS = this.buf('ARGS', 16, GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT), ZERO = this.buf('ZERO', 16);
    if (blocks > 65535) throw new Error('the solver grid has too many blocks for one dispatch'); q.writeBuffer(ZERO, 0, new Uint32Array([0, 1, 1, 0]));
    const all: [GPUBuffer, number][] = [[U, 0], [P, 1], [g, 2], [V, 3], [O, 4], [K, 5], [Q, 6], [LIST, 7], [FLAG, 8], [ARGS, 9]];
    const uses: Record<string, number[]> = { splat: [0, 1, 2, 5], push: [0, 1, 2, 4, 5], grid: [0, 2, 3, 4, 7], mark: [0, 1, 5, 8], collect: [0, 7, 8, 9], gather: [0, 1, 3, 5], tick: [5], pack: [0, 1, 5, 6] };
    for (const [k, ix] of Object.entries(uses)) this.groups[k] = this.dev.createBindGroup({ layout: this.pipes[k].getBindGroupLayout(0), entries: ix.map(i => ({ binding: i, resource: { buffer: all[i][0] } })) });
    // solids → distance grid
    const ou = new ArrayBuffer(32); new Uint32Array(ou).set([...p.dim, a.nObjects]); new Float32Array(ou).set([...p.lo, p.h], 4);
    const OU = this.buf('OU', 32, GPUBufferUsage.UNIFORM), S = this.buf('S', a.slots.byteLength), OB = this.buf('OB', a.objects.byteLength);
    q.writeBuffer(OU, 0, ou); q.writeBuffer(S, 0, a.slots as any); q.writeBuffer(OB, 0, a.objects);
    const enc = this.dev.createCommandEncoder(), c = enc.beginComputePass();
    c.setPipeline(this.pipes.obstacles); c.setBindGroup(0, this.dev.createBindGroup({ layout: this.pipes.obstacles.getBindGroupLayout(0), entries: [OU, S, OB, O].map((buffer, binding) => ({ binding, resource: { buffer } })) })); c.dispatchWorkgroups(...(p.dim.map(x => Math.ceil(x / 4)) as [number, number, number])); c.end(); q.submit([enc.finish()]);
  }
  frame(): void {
    const p = this.plan, end = (this.done + 1) * p.perFrame;
    let live = p.n; // particles are in birth order within each source, so only a prefix can matter when there is one source
    if (this.sorted) { live = 0; let a = 0, b = p.n; while (a < b) { const m = (a + b) >> 1; if (p.particles[m * 20 + 3] < end) a = m + 1; else b = m; } live = a; }
    const wg = Math.max(1, Math.ceil(live / 64)), blocks = Math.ceil(p.dim.map(x => Math.ceil(x / 4)).reduce((x, y) => x * y) / 64), chunk = 6 * REFRESH;
    for (let s = 0; s < p.perFrame; s += chunk) {
      const enc = this.dev.createCommandEncoder(); let c!: GPUComputePassEncoder, open = false;
      for (let k = s; k < Math.min(p.perFrame, s + chunk); k++) {
        if ((k - s) % REFRESH === 0) {
          if (open) c.end(); enc.copyBufferToBuffer(this.b.ZERO, 0, this.b.ARGS, 0, 16); c = enc.beginComputePass(); open = true;
          c.setPipeline(this.pipes.mark); c.setBindGroup(0, this.groups.mark); c.dispatchWorkgroups(wg);
          c.setPipeline(this.pipes.collect); c.setBindGroup(0, this.groups.collect); c.dispatchWorkgroups(blocks);
        }
        for (const name of ['splat', 'push'] as const) { c.setPipeline(this.pipes[name]); c.setBindGroup(0, this.groups[name]); c.dispatchWorkgroups(wg); }
        c.setPipeline(this.pipes.grid); c.setBindGroup(0, this.groups.grid); c.dispatchWorkgroupsIndirect(this.b.ARGS, 0);
        c.setPipeline(this.pipes.gather); c.setBindGroup(0, this.groups.gather); c.dispatchWorkgroups(wg);
        c.setPipeline(this.pipes.tick); c.setBindGroup(0, this.groups.tick); c.dispatchWorkgroups(1);
      }
      c.end(); this.dev.queue.submit([enc.finish()]);
    }
    this.done++;
  }
  pack(into: GPUBuffer): void {
    const enc = this.dev.createCommandEncoder(), c = enc.beginComputePass(); c.setPipeline(this.pipes.pack); c.setBindGroup(0, this.groups.pack); c.dispatchWorkgroups(Math.max(1, Math.ceil(this.plan.n / 64))); c.end();
    enc.copyBufferToBuffer(this.b.Q, 0, into, 0, Math.min(into.size, this.b.Q.size)); this.dev.queue.submit([enc.finish()]);
  }
  async read(): Promise<Float32Array> { return readBuffer(this.dev, this.b.P); }
  private get sorted(): boolean { return (this._s ??= (() => { const a = this.plan.particles; for (let i = 23; i < a.length; i += 20) if (a[i] < a[i - 20]) return false; return true; })()); } private _s?: boolean;
  destroy(): void { Object.values(this.b).forEach(x => x.destroy()); }
}
export async function readBuffer(dev: GPUDevice, b: GPUBuffer): Promise<Float32Array> {
  const m = dev.createBuffer({ size: b.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), c = dev.createCommandEncoder(); c.copyBufferToBuffer(b, 0, m, 0, b.size); dev.queue.submit([c.finish()]);
  await m.mapAsync(GPUMapMode.READ); const f = new Float32Array(m.getMappedRange().slice(0)); m.destroy(); return f;
}
