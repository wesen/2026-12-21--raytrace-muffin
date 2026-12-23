// Basics: Things strewn at random that never overlap
import { scene, shape, matter, scatter, mm, cm } from "griddle";
import { studio, walnut } from "griddle/pantry";
export default scene("scatter", s => {
  const n = s.count("how many", { min: 3, max: 60, value: 34 }), seed = s.count("seed", { min: 1, max: 30, value: 3 });
  s.put("tray", shape.cylinder(cm(13), cm(1), mm(3)).at(0, cm(0.5), 0).of(walnut));
  const tones = ["#e07a5f", "#f2cc8f", "#81b29a", "#3d5a80"].map(c => matter("bead").color(c).rough(0.3).coat({ weight: 0.6 }));
  s.put("beads", scatter(n, { on: s.tray, to: cm(11.5), seed }, (i, r) => shape.sphere(r.in(cm(0.5), cm(1.3))).of(r.pick(tones))));
  studio(s, { from: [0, cm(34), cm(48)], look: [0, cm(1), 0] });
});
