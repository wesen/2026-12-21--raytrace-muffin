// run.ts — one pour: works out the domain, the time step and every particle's birth from a SceneData, then advances the
// solver (compiled.ts) a film frame at a time and keeps each frame, so scrubbing back costs nothing.
import type { SceneData } from '../api/scene.ts';
import type { LiquidImpl } from '../api/liquid.ts';
import type { Assembled } from '../render/assemble.ts';
import type { Problem } from '../problem.ts';
import { hash } from '../lang/program.ts';
import { PER_CELL, SURFACE } from './liquid.ts';
import { Compiled } from './compiled.ts';
import { Hand } from './hand.ts';
import { describe, strongest, viscosities } from './physics.ts';
import type { Physics } from './physics.ts';
import { rng } from '../api/random.ts';

export const FPS = 24;
export interface Plan {
  key: string; dim: [number, number, number]; lo: number[]; hi: number[]; h: number; dt: number; perFrame: number; frames: number;
  particles: Float32Array; n: number; mu: number; rho: number; c: number; vmax: number; problems: Problem[]; physics: Physics; viscosity: number | Function;
}
/** How many cells a pressure wave may cross in a step. Every check holds up to 1.1, except the speed of a film, which moves
 *  slowly with it: over several positions of the wall between grid points, 0.5 is on average as right as 0.3 or better, and
 *  its worst case is better at every cell size tried (scripts/sweep-film.ts) */
export const TUNE = { courant: 0.5 };
const G = 9.81, MAX_PARTICLES = 600_000, MAX_CELLS = 6_000_000;

/** `physics` is taken from the liquid if it has a field of that name */
export function plan(d: SceneData, a: Assembled, given?: Physics): Plan | null {
  if (!d.liquids.length) return null;
  const { liquid: L, name } = d.liquids[0], f = L.matter.flowing!, problems: Problem[] = [];
  const seconds = d.seconds || 3, frames = Math.max(1, Math.round(seconds * FPS));
  let h = L.cell;
  const physics = given ?? ('physics' in L ? (L as { physics?: Physics }).physics : undefined) ?? {}, heat = physics.heat, varies = heat && typeof f.viscosity === 'function';
  // the thickest it can get decides the time step
  const mu = varies ? viscosities(f.viscosity as Function, [Math.min(heat.start, heat.air, heat.solid), Math.max(heat.start, heat.air, heat.solid)])[1] : L._viscosity(), rho = f.density, T = Array.from({ length: 33 }, (_, i) => (i / 32) * seconds);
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
  const fall = Math.sqrt(v0 * v0 + 2 * G * drop), push0 = physics.force ? strongest(physics.force, lo, hi, fall) : 0, vmax = Math.sqrt(fall * fall + 2 * push0 * Math.hypot(...hi.map((x, i) => x - lo[i]))), c = Math.min(25, Math.max(5, 7 * vmax));
  const dt0 = Math.min((TUNE.courant * h) / (c + vmax), mu > 0 ? (0.1 * h * h * rho) / mu : 1, physics.tension ? 0.5 * Math.sqrt((rho * h ** 3) / (2 * Math.PI * physics.tension)) : 1), perFrame = Math.ceil(1 / FPS / dt0), dt = 1 / FPS / perFrame;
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
  const particles = out.length ? new Float32Array(out) : new Float32Array(20);
  const key = hash([dim, org, h, dt, mu, rho, c, frames, n].join() + '|' + a.obstacles.map(s => `${s._compiled().sdf.program.id}:${Array.from(s._compiled().sdf.data).join()}:${s.pos.join()}:${s.rot.join()}`).join('|') + '|' + sum(particles) + '|' + describe(physics, f.viscosity));
  return { key, dim: dim as any, lo: org, hi: org.map((x, i) => x + dim[i] * h), h, dt, perFrame, frames, particles, n, mu, rho, c, vmax, problems, physics, viscosity: f.viscosity };
}
const mm = (x: number) => `${+(x * 1000).toPrecision(3)} mm`;
const sum = (f: Float32Array) => { let a = 0; const u = new Uint32Array(f.buffer); for (let i = 0; i < u.length; i++) a = (Math.imul(a, 31) + u[i]) | 0; return a; };
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: number[]) => { const l = Math.hypot(...a); return a.map(x => x / l); };

