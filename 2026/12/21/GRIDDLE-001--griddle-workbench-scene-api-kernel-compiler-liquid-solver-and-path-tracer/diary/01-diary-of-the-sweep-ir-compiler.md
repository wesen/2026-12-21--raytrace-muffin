---
Title: Diary of the sweep IR compiler
Ticket: GRIDDLE-001
Status: active
Topics:
    - griddle
    - raytracing
    - fluid-simulation
    - compiler
    - workbench
DocType: diary
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://griddle/scripts/sweep-compare.ts
      Note: Timing of both solvers
    - Path: repo://griddle/test/liquid-physics.test.ts
      Note: Optional physics against theory
    - Path: repo://griddle/test/sweep.test.ts
      Note: Compiler against reference
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-21T16:06:24.986782-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary of the sweep IR compiler

This diary covers one strand of GRIDDLE-001: the custom intermediate representation (IR) and compiler for the liquid
solver. A coordinator session builds the renderer, workbench and presets in parallel and keeps its own diary. Work here
is done by a forked agent of that session.

## Step 1: Take over a solver that passes, and find out what it costs

The hand-written solver had just passed its physics checks, so it can serve as the reference that a compiler must match.
Before designing anything I reran those checks and measured where a step spends its time, because a compiler design that
answers a guessed cost is likely to optimise the wrong thing.

The measurement was clear. About nine tenths of a step goes into the two passes that add particles onto the grid with
atomic operations. The pass that reads the grid back has the same 27-cell footprint and costs a tenth as much.

### Prompt Context
**User prompt (verbatim):** "ok, once it passes and you think we're ready, launch a subagent to design and implement the IR compiler in the same way we approach it currently, maybe also extend whatever we are doing now, basically squeeze quality and speed out of every ounce we have, and custom IRs allow us to lower with a lot of additional information that would otherwise get lost"

**User prompt (verbatim, second):** "make some crazy caustics / don't skimp on raytracing algorithms or sim algorithms or anything. especially if we can squeeze performance out of the compiler / custom IR / AST transformation technique."

**User prompt (verbatim, third):** "btw commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill). btw."

**Assistant interpretation:** Build a second IR for whole-grid and whole-particle passes, nested over the existing kernel
IR (GK), generate the solver from it, and use what the IR knows to make it faster and better.
**Inferred user intent:** Speed and quality that a pile of shader text cannot reach, with the compiler as the means.
**Commit (code):** see Step 2 (baseline files were first committed by the coordinator).

### What I did
- Reran `node --test test/liquid.test.ts`: 7 of 7 pass in 21 s.
- Wrote `griddle/scripts/sweep-dev.ts` (a device with nanosecond timestamps) and `scripts/sweep-profile.ts`.
- Profiled `out/b.scene.js` (syrup over four pancakes, 147 x 85 x 147 cells of 2.2 mm, 984 steps per film frame).

### Why
- `timestamp-query` gives time per pass on the GPU. Wall-clock time also contains the coordinator's rendering.

### What worked
- Medians over 96 steps, microseconds per pass:

| pass | frame 8 (3,506 particles) | frame 26 (11,394) |
|---|---|---|
| splat (mass, momentum) | 165.4 | 395.5 |
| push (pressure, viscosity) | 138.9 | 341.3 |
| grid | 24.5 | 32.5 |
| gather | 14.0 | 37.8 |
| mark + collect, every 16 steps | 34.6 | 173.6 |
| tick | 4.1 | 4.2 |
| **per step** | **349** | **822** |

### What didn't work
- The first profile run died with exit code 139 (segmentation fault) and no message. The Dawn instance returned by
  `create()` was a local variable of `device()`. Moving it to module level, as `src/node.ts` does, fixed it, so the
  probable cause is that the instance was garbage-collected while its device was in use.

### What I learned
- Scatter costs about 35 ns per particle and gather 3.3 ns, for the same 27 cells. The arithmetic is similar; the
  difference is 189 atomic additions per particle (27 cells, 7 channels in two passes).

### What was tricky to build
- Metal reports timestamps at pass boundaries only, so every dispatch needs a compute pass of its own. That adds a few
  microseconds per pass: compare variants with each other, not with wall-clock time.

### What warrants a second pair of eyes
- Timestamps were taken while other GPU work may have been running. Medians reduce that but do not remove it.

### What should be done in the future
- Compare scatter strategies on real particle states before choosing schedules (Step 2).

### Code review instructions
- Start at `griddle/scripts/sweep-dev.ts` (`profile`), then run
  `node scripts/sweep-profile.ts out/b.scene.js 8 26` in `griddle/`.

### Technical details
- Apple GPU through Dawn (`webgpu` 0.6.2), Node 26.8.1. Features found: subgroups, timestamp-query, shader-f16.

## Step 2: Five ways to add particles to a grid

