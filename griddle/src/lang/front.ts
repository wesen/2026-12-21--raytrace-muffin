// front.ts — a lambda's syntax tree → GK. The builder walks the tree once, like an interpreter whose numbers are IR
// values: calls are inlined, counted loops are unrolled, and a branch becomes a predicate (`live`) under which later
// assignments turn into select. That scheme is ctk-fx's (front.ts, KernelBuilder); what is new here is vectors, and
// captures that are read from the running closure instead of from the module's top level.
//
// A captured number becomes a `slot`: the code says "slot 3", the value goes into a buffer. So editing mm(16) to mm(18),
// or dragging a knob, changes data and never the shader. When the value is needed to shape the code (a loop bound, an
// array index) it is frozen instead, and the program remembers which values it froze.
import { EVAL, constOf, isConst, tyOf } from './ir.ts';
import type { Num, V } from './ir.ts';
import { LANES, size, vecTy } from './ops.ts';
import type { Ty } from './ops.ts';
import { UNITS, builtinName, parseColor } from './builtins.ts';
import { lambdaOf } from './instrument.ts';
import type { Lambda, Node } from './instrument.ts';
import { Griddled, near } from '../problem.ts';

/** what an expression can be while the front end runs. Everything but `v` exists only at compile time. */
export type Val =
  | { v: V }
  | { mat: V[] }                           // a 3 x 3 matrix, as its three columns: it never reaches the IR as such
  | { host: unknown; path: Path }          // a captured value, not used yet
  | { list: Val[] }                        // an array that is not a vector
  | { rec: Record<string, Val> }           // an options object: { size: mm(9) }
  | { str: string }
  | { local: Node; scope: Scope; owner: Lambda };  // a function declared inside the kernel

/** how to find a captured value again: from the root, through properties and closures */
export type Path = (string | number | { cap: string })[];
export interface Slot { ix: number; ty: Ty; path: Path; value: Num; name: string }
export interface Frozen { path: Path; value: unknown; name: string }

interface Local { val: Val; mutable: boolean }
interface Scope { vars: Map<string, Local>; parent: Scope | null }
interface Frame { ret: Val | null; lambda: Lambda; path: Path }
interface Loop { brk: V; cont: V }

const BIN: Record<string, string> = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '%': 'rem', '**': 'pow', '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge', '===': 'eq', '==': 'eq', '!==': 'ne', '!=': 'ne' };
const MATH_ALIAS: Record<string, string> = { hypot: 'length' };
const MATH_CONST = ['PI', 'E', 'SQRT2', 'SQRT1_2', 'LN2', 'LN10'];
const MAX_TRIPS = 256, MAX_VALUES = 20000;
const isNums = (x: unknown): x is number[] => Array.isArray(x) && x.length >= 2 && x.length <= 4 && x.every(y => typeof y === 'number');

export class KernelBuilder {
  b: any;
  slots: Slot[] = [];
  frozen: Frozen[] = [];
  live!: V;
  T!: V; F!: V;
  scope: Scope = { vars: new Map(), parent: null };
  /** values that stand for the point itself, moved: they have a normal and an age like it */ points = new Set<V>();
  frame!: Frame;
  loops: Loop[] = [];
  calls: number[] = [];
  inputs = new Map<string, V>();
  consts = new Map<string, V>();
  /** inputs whose neighbours may be read, as in solid.at(1, 0, 0) (src/sweep) */
  stencils = new Set<string>();
  slotBy = new Map<string, V>();
  here: Node | null = null;
  count = 0;
  constructor(b: any) { this.b = b; this.T = this.k(true); this.F = this.k(false); this.live = this.T; }

  // ------------------------------------------------------------------ problems
  fail(n: Node | null, code: string, message: string, hint?: string): never {
    const at = (n ?? this.here)?.loc;
    throw new Griddled({ code, message, hint, file: this.frame?.lambda.module.name, line: at?.start.line, col: at ? at.start.column + 1 : undefined, endLine: at?.end.line, endCol: at ? at.end.column + 1 : undefined });
  }

