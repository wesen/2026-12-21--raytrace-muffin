// Food: A cone gone soft, seeds pressed in, a star of leaves
import { scene, shape, group, matter, smoothstep, floor, fract, length, mm, cm } from "griddle";
import { studio, porcelain, strawberryFlesh, plate } from "griddle/pantry";
export default scene("strawberries", s => {
  const flesh = strawberryFlesh, green = matter("calyx").color("#5d8a2e").rough(0.6);
  const berry = r => {
    const body = shape.cone(r * 0.22, r * 0.62, r * 1.5, r * 0.2).blend(shape.sphere(r * 0.78).squash(0.62).at(0, r * 0.5, 0), r * 0.7).displace(p => {
      const v = p.y / r * 5, a = Math.atan2(p.z, p.x) / 6.2832 * 11 + 0.5 * (floor(v) % 2);
      return -0.035 * r * (1 - smoothstep(0.12, 0.34, length([(fract(a) - 0.5) * 0.9, fract(v) - 0.5])));
    });
    const star = shape.field(p => { const d = length(p.xz), a = Math.atan2(p.z, p.x); return 0.6 * Math.max(d - r * (0.42 + 0.32 * Math.cos(a * 6)), Math.abs(p.y + d * d / r * 0.3) - r * 0.035); }, r * 1.7, r * 0.9, r * 1.7);
    return { body: body.of(flesh), star: star.at(0, r * 0.98, 0).of(green) };
  };
  const set = [[0, 0, 0.6], [4.2, 1.2, 2.2], [-4.1, 0.6, 4.4], [0.9, 3.9, 3.4], [-1.6, -3.6, 5.6]].map(([x, z, a], i) => { const b = berry(mm(15 + i % 3 * 1.5)); return group([b.body, b.star]).tilt(1.75, a + (i % 2 ? 0 : 3.1)).at(cm(x), 0, cm(z)); });
  s.put("dish", plate({ radius: cm(9), of: porcelain }).on(shape.table()));
  s.put("fruit", group(set.flatMap(g => g.lift(cm(6)).restOn(s.dish).items)));
  studio(s, { of: s.fruit, up: 0.5, size: 0.75, lens: 85, f: 5.6 });
});
