// The tracer against things that are known: energy in equals energy out, and the photon map agrees with plain path tracing
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/api/index.ts';
import { nodeEngine } from '../src/node.ts';
const HEAD = 'import { scene, shape, matter, light, noise, mm, cm, watt } from "griddle";\nimport { glass } from "griddle/pantry";\n';
const e = await nodeEngine(); e.resize(96, 64);
async function shot(body: string, spp: number, seed = 1) {
  await e.load(load('t', `${HEAD}export default scene("t", s => {\n${body}\n});`).build({})); e.seed = seed; e.restart();
  for (let i = 0; i < spp; i += 16) { e.sample(16); await e.idle(); }
  const f = await e.read('acc'), n = e.w * e.h, px = Array.from({ length: n }, (_, i) => [0, 1, 2].map(c => f[i * 4 + c] / f[i * 4 + 3])); return px;
}
const mean = (px: number[][], keep: (x: number, y: number) => boolean = () => true) => { const s = [0, 0, 0]; let n = 0; px.forEach((p, i) => { if (keep(i % 96, Math.floor(i / 96))) { p.forEach((v, c) => (s[c] += v)); n++; } }); return s.map(v => v / n); };
const pct = (a: number[], b: number[]) => a.map((x, i) => x / b[i] - 1);
const show = (a: number[]) => a.map(x => `${(x * 100).toFixed(2)}%`).join(' ');

