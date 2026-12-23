// Basics: join, blend, cut, keep and shell on the same two shapes
import { scene, shape, group, matter, mm, cm } from "griddle";
import { studio } from "griddle/pantry";
export default scene("joins", s => {
  const clay = s.color("clay", "#c98d6b");
  const k = s.range("softness", { min: 0.0005, max: 0.012, value: 0.005 });
  const a = () => shape.box(cm(3), cm(3), cm(3), mm(1)), b = () => shape.sphere(cm(1.6)).at(cm(1.1), cm(1.1), cm(0.9));
  const skin = matter("clay").color(clay).rough(0.7);
  s.put("five", group([a().join(b()), a().blend(b(), k), a().cut(b(), k), a().keep(b()), a().shell(mm(2)).cut(b())].map((q, i) => q.spin(-0.35).at((i - 2) * cm(6), cm(1.5), 0).of(skin))));
  studio(s, { from: [0, cm(26), cm(70)], look: [0, cm(1.5), 0] });
});
