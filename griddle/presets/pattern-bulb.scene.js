// Patterns: The Mandelbulb: eight steps of a loop, unrolled by the compiler
import { scene, shape, matter, clamp, length, cm } from "griddle";
import { studio, slate } from "griddle/pantry";
export default scene("bulb", s => {
  const power = s.range("power", { min: 2, max: 10, value: 8 });
  s.put("bulb", shape.field(p => {
    const c = p / cm(4.6); let z = c, dr = 1, r = length(z);
    for (let i = 0; i < 7; i++) {
      if (r < 2) {
        const a = Math.acos(clamp(z.y / Math.max(r, 0.0001), -1, 1)) * power, b = Math.atan2(z.z, z.x) * power, k = Math.pow(Math.max(r, 0.0001), power);
        dr = Math.pow(Math.max(r, 0.0001), power - 1) * power * dr + 1;
        z = [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)] * k + c;
        r = length(z);
      }
    }
    return 0.5 * Math.log(Math.max(r, 0.0001)) * r / dr * cm(4.6);
  }, cm(11.6)).slope(1.6).at(0, cm(5.8), 0).of(matter("coral").color("#d8785a").rough(0.6)));
  studio(s, { floor: slate, of: s.bulb, size: 0.86 });
});
