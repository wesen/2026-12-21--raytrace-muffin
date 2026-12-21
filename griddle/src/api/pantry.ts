// pantry.ts — ready-made matter, food and dishes, written as a scene module: everything here could be in a user's file
export const PANTRY_SOURCE = `import { asset, shape, matter, light, watt, fbm, noise, cells, mix, rgb, smoothstep, clamp, length, dot, mm, cm, ml, degC, group, scatter, settlePile, flow, bare, pieces } from "griddle";
import { specks, weave } from "griddle/patterns";

// ---------------------------------------------------------------- a place to put things
/** matt paper, the floor of studio */
export const paper = matter("paper").color("#d9d4ca").rough(0.95);
/** a table, a window from the left, a soft fill from the right and a camera: everything a small still life needs. studio(s, { of: s.cup }) frames the cup */
export const studio = (s, { floor = paper, key = 1, fill = 1, from = [0, cm(20), cm(60)], look = [0, cm(3), 0], focus = look, lens = 70, f = 5.6, of = null, turn = 0, up = 0.35, size = 0.6, sky = ["#4a5058", "#8a857e", "#3a3632"], glow = 0.5, warm = 5200 } = {}) => {
  if (floor) s.put("table", shape.box(cm(200), cm(4), cm(200)).at(0, cm(-2), 0).of(floor));
  if (key) s.put("key", light.panel(cm(60), cm(45)).kelvin(warm).power(watt(26 * key)).at(cm(-62), cm(66), cm(10)).aim(look).hidden());
  if (fill) s.put("fill", light.panel(cm(80), cm(60)).kelvin(6500).power(watt(5 * fill)).at(cm(75), cm(45), cm(55)).aim(look).hidden());
  s.sky({ top: sky[0], horizon: sky[1], ground: sky[2], power: glow });
  s.camera(c => of ? c.lens(mm(lens), f).frame(of, { turn, up, fill: size }) : c.lens(mm(lens), f).at(...from).look(look).focus(focus));
};

// ---------------------------------------------------------------- matter
export const syrup = matter("syrup").clear({ ior: 1.455, tint: "#f0a83a", at: mm(24) }).flow({ density: 1330, viscosity: 0.8 })
  .doc({ about: "Pancake syrup at 35 °C." });
export const honey = matter("honey").clear({ ior: 1.49, tint: "#f2b233", at: mm(6) }).flow({ density: 1420, viscosity: 6 }).doc({ about: "Runny honey: seven times as thick as syrup." });
export const water = matter("water").clear({ ior: 1.333, tint: "#dff3f4", at: cm(12) }).flow({ density: 1000, viscosity: 0.001 }).doc({ about: "Clean water." });
export const chocolate = matter("chocolate sauce").color("#2c1109").rough(0.22).coat({ weight: 0.6, rough: 0.12 }).flow({ density: 1250, viscosity: 3 }).doc({ about: "Melted chocolate: opaque, glossy, slow." });
export const caramel = matter("caramel").clear({ ior: 1.47, tint: "#c8641a", at: mm(3) }).flow({ density: 1380, viscosity: 2.5 }).doc({ about: "Warm caramel sauce." });
export const cream = matter("cream").color("#fbf6ea").rough(0.35).scatter({ depth: mm(1.2), tint: "#fdf6e6" }).flow({ density: 1010, viscosity: 0.35 }).doc({ about: "Pouring cream." });
export const berrySauce = matter("berry sauce").clear({ ior: 1.42, tint: "#b01030", at: mm(1.5) }).flow({ density: 1200, viscosity: 1.4 }).doc({ about: "Raspberry coulis." });
export const oil = matter("olive oil").clear({ ior: 1.47, tint: "#d8c63a", at: mm(14) }).flow({ density: 915, viscosity: 0.08 }).doc({ about: "Olive oil." });

/** window glass, a little green at the edge */
export const glass = matter("glass").clear({ ior: 1.5, tint: "#eaf6f2", at: cm(6) });
/** brushed steel */
export const steel = matter("steel").color("#c9c6c0").metal().rough(0.22);
/** polished copper */
export const copper = matter("copper").color("#e8a27c").metal().rough(0.2);
/** polished gold */
export const gold = matter("gold").color("#ffd27a").metal().rough(0.18);
/** plain linen */
export const linen = matter("linen").color(p => {
  const weave = Math.sin(p.x * 2200) * Math.sin(p.z * 2200);
  return mix(rgb("#cfc6b4"), rgb("#e4ddcf"), 0.5 + 0.35 * weave + 0.4 * noise(p * 60));
}).rough(0.95).sheen({ weight: 0.25 });
/** walnut boards, oiled */
export const walnut = matter("walnut").color(p => {
  const q = [p.x * 1.2, p.y, p.z * 9];
  const ring = Math.sin(26 * (q.z + 0.35 * fbm(q, { size: 0.35, octaves: 3 })));
  const pore = smoothstep(0.35, 0.7, noise([p.x * 40, 0, p.z * 900]));
  return mix(mix(rgb("#4a2c1a"), rgb("#6d452a"), 0.5 + 0.5 * ring), rgb("#2b180d"), pore * 0.6);
}).rough(p => 0.42 + 0.15 * noise(p * 80));
/** white marble with grey veins */
export const marble = matter("marble").color(p => {
  const v = Math.abs(fbm(p + 0.06 * fbm(p, { size: 0.12 }), { size: 0.22, octaves: 5 }));
  return mix(rgb("#8b9096"), rgb("#f1efeb"), smoothstep(0.0, 0.12, v));
}).rough(0.12);
/** dark slate */
export const slate = matter("slate").color(p => mix(rgb("#23262a"), rgb("#3a3e42"), 0.5 + 0.6 * fbm(p, { size: 0.05 }))).rough(0.7).bump(p => mm(0.35) * fbm(p, { size: mm(12) }));
/** cream stoneware with iron speckles */
export const stoneware = matter("stoneware").color(p => {
  return mix(mix(rgb("#ddd6c8"), rgb("#d3c9b6"), 0.5 + noise(p * 45)), rgb("#6d5c4b"), 0.75 * Math.max(specks(p, mm(2.6), 0.5), specks(p + 3, mm(1.1), 0.2)));
}).rough(0.45).coat({ weight: 0.7, rough: 0.12 });
/** white porcelain under a clear glaze */
export const porcelain = matter("porcelain").color("#efece5").rough(0.3).coat({ weight: 1, rough: 0.03 });

// ---------------------------------------------------------------- food
/** the plain face of a pancake */
export const batter = matter("pancake").color(p => {
  // The faces met the griddle. Browning is strongest a little inside the rim, lacy where the fat bubbled, and runs over
  // the shoulder in a soft fade; the side rose without touching anything and stayed the colour of the batter.
  const up = smoothstep(0.3, 0.98, Math.abs(p.n.y) + 0.2 * fbm(p, { size: mm(10), octaves: 3 }));
  const lace = 0.55 * fbm(p, { size: mm(17), octaves: 4 }) + 0.2 * noise(p / mm(2.6));
  const ring = smoothstep(mm(15), mm(42), length(p.xz));
  const heat = clamp(up * (0.55 + 0.25 * ring + 0.55 * lace), 0, 1);
  const pore = smoothstep(0.3, 0.62, noise(p / mm(1.7))) * (1 - up);
  const pale = mix(rgb("#fbeec6"), rgb("#f6dfa4"), 0.5 + 0.6 * fbm(p, { size: mm(9), octaves: 3 }));
  const gold = mix(pale, rgb("#e6b05a"), smoothstep(0.03, 0.3, heat));
  const brown = mix(gold, rgb("#bd7429"), smoothstep(0.28, 0.66, heat));
  return mix(brown, rgb("#8a4a18"), smoothstep(0.66, 1.0, heat)) * (1 - 0.3 * pore);
}).rough(0.62).scatter({ depth: mm(2.2), tint: "#fffaf0" }).bump(p => mm(0.2) * fbm(p, { size: mm(2.4), octaves: 3 }) - mm(0.4) * smoothstep(0.25, 0.65, noise(p / mm(1.7))));

/** the face of a real one: it lay on the pan in places and hung over bubbles in others, so browning comes in islands with
 *  hard edges, drawn into arcs where the batter spread. heat -0.3 is pale, 0.3 nearly burnt. syrup is a film's level in mm */
export const griddled = ({ seed = 0, heat = 0, syrup = null } = {}) => {
  const touch = p => { // how firmly it lay on the pan
    const q = [p.x + seed * 0.31, seed * 0.17, p.z - seed * 0.23], r = length(p.xz) + 0.0001;
    const drawn = q + mm(11) * [noise(q / mm(26)), 0, noise(q / mm(26) + 7)];
    const arcs = noise([r / mm(5.2) + 2.2 * noise(q / mm(30)), 1.5 * p.x / r, 1.5 * p.z / r + seed]);
    return 0.62 * fbm(drawn, { size: mm(21), octaves: 5 }) + 0.42 * arcs + 0.16 * fbm(q, { size: mm(3.2), octaves: 3 });
  };
  const face = p => smoothstep(0.62, 0.9, Math.abs(p.n.y) + 0.12 * fbm(p + seed, { size: mm(9), octaves: 3 }));
  const skin = matter("griddled").color(p => {
    const up = face(p), t = touch(p) + heat;
    const crumb = mix(rgb("#f6e2ae"), rgb("#eccb84"), 0.5 + 0.7 * fbm(p, { size: mm(8), octaves: 3 }));
    const gold = mix(rgb("#f3cb74"), rgb("#e09a35"), smoothstep(-0.42, 0.02, t));
    const rust = mix(gold, rgb("#a9501a"), smoothstep(-0.02, 0.1, t));
    const dark = mix(rust, rgb("#6a2a10"), smoothstep(0.13, 0.36, t + 0.12 * noise(p / mm(0.9))));
    const pore = smoothstep(0.32, 0.6, noise(p / mm(1.9) + seed)) * (1 - up);
    return mix(crumb * (1 - 0.28 * pore), dark, up);
  }).rough(p => mix(0.6, 0.45, smoothstep(0.0, 0.3, touch(p) + heat)))
    .scatter({ depth: mm(1.7), tint: "#fff3d8" })
    .bump(p => {
      const up = face(p), crust = smoothstep(0.0, 0.25, touch(p) + heat);
      const wrinkle = Math.abs(noise(p / mm(1.5) + seed)) + 0.5 * Math.abs(noise(p / mm(0.7) - seed));
      return mm(0.16) * fbm(p, { size: mm(4), octaves: 3 }) - mm(0.2) * up * crust * wrinkle - mm(0.3) * (1 - up) * smoothstep(0.32, 0.6, noise(p / mm(1.9) + seed));
    });
  return syrup === null ? skin : skin.wet({ level: p => mm(syrup) + mm(0.5) * fbm([p.x + seed, 0.3 * p.y, p.z], { size: mm(30), octaves: 2 }) + mm(0.12) * noise(p / mm(5) - seed) + mm(0.25) * (p.n.y - 1), tint: "#cf7d22", at: mm(2.4) });
};

/** bend a shape by a sag given as a polynomial over its disc: 15 numbers, in the order settle.ts makes them */
const bent = (s, c, r, most) => {
  const [a, b0, b1, c0, c1, c2, d0, d1, d2, d3, e0, e1, e2, e3, e4] = c;
  return s.warp(p => {
    const k = Math.max(r, length(p.xz) / 1.03), u = p.x / k, v = p.z / k; // past the rim the sag stays what it was at the rim
    const w = a + b0 * u + b1 * v + u * (c0 * u + c1 * v) + c2 * v * v + u * u * (d0 * u + d1 * v) + v * v * (d2 * u + d3 * v)
      + u * u * (e0 * u * u + e1 * u * v + e2 * v * v) + v * v * (e3 * u * v + e4 * v * v);
    return [p.x, p.y - w, p.z];
  }, most);
};
/** let gravity have a pile: every piece bends under its own weight and drapes over the one below */
export const settle = (pile, o) => settlePile(pile.items, { density: 480, stiffness: 9000, ...o, bend: bent }).group;

/** where the film's map has the point p: x and z times this. Beyond the rim the map goes on down the side */
const unrolled = (p, top, from, to) => { const r = length(p.xz) + 0.00001; return (r + smoothstep(from, to, r) * (top(p.x, p.z) - p.y)) / r; };
const filmed = (s, f, { tint, at, milk }) => {
  const { top, level, cloud, from, to } = f, under = f.under ?? (p => 0);
  const film = p => { const m = unrolled(p, top, from, to); return level(p.x * m, p.z * m); };
  const m = s.matter.wet({ level: film, over: under, tint, at, cloudColor: milk, cloud: p => { const m = unrolled(p, top, from, to); return 0.8 - 0.8 * Math.exp(-1500 * smoothstep(0.1, 0.75, cloud(p.x * m, p.z * m)) * Math.max(0, level(p.x * m, p.z * m) - under(p))); } });
  const wet = bare(s).displace(p => { const a = under(p), b = film(p), h = Math.max(mm(0.06) - Math.abs(a - b), 0); return Math.max(a, b) + h * h / mm(0.24); }).of(m);
  return wet;
};
/** pour syrup over a pile and let it run: it stands in the hollows, stops at an edge, drips from rim to rim and makes the puddle. drench(cakes, { on: dish, pour: [[x, z], …], volume: ml(50), butter }) gives back the dish and the cakes, wet */
export const drench = (pile, { tint = "#cb8a35", at = mm(3.4), milk = "#f3dca8", drops = true, report = null, ...o }) => {
  const dry = pieces(pile), all = [o.on, ...dry], done = flow(dry, o); if (report) report(done);
  const drop = drops ? done.drips.map(({ at: q, size }) => { const r = mm(1.3 + 0.9 * size); return shape.sphere(r).blend(shape.cylinder(r * 0.42, r * 1.6, r * 0.2).at(0, r * 1.05, 0), r * 0.9).at(q[0], q[1] - r * 0.9, q[2]).of(syrup); }) : [];
  return group([...all.map((s, i) => filmed(s, done.films[i], { tint, at, milk })), ...drop]);
};

/** a griddle cake: uneven outline, soft shoulders, a side creased in layers where the batter rose, a droop at the rim */
export const pancake = asset("pancake", ({ radius, thick, droop, crease, lobes, seed, of }) => shape.field(p => {
  const wob = noise([p.x / mm(38) + seed * 3.7, seed * 1.3, p.z / mm(38)]);
  const lump = fbm([p.x + seed, p.y, p.z], { size: mm(21), octaves: 2 });
  const far = length(p.xz) + 0.0001, c = p.x / far, s = p.z / far; // the outline: poured by hand, so an oval with lobes
  const r = far / (1 + lobes * smoothstep(0.25, 0.8, far / radius) * (0.3 * noise([c * 0.8 + seed * 2.3, s * 0.8, seed * 0.7]) + 0.14 * noise([c * 2.4, s * 2.4 + seed, 4.4]) + 0.05 * noise([c * 6, s * 6, seed * 1.9])));
  const u = clamp(r / radius, 0, 1.2);
  const half = thick * 0.5 * (1 + 0.16 * wob - 0.1 * u * u), round = thick * 0.4;
  const y = p.y + droop * u * u * u * (1 + wob);
  const qx = r - (radius * (1 + 0.055 * wob) - round), qy = Math.abs(y) - (half - round);
  const d = length([Math.max(qx, 0), Math.max(qy, 0)]) + Math.min(Math.max(qx, qy), 0) - round;
  // creases run round the side: noise squashed to a third of its height. One deep split, open only in places
  const side = smoothstep(0.72, 0.95, u);
  const layer = noise([p.x / mm(17), y / mm(4.6) + seed * 5.1, p.z / mm(17)]);
  const line = (y - thick * 0.13 * wob - mm(1.2) * noise([p.x / mm(12), seed, p.z / mm(12)])) / mm(0.9);
  const split = Math.exp(-line * line) * smoothstep(-0.1, 0.5, noise([p.x / mm(24), seed * 2.9, p.z / mm(24)]));
  return d + mm(0.9) * lump + crease * side * (mm(1.0) * layer + mm(1.9) * split);
}, radius * (2.3 + 0.7 * lobes), thick * 1.7 + droop * 2, radius * (2.3 + 0.7 * lobes)).of(of), { radius: mm(58), thick: mm(19), droop: mm(1.5), crease: 1, lobes: 0, seed: 0, of: batter });

/** butter */
export const butterMatter = matter("butter").color("#fbeebb").rough(0.32).scatter({ depth: mm(2.6), tint: "#fff6d6" }).coat({ weight: 0.35, rough: 0.2 });
/** a pat of butter, cold, with square edges */
export const butter = asset("butter", ({ w, h, d }) => shape.box(w, h, d, mm(3)).displace(p => mm(0.5) * noise(p / mm(9))).of(butterMatter), { w: mm(30), h: mm(10), d: mm(26) });

/** a pat that has begun to melt: slumped, soft-edged, sitting in its own puddle */
export const meltingButter = asset("melting butter", ({ w, h, seed }) => shape.box(w, h, w * 0.86, h * 0.42)
  .blend(shape.cylinder(w * 0.62, mm(2.4), mm(1)).at(w * 0.05, -h * 0.42, w * 0.04), h * 1.1)
  .displace(p => mm(1.5) * noise(p / mm(12) + seed) + mm(0.45) * noise(p / mm(4.5) - seed))
  .of(matter("melting butter").color("#fdf0c4").rough(0.3).scatter({ depth: mm(3), tint: "#fff8e0" }).coat({ weight: 1, rough: 0.07 })), { w: mm(25), h: mm(10), seed: 1 });
/** cloth with real threads: raised where they cross on top, slubbed, and a little uneven in colour */
export const tablecloth = matter("tablecloth").color(p => {
  const slub = 0.5 + 0.6 * noise([p.x / mm(38), 0, p.z / mm(1.5)]) + 0.5 * noise([p.x / mm(1.5), 0, p.z / mm(38)]);
  return mix(rgb("#b9b1a0"), rgb("#ebe6da"), clamp(0.25 + 0.55 * weave(p, mm(0.85)) + 0.35 * slub, 0, 1));
}).rough(0.95).sheen({ weight: 0.2 }).bump(p => mm(0.22) * weave(p, mm(0.85)) + mm(0.12) * noise([p.x / mm(20), 0, p.z / mm(1.6)]));

/** whipped butter */
export const whippedMatter = matter("whipped butter").color("#fdf6e3").rough(0.5).scatter({ depth: mm(2), tint: "#fffaf0" });
/** a scoop: smooth where the spoon pressed, torn everywhere else */
export const scoop = asset("scoop", ({ r, seed }) => shape.sphere(r).squash(0.86).displace(p => {
  const torn = Math.abs(noise(p / (r * 0.42) + seed)) + 0.5 * Math.abs(noise(p / (r * 0.2) + seed * 3.1));
  return r * 0.16 * torn + r * 0.05 * fbm(p, { size: r * 0.16, octaves: 3 });
}).of(whippedMatter), { r: mm(19), seed: 0 });

/** dark skin under a pale bloom */
export const blueberrySkin = matter("blueberry").color(p => {
  const bloom = clamp(0.35 + 0.9 * fbm(p, { size: mm(6) }), 0, 1);
  return mix(rgb("#141a38"), rgb("#6f7fb0"), bloom * 0.75);
}).rough(p => 0.4 + 0.25 * noise(p / mm(4))).sheen({ color: "#a9b8e6", weight: 0.35 });
/** a blueberry with its crown and bloom */
export const blueberry = asset("blueberry", ({ r }) => {
  const star = shape.prism(5, r * 0.46, r * 0.5, r * 0.06).at(0, r * 0.86, 0);
  return shape.sphere(r).squash(0.9).blend(star, r * 0.22)
    .cut(shape.sphere(r * 0.27).at(0, r * 1.12, 0), r * 0.1)
    .of(blueberrySkin);
}, { r: mm(7) });

/** raspberry */
export const raspberryFlesh = matter("raspberry").color("#c21f3f").rough(0.3).scatter({ depth: mm(1.6), tint: "#ff6a78" }).coat({ weight: 0.5, rough: 0.15 });
/** a raspberry: a cone of small drops */
export const raspberry = asset("raspberry", ({ r }) => shape.field(p => {
  // drupelets: the nearest of a ring of beads, ring by ring, melted together
  let d = length([p.x, p.y * 0.86, p.z]) - r * 0.72;
  const a = Math.atan2(p.z, p.x);
  for (let i = 0; i < 6; i++) {
    const t = -0.75 + i * 0.36, n = 6 + Math.round(4 * Math.cos(t)) , R = r * 0.78 * Math.cos(t * 1.05);
    const s = Math.PI * 2 / n, off = i % 2 * 0.5, k = (Math.floor(a / s - off + 0.5) + off) * s;
    const e = length(p - [R * Math.cos(k), r * 0.95 * Math.sin(t * 1.1), R * Math.sin(k)]) - r * 0.27;
    const h = Math.max(r * 0.09 - Math.abs(d - e), 0) / (r * 0.09);
    d = Math.min(d, e) - h * h * r * 0.0225;
  }
  return d * 0.8;
}, r * 2.6).of(raspberryFlesh), { r: mm(9) });

/** strawberry, pale at the top */
export const strawberryFlesh = matter("strawberry").color(p => {
  const top = smoothstep(mm(6), mm(13), p.y);
  return mix(rgb("#c8141c"), rgb("#f3c9b4"), top * 0.8);
}).rough(0.28).scatter({ depth: mm(1.4), tint: "#ff7a6a" }).coat({ weight: 0.6, rough: 0.12 });

/** a mint leaf */
export const mint = matter("mint").color(p => mix(rgb("#2f7a35"), rgb("#7fbf57"), smoothstep(mm(0.2), mm(1), Math.abs(p.z)))).rough(0.45).sheen({ color: "#d8ffc8", weight: 0.2 });
/** a mint leaf, folded along its rib */
export const leaf = asset("leaf", ({ l }) => shape.field(p => {
  const u = clamp(p.x / l + 0.5, 0, 1), wide = l * 0.27 * Math.sin(Math.PI * Math.pow(u, 0.8)) + mm(0.3);
  const bend = p.y - l * 0.35 * (u - 0.5) * (u - 0.5) - 0.35 * Math.abs(p.z) + mm(0.35) * Math.sin(Math.abs(p.z) * 900 - u * 40);
  return 0.6 * Math.max(Math.abs(bend) - mm(0.45), Math.abs(p.z) - wide, Math.abs(p.x) - l / 2);
}, l * 1.05, l * 0.7, l * 0.75).of(mint), { l: mm(26) });

/** toasted crumbs */
export const crumbMatter = matter("crumb").color("#c98a3f").rough(0.8).scatter({ depth: mm(0.8), tint: "#f6d79a" });
/** a crumb */
export const crumb = asset("crumb", ({ r, seed }) => shape.sphere(r).displace(p => r * 0.35 * noise(p / (r * 0.8) + seed)).of(crumbMatter), { r: mm(1.4), seed: 0 });
/** sugar crystals */
export const sugar = matter("sugar").clear({ ior: 1.54, tint: "#ffffff", at: cm(10) });

// ---------------------------------------------------------------- dishes
/** a plate with a rim and a foot */
export const plate = asset("plate", ({ radius, of }) => shape
  .lathe([[0, 0], [radius * 0.62, 0], [radius * 0.86, radius * 0.07], [radius, radius * 0.1]], mm(4.5))
  .lift(mm(2.3)).of(of), { radius: mm(125), of: stoneware });
/** stoneware with a raw, unglazed rim */
export const rimmed = matter("rimmed stoneware").color(p => {
  const rim = smoothstep(mm(119.5), mm(122), length(p.xz) + mm(0.8) * noise(p / mm(14)));
  const speck = smoothstep(0.62, 0.72, noise(p / mm(1.5))) * 0.7;
  return mix(mix(rgb("#e9e2d5"), rgb("#8d775f"), speck), rgb("#b98a62"), rim);
}).rough(p => 0.34 + 0.45 * smoothstep(mm(119.5), mm(122), length(p.xz))).coat({ weight: p => 0.7 * (1 - smoothstep(mm(119), mm(121), length(p.xz))), rough: 0.1 });
/** white enamel under a printed pattern of slanting blue strokes */
export const strokes = matter("blue strokes").color(p => {
  const r = length(p.xz), a = Math.atan2(p.z, p.x);
  const ring = Math.floor(r / mm(9)), lean = (ring % 2) * 2 - 1;
  const wave = Math.sin(a * 46 + lean * r / mm(2.1) + 1.7 * noise([a * 3, ring, 0]));
  const ink = smoothstep(-0.25, 0.1, wave) * smoothstep(mm(30), mm(36), r) * (1 - smoothstep(mm(114), mm(116), r));
  return mix(rgb("#f4f3ee"), rgb("#1c5fae"), ink);
}).rough(0.25).coat({ weight: 1, rough: 0.04 });
/** a bowl */
export const bowl = asset("bowl", ({ radius, depth, of }) => shape
  .lathe([[0, 0], [radius * 0.45, 0], [radius * 0.78, depth * 0.3], [radius * 0.95, depth * 0.7], [radius, depth]], mm(4))
  .lift(mm(2)).of(of), { radius: mm(70), depth: mm(48), of: porcelain });
/** a drinking glass */
export const tumbler = asset("tumbler", ({ radius, height, of }) => shape
  .cone(radius * 0.86, radius, height, mm(3)).cut(shape.cone(radius * 0.86 - mm(2.2), radius - mm(2), height).at(0, mm(7), 0), mm(1)).lift(height / 2).of(of), { radius: mm(36), height: mm(92), of: glass });
/** a cup without a handle */
export const cup = asset("cup", ({ radius, height, of }) => shape
  .cylinder(radius, height, mm(6)).cut(shape.cylinder(radius - mm(3.5), height, mm(8)).at(0, mm(4), 0), mm(2))
  .blend(shape.torus(height * 0.3, mm(4)).tilt(Math.PI / 2).at(radius + mm(4), 0, 0).cut(shape.cylinder(radius - mm(1), height)), mm(3)).lift(height / 2).of(of), { radius: mm(40), height: mm(70), of: porcelain });
`;
