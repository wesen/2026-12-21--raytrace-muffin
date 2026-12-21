// Caustics: The bright curve inside a ring
import { scene, shape, matter, light, mm, cm, watt } from "griddle";
import { studio } from "griddle/pantry";
export default scene("ring", s => {
  const metal = s.color("metal", "#f6cf7f", { swatches: ["#f2f0ec", "#f0a58a"] });
  const h = s.range("lamp height", { min: 0.15, max: 1.2, value: 0.3 }), r = s.range("lamp size", { min: 0.003, max: 0.05, value: 0.008, log: true });
  s.put("ring", shape.cylinder(cm(5.2), cm(2.6), mm(1)).cut(shape.cylinder(cm(5), cm(5)), mm(0.4)).on(shape.table()).of(matter("polished brass").color(metal).metal().rough(0.05)));
  s.put("lamp", light.sphere(r).kelvin(3800).power(watt(40)).at(cm(-46), h, cm(-22)).hidden());
  studio(s, { key: 0, fill: 0, from: [0, cm(34), cm(30)], look: [0, 0, 0], lens: 60, f: 11, glow: 0.2 });
});
