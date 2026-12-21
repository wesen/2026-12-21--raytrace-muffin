// node.ts — the engine without a browser: a device from Dawn, and PNG files
import { create, globals } from 'webgpu';
import { deflateSync } from 'node:zlib';
import { Engine } from './render/engine.ts';
Object.assign(globalThis, globals);
const gpu = create([]);
export async function nodeEngine(): Promise<Engine> {
  const a = await gpu.requestAdapter({ powerPreference: 'high-performance' }); if (!a) throw new Error('no GPU adapter');
  const dev = await a.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: Math.min(a.limits.maxStorageBufferBindingSize, 1 << 30), maxBufferSize: Math.min(a.limits.maxBufferSize, 1 << 30), maxStorageBuffersPerShaderStage: Math.min(10, a.limits.maxStorageBuffersPerShaderStage) } });
  dev.addEventListener('uncapturederror', (e: any) => { console.error('GPU:', e.error.message.slice(0, 1200)); process.exitCode = 1; });
  return new Engine(dev);
}
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function png(w: number, h: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) raw[y * (w * 3 + 1) + 1 + x * 3 + c] = rgba[(y * w + x) * 4 + c];
  const chunk = (t: string, d: Uint8Array) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), e = Buffer.alloc(4); l.writeUInt32BE(d.length); e.writeUInt32BE(crc(b)); return Buffer.concat([l, b, e]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]);
}
