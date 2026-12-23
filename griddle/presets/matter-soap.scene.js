// Matter: Thin films: the colour is the thickness, in nanometres
import { scene, shape, group, matter, fbm, cm } from "griddle";
import { studio, slate } from "griddle/pantry";
export default scene("soap", s => {
  const nm = s.range("film", { min: 150, max: 900, value: 420, unit: "nm" }), drain = s.range("draining", { min: 0, max: 400, value: 260, unit: "nm" });
  s.put("bubbles", group([[0, 5.2, 0, 4.4], [6.6, 3, 2, 2.6], [-6.2, 2.4, 3, 2.1], [3.4, 1.4, 6, 1.2]].map(([x, y, z, r]) => shape.sphere(cm(r)).at(cm(x), cm(y), cm(z)).of(matter("film").color("#0b0b0d").rough(0.03).film(p => nm - drain * p.y / cm(4.4) + 90 * fbm(p, { size: cm(3) }))))));
  studio(s, { floor: slate, from: [0, cm(15), cm(56)], look: [0, cm(4), 0], fill: 3, glow: 0.8 });
});
