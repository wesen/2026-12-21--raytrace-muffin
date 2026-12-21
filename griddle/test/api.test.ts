// The scene API without a GPU: a misspelt name is an error at its line, and the reference knows every verb
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, toProblem } from '../src/api/index.ts';
import { reference } from '../scripts/build.mjs';
const problem = (line: string) => { try { load('t', `import { scene, shape, matter, light, liquid, scatter, mm, cm, watt } from "griddle";\nexport default scene("t", s => {\n${line}\n});`).build({}); } catch (x) { return toProblem(x); } return null; };

test('a misspelt setting is an error at its line', () => {
  for (const [line, wrong, right] of [
    ['matter("m").coat({ rouhg: 0.05 });', 'rouhg', 'rough'], ['matter("m").clear({ iro: 1.3 });', 'iro', 'ior'], ['matter("m").sheen({ wieght: 1 });', 'wieght', 'weight'],
    ['matter("m").scatter({ dept: mm(2) });', 'dept', 'depth'], ['matter("m").wet({ levle: 0 });', 'levle', 'level'], ['matter("m").flow({ viscosty: 1 });', 'viscosty', 'viscosity'],
    ['s.range("a", { min: 0, max: 1, vlaue: 0.5 });', 'vlaue', 'value'], ['s.count("a", { min: 0, max: 3, vlaue: 1 });', 'vlaue', 'value'],
    ['liquid(matter("m").clear().flow({ viscosity: 1 })).cool({ toiAr: 5 });', 'toiAr', 'toAir'], ['scatter(3, { onn: shape.table() }, () => shape.sphere(mm(3)));', 'onn', 'on'],
    ['s.sky({ horizn: "#ffffff" });', 'horizn', 'horizon'], ['s.look({ exposre: 1 });', 'exposre', 'exposure'], ['s.clock({ seconds: 1, shw: 1 });', 'shw', 'show'],
  ]) {
    const p = problem(line); assert.ok(p, `${line} passed silently`);
    assert.equal(p.code, 'no-setting', p.message); assert.equal(p.line, 3, line); assert.match(p.message, new RegExp(`"${wrong}".*"${right}"`));
  }
});
test('camera() without a function says what it wants', () => { const p = problem('s.camera({ at: [0, 0, 1] });'); assert.equal(p?.code, 'not-a-function'); assert.equal(p?.line, 3); assert.match(p!.hint!, /s\.camera\(c =>/); });
test('the right settings are accepted', () => {
  assert.equal(problem('matter("m").coat({ weight: 1, rough: 0.1 }).sheen({ color: "#ffffff", weight: 1 }).scatter({ depth: mm(2), tint: "#ffffff" }); matter("n").clear({ ior: 1.4, tint: "#ffcc88", at: mm(2), abbe: 40 }); s.range("a", { min: 0, max: 1, value: 0.5, step: 0.1, log: false, unit: "", about: "x" });'), null);
});
test('the reference holds every public verb, with a line about it', () => {
  const r = reference(), has = (on: string, name: string) => r.find((e: any) => e.on === on && e.name === name);
  for (const [on, name] of [['matter', 'color'], ['liquid', 'pour'], ['group', 'on'], ['shape.…', 'sphere'], ['shape.…', 'box'], ['shape.…', 'lathe'], ['shape.…', 'field'], ['shape.…', 'table'], ['light.…', 'sphere'], ['light.…', 'panel'], ['light.…', 'many'], ['griddle', 'matter'], ['griddle', 'chart'], ['light', 'kelvin']]) assert.ok(has(on, name)?.text, `${on}.${name} is missing`);
  const mute = r.filter((e: any) => !e.text).map((e: any) => `${e.on}.${e.name}`); assert.deepEqual(mute, []);
});
