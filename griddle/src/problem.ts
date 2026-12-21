// problem.ts — mistakes as data. A Problem says where, what was wanted, and where possible how to fix it. Everything
// the workbench underlines, an agent reads, or a test asserts is one of these.
export interface Problem {
  code: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
  line?: number;
  col?: number;
  endLine?: number;
  endCol?: number;
  file?: string;
  hint?: string;
}
export class Griddled extends Error {
  problem: Problem;
  constructor(p: Partial<Problem> & { code: string; message: string }) {
    super(p.message);
    this.name = 'Griddled';
    this.problem = { severity: 'error', ...p };
  }
}
/** the closest name, if one is close */
export function near(name: string, options: Iterable<string>): string | null {
  let best: string | null = null, d = Math.max(2, Math.floor(name.length / 3)) + 1;
  for (const o of options) { const k = distance(name.toLowerCase(), o.toLowerCase()); if (k < d) { d = k; best = o; } }
  return best;
}
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** the line and column of the scene file that called into the API (the scene runs as "<name>.js" by sourceURL) */
export function callSite(): { line: number; col: number; file: string } | null {
  const stack = new Error().stack ?? '';
  // new Function() adds two lines of its own before the body
  const m = /\(?((?:[\w-]+)\.scene\.js):(\d+):(\d+)\)?/.exec(stack);
  return m ? { file: m[1], line: +m[2] - 2, col: +m[3] } : null;
}
/** settings by name; a misspelt one is an error, never silence. known: their names, with spaces between */
export function settings(what: string, known: string, o: object): void {
  const names = known.split(' ');
  for (const k of Object.keys(o)) if (!names.includes(k)) { const s = near(k, names); throw new Griddled({ code: 'no-setting', message: `${what} has no setting "${k}"${s ? `: did you mean "${s}"?` : ''}`, hint: s ? undefined : `it has: ${names.join(', ')}`, ...callSite() }); }
}
/** a proxy that turns a misspelled verb into a problem at the caller's line */
export function guard<T extends object>(target: T, what: string): T {
  return new Proxy(target, {
    get(t, k, r) {
      if (typeof k === 'string' && !(k in t) && k !== 'then' && k !== 'toJSON') {
        const seen = new Set<string>();
        for (let o: any = t; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const n of Object.getOwnPropertyNames(o)) if (!n.startsWith('_') && n !== 'constructor') seen.add(n);
        const s = near(k, seen);
        throw new Griddled({ code: 'no-verb', message: `${what} has no '${k}'${s ? `: did you mean '${s}'?` : ''}`, hint: s ? undefined : `it has: ${[...seen].join(', ')}`, ...callSite() });
      }
      return Reflect.get(t, k, r);
    },
  });
}