  // ------------------------------------------------------------------ values
  k(x: Num): V {
    const ty: Ty = typeof x === 'boolean' ? 'b' : Array.isArray(x) ? vecTy(x.length) : 'f';
    const key = ty + JSON.stringify(x, (_, y) => (Object.is(y, -0) ? '-0' : y));
    let v = this.consts.get(key);
    if (!v) { v = this.b.const({ value: x, ty }); this.consts.set(key, v!); }
    return v!;
  }
  /** build an op, folding it when every input is a constant; the predicates need that to stay small */
  op(kind: string, args: V[], attrs: Record<string, unknown> & { ty: Ty }): V {
    if (++this.count > MAX_VALUES) this.fail(null, 'too-big', `this kernel unrolls to more than ${MAX_VALUES} operations`, 'use fewer loop steps');
    if (args.length && args.every(isConst) && kind !== 'bound') return this.k(EVAL[kind](args.map(constOf), attrs, null));
    const [a, c] = args;
    if (kind === 'and') { if (a === this.F || c === this.F) return this.F; if (a === this.T) return c; if (c === this.T || a === c) return a; }
    if (kind === 'or') { if (a === this.T || c === this.T) return this.T; if (a === this.F) return c; if (c === this.F || a === c) return a; if (a.kind === 'not' && a.arg(0) === c) return this.T; if (c.kind === 'not' && c.arg(0) === a) return this.T; }
    if (kind === 'not' && a.kind === 'not') return a.arg(0);
    if (kind === 'select') { if (a === this.T) return c; if (a === this.F) return args[2]; if (c === args[2]) return c; }
    return this.b[kind](...args, attrs);
  }
  input(name: string, ty: Ty): V {
    let v = this.inputs.get(name);
    if (!v) { v = this.b.in({ key: name, ty }); this.inputs.set(name, v!); }
    return v!;
  }
  /** a number the scene computed: its value goes to the data buffer */
  slot(value: Num, path: Path, name: string): V {
    const key = JSON.stringify(path);
    let v = this.slotBy.get(key);
    if (!v) {
      const ty = vecTy(Array.isArray(value) ? value.length : 1), ix = this.slots.length;
      this.slots.push({ ix, ty, path, value, name });
      v = this.b.slot({ ix, ty }); this.slotBy.set(key, v!);
    }
    return v!;
  }
  splat(v: V, ty: Ty): V { return tyOf(v) === ty ? v : isConst(v) ? this.k(new Array(size(ty)).fill(constOf(v) as number)) : this.op('splat', [v], { ty }); }
  /** a component-wise op on scalars and vectors: a scalar meets a vector by repeating */
  lane(kind: string, args: V[], n: Node | null = null): V {
    const l = LANES[kind];
    const tys = args.map(tyOf);
    if (tys.includes('b') && kind !== 'eq' && kind !== 'ne') this.fail(n, 'bool-as-number', 'a boolean where a number is needed: write cond ? 1 : 0');
    const wide = tys.find(t => t !== 'f' && t !== 'b');
    if (!wide) return this.op(kind, args, { ty: l.bool ? 'b' : 'f' });
    if (tys.some(t => t !== 'f' && t !== wide)) this.fail(n, 'mixed-sizes', `these vectors have different sizes: ${tys.map(size).join(' and ')} components`);
    if (l.bool) this.fail(n, 'compare-vectors', 'comparing whole vectors: compare one component, as in p.y > 0');
    return this.op(kind, args.map(a => this.splat(a, wide)), { ty: wide });
  }
  comp(v: V, i: number): V { return tyOf(v) === 'f' ? v : v.kind === 'vec' ? v.arg(i) : isConst(v) ? this.k((constOf(v) as number[])[i]) : this.op('swz', [v], { of: 'xyzw'[i], ty: 'f' }); }

  /** turn a compile-time value into an IR value */
  val(x: Val, n: Node | null = null): V {
    if ('v' in x) return x.v;
    if ('mat' in x) return this.fail(n, 'matrix', 'a matrix, where a number or a vector is needed');
    if ('str' in x) return this.k(parseColor(x.str));
    if ('list' in x) {
      if (x.list.length < 2 || x.list.length > 4) this.fail(n, 'not-a-vector', `an array of ${x.list.length} is not a vector: vectors have 2 to 4 numbers`);
      const vs = x.list.map(e => this.val(e, n));
      if (vs.some(v => tyOf(v) !== 'f')) this.fail(n, 'not-a-vector', 'the entries of a vector are numbers');
      return vs.every(isConst) ? this.k(vs.map(v => constOf(v) as number)) : this.op('vec', vs, { ty: vecTy(vs.length) });
    }
    if ('host' in x) {
      const h = x.host, name = this.nameOf(x.path);
      if (typeof h === 'number') { if (!Number.isFinite(h)) this.fail(n, 'not-finite', `${name} is ${h}`); return this.slot(h, x.path, name); }
      if (typeof h === 'boolean') { this.freeze(x.path, h, name); return this.k(h); }
      if (typeof h === 'string') return this.slot(parseColor(h), x.path, name);
      if (isNums(h)) return this.slot(h, x.path, name);
      if (h === undefined) this.fail(n, 'undefined', `${name} is undefined here`);
      return this.fail(n, 'host-value', `${name} is ${typeof h === 'function' ? 'a function: call it' : 'an object of the scene'}, and a kernel can only use numbers, colours and arrays of numbers`, 'take the number you need out of it first, outside the lambda');
    }
    if ('rec' in x) return this.fail(n, 'object', 'an object literal is only allowed as the options of a call, as in fbm(p, { size: mm(9) })');
    return this.fail(n, 'function-value', 'a function is called here, not used as a value');
  }
  nameOf(path: Path): string { for (let i = path.length - 1; i >= 0; i--) { const p = path[i]; if (typeof p === 'object') return [p.cap, ...path.slice(i + 1)].join('.'); } return path.join('.') || 'this value'; }
  freeze(path: Path, value: unknown, name: string): void { if (!this.frozen.some(f => JSON.stringify(f.path) === JSON.stringify(path))) this.frozen.push({ path, value, name }); }
  /** a number the compiler needs now (a loop bound, an index) */
  known(x: Val, n: Node, what: string): number {
    if ('host' in x && typeof x.host === 'number') { this.freeze(x.path, x.host, this.nameOf(x.path)); return x.host; }
    const v = this.val(x, n);
    if (v.kind === 'slot') { const s = this.slots[(v as any).attrs.ix]; if (typeof s.value === 'number') { this.freeze(s.path, s.value, s.name); return s.value; } }
    if (!isConst(v)) this.fail(n, 'not-known', `${what} must be known when the kernel is compiled; this one depends on the point being shaded`);
    return constOf(v) as number;
  }
  num(n: Node): V { const v = this.val(this.expr(n), n); return v; }
  cond(n: Node): V {
    const v = this.val(this.expr(n), n);
    if (tyOf(v) !== 'b') this.fail(n, 'not-a-condition', 'a kernel does not test numbers for truth: write a comparison, as in x > 0');
    return v;
  }

