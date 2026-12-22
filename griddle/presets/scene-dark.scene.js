// Scenes: Ten cakes in the dark, and syrup that finds its way down the side
import { scene, shape, matter, light, group, smoothstep, noise, fract, length, mm, cm, ml, watt } from "griddle";
import { fluffyCake, butterMatter, marble, settle, drench } from "griddle/pantry";
export default scene("stack in the dark", s => {
  const n = s.count("cakes", { min: 2, max: 12, value: 10 }), much = s.range("syrup", { min: 5, max: 80, value: 42, unit: "ml" });
  const amber = s.color("syrup colour", "#e0922a", { swatches: ["#b5651d", "#7a2e12", "#c2203a"] }), wall = s.color("wall", "#1d141c", { swatches: ["#0a74cf", "#e8b7c0", "#d8d4cc"] });
  s.put("table", shape.box(cm(140), cm(3), cm(64), mm(3)).at(0, cm(-1.5), cm(17)).of(marble.shade(0.54)));
  const dish = shape.lathe([[0, mm(3)], [mm(92), mm(3)], [mm(108), mm(6)], [mm(116), mm(17)]], mm(4.4)).of(matter("white glaze").color("#c2c4c9").rough(0.35).coat({ weight: 1, rough: 0.06 })).on(s.table, 0, cm(-17));
  // every cake is a little different: how wide, how thick, how brown, how burnt at the rim
  const kinds = [[70, 13, -0.1, 0.3], [75, 13, 0, 0.4], [68, 14, 0.05, 0.6], [72, 16.5, 0.1, 0.7], [66, 12, -0.1, 0.2], [77, 12.5, -0.05, 0.3], [70, 14.5, -0.05, 0.4], [67, 12, -0.1, 0.25], [73, 13.5, -0.1, 0.3], [70, 14.5, 0.12, 1.0], [74, 15, 0.1, 0.7], [68, 13, 0.1, 0.9]].slice(-n);
  const stack = settle(group(kinds.map(([r, t, heat, burnt], i) => fluffyCake({ radius: mm(r), thick: mm(t), heat, burnt, seed: i * 2 + 1, torn: 0.4 + 0.9 * fract(i * 0.618), droop: i === n - 1 ? mm(7) : mm(1.5 + 4.5 * fract(i * 0.382 + 0.3)) }).spin(i * 2.3).at(mm(6 * Math.sin(i * 2.6)), mm(18 + 17 * i), mm(5 * Math.cos(i * 1.7))))), { on: dish, stiffness: 9000 });
  const butter = shape.box(mm(16), mm(12), mm(17), mm(2.4)).blend(shape.box(mm(17), mm(11), mm(16), mm(2.4)).spin(0.3).at(mm(18), 0, mm(2)), mm(2)).of(butterMatter).on(stack, mm(-15), mm(4));
  // it spills over the rim in a few places, more in some than in others, and at last is poured on the butter
  const spill = [-1.5, -1.12, -0.42, 0.27, -1.3, 1.05, -0.3, 0.27, 1.5, 2.6], pour = spill.flatMap(a => [[mm(-2), mm(4)], [mm(6), mm(8)], [mm(58) * Math.sin(a), mm(58) * Math.cos(a)], [mm(62) * Math.sin(a), mm(62) * Math.cos(a)]]);
  const last = Array.from({ length: 24 }, (_, i) => [mm(5) * Math.cos(i * 0.9), mm(4) + mm(4) * Math.sin(i * 0.9)]);
  s.put("food", drench(group([...stack.items, butter]), { tint: amber, at: mm(3), on: dish, pour: [...pour, ...last], volume: ml(much), pouring: 52, seconds: 52, soak: 4e-6, viscosity: 0.5, angle: 42 }));
  // the stream: it grows thinner as it falls, wavers a little, and stands in a dome over the butter, which it runs down in front.
  // The film below begins where the dome ends: so close to where it lands syrup is no film
  const foot = butter.top[1], tall = cm(27), low = mm(15);
  s.put("stream", shape.field(p => {
    const y = p.y + tall * 0.5 - low, q = [p.x, y, p.z], r = mm(1) + mm(0.6) * y / tall, sway = mm(1.3) * noise([y / mm(60), 2.5, 0.5]) * smoothstep(0, mm(30), y);
    const thread = length([p.x - sway, p.z]) - r * (1 + 0.1 * noise([y / mm(14), 7.5, 0.5])) - mm(5) * Math.exp(-Math.max(0, y - mm(3.4)) / mm(1.6)), wob = mm(1.1) * noise(q / mm(9));
    const dome = (length([p.x / mm(14), (y + mm(0.6)) / mm(4.6), (p.z - mm(1)) / mm(12)]) - 1) * mm(4.6) + wob, tongue = (length([p.x / mm(7.5), (y + mm(5)) / mm(9.5), (p.z - mm(9.5)) / mm(2.6)]) - 1) * mm(2.6) + wob * 0.5;
    const a = Math.max(thread, mm(1) - y), h = Math.max(0, 1 - Math.abs(dome - tongue) / mm(4)), body = Math.min(dome, tongue) - h * h * mm(1), k = Math.max(0, 1 - Math.abs(a - body) / mm(3));
    return 0.8 * (Math.min(a, body) - k * k * mm(0.75));
  }, mm(34), tall, mm(34)).at(mm(1), foot + tall * 0.5 - low, mm(4)).of(matter("stream").clear({ ior: 1.455, tint: amber, at: mm(10) })));
  s.put("window", light.panel(cm(44), cm(74)).kelvin(6900).power(watt(27)).at(cm(-54), cm(46), cm(74)).aim([0, cm(8), 0]).hidden());
  s.put("fill", light.panel(cm(60), cm(60)).kelvin(4300).power(watt(1.5)).at(cm(90), cm(40), cm(50)).aim([0, cm(8), 0]).hidden());
  // a napkin, far enough from what is sharp to be a dark shape only
  const cloth = matter("napkin").color("#4a4658").rough(0.95).sheen({ weight: 0.4 }), fold = (w, h, d, k) => shape.box(mm(w), mm(h), mm(d), mm(9)).displace(p => mm(9) * noise([p.x / mm(34) + k, p.y / mm(50), p.z / mm(30)]) + mm(3) * noise(p / mm(13) + k)).of(cloth);
  s.put("napkin", group([fold(120, 26, 90, 1).spin(0.5).at(mm(138), mm(13), mm(176)), fold(90, 60, 70, 4).spin(-0.3).at(mm(178), mm(30), mm(-96))]));
  // a narrow light behind, for bright edges on whatever is clear
  s.put("edge", light.panel(cm(22), cm(80)).kelvin(5200).power(watt(2.6)).at(cm(62), cm(40), cm(-58)).aim([0, cm(14), 0]).hidden());
  s.sky({ top: wall, horizon: wall, ground: wall, power: 1.1 });
  s.look({ tone: "plain", exposure: 0.62, bounces: 14 });
  s.camera(c => c.lens(mm(168), 6.3).at(0, cm(16.5), cm(110)).look([0, cm(11.2), 0]).focus([0, cm(9), mm(70)]));
});
