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
