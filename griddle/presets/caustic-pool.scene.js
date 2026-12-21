// Caustics: Sunlight on the floor of a pool
import { scene, shape, matter, light, mix, rgb, smoothstep, fract, fbm, mm, cm, watt } from "griddle";
import { studio } from "griddle/pantry";
export default scene("pool", s => {
  const wave = s.range("waves", { min: 0, max: 0.006, value: 0.0026 }), size = s.range("wave size", { min: 0.02, max: 0.1, value: 0.045 }), deep = s.range("depth", { min: 0.04, max: 0.2, value: 0.11 });
  const tile = matter("tile").color(p => { const g = Math.min(Math.abs(fract(p.x / cm(4)) - 0.5), Math.abs(fract(p.z / cm(4)) - 0.5)); return mix(rgb("#e8f2f0"), rgb("#8fc3c8"), smoothstep(0.47, 0.485, Math.max(Math.abs(fract(p.x / cm(4)) - 0.5), Math.abs(fract(p.z / cm(4)) - 0.5))) + 0.0 * g); }).rough(0.6);
  s.put("floor", shape.box(cm(60), cm(2), cm(60)).at(0, cm(-1), 0).of(tile));
  s.put("water", shape.box(cm(59), deep, cm(59)).displace(p => p.y > 0 ? wave * fbm([p.x, 0, p.z], { size, octaves: 3 }) : 0).at(0, deep / 2 + mm(0.2), 0).of(matter("pool water").clear({ ior: 1.333, tint: "#a9e4e6", at: cm(40) })));
  s.put("sun", light.sphere(cm(1.6)).kelvin(5600).power(watt(900)).at(cm(-60), cm(150), cm(-50)).hidden());
  studio(s, { floor: null, key: 0, fill: 0, from: [0, cm(46), cm(40)], look: [0, 0, cm(2)], lens: 60, f: 11, sky: ["#7fb0e0", "#c9dcea", "#5f7f88"], glow: 0.4 });
});
