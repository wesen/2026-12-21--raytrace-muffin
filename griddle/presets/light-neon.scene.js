// Light: Matter that glows lights its surroundings
import { scene, shape, matter, mix, rgb, noise, fbm, mm, cm } from "griddle";
import { studio, steel, slate } from "griddle/pantry";
export default scene("neon", s => {
  const c = s.color("tube", "#ff3d7f"), c2 = s.color("second tube", "#29c7ff");
  s.put("wall", shape.box(cm(120), cm(60), cm(2)).at(0, cm(28), cm(-8)).of(matter("brick").color(p => mix(rgb("#5c3a33"), rgb("#7a4c41"), 0.5 + 0.5 * noise(p * 60))).rough(0.8).bump(p => mm(2) * fbm(p, { size: cm(2) }))));
  s.put("ring", shape.torus(cm(7), mm(4)).tilt(Math.PI / 2).at(cm(-5), cm(13), cm(-4)).of(matter("tube").color("#000000").glow(c, 9)));
  s.put("bar", shape.capsule(mm(4), cm(12)).tilt(0.4).at(cm(7), cm(12), cm(-4)).of(matter("tube two").color("#000000").glow(c2, 9)));
  s.put("ball", shape.sphere(cm(2.4)).at(cm(2), cm(2.4), cm(4)).of(steel));
  studio(s, { floor: slate, key: 0, fill: 0, from: [0, cm(14), cm(62)], look: [0, cm(8.5), 0], glow: 0.03, lens: 50 });
});
