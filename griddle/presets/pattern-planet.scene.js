// Patterns: Continents, sea and ice, from one noise with six octaves
import { scene, shape, matter, mix, rgb, smoothstep, fbm, mm, cm } from "griddle";
import { studio, gold, slate } from "griddle/pantry";
export default scene("planet", s => {
  const sea = s.range("sea level", { min: -0.3, max: 0.4, value: 0.03 }), seed = s.count("world", { min: 1, max: 40, value: 9 });
  const land = p => fbm(p + seed * 0.7, { size: cm(3.4), octaves: 6 }) - sea;
  s.put("planet", shape.sphere(cm(5)).displace(p => mm(3.2) * Math.max(0, land(p))).at(0, cm(6.4), 0).of(matter("world").color(p => {
    const h = land(p), ice = smoothstep(cm(3.9), cm(4.3), Math.abs(p.y) + cm(0.8) * h);
    const ground = mix(rgb("#4f7a3a"), rgb("#9a7b55"), smoothstep(0.12, 0.4, h));
    return mix(h > 0 ? ground : mix(rgb("#2a7fae"), rgb("#0c2c5a"), smoothstep(0, -0.35, h)), rgb("#f3f7fa"), ice);
  }).rough(p => (land(p) > 0 ? 0.8 : 0.12))));
  s.put("foot", shape.torus(cm(1.6), mm(4)).at(0, mm(4), 0).of(gold)); studio(s, { floor: slate, look: [0, cm(5.4), 0], fill: 0.4, glow: 0.15 });
});