Before choosing what the compiler should generate, I wrote the scatter by hand in five ways and timed them on particle
states saved from the real pour. Adding up inside workgroup memory, one workgroup per 4 x 4 x 4 block, won by a factor of
about ten at 26,000 particles. The compiler is built around that result.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Choose the schedule by measurement, on real states, before writing a generator.
**Inferred user intent:** Speed that comes from structure and not from tuning.
**Commit (code):** 99f45d3, `scripts/sweep-{dev,profile,scatter,state}.ts`

### What I did
- `scripts/sweep-state.ts` saves the hand-written solver's particles and solids at frames 8, 26 and 60.
- `scripts/sweep-scatter.ts` runs all strategies in turn in one process and compares their sums.

### Why
- The two scatters are about 90% of a step (Step 1), and all of it is atomic additions to shared memory.

### What worked
- All strategies gave bit-identical sums. GPU time in microseconds, mass and momentum pass / force pass:

| strategy | frame 8 | frame 26 | frame 60 |
|---|---|---|---|
| today | 156.6 / 131.7 | 510.6 / 461.2 | 1051.9 / 967.9 |
| today, particles sorted | 133.4 / 108.0 | 349.0 / 273.8 | 835.9 / 683.7 |
| pull (each cell looks for its particles) | 64.0 / 151.0 | 77.0 / 107.2 | 318.5 / 276.2 |

- Split into three passes (mass, affine part, momentum), with today's atomics and with sums in workgroup memory:

| strategy | frame 8 | frame 26 | frame 60 |
|---|---|---|---|
| split | 50.2 / 11.0 / 113.5 | 98.8 / 20.2 / 283.3 | 398.5 / 47.0 / 623.5 |
| **workgroup memory** | 14.0 / 11.7 / 27.8 | 51.2 / 23.3 / 28.7 | 95.6 / 48.1 / 48.1 |

### What didn't work
- "Pull" needs no atomics, but it is slower than workgroup memory everywhere and slower than today's force pass at
  frame 8. Dropped.
- Sorting alone gains only 15 to 40%. Dropped as a schedule of its own; the bins come with the winner anyway.

### What I learned
- The cost is contention on shared memory, not arithmetic.

### What was tricky to build
- A block's particles reach outside the block. The private copy is 8 x 8 x 8 cells: 4, plus 1 each side for the kernel,
  plus 1 each side for how far a particle may drift before it is sorted again.

### What warrants a second pair of eyes
- The GPU was shared during these runs. Strategies alternate within one process, so ratios are more reliable than values.

### What should be done in the future
- Nothing here: Step 5 generates the winning form.

### Code review instructions
- `node scripts/sweep-state.ts out/b.scene.js <dir> 8 26 60`, then `node scripts/sweep-scatter.ts <dir> 8 26 60`.

### Technical details
- Frame 60: 26,296 particles, 191 bins, 353 active blocks, 336 particles in the fullest bin.

## Step 3: Tests for the kernel compiler, and the bugs they found

The sweep compiler nests over `src/lang`, which had no tests of its own. I wrote seven. They found four bugs, among them
one that made a gradient through any varying condition fail. I also added the Hessian-times-vector product the
coordinator asked for.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Check the lower layer before building on it.
**Inferred user intent:** A compiler whose results can be trusted.
**Commit (code):** 36d7e5a, "Kernel compiler: tests, four fixes they found, Hessian-times-vector"

### What I did
- `test/lang.test.ts`: interpreter, generated JavaScript and GPU on 23 kernels at 512 points each; gradients and Hessian
  products against finite differences; bounds and Lipschitz constants; slots as data; error messages.
- `withCurvature(kernel, dimension)` in `src/lang/program.ts` returns distance, gradient and Hessian times `u`.

### Why
- Every wrong value below would show up later as a wrong solver, and be harder to find there.

### What worked
- 7 of 7 pass in about 2.6 s. Largest differences: GPU 1.2e-5, gradient 2.6e-7, Hessian product 5.8e-6 on the CPU.

### What didn't work
- `NoGradient: gt has no derivative` for any kernel with a condition that depends on the point. Conditions now have none.
- The Lipschitz constant of a `select` was the larger arm's, though the value may jump at the switch. It is now infinite,
  with the note `jump`.
- `asin`, `acos`, `atan` and `tan` had no derivative.
- Lipschitz constants were too small when one number was spread over several components (a missing factor of root n).

### What I learned
- The two Lipschitz bugs made the renderer's safe step too long: they were wrong in the unsafe direction.

### What was tricky to build
- The Hessian product needs the derivative of the noise gradient, hence a new op, `noisehv`.

### What warrants a second pair of eyes
- The GPU Hessian product differs from the interpreter by 3.5e-4 at the 98th percentile: single precision near lattice
  edges. The test uses that percentile, not the maximum.

### What should be done in the future
- Nothing pending.

### Code review instructions
- `node --test test/lang.test.ts`, then `src/lang/bounds.ts` and `src/lang/grad.ts`.

### Technical details
- Shapes that promise slope 1 measured at most 1.00.

