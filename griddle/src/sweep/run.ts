// run.ts — runs compiled nests on the GPU, `refresh` steps at a time. Each cycle first sorts particles into bins, one bin per
// 4 × 4 × 4 block, and lists the blocks they can reach before the next cycle. Then the steps are three dispatches each,
// over the bins, the blocks, and the bins again.
import { HEAD, cellShader, directShader, layoutOf, particleShader, resources } from './wgsl.ts';
import type { Layout, Schedule } from './wgsl.ts';
import type { Lowered, Nest } from './nest.ts';
import { lanesOf } from './ir.ts';
import type { Param, StateSpec } from './front.ts';

export type MakePipe = (code: string, label: string) => Promise<GPUComputePipeline>;
export type Go = (name: string, run: (c: GPUComputePassEncoder) => void) => void;
export interface SimGiven {
  dim: [number, number, number]; n: number;
  /** the first value of particle fields, all components of one particle together; what is missing starts at zero */
  init: Record<string, Float32Array>;
  /** the step each particle appears on */
  born: ArrayLike<number>;
  /** WGSL that declares `fn solidAt(c: vec3i) -> f32`, in metres, and its own bindings from 14 up */
  solid: { code: string; buffers: Record<string, GPUBuffer> };
}
const CONTROL = (L: Layout, S: Schedule, cap: number): Record<string, string> => ({
  // ARGS: how many bins. NEAR: how many active blocks, how many new ones, particles placed, slots used, out of slots.
  // Two buffers, because a dispatch may not write the buffer its own size comes from
  begin: `@group(0) @binding(2) var<storage, read_write> ARGS: array<vec4u>;
@group(0) @binding(3) var<storage, read_write> NEAR: array<vec4u>;
@compute @workgroup_size(1) fn main() { ARGS[0] = vec4u(0u, 1u, 1u, 0u); NEAR[0] = vec4u(0u, 1u, 1u, 0u); NEAR[1] = vec4u(0u, 1u, 1u, 0u); NEAR[2].x = 0u; }`,
  count: `${HEAD(0)}@group(0) @binding(2) var<storage, read> P: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> CNT: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> HOME: array<vec4u>;
@group(0) @binding(5) var<storage, read_write> ARGS: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> RANK: array<u32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= CY.live) { return; } let b = blockIx(vec3u(P[id.x * ${L.rows}u].xyz) >> vec3u(2u)); let r = atomicAdd(&CNT[b], 1u);
  if (r == 0u) { HOME[atomicAdd(&ARGS[0], 1u)] = vec4u(b, 0u, 0u, 0u); } RANK[id.x] = r;
}`,
  alloc: `@group(0) @binding(2) var<storage, read_write> CNT: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> HOME: array<vec4u>;
@group(0) @binding(4) var<storage, read_write> NEAR: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> START: array<u32>;
@compute @workgroup_size(1) fn main(@builtin(workgroup_id) wg: vec3u) {
  let b = HOME[wg.x].x; let n = atomicExchange(&CNT[b], 0u); let s = atomicAdd(&NEAR[8], n); HOME[wg.x] = vec4u(b, s, s + n, 0u); START[b] = s;
}`,
  place: `${HEAD(0)}@group(0) @binding(2) var<storage, read> P: array<vec4f>;
@group(0) @binding(3) var<storage, read> N: array<vec2u>;
@group(0) @binding(4) var<storage, read> RANK: array<u32>;
@group(0) @binding(5) var<storage, read> START: array<u32>;
@group(0) @binding(6) var<storage, read_write> P2: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> N2: array<vec2u>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= CY.live) { return; } let i = id.x * ${L.rows}u; let j = START[blockIx(vec3u(P[i].xyz) >> vec3u(2u))] + RANK[id.x];
  for (var r = 0u; r < ${L.rows}u; r++) { P2[j * ${L.rows}u + r] = P[i + r]; } N2[j] = N[id.x];
}`,
  // the box around a bin's particles, grown by the kernel's reach and the drift: only those blocks can be touched
  activate: `${HEAD(0)}@group(0) @binding(2) var<storage, read> P: array<vec4f>;
@group(0) @binding(3) var<storage, read> HOME: array<vec4u>;
@group(0) @binding(4) var<storage, read_write> TABLE: array<u32>;
@group(0) @binding(5) var<storage, read_write> MARK: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> LIST: array<u32>;
@group(0) @binding(7) var<storage, read_write> NEW: array<u32>;
@group(0) @binding(8) var<storage, read_write> BLOCK: array<u32>;
@group(0) @binding(9) var<storage, read_write> NEAR: array<atomic<u32>>;
const BIG = 1048576;
var<workgroup> LO: array<atomic<i32>, 3>; var<workgroup> HI: array<atomic<i32>, 3>;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let bin = HOME[wg.x];
  for (var k = bin.y + li; k < bin.z; k += 64u) { let c = vec3i(floor(P[k * ${L.rows}u].xyz)); for (var i = 0; i < 3; i++) { atomicMax(&LO[i], BIG - c[i]); atomicMax(&HI[i], c[i]); } }
  workgroupBarrier(); if (li != 0u) { return; }
  let lo = (vec3i(BIG) - vec3i(atomicLoad(&LO[0]), atomicLoad(&LO[1]), atomicLoad(&LO[2])) - ${1 + S.margin}) >> vec3u(2u);
  let hi = min((vec3i(atomicLoad(&HI[0]), atomicLoad(&HI[1]), atomicLoad(&HI[2])) + ${1 + S.margin}) >> vec3u(2u), vec3i(U.blocks) - 1);
  for (var z = max(lo.z, 0); z <= hi.z; z++) { for (var y = max(lo.y, 0); y <= hi.y; y++) { for (var x = max(lo.x, 0); x <= hi.x; x++) {
    let b = blockIx(vec3u(vec3i(x, y, z))); if (atomicExchange(&MARK[b], CY.id) == CY.id) { continue; }
    if (TABLE[b] == 0u) { let s = atomicAdd(&NEAR[9], 1u); if (s >= ${cap}u) { atomicStore(&NEAR[10], 1u); continue; } TABLE[b] = s + 1u; BLOCK[s] = b; NEW[atomicAdd(&NEAR[4], 1u)] = s; }
    LIST[atomicAdd(&NEAR[0], 1u)] = TABLE[b] - 1u;
  } } }
}`,
});
const PACK = (L: Layout) => `${HEAD(0)}struct Out { step: u32, dt: f32, a: u32, b: u32, }
@group(0) @binding(2) var<storage, read> P: array<vec4f>;
@group(0) @binding(3) var<storage, read> N: array<vec2u>;
@group(0) @binding(4) var<storage, read_write> Q: array<vec4f>;
@group(0) @binding(5) var<uniform> O: Out;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= U.n) { return; } let q = N[id.x]; Q[q.y] = vec4f(P[id.x * ${L.rows}u].xyz, select(-1.0, f32(O.step - q.x) * O.dt, q.x <= O.step));
}`;

