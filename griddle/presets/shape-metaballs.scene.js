// Shapes: Sixteen drops melted together in a loop
import { scene, shape, matter, length, cells, mm, cm } from "griddle";
import { studio } from "griddle/pantry";
export default scene("metaballs", s => {
  const gel = s.color("gel", "#ff7a59", { swatches: ["#5fd08a", "#4aa8ff"] });
  const melt = s.range("melt", { min: 0.002, max: 0.02, value: 0.009 }), seed = s.count("seed", { min: 1, max: 50, value: 7 });
  s.put("blob", shape.field(p => {
    let d = 1;
    for (let i = 0; i < 16; i++) {
      const c = cells([i + 0.5, seed + 0.5, 3.5]), q = length(p - (c - 0.5) * [cm(8), cm(6), cm(6)]) - (mm(7) + mm(7) * cells([i + 0.5, seed + 0.5, 9.5]).x);
      const h = Math.max(melt - Math.abs(d - q), 0) / melt;
      d = Math.min(d, q) - h * h * melt * 0.25;
    }
    return d;
  }, cm(13), cm(11), cm(11)).at(0, cm(5), 0).of(matter("gel").clear({ ior: 1.4, tint: gel, at: cm(2.4) })));
  studio(s, { look: [0, cm(4.4), 0] });
});
