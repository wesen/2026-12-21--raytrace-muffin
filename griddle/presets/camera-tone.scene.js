// Camera: Film, AgX and plain: three ways to fit bright light on a screen
import { scene, shape, matter, light, cm, watt, row } from "griddle";
import { studio, slate } from "griddle/pantry";
export default scene("tone", s => {
  const tone = s.pick("tone", ["film", "agx", "plain"], "agx"), ev = s.range("exposure", { min: -3, max: 3, value: 0.5, unit: "EV" });
  s.put("balls", row(5, cm(5), (x, i) => shape.sphere(cm(2.1)).at(x, cm(2.1), 0).of(matter("paint").color(["#e01010", "#e0a010", "#10b030", "#1040e0", "#e8e8e8"][i]).rough(0.4))));
  s.put("hot", light.sphere(cm(1.5)).kelvin(3000).power(watt(6)).at(cm(-7), cm(8), cm(-5)));
  studio(s, { floor: slate, key: 0.35, look: [0, cm(3), 0] }); s.look({ tone, ev });
});
