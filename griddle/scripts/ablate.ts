// ablate.ts — what does a sample spend its time on? Leaves one thing out at a time: node scripts/ablate.ts <scene.js>
import { readFileSync } from 'node:fs'; import { load } from '../src/api/index.ts'; import { nodeEngine } from '../src/node.ts';
const src = readFileSync(process.argv[2], 'utf8'), fresh = () => { const d = load('x', src).build({}); d.liquids.length = 0; return d; };
const mats = (d: any, f: (l: any) => object) => { const m = new Map(); d.solids = d.solids.map((s: any) => { if (!s.matter) return s; let n = m.get(s.matter); if (!n) { n = s.matter._set(f(s.matter.look)); m.set(s.matter, n); } return s.of(n); }); return d; };
const flat = (l: any) => ({ color: typeof l.color === 'function' ? '#d8b070' : l.color, rough: typeof l.rough === 'function' ? 0.5 : l.rough, coat: typeof l.coat === 'function' ? 0.5 : l.coat });
const V: [string, () => any][] = [
  ['everything', fresh], ['no scattering', () => mats(fresh(), () => ({ depth: 0 }))], ['no bump', () => mats(fresh(), () => ({ bump: null }))],
  ['flat colours and no bump', () => mats(fresh(), l => ({ ...flat(l), bump: null }))], ['one bounce', () => { const d = fresh(); d.look.bounces = 1; return d; }], ['no visible lamps', () => { const d = fresh(); d.lights = d.lights.filter((l: any) => !l.shown); return d; }],
  ['half the solids', () => { const d = fresh(); d.solids = d.solids.filter((_: any, i: number) => i % 2 === 0 || i < 3); return d; }],
];
const e = await nodeEngine(); e.resize(320, 240); const T = V.map(() => [] as number[]);
for (let k = 0; k < 3; k++) for (let i = 0; i < V.length; i++) { await e.load(V[i][1]()); e.sample(1); await e.idle(); const t = performance.now(); e.sample(6); await e.idle(); T[i].push((performance.now() - t) / 6); }
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]; V.forEach(([n], i) => console.log(`${n.padEnd(28)} ${med(T[i]).toFixed(1)} ms/sample  (${T[i].map(x => x.toFixed(0)).join(' ')})`)); process.exit();
