// Matter: Veins from noise bent by noise
import { scene, shape, matter, mix, rgb, mm, cm } from "griddle";
import { studio } from "griddle/pantry";
import { veins } from "griddle/patterns";
export default scene("marble", s => {
  const size = s.range("vein size", { min: 0.03, max: 0.4, value: 0.11 }), width = s.range("vein width", { min: 0.02, max: 0.5, value: 0.13 }), ink = s.color("vein", "#4d5f58");
  const stone = matter("stone").color(p => mix(rgb("#efece6"), rgb(ink), veins(p, size, width))).rough(0.1);
  s.put("block", shape.box(cm(9), cm(9), cm(9), mm(2)).spin(0.5).on(shape.table(), cm(-4)).of(stone));
  s.put("ball", shape.sphere(cm(3)).on(shape.table(), cm(6.5), cm(3)).of(stone));
  studio(s, { of: [s.block, s.ball], size: 0.75 });
});
