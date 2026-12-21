// Camera: The same view through a wide and a long lens: only depth changes
import { scene, shape, group, matter, mm, cm } from "griddle";
import { studio } from "griddle/pantry";
export default scene("lenses", s => {
  const mmm = s.range("focal length", { min: 18, max: 200, value: 28, log: true, unit: "mm" });
  s.put("posts", group([0, 1, 2, 3, 4].map(i => shape.cylinder(cm(1.2), cm(9), mm(2)).at((i % 2 ? 1 : -1) * cm(5), cm(4.5), cm(10 - i * 12)).of(matter("post").color(["#d9593d", "#e8a33d", "#6a994e", "#3d6fa5", "#7b5ea7"][i]).rough(0.5)))));
  const d = mmm * 0.0105; studio(s, { from: [0, cm(4) + d * 0.22, cm(10) + d], look: [0, cm(4), cm(10)], lens: mmm, f: 11 });
});
