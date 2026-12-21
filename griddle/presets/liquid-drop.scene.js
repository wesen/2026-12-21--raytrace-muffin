// Liquids: A drop of cream meets a thin pool
import { scene, shape, matter, liquid, mm, cm } from "griddle";
import { studio, walnut, slate, plate } from "griddle/pantry";
export default scene("drop", s => {
  const speed = s.range("speed", { min: 0.3, max: 3, value: 1.6, unit: "m/s" });
  s.put("dish", plate({ radius: cm(6), of: slate }).on(shape.table()));
  s.put("cream", liquid(matter("milk").color("#f7f4ec").rough(0.25).flow({ density: 1030, viscosity: 0.004 })).fill(shape.cylinder(cm(3.2), mm(6)).at(0, cm(1), 0)).fill(shape.sphere(mm(7)).at(0, cm(4), 0), [0, -speed, 0]).detail(mm(1.8)).within(mm(3)));
  studio(s, { floor: walnut, of: s.dish, up: 0.4, size: 0.8 }); s.clock({ seconds: 0.7, show: 0.085 });
});
