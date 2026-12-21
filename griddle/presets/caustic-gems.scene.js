// Caustics: Cut stones that throw sparks of colour
import { scene, shape, group, matter, light, fract, length, cm, watt } from "griddle";
import { studio } from "griddle/pantry";
export default scene("gems", s => {
  const gem = (r, c, i) => shape.field(p => {
    const a = Math.atan2(p.z, p.x), w = fract(a / 6.2832 * 8) * 0.7854 - 0.3927, x = length(p.xz) * Math.cos(w);
    return Math.max(x * 0.64 + p.y * 0.77 - r * 0.66, x * 0.76 - p.y * 0.65 - r * 0.6, x - r * 0.96, p.y - r * 0.42);
  }, r * 2.1).of(matter("gem").clear({ ior: 2.0, tint: c, at: cm(2.2), abbe: 14 }));
  s.put("gems", group([["#ffffff", 1.7, 0, 0], ["#ff8d9a", 1.2, 5, 2], ["#8fc7ff", 1.3, -5, 2.4], ["#a6f0c0", 1, 2.4, 6]].map(([c, r, x, z], i) => gem(cm(r), c, i).tilt(0.75, i * 1.7).at(cm(x), cm(6), cm(z)).restOn(shape.table()))));
  s.put("spark", light.sphere(cm(0.7)).kelvin(5600).power(watt(70)).at(cm(-30), cm(55), cm(-32)).hidden());
  studio(s, { key: 0, fill: 0, from: [0, cm(26), cm(36)], look: [0, cm(0.8), cm(2)], lens: 60, f: 8, glow: 0.3 });
});
