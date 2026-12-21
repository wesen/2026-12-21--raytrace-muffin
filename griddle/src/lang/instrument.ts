// instrument.ts — make a scene module's lambdas readable by the kernel compiler, without changing what they do.
//
// A JavaScript function can be printed (fn.toString()) but its closure cannot be read. So before the module runs, every
// function in it is wrapped:
//
//     p => fbm(p) * amount        becomes      __k(7, p => fbm(p) * amount, () => ({ amount, fbm }))
//
// __k returns the function unchanged and remembers, in a WeakMap, its syntax tree and a thunk that reads the variables
// it captured. Nothing is compiled here: the verb that receives the function decides. shape.displace() looks it up and
// compiles it; pile() just calls it. Line numbers do not move, so stack traces and problems point at the user's code.
import { parse } from 'acorn';

export type Node = any;
export interface Lambda { id: number; node: Node; module: ModuleText; captures: () => Record<string, unknown> }
export interface ModuleText { name: string; source: string; /** what the module declares or imports at its top level */ names: string[] }

const LAMBDAS = new WeakMap<Function, Lambda>();
export const lambdaOf = (f: unknown): Lambda | undefined => (typeof f === 'function' ? LAMBDAS.get(f) : undefined);

const isFn = (n: Node) => n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression' || n.type === 'FunctionDeclaration';
const kids = (n: Node): Node[] => Object.entries(n).flatMap(([k, v]: [string, any]) =>
  k === 'loc' || !v ? [] : Array.isArray(v) ? v.filter(x => x && typeof x.type === 'string') : typeof v.type === 'string' ? [v] : []);

/** the names a pattern declares */
function names(p: Node, out: string[] = []): string[] {
  if (!p) return out;
  if (p.type === 'Identifier') out.push(p.name);
  else if (p.type === 'ArrayPattern') p.elements.forEach((e: Node) => names(e, out));
  else if (p.type === 'ObjectPattern') p.properties.forEach((q: Node) => names(q.type === 'RestElement' ? q.argument : q.value, out));
  else if (p.type === 'AssignmentPattern') names(p.left, out);
  else if (p.type === 'RestElement') names(p.argument, out);
  return out;
}

interface Scope { names: Set<string>; fn: number; parent: Scope | null }
export interface Instrumented { code: string; functions: { id: number; node: Node; free: string[] }[]; exports: string[]; names: string[] }

