// engine.ts — owns the GPU: pipelines (cached by their text), buffers, the liquid run, accumulation and display. The same
// class runs in the browser and, through Dawn, in Node; tests and thumbnails use the latter.
import type { SceneData } from '../api/scene.ts';
import { assemble } from './assemble.ts';
import type { Assembled } from './assemble.ts';
import { DENOISE, DISPLAY, TRACER } from './kernel.ts';
import { LiquidRun, plan, FPS } from '../sim/run.ts';
import { bake, type Baked } from './bake.ts';
import { BINS, INSPECT, SHOW, scale } from './inspect.ts';
import type { Inspect, InspectReport } from './inspect.ts';
import type { Problem } from '../problem.ts';
void TRACER;

export interface LoadReport { compiled: number; reused: boolean; ms: number; simulated: 'kept' | 'restarted' | 'none' }
export interface View { exposure: number; view: 0 | 1 | 2 | 3; denoise: boolean }
const V = { sub: (a: number[], b: number[]) => a.map((x, i) => x - b[i]), dot: (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0), len: (a: number[]) => Math.hypot(...a), norm: (a: number[]) => { const l = Math.hypot(...a) || 1; return a.map(x => x / l); }, cross: (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] };

export class Engine {
  dev: GPUDevice; w = 0; h = 0; spp = 0; seed = 1; data: SceneData | null = null; asm: Assembled | null = null; run: LiquidRun | null = null;
  /** how light bent by glass or a mirror is found; settled in load() from what the scene asks for and holds */
  caustics: 'photons' | 'path' | 'off' = 'off';
  exposure = 1; metered = false; shaderErrors: string[] = []; problems: Problem[] = [];
  cam: { pos: number[]; look: number[] } | null = null; // an orbiting viewer, instead of the scene's own camera
  private pipes = new Map<string, Promise<GPUComputePipeline>>(); private b: Record<string, GPUBuffer> = {}; private out!: GPUTexture; private none: GPUTexture; private blank: GPUTexture; private grids: Baked | null = null; baking = true; bakeInfo = ''; private smp: GPUSampler;
  private group: GPUBindGroup | null = null; private trace!: GPUComputePipeline; private shoot: GPUComputePipeline | null = null; private shootGroup: GPUBindGroup | null = null; private frame = 0;
  constructor(dev: GPUDevice) {
    this.dev = dev; this.smp = dev.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.none = dev.createTexture({ size: [1, 1, 1], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING }); this.blank = dev.createTexture({ size: [1, 1], format: 'rg32uint', usage: GPUTextureUsage.TEXTURE_BINDING });
  }
  pipeline = (code: string, label: string, entryPoint = 'main'): Promise<GPUComputePipeline> => {
    const key = entryPoint + code; let p = this.pipes.get(key);
    if (!p) {
      p = (async () => {
        const module = this.dev.createShaderModule({ code, label }), info = await module.getCompilationInfo();
        const bad = info.messages.filter(m => m.type === 'error');
        if (bad.length) { const lines = code.split('\n'); throw new Error(`${label}: ${bad.slice(0, 4).map(m => `line ${m.lineNum}: ${m.message}\n    ${lines[m.lineNum - 1]?.trim().slice(0, 160)}`).join('\n')}`); }
        return this.dev.createComputePipelineAsync({ label, layout: 'auto', compute: { module, entryPoint } });
      })();
      this.pipes.set(key, p); p.catch(() => this.pipes.delete(key));
      if (this.pipes.size > 80) this.pipes.delete(this.pipes.keys().next().value!);
    }
    return p;
  };
  private put(name: string, data: ArrayBuffer | ArrayBufferView, usage = GPUBufferUsage.STORAGE): GPUBuffer {
    const size = Math.max(16, Math.ceil(data.byteLength / 16) * 16); let b = this.b[name];
    if (!b || b.size < size) { b?.destroy(); b = this.b[name] = this.dev.createBuffer({ label: name, size, usage: usage | GPUBufferUsage.COPY_DST }); this.group = null; }
    this.dev.queue.writeBuffer(b, 0, data as any); return b;
  }
  private storage(name: string, size: number): void { if (this.b[name]?.size === size) return; this.b[name]?.destroy(); this.b[name] = this.dev.createBuffer({ label: name, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }); this.group = null; }
  resize(w: number, h: number): void {
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    for (const n of ['acc', 'aoa', 'aon', 't0', 't1']) { this.b[n]?.destroy(); this.b[n] = this.dev.createBuffer({ label: n, size: w * h * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }); }
    this.out?.destroy(); this.out = this.dev.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC });
    this.group = null; this.restart();
  }
  restart(): void { this.frame = 0; this.spp = 0; }
  /** take a new version of the scene. Only what changed is redone */
  async load(d: SceneData): Promise<LoadReport> {
    const t0 = performance.now(), a = assemble(d, this.baking), reused = this.asm?.shader === a.shader;
    const p = plan(d, a);
    const C = d.look.caustics, mapped = (C === 'auto' || C === 'photons') && d.lights.length > 0 && (a.targets.length > 0 || !!a.liquid?.med[3]);
    this.caustics = mapped ? 'photons' : C === 'path' ? 'path' : 'off';
    [this.trace, this.shoot] = await Promise.all([this.pipeline(a.shader, 'tracer'), mapped ? this.pipeline(a.shader, 'photons', 'photons') : null]);
    this.storage('grid', mapped ? 262144 * 9 * 4 : 16); this.storage('pho', mapped ? 131072 * 48 : 16);
    let simulated: LoadReport['simulated'] = 'none';
    if (!p) { this.run?.destroy(); this.run = null; } else if (this.run?.plan.key === p.key) simulated = 'kept'; else { const next = await LiquidRun.create(this.dev, p, a, this.pipeline); this.run?.destroy(); this.run = next; simulated = 'restarted'; }
    this.data = d; this.asm = a; this.problems = [...a.problems, ...(p?.problems ?? [])];
    this.put('slots', a.slots); await this.rebake(a); this.put('objs', a.objects); this.put('lits', a.lights);
    this.group = null; this.metered = d.look.exposure !== 'auto'; if (d.look.exposure !== 'auto') this.exposure = d.look.exposure;
    this.restart();
    return { compiled: this.pipes.size, reused, ms: performance.now() - t0, simulated };
  }
  /** the grids that stand in for costly shapes (bake.ts), as every shader that asks for distances wants them */
  private stands(): GPUBindGroupEntry[] { const g = this.grids; return [{ binding: 11, resource: (g?.index ?? this.blank).createView() }, { binding: 19, resource: (g?.pool ?? this.none).createView() }]; }
  private async rebake(a: Assembled): Promise<void> {
    this.grids?.free(); this.grids = this.baking ? await bake(this.dev, a, this.pipeline) : null; this.bakeInfo = this.grids?.info ?? '';
  }
  /** show the liquid at time t (seconds); simulates up to it if needed. Returns whether it is there yet */
  seek(t: number, budget = Infinity): boolean {
    const r = this.run; if (!r) return true;
    const want = Math.min(r.total - 1, Math.max(0, Math.round(t * FPS) - 1));
    for (let k = 0; r.done <= want && k < budget; k++) r.advance();
    if (r.show(want)) { this.group = null; this.restart(); }
    return r.done > want;
  }
  /** simulate up to t and show it, never handing the GPU more than one frame at a time: a long queue looks like a hang to the driver, which then takes the device away */
  async reach(t: number, each?: (done: number, total: number) => void): Promise<void> { while (!this.seek(t, 1)) { await this.idle(); each?.(this.run!.done, this.run!.total); } await this.idle(); }
  private uniforms(): void {
    const d = this.data!, a = this.asm!, c = d.camera, L = d.look, u = new Float32Array(56), W = new Uint32Array(u.buffer);
    const pos = this.cam?.pos ?? c.pos, look = this.cam?.look ?? c.look, z = V.norm(V.sub(look, pos)), x = V.norm(V.cross(z, [0, 1, 0])), y = V.cross(x, z);
    const s = Math.max(c.focal * 1.05, V.dot(V.sub(c.focus, pos), z)), image = (c.focal * s) / (s - c.focal);
    u.set([this.w, this.h, this.frame, this.seed, ...pos, c.focal / (2 * c.f), ...x, 0.018 / image, ...y, s, ...z, c.blades], 0);
    const k = d.sky.power; u.set([...d.sky.top.map(v => v * k), L.bounces, ...d.sky.horizon.map(v => v * k), { path: 0, off: 1, photons: 2 }[this.caustics], ...d.sky.ground.map(v => v * k), 12 / Math.max(this.exposure, 1e-3)], 20);
    const r = this.run, on = !!r && r.shown >= 0;
    if (r && on) u.set([...r.plan.lo, 1, ...r.hi, r.surfH], 32);
    if (a.liquid) { u.set(a.liquid.med, 40); W.set([a.liquid.matId, a.liquid.slotBase, 0, 0], 44); u[46] = a.liquid.spread; }
    // the liquid is one more target; its box is the solver's, so aim is poor but nothing is missed
    let targets = a.targets.length; if (this.shoot && r && on && a.liquid?.med[3]) { const c = r.plan.lo.map((x, i) => (x + r.hi[i]) / 2); this.dev.queue.writeBuffer(this.b.lits, (a.nLights + targets) * 80, new Float32Array([...c, 0.5 * Math.hypot(...r.hi.map((x, i) => x - r.plan.lo[i]))])); targets++; }
    W.set([a.nObjects, a.nLights, this.shoot ? targets : 0, 0], 48);
    if (this.shoot) { const size = a.targets.length ? Math.max(...a.targets.map(t => t[3])) : 0.05; u[51] = Math.min(0.03 * size, 0.004) * (this.frame + 1) ** -0.15; }
    this.put('uni', u, GPUBufferUsage.UNIFORM);
  }
  /** add samples to the picture */
  sample(n = 1): void {
    for (let i = 0; i < n; i++) {
      this.uniforms();
      const b = this.b;
      this.group ??= this.dev.createBindGroup({ layout: this.trace.getBindGroupLayout(0), entries: [...[b.uni, b.slots, b.objs, b.lits, b.acc, b.aoa, b.aon].map((buffer, binding) => ({ binding, resource: { buffer } })), { binding: 7, resource: (this.run && this.run.shown >= 0 ? this.run.tex : this.none).createView() }, { binding: 8, resource: this.smp }, { binding: 9, resource: { buffer: b.grid } }, { binding: 10, resource: { buffer: b.pho } }, ...this.stands()] });
      const enc = this.dev.createCommandEncoder();
      if (this.shoot) {
        this.shootGroup = this.dev.createBindGroup({ layout: this.shoot.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: b.uni } }, { binding: 1, resource: { buffer: b.slots } }, { binding: 2, resource: { buffer: b.objs } }, { binding: 3, resource: { buffer: b.lits } }, { binding: 7, resource: (this.run && this.run.shown >= 0 ? this.run.tex : this.none).createView() }, { binding: 8, resource: this.smp }, { binding: 9, resource: { buffer: b.grid } }, { binding: 10, resource: { buffer: b.pho } }, ...this.stands()] });
        enc.clearBuffer(b.grid); const q = enc.beginComputePass(); q.setPipeline(this.shoot); q.setBindGroup(0, this.shootGroup); q.dispatchWorkgroups(131072 / 64); q.end();
      }
      const c = enc.beginComputePass(); c.setPipeline(this.trace); c.setBindGroup(0, this.group); c.dispatchWorkgroups(Math.ceil(this.w / 8), Math.ceil(this.h / 8)); c.end();
      this.dev.queue.submit([enc.finish()]); this.frame++; this.spp++;
    }
  }
  async read(name: string): Promise<Float32Array> {
    const size = this.b[name].size, buf = this.dev.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = this.dev.createCommandEncoder();
    enc.copyBufferToBuffer(this.b[name], 0, buf, 0, size); this.dev.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ); const f = new Float32Array(buf.getMappedRange().slice(0)); buf.destroy(); return f;
  }
  /** set the exposure from what has been rendered: the middle of the picture counts most, the brightest spots not at all */
  async meter(): Promise<void> {
    // blocks, not pixels: after two samples a single pixel is mostly noise, and the unlucky black ones would win the average
    const f = await this.read('acc'), n = Math.max(6, Math.round(this.w / 40)), v: [number, number][] = [];
    for (let y = 0; y < this.h; y += n) for (let x = 0; x < this.w; x += n) {
      let l = 0, c = 0; for (let b = y; b < Math.min(this.h, y + n); b++) for (let a = x; a < Math.min(this.w, x + n); a++) { const i = (b * this.w + a) * 4; l += (0.2126 * f[i] + 0.7152 * f[i + 1] + 0.0722 * f[i + 2]) / Math.max(1, f[i + 3]); c++; }
      const dx = (x + n / 2) / this.w - 0.5, dy = (y + n / 2) / this.h - 0.55; v.push([l / c, Math.exp(-6 * (dx * dx + dy * dy))]);
    }
    v.sort((p, q) => p[0] - q[0]); const cut = Math.max(v[Math.floor(v.length * 0.96)][0], 1e-6), floor = cut * 0.01;
    let s = 0, w = 0; for (const [l, k] of v) { s += k * Math.log(Math.min(Math.max(l, floor), cut)); w += k; }
    this.exposure = 0.17 / Math.exp(s / w); this.metered = true;
  }
  async display(v: Partial<View> = {}): Promise<GPUTexture> {
    const L = this.data!.look, view = v.view ?? 0, den = (v.denoise ?? true) && view === 0 && this.spp < 2048, passes = den ? (this.spp < 64 ? 5 : this.spp < 256 ? 4 : 3) : 0;
    const [D, O] = await Promise.all([this.pipeline(DENOISE, 'denoise'), this.pipeline(DISPLAY, 'display')]);
    const post = (step: number) => new Float32Array([this.w, this.h, step, (v.exposure ?? this.exposure) * 2 ** L.ev, Math.max(1, this.spp), L.tone === 'film' ? 0 : L.tone === 'agx' ? 1 : 2, L.warm, L.grain, L.vignette, view, 3, 0]);
    const enc = this.dev.createCommandEncoder(); let src = this.b.acc;
    for (let i = 0; i <= passes; i++) {
      const last = i === passes, u = this.put(`post${i}`, post(last ? +den : 1 << i), GPUBufferUsage.UNIFORM), dst = i % 2 ? this.b.t1 : this.b.t0, p = last ? O : D;
      const g = this.dev.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [u, src, this.b.aoa, this.b.aon].map((buffer, binding) => ({ binding, resource: { buffer } }) as GPUBindGroupEntry).concat({ binding: 4, resource: last ? this.out.createView() : { buffer: dst } }) });
      const c = enc.beginComputePass(); c.setPipeline(p); c.setBindGroup(0, g); c.dispatchWorkgroups(Math.ceil(this.w / 8), Math.ceil(this.h / 8)); c.end(); src = dst;
    }
    this.dev.queue.submit([enc.finish()]); return this.out;
  }
  /** draw the state of the simulation instead of the picture (see inspect.ts). Nothing is sampled, and the picture is kept */
  async inspect(o: Inspect): Promise<{ screen: GPUTexture; report: InspectReport | null }> {
    const a = this.asm!, r = this.run, code = a.shader + INSPECT, P = await Promise.all(['inspectClay', 'inspectDots', 'inspectShow'].map(e => this.pipeline(code, e, e))), b = this.b; this.uniforms();
    const px = this.w * this.h; this.storage('clay', px * 16); this.storage('dot', px * 4); this.storage('tally', (BINS + 4) * 4); this.storage('nobody', 16);
    const on = !!r && r.shown >= 0, p = r?.plan, h = p?.h ?? 1e-3, lo = p?.lo ?? [0, 0, 0], hi = p?.hi ?? [1, 1, 1], eye = this.cam?.pos ?? this.data!.camera.pos, S = scale(o.by, h, this.data!.seconds || 1);
    const near = Math.hypot(...eye.map((x, i) => Math.max(lo[i] - x, 0, x - hi[i]))), far = Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map(k => Math.hypot(...eye.map((x, i) => ((k >> i) & 1 ? hi : lo)[i] - x))));
    const u = new Float32Array(20), W = new Uint32Array(u.buffer), J = new Int32Array(u.buffer); u.set([...lo, h, ...(p?.dim ?? [0, 0, 0]), 0, near, far, S.lo, S.hi]); J[12] = o.cut ? 'xyz'.indexOf(o.cut.axis) : -1; u[13] = o.cut?.at ?? 0; W.set([SHOW.indexOf(o.by), on ? p!.n : 0], 14); u[16] = 1 / FPS; W.set([+S.log, +(o.surface ?? false)], 17);
    this.put('look', u, GPUBufferUsage.UNIFORM); this.dev.queue.writeBuffer(b.dot, 0, new Uint32Array(px).fill(0xffffffff));
    const now = on ? r!.frames[r!.shown] : b.nobody, before = on ? r!.frames[Math.max(0, r!.shown - 1)] : b.nobody, buf = (k: number, buffer: GPUBuffer) => ({ binding: k, resource: { buffer } }) as GPUBindGroupEntry, tex = (k: number, t: GPUTexture) => ({ binding: k, resource: t.createView() }) as GPUBindGroupEntry;
    const base = [buf(0, b.uni), buf(1, b.slots), buf(2, b.objs)], enc = this.dev.createCommandEncoder(); enc.clearBuffer(b.tally);
    const go = (k: number, entries: GPUBindGroupEntry[], x: number, y = 1) => { const c = enc.beginComputePass(); c.setPipeline(P[k]); c.setBindGroup(0, this.dev.createBindGroup({ layout: P[k].getBindGroupLayout(0), entries })); c.dispatchWorkgroups(x, y); c.end(); };
    const wx = Math.ceil(this.w / 8), wy = Math.ceil(this.h / 8), groups = Math.ceil((on ? p!.n : 0) / 64);
    go(0, [...base, tex(7, on ? r!.tex : this.none), { binding: 8, resource: this.smp }, ...this.stands(), buf(12, b.look), buf(13, b.clay)], wx, wy);
    if (groups) go(1, [...base, buf(12, b.look), buf(14, now), buf(15, before), buf(16, b.dot), buf(17, b.tally)], Math.min(groups, 65535), Math.ceil(groups / 65535));
    go(2, [buf(0, b.uni), buf(12, b.look), buf(13, b.clay), buf(16, b.dot), tex(18, this.out)], wx, wy);
    this.dev.queue.submit([enc.finish()]); if (!on) return { screen: this.out, report: null };
    const T = new Uint32Array((await this.read('tally')).buffer), n = T[BINS]; let half = 0, sum = 0; while (half < BINS - 1 && (sum += T[half]) < n / 2) half++;
    const back = (t: number) => (S.log ? S.lo * (S.hi / S.lo) ** t : S.lo + t * (S.hi - S.lo)), say = (x: number) => (S.unit === 's' ? `${+x.toFixed(1)} s` : S.unit === 'm' ? `${+(x * 1e3).toPrecision(2)} mm` : x < 0.0999 ? `${+(x * 1e3).toPrecision(2)} mm/s` : `${+x.toPrecision(2)} m/s`), ticks = [0, 0.25, 0.5, 0.75, 1];
    return { screen: this.out, report: { by: o.by, drawn: n, median: back(half / (BINS - 1)), most: new Float32Array(T.buffer)[BINS + 2], inside: T[BINS + 1], unit: S.unit, legend: ticks.map(t => [t, say(back(t))]) } };
  }
  async pixels(v: Partial<View> & { inspect?: Inspect } = {}): Promise<Uint8Array> {
    const t = v.inspect ? (await this.inspect(v.inspect)).screen : await this.display(v), row = Math.ceil((this.w * 4) / 256) * 256, buf = this.dev.createBuffer({ size: row * this.h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = this.dev.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: t }, { buffer: buf, bytesPerRow: row }, [this.w, this.h]); this.dev.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ); const s = new Uint8Array(buf.getMappedRange()), o = new Uint8Array(this.w * this.h * 4); for (let y = 0; y < this.h; y++) o.set(s.subarray(y * row, y * row + this.w * 4), y * this.w * 4);
    buf.destroy(); return o;
  }
  idle(): Promise<undefined> { return this.dev.queue.onSubmittedWorkDone(); }
}
