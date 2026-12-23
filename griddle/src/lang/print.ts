// print.ts — GK → WGSL text, and GK → JavaScript text for the questions the CPU asks (where does this pancake rest?).
import { constOf, isConst, tyOf } from './ir.ts';
import type { Num, V } from './ir.ts';
import { H, LANES, WGSL_TY, size } from './ops.ts';
import type { Ty } from './ops.ts';

const num = (x: number): string => { const s = Number.isInteger(x) && Math.abs(x) < 1e15 ? x.toFixed(1) : String(+x.toPrecision(9)); const t = /e/.test(s) && !/\./.test(s) ? s.replace('e', '.0e') : s; return x < 0 ? `(${t})` : t; };
const lit = (x: Num, ty: Ty): string => (Array.isArray(x) ? `${WGSL_TY[ty]}(${x.map(num).join(', ')})` : typeof x === 'boolean' ? String(x) : num(x));

/** where each slot starts, in floats */
export function layout(tys: Ty[]): { at: number[]; floats: number } { let floats = 0; const at = tys.map(t => { const a = floats; floats += size(t); return a; }); return { at, floats }; }

/** the body of a WGSL function: `let` lines and the expressions of the wanted roots. Slots are read from S[o + k] */
export function wgslBody(roots: V[], slotAt: number[], inputs: Record<string, string>): { lines: string[]; out: string[]; map: { line: number; v: V }[] } {
  const names = new Map<V, string>(), lines: string[] = [], map: { line: number; v: V }[] = [], lattice = new Map<string, string>();
  // a noise's value and gradient come out of one walk around its lattice cell, so both read one result
  const walk = (p: string, v: V): string => { let n = lattice.get(p); if (!n) { n = `n${lattice.size}`; lattice.set(p, n); lines.push(`let ${n}: vec4f = noised(${p});`); map.push({ line: lines.length - 1, v }); } return n; };
  const look = (a: string[], v: V): string => { const p = `chart3(${a.join(', ')})`; let n = lattice.get(p); if (!n) { n = `c${lattice.size}`; lattice.set(p, n); lines.push(`let ${n}: vec3f = ${p};`); map.push({ line: lines.length - 1, v }); } return n; };
  const S = (k: number) => `S[o + ${k}u]`;
  const ref = (v: V): string => {
    const at = (v as any).attrs;
    if (isConst(v)) return lit(constOf(v), tyOf(v));
    if (v.kind === 'in') return inputs[at.key] ?? '0.0';
    if (v.kind === 'bound') return ref((v as any).arg(0));
    const have = names.get(v); if (have) return have;
    const code = text(v), name = `v${names.size}`;
    lines.push(`let ${name}: ${WGSL_TY[tyOf(v)]} = ${code};`); map.push({ line: lines.length - 1, v }); names.set(v, name);
    return name;
  };
  const text = (v: V): string => {
    const at = (v as any).attrs, ty = tyOf(v), n = size(ty);
    if (v.kind === 'slot') { const k = slotAt[at.ix]; return n === 1 ? S(k) : `${WGSL_TY[ty]}(${Array.from({ length: n }, (_, i) => S(k + i)).join(', ')})`; }
    const a = ((v as any).args as V[]).map(ref);
    switch (v.kind) {
      case 'and': return `(${a[0]} && ${a[1]})`; case 'or': return `(${a[0]} || ${a[1]})`; case 'not': return `(!${a[0]})`;
      case 'select': return `select(${a[2]}, ${a[1]}, ${a[0]})`;
      case 'vec': case 'splat': return `${WGSL_TY[ty]}(${a.join(', ')})`;
      case 'swz': return `${a[0]}.${at.of}`;
      case 'dot': case 'cross': case 'length': return `${v.kind}(${a.join(', ')})`;
      case 'chart': return `${look(a, v)}.x`; case 'chartg': return `${look(a, v)}.yz`;
      case 'noise': return `${walk(a[0], v)}.x`; case 'noiseg': return `${walk(a[0], v)}.yzw`; case 'noisehv': return `noisehv(${a[0]}, ${a[1]})`; case 'cell': return `cell3(${a[0]})`;
    }
    return LANES[v.kind].wgsl(...a);
  };
  return { out: roots.map(ref), lines, map };
}

