// editor.ts — CodeMirror with the API's own words for completion and the compiler's problems at their lines
import { EditorView, basicSetup } from 'codemirror';
import { javascript, javascriptLanguage } from '@codemirror/lang-javascript';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { linter, lintGutter, forceLinting } from '@codemirror/lint';
import { keymap } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import type { Problem } from '../problem.ts';
import type { Entry } from './types.ts';

const look = HighlightStyle.define([
  { tag: [t.keyword, t.modifier], color: 'var(--syn-key)' }, { tag: [t.string, t.special(t.string)], color: 'var(--syn-str)' }, { tag: [t.number, t.bool], color: 'var(--syn-num)' },
  { tag: t.comment, color: 'var(--dim)', fontStyle: 'italic' }, { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--syn-fn)' }, { tag: t.propertyName, color: 'var(--ink)' }, { tag: [t.operator, t.punctuation], color: 'var(--mid)' },
]);
export function makeEditor(parent: HTMLElement, reference: Entry[], onChange: (text: string) => void, problems: () => Problem[]) {
  let quiet = false;
  const option = (r: Entry) => ({ label: r.name, detail: r.args.length < 60 ? r.args : '(…)', info: r.text || undefined, type: r.args ? 'method' : 'property' });
  const view = new EditorView({
    parent, extensions: [
      basicSetup, javascript(), syntaxHighlighting(look), lintGutter(),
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
