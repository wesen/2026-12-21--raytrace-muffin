// Patterns: A surface from one line of trigonometry
import { scene, shape, matter, length, mm, cm } from "griddle";
import { studio } from "griddle/pantry";
export default scene("gyroid", s => {
  const size = s.range("cell", { min: 0.012, max: 0.05, value: 0.024 }), wall = s.range("wall", { min: 0.05, max: 0.9, value: 0.3 });
  s.put("gyroid", shape.field(p => {
    const q = p * 6.2832 / size;
    const g = Math.sin(q.x) * Math.cos(q.y) + Math.sin(q.y) * Math.cos(q.z) + Math.sin(q.z) * Math.cos(q.x);
    return Math.max((Math.abs(g) - wall) * size / 6.2832 * 0.6, length(p) - cm(5));
  }, cm(10.2)).at(0, cm(5.2), 0).of(matter("resin").color("#e7a36f").rough(0.35).scatter({ depth: mm(1.5), tint: "#ffd2ac" })));
  studio(s, { look: [0, cm(4.6), 0] });
});
