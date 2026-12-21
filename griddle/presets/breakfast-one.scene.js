// Breakfast: One pancake, close up
import { scene, shape, mm, cm } from "griddle";
import { studio, walnut, pancake, butter, plate, rimmed } from "griddle/pantry";
export default scene("one", s => {
  const brown = s.range("thickness", { min: 0.01, max: 0.03, value: 0.02 });
  s.put("dish", plate({ radius: cm(10), of: rimmed }).restOn(shape.table()));
  s.put("cake", pancake({ radius: mm(60), thick: brown, seed: 3 }).at(0, cm(5), 0).restOn(s.dish));
  s.put("pat", butter({ w: mm(24), h: mm(8), d: mm(22) }).spin(0.6).at(mm(6), cm(9), mm(-4)).restOn(s.cake));
  studio(s, { floor: walnut, from: [0, cm(14), cm(34)], look: [0, cm(1.4), 0], lens: 85, f: 5.6 });
});
