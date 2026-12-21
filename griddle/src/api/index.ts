// index.ts — everything a scene file can import from "griddle"
import { FIELD, units } from '../lang/builtins.ts';
import { chart } from './chart.ts';
import { runModule } from '../lang/instrument.ts';
import { Griddled } from '../problem.ts';
import type { Problem } from '../problem.ts';
import { curve, group, shape } from './shape.ts';
import { matter } from './matter.ts';
import { light } from './light.ts';
import { liquid } from './liquid.ts';
import { around, asset, pile, row, scatter, scene } from './scene.ts';
import type { KnobValue, SceneData, SceneDef } from './scene.ts';
import { rng } from './random.ts';
import { settlePile } from './settle.ts';
import { bare, flow, pieces } from './drench.ts';
import { PANTRY_SOURCE } from './pantry.ts';
import { PATTERNS_SOURCE } from './patterns.ts';

export const GRIDDLE = { ...FIELD, ...units, chart, shape, group, curve, matter, light, liquid, scene, pile, scatter, row, around, asset, rng, settlePile, bare, flow, pieces };
let patterns: Record<string, unknown> | null = null;
/** functions of a point for colour, roughness and relief */
export const PATTERNS = (): Record<string, unknown> => (patterns ??= runModule('patterns.scene.js', PATTERNS_SOURCE, { griddle: GRIDDLE }));
let pantry: Record<string, unknown> | null = null;
/** ready-made food, dishes and matter, themselves a scene module */
export const PANTRY = (): Record<string, unknown> => (pantry ??= runModule('pantry.scene.js', PANTRY_SOURCE, { griddle: GRIDDLE, 'griddle/patterns': PATTERNS() } as any));

export function load(name: string, source: string): SceneDef {
  const m = runModule(`${name}.scene.js`, source, { griddle: GRIDDLE, get 'griddle/patterns'() { return PATTERNS() as any; }, get 'griddle/pantry'() { return PANTRY() as any; } } as any);
  if (!m.default || typeof m.default.build !== 'function') throw new Griddled({ code: 'no-scene', message: 'this file does not export a scene', hint: 'export default scene("breakfast", s => { … })' });
  return m.default;
}
/** any thrown thing as a Problem at a line of the scene file */
export function toProblem(e: any): Problem {
  if (e instanceof Griddled) return e.problem;
  if (e?.name === 'SyntaxError' && e.loc) return { code: 'syntax', severity: 'error', message: e.message.replace(/ \(\d+:\d+\)$/, ''), line: e.loc.line, col: e.loc.column + 1 };
  const m = /\.scene\.js:(\d+):(\d+)/.exec(e?.stack ?? '');
  return { code: 'thrown', severity: 'error', message: `${e?.name ?? 'Error'}: ${e?.message ?? e}`, line: m ? +m[1] - 2 : undefined, col: m ? +m[2] : undefined };
}
export type { KnobValue, SceneData, SceneDef };