## Step 4: The solver as a graph of fields, compiled to the CPU

The solver is now one short function in `src/sweep/mpm.ts` that reads like the equations. The compiler turns it into loop
nests, and the CPU version of those nests agrees with the double-precision reference to 2e-10 cells after 150 steps, with
every combination of rewrites on and off.

### Prompt Context
**User prompt (verbatim, relayed by the coordinator):** "don't hesitate to also consider compielr optimizations and changes to the IR or annotations or other ways of having clean input code but highly performant output code"
**Assistant interpretation:** The description stays plain; fusion and storage are the compiler's work.
**Inferred user intent:** Clean input, fast output.
**Commit (code):** 3daff41, "Sweep IR: the solver as a dataflow graph of fields, compiled to the CPU"

### What I did
- `ir.ts` (the graph), `front.ts` (lambdas to graph), `scalar.ts` (loop bodies as polynomials), `nest.ts` (rewrites and
  nests), `emit.ts` (printing), `cpu.ts` (the JavaScript target).
- Three rewrites: merge two scatters whose sums are only added; rotate the loop so that the last pass of a step does the
  first pass of the next; fuse all work on particles between two waits.
- In `src/lang`: matrices, `field.at(i, j, k)`, an estimated cost per root (`stats.cost`), one lattice walk for a noise
  and its gradient.

### Why
- Rotation removes a pass without changing the algorithm. The alternative, a density one step old, would change it.

### What worked
- Four passes a step become three, and 189 additions per particle become 108.

### What didn't work
- `positions differ by 4.068363057054788`: with merging off, two scatters had no common field to add into. Fixed by naming
  the target field first (`aim scatters`). My first fix worked only without rotation and failed with
  `positions differ by 4.068374921939886`, because it looked at uses that rotation removes.
- `ERR_INVALID_TYPESCRIPT_SYNTAX: Expected a semicolon`: a comment with backticks inside the solver's template string.
- Sharing the noise walk does not pay on the GPU: 732.3 against 732.5 us. Metal already does it. Kept, since it is
  harmless and the JavaScript target has no such pass.

### What I learned
- Test every combination of rewrites. Each of the two bugs above appeared in only some of them.

### What was tricky to build
- A sum over 27 cells is factored loop by loop, so each value is computed in the outermost loop that allows it.

### What warrants a second pair of eyes
- For one edit I had replaced the speed limit on the vector's length by one per axis. The tests did not notice, because
  they set the limit to 1e9. I restored it before the GPU version; the active limit is still not tested.

### What should be done in the future
- A test in which the speed limit is active.

### Code review instructions
- Read `src/sweep/mpm.ts` first, then `lower` in `src/sweep/nest.ts`. Run `node --test test/sweep.test.ts`.

### Technical details
- 576 particles, 22 x 20 x 21 cells of 2 mm, moved up to 4.07 cells. Compiling the step takes about 20 ms.

## Step 5: The same nests on the GPU, 2.6 to 4.7 times faster than by hand

The WGSL target adds the storage plan: a grid that exists only in blocks near the liquid, particles binned by block every
eight steps, and sums in workgroup memory. It follows the reference as closely as before and is much faster than the
hand-written solver on the pour.

### Prompt Context
**User prompt (verbatim):** see Steps 1 and 4.
**Assistant interpretation:** Generate the winner of Step 2 and hold it to the same oracles.
**Inferred user intent:** The measured gain, in the real solver.
**Commit (code):** f1f69e8, "Sweep compiler for the GPU: bins, block-local sums, a sparse grid"

### What I did
- `wgsl.ts` (shaders from nests), `run.ts` (binning, block activation, the step loop), `scripts/sweep-compare.ts`.

### Why
- The drift allowance, 8 steps x 0.12 cells = 0.96, fits the one spare cell of the private copy.

### What worked
- Interleaved GPU timestamps on `out/b.scene.js`, microseconds per step:

| state | hand-written | compiled | ratio |
|---|---|---|---|
| frame 8 (3,639 live) | 332.7 | 127.6 | 2.61 |
| frame 26 (11,528 live) | 813.3 | 171.8 | 4.73 |

- 5.8e-5 cells from the reference after 150 steps; two runs give the same bits; no contribution lost.

### What didn't work
- `[Buffer "ARGS"] usage (Indirect|Storage(read-write)) includes writable usage and another usage in the same
  synchronization scope.` A dispatch may not write the buffer its size comes from. The counters are now two buffers.
- Wall-clock times were useless while the GPU was shared: one frame took 1324 ms, later 122 ms.
- With few particles there is no gain: at frame 1 (438 live) wall-clock time was 118 ms against 93 ms by hand.

### What I learned
- About 100 us a step does not depend on the particle count. That is the next thing to look at.

### What was tricky to build
- A particle born on step t + 1 must add its mass for that step, but the fused pass at step t skips it. A small extra pass
  does it, from the previous buffer, where a newborn's rows are still unchanged. The test for this fails when the pass
  is removed.

