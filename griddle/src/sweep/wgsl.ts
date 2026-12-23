// wgsl.ts — nests → compute shaders, given a schedule. The schedule holds every decision that changes speed and not
// meaning: how long particles stay in their bins, whether cells are read through workgroup memory, the scale of the sums.
//
// Storage. The grid exists only in 4 × 4 × 4 blocks near the liquid. A block gets a slot the first time it is touched and
// keeps it; TABLE maps a block's place in the domain to its slot + 1. Particles are binned by block every `refresh` steps,
// one workgroup per bin, which works on a private copy of the 8 × 8 × 8 cells around its block: 4, plus 1 on each side for
// the kernel's reach, plus 1 for how far a particle may drift before it is binned again. That last number is derived:
// refresh × (cells a particle can move in a step) must not exceed it.
import { NOISE_WGSL } from '../lang/ops.ts';
import type { V } from '../lang/ir.ts';
import { Printer, ident } from './emit.ts';
import type { Dialect } from './emit.ts';
import type { GridField, Nest } from './nest.ts';
import { lanesOf } from './ir.ts';
import type { StateSpec } from './front.ts';

export interface Schedule { refresh: number; margin: number; read: 'cache' | 'direct'; group: number; /** how many of the loops over 27 cells are written out */ unroll: number; fix: Record<string, number>; /** report cells that hold more than this, since the scales were chosen for less */ crowd?: { field: string; most: number } }
export const HALO = 8, CELLS = 64;
export interface Layout { row: Map<string, { row: number; c: number }>; rows: number; sum: Map<string, number>; plain: Map<string, number>; still: Map<string, number>; strides: { sum: number; plain: number; still: number }; lanes: Map<string, number> }
export function layoutOf(state: StateSpec, grid: GridField[]): Layout {
  const row = new Map<string, { row: number; c: number }>(), free: { row: number; c: number }[] = []; let rows = 0;
  // vectors first, one to a row; then single numbers and what is left of matrices go into the gaps
  const rest: string[] = [];
  for (const [k, s] of Object.entries(state)) if (s.on === 'particle') { if (s.ty === 'v3') { for (let c = 0; c < 3; c++) row.set(`${k}.${c}`, { row: rows, c }); free.push({ row: rows++, c: 3 }); } else for (let c = 0; c < lanesOf(s.ty); c++) rest.push(`${k}.${c}`); }
  for (const k of rest) { if (!free.length) { free.push(...[0, 1, 2, 3].map(c => ({ row: rows, c }))); rows++; } row.set(k, free.shift()!); }
  const L: Layout = { row, rows, sum: new Map(), plain: new Map(), still: new Map(), strides: { sum: 0, plain: 0, still: 0 }, lanes: new Map(grid.map(g => [g.name, lanesOf(g.ty)])) };
  for (const g of grid) { L[g.kind].set(g.name, L.strides[g.kind]); L.strides[g.kind] += lanesOf(g.ty); }
  return L;
}
const XYZW = 'xyzw';
export const HEAD = (slots: number) => /* wgsl */ `
struct GridU { dim: vec3u, n: u32, blocks: vec3u, pad: u32, s: array<vec4f, ${Math.max(1, Math.ceil(slots / 4))}>, }
struct Cycle { base: u32, live: u32, births: u32, id: u32, prev: u32, a: u32, b: u32, c: u32, }
@group(0) @binding(0) var<uniform> U: GridU;
@group(0) @binding(1) var<uniform> CY: Cycle;
fn blockIx(b: vec3u) -> u32 { return (b.z * U.blocks.y + b.y) * U.blocks.x + b.x; }
fn blockAt(i: u32) -> vec3u { return vec3u(i % U.blocks.x, (i / U.blocks.x) % U.blocks.y, i / (U.blocks.x * U.blocks.y)); }
`;
const BIND: Record<string, string> = {
  P: '2) var<storage, read_write> P: array<vec4f>', N: '3) var<storage, read> N: array<vec2u>', HOME: '4) var<storage, read> HOME: array<vec4u>', TABLE: '5) var<storage, read> TABLE: array<u32>',
  GA: '6) var<storage, read_write> GA: array<atomic<i32>>', GV: '7) var<storage, read_write> GV: array<f32>', GS: '8) var<storage, read_write> GS: array<f32>', T: '9) var<uniform> T: vec4u',
  LIST: '10) var<storage, read> LIST: array<u32>', BLOCK: '11) var<storage, read> BLOCK: array<u32>', LOST: '12) var<storage, read_write> LOST: array<atomic<u32>>', NEW: '13) var<storage, read> NEW: array<u32>',
};
/** only the bindings the text uses, so that "auto" layouts and bind groups agree */
export const bindings = (body: string): string[] => Object.keys(BIND).filter(k => new RegExp(`\\b${k}\\b`).test(body));
const declare = (body: string) => bindings(body).map(k => `@group(0) @binding(${BIND[k]};\n`).join('');
/** which of the declared bindings the entry point can reach: an "auto" layout has only those */
export function resources(code: string): { name: string; binding: number }[] {
  const decl = [...code.matchAll(/@binding\((\d+)\) var(?:<[^>]*>)? (\w+)/g)].map(m => ({ name: m[2], binding: +m[1] }));
  const rest = code.replace(/@group.*;.*$/gm, '').replace(/^fn block(Ix|At).*$/gm, '');
  return decl.filter(d => new RegExp(`\\b${d.name}\\b`).test(rest) || (d.name === 'U' && /\bblock(Ix|At)\(/.test(rest)));
}

const slotText = (i: number) => `U.s[${i >> 2}].${XYZW[i & 3]}`;
const nb = `(((l.z + 2u) >> 2u) * 3u + ((l.y + 2u) >> 2u)) * 3u + ((l.x + 2u) >> 2u)`;
/** where a cell of the private copy lives in the pool; absent blocks give 0xffffffff */
const ADDR = /* wgsl */ `
var<workgroup> NB: array<u32, 27>;
fn addr(l: vec3u) -> u32 { let s = NB[${nb}]; if (s == 0u) { return 0xffffffffu; } let q = (l + 2u) & vec3u(3u); return (s - 1u) * ${CELLS}u + (q.z * 4u + q.y) * 4u + q.x; }
`;
export function particleShader(n: Nest, L: Layout, S: Schedule): string {
  const adds = n.rounds.flatMap(r => r.adds), fields = [...new Set(adds.map(a => a.field))], cached = new Map<V, string>();
  const D: Dialect = {
    js: false, unroll: S.unroll, slot: slotText,
    input: key => { const m = /^P\.(.+)$/.exec(key); if (m) { const q = L.row.get(m[1])!; return `row${q.row}.${XYZW[q.c]}`; } const g = /\.g\.(\w+)\.(\d+)$/.exec(key)!; return S.read === 'cache' ? `C_${g[1]}[i * ${L.lanes.get(g[1])}u + ${g[2]}u]` : load(g[1], +g[2], 'a'); },
    base: (r, p) => [`let b${r} = vec3u(vec3i(floor(vec3f(${p.join(', ')}))) - 1 - org);`],
    here: r => [`let i = ((b${r}.z + u32(z)) * ${HALO}u + b${r}.y + u32(y)) * ${HALO}u + b${r}.x + u32(x);`, ...(S.read === 'direct' && n.rounds[r].reads.length ? [`let a = addr(b${r} + vec3u(vec3i(x, y, z)));`] : [])],
    add: (f, c, v) => `atomicAdd(&L_${f}[i * ${L.lanes.get(f)}u + ${c}u], i32(round(${v} * ${2 ** S.fix[f]}.0)));`,
  };
  const load = (f: string, c: number, a: string) => { const k = L.sum.has(f) ? 'sum' : L.plain.has(f) ? 'plain' : 'still', ix = `${a} * ${L.strides[k]}u + ${L[k].get(f)! + c}u`; return k === 'sum' ? `f32(atomicLoad(&GA[${ix}])) * ${1 / 2 ** S.fix[f]}` : `${k === 'plain' ? 'GV' : 'GS'}[${ix}]`; };
  const pr = new Printer(n, D);
  // what depends on nothing but the grid can be computed once per cell while the private copy is filled
  const only = new Map<V, boolean>(), gridOnly = (v: V): boolean => { let r = only.get(v); if (r === undefined) { r = v.kind === 'in' ? /\.g\./.test((v as any).attrs.key) : v.kind === 'const' || v.kind === 'slot' || ((v as any).args.length > 0 && (v as any).args.every(gridOnly)); only.set(v, r!); } return r!; };
  const wanted: { name: string; v: V }[] = [];
  if (S.read === 'cache') {
    const roots = new Set(pr.roots);
    for (const v of pr.values) if (pr.level.get(v)! % 4 === 3 && gridOnly(v) && ((v as any).uses.some((u: any) => !gridOnly(u)) || roots.has(v))) { wanted.push({ name: `c${(v as any).id}`, v }); cached.set(v, `c${(v as any).id}`); }
  }
  const fill: string[] = [], reads = [...new Set(n.rounds.flatMap(r => r.reads))];
  if (wanted.length) {
    const inner = new Printer(n, { ...D, input: key => { const g = /\.g\.(\w+)\.(\d+)$/.exec(key)!; return load(g[1], +g[2], 'a'); } }), need = new Set<string>(), walk = (v: V) => { if (v.kind === 'in') need.add((v as any).attrs.key); (v as any).args.forEach(walk); }; wanted.forEach(w => walk(w.v));
    fill.push(`for (var j = li; j < ${HALO ** 3}u; j += ${S.group}u) { let a = addr(vec3u(j % ${HALO}u, (j / ${HALO}u) % ${HALO}u, j / ${HALO * HALO}u)); if (a == 0xffffffffu) { continue; }`, ...inner.inputs(k => need.has(k)), ...inner.section(3, wanted.map(w => w.v)).filter(Boolean), ...inner.section(7, wanted.map(w => w.v)), ...wanted.map((w, i) => `C[j * ${wanted.length}u + ${i}u] = ${inner.ref(w.v)};`), '}', 'workgroupBarrier();');
    // in the loops these values are reads of the private copy
    const ref = pr.ref.bind(pr); pr.ref = v => (cached.has(v) ? cached.get(v)! : ref(v)); wanted.forEach(w => pr.done.add(w.v));
    const here = D.here; pr.D = { ...D, here: r => [...here(r), ...wanted.filter(w => pr.level.get(w.v) === 4 * r + 3).map(w => `let ${w.name} = C[i * ${wanted.length}u + ${wanted.indexOf(w)}u];`)] };
    pr.used = new Set([...pr.used].filter(k => !/\.g\./.test(k)));
    for (const v of pr.values) if (gridOnly(v)) pr.done.add(v);
  }
  const rows = [...new Set([...pr.used].filter(k => k.startsWith('P.')).map(k => L.row.get(k.slice(2))!.row))], written = new Map(n.writes.map(w => { const q = L.row.get(`${w.field}.${w.c}`)!; return [`${q.row}.${q.c}`, w] as const; })), out = [...new Set([...written.keys()].map(k => +k.split('.')[0]))];
  for (const r of out) if ([0, 1, 2, 3].some(c => !written.has(`${r}.${c}`)) && !rows.includes(r)) rows.push(r);
  const main = pr.particle(w => out.map(r => `P[k * ${L.rows}u + ${r}u] = vec4f(${[0, 1, 2, 3].map(c => { const q = written.get(`${r}.${c}`); return q ? w.find(z => z.field === q.field && z.c === q.c)!.value : `row${r}.${XYZW[c]}`; }).join(', ')});`));
  const flush = fields.map(f => { const m = L.lanes.get(f)!, q = Array.from({ length: m }, (_, c) => `s${c}`); return `for (var j = li; j < ${HALO ** 3}u; j += ${S.group}u) { ${q.map((s, c) => `let ${s} = atomicLoad(&L_${f}[j * ${m}u + ${c}u]);`).join(' ')} if ((${q.join(' | ')}) == 0) { continue; }
    let a = addr(vec3u(j % ${HALO}u, (j / ${HALO}u) % ${HALO}u, j / ${HALO * HALO}u)); if (a == 0xffffffffu) { atomicAdd(&LOST[0], 1u); continue; } ${q.map((s, c) => `atomicAdd(&GA[a * ${L.strides.sum}u + ${L.sum.get(f)! + c}u], ${s});`).join(' ')} }`; });
  const body = `${fields.map(f => `var<workgroup> L_${f}: array<atomic<i32>, ${HALO ** 3 * L.lanes.get(f)!}>;`).join('\n')}${wanted.length ? `\nvar<workgroup> C: array<f32, ${HALO ** 3 * wanted.length}>;` : ''}
${ADDR}
@compute @workgroup_size(${S.group}) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let bin = HOME[wg.x]; let home = vec3i(blockAt(bin.x)); let org = home * 4 - 2;
  if (li < 27u) { let q = home + vec3i(vec3u(li % 3u, (li / 3u) % 3u, li / 9u)) - 1; if (all(q >= vec3i(0)) && all(q < vec3i(U.blocks))) { NB[li] = TABLE[blockIx(vec3u(q))]; } }
  workgroupBarrier();
  ${fill.join('\n  ')}
  for (var k = bin.y + li; k < bin.z; k += ${S.group}u) {
    if (CY.births != 0u) { if (N[k].x > CY.base + T.x) { continue; } }
    ${rows.map(r => `let row${r} = P[k * ${L.rows}u + ${r}u];`).join(' ')}
    ${main.join('\n    ')}
  }
  ${fields.length ? 'workgroupBarrier();' : ''}
  ${flush.join('\n  ')}
}`;
  void ident; void reads;
  return `// ${n.label}\n${HEAD(n.slots.length)}${declare(body)}${/\bnoised\(|\bcell3\(/.test(body) ? NOISE_WGSL : ''}${body}\n`;
}
/** the same nest without bins: each particle finds its cells through TABLE and adds to the pool itself. The slow way, and the
 *  right one for a handful of particles: those born during a cycle, whose first scatter nobody has done yet */
export function directShader(n: Nest, L: Layout, S: Schedule, who: 'born' | 'all'): string {
  if (n.writes.length) throw new Error('a direct nest that writes particles is not implemented');
  const load = (f: string, c: number) => { const k = L.sum.has(f) ? 'sum' : L.plain.has(f) ? 'plain' : 'still', ix = `a * ${L.strides[k]}u + ${L[k].get(f)! + c}u`; return k === 'sum' ? `f32(atomicLoad(&GA[${ix}])) * ${1 / 2 ** S.fix[f]}` : `${k === 'plain' ? 'GV' : 'GS'}[${ix}]`; };
  const D: Dialect = {
    js: false, slot: slotText, input: key => { const m = /^P\.(.+)$/.exec(key); if (m) { const q = L.row.get(m[1])!; return `row${q.row}.${XYZW[q.c]}`; } const g = /\.g\.(\w+)\.(\d+)$/.exec(key)!; return load(g[1], +g[2]); },
    base: (r, p) => [`let b${r} = vec3u(vec3i(floor(vec3f(${p.join(', ')}))) - 1);`],
    here: r => [`let a = addr(b${r} + vec3u(vec3i(x, y, z))); if (a == 0xffffffffu) { atomicAdd(&LOST[0], 1u); continue; }`],
    add: (f, c, v) => `atomicAdd(&GA[a * ${L.strides.sum}u + ${L.sum.get(f)! + c}u], i32(round(${v} * ${2 ** S.fix[f]}.0)));`,
  };
  const pr = new Printer(n, D), rows = [...new Set([...pr.used].filter(k => k.startsWith('P.')).map(k => L.row.get(k.slice(2))!.row))];
  const body = `
fn addr(c: vec3u) -> u32 { let s = TABLE[blockIx(c >> vec3u(2u))]; if (s == 0u) { return 0xffffffffu; } let q = c & vec3u(3u); return (s - 1u) * ${CELLS}u + (q.z * 4u + q.y) * 4u + q.x; }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  ${who === 'born' ? 'for (var k = CY.prev + id.x; k < CY.live; k += 64u) { if (N[k].x != CY.base + T.x) { continue; }' : '{ let k = id.x; if (k >= CY.live || N[k].x > CY.base + T.x) { return; }'}
    ${rows.map(r => `let row${r} = P[k * ${L.rows}u + ${r}u];`).join(' ')}
    ${pr.particle(() => []).join('\n    ')}
  }
}`;
  return `// ${n.label}, ${who}\n${HEAD(n.slots.length)}${declare(body)}${body}\n`;
}
/** a pass over the cells of the active blocks (or, for constant fields, of the blocks that are new) */
export function cellShader(n: Nest, L: Layout, S: Schedule, solid?: string): string {
  const isStill = n.domain === 'still';
  // the scene's distance is a big function: call it from one place, or it is compiled once per neighbour
  const around: string[] = [], sample = (o: string) => { let i = around.indexOf(o); if (i < 0) i = around.push(o) - 1; return `solid[${i}]`; };
  const D: Dialect = {
    js: false, slot: slotText,
    input: key => {
      let m = /^cell\.(\d)$/.exec(key); if (m) return `f32(cell.${XYZW[+m[1]]})`;
      m = /^C\.(\w+)(?:@(.*))?\.(\d+)$/.exec(key)!; const [f, o, c] = [m[1], m[2]?.split(',').map(Number) ?? [0, 0, 0], +m[3]];
      if (isStill) return sample(o.join(', '));
      if (o.some(q => q)) throw new Error(`reading neighbours of ${f}, which changes every step, is not implemented`);
      if (L.sum.has(f)) return `f32(GA[a * ${L.strides.sum}u + ${L.sum.get(f)! + c}u]) * ${1 / 2 ** S.fix[f]}`;
      const k = L.plain.has(f) ? 'plain' : 'still'; return `${k === 'plain' ? 'GV' : 'GS'}[a * ${L.strides[k]}u + ${L[k].get(f)! + c}u]`;
    }, base: () => [], here: () => [], add: () => '',
  };
  const pr = new Printer(n, D), k = isStill ? 'still' : 'plain';
  // one invocation per cell and nobody else at work on the grid: plain memory will do, and is much faster than atomics
  const clear = n.clears.flatMap(f => Array.from({ length: L.lanes.get(f)! }, (_, c) => `GA[a * ${L.strides.sum}u + ${L.sum.get(f)! + c}u] = 0;`)).join(' ');
  const main = pr.cell(w => w.map(q => `${isStill ? 'GS' : 'GV'}[a * ${L.strides[k]}u + ${L[k].get(q.field)! + q.c}u] = ${q.value};`));
  const body = `${solid ?? ''}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) lid: vec3u, @builtin(local_invocation_index) li: u32) {
  let slot = ${isStill ? 'NEW' : 'LIST'}[wg.x]; let cell = blockAt(BLOCK[slot]) * 4u + lid; let a = slot * ${CELLS}u + li;${around.length ? `
  var at = array<vec3i, ${around.length}>(${around.map(o => `vec3i(${o})`).join(', ')}); var solid: array<f32, ${around.length}>;
  for (var i = 0; i < ${around.length}; i++) { solid[i] = solidAt(vec3i(cell) + at[i]); }` : ''}
  ${main.join('\n  ')}
  ${S.crowd && n.clears.includes(S.crowd.field) ? `if (GA[a * ${L.strides.sum}u + ${L.sum.get(S.crowd.field)!}u] > ${Math.min(2 ** 31 - 1, S.crowd.most * 2 ** S.fix[S.crowd.field])}) { atomicStore(&LOST[1], 1u); }` : ''}
  ${clear}
}`;
  return `// ${n.label}\n${HEAD(n.slots.length)}${declare(body).replace('array<atomic<i32>>', 'array<i32>')}${/\bnoised\(|\bcell3\(/.test(body.replace(solid ?? '', '')) && !solid ? NOISE_WGSL : ''}${body}\n`;
}
