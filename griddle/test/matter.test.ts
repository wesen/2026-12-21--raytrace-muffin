// matter.test.ts — a matter's code must not depend on which matters were compiled before it
import test from 'node:test'; import assert from 'node:assert/strict';
import { load } from '../src/api/index.ts';
import { OUT } from '../src/api/matter.ts';
import type { MatterImpl } from '../src/api/matter.ts';

const matterOf = (chain: string) => load('t', `import { scene, shape, matter, mm } from "griddle";\nexport default scene("t", s => { s.put("a", shape.sphere(0.03).of(matter("m")${chain})); });`).build({}).solids[0].matter as unknown as MatterImpl;
const program = (chain: string) => (matterOf(chain) as any)._compiled().program;
const out = (chain: string, key: string) => program(chain).code.out[OUT.findIndex(o => o[0] === key)];

for (const [key, off, on] of [
  ['metal', '.metal(0)', '.metal(1)'], ['coat', '.coat({ weight: 0 })', '.coat({ weight: 1 })'], ['film', '.film(0)', '.film(400)'],
  ['glow', '.glow("#ff0000", 0)', '.glow("#ff0000", 9)'], ['sheen', '.sheen({ weight: 0 })', '.sheen({ weight: 1 })'], ['depth', '.scatter({ depth: 0 })', '.scatter({ depth: 0.002 })'],
]) test(`${key}: switched on after a matter without it was compiled`, () => {
  const a = out(off, key), b = out(on, key);
  assert.match(a, /^(vec3f\()?0(\.0)?[,)]?|^v\d+$/); assert.notEqual(program(off).id, program(on).id, 'both got the same code'); assert.notEqual(b, a);
});
test('two matters that differ only in numbers still share their code', () => assert.equal(program('.metal(0.4).rough(0.2)').id, program('.metal(1).rough(0.7)').id));
for (const [what, off, on] of [['butter in the film', '.wet({ level: p => 0.01 * p.x, tint: "#cc8833", at: 0.002 })', '.wet({ level: p => 0.01 * p.x, tint: "#cc8833", at: 0.002, cloud: 0.5 })'], ['relief that the shape already has', '.wet({ level: p => 0.01 * p.x })', '.wet({ level: p => 0.01 * p.x, over: p => 0.0001 * p.y })']])
  test(`${what}: a film without it was compiled before`, () => { const a = out(off, 'color'), b = out(on, 'color'); assert.notEqual(program(off).id, program(on).id, 'both got the same code'); assert.ok(a && b); });
