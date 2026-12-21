// Food: Drupelets from six rings of beads
import { scene, shape, scatter, mm, cm } from "griddle";
import { studio, porcelain, raspberry, leaf, plate } from "griddle/pantry";
export default scene("raspberries", s => {
  s.put("dish", plate({ radius: cm(8), of: porcelain }).on(shape.table()));
  s.put("berries", scatter(8, { on: s.dish, to: cm(6), seed: 8 }, (i, r) => raspberry({ r: r.in(mm(9), mm(11)) }).tilt(r.pm(1.2), r.angle())));
  s.put("leaf", leaf().tilt(0.15).on(s.dish, cm(5), cm(3)));
  studio(s, { of: s.berries, up: 0.5, size: 0.85, lens: 85, f: 5.6 });
});