### What warrants a second pair of eyes
- The two GPU solvers drift apart: median 4.6e-3 and at most 0.3 cells at frame 26, after 27,000 steps. The centre of mass
  stays within 4e-4 cells. I read this as rounding amplified by the flow; that is not proven.

### What should be done in the future
- The fixed cost, the seven physics checks, then the switch in `LiquidRun`.

### Code review instructions
- `particleShader` in `src/sweep/wgsl.ts`, `cycle` in `src/sweep/run.ts`, then
  `node scripts/sweep-compare.ts out/b.scene.js 26`.

### Technical details
- Particle: 4 rows of 4 floats (64 bytes, was 80). Grid block: 64 cells x (4 sums + 3 velocity + 5 constant) numbers.

## Step 6: Remove the fixed cost, then switch the liquid over

The compiled solver still paid about 100 us a step whatever the particle count. Ablations found two causes, and both
were cheap to remove. The seven physics checks then passed on compiled code without a change to any limit, so
`LiquidRun` now uses it. The hand-written solver stays in `src/sim/hand.ts` as an oracle.

### Prompt Context
**User prompt (verbatim):** see Steps 1 and 4.
**Assistant interpretation:** Switch only if every check passes and the compiled solver is faster.
**Inferred user intent:** Faster liquid, without a loss that nobody notices.
**Commit (code):** 7a8f930, "The liquid runs on the compiled solver; the hand-written one stays as its oracle"

### What I did
- Gave the grid pass plain memory instead of atomics: one invocation owns each cell, and no other pass runs then.
- Tried 64, 128 and 256 invocations a bin, 0 to 3 loops written out, and cells read through a private copy or directly.
- Moved the hand solver to `hand.ts`, wrote `compiled.ts`, and let `LiquidRun.create(…, 'hand')` choose the old one.

### Why
- The schedule is separate from the equations, so each trial is a value in an object. No shader had to be edited.

### What worked
- The grid pass fell from 18.4 to 13.3 us at frame 8 and from 43.0 to 26.2 at frame 26.
- At frame 26 of the pour: 786.9 us a step by hand, 128.1 compiled, 6.14 times faster.
- `test/liquid.test.ts` passes 7 of 7 on the compiled solver, and 7 of 7 with `SOLVER=hand`.

### What didn't work
- Dropped, with frame 60 of the pour in microseconds per step unless noted:

| variant | result | kept instead |
|---|---|---|
| 256 invocations a bin | 299 | 128 (217) |
| 64 invocations a bin | 215, but at frame 8 110 against 94 | 128 |
| 0, 1 or 3 loops written out | 193, 194, 193 | 2 (174) |
| cells read directly | 0.86 to 0.97 times the speed | private copy |

- A test that wanted equal bits from differently unrolled shaders failed: 8925 words differed. The compiler rounds
  `a * b + c` differently in different text. The test now asks for equal bits only where the arithmetic text is equal,
  and for closeness to the reference (below 1e-3 cells) everywhere.
- Running three GPU test files at once broke the hand solver's tests: the first took 18.8 s and the rest failed at
  once. Alone it passes 7 of 7. I suspect a lost device and did not prove it. GPU test files now run one at a time.
- `/\.w/`, meant to find weights, also matched `r0.g.wall`. It is now `/\.w[xyz]$/`.

### What I learned
- An empty particle pass costs 14 to 19 us. The likely cause is that workgroup memory is zeroed for every group.

### What was tricky to build
- Keeping the renderer working at every save, since the coordinator renders through these files. New code went beside
  the old and the switch was one line.

### What warrants a second pair of eyes
- With under about 1,500 live particles the compiled solver is a little slower by wall clock (0.8 to 1.0 times).

### What should be done in the future
- Nothing for this step.

### Code review instructions
- `src/sim/compiled.ts`, then `node scripts/sweep-schedules.ts` and `node scripts/sweep-compare.ts out/b.scene.js 26`.

### Technical details
- Default schedule: 8 steps between sorts, 128 invocations, 2 loops written out, private copy (`SCHEDULE` in `run.ts`).

## Step 7: 40% fewer steps

A step's length was limited to the time in which a pressure wave crosses 0.3 cells. Nobody had tested that number.
Raising it to 0.5 passes every check and also makes thin films a little more accurate in the worst case.

### Prompt Context
**User prompt (verbatim):** see Step 1, second prompt.
**Assistant interpretation:** Speed from the algorithm counts as much as speed from the compiler.
**Inferred user intent:** Fast enough to simulate finer liquid.
**Commit (code):** 89dba48, "Liquid: 40% fewer steps, chosen by a film's speed over wall positions"

### What I did
- Ran the seven checks from 0.3 to 1.1, then measured a film's speed for several positions of the wall between grid
  points (`scripts/sweep-film.ts`).

### Why
- A single film test can pass by luck: its error depends on where the wall falls in a cell.

