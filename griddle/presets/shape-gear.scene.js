// Shapes: Teeth cut by folding the angle
import { scene, shape, smoothstep, fract, length, mm, cm } from "griddle";
import { studio, steel, walnut } from "griddle/pantry";
export default scene("gear", s => {
  const teeth = s.count("teeth", { min: 6, max: 30, value: 16 }), spokes = s.count("holes", { min: 3, max: 9, value: 5 });
  const gear = shape.field(p => {
    const r = length(p.xz), a = Math.atan2(p.z, p.x), rim = cm(4) + mm(4) * smoothstep(-0.35, 0.35, Math.cos(a * teeth));
    const hole = length([r - cm(2.4), (fract(a / 6.2832 * spokes) - 0.5) * 6.2832 / spokes * r]) - cm(3.6) / spokes;
    return Math.max(r - rim, Math.abs(p.y) - mm(5), mm(7) - r, -hole);
  }, cm(9), cm(1.1), cm(9)).of(steel);
  s.put("flat", gear.on(shape.table(), cm(-4)));
  s.put("leaning", gear.tilt(1.25, 0.5).on(shape.table(), cm(5), cm(-3)));
  studio(s, { floor: walnut, of: [s.flat, s.leaning], up: 0.5, size: 0.8, fill: 3 });
});
