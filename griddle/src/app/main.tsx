// main.tsx — the workbench: picture and knobs on the left, the scene's text and what the compiler made of it on the right
import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import PRESETS from 'virtual:presets';
import REFERENCE from 'virtual:reference';
import { Stage } from './stage.ts';
import type { Status } from './stage.ts';
import { viridis } from '../render/inspect.ts';
import type { Inspect, InspectReport } from '../render/inspect.ts';
import { makeEditor } from './editor.ts';
import type { Preset } from './types.ts';
import type { Knob, KnobValue } from '../api/scene.ts';
import { locOf } from '../lang/ir.ts';
import './main.css';

// a small range that starts at 0 or above and names no unit is a length, which scenes hold in metres; unit: "" says it is not
const fmt = (k: Knob, v: number) => { const long = k.kind === 'range' && k.unit === undefined && (k.min ?? 0) >= 0 && (k.max ?? v) < 0.5; return k.kind === 'count' ? String(v) : `${+(long ? v * 1000 : v).toPrecision(3)}${long ? ' mm' : k.unit ? ` ${k.unit}` : ''}`; };
function KnobRow({ k, set }: { k: Knob; set: (v: KnobValue) => void }) {
  const id = `knob-${k.name}`, v = k.value;
  return <div class="knob" title={(k as any).about}>
    <label for={id}>{k.name}</label>
    {k.kind === 'range' || k.kind === 'count' ? <>
      <input id={id} type="range" min={k.log ? Math.log(k.min!) : k.min} max={k.log ? Math.log(k.max!) : k.max} step={k.step ?? (k.log ? 0.001 : (k.max! - k.min!) / 400)} value={k.log ? Math.log(v as number) : (v as number)} onInput={e => { const x = +e.currentTarget.value; set(k.log ? Math.exp(x) : x); }} onDblClick={() => set(k.initial)} />
      <output for={id}>{fmt(k, v as number)}</output></>
    : k.kind === 'color' ? <><span class="tones"><input id={id} type="color" value={v as string} onInput={e => set(e.currentTarget.value)} />
        {(k.swatches!.length > 1 || v !== k.initial) && k.swatches!.map(c => <button key={c} class="tone" style={{ background: c }} aria-pressed={c === v} aria-label={`${k.name} ${c}`} title={c === k.initial ? `${c}, as in the scene` : c} onClick={() => set(c)} />)}</span>
      <input class="hex" type="text" spellcheck={false} maxLength={7} aria-label={`${k.name} as #rrggbb`} value={v as string} onInput={e => { const x = e.currentTarget.value.trim(); if (/^#[0-9a-f]{6}$/i.test(x)) set(x.toLowerCase()); }} onBlur={e => { e.currentTarget.value = v as string; }} /></>
    : k.kind === 'toggle' ? <input id={id} type="checkbox" checked={v as boolean} onChange={e => set(e.currentTarget.checked)} />
    : <select id={id} value={v as string} onChange={e => set(e.currentTarget.value)}>{k.options!.map(o => <option>{o}</option>)}</select>}
  </div>;
}
function Gallery({ open, current, close, pick }: { open: boolean; current: string; close: () => void; pick: (p: Preset) => void }) {
  const [q, setQ] = useState(''), box = useRef<HTMLInputElement>(null), ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open) { ref.current!.showModal(); box.current!.focus(); } else ref.current!.close(); }, [open]);
  const hits = PRESETS.filter(p => `${p.name} ${p.group} ${p.about} ${p.source}`.toLowerCase().includes(q.toLowerCase())), groups = [...new Set(PRESETS.map(p => p.group))].filter(g => hits.some(p => p.group === g));
  return <dialog ref={ref} class="gallery" onClose={close} onClick={e => { if (e.target === ref.current) close(); }}>
    <header><h2>Presets</h2><input ref={box} type="search" placeholder={`Search ${PRESETS.length} scenes and their code`} value={q} onInput={e => setQ(e.currentTarget.value)} /><button onClick={close}>Close</button></header>
    <div class="shelves">{groups.map(g => <section><h3>{g}</h3><ul>{hits.filter(p => p.group === g).map(p => <li><button class={p.id === current ? 'card on' : 'card'} onClick={() => { pick(p); close(); }}>{p.thumb ? <img src={`thumbs/${p.id}.jpg`} alt="" loading="lazy" /> : <span class="blank" />}<b>{p.name}</b><small>{p.about}</small></button></li>)}</ul></section>)}{!hits.length && <p class="empty">No scene mentions “{q}”.</p>}</div>
  </dialog>;
}
function Kernels({ stage, loads, go }: { stage: Stage; loads: number; go: (line: number) => void }) {
  const list = useMemo(() => stage.engine?.asm?.programs ?? [], [loads]), [at, setAt] = useState(0), [as, setAs] = useState<'WGSL' | 'IR, as written' | 'IR, optimised'>('WGSL');
  const p = list[Math.min(at, list.length - 1)]; if (!p) return <p class="empty">Nothing has been compiled yet.</p>;
  const g = p.instance.program, lines = as === 'WGSL' ? g.code.lines : (as === 'IR, optimised' ? g.after : g.before).split('\n'), from = new Map(g.code.map.map(m => [m.line, m.v]));
  return <div class="kernels">
    <ul class="list">{list.map((q, i) => <li><button class={q === p ? 'on' : ''} onClick={() => setAt(i)}><b>{q.name}</b><small>{q.kind}, {q.instance.program.stats.kept} ops{q.users.length > 1 ? `, shared by ${q.users.length}` : ''}</small></button></li>)}</ul>
    <div class="code"><p class="sum">{g.stats.built} operations as written, {g.stats.kept} after optimising, {g.stats.hoisted} moved to the CPU because they only depend on the scene's numbers. {g.floats} numbers are data, so changing them does not rebuild the shader. Compiled in {g.stats.ms.toFixed(1)} ms.</p>
      <div class="seg" role="tablist">{(['WGSL', 'IR, as written', 'IR, optimised'] as const).map(n => <button role="tab" aria-selected={n === as} onClick={() => setAs(n)}>{n}</button>)}</div>
      <pre>{lines.map((l, i) => { const v = as === 'WGSL' ? from.get(i) : null, loc: any = v ? locOf(v) : null, line = loc?.line; return <div>{as === 'WGSL' && (line && (!loc.file || String(loc.file).startsWith('scene')) ? <button class="from" title="Show in the scene" onClick={() => go(line)}>{line}</button> : <i class="from" title={line ? `${loc.file}, line ${line}` : undefined}>{line ? String(loc.file).split('.')[0] : ''}</i>)}{l}</div>; })}</pre></div>
  </div>;
}
function Stages({ s, stage }: { s: Status; stage: Stage }) {
  const r = s.report, e = stage.engine, a = e?.asm; if (!r || !a) return <p class="empty">Waiting for the first picture.</p>;
  const rows: [string, string, string][] = [
    ['Read the scene and run it', `${r.build.toFixed(0)} ms`, `${a.programs.length} kernels for ${a.nObjects} solids and ${a.nLights} lamps`],
    ['Build the tracer', r.reused ? 'reused' : `${r.ms.toFixed(0)} ms`, `${a.shader.split('\n').length} lines of WGSL${r.reused ? ': only numbers changed' : ''}`],
    ['Sample costly shapes', e.bakeInfo ? 'done' : 'not needed', e.bakeInfo],
    ['Simulate the liquid', e.run ? `${s.simulated} of ${s.frames} frames` : 'no liquid', e.run ? `${e.run.plan.n} particles, ${e.run.plan.dim.join(' × ')} cells of ${(e.run.plan.h * 1000).toFixed(1)} mm, ${e.run.plan.perFrame} steps a frame; ${r.simulated === 'kept' ? 'kept from before' : 'started afresh'}` : ''],
    ['Trace caustics', e.caustics === 'photons' ? '131 072 photons a sample' : e.caustics === 'path' ? 'by chance' : 'off', e.caustics === 'photons' ? `aimed at ${a.targets.length || 'the liquid'}${a.targets.length ? (a.targets.length > 1 ? ' things' : ' thing') : ''} that bend light` : e.caustics === 'path' ? 'only camera paths that happen to reach a lamp' : 'nothing here bends light, or caustics are "off"'],
    ['Trace the picture', `${s.ms.toFixed(1)} ms a sample`, `${e.w} × ${e.h}, ${s.spp} samples, exposure ${e.exposure.toFixed(2)}`],
  ];
  return <table class="stages"><tbody>{rows.map(([n, v, d]) => <tr><th scope="row">{n}</th><td>{v}</td><td>{d}</td></tr>)}</tbody></table>;
}
function Reference() {
  const [q, setQ] = useState(''), hits = REFERENCE.filter(r => `${r.on} ${r.name} ${r.text}`.toLowerCase().includes(q.toLowerCase())), groups = [...new Set(hits.map(r => r.on))];
  return <div class="ref"><input type="search" placeholder="Search the API" value={q} onInput={e => setQ(e.currentTarget.value)} />{groups.map(g => <section><h3>{g}</h3><dl>{hits.filter(r => r.on === g).map(r => <><dt>{r.name}<span>{r.args}</span></dt><dd>{r.text}</dd></>)}</dl></section>)}</div>;
}
/** what the inspect view shows, and what its colours mean */
function InspectBar({ look, seen, plan, set }: { look: Inspect; seen: InspectReport | null; plan: { lo: number[]; hi: number[]; h: number } | null; set: (o: Inspect) => void }) {
  const k = look.cut ? 'xyz'.indexOf(look.cut.axis) : 0, mid = (i: number) => (plan ? (plan.lo[i] + plan.hi[i]) / 2 : 0), stops = Array.from({ length: 9 }, (_, i) => `rgb(${viridis(i / 8).map(v => Math.round(v * 255)).join(' ')})`).join(', ');
  return <div class="inspect">
    <label>Colour by <select value={look.by} onChange={e => set({ ...look, by: e.currentTarget.value as Inspect['by'] })}><option value="speed">speed</option><option value="distance">distance to the nearest solid</option><option value="age">age</option></select></label>
    <label>Cut <select value={look.cut?.axis ?? ''} onChange={e => { const a = e.currentTarget.value as 'x' | ''; set({ ...look, cut: a ? { axis: a, at: mid('xyz'.indexOf(a)) } : null }); }}><option value="">nowhere</option><option value="x">across x</option><option value="y">across y</option><option value="z">across z</option></select></label>
    {look.cut && plan && <label class="grow"><input type="range" aria-label="Where to cut" min={plan.lo[k]} max={plan.hi[k]} step={plan.h / 4} value={look.cut.at} onInput={e => set({ ...look, cut: { ...look.cut!, at: +e.currentTarget.value } })} /><output>{(look.cut.at * 1000).toFixed(1)} mm</output></label>}
    <label class="check"><input type="checkbox" checked={!!look.surface} onChange={e => set({ ...look, surface: e.currentTarget.checked })} />Surface</label>
    {seen && <div class="scale"><i style={{ background: `linear-gradient(90deg, ${stops})` }} /><p>{seen.legend.map(l => <span>{l[1]}</span>)}</p></div>}
    {seen && <output>{seen.drawn.toLocaleString('en')} particles{seen.inside ? <b>, {seen.inside.toLocaleString('en')} inside solids</b> : ', none inside solids'}</output>}
  </div>;
}
const TABS = ['Scene', 'Kernels', 'Stages', 'Reference'] as const;
function App() {
  const canvas = useRef<HTMLCanvasElement>(null), host = useRef<HTMLDivElement>(null), stage = useRef<Stage>(null!), editor = useRef<ReturnType<typeof makeEditor>>(null!), probs = useRef<Status['problems']>([]);
  const [s, setS] = useState<Status | null>(null), [tab, setTab] = useState<(typeof TABS)[number]>('Scene'), [gallery, setGallery] = useState(false), [current, setCurrent] = useState(''), [playing, setPlaying] = useState(false), [view, setView] = useState(0), [denoise, setDenoise] = useState(true), [look, setLook] = useState<Inspect>({ by: 'speed', cut: null, surface: false });
  const pick = (p: Preset) => { setCurrent(p.id); editor.current.set(p.source); stage.current.playing = false; setPlaying(false); stage.current.open(p.source, true); history.replaceState(null, '', `#${p.id}`); };
  useEffect(() => {
    const st = (stage.current = new Stage(canvas.current!, x => { probs.current = x.problems; setS(x); })); let timer = 0;
    editor.current = makeEditor(host.current!, REFERENCE, text => { clearTimeout(timer); timer = window.setTimeout(() => st.open(text), 350); }, () => probs.current);
    pick(PRESETS.find(p => p.id === location.hash.slice(1)) ?? PRESETS.find(p => p.id === 'scene-breakfast') ?? PRESETS[0]); st.start(); (window as any).griddle = st;
  }, []);
  useEffect(() => { editor.current?.lint(); }, [s?.problems]);
  const drag = (e: PointerEvent) => { if (e.buttons) stage.current.orbit(e.movementX, e.movementY, 1, e.shiftKey || e.buttons === 2); };
  const d = s?.data, wet = (s?.frames ?? 0) > 0, p = PRESETS.find(x => x.id === current), go = (line: number) => { setTab('Scene'); requestAnimationFrame(() => editor.current.go(line)); };
  const save = async () => { const a = document.createElement('a'); a.href = URL.createObjectURL(await stage.current.png()); a.download = `${current || 'griddle'}.png`; a.click(); };
  return <main>
    <section class="left">
      <header class="bar"><h1>Griddle</h1><button class="pick" onClick={() => setGallery(true)}><b>{d?.name ?? 'Loading'}</b><small>{p?.group ?? ''}</small></button><span class="grow" />
        <span class={`pill ${s?.state ?? 'starting'}`} role="status">{!s || s.state === 'starting' ? 'Starting the GPU' : s.state === 'compiling' ? 'Compiling' : s.state === 'broken' ? 'Does not run' : view === 4 ? `Inspecting, ${s.ms.toFixed(0)} ms` : `${s.spp} samples, ${s.ms.toFixed(0)} ms each`}</span>
        <select aria-label="What to show" value={view} onChange={e => { const v = +e.currentTarget.value; setView(v); stage.current.view = (v === 4 ? 0 : v) as 0; stage.current.inspect = v === 4 ? look : null; stage.current.show(); }}><option value={0}>Picture</option><option value={1}>Colours</option><option value={2}>Normals</option><option value={3}>Distance</option>{wet && <option value={4}>Inspect the liquid</option>}</select>
        <label class="check"><input type="checkbox" checked={denoise} onChange={e => { setDenoise(e.currentTarget.checked); stage.current.denoise = e.currentTarget.checked; stage.current.show(); }} />Denoise</label>
        <button onClick={() => stage.current.home()}>Reset view</button><button onClick={save}>Save PNG</button></header>
      <div class="view"><canvas ref={canvas} aria-label="The rendered scene. Drag to turn, shift-drag to move, scroll to zoom" onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={drag} onContextMenu={e => e.preventDefault()} onWheel={e => { e.preventDefault(); stage.current.orbit(0, 0, Math.exp(e.deltaY * 0.0012)); }} />
        {s?.state === 'broken' && <div class="veil"><p>{d ? 'This is the last version that ran.' : 'Nothing to show yet.'}</p></div>}</div>
      {wet && view === 4 && <InspectBar look={look} seen={s!.seen} plan={stage.current.engine?.run?.plan ?? null} set={o => { setLook(o); stage.current.inspect = o; stage.current.show(); }} />}
      {wet && <div class="time"><button onClick={() => { const n = !playing; setPlaying(n); stage.current.playing = n; }}>{playing ? 'Pause' : 'Play'}</button>
        <div class="track"><i style={{ width: `${(100 * s!.simulated) / s!.frames}%` }} /><input type="range" aria-label="Time" min={0} max={d!.seconds} step={1 / 24} value={s!.time} onInput={e => stage.current.seek(+e.currentTarget.value)} /></div>
        <output>{s!.time.toFixed(2)} s{s!.simulated < s!.frames && s!.simulated / 24 < s!.time ? `, simulating ${s!.simulated}/${s!.frames}` : ''}</output></div>}
      <div class="knobs">{d?.about && <p class="about">{d.about}</p>}{d?.knobs.map(k => <KnobRow key={k.name} k={k} set={v => stage.current.set(k.name, v)} />)}{!!d?.knobs.length && <button class="quiet" onClick={() => stage.current.reset()}>Reset knobs</button>}{d && !d.knobs.length && <p class="about">This scene has no knobs. Add one with s.range("name", {'{'} min, max, value {'}'}).</p>}</div>
    </section>
    <section class="right">
      <nav role="tablist">{TABS.map(t => <button role="tab" aria-selected={t === tab} onClick={() => setTab(t)}>{t}</button>)}</nav>
      <div class="pane editor" hidden={tab !== 'Scene'}><div ref={host} class="host" />
        {!!s?.problems.length && <ul class="problems">{s.problems.map(q => <li class={q.severity}><button disabled={!q.line} onClick={() => go(q.line!)}><b>{q.severity === 'error' ? 'Error' : 'Warning'}{q.line ? `, line ${q.line}` : ''}</b> {q.message}{q.hint && <small>{q.hint}</small>}</button></li>)}</ul>}</div>
      {tab === 'Kernels' && <div class="pane"><Kernels stage={stage.current} loads={s?.loads ?? 0} go={go} /></div>}
      {tab === 'Stages' && s && <div class="pane"><Stages s={s} stage={stage.current} /></div>}
      {tab === 'Reference' && <div class="pane"><Reference /></div>}
    </section>
    <Gallery open={gallery} current={current} close={() => setGallery(false)} pick={pick} />
  </main>;
}
render(<App />, document.getElementById('app')!);
