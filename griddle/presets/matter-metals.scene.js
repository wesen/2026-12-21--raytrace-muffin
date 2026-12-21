// Matter: Steel, copper, gold and a brushed one
import { scene, shape, group, matter, noise, mm, cm } from "griddle";
import { studio, steel, copper, gold, walnut, cup } from "griddle/pantry";
export default scene("metals", s => {
  const brushed = matter("brushed").color("#d4d6d8").metal().rough(p => 0.3 + 0.12 * noise([p.x * 40, p.y * 4000, p.z * 40])).bump(p => mm(0.02) * noise([p.x * 60, p.y * 6000, p.z * 60]));
  s.put("cups", group([steel, copper, gold, brushed].map((m, i) => cup({ of: m, radius: cm(3), height: cm(5.6) }).spin(-0.9).at((i - 1.5) * cm(9.4), 0, 0).restOn(shape.table()))));
  studio(s, { floor: walnut, from: [0, cm(20), cm(76)], look: [0, cm(2.6), 0], fill: 2 });
});
