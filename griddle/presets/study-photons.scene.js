// Studies: The same glass by three methods: guess, brute force, photons
import { scene, shape, light, cm, watt } from "griddle";
import { studio, glass } from "griddle/pantry";
export default scene("photons", s => {
  const how = s.pick("caustics", ["photons", "path", "off"]);
  s.put("ball", shape.sphere(cm(3)).at(0, cm(4), 0).of(glass)); s.put("lamp", light.sphere(cm(3)).kelvin(5000).power(watt(40)).at(cm(-20), cm(34), cm(-14)).hidden());
  studio(s, { key: 0, fill: 0, from: [0, cm(24), cm(44)], look: [cm(1), cm(1.6), 0], glow: 0.05 }); s.look({ caustics: how });
});
