// random.ts — numbers that look random and are the same every time
import { pcg3 } from '../lang/ops.ts';
export interface Rng { (): number; in(a: number, b: number): number; pm(a: number): number; angle(): number; pick<T>(xs: T[]): T }
export function rng(seed: number): Rng {
  let i = 0;
  const f = (() => pcg3(seed | 0, i++, 77)[0] / 4294967296) as Rng;
  f.in = (a, b) => a + (b - a) * f(); f.pm = a => a * (2 * f() - 1); f.angle = () => 2 * Math.PI * f(); f.pick = xs => xs[Math.floor(f() * xs.length)];
  return f;
}
