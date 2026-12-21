// matter.ts — what things are made of. One Matter covers paint, metal, crumb, glass and syrup; the renderer picks a model
// from what was said. Every number or colour may instead be a lambda of the point: p => …, with p.n the surface normal
// and p.age a liquid's age.
import { compile } from '../lang/program.ts';
import type { Instance } from '../lang/program.ts';
import type { KernelBuilder } from '../lang/front.ts';
import type { V } from '../lang/ir.ts';
import type { Ty } from '../lang/ops.ts';
import { gradient } from '../lang/grad.ts';
import { parseColor } from '../lang/builtins.ts';
import { Griddled, callSite, guard } from '../problem.ts';

export type Field = number | string | number[] | Function;
export interface Doc { about?: string; see?: string[] }
interface Look {
  color: Field; rough: Field; metal: Field; ior: number;
  coat: Field; coatRough: Field; sheen: Field; sheenColor: Field; film: Field; glow: Field; glowPower: number;
  depth: Field; inside: Field; clear: boolean; tint: Field; tintAt: number; abbe: number; bump: Function | null;
}
/** the outputs of a material kernel, in order. render/kernel.ts reads them into `struct Mat` */
export const OUT: [keyof Look | 'bumpg' | 'sigma', Ty][] = [
  ['color', 'v3'], ['rough', 'f'], ['metal', 'f'], ['ior', 'f'], ['coat', 'f'], ['coatRough', 'f'], ['sheen', 'v3'], ['film', 'f'], ['glow', 'v3'], ['depth', 'f'], ['inside', 'v3'], ['clear', 'f'], ['sigma', 'v3'], ['bumpg', 'v3'],
];
const BASE: Look = { color: '#cccccc', rough: 0.5, metal: 0, ior: 1.5, coat: 0, coatRough: 0.05, sheen: 0, sheenColor: '#ffffff', film: 0, glow: '#000000', glowPower: 0, depth: 0, inside: '#ffffff', clear: false, tint: '#ffffff', tintAt: 0.01, abbe: 0, bump: null };

export class MatterImpl {
  name: string; look: Look; flowing: { density: number; viscosity: number | Function } | null; docs: Doc;
  constructor(name: string, look: Look = BASE, flowing: MatterImpl['flowing'] = null, docs: Doc = {}) { this.name = name; this.look = look; this.flowing = flowing; this.docs = docs; }
  /** @internal */ _set(o: Partial<Look>): Matter { return guard(new MatterImpl(this.name, { ...this.look, ...o }, this.flowing, this.docs), 'a matter'); }
  /** the colour under white light: "#rrggbb", [r, g, b], or p => colour */
  color(c: Field): Matter { return this._set({ color: c }); }
  /** 0 is a mirror finish, 1 is chalk */
  rough(r: Field): Matter { return this._set({ rough: unit('rough', r) }); }
  metal(m: Field = 1): Matter { return this._set({ metal: unit('metal', m) }); }
  ior(n: number): Matter { return this._set({ ior: n }); }
  /** a clear glossy layer on top: glaze, varnish, a wet surface */
  coat(o: { weight?: Field; rough?: Field } = {}): Matter { return this._set({ coat: unit('coat weight', o.weight ?? 1), coatRough: unit('coat rough', o.rough ?? 0.05) }); }
  /** the soft rim of cloth, peach skin and dust */
  sheen(o: { color?: Field; weight?: Field } = {}): Matter { return this._set({ sheen: unit('sheen weight', o.weight ?? 0.5), sheenColor: o.color ?? '#ffffff' }); }
  /** a thin film's rainbow; nm is its thickness, about 200 to 800 */
  film(nm: Field): Matter { return this._set({ film: nm }); }
  /** light goes in, wanders about `depth` metres, and comes out elsewhere: crumb, wax, milk, skin */
  scatter(o: { depth: Field; tint?: Field }): Matter { return this._set({ depth: o.depth, inside: o.tint ?? this.look.color }); }
  /** see-through. White light has the colour `tint` after travelling `at` metres. `abbe` splits it into colours: crown
   *  glass 59, flint glass 36, diamond 55 but with ior 2.42; smaller spreads more, and 0 leaves it out */
  clear(o: { ior?: number; tint?: Field; at?: number; abbe?: number } = {}): Matter {
    if (o.tint && !o.at) throw new Griddled({ code: 'tint-where', message: 'a tint needs a depth: after how much of it does white light have this colour?', hint: 'clear({ tint: "#f0a42a", at: mm(2) })', ...callSite() });
    return this._set({ clear: true, ior: o.ior ?? 1.5, tint: o.tint ?? '#ffffff', tintAt: o.at ?? 1, abbe: o.abbe ?? 0, rough: this.look.rough === BASE.rough ? 0 : this.look.rough });
  }
  /** it shines: a colour, and how strongly (1 is about as bright as white paper in the sky's light) */
  glow(c: Field, power = 1): Matter { return this._set({ glow: c, glowPower: power }); }
  /** small relief that only bends the light: p => height in metres */
  bump(f: Function): Matter { return this._set({ bump: f }); }
  /** how it moves: kg/m³ and Pa·s (water 0.001, oil 0.08, syrup 0.8, honey 10); viscosity may be T => …, in kelvin */
  flow(o: { density?: number; viscosity: number | Function }): Matter { return guard(new MatterImpl(this.name, this.look, { density: o.density ?? 1000, viscosity: o.viscosity }, this.docs), 'a matter'); }
  doc(d: Doc): Matter { return guard(new MatterImpl(this.name, this.look, this.flowing, { ...this.docs, ...d }), 'a matter'); }

