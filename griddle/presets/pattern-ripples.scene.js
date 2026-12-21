// Patterns: Rings on a surface, displaced for real and not only shaded
import { scene, shape, matter, length, mm, cm } from "griddle";
import { studio, slate } from "griddle/pantry";
export default scene("ripples", s => {
  const n = s.range("rings", { min: 100, max: 900, value: 420 }), h = s.range("height", { min: 0, max: 0.004, value: 0.0016 });
  s.put("pool", shape.cylinder(cm(11), cm(2), mm(4)).displace(p => h * Math.cos(length(p.xz) * n) * Math.exp(-length(p.xz) * 16)).at(0, cm(1), 0).of(matter("mercury").color("#e4e6ea").metal().rough(0.06)));
  studio(s, { floor: slate, from: [0, cm(24), cm(52)], look: [0, cm(1), 0], fill: 3 });
});
