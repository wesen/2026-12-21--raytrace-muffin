---
Title: 'Sweep IR: a compiler for the particle and grid physics'
Ticket: GRIDDLE-001
Status: active
Topics:
    - griddle
    - raytracing
    - fluid-simulation
    - compiler
    - workbench
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://griddle/src/sim/physics.ts
      Note: Optional physics
    - Path: repo://griddle/src/sim/surface.ts
      Note: Particles to a distance texture, for films thinner than a cell
    - Path: repo://griddle/src/sweep/ir.ts
      Note: The ops
    - Path: repo://griddle/src/sweep/mpm.ts
      Note: The equations
    - Path: repo://griddle/src/sweep/nest.ts
      Note: Rewrites and passes
    - Path: repo://griddle/src/sweep/range.ts
      Note: Proof of the scales of sums
    - Path: repo://griddle/src/sweep/run.ts
      Note: Cycle, bins and blocks
ExternalSources: []
Summary: 'How the liquid solver is written once as equations and compiled for CPU and GPU: the sweep IR, its rewrites, proven ranges, the storage plan, checks, measurements, and what is only designed.'
LastUpdated: 2026-12-21T16:06:25.060974-05:00
WhatFor: ""
WhenToUse: ""
---

# Sweep IR: a compiler for the particle and grid physics

## Summary

Griddle simulates syrup with particles that exchange momentum through a grid. The first solver was about 120 lines of
hand-written shader code. This document describes its replacement: the same equations, written once in 100 lines of
JavaScript, and a compiler that turns them into shaders.

The compiled solver passes every check that the hand-written one passes. On the reference pour a step takes 127.5 us
instead of 830 us at film frame 26. Raising a time-step limit also removed 40% of the steps. The equations have since
gained forces, heat, viscosity that follows temperature, and surface tension, and none of these needed a new pass.

The sections up to "Decisions" describe what is implemented. "Designed, not built" is kept apart at the end.

## What a step does

The method is MLS-MPM, a material point method. The liquid is a set of particles. A grid of cells is used in each step
and then forgotten. There are about eight particles per cell, and each one interacts with the 27 cells around it.

```
 particles                 grid                particles
 x, v, C, own                                  x, v, C, own
     |                                              ^
     |  add mass, momentum      read velocity       |
     +---------------------> cells --------------->-+
          27 cells each    gravity,    27 cells each
                           walls
```

- `x` is a particle's position, `v` its velocity.
- `C` is a 3 x 3 matrix: how velocity changes around it.
- `own` is the particle's memory of how compressed it is.

Adding to cells is called **scatter**, reading from them **gather**. Both visit 27 cells, but they cost very different
amounts. In a scatter, many particles add to the same cell at once, so each addition must be atomic. We measured about
35 ns per particle for scatter and 3.3 ns for gather. Nine tenths of a step went into the two scatters.

The fix is known: sort particles into bins, add in fast memory that belongs to one bin, and write each cell once. Doing
this by hand makes the shader long and ties the equations to one storage plan. That is the reason for a compiler.

## Two IRs, one inside the other

An intermediate representation (IR) is the form a program has inside a compiler. Griddle already had one, **GK**, for
arithmetic at one point: a shape's distance, a color, a viscosity. It lives in `src/lang`.

GK cannot say "every particle adds to its 27 cells". Shader text can, but only as loops and atomics, from which nobody
can recover that the order of the additions was free. The **sweep IR** (SW, `src/sweep/ir.ts`) says exactly this. Its
values are whole fields: one value per particle, or one per cell.

```
  equations in JavaScript       src/sweep/mpm.ts
            |
            |  front.ts: run once, record each op
            v
  SW graph: whole fields        src/sweep/ir.ts
     each op holds a GK body    src/lang/ir.ts
            |
            |  range.ts: how large can each field get?
            |  nest.ts:  merge, rotate, stage
            v
  nests: passes with loops      nest.ts, scalar.ts
            |
       +----+-----------+
       v                v
    cpu.ts           wgsl.ts  <-- schedule
  JavaScript          shaders
                        |
                      run.ts: sorts, blocks, dispatches
```

| op | reads | makes | meaning |
|---|---|---|---|
| `scatter` | particles | cells | every particle adds to its 27 cells |
| `gather` | anything | particles | every particle sums over its 27 cells |
| `each` | particles | particles | one particle at a time |
| `cells` | cells | cells | one cell at a time, neighbours allowed |
| `plus` | two sums | cells | add two scatters |
| `reduce` | a field | one number | largest or total; no target supports it yet |

