// Liquids: Syrup over four pancakes
import { scene, shape, light, liquid, pile, scatter, mm, cm, ml, watt, sec } from "griddle";
import { walnut, plate, pancake, blueberry, butter, syrup } from "griddle/pantry";
export default scene("syrup", s => {
  const tone = s.color("syrup colour", "#f0a83a", { swatches: ["#b01030", "#5a2a10"] });
  const n = s.count("pancakes", { min: 1, max: 7, value: 4 });
  const rate = s.range("rate", { min: 2, max: 30, value: 14 });
  s.put("table", shape.table().of(walnut));
  s.put("plate", plate().restOn(s.table));
  s.put("stack", pile(n, (i, r) => pancake({ radius: mm(66 - i), seed: i }).nudge(r.pm(mm(3)), r.pm(mm(3))).spin(r.angle())).restOn(s.plate));
  s.put("berries", scatter(7, { on: s.plate, avoid: s.stack, from: mm(72), to: mm(98), seed: 4 }, (i, r) => blueberry({ r: r.in(mm(6), mm(8)) }).tilt(r.pm(0.8), r.angle())));
  s.put("syrup", liquid(syrup.clear({ tint: tone })).pour(j => j.from([mm(4), s.stack.top[1] + mm(90), mm(6)]).nozzle(mm(5)).perSecond(({ t }) => ml(t < 4 ? rate : 0))).detail(mm(2.2)).within(mm(25)));
  s.put("window", light.panel(cm(60), cm(40)).kelvin(5600).power(watt(30)).at(cm(-50), cm(50), cm(-45)).aim(s.stack));
  s.put("lamps", light.many(9, (i, r) => light.sphere(cm(1.4)).kelvin(r.pick([2400, 2700, 3000])).power(watt(r.in(0.6, 1.6))).at(r.in(cm(-90), cm(90)), r.in(cm(6), cm(50)), cm(-230))));
  s.sky({ top: "#30343c", horizon: "#3c342e", ground: "#1c1612", power: 0.8 });
  s.camera(c => c.lens(mm(85), 2.8).at(cm(6), cm(20), cm(80)).look(s.stack).focus([0, s.stack.top[1], mm(50)]));
  s.clock({ seconds: 5, show: 3.4 });
});
