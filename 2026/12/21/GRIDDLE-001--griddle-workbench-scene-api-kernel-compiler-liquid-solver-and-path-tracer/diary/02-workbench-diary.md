---
Title: Workbench diary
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
    - Path: repo://griddle/src/lang/program.ts
      Note: kernel compiler entry
    - Path: repo://griddle/src/render/kernel.ts
      Note: path tracer
    - Path: repo://griddle/src/sim/liquid.ts
      Note: hand-written solver
    - Path: repo://griddle/test/liquid.test.ts
      Note: physics checks
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-21T16:07:11.334867-05:00
WhatFor: ""
WhenToUse: ""
---

# Workbench diary

Covers the scene API, path tracer, workbench, presets and the
written guide. The compiler for the physics (sweep IR) is built by a
subagent, which keeps its own diary in this ticket.

**Steps 1 to 5 were written after the fact**, at the end of step 5,
when the user asked "did you keep a diary?" and the answer was no.
They come from the session record: numbers and error text are copied
from command output, not remembered. Steps 1 and 2 rest partly on a
summary of an earlier part of the session. From step 6 on, entries
are written as the work happens.

## Step 1: Examples of the scene API

The first request asked for examples only, no implementation. The
result was a page with 22 example blocks, from one sphere to a full
syrup pour, with wireframes and explanations.

### Prompt Context
**User prompt (verbatim, own words):** "For creating a flui simulator + raytracer + scene building + assets building to create scenes like this. Output only examples + explanation + svg wireframe / diagram, as an artifact. We should be able to rival example and SOTA"

The message also carried an image (a syrup pour over pancakes) and a pasted general prompt for a fluent JS builder API with lambdas, knobs, fragments, `doc()` and good diagnostics.
**Assistant interpretation:** Design the API by example and publish the page.
**Inferred user intent:** Settle how scenes read before building anything.
**Commit (code):** none; the page was a private artifact.

### What I did
- Wrote 22 example blocks and ran them against a stub.
- Published the page: https://claude.ai/artifact/KmZ7acZhmxRY4dj2uk3hSa

### Why
- Examples show whether an API is pleasant before any code depends on it.

### What worked
- 22 of 22 blocks ran against the stub. That shows the examples are consistent, not that anything behind them works.

### What didn't work
- SVG arrowheads and label collisions, fixed before publishing. The exact output is not in the surviving summary.

### What I learned
- The sums made for the text later drove the solver: 12 ml/s through a 4 mm nozzle leaves at 0.95 m/s and is 2.8 mm wide after falling 160 mm.

### What was tricky to build
- Keeping a runtime API and a build-time API in one grammar.

### What warrants a second pair of eyes
- Design 1 promises more than exists: gas, heat, soaking, agent editing and journals are not built.

### What should be done in the future
- Mark in the guide which design 1 examples run today.

### Code review instructions
- Open the page; compare it with `griddle/src/api/`.

### Technical details
- Later correction: design 1 expected to need implicit viscosity. At 2 to 2.5 mm cells the explicit limit is about 1 ms for syrup, longer than the pressure time step, so it is not needed there.

## Step 2: Prior art, and a compiler for lambdas

I read jig (its Candela renderer), ctk-fx and compiler-toolkit, then wrote a new small engine rather than copy Candela in. The core idea is that a scene is ordinary JavaScript, and any lambda given to a verb such as `displace` is read back as a syntax tree and compiled.

### Prompt Context
**User prompt (verbatim):** "Ok, implement as workbench, use inspiration / code from github.com/go-go-golems/jig

Create a second design doc that goes into the concrete implementation, reuse whatever cool material shader tricks you can find. In fact, use potentially some of the tricks from ~/Downloads/ctk-fx.zip where we basically use the go-go-golems/compiler-toolkit to "extract" some parts of the program in JS and actually compile it differently.

Create a detailed analysis / design / implementation guide that is for a new intern, explaining all the parts of the system needed to understand what it is, with prose paragraphs and bullet points and pseudocode and diagrams and api references and file references. It should be very clear and technical. Store in the ticket and upload to remarkable."

Added while I worked: "but you should improve everywhere you see potential", "jig is a yolo prototype, don't take it for gospel", "make a ton of presets in the IDE."
**Assistant interpretation:** Build a working workbench, write an intern guide, ship many presets, upload the guide.
**Inferred user intent:** A real system with better ideas than the prototype, and a text that lets someone new take it over.
**Commit (code):** 5169549 — "Griddle: scene API, kernel compiler, liquid solver, path tracer" (covers steps 2 to 5)

