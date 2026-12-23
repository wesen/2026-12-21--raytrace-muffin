// Shapes: A turned vase: a smooth curve and one lathe
import { scene, shape, curve, matter, mm } from "griddle";
import { studio, walnut } from "griddle/pantry";
export default scene("vase", s => {
  const glaze = s.color("glaze", "#9dbfae", { swatches: ["#3b6ea5", "#b5533c"] });
  const belly = s.range("belly", { min: 0.02, max: 0.06, value: 0.044 }), neck = s.range("neck", { min: 0.006, max: 0.04, value: 0.012 }), tall = s.range("height", { min: 0.06, max: 0.2, value: 0.14 });
  const profile = curve([[0, 0], [belly * 0.55, 0], [belly * 0.95, tall * 0.22], [belly * 0.9, tall * 0.5], [neck, tall * 0.78], [neck * 1.7, tall]]);
  s.put("vase", shape.lathe(profile, mm(3.5)).on(shape.table()).of(matter("celadon").color(glaze).rough(0.3).coat({ weight: 1, rough: 0.05 }).scatter({ depth: mm(0.7), tint: "#cfe6da" })));
  studio(s, { floor: walnut, of: s.vase, up: 0.22, size: 0.8 });
});
