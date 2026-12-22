// assemble.ts — SceneData → shader text and buffers. The text depends only on the scene's structure; everything a knob or
// an edited number can change is in the buffers.
import type { SceneData } from '../api/scene.ts';
import type { ShapeImpl } from '../api/shape.ts';
import { matter } from '../api/matter.ts';
import { OUT } from '../api/matter.ts';
import type { MatterImpl } from '../api/matter.ts';
import { hash } from '../lang/program.ts';
import type { Instance, Program } from '../lang/program.ts';
import { wgslBody } from '../lang/print.ts';
import { CHART_WGSL, NOISE_WGSL, gridOf } from '../lang/ops.ts';
import type { Grid } from '../lang/ops.ts';
import { FIELD, STRUCTS, TRACER } from './kernel.ts';
import type { Problem } from '../problem.ts';

export const MAX_OBJECTS = 256;
const inputs = { p: 'p', n: 'n', age: 'age' };
const TEXT = new Map<string, string>();
const once = (key: string, f: () => string) => { let t = TEXT.get(key); if (!t) { t = f(); TEXT.set(key, t); } return t; };

function sdfText(p: Program, k: number): string {
  return once(`s${p.id}`, () => {
    const d = wgslBody([p.roots[0]], p.at, inputs), g = p.roots[1] ? wgslBody([p.roots[1]], p.at, inputs) : null;
    const fn = (name: string, ty: string, b: typeof d) => `fn ${name}_ID(p: vec3f, o: u32) -> ${ty} {\n${b.lines.map(l => '  ' + l).join('\n')}\n  return ${b.out[0]};\n}\n`;
    return `// ${p.label}: ${p.stats.kept} ops, ${p.floats} numbers from the scene\n` + fn('sdf', 'f32', d) + (g ? fn('grad', 'vec3f', g) : 'fn grad_ID(p: vec3f, o: u32) -> vec3f { return vec3f(0.0); }\n');
  }).replaceAll('_ID', `_${k}`);
}
function matText(p: Program, k: number): string {
  return once(`m${p.id}`, () => `// ${p.label}\nfn mat_ID(p: vec3f, n: vec3f, age: f32, o: u32) -> Mat {\n${p.code.lines.map(l => '  ' + l).join('\n')}\n  var m: Mat;\n${OUT.map(([key], i) => `  m.${key} = ${p.code.out[i]};`).join('\n')}\n  return m;\n}\n`).replaceAll('_ID', `_${k}`);
}

/** numbers per object, as struct Obj has them */
export const STRIDE = 36;
export interface Assembled {
  /** the generated functions, and the whole tracer. Equal text means the compiled pipeline is reused */
  field: string; shader: string; key: string;
  slots: Float32Array; objects: ArrayBuffer; lights: Float32Array; nObjects: number; nLights: number;
  /** spheres around everything that can throw a caustic: photons are aimed at these */
  targets: number[][];
  /** shapes worth sampling into a texture: which object to ask, over which box, for whom */
  bakes: { object: number; box: number[][]; users: number[]; key: string }[];
  programs: { kind: 'shape' | 'matter'; name: string; instance: Instance; users: string[] }[];
  liquid: { matId: number; slotBase: number; med: number[]; spread: number } | null;
  problems: Problem[];
  obstacles: ShapeImpl[];
}
/** noise dominates the cost of a distance; plain solids are cheaper to compute than to look up */
/** A shape with a costly formula, or one so steep that rays would creep along it, is traced from grids (bake.ts), and the tracer's shader then does not hold that formula at all:
 *  the size of a shader slows all of it down, also the parts that hardly ever run. Not a very large one: its grid would take
 *  what all the others need. Area in m², of the box */
const worthBaking = (p: Program, box: number[][], lip: number): boolean => { const [x, y, z] = box[1].map((q, i) => q - box[0][i]); return (p.stats.kept > 60 || lip > 3) && 2 * (x * y + y * z + z * x) < 0.35; };
const GREY = matter('grey').color('#b8b4ac').rough(0.6);
const lumOK = (x: number[]) => Math.max(...x) <= 1.0001;

/** the charts behind the slots, each once; a slot that names a chart by its id now says where it lies */
function withCharts(slots: number[], charts: { at: number; grid: Grid }[]): Float32Array {
  const place = new Map<Grid, number>(); let end = slots.length;
  for (const c of charts) { if (!place.has(c.grid)) { place.set(c.grid, end); end += 5 + c.grid.data.length; } slots[c.at] = place.get(c.grid)!; }
  const all = new Float32Array(Math.max(1, end)); all.set(slots);
  for (const [g, at] of place) { all.set([g.nx, g.ny, g.x0, g.y0, 1 / g.h], at); all.set(g.data, at + 5); }
  return all;
}

