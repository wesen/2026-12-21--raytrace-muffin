// Liquids: Honey is seven times as thick as syrup
import { scene, shape, liquid, mm, cm, ml } from "griddle";
import { studio, honey, slate, pancake } from "griddle/pantry";
export default scene("honey", s => {
  const tone = s.color("honey colour", "#f2b233", { swatches: ["#c8641a", "#f7dc8a"] });
  const rate = s.range("ml a second", { min: 3, max: 25, value: 12 });
  s.put("cake", pancake({ radius: mm(48), thick: mm(20), droop: 0, seed: 5 }).at(0, cm(4), 0).restOn(shape.table()));
  s.put("honey", liquid(honey.clear({ tint: tone })).pour(j => j.from([0, cm(10), 0]).nozzle(mm(6)).perSecond(ml(rate))).detail(mm(2.4)).within(mm(14)));
  studio(s, { floor: slate, from: [0, cm(15), cm(46)], look: [0, cm(4), 0], lens: 70 }); s.clock({ seconds: 3, show: 1.6 });
});
