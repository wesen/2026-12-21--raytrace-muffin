// Studies: Noise that is too steep: the compiler measures it and warns
import { scene, shape, matter, noise, cm } from "griddle";
import { studio } from "griddle/pantry";
export default scene("steep", s => {
  const h = s.range("height", { min: 0, max: 0.02, value: 0.012 }), size = s.range("size", { min: 0.004, max: 0.04, value: 0.014 });
  s.put("ball", shape.sphere(cm(3.4)).displace(p => h * noise(p / size)).at(0, cm(5), 0).of(matter("clay").color("#b98b6e").rough(0.8)));
  studio(s, { look: [0, cm(4.4), 0] });
});