Neither IR knows the other's ops. A body is an ordinary GK function, so everything GK can do (sharing, constant
folding, derivatives, bounds) works inside a sweep.

## Writing a step

This is how velocity gets from the grid to a particle, and how a particle moves (`MPM_SOURCE` in `src/sweep/mpm.ts`):

```js
const mean = gather({ vel },
  ({ vel, w }) => w * vel, "mean");
const v = each({ mean }, ({ mean }) =>
  mean * min(1, top / max(length(mean), 1e-9)), "v");
const x = each({ x: s.x, v }, ({ x, v }) =>
  clamp(x + v * (dt / h), 3, dim - 3), "x");
```

`w` is the weight of the cell for this particle and `d` the vector from the particle to the cell. The compiler provides
both. Vectors use ordinary operators, as in scene files. Numbers from outside, such as `dt`, are stored as data and not
in the shader's text, so a change of `dt` does not recompile anything.

Nothing here says which pass this runs in, where `vel` is stored, or which bins exist.

## The step as a graph

`front.ts` runs the step function once. Each call records an op and returns a handle. The result, shortened:

```
%7  = scatter mass    (x)
%8  = gather  seen    (x, mass, wall)
%9  = each    J       (seen, own)
%11 = scatter moving  (x, v, C)
%12 = scatter pushed  (x, C, J, thick)
%13 = plus    flow    (%11, %12)
%15 = cells   vel     (mass, flow, solid, normal)
%16 = gather  mean    (x, vel)
%17 = gather  C       (x, vel)
%20 = each    x       (x, v)
out x, v, C, own
```

To see it for real, print `mpm(q).before` and `lower(sweep).text`.

## Three rewrites

All three are in `src/sweep/nest.ts`, and each can be switched off. The CPU test runs four combinations and gets the
same answer to 1.8e-10 cells from all of them.

**Merge.** `moving` and `pushed` are added together. A sum has no order, so `moving` can wait until `pushed` is known,
and one scatter adds both. This saves a walk over 27 cells.

**Rotate.** The first pass of a step scatters mass. It needs only the new position, which the last pass of the previous
step has just computed. So the last pass scatters the mass for the next step, and two loops over particles become one:

```
before:  [mass] [flow] [grid] [back]  [mass] [flow] ...
after:   [mass] [flow] [grid] [back + mass] [flow] ...
```

This does not change the algorithm. An earlier plan was to use a density that is one step old, which would have. It was
not needed.

**Stage.** An op that reads a finished scatter must wait until every particle has added to it. Between two such waits,
all particle work shares one pass and all cell work another. Each op runs as late as its readers allow, so that small
ops join a pass that exists. New state is written only in the last stage, because earlier passes still read the old.

The result is three passes per step. The hand-written solver had five.

```
1  particles   flow            reads mass, wall
2  cells       slow, vel       reads mass, flow
3  particles   x, v, C, own    reads vel
               + mass for the next step
```

One hazard remains. A particle that is born at step t + 1 was not there at step t to scatter its mass. A small extra
pass does this for newborn particles only (`directShader`). A test fails when that pass is removed.

## From a pass to loops

`w` is a product, `wx * wy * wz`. So a sum over 27 cells can be split into three nested sums:

```
sum(wx*wy*wz * vel)
  = sum_z wz * ( sum_y wy * ( sum_x wx * vel ) )
```

`scalar.ts` writes each body as a polynomial in the values that change per loop, and places every factor in the
outermost loop it allows. The last pass needs 12 sums (3 for `mean`, 9 for `C`). It ends up with 6 running sums along
x, 9 along y and 12 along z. The hand-written shader could do this too, but it would have to be redone after each change
of the equations.

## How large can a sum get?

Sums on the GPU are integers. Integer additions give the same result in any order, so two runs give the same bits. An
integer can overflow, though, so each sum needs a scale: how many bits stand for the part after the point.

`range.ts` proves the scale. The state declares a range for each field, and each op passes ranges on. Two facts help,
and neither is visible in shader text:

- The 27 weights of a particle add up to 1. So a gathered `w * e` stays in the range of `e`.
- A cell's sum of `w * e` is at most its fullness times the largest `|e|`. Fullness is the sum of `w`.

