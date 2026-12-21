// Caustics: White light through a prism, fanned out on the table
import { scene, shape, matter, light, mm, cm, watt, deg } from "griddle";
import { studio } from "griddle/pantry";
export default scene("prism", s => {
  const abbe = s.range("abbe number", { min: 6, max: 60, value: 8 }), turn = s.range("turn", { min: -12, max: 12, value: 0, unit: "°" });
  const black = matter("black").color("#0c0c0c").rough(0.9);
  s.put("prism", shape.prism(3, cm(3), cm(4), mm(0.2)).spin(deg(-54.1 + turn)).on(shape.table()).of(matter("flint").clear({ ior: 1.62, abbe })));
  s.put("slit", shape.box(mm(3), cm(12), cm(50)).cut(shape.box(cm(2), cm(6), mm(3)).at(0, cm(-3), 0)).at(cm(-9), cm(6), cm(-1.2)).of(black));
  s.put("sun", light.sphere(cm(0.3)).kelvin(6000).power(watt(60)).at(cm(-80), cm(14), cm(-1.2)).hidden());
  studio(s, { key: 0, fill: 0, from: [cm(9), cm(48), cm(30)], look: [cm(6), 0, cm(5)], lens: 55, f: 11, glow: 0.012 });
});
