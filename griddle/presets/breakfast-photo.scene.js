// Breakfast: As close to a photograph as it gets: crust you could feel, and syrup simulated as a film
import { scene, shape, light, group, mm, cm, ml, watt, deg } from "griddle";
import { griddleCake, softButter, flatPlate, coarseLinen, fork, settle, drench } from "griddle/pantry";
export default scene("photo", s => {
  const heat = s.range("heat", { min: -0.4, max: 0.4, value: -0.05 }), syrup = s.range("syrup", { min: 5, max: 120, value: 56, unit: "ml" });
  s.put("cloth", shape.table().of(coarseLinen));
  s.put("fork", fork().spin(deg(-40)).on(s.cloth, mm(112), mm(-112)));
  // three cakes, fanned: x, z, height and radius in mm, how it is turned, how much hotter than the others. Gravity does the rest
  const dish = flatPlate().on(s.cloth), cakes = [[-26, 4, 20, 63, 0.4, 0.02], [-6, 9, 40, 66, 2.1, 0], [17, -14, 73, 74, 3.6, 0]];
  const stack = settle(group(cakes.map(([x, z, h, r, turn, more], i) => griddleCake({ radius: mm(r), heat: heat + more, seed: i * 3 + 2 }).spin(turn).at(mm(x), mm(h), mm(z)))), { on: dish, stiffness: 7000 });
  const butter = softButter({ seed: 3 }).spin(0.35).on(stack, mm(4), mm(-12));
  // a stream that wanders to and fro over everything, from the back to the front, and then a minute to run
  const pour = Array.from({ length: 90 }, (_, i) => { const u = i / 89; return [mm(6 - 22 * u) + mm(74) * Math.sin(u * 40) * (0.7 + 0.3 * Math.sin(u * 9)), mm(-70 + 150 * u) + mm(8) * Math.cos(u * 23)]; });
  s.put("food", drench(stack, { on: dish, pour, volume: ml(syrup), seconds: 60, soak: 2.2e-5, butter, melted: ml(2) }));
  s.put("butter", butter);
  s.put("window", light.panel(cm(32), cm(28)).kelvin(6000).power(watt(60)).at(cm(-60), cm(52), cm(-48)).aim(s.butter).hidden());
  s.put("bounce", light.panel(cm(90), cm(70)).kelvin(6500).power(watt(7)).at(cm(60), cm(60), cm(50)).aim(s.butter).hidden());
  s.sky({ top: "#dfe6ee", horizon: "#e6e2da", ground: "#a59c90", power: 0.32 });
  s.look({ tone: "plain", ev: 0.18 });
  s.camera(c => c.lens(mm(79), 10).at(mm(-46), cm(46), cm(41)).look([mm(4), mm(22), mm(-2)]).focus([mm(10), mm(52), mm(20)]));
});
