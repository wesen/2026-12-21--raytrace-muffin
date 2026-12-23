// Breakfast: Three real ones: browned in islands, wet with syrup, butter going soft
import { scene, shape, matter, light, group, mix, rgb, smoothstep, length, noise, fbm, mm, cm, watt, deg } from "griddle";
import { pancake, griddled, settle, plate, porcelain, meltingButter, tablecloth } from "griddle/pantry";
export default scene("griddled", s => {
  const heat = s.range("heat", { min: -0.4, max: 0.4, value: 0.05 }), syrup = s.range("syrup film", { min: -0.6, max: 0.8, value: 0.06, unit: "mm" });
  const pool = s.range("pool", { min: 0, max: 0.006, value: 0.0042 });
  s.put("cloth", shape.table().of(tablecloth));
  s.put("plate", plate({ radius: cm(11.5), of: porcelain }).on(s.cloth));
  const cakes = [[-26, 4, 20, 63, 0.4, 0.02], [-6, 9, 40, 66, 2.1, 0.0], [17, -14, 73, 74, 3.6, 0.06]];
  s.put("stack", settle(group(cakes.map(([x, z, h, r, a, dh], i) => pancake({ radius: mm(r), thick: mm(15), lobes: 1, droop: mm(3), crease: 0.6, seed: i * 3 + 2, of: griddled({ seed: i * 3 + 2, heat: heat + dh, syrup }) }).spin(a).at(mm(x), mm(h), mm(z)))), { on: s.plate, stiffness: 7000 }));
  s.put("butter", meltingButter({ w: mm(33), h: mm(12) }).spin(0.5).on(s.stack, mm(4), mm(-12)));
  const floor = s.plate.pos[1] + mm(4);
  s.put("pool", shape.field(p => {
    const edge = length([p.x * 0.92, p.z]) - mm(90) - mm(26) * noise([p.x / mm(46), 3.3, p.z / mm(46)]) - mm(7) * noise([p.x / mm(15), 1.3, p.z / mm(15)]);
    const lip = smoothstep(mm(-4), 0, edge);
    return 0.7 * Math.max(edge, p.y - pool * (1 - lip * lip), -p.y - mm(3));
  }, cm(26), cm(1.6), cm(26)).at(mm(4), floor, mm(8)).of(matter("buttery syrup").color("#e2ab62").rough(0.3).scatter({ depth: mm(2.2), tint: "#f2bd74" }).coat({ weight: 1, rough: 0.03 })));
  s.put("window", light.panel(cm(95), cm(50)).kelvin(5200).power(watt(85)).at(cm(-46), cm(74), cm(-62)).aim(s.stack).hidden());
  s.put("bounce", light.panel(cm(90), cm(70)).kelvin(5600).power(watt(12)).at(cm(60), cm(60), cm(50)).aim(s.stack).hidden());
  s.sky({ top: "#dfe6ee", horizon: "#e6e2da", ground: "#a59c90", power: 0.35 });
  s.look({ ev: 0.75, tone: "film" });
  s.camera(c => c.lens(mm(85), 7).frame(s.plate, { up: deg(48), turn: deg(-8), fill: 1.32 }).look([mm(-2), mm(24), mm(6)]).focus([mm(10), mm(52), mm(20)]));
});
