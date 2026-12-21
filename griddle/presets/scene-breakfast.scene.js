// Breakfast: The first reference photo, still dry
import { scene, shape, matter, light, pile, scatter, group, mix, rgb, fbm, smoothstep, mm, cm, watt } from "griddle";
import { walnut, plate, pancake, blueberry, butter, crumb } from "griddle/pantry";
export default scene("reference", s => {
  s.put("table", shape.box(cm(180), cm(4), cm(90)).at(0, cm(-2), cm(16)).of(walnut));
  s.put("plate", plate().restOn(s.table));
  s.put("stack", pile(5, (i, r) => pancake({ radius: mm(r.in(53, 59)), thick: mm(r.in(13, 19)), droop: mm(r.in(1, 3)), seed: i + 1 }).nudge(r.pm(mm(4)), r.pm(mm(3))).spin(r.angle())).restOn(s.plate));
  s.put("butter", butter().spin(0.5).at(mm(-16), cm(14), mm(-12)).restOn(s.stack));
  s.put("top", scatter(3, { on: s.stack, avoid: s.butter, around: [mm(16), mm(-20)], from: 0, to: mm(16), seed: 2 }, (i, r) => blueberry({ r: r.in(mm(6), mm(7.4)) }).tilt(r.pm(0.9), r.angle())));
  s.put("berries", scatter(6, { on: s.plate, avoid: s.stack, from: mm(68), to: mm(92), seed: 11 }, (i, r) => blueberry({ r: r.in(mm(7), mm(9)) }).tilt(r.pm(1.2), r.angle())));
  s.put("crumbs", scatter(16, { on: s.plate, avoid: [s.stack, s.berries], from: mm(60), to: mm(88), seed: 5 }, (i, r) => crumb({ r: r.in(mm(0.8), mm(1.9)), seed: i })));
  s.put("window", light.panel(cm(70), cm(45)).kelvin(5200).power(watt(26)).at(cm(-62), cm(62), cm(-40)).aim(s.stack).hidden());
  s.put("fill", light.panel(cm(80), cm(60)).kelvin(4300).power(watt(7)).at(cm(60), cm(50), cm(75)).aim(s.stack).hidden());
  // lamps are placed by where they should appear: fractions of the frame from its middle
  const eye = [0, 0.232, 0.76], tilt = Math.atan2(0.187, 0.76), D = 4.6;
  const spots = [[-0.353, 0.458, 3000, 0.7], [-0.166, 0.306, 5600, 0.8], [-0.392, 0.08, 7500, 0.8], [0.09, 0.44, 2900, 1], [0.183, 0.373, 2900, 1], [0.315, 0.367, 3000, 1.1], [0.409, 0.371, 3000, 1.1], [0.495, 0.385, 2900, 1], [0.335, 0.227, 2500, 0.5], [0.454, 0.128, 2500, 0.55], [-0.495, 0.333, 2700, 0.5], [0.02, 0.484, 2700, 0.5]];
  s.put("lamps", spots.map(([x, y, k, w]) => light.sphere(cm(1.6)).kelvin(k).power(watt(0.16 * w)).at(x * 0.4235 * D * 1.03, eye[1] - D * Math.tan(tilt - Math.atan(y * 0.238)), eye[2] - D)));
  s.sky({ top: "#3a3530", horizon: "#2b2621", ground: "#241f1a", power: 0.55 });
  s.look({ warm: 0.03 });
  s.camera(c => c.lens(mm(85), 2.8).at(...eye).look([0, mm(45), 0]).focus([0, mm(50), mm(52)]));
});