/** a JavaScript function (x, y, z, slots, extra) → the root's value: vectors are split into numbers, nothing allocates */
export function jsFunction(root: V, slotAt: number[]): (x: number, y: number, z: number, S: ArrayLike<number>) => number {
  const lines: string[] = [], names = new Map<V, string[]>(), lattice = new Map<string, string>();
  let k = 0, sloped = false; { const seen = new Set<V>(), go = (v: V): void => { if (seen.has(v)) return; seen.add(v); if (v.kind === 'noiseg') sloped = true; ((v as any).args ?? []).forEach(go); }; go(root); }
  const walk = (p: string) => { let n = lattice.get(p); if (!n) { n = tmp(`H.noised(${p})`); lattice.set(p, n); } return n; };
  const look = (a: string[][]) => { const p = `H.chart3(${a.map(q => q[0]).join(', ')})`; let n = lattice.get(p); if (!n) { n = tmp(p); lattice.set(p, n); } return n; };
  const tmp = (e: string) => { const n = `t${k++}`; lines.push(`const ${n} = ${e};`); return n; };
  const ref = (v: V): string[] => { let r = names.get(v); if (!r) { r = go(v); names.set(v, r); } return r; };
  const go = (v: V): string[] => {
    const at = (v as any).attrs, n = size(tyOf(v));
    if (isConst(v)) { const c = constOf(v); return (Array.isArray(c) ? c : [c]).map(x => (typeof x === 'number' && x < 0 ? `(${x})` : String(x))); }
    if (v.kind === 'in') return at.key === 'p' ? ['x', 'y', 'z'] : new Array(n).fill('0');
    if (v.kind === 'slot') return Array.from({ length: n }, (_, i) => tmp(`S[${slotAt[at.ix] + i}]`));
    const a = ((v as any).args as V[]).map(ref), c = (q: string[], i: number) => q[Math.min(i, q.length - 1)];
    switch (v.kind) {
      case 'bound': return a[0];
      case 'and': return [tmp(`${a[0][0]} && ${a[1][0]}`)]; case 'or': return [tmp(`${a[0][0]} || ${a[1][0]}`)]; case 'not': return [tmp(`!${a[0][0]}`)];
      case 'select': return Array.from({ length: n }, (_, i) => tmp(`${a[0][0]} ? ${a[1][i]} : ${a[2][i]}`));
      case 'vec': return a.map(q => q[0]); case 'splat': return new Array(n).fill(a[0][0]);
      case 'swz': return [...at.of].map((q: string) => a[0]['xyzw'.indexOf(q)]);
      case 'dot': return [tmp(a[0].map((q, i) => `${q} * ${a[1][i]}`).join(' + '))];
      case 'cross': return [[1, 2], [2, 0], [0, 1]].map(([i, j]) => tmp(`${a[0][i]} * ${a[1][j]} - ${a[0][j]} * ${a[1][i]}`));
      case 'length': return [tmp(`Math.sqrt(${a[0].map(q => `${q} * ${q}`).join(' + ')})`)];
      case 'chart': return [tmp(`${look(a)}[0]`)]; case 'chartg': { const t = look(a); return [`${t}[1]`, `${t}[2]`]; }
      case 'noise': return [sloped ? tmp(`${walk(a[0].join(', '))}[0]`) : tmp(`H.noise1(${a[0].join(', ')})`)];
      case 'noiseg': { const t = walk(a[0].join(', ')); return [1, 2, 3].map(i => `${t}[${i}]`); }
      case 'noisehv': { const t = tmp(`H.noisehv(${a[0].join(', ')}, [${a[1].join(', ')}])`); return [0, 1, 2].map(i => `${t}[${i}]`); }
      case 'cell': { const t = tmp(`H.cell(${a[0].join(', ')})`); return [0, 1, 2].map(i => `${t}[${i}]`); }
    }
    return Array.from({ length: n }, (_, i) => tmp(LANES[v.kind].text(...a.map(q => c(q, i)))));
  };
  const out = ref(root)[0];
  return new Function('H', `return function kernel(x, y, z, S) {\n${lines.join('\n')}\nreturn ${out};\n}`)(H) as any;
}
