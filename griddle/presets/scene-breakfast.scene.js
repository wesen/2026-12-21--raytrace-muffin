// Breakfast: The first reference photo: syrup poured over a stack, simulated
import { scene, shape, light, liquid, pile, scatter, mm, cm, ml, watt } from "griddle";
import { walnut, plate, rimmed, pancake, griddled, settle, blueberry, butter, crumb, syrup } from "griddle/pantry";
export default scene("syrup pour", s => {
  const rate = s.range("ml a second", { min: 0, max: 20, value: 6 }), thick = s.range("viscosity", { min: 0.3, max: 8, value: 4, log: true, unit: "Pa·s" });
  s.put("table", shape.box(cm(180), cm(4), cm(90)).at(0, cm(-2), cm(16)).of(walnut));
  s.put("plate", plate({ of: rimmed }).on(s.table, 0, cm(-16)));
  const cake = (i, r) => pancake({ radius: mm(r.in(54, 60)), thick: mm(r.in(17, 22)), lobes: 0.35, crease: 0.8, droop: mm(r.in(1, 3)), seed: i + 1, of: griddled({ seed: i + 1, heat: r.in(-0.3, -0.12) }) });
  s.put("stack", settle(pile(5, (i, r) => cake(i, r).nudge(r.pm(mm(5)), r.pm(mm(4))).spin(r.angle())).on(s.plate), { on: s.plate }));
  s.put("butter", butter().spin(0.5).on(s.stack, mm(-20), mm(-20)));
  s.put("top", scatter(3, { on: s.stack, avoid: s.butter, around: [mm(16), mm(-26)], to: mm(20), seed: 2 }, (i, r) => blueberry({ r: r.in(mm(6), mm(7.4)) }).tilt(r.pm(0.9), r.angle())));
  s.put("berries", scatter(6, { on: s.plate, avoid: s.stack, from: mm(74), to: mm(98), seed: 11 }, (i, r) => blueberry({ r: r.in(mm(7), mm(9)) }).tilt(r.pm(1.2), r.angle())));
  s.put("crumbs", scatter(16, { on: s.plate, avoid: [s.stack, s.berries], from: mm(66), to: mm(94), seed: 5 }, (i, r) => crumb({ r: r.in(mm(0.8), mm(1.9)), seed: i })));
  const top = s.stack.top[1];
  s.put("syrup", liquid(syrup.flow({ density: 1330, viscosity: thick }))
    .fill(shape.cylinder(mm(42), mm(4)).at(mm(4), top + mm(3), mm(12)))
    .pour(j => j.from([mm(6), top + cm(10), mm(8)]).nozzle(mm(5)).perSecond(ml(rate))).tension(0.08).detail(mm(2)).within(mm(12)));
  s.put("window", light.panel(cm(70), cm(45)).kelvin(5200).power(watt(26)).at(cm(-62), cm(62), cm(-40)).aim(s.stack).hidden());
  s.put("fill", light.panel(cm(80), cm(60)).kelvin(4300).power(watt(7)).at(cm(60), cm(50), cm(75)).aim(s.stack).hidden());
  s.sky({ top: "#3a3530", horizon: "#2b2621", ground: "#241f1a", power: 0.55 });
  s.look({ warm: 0.03 }); s.clock({ seconds: 4, show: 2.6 });
  s.camera(c => c.lens(mm(85), 2.8).at(0, 0.232, 0.76).look([0, mm(50), 0]).focus([0, mm(55), mm(52)]));
  // the lamps behind: where in the picture, how warm, how bright
  const spots = [[-0.71, 0.51, 3000, 0.7], [-0.33, 0.34, 5600, 0.8], [-0.78, 0.09, 7500, 0.8], [0.18, 0.49, 2900, 1], [0.37, 0.42, 2900, 1], [0.63, 0.41, 3000, 1.1], [0.82, 0.42, 3000, 1.1], [0.99, 0.43, 2900, 1], [0.67, 0.26, 2500, 0.5], [0.91, 0.14, 2500, 0.55], [-0.99, 0.37, 2700, 0.5], [0.04, 0.54, 2700, 0.5]];
  s.put("lamps", spots.map(([x, y, k, w]) => light.sphere(cm(1.6)).kelvin(k).power(watt(0.16 * w)).at(...s.inView(x, y, 4.7))));
});
