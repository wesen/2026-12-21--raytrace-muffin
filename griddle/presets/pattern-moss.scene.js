// Patterns: Stone and moss: the moss grows where the surface looks up
import { scene, shape, matter, mix, rgb, smoothstep, noise, fbm, mm, cm } from "griddle";
import { studio, slate } from "griddle/pantry";
export default scene("moss", s => {
  const green = s.color("moss colour", "#8fa844", { swatches: ["#c9a23a", "#4a9a7a"] });
  const grow = s.range("moss", { min: -0.4, max: 0.9, value: 0.25 });
  s.put("rock", shape.sphere(cm(5.4)).squash(0.72).displace(p => mm(9) * fbm(p, { size: cm(4.4), octaves: 5 })).at(0, cm(3.4), 0).of(matter("mossy rock").color(p => {
    const up = smoothstep(0.35, 0.75, p.n.y + 0.5 * fbm(p, { size: cm(1.6) }) + grow - 0.25);
    return mix(rgb("#77716a") * (0.8 + 0.4 * noise(p * 140)), mix(rgb("#3f5a22"), rgb(green), 0.5 + 0.6 * noise(p * 420)), up);
  }).rough(0.9).bump(p => mm(0.8) * fbm(p, { size: mm(4), octaves: 4 }))));
  studio(s, { floor: slate, look: [0, cm(3), 0] });
});