type Pipe = GPUComputePipeline;
export type MakePipe = (code: string, label: string) => Promise<Pipe>;
/** what moves the particles. Both solvers take the same plan and leave the same particles, up to rounding */
export interface Solver { /** advance one film frame */ frame(): void; /** positions in cells, and ages or -1, in the plan's order */ pack(into: GPUBuffer): void; /** for tests: 20 numbers a particle, laid out as in the plan */ read(): Promise<Float32Array>; destroy(): void }
export class LiquidRun {
  plan: Plan; dev: GPUDevice; done = 0; frames: GPUBuffer[] = []; tex: GPUTexture; surfDim: [number, number, number]; surfH: number; hi: number[]; fine: number; shown = -1; solver: Solver;
  private pipes: Record<string, Pipe>; private b: Record<string, GPUBuffer> = {};
  private constructor(dev: GPUDevice, p: Plan, pipes: Record<string, Pipe>, solver: Solver) {
    this.dev = dev; this.plan = p; this.pipes = pipes; this.solver = solver;
    // a finer grid for the surface than for the motion, if there is room: a stream is often under two solver cells wide
    this.fine = p.dim[0] * p.dim[1] * p.dim[2] * 3.375 < 9e6 ? 1.5 : 1; this.surfDim = p.dim.map(x => Math.ceil(x * this.fine)) as any; this.surfH = p.h / this.fine; this.hi = p.lo.map((x, i) => x + this.surfDim[i] * this.surfH);
    this.tex = dev.createTexture({ size: this.surfDim, dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
    const M = this.surfDim[0] * this.surfDim[1] * this.surfDim[2]; this.buf('A', M * 20); this.buf('D0', M * 8); this.buf('D1', M * 8);
    for (const [k, step] of [['SU0', 0], ['SU1', 1]] as const) { const su = new ArrayBuffer(32); new Uint32Array(su).set([...this.surfDim, p.n]); new Float32Array(su).set([this.fine, 0.72 * this.fine, this.surfH, step], 4); dev.queue.writeBuffer(this.buf(k, 32, GPUBufferUsage.UNIFORM), 0, su); }
  }
  /** `by`: the solver compiled from src/sweep/mpm.ts, or the one written by hand that it is checked against */
  static async create(dev: GPUDevice, p: Plan, a: Assembled, pipe: MakePipe, by: 'compiled' | 'hand' = 'compiled'): Promise<LiquidRun> {
    const names = [['surf-splat', SURFACE.splat], ['surf-field', SURFACE.field], ['surf-relax', SURFACE.relax], ['surf-store', SURFACE.store]] as [string, string][];
    const [solver, ...made] = await Promise.all([by === 'hand' ? Hand.create(dev, p, a, pipe) : Compiled.create(dev, p, a, pipe), ...names.map(([n, c]) => pipe(c, n))] as [Promise<Solver>, ...Promise<Pipe>[]]);
    return new LiquidRun(dev, p, Object.fromEntries(names.map(([n], i) => [n, made[i]])), solver);
  }
  private buf(name: string, size: number, usage: number = GPUBufferUsage.STORAGE): GPUBuffer { return (this.b[name] = this.dev.createBuffer({ label: name, size: Math.max(16, Math.ceil(size / 16) * 16), usage: usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC })); }
  private bind(pipe: string, ...e: (GPUBuffer | GPUTextureView)[]): GPUBindGroup { return this.dev.createBindGroup({ layout: this.pipes[pipe].getBindGroupLayout(0), entries: e.map((r, i) => ({ binding: i, resource: 'size' in r ? { buffer: r as GPUBuffer } : (r as GPUTextureView) })) }); }
  get total(): number { return this.plan.frames; }
  /** simulate the next film frame */
  advance(): void {
    if (this.done >= this.plan.frames) return;
    this.solver.frame();
    const f = this.dev.createBuffer({ size: Math.max(1, this.plan.n) * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    this.solver.pack(f); this.frames.push(f); this.done++;
  }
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
  destroy(): void { this.solver.destroy(); Object.values(this.b).forEach(x => x.destroy()); this.frames.forEach(x => x.destroy()); this.tex.destroy(); }
}
