// editor.ts — CodeMirror with the API's own words for completion and the compiler's problems at their lines
import { EditorView, basicSetup } from 'codemirror';
import { javascript, javascriptLanguage } from '@codemirror/lang-javascript';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { linter, lintGutter, forceLinting } from '@codemirror/lint';
import { keymap, Decoration, ViewPlugin, WidgetType } from '@codemirror/view';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import type { Problem } from '../problem.ts';
import type { Entry } from './types.ts';

const look = HighlightStyle.define([
  { tag: [t.keyword, t.modifier], color: 'var(--syn-key)' }, { tag: [t.string, t.special(t.string)], color: 'var(--syn-str)' }, { tag: [t.number, t.bool], color: 'var(--syn-num)' },
  { tag: t.comment, color: 'var(--dim)', fontStyle: 'italic' }, { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--syn-fn)' }, { tag: t.propertyName, color: 'var(--ink)' }, { tag: [t.operator, t.punctuation], color: 'var(--mid)' },
]);
// a small colour picker in front of every "#rrggbb" in the text. It writes into the text, which is where the colour lives
class Tone extends WidgetType {
  color: string; constructor(color: string) { super(); this.color = color; }
  eq(o: Tone) { return o.color === this.color; }
  toDOM(view: EditorView) {
    const i = document.createElement('input'); i.type = 'color'; i.className = 'cm-tone'; i.value = this.color; i.title = 'change this colour'; i.setAttribute('aria-label', `change ${this.color}`);
    i.oninput = () => { const at = view.posAtDOM(i), old = view.state.sliceDoc(at, at + 9); if (/^["']#[0-9a-f]{6}["']$/i.test(old)) view.dispatch({ changes: { from: at + 1, to: at + 8, insert: i.value } }); };
    return i;
  }
  updateDOM(dom: HTMLElement) { (dom as HTMLInputElement).value = this.color; dom.setAttribute('aria-label', `change ${this.color}`); return true; } // the same element, or an open picker would close
  ignoreEvent() { return true; }
}
const tones = ViewPlugin.fromClass(class {
  decorations: DecorationSet; constructor(v: EditorView) { this.decorations = this.find(v); }
  update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged) this.decorations = this.find(u.view); }
  find(v: EditorView) {
    return Decoration.set(v.visibleRanges.flatMap(({ from, to }) => [...v.state.sliceDoc(from, to).matchAll(/["']#[0-9a-f]{6}["']/gi)].map(m => Decoration.widget({ widget: new Tone(m[0].slice(1, 8).toLowerCase()), side: 1 }).range(from + m.index))));
  }
}, { decorations: p => p.decorations });
export function makeEditor(parent: HTMLElement, reference: Entry[], onChange: (text: string) => void, problems: () => Problem[]) {
  let quiet = false;
  const option = (r: Entry) => ({ label: r.name, detail: r.args.length < 60 ? r.args : '(…)', info: r.text || undefined, type: r.args ? 'method' : 'property' });
  const view = new EditorView({
    parent, extensions: [
      basicSetup, javascript(), syntaxHighlighting(look), lintGutter(), tones,
      javascriptLanguage.data.of({ autocomplete: (c: any) => {
        const dot = c.matchBefore(/\.\w*$/); if (dot) return { from: dot.from + 1, options: reference.filter(r => !r.on.startsWith('griddle')).map(option), validFor: /^\w*$/ };
        const w = c.matchBefore(/\w+$/); return w ? { from: w.from, options: reference.filter(r => r.on.startsWith('griddle')).map(option), validFor: /^\w*$/ } : null;
      } }),
      linter(v => problems().filter(p => p.line && p.line <= v.state.doc.lines).map(p => { const l = v.state.doc.line(p.line!), from = Math.min(l.to, l.from + Math.max(0, (p.col ?? 1) - 1)), word = /^[\w$]+/.exec(v.state.sliceDoc(from, l.to)); return { from, to: Math.min(l.to, from + (word?.[0].length ?? 1)), severity: p.severity === 'error' ? 'error' : 'warning', message: p.message + (p.hint ? `\n${p.hint}` : '') } as any; }), { delay: 50 }),
      EditorView.updateListener.of(u => { if (u.docChanged && !quiet) onChange(u.state.doc.toString()); }), keymap.of([{ key: 'Mod-s', run: () => true }]),
    ],
  });
  return {
    view, set(text: string) { quiet = true; view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 }, scrollIntoView: true }); quiet = false; }, text: () => view.state.doc.toString(), lint: () => forceLinting(view),
    go(line: number) { const l = view.state.doc.line(Math.min(line, view.state.doc.lines)); view.dispatch({ selection: { anchor: l.from, head: l.to }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) }); view.focus(); },
  };
}
