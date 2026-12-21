// Caustics: Glass, crystal and a copper ring under one small lamp
import { scene, shape, matter, light, mm, cm, watt } from "griddle";
import { copper, tumbler, marble } from "griddle/pantry";
const crystal = matter("crystal").clear({ ior: 1.62, abbe: 22 });
const paper = matter("paper").color("#e9e4da").rough(0.9);
export default scene("caustics", s => {
  s.put("table", shape.box(cm(90), cm(4), cm(90)).at(0, cm(-2), 0).of(paper));
  s.put("ball", shape.sphere(cm(3)).at(cm(-8), cm(3.2), cm(1)).of(crystal));
  s.put("ring", shape.cylinder(cm(4), cm(2.4), mm(1)).cut(shape.cylinder(cm(3.8), cm(4)), mm(0.4)).at(cm(9), cm(1.2), cm(1)).of(copper));
  s.put("glass", tumbler({ radius: cm(2.6), height: cm(7) }).at(cm(0.5), 0, cm(-4)).restOn(s.table));
  s.put("prism", shape.prism(3, cm(1.4), cm(5), mm(0.4)).tilt(Math.PI / 2, 0.7).at(cm(1), cm(1.6), cm(6)).of(crystal).restOn(s.table));
  s.put("sun", light.sphere(cm(1.2)).kelvin(4800).power(watt(60)).at(cm(-45), cm(55), cm(-50)).hidden());
  s.sky({ top: "#20242c", horizon: "#1a1a1e", ground: "#101010", power: 0.5 });
  s.look({ shadows: "photons" });
  s.camera(c => c.lens(mm(50), 11).at(0, cm(38), cm(42)).look([0, cm(1), 0]).focus([0, 0, 0]));
});
