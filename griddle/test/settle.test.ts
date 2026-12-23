// Gravity on soft plates, against statics: what lies on a plate must be carried by it, and a stiff strip bends as theory says
import test from 'node:test';
import assert from 'node:assert/strict';
import { PANTRY, GRIDDLE } from '../src/api/index.ts';
import { settlePile } from '../src/api/settle.ts';
const { shape, pile } = GRIDDLE as any, P = PANTRY() as any;
const bend = (s: any) => s;
test('every layer carries exactly the weight above it', t => {
  const plate = shape.cylinder(0.1, 0.01), items = pile(6, (i: number, r: any) => P.pancake({ radius: 0.055, thick: 0.014, seed: i }).nudge(r.pm(0.004), r.pm(0.004)).spin(r.angle())).restOn(plate).items;
  const t0 = performance.now(), { report: q } = settlePile(items, { on: plate, bend });
  t.diagnostic(`${q.steps} Newton steps, ${(performance.now() - t0).toFixed(0)} ms; weights ${q.weight.map(w => w.toFixed(3)).join(' ')} N; carried ${q.carried.map(w => w.toFixed(3)).join(' ')} N; sag ${q.sag.map(s => (s * 1000).toFixed(1)).join(' ')} mm`);
  for (let i = 0; i < 6; i++) { const above = q.weight.slice(i).reduce((a, b) => a + b, 0); assert.ok(Math.abs(q.carried[i] / above - 1) < 0.005, `layer ${i} carries ${q.carried[i]} of ${above} N`); }
});
test('a disc held at its middle droops as plate theory says', t => {
  // Timoshenko: a uniform disc held at its centre with a free rim. Polynomials of degree 4 cannot make the r^2 log r at the
  // support; worked out by hand, the best they can do is 0.835 of the exact droop. Soft, so that the droop is far larger
  // than the 0.03 mm to which surfaces are found; the model is linear, so the ratio does not depend on it
  const a = 0.06, th = 0.01, E = 9000, rho = 480, nu = 0.3, D = (E * th ** 3) / (12 * (1 - nu * nu)), q = rho * 9.81 * th;
  const want = ((q * a ** 4) / (64 * D)) * ((7 + 3 * nu) / (1 + nu));
  const post = shape.cylinder(0.006, 0.02).at(0, -0.01, 0), disc = shape.cylinder(a, th).at(0, th / 2, 0);
  const { report } = settlePile([disc as any], { on: post, bend, density: rho, stiffness: E, points: 3000 });
  t.diagnostic(`rim ${(report.sag[0] * 1000).toFixed(3)} mm below the middle; held at a point, theory says ${(want * 1000).toFixed(3)} mm`);
  assert.ok(Math.abs(report.sag[0] / want / 0.835 - 1) < 0.08);
});
