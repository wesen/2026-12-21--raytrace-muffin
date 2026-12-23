// post.ts — put a picture and its story on the log: node scripts/post.ts <image.png> "Title" --note "..." [--tags a,b] [--facts "256 samples,800x600"]
// --now "What is being worked on" sets the line at the top of the page, alone or together with a post. It goes to the slop CLI's default login; GRIDDLE_LOG names another store
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'; import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os'; import { join, resolve } from 'node:path'; import { parseArgs } from 'node:util';
const usage = 'node scripts/post.ts <image.png> "Title" --note "..." [--tags a,b] [--facts "256 samples,800x600"] [--now "..."]\nnode scripts/post.ts --now "..."';
const die = (m: string): never => { console.error(m); process.exit(1); };
const verb = (args: string[], input = '') => {
  const r = spawnSync('slop', ['on', process.env.GRIDDLE_LOG ?? 'griddle-log', ...args], { input, encoding: 'utf8', timeout: 60000 });
  if (/connection refused|no such host|i\/o timeout/.test(r.stderr ?? '')) throw new Error('unreachable');
  if (r.status || r.error) die((r.stderr ?? '').split('\n').filter(l => l && !l.includes('slop alias add')).join('\n') || `slop: ${r.error?.message ?? `ended with status ${r.status}`}`);
  return JSON.parse(r.stdout)[0];
};
// The image as JPEG with its size in pixels. A JPEG goes up as it is
const UNSENT = 'out/unsent';
/** posts made while the server did not answer: they go up, oldest first, as soon as it does */
const catchUp = () => { if (!existsSync(UNSENT)) return; for (const f of readdirSync(UNSENT).filter(f => f.endsWith('.json')).sort()) { const { args, jpg } = JSON.parse(readFileSync(join(UNSENT, f), 'utf8')); console.log(`${verb(args, readFileSync(join(UNSENT, jpg)).toString('base64')).id}  kept from before`); rmSync(join(UNSENT, f)); rmSync(join(UNSENT, jpg)); } };
const picture = (file: string) => {
  const src = resolve(file), dir = mkdtempSync(join(tmpdir(), 'griddle-post-'));
  try {
    const size = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'format', src], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), get = (k: string) => size.match(new RegExp(`${k}: (\\S+)`))?.[1] ?? '';
    const w = +get('pixelWidth'), h = +get('pixelHeight'); let jpg = src; if (!w || !h) die(`${file} is not an image that sips can read`);
    if (get('format') !== 'jpeg') { jpg = join(dir, 'post.jpg'); execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', src, '--out', jpg], { stdio: ['ignore', 'ignore', 'pipe'] }); }
    return { w, h, data: readFileSync(jpg) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
};
try {
  const { values: o, positionals: p } = parseArgs({ allowPositionals: true, options: { note: { type: 'string', default: '' }, tags: { type: 'string', multiple: true, default: [] }, facts: { type: 'string', multiple: true, default: [] }, now: { type: 'string' } } });
  if (p.length !== 2 && !(p.length === 0 && o.now !== undefined)) die(usage);
  if (p.length) {
    const { w, h, data } = picture(p[0]);
    const args = ['post', 'add', '--format', 'json', '--note', o.note, ...o.tags.flatMap(t => ['--tags', t]), ...o.facts.flatMap(f => ['--facts', f]), '--w', String(w), '--h', String(h), '--', p[1]];
    try { catchUp(); console.log(`${verb(args, data.toString('base64')).id}  ${w}x${h}, ${(data.length / 1024).toFixed(0)} KiB`); }
    catch (x: any) { if (x.message !== 'unreachable') throw x; mkdirSync(UNSENT, { recursive: true }); const name = String(Date.now()); writeFileSync(join(UNSENT, `${name}.jpg`), data); writeFileSync(join(UNSENT, `${name}.json`), JSON.stringify({ args, jpg: `${name}.jpg` })); die(`the server does not answer: the post waits in ${UNSENT} and goes up with the next one`); }
  }
  if (o.now !== undefined && !p.length) catchUp();
  if (o.now !== undefined) console.log(`now: ${verb(['say', 'now', '--format', 'json', '--', o.now]).now}`);
} catch (x: any) { die(String(x.stderr ?? '').trim() || x.message); }
