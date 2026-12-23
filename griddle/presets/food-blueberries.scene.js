// Food: A bowl of blueberries with their bloom
import { scene, shape, scatter, mm, cm } from "griddle";
import { studio, linen, blueberry, plate } from "griddle/pantry";
export default scene("blueberries", s => {
  const n = s.count("berries", { min: 5, max: 60, value: 36 });
  s.put("table", shape.table().of(linen)); s.put("dish", plate({ radius: cm(9) }).on(s.table));
  s.put("berries", scatter(n, { on: s.dish, to: cm(7.2), seed: 3 }, (i, r) => blueberry({ r: r.in(mm(5), mm(7)) }).tilt(r.pm(1.4), r.angle())));
  studio(s, { floor: null, of: s.berries, up: 0.45, size: 0.8, lens: 85, f: 4 });
});
