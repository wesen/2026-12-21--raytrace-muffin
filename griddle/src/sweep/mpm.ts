// mpm.ts — the liquid of src/sim/liquid.ts, written once in the sweep language: what happens, not where it is stored or
// in how many passes. It reads like the equations; the compiler decides the rest.
import { runModule } from '../lang/instrument.ts';
import { SWEEP, sweep } from './front.ts';
import type { Field, StateSpec, Sweep } from './front.ts';

export const MPM_SOURCE = `import { scatter, gather, each, cells, plus, largest, transpose, trace, outer, diagonal, max, min, abs, clamp, mix, length, dot, normalize } from "griddle/sweep";

// The part of a cell's kernel that lies inside a solid whose surface is d cells away: the B-spline's integral
const share = d => {
  const t = clamp(-d, -1.5, 1.5), u = 1.5 - abs(t), tail = u * u * u / 6;
  return clamp(abs(t) < 0.5 ? 0.5 + 0.75 * t - t * t * t / 3 : t > 0 ? 1 - tail : tail, 0, 1);
};
const nothing = () => [0, 0, 0];

export const step = (s, { h, dt, g, nu, c2, tension, forget, limit, full, dim, lo, rho, viscosity, force = nothing, skin, heat }) => {
  const top = limit * h / dt;   // m/s: the fastest anything may move
  // ---- constant during a run
  const wall = cells({ solid: s.solid }, ({ solid }) => full * share(solid / h), "wall");
  const normal = cells({ solid: s.solid }, ({ solid }) => normalize([
    solid.at(1, 0, 0) - solid.at(-1, 0, 0), solid.at(0, 1, 0) - solid.at(0, -1, 0), solid.at(0, 0, 1) - solid.at(0, 0, -1)]), "normal");

  // ---- particles to grid. A wall counts as full of resting liquid
  const mass = scatter({}, ({ w }) => w, "mass");
  const seen = gather({ mass, wall }, ({ mass, wall, w }) => w * (mass + wall), "seen");
  const J = each({ seen, own: s.own }, ({ seen, own }) => max(seen / full, 1 + own), "J");
  const thick = s.T ? each({ T: s.T }, ({ T }) => viscosity(heat.start + T) / rho, "thick") : each({ own: s.own }, () => nu, "thick");
  const moving = scatter({ v: s.v, C: s.C }, ({ v, C, w, d }) => w * (v + C * d), "moving");
  const pushed = scatter({ C: s.C, J, thick }, ({ C, J, thick, w, d }) => {
    const stress = (C + transpose(C)) * thick - diagonal(max(c2 * (J - 1), -tension));
    return stress * d * (-4 * w * dt / (h * h * max(J, 0.6)));
  }, "pushed");
  let flow = plus(moving, pushed, "flow");
  if (skin) {
    // Surface tension as a stress along the surface. lean points into the liquid, and is large only near the surface. The
    // blurred edge is centred on the true one, so half of it lies outside, where no particle carries stress: hence the 2
    const lean = gather({ mass, wall }, ({ mass, wall, w, d }) => d * (w * (mass + wall) * 4 / (h * h * full)), "lean");
    const held = scatter({ lean, J }, ({ lean, J, w, d }) => {
      const n = max(length(lean), 1e-6), u = lean / n, stress = (diagonal(1) - outer(u, u)) * (2 * n * skin);
      return stress * d * (-4 * w * dt / (h * h * max(J, 0.6)));
    }, "held");
    flow = plus(flow, held, "flow");
  }

  // ---- the grid
  const slow = s.T
    ? cells({ mass, syrupy: scatter({ thick }, ({ thick, w }) => w * thick, "syrupy") }, ({ mass, syrupy }) => syrupy / max(mass, 1e-9), "slow")
    : cells({ mass }, () => nu, "slow");
  const vel = cells({ mass, flow, slow, solid: s.solid, normal }, ({ mass, flow, slow, solid, normal, cell }) => {
    let v = flow / max(mass, 1e-9) - [0, g * dt, 0];
    v += force(lo + (cell + 0.5) * h, v) * dt;
    if (solid < h) {
      v -= normal * min(dot(v, normal), 0);
      v /= 1 + dt * slow * (1 / max(solid, 0.02 * h) - 1 / h) / h;   // the wall is nearer than the grid thinks
    }
    const edge = min(cell.x, cell.y, cell.z) < 3 || cell.x > dim[0] - 4 || cell.y > dim[1] - 4 || cell.z > dim[2] - 4;
    return mass <= 0 || solid < 0 || edge ? [0, 0, 0] : clamp(v, -top, top);
  }, "vel");

  // ---- and back
  const mean = gather({ vel }, ({ vel, w }) => w * vel, "mean");
  const C = gather({ vel }, ({ vel, w, d }) => outer(vel, d) * (w * 4 / (h * h)), "C");
  const own = each({ own: s.own, C }, ({ own, C }) =>
    clamp((1 + own) * (1 - dt * trace(C)) * (1 - dt / forget) + dt / forget, 0.9, 1.1) - 1, "own");
  const v = each({ mean }, ({ mean }) => mean * min(1, top / max(length(mean), 1e-9)), "v");   // never more than limit cells a step
  const x = each({ x: s.x, v }, ({ x, v }) => clamp(x + v * (dt / h), 3, dim - 3), "x");
  if (!s.T) return { x, v, C, own };

  // ---- heat: lost where a particle's kernel reaches into air, exchanged where it reaches into a solid. T counts from the
  // temperature at the start: a step changes it by some 1e-5 K, which a 32-bit float near 340 could not hold
  const filled = cells({ mass, wall }, ({ mass, wall }) => (mass + wall) / full, "filled");   // not clipped at 1: in the bulk, more here makes up for less there
  const covered = gather({ filled }, ({ filled, w }) => w * filled, "covered");
  const touching = gather({ wall }, ({ wall, w }) => w * (wall / full), "touching");
  const T = each({ T: s.T, covered, touching }, ({ T, covered, touching }) =>
{
    const t = T + (heat.air - T) * clamp(heat.airRate * dt * (0.99 - covered), 0, 1);   // a hundredth is noise: the inside must not cool
    return t + (heat.solid - t) * clamp(heat.solidRate * dt * touching, 0, 1);
  }, "T");
  return { x, v, C, own, T };
};
`;
/** what the equations need; lengths in metres, pressures and viscosities over density */
export interface MpmGiven {
  h: number; dt: number; g: number; nu: number; c2: number; tension: number; forget: number; limit: number; full: number; dim: number[]; lo?: number[]; rho?: number;
  /** m/s² at a point in the scene, for liquid moving at v: (p, v) => [x, y, z] */ force?: Function;
  /** surface tension over density, m³/s²; 0 or nothing: none */ skin?: number;
  /** with heat, viscosity is a function of temperature, in Pa·s. Rates are per second for a kernel wholly in air or solid */
  viscosity?: Function; /** air, solid and range count from `start` */ heat?: { start: number; air: number; solid: number; airRate: number; solidRate: number; range: [number, number] };
}
/** a particle's fields, and the range each one keeps to */
export function mpmState(q: MpmGiven): StateSpec {
  const top = (q.limit * q.h) / q.dt;
  return {
    x: { ty: 'v3', on: 'particle', place: true, range: [3, Math.max(...q.dim) - 3] }, v: { ty: 'v3', on: 'particle', range: [-top, top] }, C: { ty: 'm3', on: 'particle', range: [(-6 * top) / q.h, (6 * top) / q.h] }, own: { ty: 'f', on: 'particle', range: [-0.1, 0.1] },
    ...(q.heat ? { T: { ty: 'f', on: 'particle', range: q.heat.range } as const } : {}), solid: { ty: 'f', on: 'cell', still: true, range: [-1e3, 1e3] },
  };
}
const MPM = runModule('mpm.js', MPM_SOURCE, { 'griddle/sweep': SWEEP }) as { step: (s: Record<string, Field>, given: Record<string, unknown>) => Record<string, Field> };
/** the solver's step for these numbers, as a graph */
export const mpm = (q: MpmGiven): Sweep => sweep(mpmState(q), q.h, s => MPM.step(s, { lo: [0, 0, 0], rho: 1, ...q }));