  // ------------------------------------------------------------------ names
  find(name: string): Local | null { for (let s: Scope | null = this.scope; s; s = s.parent) { const l = s.vars.get(name); if (l) return l; } return null; }
  inner<T>(f: () => T): T { this.scope = { vars: new Map(), parent: this.scope }; try { return f(); } finally { this.scope = this.scope.parent!; } }
  bind(p: Node, val: Val, mutable: boolean): void {
    if (p.type === 'Identifier') { this.scope.vars.set(p.name, { val, mutable }); return; }
    if (p.type === 'AssignmentPattern') return this.bind(p.left, 'host' in val && val.host === undefined ? this.expr(p.right) : val, mutable);
    if (p.type === 'ArrayPattern') { p.elements.forEach((e: Node, i: number) => e && this.bind(e, this.index(p, val, i), mutable)); return; }
    if (p.type === 'ObjectPattern') { for (const q of p.properties) this.bind(q.value, this.prop(q, val, q.key.name), mutable); return; }
    this.fail(p, 'pattern', 'this pattern is outside what a kernel understands');
  }
  index(n: Node, x: Val, i: number): Val {
    if ('list' in x) return x.list[i] ?? this.fail(n, 'index', `the array has ${x.list.length} entries, so there is no [${i}]`);
    if ('host' in x && Array.isArray(x.host)) { if (i >= x.host.length) this.fail(n, 'index', `${this.nameOf(x.path)} has ${x.host.length} entries, so there is no [${i}]`); return { host: x.host[i], path: [...x.path, i] }; }
    const v = this.val(x, n);
    if (size(tyOf(v)) <= i || tyOf(v) === 'f') this.fail(n, 'index', `there is no component ${i} here`);
    return { v: this.comp(v, i) };
  }
  prop(n: Node, x: Val, name: string): Val {
    if ('rec' in x) return x.rec[name] ?? { host: undefined, path: [name] };
    if ('host' in x && x.host && typeof x.host === 'object') {
      if (name === 'length' && Array.isArray(x.host)) { this.freeze([...x.path, 'length'], x.host.length, this.nameOf(x.path) + '.length'); return { v: this.k(x.host.length) }; }
      if (!isNums(x.host) || !/^[xyzw]+$/.test(name)) return { host: (x.host as any)[name], path: [...x.path, name] };
    }
    if ('list' in x && name === 'length') return { v: this.k(x.list.length) };
    const v = this.val(x, n), t = tyOf(v);
    if ((v.kind === 'in' && (v as any).attrs.key === 'p') || this.points.has(v)) {
      if (name === 'n') return { v: this.input('n', 'v3') };        // the surface normal, in the object's own frame
      if (name === 'age') return { v: this.input('age', 'f') };     // seconds since a liquid left its nozzle
    }
    const s = name.replace(/[rgba]/g, c => 'xyzw'['rgba'.indexOf(c)]);
    if (/^[xyzw]{1,4}$/.test(s)) {
      if (t === 'f' || t === 'b') this.fail(n, 'swizzle', `.${name} of a single number`);
      const ix = [...s].map(c => 'xyzw'.indexOf(c));
      if (ix.some(i => i >= size(t))) this.fail(n, 'swizzle', `.${name}: this vector has ${size(t)} components`);
      return { v: ix.length === 1 ? this.comp(v, ix[0]) : this.op('swz', [v], { of: s, ty: vecTy(ix.length) }) };
    }
    return this.fail(n, 'no-property', `a ${t === 'f' ? 'number' : 'vector'} in a kernel has no .${name}`, 'vectors have x, y, z and combinations such as p.xz; use length(p), dot(a, b), normalize(v)');
  }

