// Light: One large window: soft shadows that sharpen where things touch
import { scene, shape, group, matter, light, mm, cm, watt } from "griddle";
import { studio, linen, bowl } from "griddle/pantry";
export default scene("window", s => {
  const shell = s.color("egg", "#d9a77c", { swatches: ["#f1ece2", "#a9c0b8"] });
  const w = s.range("window", { min: 0.05, max: 1.2, value: 0.6 }), side = s.range("side", { min: -1, max: 1, value: -0.75 });
  s.put("table", shape.table().of(linen));
  s.put("bowl", bowl().on(s.table));
  const egg = matter("egg").color(shell).rough(0.5).scatter({ depth: mm(1.5), tint: "#fbeee0" });
  s.put("eggs", group([[11.5, 3, 0.6], [15, -1, 2.4]].map(([x, z, a]) => shape.sphere(cm(2.1)).stretch(1, 1.32, 1).tilt(1.5, a).of(egg).on(s.table, cm(x), cm(z)))));
  s.put("window", light.panel(w, w).kelvin(6000).power(watt(24)).at(side * 0.8, cm(50), cm(-20)).aim(s.bowl).hidden());
  studio(s, { floor: null, key: 0, fill: 0.4, of: [s.bowl, s.eggs], glow: 0.25 });
});
