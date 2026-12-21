// Basics: The example from the implementation guide: a ball of clay with a lumpy skin
import { scene, shape, matter, light, noise, mm, cm, watt } from "griddle";
export default scene("bumpy", s => {
  const size = s.range("size", { min: 0.004, max: 0.02, value: 0.009 });
  const depth = mm(2);
  const clay = matter("clay").color("#c77b4a").rough(0.6);
  s.put("floor", shape.table());
  s.put("ball", shape.sphere(mm(30)).displace(p => depth * noise(p / size)).of(clay).on(s.floor));
  s.put("lamp", light.sphere(cm(5)).power(watt(20)).at(cm(-30), cm(40), cm(30)));
  s.camera(c => c.lens(mm(85), 8).frame(s.ball, { up: 0.3, fill: 0.5 }));
});