### What worked
- Error of the film's speed, averaged over wall positions, with the worst position in brackets:

| film | 0.3 | 0.5 |
|---|---|---|
| 1 mm | .064 (.170) | .071 (.094) |
| 1.5 mm | .107 (.316) | .079 (.224) |
| 2.2 mm | .194 (.391) | .159 (.344) |

### What didn't work
- From 0.75 on the film check fails. The other six hold up to 1.1.
- The mean error of the 1 mm film got slightly worse, .064 to .071.

### What I learned
- The film error is a slip of the wall between -0.44 and +0.15 cells, depending on its place in the cell. That is a
  flaw of the wall model, not of the step length, and it is still there.

### What was tricky to build
- Nothing.

### What warrants a second pair of eyes
- Pours look slightly different from renders made before this commit.

### What should be done in the future
- A wall model whose slip does not depend on the wall's place in a cell.

### Code review instructions
- `TUNE` in `src/sim/run.ts`; `COURANT=0.75 node --test test/liquid.test.ts` shows the failure.

### Technical details
- `out/b.scene.js` now takes 629 steps per film frame.

## Step 8: Prove the ranges, and schedule as late as readers allow

Grid sums are integers, so that their order cannot matter. An integer can overflow, and until now the scale was a
guess. `range.ts` now bounds every field from the declared range of the state and picks the scale. The equations also
gained their optional terms here: a force, a viscosity by temperature, heat and surface tension.

### Prompt Context
**User prompt (verbatim):** "don't hesitate to also consider compielr optimizations and changes to the IR or annotations or other ways of having clean input code but highly performant output code"
**Assistant interpretation:** Give the IR facts that shader text cannot hold, and let passes use them.
**Inferred user intent:** Equations that stay readable while the output stays fast.
**Commit (code):** c71eca5, "Sweep compiler: proven ranges choose the scale of every sum; late scheduling"

### What I did
- Declared a range for each state field and checked that one step keeps to it (`ranges.open` lists what fails).
- Checked, not assumed, that what a particle adds is proportional to its weight (`power`).
- Let the solver report any cell that holds more weight than the proof allows for.
- Moved each op to the latest stage that its readers allow, so small ops join a pass that exists.

### Why
- The weights around a particle add up to 1. Hence a gathered value stays in its field's range, and a cell's sum is at
  most the cell's fullness times the largest contribution.

### What worked
- Every declared range is proven. Mass gets 24 bits after the point, flow 19 (17 with surface tension).
- None of the optional terms needs a pass of its own.

### What didn't work
- The proof first failed for `x / length(x)`: `bounds.ts` did not know that its components lie in -1 to 1. Rule added.
- The first late schedule disabled the fusion of consecutive steps, because it shifted every stage by one. Only
  reading a finished scatter costs a stage now.
- An edit script stopped midway on a text that did not match, so one file was changed and the others were not. I
  re-applied the rest and since then check all matches before writing any file.
- Sharing noise lattice work between calls: 732.3 against 732.5 us, no gain. It stays because it does no harm.

### What I learned
- 19 bits instead of the guessed 20 costs little: 7.0 to 7.5e-5 cells from the reference instead of 5.8e-5.

### What was tricky to build
- To make the velocity bound provable, grid velocities are clamped too. That changes the equations only at the limit.

### What warrants a second pair of eyes
- The proof assumes at most 16 particles' weight in a cell (8 is full). The solver measures this and throws.

### What should be done in the future
- Nothing for this step.

### Code review instructions
- `src/sweep/range.ts`, 54 lines, then `stages` in `src/sweep/nest.ts`.

### Technical details
- bits = floor(log2((2^31 - 1) / (16 x largest contribution))), at most 24 for mass and 30 for the rest.

## Step 9: Check forces, heat, viscosity and surface tension against theory

Each optional effect now has a check with a known answer. Two of the five failed at first. Both failures were real
faults in the solver, and following them turned up four of them.

### Prompt Context
**User prompt (verbatim):** see Step 1, second prompt.
**Assistant interpretation:** Every new effect needs a physics check of its own.
**Inferred user intent:** Effects that can be trusted at any cell size.
**Commit (code):** 2cd0a8e, "Liquid physics: user forces, viscosity by temperature, heat, surface tension"

### What I did
- `src/sim/physics.ts` (what a caller may ask for), its wiring in `plan` and `compiled.ts`, and
  `test/liquid-physics.test.ts`.
- `scripts/sweep-physics.ts` measures what each effect costs.

### Why
- A spring's period, a film's speed, watts through a surface and a drop's oscillation all have formulas.

### What worked

| check | result |
|---|---|
| a force that undoes gravity | moved 2.02 um in 0.25 s instead of falling 307 mm |
| a force that grows with distance | within 0.06 mm of 12 mm x cos(20 t) |
| viscosity by temperature, film speed over theory | 1.056 (308 K), 1.097 (300 K), 0.991 (318 K) |
| heat lost to air over theory | 0.948 (2 mm cells), 0.986 (1.5 mm) |
| heat lost to walls over theory | 0.872 (2 mm), 0.881 (1.5 mm) |
| frequency of a drop over Rayleigh's | 0.930 (2 mm), 0.940 (1.5 mm) |

