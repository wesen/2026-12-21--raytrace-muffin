// Matter: Sheen: the soft rim of cloth
import { scene, shape, matter, fbm, mm, cm } from "griddle";
import { studio, gold, walnut } from "griddle/pantry";
export default scene("velvet", s => {
  const c = s.color("cloth", "#5b1a35"), w = s.range("sheen", { min: 0, max: 1, value: 0.8 });
  s.put("cushion", shape.box(cm(15), cm(6), cm(13), cm(2.9)).displace(p => mm(2.5) * fbm(p, { size: cm(4) })).at(0, cm(3), 0).of(matter("velvet").color(c).rough(0.95).sheen({ color: "#ffb8cf", weight: w })));
  s.put("ring", shape.torus(cm(1.3), mm(1.8)).tilt(0.2).at(cm(1), cm(12), cm(1)).restOn(s.cushion).of(gold));
  studio(s, { floor: walnut, from: [0, cm(24), cm(58)], look: [0, cm(3.5), 0] });
});
