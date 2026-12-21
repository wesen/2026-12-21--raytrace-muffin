// Breakfast: Twelve pancakes, settled under their own weight, and syrup finding its way down
import { scene, shape, light, liquid, pile, mm, cm, ml, watt } from "griddle";
import { plate, pancake, griddled, scoop, strokes, settle, syrup } from "griddle/pantry";
export default scene("tall stack on blue", s => {
  const blue = s.color("backdrop", "#0a74cf", { swatches: ["#e8b7c0", "#e6c34a"] });
  const n = s.count("pancakes", { min: 3, max: 14, value: 12 }), wet = s.toggle("syrup", true);
  s.put("plate", plate({ radius: mm(125), of: strokes }));
  const cake = (i, r) => pancake({ radius: mm(r.in(56, 64)), thick: mm(r.in(12, 16.5)), lobes: 0.3, crease: 0.7, droop: mm(r.in(0.5, 4)), seed: i + 1, of: griddled({ seed: i + 1, heat: r.in(-0.3, -0.05) }) });
  s.put("stack", settle(pile(n, (i, r) => cake(i, r).nudge(r.pm(mm(4)), r.pm(mm(3))).spin(r.angle())).on(s.plate), { on: s.plate }));
  s.put("butter", scoop().on(s.stack));
  const top = s.stack.top[1];
  if (wet) s.put("syrup", liquid(syrup.flow({ density: 1330, viscosity: 5 })).fill(shape.cylinder(mm(50), mm(5)).at(0, top + mm(3), mm(8))).tension(0.08).detail(mm(2.3)).within(mm(12)));
  s.put("sun", light.panel(cm(34), cm(34)).kelvin(5400).power(watt(24)).at(cm(-70), cm(62), cm(62)).aim(s.stack).hidden());
  s.put("fill", light.panel(cm(90), cm(90)).kelvin(6500).power(watt(12)).at(cm(80), cm(40), cm(60)).aim(s.stack).hidden());
  s.sky({ top: blue, horizon: blue, ground: blue, power: 0.9 }); s.clock({ seconds: 4, show: 2.2 });
  s.camera(c => c.lens(mm(85), 9).at(0, cm(13), cm(88)).look([0, cm(9.4), 0]).focus([0, cm(9), mm(55)]));
});
