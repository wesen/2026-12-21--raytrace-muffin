// Shapes: warp bends space before the shape is measured
import { scene, shape, mm, cm } from "griddle";
import { studio, copper, slate } from "griddle/pantry";
export default scene("twist", s => {
  const turns = s.range("twist", { min: -40, max: 40, value: 18 }), sides = s.count("sides", { min: 3, max: 8, value: 4 });
  s.put("tower", shape.prism(sides, cm(2.6), cm(13), mm(2)).warp(p => { const a = turns * p.y, c = Math.cos(a), k = Math.sin(a); return [c * p.x + k * p.z, p.y, c * p.z - k * p.x]; }, mm(2)).at(0, cm(6.5), 0).of(copper));
  studio(s, { floor: slate, from: [0, cm(18), cm(70)], look: [0, cm(6.2), 0], fill: 2 });
});