export function assemble(d: SceneData, baking = true): Assembled {
  const sdfs = new Map<string, { k: number; p: Program }>(), mats = new Map<string, { k: number; p: Program }>();
  const charts: { at: number; grid: Grid }[] = [], slots: number[] = [], problems: Problem[] = [];
  const programs = new Map<string, Assembled['programs'][number]>();
  const use = (kind: 'shape' | 'matter', i: Instance, user: string) => {
    const table = kind === 'shape' ? sdfs : mats; let e = table.get(i.program.id);
    if (!e) { e = { k: table.size, p: i.program }; table.set(i.program.id, e); }
    const key = kind + i.program.id, seen = programs.get(key);
    if (seen) { if (!seen.users.includes(user)) seen.users.push(user); } else programs.set(key, { kind, name: kind === 'matter' ? i.program.label : user, instance: i, users: [user] });
    const base = slots.length; slots.push(...i.data); for (const k of i.program.charts) if (gridOf(i.data[k])) charts.push({ at: base + k, grid: gridOf(i.data[k])! }); return { k: e.k, base };
  };
  const n = Math.min(d.solids.length, MAX_OBJECTS), targets: number[][] = [];
  if (d.solids.length > MAX_OBJECTS) problems.push({ code: 'too-many', severity: 'warning', message: `${d.solids.length} solids: only the first ${MAX_OBJECTS} are drawn` });
  const buf = new ArrayBuffer(Math.max(1, n) * STRIDE * 4), F = new Float32Array(buf), W = new Uint32Array(buf);
  const bakes = new Map<string, Assembled['bakes'][number]>(), asked = new Set<number>(); // the shapes whose formula a ray needs
  const slotCache = new Map<string, { k: number; base: number }>();
  const matBy = new Map<MatterImpl, { inst: Instance; k: number; base: number; med: number[]; clear: boolean }>();
  const matOf = (m: MatterImpl, user: string) => {
    let e = matBy.get(m);
    if (!e) {
      const inst = m._compiled(), u = use('matter', inst, user);
      const l = m.look, sigma = l.clear ? m.through(1).map((_, i) => -Math.log(Math.max(1e-3, colorOf(l.tint)[i])) / l.tintAt) : [0, 0, 0];
      e = { inst, ...u, med: [...sigma, l.clear ? l.ior : 0], clear: l.clear };
      if (typeof l.color === 'object' && !lumOK(l.color as number[])) problems.push({ code: 'too-bright', severity: 'warning', message: `"${m.name}" reflects more light than it receives: its colour goes above 1` });
      matBy.set(m, e);
    } else programs.get('matter' + e.inst.program.id)!.users.includes(user) || programs.get('matter' + e.inst.program.id)!.users.push(user);
    return e;
  };
  for (let i = 0; i < n; i++) {
    const s = d.solids[i], c = s._compiled(), sk = c.sdf.program.id + Array.from(c.sdf.data).join();
    let su = slotCache.get(sk); if (!su) { su = use('shape', c.sdf, s.tag); slotCache.set(sk, su); } else programs.get('shape' + c.sdf.program.id)?.users.push(s.tag);
    if (!baking || !worthBaking(c.sdf.program, s.node.box, c.lip)) {
      asked.add(su.k);
      if (!Number.isFinite(c.lip) || c.lip > 6) problems.push({ code: 'steep', severity: 'warning', message: `${s.tag}: its surface can move ${Number.isFinite(c.lip) ? `${c.lip.toFixed(1)} times as fast as the point` : 'arbitrarily fast'}, so thin parts may be missed`, hint: 'lower the height or enlarge the size of the displacement' });
    } else { const e = bakes.get(sk); if (e) e.users.push(i); else bakes.set(sk, { object: i, box: s.node.box.map((q, k) => q.map(v => v + (k ? 2e-3 : -2e-3))), users: [i], key: hash(sk) }); }
    const m = matOf(s.matter ?? GREY, s.tag), b = s.box, o = i * STRIDE, R = s.rot, pad = 1e-4;
    for (let r = 0; r < 3; r++) F.set([R[r], R[3 + r], R[6 + r], s.pos[r]], o + r * 4);
    F.set([b[0][0] - pad, b[0][1] - pad, b[0][2] - pad, 1 / Math.min(6, Math.max(1, c.lip))], o + 12);
    const bends = m.clear || shiny(s.matter); if (bends) targets.push([...s.center, 0.5 * Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2])]);
    F.set([b[1][0] + pad, b[1][1] + pad, b[1][2] + pad, m.clear ? spread(s.matter!) : 0], o + 16);
    F.set(m.med, o + 20);
    W.set([su.k, su.base, m.k, m.base], o + 24);
    W.set([(m.clear ? 1 : 0) | (c.exact ? 2 : 0) | (bends && !m.clear ? 4 : 0), 0, 0, 0], o + 28);
    F[o + 29] = m.clear ? roughOf(s.matter!) : 0;
  }
  let liquid: Assembled['liquid'] = null; const nT = targets.length;
  if (d.liquids.length) {
    const q = d.liquids[0], m = matOf(q.liquid.matter, q.name);
    liquid = { matId: m.k, slotBase: m.base, med: m.med, spread: m.clear ? spread(q.liquid.matter) : 0 };
    if (d.liquids.length > 1) problems.push({ code: 'one-liquid', severity: 'warning', message: `this version simulates one liquid per scene: "${d.liquids[1].name}" is ignored` });
  }
  const L = new Float32Array((d.lights.length + nT + 1) * 20); // lamps, then the targets, and room for the liquid's
  targets.forEach((t, j) => L.set(t, (d.lights.length + j) * 20));
  d.lights.forEach((l, i) => {
    const o = i * 20, rad = l._L();
    if (l.kind === 'sphere') L.set([...l.pos, 0, 0, 0, 0, l.r], o);
    else {
      const f = l.target.map((x, k) => x - l.pos[k]), fl = Math.hypot(...f) || 1, nrm = f.map(x => x / fl), up = Math.abs(nrm[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0];
      const cr = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const u0 = cr(up, nrm), ul = Math.hypot(...u0), u = u0.map(x => x / ul), v = cr(nrm, u);
      L.set([...l.pos, 1, ...u, l.w / 2, ...v, l.h / 2, ...nrm, 0], o);
    }
    L.set([...rad, l.shown ? 1 : 0], o + 16);
  });

  const S = [...sdfs.values()], M = [...mats.values()];
  const pick = (name: string, args: string, call: string, ty: string, none: string, list: { k: number }[]) => `fn ${name}(id: u32, ${args}) -> ${ty} {\n  switch id {\n${list.map(e => `    case ${e.k}u: { return ${call.replaceAll('_ID', `_${e.k}`)}; }`).join('\n')}\n    default: { return ${none}; }\n  }\n}\n`;
  const field = NOISE_WGSL + (charts.length ? CHART_WGSL : '') + S.map(e => sdfText(e.p, e.k)).join('') + pick('sdfD', 'p: vec3f, o: u32', 'sdf_ID(p, o)', 'f32', '1e3', S), byRay = pick('sdfR', 'p: vec3f, o: u32', 'sdf_ID(p, o)', 'f32', '1e3', S.filter(e => asked.has(e.k)));
  const shader = STRUCTS + /* wgsl */ `
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> S: array<f32>;
@group(0) @binding(2) var<storage, read> OBJ: array<Obj>;
@group(0) @binding(3) var<storage, read> LIT: array<Light>;
@group(0) @binding(4) var<storage, read_write> ACC: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> AOA: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> AON: array<vec4f>;
@group(0) @binding(7) var liqTex: texture_3d<f32>;
@group(0) @binding(8) var liqSmp: sampler;
@group(0) @binding(11) var index: texture_2d<u32>;
@group(0) @binding(19) var pool: texture_3d<f32>;
@group(0) @binding(9) var<storage, read_write> GRID: array<atomic<u32>>;
@group(0) @binding(10) var<storage, read_write> PHO: array<vec4f>;
` + field + byRay + pick('sdfG', 'p: vec3f, o: u32', 'grad_ID(p, o)', 'vec3f', 'vec3f(0.0, 1.0, 0.0)', S)
    + M.map(e => matText(e.p, e.k)).join('') + `fn noMat() -> Mat { var m: Mat; return m; }\n` + pick('matAt', 'p: vec3f, n: vec3f, age: f32, o: u32', 'mat_ID(p, n, age, o)', 'Mat', 'noMat()', M)
    + `fn roughOf(i: i32) -> f32 { if (i == 1000) { return 0.0; } return bitcast<f32>(OBJ[i].fl.y); }\n` + FIELD + TRACER;
  return { field, shader, key: hash(shader), slots: withCharts(slots, charts), objects: buf, lights: L, nObjects: n, nLights: d.lights.length, targets, bakes: [...bakes.values()], programs: [...programs.values()], liquid, problems, obstacles: d.solids.slice(0, n) };
}
import { parseColor } from '../lang/builtins.ts';
const colorOf = (c: unknown): number[] => (typeof c === 'string' ? parseColor(c) : Array.isArray(c) ? c : [1, 1, 1]);
/** polished metal throws caustics too. Decided here once, so that the photons and the camera's paths agree on who does what */
const shiny = (m: MatterImpl | null | undefined): boolean => !!m && m.look.metal === 1 && typeof m.look.rough === 'number' && m.look.rough < 0.26;
/** Cauchy's B, from the Abbe number: n(w) = n + B (1/w^2 - 1/0.5893^2), w in micrometres */
const spread = (m: MatterImpl): number => (m.look.abbe ? (m.look.ior - 1) / (m.look.abbe * 1.91) : 0);
const roughOf = (m: MatterImpl): number => (typeof m.look.rough === 'number' ? m.look.rough : 0);
