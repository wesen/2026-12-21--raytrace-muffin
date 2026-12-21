// sweep-dev.ts — a GPU device for measurements: timestamps in nanoseconds, half floats and subgroups when there are any
import { create, globals } from 'webgpu';
import { readFileSync } from 'node:fs';
import { load } from '../src/api/index.ts';
import { assemble } from '../src/render/assemble.ts';
import { plan } from '../src/sim/run.ts';
Object.assign(globalThis, globals);
// kept for the life of the process: Dawn crashes if the instance is collected while its device is in use
const gpu = create(['enable-dawn-features=allow_unsafe_apis', 'disable-dawn-features=timestamp_quantization']);
export async function device(): Promise<GPUDevice> {
  const a = (await gpu.requestAdapter({ powerPreference: 'high-performance' }))!;
  const want = ['timestamp-query', 'shader-f16', 'subgroups'].filter(f => a.features.has(f as any)) as GPUFeatureName[];
  const l = a.limits, dev = await a.requestDevice({ requiredFeatures: want, requiredLimits: { maxStorageBufferBindingSize: Math.min(l.maxStorageBufferBindingSize, 1 << 30), maxBufferSize: Math.min(l.maxBufferSize, 1 << 30), maxStorageBuffersPerShaderStage: 10, maxComputeWorkgroupStorageSize: l.maxComputeWorkgroupStorageSize, maxComputeInvocationsPerWorkgroup: l.maxComputeInvocationsPerWorkgroup, maxComputeWorkgroupSizeX: l.maxComputeWorkgroupSizeX } });
  dev.addEventListener('uncapturederror', (e: any) => { console.error('GPU:', e.error.message.slice(0, 1500)); process.exitCode = 1; });
  return dev;
}
/** the same pipeline helper the engine passes to LiquidRun */
export const pipes = (dev: GPUDevice) => async (code: string, label: string): Promise<GPUComputePipeline> => {
  const module = dev.createShaderModule({ code, label }), info = await module.getCompilationInfo(), bad = info.messages.filter(m => m.type === 'error'), lines = code.split('\n');
  if (bad.length) throw new Error(`${label}: ${bad.slice(0, 4).map(m => `line ${m.lineNum}: ${m.message}\n    ${lines[m.lineNum - 1]?.trim().slice(0, 200)}`).join('\n')}`);
  return dev.createComputePipelineAsync({ label, layout: 'auto', compute: { module, entryPoint: 'main' } });
};
export async function read(dev: GPUDevice, b: GPUBuffer): Promise<ArrayBuffer> {
  const m = dev.createBuffer({ size: b.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), c = dev.createCommandEncoder(); c.copyBufferToBuffer(b, 0, m, 0, b.size); dev.queue.submit([c.finish()]);
  await m.mapAsync(GPUMapMode.READ); const r = m.getMappedRange().slice(0); m.destroy(); return r;
}
export function sceneOf(file: string) { const d = load('x', readFileSync(file, 'utf8')).build({}), a = assemble(d); return { d, a, p: plan(d, a)! }; }
export const med = (x: number[]) => { const s = [...x].sort((a, b) => a - b); return s[s.length >> 1]; };

/** time named dispatches: each runs in a pass of its own, `rounds` times; medians in microseconds */
export async function profile(dev: GPUDevice, rounds: number, step: (go: (name: string, run: (c: GPUComputePassEncoder) => void) => void, enc: GPUCommandEncoder, k: number) => void): Promise<Record<string, number>> {
  const out: Record<string, number[]> = {}, per = 32;
  for (let r = 0; r < rounds; r += per) {
    const qs = dev.createQuerySet({ type: 'timestamp', count: 2048 }), rb = dev.createBuffer({ size: 2048 * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }), names: string[] = [];
    const enc = dev.createCommandEncoder();
    for (let k = r; k < Math.min(rounds, r + per); k++) step((name, run) => { const i = names.push(name) - 1; const c = enc.beginComputePass({ timestampWrites: { querySet: qs, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 } }); run(c); c.end(); }, enc, k);
    enc.resolveQuerySet(qs, 0, names.length * 2, rb, 0); dev.queue.submit([enc.finish()]);
    const t = new BigUint64Array(await read(dev, rb)); names.forEach((n, i) => (out[n] ??= []).push(Number(t[2 * i + 1] - t[2 * i]) / 1000)); qs.destroy(); rb.destroy();
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, med(v)]));
}
