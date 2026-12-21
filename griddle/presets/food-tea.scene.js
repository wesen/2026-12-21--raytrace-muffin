// Food: Tea in porcelain: the colour is its depth
import { scene, shape, matter, mm, cm } from "griddle";
import { studio, linen, porcelain, plate, bowl } from "griddle/pantry";
export default scene("tea", s => {
  const brew = s.color("tea colour", "#c8571b", { swatches: ["#b7b84a", "#a3122c"] });
  const strong = s.range("strength", { min: 0.002, max: 0.05, value: 0.011, log: true, unit: "" });
  s.put("saucer", plate({ radius: cm(7), of: porcelain }).restOn(shape.table()));
  s.put("cup", bowl({ radius: cm(4.6), depth: cm(5) }).at(0, cm(6), 0).restOn(s.saucer));
  s.put("tea", shape.lathe([[0, cm(1.6)], [cm(1.4), cm(1.6)]], cm(3.0)).blend(shape.cylinder(cm(3.98), cm(1.6)).at(0, cm(2.6), 0), mm(4)).keep(shape.box(cm(10), cm(4), cm(10)).at(0, cm(1.4), 0)).at(0, s.cup.pos[1], 0).of(matter("tea").clear({ ior: 1.333, tint: brew, at: strong })));
  studio(s, { floor: linen, from: [0, cm(19), cm(34)], look: [0, cm(2.6), 0], lens: 70 });
});