Both hold only if a body is proportional to `w`, and the compiler checks that. It also checks that a step keeps every
state field within its declared range. What it cannot prove is how full a cell gets. It assumes at most 16 particles'
weight, where 8 is normal. The solver counts every breach, and each film frame asks for the count. A run that cannot be
trusted then says so in `LiquidRun.trouble` and on the console, and `read()` throws.

```
bits = floor(log2((2^31 - 1) / (16 * largest |e|)))
```

On the pour, mass gets 24 bits and momentum 19, or 17 with surface tension.

## The GPU target

`wgsl.ts` turns nests into shaders, and `run.ts` runs them. A **schedule** holds the decisions that change speed but not
meaning:

```ts
{ refresh: 8, margin: 1, read: 'cache',
  group: 128, unroll: 2, fix: {} }
```

**Blocks.** The grid is divided into blocks of 4 x 4 x 4 cells. A block gets a slot in a pool when liquid first comes
near it, and only blocks near the liquid are visited. On the pour that is about 1% of the domain.

**Bins.** Every 8 steps, particles are sorted by block. One workgroup then handles one block. It copies the 8 x 8 x 8
cells around the block into its own memory, adds there, and writes each cell back once.

```
  8 cells = 1 + 1 +   4   + 1 + 1
            |   |     |
            |   |     the block
            |   the kernel's reach
            drift until the next sort
```

The drift is derived, not guessed. No particle may move more than 0.12 cells in a step, and 8 steps x 0.12 = 0.96, which
fits in one cell. If a contribution ever falls outside, it is counted and reported in the same way.

A cycle of 8 steps, in pseudocode (`Sim.cycle`):

```
count particles per block, give each block a range
move particles into their ranges
list blocks within reach; give new ones a slot
fill constant fields (wall, normal) in new blocks
scatter mass
repeat 8 times:
    for each bin:    flow
    for each block:  velocity; clear the sums
    for each bin:    x, v, C, own; mass for next step
```

The grid pass uses plain memory where the particle passes use atomics. This is safe because one invocation owns each
cell and no other pass runs at that time. It made that pass about 1.4 to 1.6 times faster.

## The CPU target

`cpu.ts` prints the same nests as JavaScript in double precision. It is slow, but it separates two questions. If the
CPU version is wrong, the rewrites are wrong. If only the GPU version is wrong, storage or rounding is.

## Optional physics

A caller passes a `Physics` object (`src/sim/physics.ts`) to `plan`, or as the field `physics` of the liquid:

```ts
{ force: (p, v) => [x, y, z],     // m/s^2
  tension: 0.072,                 // N/m
  heat: { start: 330, air: 295, solid: 300,
          toAir: 15, toSolid: 300 } }
```

With heat, a viscosity `T => ...` follows the temperature of each particle. These functions are ordinary lambdas from a
scene file, compiled into the pass that needs them. What is left out is not in the shaders. A function that could become
infinite is refused, because no time step would be safe.

Three details are easy to get wrong, and all were at first:

- Heat loss per area must not depend on cell size. The conversion uses the integral of how open a particle's
  surroundings are, 0.28377 cells. The kernel is passed twice, onto the grid and back.
- Temperature is stored as a difference from the start. A step changes it by about 1e-5 K, which a 32-bit float near
  340 cannot hold.
- Surface tension acts along a blurred surface. Half of it lies outside the liquid, where no particle carries stress, so
  the stress inside is doubled.

## The surface

The renderer reads a texture of distances to the liquid. `src/sim/surface.ts` builds it for the frame being shown. Its
passes are hand-written shaders and do not go through the sweep IR.

Syrup on a pancake is about 1 mm thick, half a solver cell. A column of such a film holds only a few particles. The first
surface measured the distance to the mean of nearby particles, minus a radius. That drew a film of 0.5 cells as 0.99
cells, with lumps and torn edges. Four ideas replace it.

**Shape.** Each particle is drawn as an ellipsoid (after Yu and Turk 2013). The spread of its neighbours decides the
shape: narrow across a sheet, up to about three times as wide along it. So noise is averaged along the sheet, not
across it.

**Solids count as full.** The ellipsoids add up to a fullness between 0 and 1. If only liquid counted, a film would be a
thin bump that never reaches 1. With the solid under it counted as full, the film is one step from full to empty:

