// Food: Dough, icing that follows the dough, sprinkles that rest on it
import { scene, shape, matter, scatter, mix, rgb, smoothstep, noise, fbm, mm, cm } from "griddle";
import { studio, linen } from "griddle/pantry";
export default scene("donuts", s => {
  const icing = s.color("icing", "#e77fa0"), n = s.count("sprinkles", { min: 0, max: 70, value: 46 });
  const dough = () => shape.torus(cm(3.1), cm(1.7)).squash(0.82).displace(p => mm(1.2) * fbm(p, { size: cm(2) }));
  s.put("ring", dough().at(0, cm(3), 0).restOn(shape.table()).of(matter("dough").color(p => mix(rgb("#e9bf7a"), rgb("#a9662a"), smoothstep(0.1, 0.9, Math.abs(p.n.y) + 0.3 * noise(p * 90)))).rough(0.7).scatter({ depth: mm(1.4), tint: "#fbe3b4" })));
  s.put("glaze", shape.torus(cm(3.1), cm(1.82)).squash(0.82).displace(p => mm(1.2) * fbm(p, { size: cm(2) })).keep(shape.field(p => 0.8 * (-p.y - mm(1) + mm(4.5) * noise([p.x * 75, 0, p.z * 75])), cm(12), cm(6), cm(12))).at(0, s.ring.pos[1], 0).of(matter("icing").color(icing).rough(0.25).coat({ weight: 0.7 }).scatter({ depth: mm(0.8), tint: "#ffd3df" })));
  const tones = ["#ffffff", "#ffd24a", "#58c4c9", "#8a5bd1", "#ff6b57"].map(c => matter("sugar").color(c).rough(0.35));
  s.put("sprinkles", scatter(n, { on: s.glaze, from: cm(1.9), to: cm(4.1), seed: 4 }, (i, r) => shape.capsule(mm(0.75), mm(4)).tilt(1.57, r.angle()).of(r.pick(tones))));
  studio(s, { floor: linen, from: [0, cm(17), cm(34)], look: [0, cm(1.4), 0], lens: 85 });
});
