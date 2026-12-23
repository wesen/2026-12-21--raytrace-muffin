// Caustics: A glass of wine and its red light
import { scene, shape, matter, light, mm, cm, watt } from "griddle";
import { studio, glass } from "griddle/pantry";
export default scene("wine", s => {
  const red = s.color("wine colour", "#c2183a", { swatches: ["#e9c46a", "#f09a9a"] });
  const fill = s.range("wine", { min: 0.008, max: 0.034, value: 0.024 });
  s.put("glass", shape.lathe([[0, 0], [cm(3.2), mm(1)]], mm(2)).blend(shape.cylinder(mm(3), cm(7)).at(0, cm(3.6), 0), mm(5)).blend(shape.lathe([[0, cm(7.2)], [cm(2), cm(7.8)], [cm(3.6), cm(10)], [cm(3.5), cm(12.6)], [cm(2.9), cm(15.4)]], mm(1.6)), mm(4)).lift(mm(1.2)).of(glass));
  s.put("wine", shape.lathe([[0, cm(8)], [cm(1.2), cm(8.6)]], mm(8)).blend(shape.sphere(cm(3.3)).squash(0.82).at(0, cm(10), 0), mm(8)).keep(shape.box(cm(9), cm(6), cm(9)).at(0, cm(4.6) + fill, 0)).lift(mm(1.2)).of(matter("wine").clear({ ior: 1.345, tint: red, at: mm(9) })));
  s.put("sun", light.sphere(cm(1.2)).kelvin(4600).power(watt(90)).at(cm(-60), cm(46), cm(-46)).hidden());
  studio(s, { key: 0, fill: 0, from: [0, cm(26), cm(62)], look: [cm(2), cm(6), 0], lens: 55, f: 8, glow: 0.3 });
});
