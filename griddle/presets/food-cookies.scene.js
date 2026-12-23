// Food: Cracks, chips and a settled pile
import { scene, shape, matter, pile, scatter, mix, rgb, smoothstep, length, noise, fbm, mm, cm } from "griddle";
import { studio, walnut, settle, plate } from "griddle/pantry";
export default scene("cookies", s => {
  const n = s.count("cookies", { min: 1, max: 7, value: 4 });
  const biscuit = matter("biscuit").color(p => mix(rgb("#d9a25c"), rgb("#8d5524"), smoothstep(-0.2, 0.7, fbm(p, { size: cm(1.4) }) + 0.3 * smoothstep(cm(2.4), cm(3.6), length(p.xz))))).rough(0.8).scatter({ depth: mm(0.9), tint: "#f6d79c" }).bump(p => mm(0.5) * fbm(p, { size: mm(3), octaves: 4 }));
  const cookie = seed => shape.cylinder(cm(3.6), mm(11), mm(5)).displace(p => mm(1.6) * fbm(p + seed, { size: cm(1.5) }) - mm(1.8) * (1 - smoothstep(0, 0.09, Math.abs(noise(p / cm(1.3) + seed))))).of(biscuit);
  s.put("dish", plate({ radius: cm(9) }).restOn(shape.table()));
  s.put("pile", settle(pile(n, (i, r) => cookie(i * 7).nudge(r.pm(mm(6)), r.pm(mm(6))).spin(r.angle())).restOn(s.dish), { on: s.dish, stiffness: 60000 }));
  s.put("chips", scatter(14, { on: s.pile, to: cm(2.9), seed: 9 }, (i, r) => shape.sphere(r.in(mm(2.4), mm(4))).squash(0.7).displace(p => mm(0.6) * noise(p * 300)).lift(0).of(matter("chocolate").color("#2b130a").rough(0.35))));
  studio(s, { floor: walnut, from: [0, cm(17), cm(36)], look: [0, cm(2.2), 0], lens: 85 });
});
