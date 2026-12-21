// run.ts — one pour: works out the domain, the time step and every particle's birth from a SceneData, then advances the
// solver a film frame at a time and keeps each frame, so scrubbing back costs nothing.
import type { SceneData } from '../api/scene.ts';
import type { LiquidImpl } from '../api/liquid.ts';
import type { Assembled } from '../render/assemble.ts';
import type { Problem } from '../problem.ts';
import { FIELD, STRUCTS } from '../render/kernel.ts';
import { hash } from '../lang/program.ts';
import { PACK, PER_CELL, REFRESH, SIM, SURFACE } from './liquid.ts';
import { rng } from '../api/random.ts';

export const FPS = 24;
export interface Plan {
  key: string; dim: [number, number, number]; lo: number[]; hi: number[]; h: number; dt: number; perFrame: number; frames: number;
  particles: Float32Array; n: number; mu: number; rho: number; c: number; vmax: number; problems: Problem[];
}
const G = 9.81, MAX_PARTICLES = 600_000, MAX_CELLS = 6_000_000;

export function plan(d: SceneData, a: Assembled): Plan | null {
  if (!d.liquids.length) return null;
  const { liquid: L, name } = d.liquids[0], f = L.matter.flowing!, problems: Problem[] = [];
  const seconds = d.seconds || 3, frames = Math.max(1, Math.round(seconds * FPS));
  let h = L.cell;
  const mu = L._viscosity(), rho = f.density, T = Array.from({ length: 33 }, (_, i) => (i / 32) * seconds);
  // ---- where: around the solids that are not furniture, up to the nozzle
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const add = (p: number[], r = 0) => p.forEach((x, i) => { lo[i] = Math.min(lo[i], x - r); hi[i] = Math.max(hi[i], x + r); });
  for (const s of a.obstacles) { const b = s.box; if (b[1][0] - b[0][0] < 0.45 && b[1][2] - b[0][2] < 0.45) { add(b[0]); add(b[1]); } }
  for (const j of L.jets) for (const t of T) add(j._at(t).p, j.d);
  for (const q of L.fills) { add(q.shape.box[0]); add(q.shape.box[1]); }
  const reach = L.reach || 0.012; for (const i of [0, 2]) { lo[i] -= reach; hi[i] += reach; } lo[1] -= 0.004; hi[1] += 0.008;
  const cells = () => [0, 1, 2].map(i => Math.ceil((hi[i] - lo[i]) / h) + 8);
  let dim = cells();
  if (dim[0] * dim[1] * dim[2] > MAX_CELLS) { const was = h; while (dim[0] * dim[1] * dim[2] > MAX_CELLS) { h *= 1.05; dim = cells(); } problems.push({ code: 'coarse', severity: 'warning', message: `${name}: at ${mm(was)} the solver would need more than ${MAX_CELLS / 1e6} million cells, so it runs at ${mm(h)}`, hint: 'make the space smaller with within(), or accept the coarser liquid' }); }
  const org = lo.map(x => x - 4 * h);
  // ---- how fast: a stiff but not rigid liquid. Pressure waves must cross less than a cell each step
  const drop = hi[1] - lo[1], v0 = Math.max(0, ...L.jets.flatMap(j => T.map(t => j._at(t).v)), ...L.fills.map(q => Math.hypot(...q.v)));
  const vmax = Math.sqrt(v0 * v0 + 2 * G * drop), c = Math.min(25, Math.max(5, 7 * vmax));
  const dt0 = Math.min((0.3 * h) / (c + vmax), mu > 0 ? (0.1 * h * h * rho) / mu : 1), perFrame = Math.ceil(1 / FPS / dt0), dt = 1 / FPS / perFrame;
  // ---- the particles, each with the step it is born on
  const out: number[] = [], vol = h ** 3 / PER_CELL, r = rng(4242), total = seconds;
  const push = (p: number[], birth: number, v: number[]) => { out.push((p[0] - org[0]) / h, (p[1] - org[1]) / h, (p[2] - org[2]) / h, birth, v[0], v[1], v[2], 0, ...new Array(12).fill(0)); };
  for (const q of L.fills) {
    const b = q.shape.box, s = h / 2;
    for (let x = b[0][0] + s / 2; x < b[1][0]; x += s) for (let y = b[0][1] + s / 2; y < b[1][1]; y += s) for (let z = b[0][2] + s / 2; z < b[1][2]; z += s) if (q.shape._dist(x, y, z) < -0.1 * h) push([x + r.pm(s * 0.2), y + r.pm(s * 0.2), z + r.pm(s * 0.2)], 0, q.v);
  }
  for (const j of L.jets) {
    if (j.d < 1.2 * h) problems.push({ code: 'thin-stream', severity: 'warning', message: `${name}: the stream is ${mm(j.d)} wide and the solver's cells are ${mm(h)}, so it will break into beads`, hint: `use detail(mm(${((j.d / 2) * 1000).toFixed(2)})) or a nozzle of ${mm(h * 1.6)}` });
    let owed = 0, k = 0;
    for (let s = 0; s < frames * perFrame && out.length / 20 < MAX_PARTICLES; s++) {
      const e = j._at(s * dt); owed += (e.q * dt) / vol;
      while (owed >= 1) {
        owed--; k++;
        const u = (0.5 + k * 0.7548776662466927) % 1, w = (0.5 + k * 0.5698402909980532) % 1, R = (j.d / 2) * Math.sqrt(u) * 0.92, A = 2 * Math.PI * w, dn = j.dir, side = Math.abs(dn[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
        const t1 = norm(cross(dn, side)), t2 = cross(dn, t1), along = r() * e.v * dt;
        push([0, 1, 2].map(i => e.p[i] + R * (Math.cos(A) * t1[i] + Math.sin(A) * t2[i]) + dn[i] * along), s, dn.map(x => x * e.v));
      }
    }
  }
  const n = out.length / 20;
  if (!n) problems.push({ code: 'dry', severity: 'warning', message: `${name} never pours: give it pour(…) or fill(…)` });
  if (n >= MAX_PARTICLES) problems.push({ code: 'many-particles', severity: 'warning', message: `${name}: stopped pouring at ${MAX_PARTICLES} particles` });
  const particles = new Float32Array(out.length ? out : 20);
  const key = hash([dim, org, h, dt, mu, rho, c, frames, n].join() + '|' + a.obstacles.map(s => `${s._compiled().sdf.program.id}:${Array.from(s._compiled().sdf.data).join()}:${s.pos.join()}:${s.rot.join()}`).join('|') + '|' + sum(particles));
  return { key, dim: dim as any, lo: org, hi: org.map((x, i) => x + dim[i] * h), h, dt, perFrame, frames, particles, n, mu, rho, c, vmax, problems };
}
const mm = (x: number) => `${+(x * 1000).toPrecision(3)} mm`;
const sum = (f: Float32Array) => { let a = 0; const u = new Uint32Array(f.buffer); for (let i = 0; i < u.length; i++) a = (Math.imul(a, 31) + u[i]) | 0; return a; };
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: number[]) => { const l = Math.hypot(...a); return a.map(x => x / l); };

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

type Pipe = GPUComputePipeline;
export class LiquidRun {
  plan: Plan; dev: GPUDevice; done = 0; frames: GPUBuffer[] = []; tex: GPUTexture; surfDim: [number, number, number]; surfH: number; hi: number[]; fine: number; shown = -1;
  private pipes: Record<string, Pipe>; private b: Record<string, GPUBuffer> = {}; private groups: Record<string, GPUBindGroup> = {};
  private constructor(dev: GPUDevice, p: Plan, pipes: Record<string, Pipe>) {
    this.dev = dev; this.plan = p; this.pipes = pipes;
    // a finer grid for the surface than for the motion, if there is room: a stream is often under two solver cells wide
    this.fine = p.dim[0] * p.dim[1] * p.dim[2] * 3.375 < 9e6 ? 1.5 : 1; this.surfDim = p.dim.map(x => Math.ceil(x * this.fine)) as any; this.surfH = p.h / this.fine; this.hi = p.lo.map((x, i) => x + this.surfDim[i] * this.surfH);
    this.tex = dev.createTexture({ size: this.surfDim, dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  }
  static async create(dev: GPUDevice, p: Plan, a: Assembled, pipe: (code: string, label: string) => Promise<Pipe>): Promise<LiquidRun> {
    const names = [...Object.entries(SIM), ['pack', PACK], ['surf-splat', SURFACE.splat], ['surf-field', SURFACE.field], ['surf-relax', SURFACE.relax], ['surf-store', SURFACE.store], ['obstacles', OBSTACLES(a.field)]] as [string, string][];
    const made = await Promise.all(names.map(([n, c]) => pipe(c, n)));
    const r = new LiquidRun(dev, p, Object.fromEntries(names.map(([n], i) => [n, made[i]])));
    r.setup(a); return r;
  }
  private buf(name: string, size: number, usage = GPUBufferUsage.STORAGE): GPUBuffer { return (this.b[name] = this.dev.createBuffer({ label: name, size: Math.max(16, Math.ceil(size / 16) * 16), usage: usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC })); }
  private bind(pipe: string, ...e: (GPUBuffer | GPUTextureView)[]): GPUBindGroup { return this.dev.createBindGroup({ layout: this.pipes[pipe].getBindGroupLayout(0), entries: e.map((r, i) => ({ binding: i, resource: 'size' in r ? { buffer: r as GPUBuffer } : (r as GPUTextureView) })).filter((_, i) => e[i] !== (null as any)) }); }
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
    c.setPipeline(this.pipes.obstacles); c.setBindGroup(0, this.bind('obstacles', OU, S, OB, O)); c.dispatchWorkgroups(...this.cells4()); c.end(); q.submit([enc.finish()]);
    // surface
    const M = this.surfDim[0] * this.surfDim[1] * this.surfDim[2]; this.buf('A', M * 20); this.buf('D0', M * 8); this.buf('D1', M * 8);
    for (const [k, step] of [['SU0', 0], ['SU1', 1]] as const) { const su = new ArrayBuffer(32); new Uint32Array(su).set([...this.surfDim, p.n]); new Float32Array(su).set([this.fine, 0.72 * this.fine, this.surfH, step], 4); q.writeBuffer(this.buf(k, 32, GPUBufferUsage.UNIFORM), 0, su); }
  }
  private cells4(): [number, number, number] { return this.plan.dim.map(x => Math.ceil(x / 4)) as any; }
  get total(): number { return this.plan.frames; }
  /** simulate the next film frame */
  advance(): void {
    if (this.done >= this.plan.frames) return;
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
    const f = this.dev.createBuffer({ size: this.b.Q.size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    const enc = this.dev.createCommandEncoder(), c = enc.beginComputePass(); c.setPipeline(this.pipes.pack); c.setBindGroup(0, this.groups.pack); c.dispatchWorkgroups(Math.max(1, Math.ceil(p.n / 64))); c.end();
    enc.copyBufferToBuffer(this.b.Q, 0, f, 0, f.size); this.dev.queue.submit([enc.finish()]);
    this.frames.push(f); this.done++;
  }
  private get sorted(): boolean { return (this._s ??= (() => { const a = this.plan.particles; for (let i = 23; i < a.length; i += 20) if (a[i] < a[i - 20]) return false; return true; })()); } private _s?: boolean;
  /** build the surface of a simulated frame into the texture the tracer reads */
  show(frame: number): boolean {
    const f = Math.min(frame, this.done - 1); if (f < 0 || f === this.shown) return false;
    const enc = this.dev.createCommandEncoder(), c = enc.beginComputePass(), cells = this.surfDim.map(x => Math.ceil(x / 4)) as [number, number, number], b = this.b;
    const go = (k: string, bufs: (GPUBuffer | GPUTextureView)[], n: [number, number, number]) => { c.setPipeline(this.pipes[k]); c.setBindGroup(0, this.bind(k, ...bufs)); c.dispatchWorkgroups(...n); };
    go('surf-splat', [b.SU0, this.frames[f], b.A], [Math.max(1, Math.ceil(this.plan.n / 64)), 1, 1]);
    go('surf-field', [b.SU0, b.A, b.D0], cells);
    go('surf-relax', [b.SU0, b.D0, b.D1], cells);
    for (let i = 0; i < 7; i++) go('surf-relax', [b.SU1, i % 2 ? b.D0 : b.D1, i % 2 ? b.D1 : b.D0], cells);
    go('surf-store', [b.SU0, b.D0, this.tex.createView()], cells);
    c.end(); this.dev.queue.submit([enc.finish()]); this.shown = f; return true;
  }
  destroy(): void { Object.values(this.b).forEach(x => x.destroy()); this.frames.forEach(x => x.destroy()); this.tex.destroy(); }
}