```
        fullness
 1  ____________
    solid | film\         the step's profile is known,
          |      \        so its inverse turns a fullness
 0        |       \____   into a distance
```

This is exact for a flat film of any thickness. The surface may then lie inside a solid, which is harmless because the
tracer lets solids win.

**Sheets close up to walls.** The grid keeps liquid that runs down a wall up to a cell away from it, and no force pulls
it closer. A thin sheet that lies along a solid, at most 1.25 cells away, is moved onto it by the empty distance. Its
volume stays the same.

**Threads stay whole.** A thread can be too thin for the texture. Its particles look up how full their own place is, and
count for more where that is below 0.7.

```
moments   each particle adds mass, mean, spread
          to a coarse grid
shape     ... reads them back: an ellipsoid
solid     distance to solids (once per block)
cling     thin sheets move onto a near wall
splat     ellipsoids -> fullness
sense     too little at my centre? count more
more      splat that extra part
field     fullness + solid -> distance
spread    x, y, z: distances further out
store     into the texture
```

Only blocks that hold an ellipsoid, or lie within two blocks of a surface, are visited. The texture is the same, bit for
bit, as when every block is.

The solver's own noise remains. Liquid that has landed on the plate lies loose: at frame 62 of
`scene-breakfast` the drawn liquid takes up 2.8 times the volume that its particles stand for. The old surface gave 2.9.
The puddle there still looks lumpy, and that has to be solved in the solver.

## How we know that it is right

| question | check | result |
|---|---|---|
| are the rewrites right? | CPU target against `reference.ts` | 1.8e-10 cells after 150 steps |
| is the GPU right? | GPU against `reference.ts` | at most 7.5e-5 cells |
| is it repeatable? | two runs, and other group sizes | equal bits |
| are births right? | GPU against unfused CPU | 5.3e-5 cells |
| does the speed limit hold? | both targets at the limit | 3.0e-5 cells apart |
| is it physics? | 7 checks: fall, rest, film, stream, ... | 7 of 7 |
| are the options physics? | 5 checks against formulas | 5 of 5 |
| is the sparse surface right? | against a dense build | no number differs |
| are films right? | 0.25, 0.5 and 1 cells on a floor | drawn as 0.29, 0.50, 1.05; no holes |
| are drops right? | radius 3.9 and 6.9 cells | volume 1.025 and 1.024 |
| do sheets close up? | 0.5 cells thick, 0.8 off a floor | on the floor, 0.54 thick |

The options, measured against theory (1 is perfect):

| effect | ratio | accepted |
|---|---|---|
| film speed at 300, 308, 318 K | 1.097, 1.056, 0.991 | 0.8 to 1.2 |
| heat lost to air, 2 and 1.5 mm cells | 0.948, 0.986 | 0.85 to 1.15 |
| heat lost to walls | 0.872, 0.881 | 0.85 to 1.15 |
| frequency of an oscillating drop | 0.930, 0.940 | 0.85 to 1.15 |

## How fast it is

GPU timestamps, with both solvers run in turn in one process, on `out/b.scene.js` (147 x 96 x 147 cells):

| film frame | live particles | by hand | compiled | ratio |
|---|---|---|---|---|
| 8 | 3,729 | 341 us | 91 us | 3.7 |
| 26 | 11,617 | 830 us | 127.5 us | 6.5 |

Below about 1,500 particles there is no gain: by wall clock, the compiled solver ran at 0.8 to 1.0 times the speed of
the old one in most runs. The table is per step. The longer time step saves another 40% of the steps.

The optional physics costs little (frame 40, 17,530 particles, 135.5 us without it): a force 0%, surface tension 8%,
heat with viscosity 18%, all of them 21%.

Building the surface, once per shown frame. Both versions visit only blocks near the liquid. Medians of 20 builds each,
in turns, from two runs with nothing else on the GPU:

| scene | first surface | now |
|---|---|---|
| `scene-breakfast`, frame 62 | 17.9, 17.6 ms | 12.2, 11.5 ms |
| `liquid-dam`, frame 20 | 18.1, 17.8 ms | 10.1, 9.2 ms |
| `liquid-syrup`, frame 30 | 5.6, 6.5 ms | 3.2, 3.4 ms |
| `liquid-drop`, frame 12 | 10.3, 10.3 ms | 10.6, 10.5 ms |

## Decisions

