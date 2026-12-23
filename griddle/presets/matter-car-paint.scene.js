// Matter: A clear coat over flakes of metal
import { scene, shape, matter, mix, rgb, smoothstep, cells, mm, cm } from "griddle";
import { studio } from "griddle/pantry";
export default scene("car paint", s => {
  const base = s.color("paint", "#7d1128"), flake = s.range("flakes", { min: 0, max: 1, value: 0.6 });
  const paint = matter("car paint").color(p => mix(rgb(base), rgb("#ffd9c2"), flake * 0.6 * smoothstep(0.55, 1.0, cells(p, { size: mm(0.35) }).x))).metal(0.55).rough(0.38).coat({ weight: 1, rough: 0.02 });
  s.put("body", shape.box(cm(9), cm(3), cm(5), cm(1.4)).blend(shape.sphere(cm(3)).stretch(1.1, 0.8, 0.85).at(cm(-0.6), cm(1.6), 0), cm(1.6)).at(0, cm(1.8), 0).of(paint));
  studio(s, { look: [0, cm(2), 0], fill: 2 });
});
