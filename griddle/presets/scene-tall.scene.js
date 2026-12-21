// Breakfast: Twelve pancakes, settled under their own weight
import { scene, shape, matter, light, pile, mm, cm, watt } from "griddle";
import { plate, pancake, scoop, strokes, settle } from "griddle/pantry";
export default scene("tall stack on blue", s => {
  const n = s.count("pancakes", { min: 3, max: 14, value: 12 });
  s.put("plate", plate({ radius: mm(125), of: strokes }));
  s.put("stack", settle(pile(n, (i, r) => pancake({ radius: mm(r.in(56, 64)), thick: mm(r.in(12, 16.5)), droop: mm(r.in(0.5, 4)), seed: i + 1 }).nudge(r.pm(mm(4)), r.pm(mm(3))).spin(r.angle())).restOn(s.plate), { on: s.plate }));
  s.put("butter", scoop().at(0, cm(30), 0).restOn(s.stack));
  s.put("sun", light.panel(cm(34), cm(34)).kelvin(5400).power(watt(24)).at(cm(-70), cm(62), cm(62)).aim(s.stack).hidden());
  s.put("fill", light.panel(cm(90), cm(90)).kelvin(6500).power(watt(12)).at(cm(80), cm(40), cm(60)).aim(s.stack).hidden());
  s.sky({ top: "#0f7ad6", horizon: "#0a74cf", ground: "#0a6cc4", power: 0.9 });
  s.look({ tone: "film" });
  s.camera(c => c.lens(mm(85), 9).at(0, cm(13), cm(88)).look([0, cm(9.4), 0]).focus([0, cm(9), mm(55)]));
});