- Cost at frame 40 of the pour (17,530 particles, 135.5 us a step without extras): force 0%, surface tension 8%, heat
  with viscosity 18%, all three 21%. At frame 20 all three cost 23%.

### What didn't work
- Heat, first run: `lost 2.5062 J of 1.5360 J ... 1.5247 J with the cooling of the layer: 1.644`. Measured by depth,
  the causes were:
  1. The constant that turns W/m2K into a rate was the integral for one pass through the kernel, 0.203125. Fullness
     passes through it twice, onto the grid and back. The right integral is 0.28377.
  2. Temperatures near 340 K were stored as such. A step changes them by about 1e-5 K, less than a 32-bit float can
     add there, so small losses were rounded away: deeper than one cell the loss read exactly 0. The solver now
     stores the difference from the starting temperature.
  3. Fullness was cut off at 1, so noise in the bulk could only cause loss. Without the cut it averages out.
  4. What noise remains (0.001 to 0.007 below the surface) is held back by ignoring the last hundredth.
- Surface tension, first run: frequency ratio 0.700, near 1 / sqrt(2), so the stress was half of what it should be.
  Half of the blurred surface lies outside the liquid, where no particle carries stress. The stress now has a factor 2.
- `a shape has no 'scale'`: the call is `stretch`.
- With 1 mm cells the drop check took 40 s. It now runs at 2 and 1.5 mm in 2 s. At 1 mm the ratio had been 0.940.

### What I learned
- A result that is off by a clean factor (1.64, 0.70) points at a wrong constant, not at a coarse grid.

### What was tricky to build
- The same edit that added the factor 2 also reduced the drop's initial stretch, since Rayleigh's formula is for small
  ones. I separated the two afterwards: with the old stretch the ratios are 0.925 and 0.965, so the factor did it.

### What warrants a second pair of eyes
- The factor 2 was found after seeing the result. The argument fits a flat surface, and the drop still swings 6 to 7%
  slowly.
- The walls take 12% less heat than theory. The limit of the check is 15%; I did not change it.
- The tolerances of these five checks are my own choice: 20% for films, 15% for heat and for the drop.

### What should be done in the future
- Thick liquids take short steps: `liquid-cooling` needs 1872 steps a film frame because viscosity is explicit. An
  implicit viscosity would remove that limit.

### Code review instructions
- `MPM_SOURCE` in `src/sweep/mpm.ts` from `if (skin)` on, then `node --test test/liquid-physics.test.ts`.

### Technical details
- Heat has no conduction inside the liquid. A particle's temperature changes only at a surface or by moving.

## Step 10: Build the surface only where there is liquid

After the solver, building the surface texture was the largest cost of showing a frame: 57 ms on the pour, almost all
of it in empty cells. The passes now visit only blocks that the liquid can influence, and the texture is the same.

### Prompt Context
**User prompt (verbatim):** see Step 1, second prompt.
**Assistant interpretation:** The surface is the last dense part of the liquid.
**Inferred user intent:** Fast playback, and room for finer surfaces.
**Commit (code):** ea15b37, "Liquid surface: only the blocks near the liquid are visited"; aa4c6fd, "Sweep tests: the
speed limit while it acts, on both targets"

### What I did
- `src/sim/surface.ts`: list the blocks that hold particles, grow the list by the reach of the splat and the seven
  sweeps, run the old pass bodies over that list, and reset the blocks that the previous frame used.
- `test/liquid-surface.test.ts` compares every number in the texture with a dense build, over frames 0, 1, 9, 4, 0.
- A test for the speed limit while it acts, which no test did before.

### Why
- Outside that reach a cell always ends at the same value, so it does not need to be computed.

### What worked
- One pass for the whole build, both versions in turn:

| scene | blocks visited | every cell | near the liquid | ratio |
|---|---|---|---|---|
| pour, frame 12 | 2.3% | 53.4 ms | 2.9 ms | 18.3 |
| pour, frame 40 | 4.0% | 56.7 ms | 7.7 ms | 7.4 |
| `liquid-drop`, frame 3 | 46.1% | 13.3 ms | 10.3 ms | 1.3 |
| `liquid-dam`, frame 12 | 71.7% | 17.7 ms | 17.1 ms | 1.0 |

- Not one number of the texture differs. The test fails when the reach is one block shorter (247 and 946 numbers
  differ) and when old blocks are not reset (50,886 and 18).
- At the speed limit both targets agree to 3.0e-5 cells and no particle exceeds it.

### What didn't work
- My first timings added up passes measured one by one and showed the dam and the drop slower than before (0.6 to 0.8
  times). Passes that share no data overlap, so such a sum counts time twice. One timestamp around the build is right.
