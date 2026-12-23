// Basics: One ball on a table: the smallest useful scene
import { scene, shape, matter, cm } from "griddle";
import { studio } from "griddle/pantry";
export default scene("ball", s => {
  const r = s.range("radius", { min: 0.01, max: 0.06, value: 0.04 });
  const c = s.color("colour", "#d9593d");
  s.put("ball", shape.sphere(r).at(0, r, 0).of(matter("paint").color(c).rough(0.35)));
  studio(s, { look: [0, cm(3), 0] });
});
