// Matter: Light that wanders inside: the same shape, deeper from left to right
import { scene, shape, matter, light, noise, mm, cm, watt, row } from "griddle";
import { studio, slate } from "griddle/pantry";
export default scene("wax", s => {
  const wax = s.color("wax", "#f3dcc0", { swatches: ["#b5304a", "#2f5f8f"] });
  s.put("candles", row(4, cm(6.4), (x, i, u) => shape.cylinder(cm(2), cm(7), mm(4)).displace(p => mm(0.7) * noise(p * 120)).at(x, cm(3.5), 0).of(matter("wax").color(wax).rough(0.4).scatter({ depth: mm(0.3 + 5 * u * u), tint: "#ffd9b0" }))));
  s.put("behind", light.panel(cm(60), cm(12)).kelvin(3000).power(watt(22)).at(0, cm(14), cm(-34)).aim([0, cm(4), 0]).hidden());
  studio(s, { floor: slate, key: 0.25, fill: 0.3, look: [0, cm(3.4), 0], glow: 0.12 });
});
