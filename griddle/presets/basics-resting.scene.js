// Basics: restOn finds the exact height at which two surfaces touch
import { scene, shape, fbm, mm, cm } from "griddle";
import { studio, copper, slate, porcelain } from "griddle/pantry";
export default scene("resting", s => {
  s.put("rock", shape.sphere(cm(4)).squash(0.7).displace(p => mm(5) * fbm(p, { size: cm(3) })).at(0, cm(2), 0).of(slate));
  s.put("cube", shape.box(cm(2.4), cm(2.4), cm(2.4), mm(2)).spin(0.5).at(mm(4), cm(12), 0).restOn(s.rock).of(copper));
  s.put("ball", shape.sphere(cm(0.9)).at(mm(4), cm(20), 0).restOn(s.cube).of(porcelain));
  studio(s, { look: [0, cm(4), 0] });
});
