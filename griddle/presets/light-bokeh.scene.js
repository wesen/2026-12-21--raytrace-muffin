// Light: Far lamps out of focus, shaped by the iris
import { scene, shape, light, mm, cm, watt } from "griddle";
import { walnut, blueberry } from "griddle/pantry";
export default scene("bokeh", s => {
  const blades = s.count("blades", { min: 0, max: 9, value: 6 }), stop = s.range("f-number", { min: 1.4, max: 16, value: 2, log: true });
  s.put("table", shape.box(cm(120), cm(4), cm(50)).at(0, cm(-2), cm(5)).of(walnut));
  s.put("berry", blueberry({ r: cm(1.4) }).tilt(0.5, 1).at(0, cm(5), 0).restOn(s.table));
  s.put("city", light.many(26, (i, r) => light.sphere(cm(1.2)).kelvin(r.pick([2200, 2700, 3400, 5500, 9000])).power(watt(r.in(0.03, 0.14))).at(r.in(cm(-120), cm(120)), r.in(cm(-75), cm(10)), cm(-330))));
  s.put("key", light.panel(cm(30), cm(30)).kelvin(4000).power(watt(3)).at(cm(-30), cm(35), cm(25)).aim(s.berry).hidden());
  s.sky({ top: "#0d0f16", horizon: "#0d0f16", ground: "#0b0a0d", power: 0.5 });
  s.camera(c => c.lens(mm(85), stop).at(0, cm(8), cm(45)).look([0, cm(1.8), 0]).focus([0, cm(1.5), cm(1.2)]).blades(blades > 2 ? blades : 0));
});