let NEXT = 1;
export function instrument(source: string): Instrumented {
  const ast: Node = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  const edits: { at: number; order: number; text: string }[] = [];
  const functions: Instrumented['functions'] = [];
  const exports: string[] = [];
  let order = 0, depth = 0;

  // block scoping: a block's let/const/class and function declarations are visible in all of it
  const declared = (body: Node[]): string[] => body.flatMap(s0 => {
    const s = s0.type === 'ExportNamedDeclaration' && s0.declaration ? s0.declaration : s0;
    if (s.type === 'VariableDeclaration') return s.declarations.flatMap((d: Node) => names(d.id));
    if (s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration') return [s.id.name];
    if (s.type === 'ImportDeclaration') return s.specifiers.map((x: Node) => x.local.name);
    return [];
  });
  /** free[k]: names used inside the function at depth k + 1 that some scope outside it declares */
  const open: { free: Set<string> }[] = [];

  const use = (name: string, scope: Scope) => {
    for (let s: Scope | null = scope; s; s = s.parent) if (s.names.has(name)) {
      for (let d = s.fn; d < open.length; d++) open[d].free.add(name);
      return;
    }
  };
  const block = (body: Node[], scope: Scope) => {
    const inner: Scope = { names: new Set(declared(body)), fn: depth, parent: scope };
    for (const s of body) walk(s, inner);
  };
  const walk = (n: Node, scope: Scope): void => {
    if (isFn(n)) return fn(n, scope);
    switch (n.type) {
      case 'Identifier': return use(n.name, scope);
      case 'MemberExpression': walk(n.object, scope); if (n.computed) walk(n.property, scope); return;
      case 'Property': if (n.computed) walk(n.key, scope); walk(n.value, scope); return;
      case 'BlockStatement': return block(n.body, scope);
      case 'VariableDeclarator': if (n.init) walk(n.init, scope); return;
      case 'ForStatement': case 'ForOfStatement': case 'ForInStatement': {
        const head = n.init ?? n.left;
        const inner: Scope = { names: new Set(head?.type === 'VariableDeclaration' ? declared([head]) : []), fn: depth, parent: scope };
        kids(n).forEach(k => walk(k, inner)); return;
      }
      case 'CatchClause': { const inner: Scope = { names: new Set(names(n.param)), fn: depth, parent: scope }; walk(n.body, inner); return; }
      case 'LabeledStatement': return walk(n.body, scope);
      case 'BreakStatement': case 'ContinueStatement': return;
      case 'ImportDeclaration': {
        const from = JSON.stringify(n.source.value);
        const star = n.specifiers.find((s: Node) => s.type === 'ImportNamespaceSpecifier');
        const def = n.specifiers.find((s: Node) => s.type === 'ImportDefaultSpecifier');
        const named = n.specifiers.filter((s: Node) => s.type === 'ImportSpecifier').map((s: Node) => (s.imported.name === s.local.name ? s.local.name : `${s.imported.name}: ${s.local.name}`));
        const text = [star && `const ${star.local.name} = __import(${from});`, def && `const { default: ${def.local.name} } = __import(${from});`, named.length && `const { ${named.join(', ')} } = __import(${from});`].filter(Boolean).join(' ');
        replace(n, text); return;
      }
      case 'ExportDefaultDeclaration': edits.push({ at: n.start, order: order++, text: '__export.default = ' }); blank.push([n.start, n.declaration.start]); exports.push('default'); walk(n.declaration, scope); return;
      case 'ExportNamedDeclaration': {
        if (!n.declaration) { for (const s of n.specifiers) exports.push(s.exported.name); replace(n, n.specifiers.map((s: Node) => `__export.${s.exported.name} = ${s.local.name};`).join(' ')); return; }
        blank.push([n.start, n.declaration.start]);
        walk(n.declaration, scope);
        for (const name of declared([n.declaration])) { exports.push(name); edits.push({ at: n.end, order: order++, text: ` __export.${name} = ${name};` }); }
        return;
      }
    }
    kids(n).forEach(k => walk(k, scope));
  };
  const fn = (n: Node, scope: Scope) => {
    const id = NEXT++;
    const isDecl = n.type === 'FunctionDeclaration';
    if (!isDecl) edits.push({ at: n.start, order: order++, text: `__k(${id}, ` });
    const mine = { free: new Set<string>() };
    open.push(mine); depth++;
    const inner: Scope = { names: new Set([...n.params.flatMap((p: Node) => names(p)), ...(n.type === 'FunctionExpression' && n.id ? [n.id.name] : [])]), fn: depth, parent: scope };
    for (const p of n.params) defaults(p, inner);
    if (n.body.type === 'BlockStatement') block(n.body.body, inner); else walk(n.body, inner);
    open.pop(); depth--;
    const free = [...mine.free];
    functions.push({ id, node: n, free });
    const thunk = `() => ({ ${free.map(v => `get ${v}() { return ${v}; }`).join(', ')} })`;
    edits.push({ at: n.end, order: order++, text: isDecl ? ` __k(${id}, ${n.id.name}, ${thunk});` : `, ${thunk})` });
  };
  const defaults = (p: Node, scope: Scope): void => {
    if (!p) return;
    if (p.type === 'AssignmentPattern') { walk(p.right, scope); defaults(p.left, scope); }
    else if (p.type === 'ObjectPattern') p.properties.forEach((q: Node) => defaults(q.value ?? q.argument, scope));
    else if (p.type === 'ArrayPattern') p.elements.forEach((q: Node) => defaults(q, scope));
  };
  const blank: [number, number][] = [];
  // replacing keeps the newlines of what it replaces, so later lines keep their numbers
  const replace = (n: Node, text: string) => { blank.push([n.start, n.end]); edits.push({ at: n.start, order: order++, text }); };

  block(ast.body, { names: new Set(), fn: 0, parent: null });

  edits.sort((a, b) => a.at - b.at || a.order - b.order);
  blank.sort((a, b) => a[0] - b[0]);
  let code = '', at = 0, e = 0;
  const copy = (to: number) => {
    while (at < to) {
      const b = blank.find(([s, t]) => t > at && s < to);
      const end = b ? Math.max(at, Math.min(b[0], to)) : to;
      code += source.slice(at, end); at = end;
      if (b && at < to) { const stop = Math.min(b[1], to); code += source.slice(at, stop).replace(/[^\n]/g, ''); at = stop; }
    }
  };
  for (; e < edits.length; e++) { copy(edits[e].at); code += edits[e].text; }
  copy(source.length);
  return { code, functions, exports, names: declared(ast.body) };
}

/** run an instrumented module; `modules` provides what it may import */
export function runModule(name: string, source: string, modules: Record<string, Record<string, unknown>>): Record<string, any> {
  const { code, functions, names } = instrument(source);
  const text: ModuleText = { name, source, names };
  const byId = new Map(functions.map(f => [f.id, f]));
  const __k = (id: number, f: Function, captures: () => Record<string, unknown>) => { LAMBDAS.set(f, { id, node: byId.get(id)!.node, module: text, captures }); return f; };
  const __import = (from: string) => {
    const m = modules[from];
    if (!m) throw new Error(`${name}: there is no module "${from}" (there are: ${Object.keys(modules).join(', ')})`);
    return new Proxy(m, { get(t, k) { if (typeof k === 'string' && !(k in t)) throw new Error(`"${from}" has no export "${k}"`); return (t as any)[k]; } });
  };
  const out: Record<string, any> = {};
  new Function('__k', '__import', '__export', `"use strict";${code}\n//# sourceURL=${name}`)(__k, __import, out);
  return out;
}