  // ------------------------------------------------------------------ expressions
  expr(n: Node): Val {
    const was = this.here; this.here = n;
    const text = this.frame.lambda.module.source.slice(n.start, n.end).replace(/\s+/g, ' ');
    this.b.loc(`${this.frame.lambda.module.name}:${n.loc.start.line}:${n.loc.start.column + 1}`, text.length > 60 ? text.slice(0, 57) + '…' : text);
    try { return this.expr1(n); } finally { this.here = was; }
  }
  expr1(n: Node): Val {
    switch (n.type) {
      case 'Literal':
        if (typeof n.value === 'string') return { str: n.value };
        if (typeof n.value === 'number' || typeof n.value === 'boolean') return { v: this.k(n.value) };
        return this.fail(n, 'literal', `${n.raw}: kernels compute with numbers`);
      case 'Identifier': return this.name(n);
      case 'UnaryExpression':
        if (n.operator === '!') return { v: this.op('not', [this.cond(n.argument)], { ty: 'b' }) };
        if (n.operator === '-') { const x = this.expr(n.argument); return 'mat' in x ? { mat: x.mat.map(c => this.lane('neg', [c], n)) } : { v: this.lane('neg', [this.val(x, n.argument)], n) }; }
        if (n.operator === '+') return { v: this.num(n.argument) };
        break;
      case 'BinaryExpression': {
        const kind = BIN[n.operator];
        if (!kind) this.fail(n, 'operator', `the operator ${n.operator} has no meaning on the GPU's floats`);
        const l = this.expr(n.left), r = this.expr(n.right);
        if ('mat' in l || 'mat' in r) return this.matrix(n, kind, l, r);
        return { v: this.lane(kind, [this.val(l, n.left), this.val(r, n.right)], n) };
      }
      case 'LogicalExpression':
        if (n.operator === '??') { const a = this.expr(n.left); return 'host' in a && a.host == null ? this.expr(n.right) : a; }
        return { v: this.op(n.operator === '&&' ? 'and' : 'or', [this.cond(n.left), this.cond(n.right)], { ty: 'b' }) };
      case 'ConditionalExpression': {
        const c = this.cond(n.test);
        if (isConst(c)) return this.expr(constOf(c) ? n.consequent : n.alternate);
        return { v: this.pick(n, c, this.num(n.consequent), this.num(n.alternate)) };
      }
      case 'ArrayExpression': return { list: n.elements.map((e: Node) => this.expr(e)) };
      case 'ObjectExpression': {
        const rec: Record<string, Val> = {};
        for (const p of n.properties) { if (p.type !== 'Property' || p.computed) this.fail(p, 'object', 'write the options out: { size: mm(9) }'); rec[p.key.name ?? p.key.value] = this.expr(p.value); }
        return { rec };
      }
      case 'MemberExpression': {
        if (!n.computed && n.object.type === 'Identifier' && n.object.name === 'Math' && !this.find('Math')) {
          if (MATH_CONST.includes(n.property.name)) return { v: this.k((Math as any)[n.property.name]) };
          this.fail(n, 'math', `Math.${n.property.name} is a function: call it`);
        }
        const o = this.expr(n.object);
        if (n.computed) return this.index(n, o, this.known(this.expr(n.property), n.property, 'an index'));
        return this.prop(n, o, n.property.name);
      }
      case 'CallExpression': return this.call(n);
      case 'ArrowFunctionExpression': case 'FunctionExpression': return { local: n, scope: this.scope, owner: this.frame.lambda };
      case 'AssignmentExpression': case 'UpdateExpression': return this.fail(n, 'assign-inside', 'assign in a statement of its own');
      case 'TemplateLiteral': return this.fail(n, 'string', 'kernels compute with numbers, not strings');
      case 'NewExpression': return this.fail(n, 'new', 'a kernel cannot create objects');
      case 'AwaitExpression': return this.fail(n, 'await', 'a kernel runs once per point and cannot wait');
    }
    return this.fail(n, 'outside', `${n.type} is outside what a kernel understands`);
  }
  matrix(n: Node, kind: string, a: Val, b: Val): Val {
    if ('mat' in a && 'mat' in b) {
      if (kind === 'add' || kind === 'sub') return { mat: a.mat.map((c, i) => this.lane(kind, [c, b.mat[i]], n)) };
      if (kind === 'mul') return { mat: b.mat.map(c => this.turn(a.mat, c)) };
    } else if ('mat' in a) {
      const x = this.val(b, n);
      if (kind === 'mul' && tyOf(x) === 'v3') return { v: this.turn(a.mat, x) };
      if ((kind === 'mul' || kind === 'div') && tyOf(x) === 'f') return { mat: a.mat.map(c => this.lane(kind, [c, x], n)) };
    } else if ('mat' in b && kind === 'mul') { const x = this.val(a, n); if (tyOf(x) === 'f') return { mat: b.mat.map(c => this.lane('mul', [x, c], n)) }; }
    return this.fail(n, 'matrix', 'matrices are added to matrices, and multiplied by matrices, vectors [x, y, z] and numbers');
  }
  /** a matrix, as columns, times a vector */
  turn(m: V[], x: V): V { return m.map((c, i) => this.lane('mul', [c, this.comp(x, i)])).reduce((p, q) => this.lane('add', [p, q])); }
  pick(n: Node | null, c: V, a: V, b: V): V {
    const ta = tyOf(a), tb = tyOf(b);
    if (ta === tb) return this.op('select', [c, a, b], { ty: ta });
    if (ta === 'b' || tb === 'b') this.fail(n, 'arms', 'one arm is a boolean, the other a number');
    if (ta !== 'f' && tb !== 'f') this.fail(n, 'arms', 'the two arms are vectors of different sizes');
    const ty = ta === 'f' ? tb : ta;
    return this.op('select', [c, this.splat(a, ty), this.splat(b, ty)], { ty });
  }
  name(n: Node): Val {
    const l = this.find(n.name);
    if (l) return l.val;
    const caps = this.frame.lambda.captures();
    if (n.name in caps) {
      let host: unknown;
      try { host = caps[n.name]; } catch { this.fail(n, 'not-yet', `${n.name} is used before it is defined`); }
      return { host, path: [...this.frame.path, { cap: n.name }] };
    }
    if (n.name === 'undefined') return { host: undefined, path: [] };
    if (n.name === 'Infinity' || n.name === 'NaN') this.fail(n, 'not-finite', `${n.name}: WGSL has no such constant`);
    const s = near(n.name, [...this.visible(), ...this.frame.lambda.module.names, 'Math']);
    return this.fail(n, 'unknown-name', `there is no ${n.name} here${s ? `: did you mean ${s}?` : ''}`);
  }
  visible(): string[] { const out: string[] = []; for (let s: Scope | null = this.scope; s; s = s.parent) out.push(...s.vars.keys()); return out; }

