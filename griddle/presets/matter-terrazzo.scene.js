// Matter: Chips of stone: the nearest of 27 random points, found in a loop
import { scene, shape, matter, mix, rgb, smoothstep, mm, cm } from "griddle";
import { studio, cup } from "griddle/pantry";
import { chips } from "griddle/patterns";
export default scene("terrazzo", s => {
  const size = s.range("chip", { min: 0.004, max: 0.02, value: 0.011 });
  const tones = ["#b8674a", "#56736b", "#e2b25f", "#4a4a52"];
  const terrazzo = matter("terrazzo").color(p => {
    const [d, a] = chips(p, size);
    const chip = a < 0.3 ? rgb(tones[0]) : a < 0.55 ? rgb(tones[1]) : a < 0.8 ? rgb(tones[2]) : rgb(tones[3]);
    return mix(chip, rgb("#e9e4da"), smoothstep(0.42, 0.46, d));
  }).rough(0.22);
  s.put("slab", shape.box(cm(18), cm(3), cm(12), mm(3)).on(shape.table()).of(terrazzo));
  s.put("cup", cup({ radius: cm(3), height: cm(5) }).spin(-0.7).on(s.slab));
  studio(s, { of: [s.slab, s.cup], turn: 0.25, up: 0.45, size: 0.8 });
});