### What I did
- `src/lang/instrument.ts`: wraps every function in a scene so its syntax tree and captured values can be found later.
- `src/lang/front.ts`, `ir.ts`, `passes.ts`: typed kernels (GK) on compiler-toolkit.
- `src/lang/grad.ts`, `bounds.ts`, `rate.ts`: gradients, value and slope bounds, and splitting off work that depends only on scene numbers.
- `src/api/*`: shapes, matter, lights, liquids, scenes, the pantry.

### Why
- Candela allows one medium per object and returns to air on leaving it, so syrup touching a pancake cannot work. Its noise hash uses `sin`, so CPU and GPU can disagree. Ours is an integer hash.

### What worked
- Captured numbers become data slots, so moving a knob does not rebuild a shader.

### What didn't work
- `op in: attr 'name' would hide the value member 'name'`: renamed the attribute to `key`.
- `GK.ops is not a function`: npm has compiler-toolkit 0.2.0, the repository is at 0.3.0. I keep my own table of evaluators.
- `TkError: pattern 'm@add(x, k)': cannot read '@add(x, k)'`: 0.2.0 has no as-patterns either. Rewrote the rules and moved two of them into a small `project` pass.
- `error loop-shape at std.js:29:19: a kernel's loop counts: for (let i = 0; i < N; i++)`: my own library broke my own rule. Fixed the loop in `std.ts`.

### What I learned
- Check the published package, not the repository, before relying on a feature.

### What was tricky to build
- A lambda does not know whether it will be compiled or just called. The verb that receives it decides, so wrapping must leave the function unchanged.

### What warrants a second pair of eyes
- `src/lang` had no automated tests at this point. It was only exercised by rendering.

### What should be done in the future
- Tests across interpreter, generated JS and WGSL (handed to the subagent).

### Code review instructions
- Start at `src/lang/program.ts`, `compile`, and follow it down.

### Technical details
- Inspected revisions: jig `f867de4`, compiler-toolkit `b09a630a`.

## Step 3: First pictures

The path tracer, scene assembly, solver driver and command-line renderer were written in one go and then made to run. The first picture, a pancake with butter and a berry on a plate, came out right after three fixes.

### Prompt Context
**User prompt (verbatim):** See Step 2.
**Assistant interpretation:** Get to a real picture as soon as possible.
**Inferred user intent:** Visible progress.
**Commit (code):** 5169549

### What I did
- `src/render/kernel.ts` (tracer, denoiser, display), `assemble.ts`, `engine.ts`, `src/node.ts`, `scripts/render.ts`.

### Why
- Dawn runs the same WGSL in Node, so pictures can be checked without a browser.

### What worked
- `node scripts/render.ts out/a.scene.js`: shader and load 4333 ms, 32.0 ms per sample at 640x400, 5 objects, 1499 lines of WGSL.

### What didn't work
- The solver's first shader: `:33:26 error: mixing '<' and '|' requires parenthesis`. Added parentheses.
- The first syrup render gave no output within two minutes, and I stopped it. The grid pass visited every cell of 147x85x147 on every step.

### What I learned
- Finding surfaces by a change of sign, and asking the distance functions which medium a point is in, needed no special cases for syrup on pancake.

### What was tricky to build
- Scattering solids: a walk inside the shape needs only one distance evaluation when the next free flight is shorter than the distance to the surface.

### What warrants a second pair of eyes
- Straight shadows through clear things are a deliberate bias, not a correct result.

### What should be done in the future
- Real caustics (step 6).

### Code review instructions
- `radiance` in `src/render/kernel.ts`.

### Technical details
- Objects are tested in a plain loop over boxes; there is no BVH.

## Step 4: A liquid that obeys physics

Before asking a compiler to match the solver, the solver had to be right. Checks against theory and against a double-precision version found three real flaws, each invisible in a quick look at a picture.

### Prompt Context
**User prompt (verbatim, own words):** "This is what our colleague said when I asked about creating a custom IR (or multiple) and a custom compiler for all our physics and other things."