- One timing of the solver read 176.3 us a step at frame 26 where I had 128.1. Two repeats gave 128.0 and 127.5, with
  837 and 830 by hand, so the first was a busy GPU.

### What I learned
- `liquid-dam` spends its time in the splat (15 ms), which is per particle, so skipping cells cannot help it.

### What was tricky to build
- A dispatch has at most 65,535 groups along one side, so the list is laid out in rows of 256.

### What warrants a second pair of eyes
- The passes are still the hand-written ones, run over a list. They do not go through the sweep IR.
- Memory is still dense: about 253 MB of buffers and 56 MB of texture on the pour.

### What should be done in the future
- A pool of blocks for these buffers, as the solver addresses its grid, if a scene ever needs a finer surface. All seven
  liquid presets fit at 1.5 times the solver's resolution today, so nothing needs it yet.

### Code review instructions
- `Surface.encode` in `src/sim/surface.ts`, then `node scripts/sweep-surface.ts out/b.scene.js:12`.

### Technical details
- Final state of the solver on the pour: 341 against 91 us a step at frame 8 (3.7 times) and 830 against 127.5 at
  frame 26 (6.5 times). Seven liquid presets, 12 film frames each: nothing lost, no block missing, no NaN.

## Step 11: A run that cannot be trusted says so

The solver counted overflows and lost contributions, but only the tests asked for the counts. A user would have seen a
wrong picture and no message.

### Prompt Context
**User prompt (verbatim):** see Step 1, second prompt.
**Assistant interpretation:** A check that nobody reads is not a check.
**Inferred user intent:** Trustworthy pictures.
**Commit (code):** 019190b

### What I did
- Added `Sim.trouble()`, read after each film frame, and `LiquidRun.trouble`, which holds the message or null.
- Ran all seven liquid presets at full length: trouble stayed null and no value was NaN.

