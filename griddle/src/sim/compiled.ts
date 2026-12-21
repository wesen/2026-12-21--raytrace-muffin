// compiled.ts — a pour run by the solver compiled from src/sweep/mpm.ts: binds the plan's numbers, the particles and the
// scene's solids to it.
import type { Assembled } from '../render/assemble.ts';
import { FIELD as FIELD_WGSL, STRUCTS } from '../render/kernel.ts';
import { runModule } from '../lang/instrument.ts';
import { mpm } from '../sweep/mpm.ts';
import type { MpmGiven } from '../sweep/mpm.ts';
import { SKIN } from './physics.ts';
import { lower } from '../sweep/nest.ts';
import { Sim } from '../sweep/run.ts';
import type { SimGiven } from '../sweep/run.ts';
import type { Schedule } from '../sweep/wgsl.ts';
import { FORGET, PER_CELL } from './liquid.ts';
import type { MakePipe, Plan, Solver } from './run.ts';

/** the solids' distance at the centre of any cell, straight from the scene's kernels: no grid of it is stored */
export function sceneSolid(dev: GPUDevice, p: Plan, a: Assembled): SimGiven['solid'] {
  const buf = (data: ArrayBufferView | ArrayBuffer) => { const b = dev.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); dev.queue.writeBuffer(b, 0, data as any); return b; };
  const f = (x: number) => { const s = String(Math.fround(x)); return /[.e]/.test(s) ? s : `${s}.0`; };
  return {
    buffers: { S: buf(a.slots), OBJ: buf(a.objects) },
    code: `${STRUCTS}@group(0) @binding(14) var<storage, read> S: array<f32>;\n@group(0) @binding(15) var<storage, read> OBJ: array<Obj>;\n${a.field}${FIELD_WGSL}
fn solidAt(c: vec3i) -> f32 {
  let p = vec3f(${p.lo.map(f).join(', ')}) + (vec3f(c) + 0.5) * ${f(p.h)}; var d = 1e3;
  for (var i = 0u; i < ${a.nObjects}u; i++) { let ob = OBJ[i]; let far = length(max(max(ob.lo.xyz - p, p - ob.hi.xyz), vec3f(0.0))); if (far > 4.0 * ${f(p.h)}) { d = min(d, far); continue; } d = min(d, sdfD(ob.ix.x, toLocal(ob, p), ob.ix.y)); }
  return d;
}\n`,
  };
}
/** the start of the particles, field by field, from the plan's 20 numbers each */
export function start(p: Plan): Pick<SimGiven, 'n' | 'init' | 'born'> {
  const n = Math.max(1, p.n), x = new Float32Array(n * 3), v = new Float32Array(n * 3), born = new Uint32Array(n);
  for (let i = 0; i < n; i++) { born[i] = p.n ? p.particles[i * 20 + 3] : 0xffffffff; for (let k = 0; k < 3; k++) { x[i * 3 + k] = p.particles[i * 20 + k]; v[i * 3 + k] = p.particles[i * 20 + 4 + k]; } }
  return { n, init: { x, v }, born };
}
/** the plan's optional physics in the solver's units */
function extras(p: Plan): Partial<MpmGiven> {
  const { force, tension, heat } = p.physics, mu = p.viscosity, rate = (w: number) => w / (p.rho * (heat!.capacity ?? 2500) * SKIN * p.h);
  return {
    lo: p.lo, rho: p.rho, ...(force ? { force } : {}), ...(tension ? { skin: tension / p.rho } : {}),
    ...(heat ? { viscosity: typeof mu === 'function' ? mu : constant(mu), heat: { start: heat.start, air: heat.air - heat.start, solid: heat.solid - heat.start, airRate: rate(heat.toAir ?? 15), solidRate: rate(heat.toSolid ?? 300), range: [Math.min(0, heat.air - heat.start, heat.solid - heat.start), Math.max(0, heat.air - heat.start, heat.solid - heat.start)] as [number, number] } } : {}),
  };
}
const { constant } = runModule('constant.js', 'export const constant = mu => T => mu;', {}) as { constant: (mu: number) => Function };
export class Compiled implements Solver {
  sim: Sim; plan: Plan; /** set when a finished frame cannot be trusted */ trouble: string | null = null;
  private constructor(sim: Sim, plan: Plan) { this.sim = sim; this.plan = plan; }
  static async create(dev: GPUDevice, p: Plan, a: Assembled, pipe: MakePipe, schedule: Partial<Schedule> = {}): Promise<Compiled> {
    const c2 = p.c * p.c, s = mpm({ h: p.h, dt: p.dt, g: 9.81, nu: p.mu / p.rho, c2, tension: 0.0004 * c2, forget: FORGET, limit: 0.12, full: PER_CELL, dim: p.dim, ...extras(p) });
    return new Compiled(await Sim.create(dev, pipe, lower(s), s.state, s.params, { dim: p.dim, ...start(p), solid: sceneSolid(dev, p, a) }, schedule), p);
  }
  frame(): void {
    this.sim.advance(this.plan.perFrame);
    // the answer arrives a little later; if the run is gone by then, nobody needs it
    this.sim.trouble().then(what => { if (what && !this.trouble) { this.trouble = what; console.warn(`liquid: ${what}. The picture may be wrong from here on`); } }, () => {});
  }
  pack(into: GPUBuffer): void { this.sim.pack(this.plan.dt, into); }
  async read(): Promise<Float32Array> {
    const what = await this.sim.trouble(); if (what) throw new Error(what);
    const { fields: f } = await this.sim.read(), out = new Float32Array(this.sim.given.n * 20);
    for (let i = 0; i < this.sim.given.n; i++) { for (let k = 0; k < 3; k++) { out[i * 20 + k] = f.x[i * 3 + k]; out[i * 20 + 4 + k] = f.v[i * 3 + k]; for (let c = 0; c < 3; c++) out[i * 20 + 8 + 4 * c + k] = f.C[i * 9 + 3 * c + k]; } const b = this.sim.given.born[i]; out[i * 20 + 3] = b; out[i * 20 + 7] = Math.max(0, this.sim.step - b) * this.plan.dt; out[i * 20 + 11] = f.own[i]; }
    return out;
  }
  /** one field in the plan's order, for tests: T, own, … */
  async field(name: string): Promise<Float32Array> { const f = (await this.sim.read()).fields[name]; return name === 'T' ? f.map(x => x + this.plan.physics.heat!.start) : f; }
  destroy(): void { this.sim.destroy(); Object.values(this.sim.given.solid.buffers).forEach(b => b.destroy()); }
}
