// Light: Candle to blue sky: lamps from 1800 to 12000 kelvin
import { scene, shape, light, row, mm, cm, watt } from "griddle";
import { paper, studio, steel } from "griddle/pantry";
export default scene("kelvin", s => {
  s.put("wall", shape.box(cm(120), cm(40), cm(2)).at(0, cm(20), cm(-6)).of(paper));
  const T = [1800, 2700, 4000, 5500, 7500, 12000];
  s.put("posts", row(6, cm(9), x => shape.cylinder(mm(3), cm(6)).at(x, cm(3), 0).of(steel)));
  s.put("lamps", T.map((t, i) => light.sphere(cm(1)).kelvin(t).power(watt(1.1)).at((i - 2.5) * cm(9), cm(7), 0)));
  studio(s, { key: 0, fill: 0, of: s.posts, up: 0.12, size: 0.86, glow: 0.02, f: 8 }); s.look({ tone: "agx" });
});
