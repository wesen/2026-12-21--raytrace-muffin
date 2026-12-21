// sweep-film.ts — how far does the wall seem to be from where it is? Syrup runs down a wall; its speed profile is fitted with
// theory plus a slip length, for several places of the wall between two grid points.
// node scripts/sweep-film.ts <cell mm> <courant,...> [wall model]
import { load } from '../src/api/index.ts'; import { assemble } from '../src/render/assemble.ts'; import { Compiled } from '../src/sim/compiled.ts'; import { TUNE, plan } from '../src/sim/run.ts'; import { device, pipes } from './sweep-dev.ts';
const dev = await device(), pipe = pipes(dev), cell = +process.argv[2], rows: string[] = [];
for (const courant of process.argv[3].split(',').map(Number)) for (const s of [0, 0.25, 0.5, 0.75]) {
  TUNE.courant = courant;
  const d = load('t', `import { scene, shape, liquid, mm } from "griddle"; import { syrup } from "griddle/pantry"; export default scene("t", s => { s.put("wall", shape.box(mm(12), mm(94), mm(24)).at(mm(-6), mm(47), 0)); s.put("syrup", liquid(syrup).fill(shape.box(mm(6), mm(60), mm(14)).at(mm(3), mm(60), 0)).detail(mm(${cell})).within(mm(${6 + s * cell}))); s.clock({ seconds: 0.5 }); });`).build({}), a = assemble(d), p = plan(d, a)!, c = await Compiled.create(dev, p, a, pipe);
  c.frame(); await dev.queue.onSubmittedWorkDone(); c.frame(); const P = await c.read(), D = 0.006, tau = (4 * D * D * p.rho) / (Math.PI ** 2 * p.mu), t = 2 / 24, g = (p.rho * 9.81) / p.mu, q = [0, 0, 0, 0, 0, 0], n = [0, 0, 0, 0, 0, 0];
  let slip = 0, m = 0;
  for (let i = 0; i < p.n; i++) { const x = p.lo[0] + P[i * 20] * p.h, y = p.lo[1] + P[i * 20 + 1] * p.h, z = p.lo[2] + P[i * 20 + 2] * p.h; if (x < 0 || x > D || Math.abs(z) > 0.004 || y < 0.045 || y > 0.06) continue;
    let th = D * x - (x * x) / 2; for (let k = 0; k < 6; k++) { const w = (2 * k + 1) * Math.PI; th -= ((16 * D * D) / w ** 3) * Math.sin((w * x) / (2 * D)) * Math.exp((-t / tau) * (2 * k + 1) ** 2); } const b = Math.min(5, Math.floor((x / D) * 6)); q[b] += -P[i * 20 + 5] / (g * th); n[b]++; if (x > 0.002 && x < 0.005) { slip += (-P[i * 20 + 5] / g - th) / D; m++; } }
  const cellX = (0 - p.lo[0]) / p.h, o = Math.ceil(cellX - 0.5) + 0.5 - cellX; // from the wall to the first grid point in the liquid
  console.log(`courant ${courant}, first grid point ${o.toFixed(2)} cells off the wall: slip ${((slip / m / p.h)).toFixed(3)} cells; speed over theory from wall to surface ${q.map((x, i) => (x / n[i]).toFixed(3)).join(' ')}`); c.destroy();
}
process.exit();
