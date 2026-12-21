// Light: Key, fill and rim, each with its own strength
import { scene, shape, curve, matter, light, mm, cm, watt } from "griddle";
import { studio, slate } from "griddle/pantry";
export default scene("three point", s => {
  const key = s.range("key", { min: 0, max: 40, value: 20 }), fill = s.range("fill", { min: 0, max: 20, value: 3 }), rim = s.range("rim", { min: 0, max: 40, value: 22 });
  const body = shape.lathe(curve([[0, 0], [cm(2.7), 0], [cm(2.8), cm(0.8)], [cm(2), cm(1.5)], [cm(1.25), cm(3.2)], [cm(0.95), cm(5.4)], [cm(1.7), cm(6)]]), mm(3)).join(shape.cone(cm(2.4), cm(0.9), cm(5.6), mm(2)).at(0, cm(2.9), 0));
  s.put("pawn", body.blend(shape.cylinder(cm(1.7), mm(5), mm(2)).at(0, cm(6), 0), mm(3)).blend(shape.sphere(cm(1.65)).at(0, cm(7.6), 0), mm(4)).on(shape.table()).of(matter("ivory").color("#dcd2bf").rough(0.35).scatter({ depth: mm(1), tint: "#fff0d8" })));
  const lamp = (w, h, K, W, x, y, z) => light.panel(cm(w), cm(h)).kelvin(K).power(watt(W)).at(cm(x), cm(y), cm(z)).aim(s.pawn).hidden();
  s.put("keyLight", lamp(25, 25, 4600, key, -45, 45, 40));
  s.put("fillLight", lamp(50, 50, 7000, fill, 60, 25, 40));
  s.put("rimLight", lamp(12, 40, 8000, rim, 35, 35, -45));
  studio(s, { floor: slate, key: 0, fill: 0, of: s.pawn, up: 0.2, size: 0.7, glow: 0.05 });
});
