// Liquids: A force from a line of code: cream dragged round until it climbs the sides
import { scene, liquid, shape, mm, cm } from "griddle";
import { studio, bowl, slate, cream, walnut } from "griddle/pantry";
export default scene("swirl", s => {
  const spin = s.range("turns a second", { min: 0, max: 3, value: 1.1 }) * 6.2832;
  s.put("bowl", bowl({ radius: cm(5.4), depth: cm(3.6), of: slate }).on(shape.table()));
  s.put("cream", liquid(cream.flow({ density: 1010, viscosity: 0.02 })).fill(shape.cylinder(cm(3.2), mm(10)).at(0, cm(1.1), 0)).push((p, v) => {
    const wind = [spin * p.z, 0, -spin * p.x]; // the speed of a turning bowl
    return 14 * (wind - [v.x, 0, v.z]);
  }).detail(mm(2)).within(mm(3)));
  studio(s, { floor: walnut, of: s.bowl, up: 0.75, size: 0.8 }); s.clock({ seconds: 1.5, show: 0.8 });
});
