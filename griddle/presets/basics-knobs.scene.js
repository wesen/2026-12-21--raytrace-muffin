// Basics: One of every kind of knob
import { scene, shape, matter, mm, cm, row } from "griddle";
import { studio } from "griddle/pantry";
export default scene("knobs", s => {
  const n = s.count("how many", { min: 1, max: 9, value: 5 });
  const size = s.range("size", { min: 0.006, max: 0.03, value: 0.018 });
  const kind = s.pick("shape", ["ball", "box", "ring", "prism"], "box");
  const shiny = s.toggle("shiny", false);
  const tint = s.color("tint", "#3f7fb5");
  const skin = shiny ? matter("skin").color(tint).metal().rough(0.15) : matter("skin").color(tint).rough(0.6);
  const make = { ball: () => shape.sphere(size), box: () => shape.box(size * 1.7, size * 1.7, size * 1.7, mm(2)), ring: () => shape.torus(size, size * 0.35), prism: () => shape.prism(6, size, size * 1.5, mm(1)) }[kind];
  s.put("things", row(n, size * 2.6, x => make().at(x, cm(10), 0).of(skin).restOn(shape.table())));
  studio(s, { from: [0, cm(24), cm(70)], look: [0, cm(1.5), 0] });
});
