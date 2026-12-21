// stage.ts — keeps the picture going: one loop that simulates, samples and shows, never queuing more than the GPU can take
import { Engine } from '../render/engine.ts';
import type { LoadReport } from '../render/engine.ts';
import { load, toProblem } from '../api/index.ts';
import type { KnobValue, SceneData, SceneDef } from '../api/index.ts';
import type { Problem } from '../problem.ts';
import type { Inspect, InspectReport } from '../render/inspect.ts';

export interface Status {
  state: 'starting' | 'ready' | 'compiling' | 'broken'; problems: Problem[]; data: SceneData | null; report: (LoadReport & { build: number }) | null;
  spp: number; ms: number; time: number; simulated: number; frames: number; exposure: number; loads: number;
  /** what the inspect view found, while it is on */
  seen: InspectReport | null;
}
const BLIT = `@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> V { let q = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return V(vec4f(q * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), q); }
@fragment fn fs(v: V) -> @location(0) vec4f { return vec4f(textureSampleLevel(t, s, v.uv, 0.0).rgb, 1.0); }`;

export class Stage {
  engine!: Engine; canvas: HTMLCanvasElement; ctx!: GPUCanvasContext; status: Status; onStatus: (s: Status) => void;
  def: SceneDef | null = null; given: Record<string, KnobValue> = {}; time = 0; playing = false; view: 0 | 1 | 2 | 3 = 0; denoise = true; limit = 1024; scale = 1; inspect: Inspect | null = null;
  private pending: { source: string | null } | null = null; private busy = false; private quickUntil = 0; private blit!: GPURenderPipeline; private smp!: GPUSampler; private dirty = true; private last = 0;
  constructor(canvas: HTMLCanvasElement, onStatus: (s: Status) => void) {
    this.canvas = canvas; this.onStatus = onStatus;
    this.status = { state: 'starting', problems: [], data: null, report: null, spp: 0, ms: 0, time: 0, simulated: 0, frames: 0, exposure: 1, loads: 0, seen: null };
  }
  async start(): Promise<void> {
    const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!a) return this.fail([{ code: 'no-webgpu', severity: 'error', message: 'This browser has no WebGPU, which the workbench needs.', hint: 'Use a current Chrome, Edge or Safari.' }]);
    const big = (k: 'maxStorageBufferBindingSize' | 'maxBufferSize') => Math.min(a.limits[k], 1 << 30);
    const dev = await a.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: big('maxStorageBufferBindingSize'), maxBufferSize: big('maxBufferSize'), maxStorageBuffersPerShaderStage: Math.min(10, a.limits.maxStorageBuffersPerShaderStage) } });
    dev.lost.then(i => { if (i.reason !== 'destroyed') this.fail([{ code: 'gpu-lost', severity: 'error', message: `The GPU stopped: ${i.message || 'no reason given'}`, hint: 'Reload the page.' }]); });
    dev.addEventListener('uncapturederror', e => this.fail([{ code: 'gpu', severity: 'error', message: (e as GPUUncapturedErrorEvent).error.message.slice(0, 600) }]));
    this.engine = new Engine(dev); this.ctx = this.canvas.getContext('webgpu') as GPUCanvasContext; const format = navigator.gpu.getPreferredCanvasFormat(); this.ctx.configure({ device: dev, format, alphaMode: 'opaque' });
    const module = dev.createShaderModule({ code: BLIT }); this.blit = dev.createRenderPipeline({ layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format }] } }); this.smp = dev.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const loop = async (now: number) => { try { await this.tick(now); } catch (e) { this.fail([toProblem(e)]); } requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  }
  private emit(o: Partial<Status>): void { this.status = { ...this.status, ...o }; this.onStatus(this.status); }
  private fail(problems: Problem[]): void { this.emit({ state: 'broken', problems }); }
  /** new text. The last good picture stays until the new one is ready */
  open(source: string, fresh = false): void { if (fresh) { this.given = {}; if (this.engine) this.engine.cam = null; this.fresh = true; } this.pending = { source }; }
  private fresh = true;
  set(name: string, v: KnobValue): void { this.given = { ...this.given, [name]: v }; this.quickUntil = performance.now() + 250; this.pending ??= { source: null }; }
  reset(): void { this.given = {}; this.pending ??= { source: null }; }
  seek(t: number): void { this.time = t; this.dirty = true; }
  redraw(): void { this.dirty = true; this.engine?.restart(); }
  show(): void { this.dirty = true; }
  /** turn and move the viewer around what the scene's camera looks at */
  orbit(dx: number, dy: number, zoom = 1, pan = false): void {
    const d = this.status.data; if (!d || !this.engine) return; const c = this.engine.cam ?? { pos: [...d.camera.pos], look: [...d.camera.look] }, v = c.pos.map((x, i) => x - c.look[i]), r = Math.hypot(...v);
    let az = Math.atan2(v[0], v[2]), el = Math.asin(v[1] / r);
    if (pan) { const s = r * 0.0012, right = [Math.cos(az), 0, -Math.sin(az)]; const m = right.map((x, i) => -x * dx * s + (i === 1 ? dy * s : 0)); this.engine.cam = { pos: c.pos.map((x, i) => x + m[i]), look: c.look.map((x, i) => x + m[i]) }; }
    else { az -= dx * 0.006; el = Math.min(1.5, Math.max(-0.2, el + dy * 0.006)); const q = Math.min(8, Math.max(0.03, r * zoom)); this.engine.cam = { look: c.look, pos: [c.look[0] + q * Math.cos(el) * Math.sin(az), c.look[1] + q * Math.sin(el), c.look[2] + q * Math.cos(el) * Math.cos(az)] }; }
    this.quickUntil = performance.now() + 200; this.engine.restart();
  }
  home(): void { if (this.engine) { this.engine.cam = null; this.engine.restart(); } }
  private async reload(source: string | null): Promise<void> {
    const t0 = performance.now(); this.emit({ state: 'compiling' });
    try {
      if (source !== null) this.def = load('scene', source); if (!this.def) return;
      const d = this.def.build(this.given), build = performance.now() - t0, e = this.engine, keep = e.exposure, had = this.status.data;
      const r = await e.load(d); if (!this.fresh && had && e.metered === false) { e.exposure = keep; e.metered = true; } // a knob should not make the brightness jump
      if (this.fresh) { this.time = d.show; e.exposure = 1; this.fresh = false; }
      this.dirty = true; this.emit({ state: 'ready', data: d, report: { ...r, build }, problems: [...d.problems, ...e.problems], loads: this.status.loads + 1, frames: e.run?.total ?? 0 });
    } catch (x) { this.fail([toProblem(x)]); }
  }
  private async tick(now: number): Promise<void> {
    if (this.busy) return; this.busy = true;
    try {
      if (this.pending) { const p = this.pending; this.pending = null; await this.reload(p.source); }
      const e = this.engine; if (!e.data || !e.asm) return;
      const quick = now < this.quickUntil, box = this.canvas.getBoundingClientRect(), k = this.scale * (quick ? 0.5 : 1) * Math.min(devicePixelRatio, 1.5) * 0.75, w = Math.max(64, Math.round((box.width * k) / 8) * 8), h = Math.max(64, Math.round((box.height * k) / 8) * 8);
      if (w !== e.w || h !== e.h) { e.resize(w, h); this.dirty = true; }
      if (this.playing && e.run) { this.time += Math.min(0.1, (now - this.last) / 1000); if (this.time > e.data.seconds) this.time = 0; } this.last = now;
      const there = e.seek(this.time, 1); if (this.playing && !there) this.time = Math.min(this.time, e.run!.done / 24);
      const t = performance.now();
      if (this.inspect) { // no light is traced: only the state of the simulation is drawn, again whenever time or the viewer moves
        const at = [e.run?.shown, w, h, JSON.stringify(e.cam), JSON.stringify(this.inspect)].join(); if (at !== this.seenAt) { this.seenAt = at; this.dirty = true; }
      } else if (e.spp < this.limit) {
        const before = e.spp; e.sample(1); await e.idle(); const ms = performance.now() - t; this.emit({ ms: this.status.ms ? this.status.ms * 0.9 + ms * 0.1 : ms });
        if (ms < 12) { e.sample(Math.min(3, Math.floor(14 / ms))); } if (!e.metered && before >= 1) { await e.meter(); this.emit({ exposure: e.exposure }); } this.dirty = true;
      }
      if (this.dirty) { this.dirty = false; await this.present(); }
      const what = e.run?.trouble; if (what && !this.status.problems.some(q => q.code === 'liquid-trouble')) this.emit({ problems: [...this.status.problems, { code: 'liquid-trouble', severity: 'warning', message: `The liquid cannot be trusted from here on: ${what}`, hint: 'try a smaller detail(…), or pour more slowly' }] });
      this.emit({ spp: e.spp, time: this.time, simulated: e.run?.done ?? 0 });
    } finally { this.busy = false; }
  }
  private seenAt = '';
  private async present(): Promise<void> {
    const e = this.engine; if (this.canvas.width !== e.w || this.canvas.height !== e.h) { this.canvas.width = e.w; this.canvas.height = e.h; }
    let src: GPUTexture; if (this.inspect) { const t = performance.now(), r = await e.inspect(this.inspect); src = r.screen; this.emit({ seen: r.report, ms: performance.now() - t }); } else src = await e.display({ view: this.view, denoise: this.denoise });
    const enc = e.dev.createCommandEncoder(), c = enc.beginRenderPass({ colorAttachments: [{ view: this.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
    c.setPipeline(this.blit); c.setBindGroup(0, e.dev.createBindGroup({ layout: this.blit.getBindGroupLayout(0), entries: [{ binding: 0, resource: src.createView() }, { binding: 1, resource: this.smp }] })); c.draw(3); c.end(); e.dev.queue.submit([enc.finish()]);
  }
  async png(): Promise<Blob> { const e = this.engine, px = await e.pixels({ view: this.view, denoise: this.denoise, inspect: this.inspect ?? undefined }), c = new OffscreenCanvas(e.w, e.h); for (let i = 3; i < px.length; i += 4) px[i] = 255; c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px), e.w, e.h), 0, 0); return c.convertToBlob({ type: 'image/png' }); }
}