  // ------------------------------------------------------------------ calls
  call(n: Node): Val {
    const c = n.callee;
    if (c.type === 'MemberExpression' && !c.computed && c.object.type === 'Identifier' && c.object.name === 'Math' && !this.find('Math')) {
      const f = c.property.name;
      if (f === 'random') this.fail(n, 'random', 'Math.random would give every sample a different object', 'use noise(p) or cells(p, { size }), which depend only on the point');
      if (f === 'round' && n.arguments.length === 1) return { v: this.lane('floor', [this.lane('add', [this.val(this.expr(n.arguments[0]), n), this.k(0.5)])], n) }; // as JavaScript rounds: halves upwards
      return this.builtin(n, MATH_ALIAS[f] ?? f, n.arguments.map((a: Node) => this.expr(a)), `Math.${f}`);
    }
    if (c.type === 'MemberExpression' && !c.computed && c.property.name === 'at' && this.stencils.size) {
      const o = this.expr(c.object);
      if ('v' in o && o.v.kind === 'in' && this.stencils.has((o.v as any).attrs.key)) return { v: this.input(`${(o.v as any).attrs.key}@${n.arguments.map((a: Node) => this.known(this.expr(a), a, 'which neighbour')).join(',')}`, tyOf(o.v)) };
    }
    const f = this.expr(c);
    const args = n.arguments.map((a: Node) => this.expr(a));
    if ('local' in f) return this.inline(n, f.owner, f.local, args, this.frame.path, f.scope);
    if ('host' in f && typeof f.host === 'function') {
      const b = builtinName(f.host);
      if (b === 'chart') { // the grid itself is a number of the scene, like any other: which one it is does not change the code
        if (args.length !== 2) this.fail(n, 'arguments', `${this.nameOf(f.path)} is a chart: give it two numbers, the place in it`);
        return { v: this.op('chart', [this.val({ host: (f.host as any).id, path: [...f.path, 'id'] }, n), this.val(args[0], n), this.val(args[1], n)], { ty: 'f' }) };
      }
      if (b) return this.builtin(n, b, args, this.nameOf(f.path));
      const l = lambdaOf(f.host);
      if (l) return this.inline(n, l, l.node, args, f.path, null);
      this.fail(n, 'foreign', `${this.nameOf(f.path)} was not defined in a scene file, so its source cannot be compiled`);
    }
    if (c.type === 'MemberExpression') this.fail(n, 'method', `vectors have no methods here: write ${c.property.name}(…) instead of .${c.property.name}(…)`);
    return this.fail(n, 'not-a-function', 'this is not a function');
  }
  builtin(n: Node, name: string, args: Val[], shown: string): Val {
    const v = (i: number) => { if (!args[i]) this.fail(n, 'arguments', `${shown} needs ${i + 1} arguments`); return this.val(args[i], n.arguments?.[i] ?? n); };
    const opt = (i: number, key: string): Val | undefined => { const o = args[i]; return o && ('rec' in o ? o.rec[key] : 'host' in o && o.host && typeof o.host === 'object' ? (key in o.host ? { host: (o.host as any)[key], path: [...o.path, key] } : undefined) : undefined); };
    if (name.startsWith('unit:')) { const [s, o] = UNITS[name.slice(5)]; const x = v(0); return { v: this.lane('add', [this.lane('mul', [x, this.k(s)]), this.k(o)]) }; }
    const m = (i: number): V[] => { const a = args[i]; return a && 'mat' in a ? a.mat : this.fail(n, 'arguments', `${shown} needs a matrix`); };
    switch (name) {
      case 'transpose': { const a = m(0); return { mat: [0, 1, 2].map(i => this.op('vec', a.map(c => this.comp(c, i)), { ty: 'v3' })) }; }
      case 'trace': return { v: m(0).map((c, i) => this.comp(c, i)).reduce((p, q) => this.lane('add', [p, q])) };
      case 'outer': { const a = v(0), b = v(1); return { mat: [0, 1, 2].map(i => this.lane('mul', [a, this.comp(b, i)])) }; }
      case 'diagonal': { const d = v(0); return { mat: [0, 1, 2].map(i => this.op('vec', [0, 1, 2].map(j => (i === j ? this.comp(d, tyOf(d) === 'f' ? 0 : i) : this.k(0))), { ty: 'v3' })) }; }
      case 'rgb': { const a = args[0]; if ('str' in a) return { v: this.k(parseColor(a.str)) }; return { v: v(0) }; }
      case 'clamp': return { v: this.lane('min', [this.lane('max', [v(0), args[1] ? v(1) : this.k(0)], n), args[2] ? v(2) : this.k(1)], n) };
      case 'length': { const x = args.length > 1 ? this.val({ list: args }, n) : v(0); if (tyOf(x) === 'f') this.fail(n, 'arguments', 'length needs a vector'); return { v: this.op('length', [x], { ty: 'f' }) }; }
      case 'dot': case 'cross': return { v: this.op(name, [v(0), v(1)], { ty: name === 'dot' ? 'f' : 'v3' }) };
      case 'normalize': { const x = v(0); return { v: this.lane('div', [x, this.lane('max', [this.op('length', [x], { ty: 'f' }), this.k(1e-12)])]) }; }
      case 'noise': return { v: this.op('noise', [this.point(n, v(0))], { ty: 'f' }) };
      case 'cells': { const s = opt(1, 'size'); return { v: this.op('cell', [this.lane('div', [this.point(n, v(0)), s ? this.val(s, n) : this.k(1)])], { ty: 'v3' }) }; }
      case 'fbm': {
        const s = opt(1, 'size'), oc = opt(1, 'octaves'), sd = opt(1, 'seed');
        const octaves = oc ? this.known(oc, n, 'the number of octaves') : 4;
        let q = this.lane('div', [this.point(n, v(0)), s ? this.val(s, n) : this.k(1)]);
        if (sd) q = this.lane('add', [q, this.lane('mul', [this.val(sd, n), this.k(17.31)])]);
        let sum = this.k(0), a = 1;
        for (let i = 0; i < octaves; i++) { sum = this.lane('add', [sum, this.lane('mul', [this.op('noise', [q], { ty: 'f' }), this.k(a)])]); a *= 0.5; q = this.lane('add', [this.lane('mul', [q, this.k(2)]), this.k(5.2)]); }
        return { v: sum };
      }
    }
    const l = LANES[name];
    if (!l || l.bool) this.fail(n, 'unknown-function', `${shown} is not available in a kernel`, `available: ${Object.keys(LANES).filter(k => !LANES[k].bool).join(', ')}, length, dot, cross, normalize, clamp, noise, fbm, cells`);
    if ((name === 'min' || name === 'max') && args.length > 2) return { v: args.map((_, i) => v(i)).reduce((a, b) => this.lane(name, [a, b], n)) };
    if (args.length !== l.n) this.fail(n, 'arguments', `${shown} takes ${l.n} argument${l.n > 1 ? 's' : ''}, not ${args.length}`);
    return { v: this.lane(name, args.map((_, i) => v(i)), n) };
  }
  point(n: Node, v: V): V { const t = tyOf(v); if (t === 'v3') return v; if (t === 'f') return this.splat(v, 'v3'); if (t === 'v2') return this.op('vec', [this.comp(v, 0), this.comp(v, 1), this.k(0)], { ty: 'v3' }); return this.fail(n, 'arguments', 'noise needs a point'); }

