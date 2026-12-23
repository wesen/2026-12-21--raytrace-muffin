// chart.ts — compute something once on a grid, then read it in any kernel. The function handed over is compiled like every
// other lambda, so it may use vectors, noise and captured values; only its answers reach the GPU.
import { compile, hash } from '../lang/program.ts';
import { chartOf } from '../lang/builtins.ts';
import type { Chart } from '../lang/builtins.ts';
import { makeGrid } from '../lang/ops.ts';
import { Griddled, callSite } from '../problem.ts';

const MADE = new Map<string, Chart>(); // turning a knob builds the scene again: what did not change is not computed again
/** compute something once on a grid and use it in any kernel: h = chart(mm(150), 400, p => value), p.x and p.z running over a square around the middle. h(p.x, p.z) reads it, smooth between the grid's points */
export function chart(width: number, cells: number, f: Function): Chart {
  const n = Math.max(3, Math.round(cells)); if (!(width > 0)) throw new Griddled({ code: 'not-a-length', message: `a chart is ${width} wide: give a length, as in mm(150)`, ...callSite() });
  if (n > 2048) throw new Griddled({ code: 'huge', message: `a chart of ${n} by ${n} points is too large; 2048 is the most`, ...callSite() });
  const h = width / (n - 1), data = new Float32Array(n * n), at = (i: number) => i * h - width / 2;
  if (f.length > 1) { for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[j * n + i] = f(at(i), at(j)); return chartOf(makeGrid(n, n, -width / 2, -width / 2, h, data)); }
  const c = compile({ f }, 'chart', 'a chart', kb => [kb.apply(f, [{ v: kb.input('p', 'v3') }], ['f'], 'f')]), key = `${c.program.id}|${width}|${n}|${hash(Array.from(c.data).join())}`;
  // a chart may itself read charts. Their ids are among the numbers of `data`, and an id is never used twice
  let made = MADE.get(key); if (made) { MADE.delete(key); MADE.set(key, made); return made; }
  const js = c.program.js(); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[j * n + i] = js(at(i), 0, at(j), c.data);
  made = chartOf(makeGrid(n, n, -width / 2, -width / 2, h, data)); MADE.set(key, made); if (MADE.size > 64) MADE.delete(MADE.keys().next().value!); return made;
}
