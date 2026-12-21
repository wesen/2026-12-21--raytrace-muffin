// Breakfast: Gravity: how stiff is a pancake?
import { scene, shape, pile, mm, cm } from "griddle";
import { studio, walnut, settle, pancake, plate, rimmed } from "griddle/pantry";
export default scene("soft", s => {
  const n = s.count("pancakes", { min: 2, max: 12, value: 7 }), E = s.range("stiffness", { min: 1500, max: 90000, value: 5000, log: true, unit: "Pa" });
  s.put("dish", plate({ of: rimmed }).restOn(shape.table()));
  s.put("stack", settle(pile(n, (i, r) => pancake({ radius: mm(r.in(48, 66)), thick: mm(r.in(10, 15)), droop: 0, seed: i + 20 }).nudge(r.pm(mm(9)), r.pm(mm(7))).spin(r.angle())).restOn(s.dish), { on: s.dish, stiffness: E }));
  studio(s, { floor: walnut, from: [0, cm(18), cm(64)], look: [0, cm(4), 0], lens: 85 });
});
