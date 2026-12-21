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
RelatedFiles: []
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
