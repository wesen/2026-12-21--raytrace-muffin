// cpu.ts — the same nests as JavaScript, in double precision on a dense grid. It exists to be compared: with the
// reference solver (did the front end and the rewrites keep the meaning?) and with the GPU (did the printer?).
import { H } from '../lang/ops.ts';
import { Printer } from './emit.ts';
import type { Dialect } from './emit.ts';
import type { GridField, Lowered, Nest } from './nest.ts';
import { lanesOf } from './ir.ts';
import type { Param, StateSpec } from './front.ts';

export interface CpuState { [field: string]: Float64Array }
export interface CpuGiven { dim: [number, number, number]; n: number; solid: ArrayLike<number>; born?: ArrayLike<number> }
export class Cpu {
  low: Lowered; P: CpuState = {}; G: Record<string, Float64Array> = {}; given: CpuGiven; step = 0; text: string[] = []; private run = new Map<Nest, () => void>();
  constructor(low: Lowered, state: StateSpec, params: Param[], given: CpuGiven) {
    if (low.first.length && given.born && Array.from(given.born).some(b => b > 0)) throw new Error('particles that appear during a run need steps that are not fused: lower(…, { rotate: false })');
    this.low = low; this.given = given; const [X, Y, Z] = given.dim, N = X * Y * Z;
    for (const [k, s] of Object.entries(state)) if (s.on === 'particle') this.P[k] = new Float64Array(given.n * lanesOf(s.ty));
    const all: GridField[] = low.grid; for (const g of all) this.G[g.name] = new Float64Array(N * lanesOf(g.ty)); this.G.solid = Float64Array.from(given.solid);
    const make = (n: Nest) => { if (this.run.has(n)) return; const code = this.compile(n, params); this.text.push(code); this.run.set(n, new Function('P', 'G', 'H', 'S', 'X', 'Y', 'Z', 'n', 'born', 'now', code).bind(null, this.P, this.G, H, n.pack(params), X, Y, Z, given.n, given.born, () => this.step) as () => void); };
    if (low.still) { make(low.still); this.run.get(low.still)!(); }
    [...low.first, ...low.again, ...low.last].forEach(make);
  }
  private compile(n: Nest, params: Param[]): string {
    void params; const ty = new Map(this.low.grid.map(g => [g.name, lanesOf(g.ty)])), lanes = (f: string) => ty.get(f) ?? 1;
    const D: Dialect = {
      js: true, slot: i => `S[${i}]`,
      input: key => {
        let m = /^P\.(\w+)\.(\d+)$/.exec(key); if (m) return `P.${m[1]}[p * ${this.P[m[1]].length / this.given.n} + ${m[2]}]`;
        m = /^r\d+\.g\.(\w+)\.(\d+)$/.exec(key); if (m) return `G.${m[1]}[i * ${lanes(m[1])} + ${m[2]}]`;
        m = /^cell\.(\d)$/.exec(key); if (m) return `c${'xyz'[+m[1]]}`;
        m = /^C\.(\w+)(?:@(.*))?\.(\d+)$/.exec(key)!; const o = m[2]?.split(',').map(Number) ?? [0, 0, 0], at = o.every(q => !q) ? 'i' : `(clamp(cz + ${o[2]}, Z) * Y + clamp(cy + ${o[1]}, Y)) * X + clamp(cx + ${o[0]}, X)`;
        return `G.${m[1]}[(${at}) * ${lanes(m[1])} + ${m[3]}]`;
      },
      base: (r, p) => p.map((x, a) => `const b${r}${'xyz'[a]} = Math.floor(${x}) - 1;`), here: r => [`const i = ((b${r}z + z) * Y + b${r}y + y) * X + b${r}x + x;`],
      add: (f, c, v) => `G.${f}[i * ${lanes(f)} + ${c}] += ${v};`,
    };
    const pr = new Printer(n, D);
    if (n.domain === 'particle') return `const t = now(); for (let p = 0; p < n; p++) { if (born && !(born[p] >= 0 && t >= born[p])) continue;\n${pr.particle(w => w.map(q => `P.${q.field}[p * ${this.P[q.field].length / this.given.n} + ${q.c}] = ${q.value};`)).join('\n')}\n}`;
    return `const clamp = (q, m) => Math.min(m - 1, Math.max(0, q)); for (let cz = 0; cz < Z; cz++) for (let cy = 0; cy < Y; cy++) for (let cx = 0; cx < X; cx++) { const i = (cz * Y + cy) * X + cx;\n${pr.cell(w => w.map(q => `G.${q.field}[i * ${lanes(q.field)} + ${q.c}] = ${q.value};`)).join('\n')}\n${n.clears.map(f => Array.from({ length: lanes(f) }, (_, c) => `G.${f}[i * ${lanes(f)} + ${c}] = 0;`).join(' ')).join(' ')}\n}`;
  }
  /** advance; with rotated loops the steps of one call are fused into each other, and particles are born between steps */
  advance(steps: number): void {
    const go = (l: Nest[]) => l.forEach(n => this.run.get(n)!());
    go(this.low.first);
    for (let k = 0; k < steps; k++) { go(k === steps - 1 ? this.low.last : this.low.again); this.step++; }
  }
}
