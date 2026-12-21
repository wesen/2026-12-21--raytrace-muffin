// patterns.ts — building blocks for colour, roughness and relief, written as a scene module: plain functions of a point
// that a kernel takes in whole. Import them from "griddle/patterns", or copy one into a scene and change it.
export const PATTERNS_SOURCE = `import { fbm, noise, cells, floor, fract, length, smoothstep } from "griddle";
/** the nearest of a jumble of random points: [distance in cell widths, a random number, another]. For chips, scales, cobbles */
export const chips = (p, size) => {
  const q = p / size, base = floor(q);
  let best = 9, a = 0, b = 0;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    const c = [base.x + i + 0.5, base.y + j + 0.5, base.z + k + 0.5], h = cells(c);
    const d = length(q - c - (h - 0.5) * 0.8);
    if (d < best) { best = d; a = h.x; b = h.y; }
  }
  return [best, a, b];
};
/** round dots of mixed sizes, 0 or 1: one in every cell of width size, kept for the given share of cells */
export const specks = (p, size, share) => {
  const q = p / size, c = floor(q) + 0.5, h = cells(c), r = 0.08 + 0.16 * h.y;
  return h.x < share ? 1 - smoothstep(r * 0.75, r, length(q - c - (cells(c + 0.25) - 0.5) * 0.5)) : 0;
};
/** thin wandering lines, 1 on the line: marble, cracks. width is a share of size */
export const veins = (p, size, width) => 1 - smoothstep(0, width, Math.abs(fbm(p + size * 0.6 * fbm(p, { size: size * 0.6 }), { size, octaves: 5 })));
/** stripes across the number x, each width wide: 0 and 1 with a slightly soft edge */
export const stripes = (x, width) => smoothstep(-0.08, 0.08, Math.sin(x / width * Math.PI));
/** the growth rings of a trunk that stands along y, width apart: 0 for early wood, 1 for late */
export const rings = (p, width) => 0.5 + 0.5 * Math.sin((length(p.xz) + width * 0.8 * fbm([p.x, p.y * 0.25, p.z], { size: width * 9 })) / width * 6.2832);
/** cloth: threads over and under each other in the plane of x and z, 0 to 1 */
export const weave = (p, thread) => { const x = p.x / thread, z = p.z / thread; return 0.5 + 0.5 * Math.sin(x * 3.1416) * Math.sin(z * 3.1416); };
/** lines between tiles of width size in the plane of x and z: 1 on the line. line is a share of size */
export const grout = (p, size, line) => { const x = Math.abs(fract(p.x / size) - 0.5), z = Math.abs(fract(p.z / size) - 0.5); return smoothstep(0.5 - line, 0.5 - line * 0.6, Math.max(x, z)); };
`;
