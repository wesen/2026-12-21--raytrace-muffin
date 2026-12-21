// Liquids: Chocolate over a doughnut
import { scene, shape, matter, liquid, mm, cm, ml } from "griddle";
import { studio, chocolate } from "griddle/pantry";
export default scene("chocolate", s => {
  const dough = s.color("dough", "#dca75f");
  s.put("ring", shape.torus(cm(2.8), cm(1.4)).at(0, cm(3), 0).restOn(shape.table()).of(matter("dough").color(dough).rough(0.7).scatter({ depth: mm(1.4), tint: "#fbe3b4" })));
  s.put("chocolate", liquid(chocolate).pour(j => j.from(({ t }) => [cm(2.8) * Math.cos(t * 3), cm(9), cm(2.8) * Math.sin(t * 3)]).nozzle(mm(6)).perSecond(ml(18))).detail(mm(2.4)).within(mm(12)));
  studio(s, { from: [0, cm(18), cm(44)], look: [0, cm(3), 0], lens: 70 }); s.clock({ seconds: 3, show: 2 });
});
