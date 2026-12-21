// Matter: Growth rings, cut by a turned bowl
import { scene, shape, matter, mix, rgb, smoothstep, noise, cm } from "griddle";
import { studio, bowl } from "griddle/pantry";
import { rings } from "griddle/patterns";
export default scene("wood", s => {
  const pale = s.color("pale wood", "#dcb283");
  const dark = s.color("dark rings", "#8a5a34");
  const wide = s.range("ring width", { min: 0.002, max: 0.02, value: 0.005 });
  const timber = matter("ash").color(p => {
    const late = smoothstep(0.1, 0.8, rings([p.x + 0.09, p.y, p.z + 0.03], wide));
    return mix(rgb(dark), rgb(pale), late) * (0.9 + 0.12 * noise([p.x * 900, p.y * 60, p.z * 900]));
  }).rough(0.45).coat({ weight: 0.35, rough: 0.2 });
  s.put("bowl", bowl({ radius: cm(8), depth: cm(5), of: timber }).on(shape.table()));
  s.put("ball", shape.sphere(cm(1.8)).on(s.bowl, cm(1)).of(timber));
  studio(s, { of: s.bowl, up: 0.55, size: 0.8 });
});
