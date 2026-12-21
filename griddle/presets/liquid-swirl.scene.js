// Liquids: A force from a line of code: cream stirred by a wind that turns
import { scene, liquid, shape, matter, clamp, length, normalize, mm, cm } from "griddle";
import { studio, bowl, slate, cream, walnut } from "griddle/pantry";
export default scene("swirl", s => {
  const g = s.range("strength", { min: 0, max: 14, value: 9, unit: "m/s²" });
  s.put("bowl", bowl({ radius: cm(5.4), depth: cm(3.6), of: slate }).on(shape.table()));
  s.put("cream", liquid(cream.flow({ density: 1010, viscosity: 0.02 })).fill(shape.cylinder(cm(3.4), mm(11)).at(0, cm(1.3), 0)).push(p => {
    const r = Math.max(length(p.xz), 0.004);
    return [g * p.z / r, 0, -g * p.x / r];
  }).detail(mm(2)).within(mm(3)));
  studio(s, { floor: walnut, of: s.bowl, up: 0.75, size: 0.8 }); s.clock({ seconds: 1.5, show: 0.8 });
});
