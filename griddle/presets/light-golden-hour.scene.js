// Light: A low sun, long shadows and a sky that fades to violet
import { scene, shape, matter, light, scatter, mm, cm, watt } from "griddle";
import { studio } from "griddle/pantry";
export default scene("golden hour", s => {
  const h = s.range("sun height", { min: 0.03, max: 0.9, value: 0.16 });
  s.put("pegs", scatter(16, { on: shape.table(), to: cm(17), seed: 6 }, (i, r) => shape.cylinder(cm(0.8), r.in(cm(2), cm(8)), mm(1.5)).of(matter("peg").color(r.pick(["#e9dcc9", "#c96f4a", "#40606e"])).rough(0.6))));
  s.put("sun", light.sphere(cm(5)).kelvin(2600).power(watt(220)).at(cm(-150), 1.8 * h, cm(-90)).hidden());
  studio(s, { key: 0, fill: 0, from: [cm(10), cm(22), cm(66)], look: [0, cm(2.5), 0], sky: ["#5b5f94", "#e8a27c", "#5a4a44"], glow: 0.45, lens: 50 });
});
