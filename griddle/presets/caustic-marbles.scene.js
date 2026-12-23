// Caustics: Coloured glass and the coloured light behind it
import { scene, shape, matter, light, scatter, cm, watt } from "griddle";
import { studio } from "griddle/pantry";
export default scene("marbles", s => {
  const n = s.count("marbles", { min: 1, max: 24, value: 13 });
  const tones = ["#ff6a4d", "#ffc24a", "#5fd08a", "#4aa8ff", "#c07bff", "#ffffff"].map(c => matter("marble").clear({ ior: 1.52, tint: c, at: cm(1.6), abbe: 40 }));
  s.put("marbles", scatter(n, { on: shape.table(), to: cm(11), seed: 12 }, (i, r) => shape.sphere(r.in(cm(0.9), cm(1.7))).of(tones[i % 6])));
  s.put("sun", light.sphere(cm(1)).kelvin(5000).power(watt(80)).at(cm(-60), cm(42), cm(-40)).hidden());
  studio(s, { key: 0, fill: 0, from: [0, cm(30), cm(42)], look: [0, 0, cm(1)], lens: 55, f: 8, glow: 0.25 });
});
