// presets.ts — build every preset, render it, and write its thumbnail: node scripts/presets.ts [filter] [--check]
// --check only builds them (no GPU). --part 1/3 does every third one, so that parts can run one after the other
import { mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
import { load, toProblem } from '../src/api/index.ts'; import { nodeEngine, png } from '../src/node.ts';
const filter = process.argv[2]?.startsWith('--') ? '' : (process.argv[2] ?? ''), check = process.argv.includes('--check'), pi = process.argv.indexOf('--part'), [k, n] = pi < 0 ? [1, 1] : process.argv[pi + 1].split('/').map(Number);
const files = readdirSync('presets').filter(f => f.endsWith('.scene.js') && new RegExp(filter).test(f)).filter((_, i) => i % n === k - 1); let bad = 0; mkdirSync('presets/thumbs', { recursive: true });
const e = check ? null : await nodeEngine(); e?.resize(400, 250); const errors: string[] = []; e?.dev.addEventListener('uncapturederror', (x: any) => errors.push(x.error.message.slice(0, 300)));
for (const f of files) {
  const id = f.replace('.scene.js', ''), t0 = performance.now();
  try {
    const d = load(id, readFileSync(`presets/${f}`, 'utf8')).build({}), warn = [...d.problems]; let info = '';
    if (e) {
      await e.load(d); warn.push(...e.problems); e.exposure = 1; e.metered = d.look.exposure !== 'auto'; if (e.metered) e.exposure = d.look.exposure as number; await e.reach(d.show); const t1 = performance.now();
      e.sample(4); if (!e.metered) await e.meter(); e.restart(); const until = performance.now() + 2600; let s = 0; while (s < 256 && (s < 24 || performance.now() < until)) { e.sample(8); await e.idle(); s += 8; }
      const px = await e.pixels(), m = px.reduce((a, b, i) => a + (i % 4 < 3 ? b : 0), 0) / (px.length * 0.75), sd = Math.sqrt(px.reduce((a, b, i) => a + (i % 4 < 3 ? (b - m) ** 2 : 0), 0) / (px.length * 0.75));
      if (errors.length) throw new Error(errors.splice(0)[0]); if (sd < 3 && id !== 'study-white') throw new Error(`the picture is blank (mean ${m.toFixed(0)}, spread ${sd.toFixed(1)})`);
      writeFileSync(`out/${id}.png`, png(e.w, e.h, px)); execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', `out/${id}.png`, '--out', `presets/thumbs/${id}.jpg`], { stdio: 'ignore' }); rmSync(`out/${id}.png`);
      info = `${s} samples, ${((performance.now() - t1) / s).toFixed(0)} ms each`;
    }
    console.log(`ok   ${id.padEnd(22)} ${((performance.now() - t0) / 1000).toFixed(1)} s ${info}${warn.length ? `  ! ${warn.map(w => w.message).join('; ')}` : ''}`);
  } catch (x) { bad++; const p = toProblem(x); console.log(`FAIL ${id.padEnd(22)} ${p.line ? `line ${p.line}:${p.col} ` : ''}${p.message}${p.hint ? ` (${p.hint})` : ''}`); }
}
console.log(`${files.length - bad} of ${files.length} fine`); process.exit(bad ? 1 : 0);
