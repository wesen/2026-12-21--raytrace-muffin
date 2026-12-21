// Camera: Two centimetres of a berry, a paper-thin slice in focus
import { scene, shape, scatter, mm, cm } from "griddle";
import { studio, linen, blueberry } from "griddle/pantry";
export default scene("macro", s => {
  const stop = s.range("f-number", { min: 2.8, max: 32, value: 8, log: true });
  s.put("berries", scatter(7, { on: shape.table(), to: cm(3), seed: 2 }, (i, r) => blueberry({ r: r.in(mm(7), mm(9)) }).tilt(r.pm(0.7), r.angle())));
  studio(s, { floor: linen, from: [0, cm(6), cm(14)], look: [0, mm(9), 0], focus: [0, mm(12), mm(9)], lens: 90, f: stop });
});
