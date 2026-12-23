// Liquids: Caramel that stiffens as it cools on the marble
import { scene, liquid, shape, matter, clamp, mm, cm, ml, degC } from "griddle";
import { studio, marble } from "griddle/pantry";
export default scene("cooling", s => {
  const hot = s.range("poured at", { min: 60, max: 130, value: 110, unit: "°C" }), cold = s.range("stone at", { min: 0, max: 60, value: 18, unit: "°C" });
  s.put("slab", shape.box(cm(20), cm(2), cm(16), mm(3)).at(0, cm(1), 0).of(marble));
  const caramel = matter("caramel").clear({ ior: 1.47, tint: "#c8641a", at: mm(4) }).flow({ density: 1380, viscosity: T => clamp(0.6 * Math.exp((383 - T) / 16), 0.2, 30) });
  s.put("caramel", liquid(caramel).pour(j => j.from(({ t }) => [cm(4) * Math.sin(t * 2.4), cm(9), cm(2) * Math.sin(t * 4.8)]).nozzle(mm(5)).perSecond(ml(9))).warm(degC(hot)).cool({ solid: degC(cold), toSolid: 900 }).detail(mm(2.2)).within(mm(6)));
  studio(s, { of: s.slab, up: 0.6, size: 0.9 }); s.clock({ seconds: 2.6, show: 2 });
});
