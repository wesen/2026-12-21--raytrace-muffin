// Liquids: A block of water let go in a glass tank
import { scene, shape, matter, light, liquid, mm, cm, watt } from "griddle";
import { studio, water } from "griddle/pantry";
export default scene("dam", s => {
  const tone = s.color("water colour", "#dff3f4", { swatches: ["#4aa8d8", "#5fd08a"] });
  const wide = s.range("block", { min: 0.02, max: 0.08, value: 0.05 });
  s.put("tank", shape.box(cm(16), cm(10), cm(7)).cut(shape.box(cm(15.2), cm(10), cm(6.2)).at(0, mm(4), 0)).at(0, cm(5), 0).of(matter("tank").clear({ ior: 1.333, tint: "#eefaf8", at: 0.2 })));
  s.put("water", liquid(water.clear({ tint: tone })).fill(shape.box(wide, cm(7), cm(6)).at(cm(-7.4) + wide / 2, cm(4), 0)).detail(mm(3)).within(mm(4)));
  s.put("back", light.panel(cm(90), cm(40)).kelvin(6500).power(watt(20)).at(0, cm(22), cm(-60)).aim([0, cm(6), 0]));
  studio(s, { of: s.tank, up: 0.16, turn: 0.2, size: 0.8, key: 0.5, sky: ["#8fa6b8", "#c5ced2", "#77736c"] }); s.look({ bounces: 24 }); s.clock({ seconds: 1.5, show: 0.33 });
});
