// build.mjs — bundle the workbench into dist/. --serve also serves it and rebuilds when a file changes.
import * as esbuild from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';

/** the reference panel and the editor's completions come from the comments in src/api, so they cannot fall behind the code */
export function reference() {
  const out = [];
  for (const [file, on] of [['scene', 'scene'], ['shape', 'shape'], ['matter', 'matter'], ['light', 'light'], ['liquid', 'liquid'], ['chart', 'griddle']]) {
    const src = readFileSync(`src/api/${file}.ts`, 'utf8'); let cls = '';
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const c = /^export class (\w+)/.exec(lines[i]); if (c) cls = c[1]; if (/^}/.test(lines[i])) cls = '';
      const m = /^  (?:get )?([a-z]\w*)(?:<[^>]*>)?(\(.*?\))?: ([\w<>[\]| ]+) \{/.exec(lines[i]); const f = /^export (?:const|function) (\w+)(?:<.*?>)?(?: = )?(\(.*?\))/.exec(lines[i]);
      const doc = []; for (let j = i - 1; j >= 0 && /^\s*(\/\*\*|\*)/.test(lines[j]) && !/\*\/\s*\S/.test(lines[j]) && !(doc.length && /\*\/\s*$/.test(lines[j])); j--) doc.unshift(lines[j].replace(/^\s*(\/\*\*|\*\/|\*)\s?/, '').replace(/\*\/\s*$/, '').trim());
      const text = doc.join(' '); if (/@internal/.test(text) || /@internal/.test(lines[i])) continue;
      if (cls && m && !m[1].startsWith('_') && m[1] !== 'constructor') out.push({ on: { JetImpl: 'a jet', LiquidImpl: 'liquid', LightImpl: 'light', MatterImpl: 'matter', ShapeImpl: 'shape', GroupImpl: 'group', CameraBuilder: 'camera', SceneBuilder: 'scene' }[cls] ?? on, name: m[1], args: m[2] ?? '', text });
      else if (!cls && f && text) out.push({ on: 'griddle', name: f[1], args: f[2], text });
    }
    if (file === 'scene') { cls = ''; let inside = '', said = ''; for (const l of lines) { const c = /^class CameraBuilder/.exec(l); if (c) inside = 'camera'; if (/^}/.test(l)) inside = ''; const m = /^  (\w+)(\(.*?\)): this/.exec(l); if (inside && m) out.push({ on: 'camera', name: m[1], args: m[2], text: said }); said = /^  \/\*\* (.*) \*\/$/.exec(l)?.[1] ?? ''; } }
  }
  // what shape.… and light.… start from: the entries of one object, each with its comment above it
  for (const file of ['shape', 'light']) for (const m of readFileSync(`src/api/${file}.ts`, 'utf8').split(`export const ${file} = guard({`)[1].split(`\n}, '${file}')`)[0].matchAll(/(?:\/\*\* (.*?) \*\/\n)?  (\w+): (\(.*?\))(?:: [\w[\]]+)? =>/g)) out.push({ on: `${file}.…`, name: m[2], args: m[3], text: m[1] ?? '' });
  // the two modules written as scenes: what each thing is, and what it can be told
  for (const file of ['pantry', 'patterns']) {
    const src = readFileSync(`src/api/${file}.ts`, 'utf8');
    for (const m of src.matchAll(/(?:\/\*\* ((?:(?!\*\/)[^])*?) \*\/\n)?export const (\w+) = ([^\n]*(?:\n(?!export|\/\/|\/\*\*|`)[^\n]*)*)/g)) {
      const [, doc, name, body] = m; if (name.endsWith('_SOURCE')) continue;
      const kind = /^(matter|asset)\(/.exec(body)?.[1] ?? 'function', about = /about: "([^"]*)"/.exec(body)?.[1];
      const args = kind === 'asset' ? `(${/\}?,?\s*(\{[^{}]*\})\)\s*;?\s*$/.exec(body)?.[1] ?? '{ … }'})` : kind === 'function' ? /^(\(.*?\)|\w+) =>/.exec(body)?.[1] ?? '' : '';
      out.push({ on: `griddle/${file}`, name, args, text: doc?.replace(/\n \* ?/g, ' ') ?? about ?? (kind === 'matter' ? 'Matter.' : '') });
    }
  }
  const seen = new Set(); return out.filter(r => { const k = `${r.on}.${r.name}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
export const presets = () => readdirSync('presets').filter(f => f.endsWith('.scene.js')).sort().map(f => {
  const source = readFileSync(`presets/${f}`, 'utf8'), head = /^\/\/ ([^:]+): (.+)$/m.exec(source), name = /scene\("([^"]+)"/.exec(source);
  return { id: f.replace('.scene.js', ''), group: head?.[1] ?? 'Other', about: head?.[2] ?? '', name: name?.[1] ?? f, source: source.replace(/^\/\/ [^:]+: .+\n/, ''), thumb: existsSync(`presets/thumbs/${f.replace('.scene.js', '.jpg')}`) };
});
const data = { name: 'data', setup(b) { b.onResolve({ filter: /^virtual:/ }, a => ({ path: a.path, namespace: 'data' })); b.onLoad({ filter: /.*/, namespace: 'data' }, a => ({ contents: JSON.stringify(a.path === 'virtual:presets' ? presets() : reference()), loader: 'json', watchDirs: ['presets', 'src/api'].map(d => `${process.cwd()}/${d}`) })); } };

if (process.argv[1]?.endsWith('build.mjs')) {
  mkdirSync('dist', { recursive: true }); cpSync('index.html', 'dist/index.html'); if (existsSync('presets/thumbs')) cpSync('presets/thumbs', 'dist/thumbs', { recursive: true });
  const options = { entryPoints: { main: 'src/app/main.tsx' }, bundle: true, format: 'esm', target: 'es2024', outdir: 'dist', jsx: 'automatic', jsxImportSource: 'preact', plugins: [data], logLevel: 'info', minify: !process.argv.includes('--serve'), sourcemap: true };
  if (process.argv.includes('--serve')) { const ctx = await esbuild.context(options); await ctx.watch(); const { port } = await ctx.serve({ servedir: 'dist', port: +(process.env.PORT ?? 8137), host: '127.0.0.1' }); console.log(`http://127.0.0.1:${port}/`); }
  else await esbuild.build(options);
}