test('white things in a white room vanish', async t => {
  // every surface returns all the light it gets, so the picture must be the sky's colour everywhere
  const off: [string, number][] = [];
  for (const [what, m] of [['matt', 'matter("w").color("#ffffff").rough(1).ior(1.0001)'], ['clear glass', 'matter("w").clear({ ior: 1.5 })'], ...[0.05, 0.1, 0.3, 0.5, 0.7, 1].map(r => [`metal, rough ${r}`, `matter("w").color("#ffffff").metal().rough(${r})`])]) {
    const px = await shot(`s.put("ball", shape.sphere(cm(5)).of(${m})); s.sky({ top: "#ffffff", horizon: "#ffffff", ground: "#ffffff", power: 1 }); s.look({ exposure: 1, bounces: 40, caustics: "path" }); s.camera(c => c.lens(mm(50), 16).at(0, 0, cm(40)).look([0, 0, 0]).focus([0, 0, 0]));`, 128);
    const d = mean(px, (x, y) => Math.hypot(x - 48, y - 32) < 15)[1] - 1; t.diagnostic(`${what}: ${(d * 100).toFixed(2)}% off`); off.push([what, d]);
  }
  for (const [what, d] of off) assert.ok(Math.abs(d) < 0.01, `${what} is off by ${(d * 100).toFixed(1)}%`);
});
test('a white body that light wanders in gives it all back, also when its shape is steep', async t => {
  // its inner colour is capped at 0.98, so two in a hundred stay inside. A steep shape forces rays to take short steps; a
  // walk inside must not take that for a reason to give up
  const off: [string, number][] = [];
  for (const [what, extra, depth] of [['smooth', '', 1], ['steep', '.displace(p => mm(1.1) * noise(p / mm(1.1)))', 0.5], ['steep, light goes deep', '.displace(p => mm(1.1) * noise(p / mm(1.1)))', 4], ['steep and matt', '.displace(p => mm(1.1) * noise(p / mm(1.1)))', 0]] as [string, string, number][]) {
    const px = await shot(`s.put("ball", shape.sphere(cm(5))${extra}.of(matter("w").color("#ffffff").rough(1).ior(1.0001)${depth ? `.scatter({ depth: mm(${depth}), tint: "#ffffff" })` : ""})); s.sky({ top: "#ffffff", horizon: "#ffffff", ground: "#ffffff", power: 1 }); s.look({ exposure: 1, bounces: 40, caustics: "path" }); s.camera(c => c.lens(mm(50), 16).at(0, 0, cm(40)).look([0, 0, 0]).focus([0, 0, 0]));`, 128);
    const d = mean(px, (x, y) => Math.hypot(x - 48, y - 32) < 15)[1] - 1; t.diagnostic(`${what}, ${depth} mm: ${(d * 100).toFixed(2)}% off`); off.push([what, d]);
  }
  for (const [what, d] of off) assert.ok(d < 0.002 && d > -0.01, `${what} is off by ${(d * 100).toFixed(1)}%`);
});
const LOW = '.at(cm(35), cm(14), cm(32)).look([cm(2), cm(1), cm(1)])'; // over a varnished table, looking along it: the varnish mirrors the lamp seen through the glass
for (const [what, body, floor = 'rough(1)', eye = '.at(0, cm(40), cm(14)).look([0, 0, 0]).focus([0, 0, 0])'] of [
  ['a glass ball', 's.put("ball", shape.sphere(cm(3)).at(0, cm(4), 0).of(glass));'],
  ['a dispersing ball', 's.put("ball", shape.sphere(cm(3)).at(0, cm(4), 0).of(matter("c").clear({ ior: 1.6, abbe: 20 })));'],
  ['a mirror ring', 's.put("ring", shape.cylinder(cm(4), cm(3), mm(1)).cut(shape.cylinder(cm(3.7), cm(5)), mm(0.4)).at(0, cm(1.6), 0).of(matter("m").color("#f0c0a0").metal().rough(0.12)));'],
  ['a glass ball on varnish', 's.put("ball", shape.sphere(cm(4)).at(0, cm(4.5), 0).of(glass));', 'rough(0.35).coat({ rough: 0.08 })', LOW],
] as [string, string, string?, string?][]) test(`photons agree with path tracing: ${what}`, async t => {
  const at = (mode: string) => `s.put("floor", shape.box(cm(60), cm(2), cm(60)).at(0, cm(-1), 0).of(matter("p").color("#c0c0c0").${floor})); ${body} s.put("lamp", light.sphere(cm(7)).kelvin(5000).power(watt(40)).at(cm(-16), cm(30), cm(-10)).hidden()); s.sky({ top: "#000000", horizon: "#000000", ground: "#000000" }); s.look({ exposure: 1e-3, caustics: "${mode}" }); s.camera(c => c.lens(mm(50), 16)${eye});`;
  const a = await shot(at('path'), 1536), a2 = await shot(at('path'), 1536, 2), b = await shot(at('photons'), 384);
  const noise = pct(mean(a), mean(a2)), diff = pct(mean(b), mean(a).map((x, i) => (x + mean(a2)[i]) / 2));
  // and where it matters most: the brightest twentieth of the picture
  const lum = a.map((p, i) => p[1] + a2[i][1]), cut = [...lum].sort((x, y) => y - x)[Math.floor(lum.length / 20)], hot = (x: number, y: number) => lum[y * 96 + x] >= cut;
  const focus = pct(mean(b, hot), mean(a, hot).map((x, i) => (x + mean(a2, hot)[i]) / 2));
  t.diagnostic(`whole picture ${show(diff)} (two path-traced runs differ by ${show(noise)}); brightest twentieth ${show(focus)}`);
  for (const d of diff) assert.ok(Math.abs(d) < 0.03, `off by ${(d * 100).toFixed(1)}%`);
});
test('glass with flat faces in a white room vanishes too', async t => {
  // On a flat face the distance can be exactly 0, where the slope of a box is 0 as well. With a made-up normal light stayed in the wall
  const tank = 'shape.box(cm(16), cm(10), cm(7)).cut(shape.box(cm(15.2), cm(10), cm(6.2)).at(0, mm(4), 0))', off: [string, number][] = [];
  for (const [what, body] of [['a box', 'shape.box(cm(8), cm(8), cm(8))'], ['a tank', tank], ['a tank from the front', `${tank}.at(0, 0, 0)`]]) {
    const eye = what.endsWith('front') ? '0, 0, cm(45)' : 'cm(14), cm(16), cm(40)';
    const px = await shot(`s.put("glass", ${body}.of(matter("w").clear({ ior: 1.333 }))); s.sky({ top: "#ffffff", horizon: "#ffffff", ground: "#ffffff", power: 1 }); s.look({ exposure: 1, bounces: 40, caustics: "path" }); s.camera(c => c.lens(mm(50), 16).at(${eye}).look([0, 0, 0]));`, 256);
    const d = mean(px, (x, y) => Math.abs(x - 48) < 14 && Math.abs(y - 32) < 9)[1] - 1; t.diagnostic(`${what}: ${(d * 100).toFixed(2)}% off`); off.push([what, d]);
  }
  for (const [what, d] of off) assert.ok(Math.abs(d) < 0.01, `${what} is off by ${(d * 100).toFixed(1)}%`);
});
test.after(() => setTimeout(() => process.exit(), 50));
test('a coat looks the same however often it is asked', async t => {
  // below a coat roughness of 0.25 a third of the first bounces go to the coat, above it a few percent do; 0.249 and 0.251 look alike
  for (const [what, body] of [['on paint', ''], ['on something light enters', '.scatter({ depth: mm(2), tint: "#ffe0b0" })']]) {
    const at = (r: number) => `s.put("ball", shape.sphere(cm(5)).of(matter("c").color("#c08040").rough(0.6)${body}.coat({ weight: 1, rough: ${r} }))); s.put("l", light.sphere(cm(4)).power(watt(30)).at(cm(20), cm(30), cm(30)).hidden()); s.sky({ top: "#ffffff", horizon: "#808080", ground: "#404040", power: 0.5 }); s.look({ exposure: 1 }); s.camera(c => c.lens(mm(50), 16).at(0, 0, cm(40)).look([0, 0, 0]));`;
    const on = (x: number, y: number) => Math.hypot(x - 48, y - 32) < 15, a = mean(await shot(at(0.249), 512), on), b = mean(await shot(at(0.251), 512, 2), on), d = pct(a, b);
    t.diagnostic(`${what}: ${show(d)}`); assert.ok(d.every(x => Math.abs(x) < 0.01), show(d));
  }
});
test('a shape traced from its samples stands where its formula says, also when that jumps somewhere', async t => {
  // the jump is 2 cm above the surface. It once made every step so short that rays gave up and flew through the thing
  const src = `import { scene, shape, matter, light, noise, length, mm, cm } from "griddle"; import { fluffyCake } from "griddle/pantry"; export default scene("t", s => {
    s.put("cake", fluffyCake({ radius: mm(60), thick: mm(14), seed: 3, torn: 1 }).at(0, mm(10), 0));
    s.put("lump", shape.field(p => 0.6 * (length(p) - mm(18) + mm(2) * noise(p / mm(5)) + mm(0.7) * noise(p / mm(2)) + (p.y > mm(30) ? mm(40) : 0)), mm(90), mm(90), mm(90)).at(mm(70), mm(30), 0).of(matter("w").color("#cccccc")));
    s.camera(c => c.lens(mm(50), 16).at(0, cm(12), cm(40)).look([mm(20), mm(15), 0]).focus([mm(20), mm(15), 0])); });`;
  const at = async (baking: boolean) => { const e = await nodeEngine(); e.baking = baking; e.resize(240, 160); await e.load(load('t', src).build({})); e.restart(); e.sample(1); await e.idle(); const f = await e.read('aoa'); return Array.from({ length: 240 * 160 }, (_, i) => f[i * 4 + 3]); };
  const [a, b] = [await at(true), await at(false)], hit = b.filter(x => x < 1).length, off = a.map((x, i) => Math.abs(x - b[i])), far = off.filter(x => x > 0.004).length, mid = off.filter((_, i) => b[i] < 1).sort((p, q) => p - q)[hit >> 1];
  t.diagnostic(`${hit} pixels see something; half are off by less than ${(mid * 1e3).toFixed(3)} mm, ${far} by more than 4 mm`); assert.ok(hit > 4000); assert.ok(mid < 1e-4, String(mid)); assert.ok(far < hit * 0.004, `${far} of ${hit}`);
});