**1. A second IR instead of more ops in GK.** GK is about one point and is used by the renderer on every ray. Loops and
storage would complicate all of its passes. The cost is two IRs to learn.

**2. Integer sums.** Floating-point atomics are not part of WGSL, and float sums depend on order. Integers give equal bits
in each run, so tests can be strict. The cost is that a scale must be chosen, which `range.ts` does.

**3. Keep the hand-written solver.** It is an independent second opinion, and `LiquidRun.create(..., 'hand')` still runs
it. The cost is that a change to the basic equations must be made twice. It does not support the optional physics.

**4. Private copy, 128 invocations, two loops written out.** Chosen by measurement on saved states of the pour. The
alternatives were slower: direct reads (0.86 to 0.97 times the speed), 256 invocations (299 us against 217 at frame 60),
other unrolling (193 us against 174).

**5. A pressure wave may cross 0.5 cells per step.** It was 0.3. All seven checks pass up to 0.5. The film check fails
from 0.75.

**6. Equal bits are required only where the arithmetic text is equal.** Compilers round `a * b + c` differently when the
text differs. Between such versions, tests ask for closeness to the reference instead.

**7. Move hanging sheets instead of filling the space behind them.** Filling would add volume where the drawn liquid is
already too large. The cost is that a sheet's edge can tear where one part is in reach of the wall and the next is not.

**8. Spreads are summed on a grid of 1.41 cells, not 1.7.** The wider grid is slightly smoother (0.041 against 0.047
cells of roughness on a film of 0.5 cells) but took up to 28% longer. Linked lists of neighbours were slower than either.

## Designed, not built

None of this exists yet. The order is by expected benefit.

- **Implicit viscosity.** The time step now shrinks with viscosity. `liquid-cooling` needs 1872 steps per film frame
  because of this, against 629 for the pour. Solving viscosity on the grid would need a few sweeps over cells per step.
  `cells` can already describe them, but the GPU target cannot yet read neighbours of a field that changes.
- **A better wall.** A thin film slips by -0.44 to +0.15 cells, depending on where the wall lies in a cell.
- **Slivers of air under thick film.** On the top pancake, 9.6% of the syrup has air under it (79% with the first
  surface). A pass after `field` could close them.
- **Denser puddles.** Liquid that lands should close its gaps. See "The surface".
- **The surface through the IR.** `moments` and `splat` are scatters, and `field` is a cell pass. `spread` needs neighbours
  of a field that changes.
- **Pools for memory.** The solver visits few blocks, but its buffers are sized for all of them, and so are the
  surface's (295 MB of buffers and 71 MB of texture on `scene-breakfast`). A pool would allow finer cells. All seven
  liquid presets fit today at 1.5 times the solver's resolution.
- **`reduce`.** The op exists in the IR. No target supports it.
- **Values kept per particle between passes.** A gather that is read in a later pass is refused with an error.
- **16-bit floats, and soaking into a solid.** Neither was tried.

## Where to start reading

| file | what it holds |
|---|---|
| `src/sweep/mpm.ts` | the equations: read this first |
| `src/sweep/ir.ts` | the ops, 37 lines |
| `src/sweep/front.ts` | JavaScript to graph |
| `src/sweep/nest.ts` | rewrites, stages, passes |
| `src/sweep/scalar.ts` | sums split by loop |
| `src/sweep/range.ts` | proof of the scales |
| `src/sweep/emit.ts` | prints one nest for either target |
| `src/sweep/wgsl.ts`, `run.ts` | shaders and storage, dispatches |
| `src/sweep/cpu.ts` | the CPU target |
| `src/sim/compiled.ts`, `hand.ts` | the two solvers behind one interface |
| `src/sim/run.ts` | `plan` (sizes, time step) and `LiquidRun` |
| `src/sim/physics.ts`, `surface.ts` | options, the distance texture |

A first exercise: add a term to `step`, for example air drag as an `each` on `v`. Then run, in `griddle/`:

```
node --test test/sweep.test.ts
node --test test/liquid.test.ts
node scripts/sweep-compare.ts out/b.scene.js 26
```

The first command should now fail, because `reference.ts` lacks the term. Add it there too, and compare again. Run GPU
tests one file at a time: three at once made the hand solver's tests fail.

The history, with failures and dropped variants, is in the diary `diary/01-diary-of-the-sweep-ir-compiler.md`.
