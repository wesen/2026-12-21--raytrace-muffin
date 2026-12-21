// Matter: From mirror to chalk in seven steps, in metal and in paint
import { scene, shape, matter, cm, row } from "griddle";
import { studio } from "griddle/pantry";
export default scene("roughness", s => {
  const c = s.color("colour", "#b5533c");
  s.put("metal", row(7, cm(5.4), (x, i, u) => shape.sphere(cm(2.4)).at(x, cm(2.4), cm(-3)).of(matter("metal").color("#e6c28c").metal().rough(0.02 + 0.9 * u))));
  s.put("paint", row(7, cm(5.4), (x, i, u) => shape.sphere(cm(2.4)).at(x, cm(2.4), cm(3.4)).of(matter("paint").color(c).rough(0.02 + 0.96 * u))));
  studio(s, { from: [0, cm(26), cm(76)], look: [0, cm(2), 0] });
});
