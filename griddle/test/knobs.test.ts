// knobs.test.ts — a colour is a parameter like any other: it can be given, it is checked, and turning it compiles nothing
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync, readdirSync } from 'node:fs';
import { load } from '../src/api/index.ts';

const one = (knob: string) => load('t', `import { scene, shape, matter } from "griddle";\nexport default scene("t", s => { const c = ${knob}; s.put("a", shape.sphere(0.03).of(matter("m").color(c))); });`);
test('a colour knob: long form, swatches with its own colour first, a line about it', () => {
  const [k] = one('s.color("tint", "#F80", { swatches: ["#00ff80", "#ff8800"], about: "the skin" })').build({}).knobs;
  assert.deepEqual([k.kind, k.value, k.initial, k.swatches, k.about], ['color', '#ff8800', '#ff8800', ['#ff8800', '#00ff80'], 'the skin']);
  assert.equal(one('s.color("tint", "#ff8800", "the skin")').build({}).knobs[0].about, 'the skin');
});
test('what is no colour is refused, from the scene, among the swatches and from outside', () => {
  for (const bad of ['s.color("tint", "orange")', 's.color("tint", "#ff8800", { swatches: ["#12"] })', 's.color("tint", "#ff8800", { swatch: ["#123456"] })']) assert.throws(() => one(bad).build({}), /not a colour|no setting/, bad);
  assert.throws(() => one('s.color("tint", "#ff8800")').build({ tint: 'red' }), /not a colour/);
});
// every preset with a colour knob: the knob must change something in the scene, and no shader may be compiled for it
for (const f of readdirSync('presets').filter(f => f.endsWith('.scene.js') && /s\.color\(/.test(readFileSync(`presets/${f}`, 'utf8')))) test(`${f}: its colours do something and compile nothing`, () => {
  const def = load(f, readFileSync(`presets/${f}`, 'utf8')), plain = def.build({});
  const look = (d: any) => { const m = [...d.solids.map((x: any) => x.matter), ...d.liquids.map((x: any) => x.liquid.matter ?? x.liquid._matter)].filter(Boolean).map((x: any) => x._compiled()); return { ids: m.map((x: any) => x.program.id), seen: JSON.stringify([m.map((x: any) => [...x.values]), d.sky, d.lights.map((l: any) => ({ ...l, aim: 0 }))], (k, v) => (typeof v === 'function' || (k && /^_/.test(k)) ? undefined : v)) }; };
  const a = look(plain);
  for (const k of plain.knobs.filter(k => k.kind === 'color')) { const b = look(def.build({ [k.name]: '#13c7a5' })); assert.deepEqual(b.ids, a.ids, `${k.name} compiled something`); assert.notEqual(b.seen, a.seen, `${k.name} changes nothing`); }
});