The message carried a pasted note from the colleague: yes to a small "sweep" IR over the existing one, but only after the hand-written solver passes physics checks and can serve as the reference. Then: "ok, once it passes and you think we're ready, launch a subagent to design and implement the IR compiler in the same way we approach it currently, maybe also extend whatever we are doing now, basically squeeze quality and speed out of every ounce we have, and custom IRs allow us to lower with a lot of additional information that would otherwise get lost"
**Assistant interpretation:** Physics first, then a subagent for the compiler.
**Inferred user intent:** A fast solver that can be trusted.
**Commit (code):** 5169549

### What I did
- `src/sim/reference.ts`: the same algorithm in plain JS doubles.
- `test/liquid.test.ts`: seven checks on the real GPU.
- The grid pass now visits only blocks of 4x4x4 cells near a particle.

### Why
- A compiler needs a yardstick, and a wrong yardstick is worse than none.

### What worked

Final run, 7 of 7 passed:

- GPU against reference: at most 6.16e-4 cells apart after 462 steps
- free fall: 76.664 mm, theory 76.666 mm
- level at rest: 19.92 mm of 20
- film on a wall: 1.009 of theory (1.5 mm cells), 1.087 (1 mm)
- stream width: within 8% of continuity
- jet volume: 11.999 ml of 12
- two runs: same bits

### What didn't work
- `two runs give the same bits` failed. The test was wrong: the engine kept the previous test's run because the scene was equal, so one side had an extra frame.
- `level 18.36 mm, expected 20 mm`. Cells beside a wall looked half empty and the liquid packed too tightly. The solid part of the kernel now counts as full.
- `mid-film speed over theory (220 mm/s): 1.238 with 1.5 mm cells, 1.313 with 1 mm cells`. The grid put the wall half a cell too deep. Added the missing drag, implicitly. My theory value also ignored a start-up transient of about 5%.
- With all checks green, the stream was missing from the picture: it had collapsed to 0.1 cells wide where 1.7 were expected. Particles now also track their own compression. This became the seventh check.

### What I learned
- Six green checks did not cover the one thing the scene is about. Look at the picture too.

### What was tricky to build
- A stream thinner than the kernel never reads as full, so grid density alone cannot hold it open.

### What warrants a second pair of eyes
- The 1 mm film (1.087) is further from theory than the 1.5 mm one (1.009), so this is not clean convergence.
- `FORGET` (0.03 s) and the 0.9 to 1.1 clamp were chosen by reasoning, not by a study.

### What should be done in the future
- Rerun the checks: the surface grid changed after the last run.

### Code review instructions
- `node --test test/liquid.test.ts` in `griddle/`, about 20 to 40 s.

### Technical details
- Speed at hand-over: 42,073 particles, 984 steps per film frame, 0.4 to 0.5 s per frame by frames 26 to 30. 82 frames took 122 s with other GPU work running.

## Step 5: Hand-over, exposure and lamps

With the solver passing, the compiler went to a subagent. I kept the renderer, where the pour was blown out and speckled red.

### Prompt Context
**User prompt (verbatim):** See Step 4.
**Assistant interpretation:** Launch the compiler work and carry on.
**Inferred user intent:** Two lines of work at once.
**Commit (code):** 5169549

### What I did
- `LiquidRun`: the surface grid is 1.5 times finer than the solver's, and smoothing may move the surface by at most 0.12 cells.
- `kernel.ts`: lamps are asked in proportion to what they can bring (`reach`).
- `Engine.meter`: averages blocks of pixels instead of single ones.
- Syrup tint set for 11 mm instead of 4 mm.

### Why
- A scene with solid syrup and no simulation rendered correctly, which ruled out the material.

### What worked
- Exposure for the pour went from 17.915 to 1.241. The picture is no longer blown out and shows an amber stream and pool.

### What didn't work
- `timeout 100 node scripts/render.ts` ended with exit code 124. `scripts/stages.ts` showed that the liquid took the time (14700 ms for 30 frames), not the tracer (38 ms per sample at 320x200).

### What I learned
- Two samples per pixel are mostly noise. A log average over single pixels is ruled by the unlucky black ones.

### What was tricky to build
- Weighting a lamp hit by chance against one asked for directly needs the density as seen from the last rough point, also after passing inner walls. That point is now kept (`askP`).

### What warrants a second pair of eyes
- Speckle remains on the far edge of the table and in the pool.
- The new pictures look a little dark; the metering target needs a second look.

### What should be done in the future
- Caustics, then the workbench, presets and guide.

### Code review instructions
- `reach`, `reachAll` and the lamp block in `radiance`.

### Technical details
- Exposure 1.241 is with the new meter and the new lamp sampling together; I did not separate the two.
