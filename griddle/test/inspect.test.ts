// The inspect view's numbers and dots against the particles themselves. Run on the real GPU through Dawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/api/index.ts';
import { nodeEngine } from '../src/node.ts';
import { readBuffer } from '../src/sim/hand.ts';

const e = await nodeEngine(); e.resize(320, 240);
const SCENE = `import { scene, shape, liquid, mm, cm } from "griddle"; import { syrup } from "griddle/pantry";
export default scene("t", s => {
  s.put("floor", shape.box(cm(6), mm(6), cm(6)).at(0, mm(-3), 0)); s.put("ball", shape.sphere(mm(8)).at(mm(6), mm(8), 0));
  s.put("syrup", liquid(syrup).fill(shape.box(mm(14), mm(14), mm(14)).at(0, mm(26), 0)).detail(mm(2)).within(mm(6)));
  s.camera(c => c.lens(mm(50), 4).at(0, cm(9), cm(16)).look([0, mm(8), 0])); s.clock({ seconds: 0.5 });
});`;
await e.load(load('t', SCENE).build({})); await e.reach(6 / 24);
const p = e.run!.plan, f = e.run!.shown, now = await readBuffer(e.dev, e.run!.frames[f]), was = await readBuffer(e.dev, e.run!.frames[f - 1]);
const live = Array.from({ length: p.n }, (_, i) => i).filter(i => now[i * 4 + 3] >= 0), at = (i: number) => [0, 1, 2].map(k => p.lo[k] + now[i * 4 + k] * p.h);
const toSolid = (q: number[]) => Math.min(...e.asm!.obstacles.map(o => o._dist(q[0], q[1], q[2])));
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

test('counts, speeds and distances are those of the particles', async t => {
  const speed = live.filter(i => was[i * 4 + 3] >= 0).map(i => Math.hypot(...[0, 1, 2].map(k => now[i * 4 + k] - was[i * 4 + k])) * p.h * 24), far = live.map(i => toSolid(at(i)));
  const S = (await e.inspect({ by: 'speed' })).report!, D = (await e.inspect({ by: 'distance' })).report!;
  t.diagnostic(`${live.length} particles; speed median ${median(speed).toFixed(4)} / ${S.median.toFixed(4)}, most ${Math.max(...speed).toFixed(4)} / ${S.most.toFixed(4)} m/s; distance median ${(median(far) * 1e3).toFixed(3)} / ${(D.median * 1e3).toFixed(3)} mm`);
  assert.ok(live.length > 500); assert.equal(S.drawn, speed.length); assert.equal(D.drawn, live.length);
  assert.ok(Math.abs(S.most / Math.max(...speed) - 1) < 1e-3); assert.ok(Math.abs(Math.log(S.median / median(speed))) < 0.05, 'one step of the scale is 3.7%');
  assert.ok(Math.abs(D.median - median(far)) < (4 * p.h) / 255 + 1e-5);
});
test('a cut shows the one layer of particles it goes through', async () => {
  const z = 0.0013, inLayer = live.filter(i => Math.abs(at(i)[2] - z) <= 0.5 * p.h).length, r = (await e.inspect({ by: 'age', cut: { axis: 'z', at: z } })).report!;
  assert.ok(inLayer > 20 && inLayer < live.length / 2); assert.ok(Math.abs(r.drawn - inLayer) <= 2, `${r.drawn} drawn, ${inLayer} in the layer`);
});
test('a dot is where the camera sees its particle', async () => {
  const px = async (o: object) => e.pixels({ inspect: { by: 'distance', ...o } as any }), on = await px({}), keep = e.run!.shown; e.run!.shown = -1; const off = await px({}); e.run!.shown = keep;
  const c = e.data!.camera, sub = (a: number[], b: number[]) => a.map((x, i) => x - b[i]), dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0), unit = (a: number[]) => a.map(x => x / Math.hypot(...a)), cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const z = unit(sub(c.look, c.pos)), x = unit(cross(z, [0, 1, 0])), y = cross(x, z), s = Math.max(c.focal * 1.05, dot(sub(c.focus, c.pos), z)), half = 0.018 / ((c.focal * s) / (s - c.focal));
  const changed = (X: number, Y: number) => { for (let j = Y - 1; j <= Y + 1; j++) for (let i = X - 1; i <= X + 1; i++) { const k = (j * e.w + i) * 4; if (on[k] !== off[k] || on[k + 1] !== off[k + 1]) return true; } return false; };
  const blocked = (q: number[]) => { const d = sub(q, c.pos), n = Math.hypot(...d); for (let t = 0; t < n - 2.5 * p.h;) { const r = toSolid(c.pos.map((v, i) => v + (d[i] / n) * t)); if (r < 2e-5) return true; t += r; } return false; };
  let seen = 0, right = 0; for (const i of live) { const q = at(i), d = sub(q, c.pos), k = dot(d, z), X = Math.floor((dot(d, x) / (k * half) / 2 + 0.5) * e.w), Y = Math.floor(((-dot(d, y) / (k * half)) * (e.w / e.h) / 2 + 0.5) * e.h); if (X < 1 || Y < 1 || X >= e.w - 1 || Y >= e.h - 1 || blocked(q)) continue; seen++; if (changed(X, Y)) right++; }
  assert.ok(seen > 300, `${seen} seen`); assert.ok(right > 0.99 * seen, `${right} of ${seen}`);
  let more = 0; for (let k = 0; k < on.length; k += 4) if (on[k] !== off[k] || on[k + 1] !== off[k + 1]) more++; assert.ok(more < seen * 12, `${more} pixels changed`);
});
test('from under the floor no particle is seen', async () => {
  e.cam = { pos: [0, -0.12, 0.01], look: [0, 0, 0] }; const o = { inspect: { by: 'speed' } as const }, on = await e.pixels(o), keep = e.run!.shown; e.run!.shown = -1; const off = await e.pixels(o); e.run!.shown = keep; e.cam = null;
  assert.deepEqual(Buffer.compare(on, off), 0);
});
