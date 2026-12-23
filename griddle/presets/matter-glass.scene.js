// Matter: Clear, tinted and frosted glass: colour comes from depth
import { scene, shape, matter, mm, cm, row } from "griddle";
import { studio } from "griddle/pantry";
export default scene("glass", s => {
  const frost = s.color("frosted glass", "#dff2ee", { swatches: ["#f2b84b", "#e58aa0"] });
  const at = s.range("tint depth", { min: 0.002, max: 0.08, value: 0.018, log: true });
  const tones = ["#ffffff", "#7fc6a4", "#f2b84b", "#5a8fd6"];
  s.put("balls", row(4, cm(7), (x, i) => shape.sphere(cm(2.8)).at(x, cm(2.8), 0).of(matter("glass").clear({ ior: 1.5, tint: tones[i], at }))));
  s.put("frost", shape.box(cm(5), cm(5), cm(5), mm(4)).spin(0.6).at(cm(17.5), cm(2.5), cm(-3)).of(matter("frosted").rough(0.4).clear({ ior: 1.5, tint: frost, at: cm(5) })));
  studio(s, { from: [cm(3), cm(18), cm(76)], look: [cm(3), cm(2.6), 0] });
});