### Why
- The scales rest on an assumption (at most 16 particles' weight in a cell) that no proof covers.

### What worked
- The message appears shortly after `advance()`, without waiting for the GPU.

### What didn't work
- N/A

### What I learned
- N/A

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The workbench does not show `LiquidRun.trouble` yet. That needs a line in the engine, which is not mine to edit.

### What should be done in the future
- Show it among the engine's problems.

### Code review instructions
- `trouble` in `src/sim/compiled.ts` and `src/sim/run.ts`.

### Technical details
- N/A

## Step 12: Smooth surfaces for films thinner than a cell

Syrup on the pancakes came out rough and torn. A new surface draws films as thick as they are, and faster in three of
four scenes. The stray beads on the table came from liquid that started inside solids.

### Prompt Context
**User prompt (verbatim):** none. The coordinating session asked: "thin syrup films come out rough and torn, and need a
smoother surface."
**Assistant interpretation:** Replace the reconstruction, prove it with numbers, and find the stray beads.
**Inferred user intent:** A stack that looks like the reference photograph.
**Commit (code):** 6c29a35

### What I did
- Rewrote `src/sim/surface.ts`: ellipsoids shaped by their neighbours, solids that count as full, distances from the
  inverted profile, and threads that are kept whole.
- `plan` in `src/sim/run.ts` leaves out particles that `fill()` puts inside a solid. It warns when that is over half.
- Wrote tests for films, a sheet, a thread, drops, a puddle and `fill()`.

### Why
- The old surface could not draw anything thinner than about 0.75 cells.

### What worked
- Films of 0.25, 0.5 and 1 cells are drawn 0.29, 0.50 and 1.06 thick. The old surface gave 0.76, 0.99 and 1.34, so
  these three tests fail with it.
- Drops keep their volume to 2.5%. A puddle is 0.866 cells thick where its particles say 0.836.
- 2081 particles of `scene-breakfast` started inside solids. Without them the table at the left is clean.

### What didn't work
- Blurring the distance opened holes in thin threads (44 to 100% of rays went through).
- The first version searched neighbours through linked lists and cost 32.8 ms on the breakfast, against 20.2 for the old
  surface. Sums on a coarse grid replaced the lists.
- I had noted "faster on all four scenes" and chosen a grid of 1.7 cells for looks. Timed again, `liquid-drop` took 14.5
  ms against 10.5 for the old surface. With 1.41 cells it is level.
- One render ended with `error thrown: AbortError`. The next three of the same scene were fine. I did not find the cause.
- The test for sheets and threads passes with the old surface too. It guards the new one but shows no improvement.

### What I learned
- Timings are worthless while the other session renders: the same build read 12 ms and 58 ms. A lock came later.
- The top pancake looked fatter in the new picture. That was real: 840 particles on its left side, where 159 were before,
  because leaving out the buried ones changed the flow.

### What was tricky to build
- Loose liquid. On the plate it fills only about a quarter of its space, and speckled at first. Its outline now says how
  much would fit, and it counts for up to 4 times as much.

### What warrants a second pair of eyes
- That factor. At frame 62 the drawn liquid takes up 2.8 times the volume of its particles (2.9 with the old surface).

### What should be done in the future
- Make landed liquid close its gaps, in the solver. The puddle is still lumpy because of them.

### Code review instructions
- The head of `src/sim/surface.ts`, then `Surface.encode`, then `test/liquid-surface.test.ts`.

### Technical details
- Memory on `scene-breakfast`: 295 MB of buffers and 71 MB of texture.

## Step 13: Sheets that hovered beside the pancakes

The syrup on the sides hung about a cell away from the food. Thin sheets are now drawn on the wall that they run down.

### Prompt Context
**User prompt (verbatim):** "too splashy", said to the coordinating session about `scene-breakfast` at 2.6 s. That
session measured a median distance of 2.0 mm between the syrup on the sides and the food.
**Assistant interpretation:** Close the gap when drawing, since no force in the solver does.
**Inferred user intent:** Syrup that clings.
**Commit (code):** db65e8a

### What I did
- Added the pass `cling`: a thin sheet that lies along a solid, at most 1.25 cells away, moves by the empty distance.
- Added a test with sheets 0.4, 0.8 and 3 cells above a floor.

### Why
- Filling the space instead would add volume, and there is already too much.

### What worked
- Particles beside the stack with air between their sheet and the wall:

| distance to the wall | before | reach 1.25 | reach 1.75 |
|---|---|---|---|
| 1.5 to 2 mm | 7% | 0% | 0% |
| 2 to 3 mm | 20% | 1% | 1% |
| 3 to 4 mm | 72% | 52% | 13% |

- On the top face, 79% of the syrup had a sliver of air under it with the first surface, 0.7 mm on average. Now it is
  9.6%. A cut through the stack with `scripts/inspect.ts` led me to measure this.
- The test fails without the pass (top at 0.972 cells instead of 0.543). The build costs the same as before.
- No particle is deeper than 1 mm in a solid any more, so the ones that sat inside the food came from `fill()`.

### What didn't work
- My first measure walked from the particle to the wall, and reported more air after the change than before: the space
  that the sheet had left counted. Walking from the wall outwards is right.
- A small hole has opened at the rim, and the sheet at the upper left is more torn.
- The 9.6% that remain lie under a film about 5 mm deep. `cling` moves only sheets up to about 0.8 cells thick.

### What I learned
- N/A

### What was tricky to build
- The blocks to visit are listed before the solids are known, so a thin sheet marks the blocks it might move to.

### What warrants a second pair of eyes
- The reach. A larger one also pulls in drips that have really come away.

### What should be done in the future
- Close the slivers under thick film. That needs a pass that reads its neighbours, after `field`. The dark streaks on
  the top face may come from them, which I have not checked.
- The coordinating session is building a thin-film model for syrup that clings.

### Code review instructions
- `cling` in `src/sim/surface.ts`.

### Technical details
- `lockf -k out/gpu.lock <command>` now guards every use of the GPU.

## Step 14: Two ideas for the kernel compiler that did not pay

Neither changes the code. This records why.

### Prompt Context
**User prompt (verbatim):** none. The coordinating session asked for both, "only if there is a measured gain, otherwise
write down that there is none."
**Assistant interpretation:** Find the cause of each, measure, and drop what does not help.
**Inferred user intent:** Speed from the compiler without extra complexity.
**Commit (code):** none

### What I did
- Found where the slope bound of the pancakes becomes infinite: `Math.exp(-line * line)` in `src/api/pantry.ts`. It is
  parsed as `(-line) * line`, which the rule for squares does not recognise, so the exponent seems to reach +5057.
- Tried a rewrite that turns `x*(1,0,0) + y*(0,1,0) + z*(0,0,1)` into one vector.

### Why
- N/A

### What worked
- N/A

### What didn't work
- With the square recognised the bound is finite but still 2e9. `p.x / (length(p.xz) + 0.0001)` really is that steep at
  the centre, and a smoothstep hides it there. The tracer uses the smaller of the proof and 1.2 times the measured slope
  plus 0.05, so no step changes. Reverted.
- The rewrite, between two frozen copies that differ only in it (medians in ms a sample, each made first once):

| scene | without | with |
|---|---|---|
| `shape-metaballs` | 45.2, 45.6 | 42.0, 42.3 |
| `breakfast-one` | 151.4, 150.8 | 151.8, 150.8 |
| `breakfast-griddled` | 177.8, 179.2 | 183.4, 183.1 |

  It gains 7% where many shapes are blended and loses 2 to 3% on the griddled pancakes. Joining also when only two axes
  are present did no better. Dropped.

### What I learned
- Time an identical copy first. It showed a bias of about 1%, and that `src/lang` was being edited while I measured.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- I do not know why fewer operations are slower on `breakfast-griddled`.

### What should be done in the future
- N/A

### Code review instructions
- N/A

### Technical details
- Products with a unit vector over three presets: 104 of 2271 operations, and 21 of 2076 when joined.
