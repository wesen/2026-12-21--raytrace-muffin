// Shapes: Every built-in solid
import { scene, shape, group, matter, mm, cm } from "griddle";
import { studio } from "griddle/pantry";
export default scene("all", s => {
  const list = [shape.sphere(cm(2)), shape.box(cm(3.4), cm(3.4), cm(3.4), mm(3)), shape.cylinder(cm(1.8), cm(3.6), mm(2)), shape.capsule(cm(1.2), cm(2)), shape.torus(cm(1.7), cm(0.6)), shape.cone(cm(2), cm(0.6), cm(3.8), mm(1)), shape.prism(6, cm(2), cm(3), mm(1)), shape.lathe([[0, 0], [cm(1.4), cm(0.2)], [cm(1), cm(1.8)], [cm(2), cm(3.6)]], mm(2.5))];
  const tones = ["#d9593d", "#e8a33d", "#e9d8a6", "#6a994e", "#2a9d8f", "#3d6fa5", "#7b5ea7", "#c05a8a"];
  s.put("all", group(list.map((q, i) => q.at((i % 4 - 1.5) * cm(6.4), cm(6), (Math.floor(i / 4) - 0.5) * cm(7)).of(matter("clay").color(tones[i]).rough(0.55)).restOn(shape.table()))));
  studio(s, { from: [0, cm(34), cm(64)], look: [0, cm(1.4), 0] });
});
