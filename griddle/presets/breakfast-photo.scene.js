// Breakfast: As close to a photograph as it gets: crust you could feel, and syrup simulated as a film
import { scene, shape, light, group, mm, cm, ml, watt, deg } from "griddle";
import { griddleCake, softButter, flatPlate, coarseLinen, fork, settle, drench } from "griddle/pantry";
export default scene("photo", s => {
  const amber = s.color("syrup colour", "#d79a3c", { swatches: ["#b5651d", "#7a2e12", "#c2203a"] });
  const handle = s.color("fork handle", "#d2d8b0", { swatches: ["#c8452f", "#2f6f8f", "#efe6d2"] });
  const heat = s.range("heat", { min: -0.4, max: 0.4, value: -0.04 }), syrup = s.range("syrup", { min: 5, max: 120, value: 56, unit: "ml" });
  s.put("cloth", shape.table().of(coarseLinen));
  s.put("fork", fork({ color: handle }).spin(deg(-40)).on(s.cloth, mm(112), mm(-112)));
  // three cakes, fanned: x, z, height and radius in mm, how it is turned, how much hotter than the others. Gravity does the rest
  const dish = flatPlate({ r: cm(13.2) }).on(s.cloth), cakes = [[-27, 8, 22, 68, 0.4, -0.04], [-6, 12, 46, 71, 2.1, 0.02], [17, -12, 80, 80, 3.6, 0]];
  const stack = settle(group(cakes.map(([x, z, h, r, turn, more], i) => griddleCake({ radius: mm(r), heat: heat + more, seed: i * 3 + 2 }).spin(turn).at(mm(x), mm(h), mm(z)))), { on: dish, stiffness: 7000 });
  const butter = softButter({ seed: 3 }).spin(0.35).on(stack, mm(4), mm(-12));
  // a stream that wanders to and fro over everything, from the back to the front, and then a minute to run. Now and then it
  // carries melted butter, which draws white lines
  const pour = Array.from({ length: 90 }, (_, i) => { const u = i / 89; return [mm(6 - 22 * u) + mm(74) * Math.sin(u * 40) * (0.7 + 0.3 * Math.sin(u * 9)), mm(-70 + 150 * u) + mm(8) * Math.cos(u * 23), i === 40 || i === 41 || i === 58 || i === 71 ? 1 : 0]; });
  s.put("food", drench(stack, { tint: amber, on: dish, pour, volume: ml(syrup), seconds: 60, soak: 2.2e-5, butter, melted: ml(1.2) }));
  s.put("butter", butter);
  s.put("window", light.panel(cm(40), cm(34)).kelvin(6000).power(watt(52)).at(cm(-52), cm(62), cm(-40)).aim(s.butter).hidden());
  s.put("bounce", light.panel(cm(90), cm(70)).kelvin(6500).power(watt(15)).at(cm(20), cm(62), cm(74)).aim(s.butter).hidden());
  s.sky({ top: "#dfe6ee", horizon: "#e6e2da", ground: "#a59c90", power: 0.55 });
  s.look({ tone: "plain", ev: 0.4, warm: 0.015 });
  s.camera(c => c.lens(mm(80), 15).at(mm(-46), cm(46), cm(41)).look([mm(4), mm(22), mm(-2)]).focus([mm(10), mm(52), mm(20)]));
});
