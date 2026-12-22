// Scenes: Ten cakes in the dark, and syrup that finds its way down the side
import { scene, shape, matter, light, group, smoothstep, noise, length, mm, cm, ml, watt } from "griddle";
import { fluffyCake, butterMatter, marble, settle, drench } from "griddle/pantry";
export default scene("stack in the dark", s => {
  const n = s.count("cakes", { min: 2, max: 12, value: 10 }), much = s.range("syrup", { min: 5, max: 80, value: 25, unit: "ml" });
  const amber = s.color("syrup colour", "#e0922a", { swatches: ["#b5651d", "#7a2e12", "#c2203a"] }), wall = s.color("wall", "#1d141c", { swatches: ["#0a74cf", "#e8b7c0", "#d8d4cc"] });
  s.put("table", shape.box(cm(140), cm(3), cm(64), mm(3)).at(0, cm(-1.5), cm(17)).of(marble));
  const dish = shape.lathe([[0, mm(3)], [mm(92), mm(3)], [mm(108), mm(6)], [mm(116), mm(17)]], mm(4.4)).of(matter("white glaze").color("#c3c6cc").rough(0.35).coat({ weight: 1, rough: 0.06 })).on(s.table, 0, cm(-17));
  // every cake is a little different: how wide, how thick, how brown, how burnt at the rim
  const kinds = [[70, 13, -0.1, 0.3], [75, 13, 0, 0.4], [68, 14, 0.05, 0.6], [72, 16.5, 0.1, 0.7], [66, 12, -0.1, 0.2], [77, 12.5, -0.05, 0.3], [70, 14.5, -0.05, 0.4], [67, 12, -0.1, 0.25], [73, 13.5, -0.1, 0.3], [70, 14.5, 0.12, 1.0], [74, 15, 0.1, 0.7], [68, 13, 0, 0.5]].slice(-n);
  const stack = settle(group(kinds.map(([r, t, heat, burnt], i) => fluffyCake({ radius: mm(r), thick: mm(t), heat, burnt, seed: i * 2 + 1 }).spin(i * 2.3).at(mm(6 * Math.sin(i * 2.6)), mm(18 + 17 * i), mm(5 * Math.cos(i * 1.7))))), { on: dish, stiffness: 9000 });
  const butter = shape.box(mm(16), mm(12), mm(17), mm(2.4)).blend(shape.box(mm(17), mm(11), mm(16), mm(2.4)).spin(0.3).at(mm(18), 0, mm(2)), mm(2)).of(butterMatter).on(stack, mm(-6), mm(4));
  // it spills over the rim in a few places, and at last is poured on the butter
  const spill = [-1.2, -0.5, -0.12, 0.35, 0.95, 2.6], pour = spill.flatMap(a => [[mm(-2), mm(4)], [mm(6), mm(8)], [mm(58) * Math.sin(a), mm(58) * Math.cos(a)], [mm(62) * Math.sin(a), mm(62) * Math.cos(a)]]);
  const last = Array.from({ length: 90 }, (_, i) => [mm(6) * Math.cos(i * 0.9), mm(4) + mm(4) * Math.sin(i * 0.9)]);
  s.put("food", drench(group([...stack.items, butter]), { tint: amber, at: mm(3), on: dish, pour: [...pour, ...last], volume: ml(much), pouring: 40, seconds: 40, soak: 4e-6, viscosity: 0.5, angle: 42 }));
  // the stream: it grows thinner as it falls, wavers a little, and spreads where it lands
  const foot = butter.top[1], tall = cm(26);
  s.put("stream", shape.field(p => {
    const y = p.y + tall * 0.5, r = mm(1.15) + mm(0.7) * y / tall, sway = mm(1.3) * noise([y / mm(60), 2.5, 0.5]) * smoothstep(0, mm(30), y);
    return 0.85 * (length([p.x - sway, p.z]) - r * (1 + 0.1 * noise([y / mm(14), 7.5, 0.5])) - mm(6.5) * Math.exp(-Math.max(0, y) / mm(1.5)));
  }, mm(24), tall, mm(24)).at(mm(1), foot + tall * 0.5 - mm(0.4), mm(4)).of(matter("stream").clear({ ior: 1.455, tint: amber, at: mm(2.4) })));
  s.put("window", light.panel(cm(44), cm(74)).kelvin(6200).power(watt(28)).at(cm(-70), cm(46), cm(58)).aim([0, cm(8), 0]).hidden());
  s.put("fill", light.panel(cm(60), cm(60)).kelvin(7500).power(watt(3)).at(cm(90), cm(40), cm(50)).aim([0, cm(8), 0]).hidden());
  // a narrow light behind, for bright edges on whatever is clear
  s.put("edge", light.panel(cm(10), cm(80)).kelvin(6800).power(watt(9)).at(cm(62), cm(40), cm(-58)).aim([0, cm(14), 0]).hidden());
  s.sky({ top: wall, horizon: wall, ground: wall, power: 0.5 });
  s.look({ tone: "plain", exposure: 0.62, bounces: 14 });
  s.camera(c => c.lens(mm(168), 8).at(0, cm(20.5), cm(110)).look([0, cm(10.8), 0]).focus([0, cm(9), mm(70)]));
});