export const SCHEDULE: Schedule = { refresh: 8, margin: 1, read: 'cache', group: 128, unroll: 2, fix: {} };
export class Sim {
  dev: GPUDevice; low: Lowered; L: Layout; S: Schedule; given: SimGiven; state: StateSpec; cap: number; blocks: [number, number, number];
  b: Record<string, GPUBuffer> = {}; step = 0; live = 0; cycles = 0; code: Record<string, string> = {}; private born: Uint32Array; private cur = 0;
  private pipes: Record<string, GPUComputePipeline> = {}; private groups = new Map<string, GPUBindGroup>(); private names = new Map<Nest, string>(); private queued = 0;
  private constructor(dev: GPUDevice, low: Lowered, state: StateSpec, given: SimGiven, S: Schedule) {
    this.dev = dev; this.low = low; this.state = state; this.given = given; this.L = layoutOf(state, low.grid); this.S = { ...S, fix: { ...low.fix, ...S.fix }, crowd: low.ranges.weight && low.grid.some(g => g.name === low.ranges.weight) ? { field: low.ranges.weight, most: low.occupancy } : undefined };
    this.blocks = given.dim.map(x => Math.ceil(x / 4)) as [number, number, number]; this.cap = this.blocks[0] * this.blocks[1] * this.blocks[2]; this.born = new Uint32Array(given.n);
  }
  static async create(dev: GPUDevice, pipe: MakePipe, low: Lowered, state: StateSpec, params: Param[], given: SimGiven, schedule: Partial<Schedule> = {}): Promise<Sim> {
    const s = new Sim(dev, low, state, given, { ...SCHEDULE, ...schedule }), { L, S } = s; Object.assign(s.code, CONTROL(L, S, s.cap), { pack: PACK(L) });
    const add = (n: Nest, tag: string) => { if (s.names.has(n)) return; const name = `${tag} ${n.label}`; s.names.set(n, name); s.code[name] = n.domain === 'particle' ? particleShader(n, L, S) : cellShader(n, L, S, n.domain === 'still' ? given.solid.code : undefined); };
    if (low.still) add(low.still, 'still'); low.first.forEach(n => add(n, 'first')); low.again.forEach(n => add(n, 'again')); low.last.forEach(n => add(n, 'last'));
    low.first.forEach(n => { s.code[`born ${n.label}`] = directShader(n, L, S, 'born'); });
    // equal text is compiled once: the last step differs from the others only in its last pass
    const made = new Map<string, Promise<GPUComputePipeline>>(); await Promise.all(Object.entries(s.code).map(async ([k, c]) => { const key = c.replace(/^\/\/.*\n/, ''); let p = made.get(key); if (!p) made.set(key, (p = pipe(c, k))); s.pipes[k] = await p; }));
    s.setup(params); return s;
  }
  private buf(name: string, size: number, usage: number = GPUBufferUsage.STORAGE): GPUBuffer { return (this.b[name] = this.dev.createBuffer({ label: name, size: Math.max(16, Math.ceil(size / 16) * 16), usage: usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC })); }
  private setup(params: Param[]): void {
    const { L, given: g, blocks, cap } = this, q = this.dev.queue, B = blocks[0] * blocks[1] * blocks[2], n = g.n;
    const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => g.born[a] - g.born[b] || a - b), P = new Float32Array(n * L.rows * 4), N = new Uint32Array(n * 2);
    order.forEach((i, j) => { this.born[j] = g.born[i]; N[2 * j] = g.born[i]; N[2 * j + 1] = i; for (const [f, x] of Object.entries(g.init)) { const m = lanesOf(this.state[f].ty); for (let c = 0; c < m; c++) { const w = L.row.get(`${f}.${c}`)!; P[(j * L.rows + w.row) * 4 + w.c] = x[i * m + c]; } } });
    for (const k of ['P0', 'P1']) q.writeBuffer(this.buf(k, P.byteLength), 0, P); for (const k of ['N0', 'N1']) q.writeBuffer(this.buf(k, N.byteLength), 0, N);
    this.buf('RANK', n * 4); for (const k of ['CNT', 'START', 'TABLE', 'MARK']) this.buf(k, B * 4); this.buf('HOME', B * 16); for (const k of ['LIST', 'NEW', 'BLOCK']) this.buf(k, cap * 4);
    this.buf('GA', cap * 256 * L.strides.sum); this.buf('GV', cap * 256 * L.strides.plain); this.buf('GS', cap * 256 * Math.max(1, L.strides.still)); this.buf('LOST', 16); this.buf('Q', n * 16); this.buf('O', 16, GPUBufferUsage.UNIFORM);
    for (const k of ['ARGS', 'NEAR']) this.buf(k, 48, GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT); this.buf('CY', 32, GPUBufferUsage.UNIFORM); this.buf('CYS', 32 * 1024);
    for (let i = 0; i <= this.S.refresh; i++) q.writeBuffer(this.buf(`T${i}`, 16, GPUBufferUsage.UNIFORM), 0, new Uint32Array([i, 0, 0, 0]));
    const uni = (name: string, slots: number[]) => { const u = new ArrayBuffer(32 + 16 * Math.max(1, Math.ceil(slots.length / 4))); new Uint32Array(u).set([...g.dim, n, ...blocks, 0]); new Float32Array(u).set(slots, 8); q.writeBuffer(this.buf(name, u.byteLength, GPUBufferUsage.UNIFORM), 0, u); };
    uni('U', []); for (const [k, name] of this.names) uni(`U ${name}`, k.pack(params)); this.low.first.forEach(k => uni(`U born ${k.label}`, k.pack(params)));
  }
  private group(name: string, cur: number, t = 0): GPUBindGroup {
    const code = this.code[name], uses = resources(code), key = `${name}|${cur}|${uses.some(u => u.name === 'T') ? t : ''}`; let g = this.groups.get(key); if (g) return g;
    const pick = (k: string): GPUBuffer => { const at: Record<string, string> = { P: `P${cur}`, N: `N${cur}`, P2: `P${1 - cur}`, N2: `N${1 - cur}`, T: `T${t}`, U: this.b[`U ${name}`] ? `U ${name}` : 'U' }; return this.given.solid.buffers[k] && !this.b[at[k] ?? k] ? this.given.solid.buffers[k] : name.startsWith('still') && this.given.solid.buffers[k] ? this.given.solid.buffers[k] : this.b[at[k] ?? k]; };
    g = this.dev.createBindGroup({ label: key, layout: this.pipes[name].getBindGroupLayout(0), entries: uses.map(u => ({ binding: u.binding, resource: { buffer: pick(u.name) } })) }); this.groups.set(key, g); return g;
  }
  /** how many particles exist before step `end` */
  private count(end: number): number { let a = 0, b = this.born.length; while (a < b) { const m = (a + b) >> 1; if (this.born[m] < end) a = m + 1; else b = m; } return a; }
  /** encode up to `refresh` steps. Without `go` they share one compute pass; with it, each dispatch is handed over by name */
  cycle(enc: GPUCommandEncoder, steps: number, go?: Go): void {
    if (steps > this.S.refresh) throw new Error(`a cycle has at most ${this.S.refresh} steps`);
    const prev = this.live, live = this.count(this.step + steps), at = this.queued++ % 1024; this.live = live; this.cycles++;
    let births = 0; for (let i = prev; i < live; i++) births += +(this.born[i] > this.step);
    this.dev.queue.writeBuffer(this.b.CYS, at * 32, new Uint32Array([this.step, live, births, this.cycles, prev, 0, 0, 0])); enc.copyBufferToBuffer(this.b.CYS, at * 32, this.b.CY, 0, 32);
    const pass = go ? null : enc.beginComputePass(), run = (name: string, cur: number, t: number, how: (c: GPUComputePassEncoder) => void) => { const f = (c: GPUComputePassEncoder) => { c.setPipeline(this.pipes[name]); c.setBindGroup(0, this.group(name, cur, t)); how(c); }; if (go) go(name, f); else f(pass!); };
    const over = (i: number) => (c: GPUComputePassEncoder) => (i ? c.dispatchWorkgroupsIndirect(this.b.NEAR, i * 16 - 16) : c.dispatchWorkgroupsIndirect(this.b.ARGS, 0)), each = (c: GPUComputePassEncoder) => c.dispatchWorkgroups(Math.max(1, Math.ceil(live / 64)));
    const old = this.cur, cur = (this.cur = 1 - old), nest = (n: Nest, t: number) => run(this.names.get(n)!, cur, t, over(n.domain === 'particle' ? 0 : n.domain === 'cell' ? 1 : 2));
    run('begin', old, 0, c => c.dispatchWorkgroups(1)); run('count', old, 0, each); run('alloc', old, 0, over(0)); run('place', old, 0, each); run('activate', cur, 0, over(0));
    if (this.low.still) nest(this.low.still, 0);
    this.low.first.forEach(n => nest(n, 0));
    for (let k = 0; k < steps; k++) {
      (k === steps - 1 ? this.low.last : this.low.again).forEach(n => nest(n, k));
      // whoever appears on the next step was not there to do its part of the fused pass: its rows are still in the old buffer
      if (k < steps - 1 && births) { let some = false; for (let i = prev; i < live && !some; i++) some = this.born[i] === this.step + k + 1; if (some) this.low.first.forEach(n => run(`born ${n.label}`, old, k + 1, c => c.dispatchWorkgroups(1))); }
    }
    pass?.end(); this.step += steps;
  }
  advance(steps: number): void { for (let k = 0; k < steps; ) { const enc = this.dev.createCommandEncoder(); for (let c = 0; c < 12 && k < steps; c++) { const m = Math.min(this.S.refresh, steps - k); this.cycle(enc, m); k += m; } this.dev.queue.submit([enc.finish()]); } }
  /** positions and ages in the order the particles were given, into a buffer of the caller's */
  pack(dt: number, into: GPUBuffer): void {
    this.dev.queue.writeBuffer(this.b.O, 0, new Uint32Array([this.step, new Uint32Array(new Float32Array([dt]).buffer)[0], 0, 0]));
    const enc = this.dev.createCommandEncoder(), c = enc.beginComputePass(); c.setPipeline(this.pipes.pack); c.setBindGroup(0, this.group('pack', this.cur)); c.dispatchWorkgroups(Math.max(1, Math.ceil(this.given.n / 64))); c.end();
    enc.copyBufferToBuffer(this.b.Q, 0, into, 0, Math.min(into.size, this.b.Q.size)); this.dev.queue.submit([enc.finish()]);
  }
  /** for tests: every field in the order the particles were given, and what went wrong */
  async read(): Promise<{ fields: Record<string, Float32Array>; lost: number; full: boolean; slots: number; home: number; active: number; crowded: boolean }> {
    const get = async (b: GPUBuffer) => { const m = this.dev.createBuffer({ size: b.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), c = this.dev.createCommandEncoder(); c.copyBufferToBuffer(b, 0, m, 0, b.size); this.dev.queue.submit([c.finish()]); await m.mapAsync(GPUMapMode.READ); const r = m.getMappedRange().slice(0); m.destroy(); return r; };
    const [P, N, lost, args, near] = await Promise.all([get(this.b[`P${this.cur}`]), get(this.b[`N${this.cur}`]), get(this.b.LOST), get(this.b.ARGS), get(this.b.NEAR)]), f = new Float32Array(P), id = new Uint32Array(N), w0 = new Uint32Array(near), fields: Record<string, Float32Array> = {};
    for (const [k, s] of Object.entries(this.state)) if (s.on === 'particle') { const m = lanesOf(s.ty), out = (fields[k] = new Float32Array(this.given.n * m)); for (let c = 0; c < m; c++) { const w = this.L.row.get(`${k}.${c}`)!; for (let j = 0; j < this.given.n; j++) out[id[2 * j + 1] * m + c] = f[(j * this.L.rows + w.row) * 4 + w.c]; } }
    return { fields, lost: new Uint32Array(lost)[0], crowded: new Uint32Array(lost)[1] !== 0, full: w0[10] !== 0, slots: w0[9], home: new Uint32Array(args)[0], active: w0[0] };
  }
  /** what went wrong so far, or null. The flags stay set, so asking after a film frame misses nothing that happened during it */
  async trouble(): Promise<string | null> {
    const m = this.dev.createBuffer({ size: 32, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), c = this.dev.createCommandEncoder(); c.copyBufferToBuffer(this.b.LOST, 0, m, 0, 16); c.copyBufferToBuffer(this.b.NEAR, 32, m, 16, 16); this.dev.queue.submit([c.finish()]);
    await m.mapAsync(GPUMapMode.READ); const [lost, crowded, , , , , full] = new Uint32Array(m.getMappedRange().slice(0)); m.destroy();
    const what = [lost ? `${lost} contributions fell outside the blocks of their bin` : '', full ? 'the pool of blocks is full' : '', crowded ? `a cell held more than ${this.low.occupancy} particles, more than its sums are scaled for` : ''].filter(Boolean); return what.length ? what.join('; ') : null;
  }
  destroy(): void { Object.values(this.b).forEach(b => b.destroy()); }
}
/** solids given as one number per cell */
export function solidGrid(dev: GPUDevice, dim: number[], d: Float32Array): SimGiven['solid'] {
  const b = dev.createBuffer({ size: Math.ceil(d.byteLength / 16) * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); dev.queue.writeBuffer(b, 0, d as any);
  return { code: `@group(0) @binding(14) var<storage, read> SOLID: array<f32>;\nfn solidAt(c: vec3i) -> f32 { let q = vec3u(clamp(c, vec3i(0), vec3i(${dim.map(x => x - 1).join(', ')}))); return SOLID[(q.z * ${dim[1]}u + q.y) * ${dim[0]}u + q.x]; }`, buffers: { SOLID: b } };
}
