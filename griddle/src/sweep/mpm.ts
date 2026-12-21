// mpm.ts — the liquid of src/sim/liquid.ts, written once in the sweep language: what happens, not where it is stored or
// in how many passes. It reads like the equations; the compiler decides the rest.
import { runModule } from '../lang/instrument.ts';
import { SWEEP } from './front.ts';
import type { Field, StateSpec } from './front.ts';

export const MPM_SOURCE = `import { scatter, gather, each, cells, plus, largest, transpose, trace, outer, diagonal, max, min, abs, clamp, length, dot, normalize } from "griddle/sweep";

// The part of a cell's kernel that lies inside a solid whose surface is d cells away: the B-spline's integral
const share = d => {
  const t = clamp(-d, -1.5, 1.5), u = 1.5 - abs(t), tail = u * u * u / 6;
  return abs(t) < 0.5 ? 0.5 + 0.75 * t - t * t * t / 3 : t > 0 ? 1 - tail : tail;
};

export const step = (s, { h, dt, g, nu, c2, tension, forget, limit, full, dim, force }) => {
  // ---- constant during a run
  const wall = cells({ solid: s.solid }, ({ solid }) => full * share(solid / h), "wall");
  const normal = cells({ solid: s.solid }, ({ solid }) => normalize([
    solid.at(1, 0, 0) - solid.at(-1, 0, 0), solid.at(0, 1, 0) - solid.at(0, -1, 0), solid.at(0, 0, 1) - solid.at(0, 0, -1)]), "normal");

  // ---- particles to grid. A wall counts as full of resting liquid
  const mass = scatter({}, ({ w }) => w, "mass");
  const seen = gather({ mass, wall }, ({ mass, wall, w }) => w * (mass + wall), "seen");
  const J = each({ seen, own: s.own }, ({ seen, own }) => max(seen / full, 1 + own), "J");
  const moving = scatter({ v: s.v, C: s.C }, ({ v, C, w, d }) => w * (v + C * d), "moving");
  const pushed = scatter({ C: s.C, J }, ({ C, J, w, d }) => {
    const stress = (C + transpose(C)) * nu - diagonal(max(c2 * (J - 1), -tension));
    return stress * d * (-4 * w * dt / (h * h * max(J, 0.6)));
  }, "pushed");

  // ---- the grid
  const vel = cells({ mass, flow: plus(moving, pushed, "flow"), solid: s.solid, normal }, ({ mass, flow, solid, normal, cell }) => {
    let v = flow / max(mass, 1e-9) - [0, g * dt, 0];
    if (solid < h) {
      v -= normal * min(dot(v, normal), 0);
      v /= 1 + dt * nu * (1 / max(solid, 0.02 * h) - 1 / h) / h;   // the wall is nearer than the grid thinks
    }
    const edge = min(cell.x, cell.y, cell.z) < 3 || cell.x > dim[0] - 4 || cell.y > dim[1] - 4 || cell.z > dim[2] - 4;
    return mass <= 0 || solid < 0 || edge ? [0, 0, 0] : v;
  }, "vel");

  // ---- and back
  const mean = gather({ vel }, ({ vel, w }) => w * vel, "mean");
  const C = gather({ vel }, ({ vel, w, d }) => outer(vel, d) * (w * 4 / (h * h)), "C");
  const own = each({ own: s.own, C }, ({ own, C }) =>
    clamp((1 + own) * (1 - dt * trace(C)) * (1 - dt / forget) + dt / forget, 0.9, 1.1) - 1, "own");
  const v = each({ mean }, ({ mean }) => mean * min(1, limit * h / dt / max(length(mean), 1e-9)), "v");   // never more than limit cells a step
  const x = each({ x: s.x, v }, ({ x, v }) => clamp(x + v * (dt / h), 3, dim - 3), "x");
  return { x, v, C, own };
};
`;
export const MPM_STATE: StateSpec = { x: { ty: 'v3', on: 'particle', place: true }, v: { ty: 'v3', on: 'particle' }, C: { ty: 'm3', on: 'particle' }, own: { ty: 'f', on: 'particle' }, solid: { ty: 'f', on: 'cell', still: true } };
export const MPM = runModule('mpm.js', MPM_SOURCE, { 'griddle/sweep': SWEEP }) as { step: (s: Record<string, Field>, given: Record<string, unknown>) => Record<string, Field> };
