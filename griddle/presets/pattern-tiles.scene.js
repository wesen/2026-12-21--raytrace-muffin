// Patterns: Grout, stripes, specks and weave from griddle/patterns
import { scene, shape, matter, row, mix, rgb, smoothstep, mm, cm } from "griddle";
import { studio } from "griddle/pantry";
import { chips, specks, stripes, grout } from "griddle/patterns";
export default scene("tiles", s => {
  const tile = s.color("tiles", "#3b7f86");
  const awning = s.color("awning", "#c8452f");
  const n = s.range("size", { min: 0.5, max: 3, value: 1 });
  const skins = [
    matter("tiles").color(p => mix(rgb(tile), rgb("#e9e6dc"), grout(p, cm(1.6) * n, 0.06))).rough(p => 0.12 + 0.7 * grout(p, cm(1.6) * n, 0.06)),
    matter("awning").color(p => mix(rgb(awning), rgb("#f3ead9"), stripes(p.x + p.y, cm(0.9) * n))).rough(0.6),
    matter("egg shell").color(p => mix(rgb("#cfd8c8"), rgb("#4b3b2b"), Math.max(specks(p, mm(4) * n, 0.4), specks(p + 1, mm(1.6) * n, 0.3)))).rough(0.45),
    matter("scales").color(p => { const [d, a] = chips(p, cm(1) * n); return mix(rgb("#f0b95b"), rgb("#7a2f1d"), smoothstep(0.1, 0.75, d)) * (0.75 + 0.4 * a); }).rough(0.35).coat({ weight: 0.5 }),
  ];
  s.put("blocks", row(4, cm(7.4), (x, i) => shape.box(cm(6), cm(6), cm(6), mm(5)).spin(0.4).on(shape.table(), x).of(skins[i])));
  studio(s, { of: s.blocks, up: 0.5, size: 0.86 });
});
