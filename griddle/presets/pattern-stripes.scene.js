// Patterns: Colour is any function of the point
import { scene, shape, matter, mix, rgb, smoothstep, cm } from "griddle";
import { studio } from "griddle/pantry";
export default scene("stripes", s => {
  const n = s.range("stripes", { min: 20, max: 400, value: 120 }), twist = s.range("twist", { min: -60, max: 60, value: 22 });
  s.put("vase", shape.capsule(cm(3.2), cm(5)).at(0, cm(5.7), 0).of(matter("stripes").color(p => mix(rgb("#f4efe6"), rgb("#23577a"), smoothstep(-0.1, 0.1, Math.sin(p.y * n + Math.atan2(p.z, p.x) * Math.round(twist / 6))))).rough(0.25).coat({ weight: 0.8 })));
  studio(s, { look: [0, cm(5), 0] });
});