  inline(n: Node | null, lambda: Lambda, node: Node, args: Val[], path: Path, scope: Scope | null): Val {
    if (this.calls.includes(node.start + lambda.id * 1e6)) this.fail(n, 'recursion', 'this function calls itself, and a kernel has no stack to do that on');
    const saved = { scope: this.scope, frame: this.frame, live: this.live, loops: this.loops, here: this.here };
    this.calls.push(node.start + lambda.id * 1e6);
    try {
      this.frame = { ret: null, lambda, path };
      this.scope = { vars: new Map(), parent: scope };
      this.live = this.T; this.loops = [];
      node.params.forEach((p: Node, i: number) => this.bind(p, args[i] ?? { host: undefined, path: [] }, true));
      if (node.body.type !== 'BlockStatement') return this.expr(node.body);
      for (const s of node.body.body) this.stmt(s);
      if (this.live !== this.F || !this.frame.ret) this.fail(node.body.body.at(-1) ?? node, 'no-return', 'this can reach its end without returning a value');
      return this.frame.ret!;
    } finally { this.calls.pop(); Object.assign(this, saved); }
  }

  // ------------------------------------------------------------------ statements
  merge(n: Node, now: Val, old: Val): Val { return this.live === this.T ? now : 'mat' in now && 'mat' in old ? { mat: now.mat.map((c, i) => this.pick(n, this.live, c, old.mat[i])) } : { v: this.pick(n, this.live, this.val(now, n), this.val(old, n)) }; }
  stmt(n: Node): void {
    this.here = n;
    switch (n.type) {
      case 'EmptyStatement': return;
      case 'VariableDeclaration':
        for (const d of n.declarations) { if (!d.init) this.fail(d, 'no-initial', 'give it a value to start with'); this.bind(d.id, this.settle(this.expr(d.init), n.kind === 'let', d), n.kind === 'let'); }
        return;
      case 'FunctionDeclaration': this.scope.vars.set(n.id.name, { val: { local: n, scope: this.scope, owner: this.frame.lambda }, mutable: false }); return;
      case 'ExpressionStatement': {
        const e = n.expression;
        if (e.type === 'AssignmentExpression' || e.type === 'UpdateExpression') return this.assign(e);
        if (n.directive) return;
        return this.fail(n, 'no-effect', 'this statement does nothing: a kernel only computes the value it returns');
      }
      case 'BlockStatement': return this.inner(() => n.body.forEach((s: Node) => this.stmt(s)));
      case 'IfStatement': {
        const c = this.cond(n.test), outer = this.live;
        this.live = this.op('and', [outer, c], { ty: 'b' });
        if (this.live !== this.F) this.inner(() => this.stmt(n.consequent));
        const then = this.live;
        this.live = this.op('and', [outer, this.op('not', [c], { ty: 'b' })], { ty: 'b' });
        if (n.alternate && this.live !== this.F) this.inner(() => this.stmt(n.alternate));
        // when neither arm left early the two halves add up to what was live before
        this.live = then.kind === 'and' || then === c || this.live.kind === 'and' || this.live.kind === 'not' ? this.rejoin(outer, c, then, this.live) : this.op('or', [then, this.live], { ty: 'b' });
        return;
      }
      case 'ReturnStatement': {
        if (!n.argument) this.fail(n, 'no-return', 'return a value');
        const v = this.expr(n.argument);
        this.frame.ret = this.frame.ret ? this.merge(n, v, this.frame.ret) : v;
        this.live = this.F; return;
      }
      case 'BreakStatement': case 'ContinueStatement': {
        const l = this.loops.at(-1);
        if (!l) this.fail(n, 'no-loop', 'there is no loop to leave');
        const key = n.type === 'BreakStatement' ? 'brk' : 'cont';
        l![key] = this.op('or', [l![key], this.live], { ty: 'b' }); this.live = this.F; return;
      }
      case 'ForStatement': return this.loop(n);
      case 'ForOfStatement': {
        const x = this.expr(n.right);
        const len = 'list' in x ? x.list.length : 'host' in x && Array.isArray(x.host) ? x.host.length : this.fail(n.right, 'not-a-list', 'for…of needs an array the compiler can see');
        if ('host' in x) this.freeze([...x.path, 'length'], len, this.nameOf(x.path) + '.length');
        return this.unroll(n, Array.from({ length: len }, (_, i) => () => this.bind(n.left.declarations[0].id, this.index(n.right, x, i), false)));
      }
      case 'WhileStatement': case 'DoWhileStatement': return this.fail(n, 'while', 'a loop in a kernel needs a number of steps known in advance', 'use for (let i = 0; i < 16; i++) and break when done');
    }
    this.fail(n, 'outside', `${n.type} is outside what a kernel understands`);
  }
  rejoin(outer: V, c: V, then: V, other: V): V {
    const whole = (v: V, x: V) => v === this.op('and', [outer, x], { ty: 'b' }) || (v.kind === 'and' && v.arg(0) === outer && (v.arg(1) === x || (v.arg(1).kind === 'not' && x.kind === 'not' && v.arg(1).arg(0) === x.arg(0)))) || (outer === this.T && (v === x || (v.kind === 'not' && x.kind === 'not' && v.arg(0) === x.arg(0))));
    const not = c.kind === 'not' ? c.arg(0) : c;
    const isNot = (v: V) => (outer === this.T ? v.kind === 'not' && v.arg(0) === not : v.kind === 'and' && v.arg(0) === outer && v.arg(1).kind === 'not' && v.arg(1).arg(0) === not);
    const isPos = (v: V) => (outer === this.T ? v === not : v.kind === 'and' && v.arg(0) === outer && v.arg(1) === not);
    if ((isPos(then) && isNot(other)) || (isNot(then) && isPos(other))) return outer;
    void whole;
    return this.op('or', [then, other], { ty: 'b' });
  }
  /** a `let` must hold an IR value, so that a later assignment under a condition can select against it */
  settle(x: Val, mutable: boolean, n: Node): Val { return !mutable || 'local' in x || 'mat' in x || ('list' in x && (x.list.length < 2 || x.list.length > 4)) ? x : { v: this.val(x, n) }; }
  assign(e: Node): void {
    const t = e.type === 'UpdateExpression' ? e.argument : e.left;
    if (t.type !== 'Identifier') this.fail(t, 'assign-target', t.type === 'MemberExpression' ? 'vectors are values: build a new one, as in p = [p.x, 0, p.z]' : 'assign to a name');
    const l = this.find(t.name);
    if (!l) this.fail(t, 'captured-write', `${t.name} belongs to the scene, and a kernel runs millions of times in no particular order, so it cannot write to it`, `make a local copy: let ${t.name}2 = ${t.name}`);
    if (!l!.mutable) this.fail(t, 'const', `${t.name} is const`);
    let v: Val;
    if (e.type === 'UpdateExpression') v = { v: this.lane(e.operator === '++' ? 'add' : 'sub', [this.val(l!.val, t), this.k(1)], e) };
    else if (e.operator === '=') v = this.settle(this.expr(e.right), true, e);
    else { const k = BIN[e.operator.slice(0, -1)]; if (!k) this.fail(e, 'operator', `${e.operator} is outside what a kernel understands`); v = { v: this.lane(k, [this.val(l!.val, t), this.num(e.right)], e) }; }
    l!.val = this.merge(e, v, l!.val);
  }
  loop(n: Node): void {
    const d = n.init?.declarations?.[0], shape = 'for (let i = 0; i < N; i++)';
    if (!d || n.init.declarations.length !== 1 || d.id.type !== 'Identifier') this.fail(n.init ?? n, 'loop-shape', `a kernel's loop counts: ${shape}`);
    const name = d.id.name, start = this.known(this.expr(d.init), d.init, 'where a loop starts');
    const t = n.test;
    if (t?.type !== 'BinaryExpression' || t.left.name !== name || !['<', '<=', '>', '>='].includes(t.operator)) this.fail(t ?? n, 'loop-shape', `a kernel's loop counts: ${shape}`);
    const end = this.known(this.expr(t.right), t.right, 'where a loop ends');
    const u = n.update;
    const step = u?.type === 'UpdateExpression' ? (u.operator === '++' ? 1 : -1) : u?.type === 'AssignmentExpression' && (u.operator === '+=' || u.operator === '-=') ? this.known(this.expr(u.right), u.right, 'the step') * (u.operator === '+=' ? 1 : -1) : this.fail(u ?? n, 'loop-shape', `a kernel's loop counts: ${shape}`);
    const go = (i: number) => (t.operator === '<' ? i < end : t.operator === '<=' ? i <= end : t.operator === '>' ? i > end : i >= end);
    const at: number[] = [];
    for (let i = start; go(i); i += step) { at.push(i); if (at.length > MAX_TRIPS) this.fail(n, 'long-loop', `this loop runs more than ${MAX_TRIPS} times, and every step becomes code`); }
    this.unroll(n, at.map(i => () => this.scope.vars.set(name, { val: { v: this.k(i) }, mutable: false })));
  }
  unroll(n: Node, steps: (() => unknown)[]): void {
    const l: Loop = { brk: this.F, cont: this.F };
    this.loops.push(l);
    try {
      for (const s of steps) {
        if (this.live === this.F) break;
        this.inner(() => { s(); l.cont = this.F; this.stmt(n.body); this.live = this.op('or', [this.live, l.cont], { ty: 'b' }); });
      }
    } finally { this.loops.pop(); }
    this.live = this.op('or', [this.live, l.brk], { ty: 'b' });
  }