  /** @internal */ _compiled(): Instance {
    const root = { ...this.look, tintAt: this.look.tintAt };
    return compile(root, `matter/${leftOut(root)}`, this.name, kb => emitMatter(kb, root));
  }
  /** what is left of white light after `d` metres, linear RGB */
  through(d: number): number[] { const t = this.look.tint; const c = typeof t === 'string' ? parseColor(t) : (t as number[]); return c.map(x => Math.max(x, 1e-3) ** (d / this.look.tintAt)); }
}
export type Matter = MatterImpl;
export const matter = (name: string): Matter => guard(new MatterImpl(name), 'a matter');

function unit(what: string, x: Field): Field {
  if (typeof x === 'number' && (x < 0 || x > 1)) throw new Griddled({ code: 'range', message: `${what} is ${x}; it goes from 0 to 1`, ...callSite() });
  return x;
}

/** the terms emitMatter leaves out of the code. This is decided from values, and a kernel's key only knows that a number
 *  is there, not that it is 0; without this in the key, brass compiled after chalk came out as chalk */
const leftOut = (l: Look): string => (['metal', 'coat', 'film', 'depth', 'sheen', 'glowPower'] as const).filter(k => l[k] === 0).join(',') + (l.clear ? '' : ',clear') + (l.bump ? '' : ',bump');

function emitMatter(kb: KernelBuilder, l: Look): V[] {
  const p = kb.input('p', 'v3');
  const f = (key: keyof Look, ty: Ty): V => {
    const x = l[key];
    if (typeof x === 'function') return kb.apply(x as Function, [{ v: p }], [key], ty);
    const v = kb.val({ host: x, path: [key] });
    return ty === 'v3' && (typeof x === 'number') ? kb.splat(v, 'v3') : v;
  };
  const zero3 = kb.k([0, 0, 0]);
  const off = (key: keyof Look) => l[key] === 0; // left out altogether, so the code has no trace of it
  return OUT.map(([key, ty]) => {
    switch (key) {
      case 'sheen': return off('sheen') ? zero3 : kb.lane('mul', [f('sheenColor', 'v3'), f('sheen', 'f')]);
      case 'glow': return l.glowPower === 0 ? zero3 : kb.lane('mul', [f('glow', 'v3'), kb.val({ host: l.glowPower, path: ['glowPower'] })]);
      case 'clear': return kb.k(l.clear ? 1 : 0);
      case 'inside': return off('depth') ? zero3 : f('inside', 'v3');
      // Beer and Lambert: exp(-sigma * at) is the tint
      case 'sigma': return l.clear ? kb.lane('div', [kb.lane('neg', [kb.lane('log', [kb.lane('max', [f('tint', 'v3'), kb.k(1e-3)])])]), kb.val({ host: l.tintAt, path: ['tintAt'] })]) : zero3;
      case 'bumpg': { if (!l.bump) return zero3; const h = kb.apply(l.bump, [{ v: p }], ['bump'], 'f'); return gradient(kb.b, h) ?? zero3; }
      case 'coat': case 'film': case 'depth': case 'metal': return off(key) ? kb.k(0) : f(key, ty);
      default: return f(key as keyof Look, ty);
    }
  });
}