  /** compile a function the scene passed in, applied to these arguments */
  apply(f: Function, args: Val[], path: Path, want?: Ty): V {
    const { r, l } = this.open(f, args, path);
    const saved = this.frame; this.frame = { ret: null, lambda: l, path };
    try {
      const v = this.val(r, l.node);
      if (want && tyOf(v) !== want) { if (tyOf(v) === 'f' && size(want) > 1) return this.splat(v, want); this.fail(l.node.body, 'result', `this returns ${tyOf(v) === 'f' ? 'a number' : tyOf(v) === 'b' ? 'a boolean' : 'a vector of ' + size(tyOf(v))}, and ${want === 'f' ? 'a number' : 'a colour [r, g, b]'} is needed here`); }
      return v;
    } finally { this.frame = saved; }
  }
  /** the same, with the result as it is: possibly a matrix */
  open(f: Function, args: Val[], path: Path): { r: Val; l: Lambda } {
    const l = lambdaOf(f);
    if (!l) throw new Griddled({ code: 'foreign', message: 'this function was not defined in a scene file, so its source cannot be compiled' });
    this.frame = this.frame ?? { ret: null, lambda: l, path };
    const saved = this.frame; this.frame = { ret: null, lambda: l, path };
    try {
      return { r: this.inline(null, l, l.node, args, path, null), l };
    } finally { this.frame = saved; }
  }
}
