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

## Step 6: Pancakes, lens blur and caustics

The user sent a reference picture, asked for a more realistic stack, and then for "crazy caustics" with no shortcuts in the algorithms. I made the pancakes softer, put lens blur in the tracer, and added a photon map for light bent by glass and metal.

This step and steps 7 to 11 were written after the work, from commits, logs and notes. Step 12 was written as it happened.

### Prompt Context
**User prompt (verbatim):** "make some crazy caustics / don't skimp on raytracing algorithms or sim algorithms or anything. especially if we can squeeze performance out of the compiler / custom IR / AST transformation technique."

**User prompt (verbatim):** "also make the pancake stack look more realistic, like the reference image or even better"
**Assistant interpretation:** Use the better algorithm when there is a choice, and judge the picture against the reference.
**Inferred user intent:** Pictures that stand next to a photograph.
**Commit (code):** d70103b, 1248e31

### What I did
- Progressive photon mapping (`photons` and `gathered` in `src/render/kernel.ts`): photons are kept only after a mirror or glass, and the search radius shrinks with each pass.
- Dispersion: a path carries all colours until it meets glass that spreads them, then one wavelength (`part`, `spectrum`).
- Lamps far out of focus are sampled through the lens, so their discs are smooth (`throughLens`, `lampsThroughLens`).
- Shapes measure their own slope at 700 points, capped by the proved bound (`src/api/shape.ts`).

### Why
- A small lamp behind glass is almost never found by paths that start at the camera. Paths that start at the lamp find it at once.

### What worked
- Photons and plain path tracing agree within 0.31% over the whole picture for a glass ball, a dispersing ball and a mirror ring.

### What didn't work
- The proved slope of a pancake was 6.3, so marching took tiny steps. The measured one is about 1.7.
- The prism showed no spectrum. Its angle was guessed. Computed from the minimum deviation (incidence 54.1°), the spectrum appeared.

### What I learned
- A proof about the worst case is a poor step size. It is a good cap for a measurement.

### What was tricky to build
- Light must be counted once. A path that has touched something matt and then reaches a lamp through glass is dropped, because the photon map already has it (`landed`, `bent`).

### What warrants a second pair of eyes
- The brightest twentieth of the dispersing ball is 2.4% low in blue.

### What should be done in the future
- Photons for liquids that move: the map restarts with every frame.

### Code review instructions
- `node --test test/render.test.ts` in `griddle/`, about a minute.

### Technical details
- `look({ caustics: "auto" | "photons" | "path" | "off" })`; auto takes photons when the scene has lamps and something that bends or mirrors their light.

## Step 7: Gravity for the pancakes, and a faster marcher

Pancakes were stacked by their boxes and hovered or cut into each other. They now settle as soft plates: the whole pile is solved at once for the shape it comes to rest in.

### Prompt Context
**User prompt (verbatim):** "simulate gravity for the pancakes too?"
**Assistant interpretation:** A static solution, not an animation: where does each cake end up?
**Inferred user intent:** Contact that looks right, with sag at the free edge.
**Commit (code):** 014b2de

### What I did
- `src/api/settle.ts`: each cake is a thin elastic plate whose sag is a polynomial of degree 4 (15 numbers). Weight, bending and the squeezing of what touches add up to one energy, and Newton's method finds its minimum for the whole pile.
- The 15 numbers bend the distance function and are data, so a pile that settles differently needs no new shader.
- One call to the distance function per marching step instead of several copies of it.

### Why
- WGSL compilers copy a called function into each place that calls it. Five copies of a large scene made compiling slow.

### What worked
- Compiling fell from 27 s to 5 s on the tall stack, and tracing got about 20% faster.
- `test/settle.test.ts`: every layer carries the weight above it within 0.5% (3.428 N at the bottom to 0.561 N at the top). A disc held at its middle droops as plate theory says, within 8% of what a polynomial of degree 4 can do.

### What didn't work
- A cheaper shape without noise for the far part of a ray made tracing slower (0.96 times the speed), so I dropped it.
- Later (step 11), settling took the roomy field box for the radius and touched only the piece directly below.

### What I learned
- The number of places that call the distance function matters more for compile time than its size.

### What was tricky to build
- What touches what depends on the sag, and the sag on what touches. The energy is convex, so there is one answer, and a line search keeps Newton's steps from overshooting it.

### What warrants a second pair of eyes
- Thin plate theory is a stretch for a cake 14 mm thick and 55 mm in radius. The stiffness (9 kPa) is a guess that looks right.

### What should be done in the future
- Stacks that are not vertical.

### Code review instructions
- `settlePile` in `src/api/settle.ts`, then the test.

### Technical details
- The disc in the test droops 59.359 mm. Held at a point, theory says 70.307 mm, and the best a polynomial of degree 4 can do is 0.835 of that.

## Step 8: Baking costly shapes, and what each part costs

The user encouraged compiler work that keeps scenes simple and makes them fast. Costly shapes are now sampled into a 3D texture on load, without a word in the scene.

### Prompt Context
**User prompt (verbatim):** "don't hesitate to also consider compielr optimizations and changes to the IR or annotations or other ways of having clean input code but highly performant output code"
**Assistant interpretation:** The compiler should find the fast form. Annotations are the last resort.
**Inferred user intent:** Clean scenes and no manual tuning.
**Commit (code):** 5104eff

### What I did
- `src/render/bake.ts`: shapes above a cost limit go into one shared 3D texture, four to a slab, one per channel. Within two errors of the surface the exact function is still asked, so the surface does not change.
- Light wanders inside a material only where the camera sees it directly. Later bounces use a matt surface of the same colour.
- `scripts/baking.ts` and `scripts/ablate.ts` measure the effects.

### Why
- Most steps of a ray are far from any surface, where a slightly wrong distance is as good as the exact one.

### What worked
| Scene | Before | After |
| --- | --- | --- |
| Tall, baking | 112.5 ms | 97.4 ms |
| Reference, baking | 85.6 ms | 73.1 ms |
| Tall, scattering at first sight only | 110 ms | 84 ms |
| Reference, scattering at first sight only | 82 ms | 60 ms |

- Times are per sample. Brightness changed by 0.02% with baking and by less than 0.1% with the scattering rule.

### What didn't work
- The first voxels were 5.17 mm, too coarse to answer anything near a surface.

### What I learned
- I expected more than 1.15 times from baking. The rest of the time is in scattering walks (about 45%), not in distances.

### What was tricky to build
- The texture must never claim more room than there is. Its error is measured and subtracted.

### What warrants a second pair of eyes
- The error is measured at sample points, not proved.

### What should be done in the future
- Bake several shapes of a pile once when they share a form.

### Code review instructions
- `baked` and `near` in `src/render/kernel.ts`.

### Technical details
- Slabs are stacked along the shapes' height, because things on tables are flat.

## Step 9: The workbench

The page in the browser: a live picture, an editor, sliders, the preset gallery, and tabs that show what the compiler did.

### Prompt Context
**User prompt (verbatim):** See Steps 1 and 3 ("implement as workbench", "make a ton of presets in the IDE").
**Assistant interpretation:** One page, no framework beyond Preact-style JSX, the same engine as the scripts.
**Inferred user intent:** Change a scene and see it at once.
**Commit (code):** cc8705e

### What I did
- `src/app/`: stage (orbit, pan, zoom, views, timeline), editor with completions and problems at their line, knobs, gallery, Kernels, Stages and Reference tabs.
- `scripts/browser.ts` opens it in headless Chrome, runs a line of JavaScript and takes a screenshot.

### Why
- Numbers in a scene are data, not code, so a slider must not compile anything.

### What worked
- Changing `pancakes` to 7 reused all shaders and took 94 ms.
- A misspelt `.kelvn` gives "Error, line 11 … did you mean 'kelvin'?" and the last good picture stays.

### What didn't work
- Links from WGSL lines back to scene lines were missing for kernels that come from the pantry.

### What I learned
- Keeping the last good picture matters more than showing the error large.

### What was tricky to build
- A scene is a module the user is still typing. Every stage must be able to fail without taking the page with it.

### What warrants a second pair of eyes
- It was checked in Chrome only.

### What should be done in the future
- Show how the kernel changed when an edit does compile.

### Code review instructions
- `node scripts/build.mjs --serve`, then open port 8137.

### Technical details
- The page and the scripts share `src/render/engine.ts`. Only the GPU device comes from elsewhere (`src/node.ts`).

## Step 10: Sixty presets, and a cache that mixed up materials

Making many presets was the best test so far. Copper came out as plastic and neon tubes came out black, but only after certain other scenes.

### Prompt Context
**User prompt (verbatim):** "make a ton of presets in the IDE."
**Assistant interpretation:** Cover each part of the system, and look at every picture.
**Inferred user intent:** A gallery to play with, and proof of range.
**Commit (code):** 0ab922a, b51a1cd

### What I did
- 61 presets in 11 groups, rendered with `scripts/presets.ts` and looked at in contact sheets.
- Found the fault: the compiler leaves out terms that are 0 (metal, coat, glow), but the cache key said only "a number is here". Brass after chalk got chalk's kernel.
- Put what was left out into the key (`leftOut`), with `test/matter.test.ts`.
- Replaced the formula for light lost between rough facets with an integrated 16×16 table (`src/render/loss.ts`).

### Why
- Any decision the compiler takes from a value has to be part of the key.

### What worked
- 6 of the 7 new tests fail without the fix and pass with it.

### What didn't work
- My furnace test had passed for metal because of the same fault: it had been testing plastic. The true error for polished metal was +5.82%. With the table all roughnesses are within 0.21%.
- A rational fit (worst 0.25) and a log-polynomial fit (worst 0.076) of the lost light were both worse than the table (worst 0.0148).

### What I learned
- A check that passes at first try deserves a look at what it measured.

### What was tricky to build
- The fault depended on the order of scenes. One scene alone was always right.

### What warrants a second pair of eyes
- Other places that decide by a value. The sweep compiler's author has been told.

### What should be done in the future
- A test that loads every preset after every other kind of material.

### Code review instructions
- `leftOut` in `src/api/matter.ts` and `node --test test/matter.test.ts`.

### Technical details
- Table: axes √cos θ and roughness, rms error 0.0014. Loss at roughness 1, straight down, equals ln 2, as theory says.

## Step 11: A wider scene API, and pancakes that look griddled

The user allowed changes to the API at any point, then sent a photograph of real pancakes and asked what it would take. My answer was a list of six things. This step builds them.

### Prompt Context
**User prompt (verbatim):** "after all this work btw, would you extend / improve the JS API ? you're welcome to modify it at any point you want, if it serves the end result"

**User prompt (verbatim):** "[Image #5] what would it take to have realistic looking pancakes like this?"
**Assistant interpretation:** Let the scenes show what the API lacks. Then match the photograph.
**Inferred user intent:** An API that stays pleasant while the pictures get better.
**Commit (code):** b51a1cd, a248209

### What I did
- API: `.on`, `.restOn`, `row`, `around`, `curve`, `c.frame`, `s.inView`, `.slope`, a `griddle/patterns` module, and errors for every misspelt setting.
- Pancakes: browning in islands with pale rims (`griddled`), a film of syrup that fills the relief (`.wet`), piles that fan out, a softened butter pat, a linen cloth.
- Liquids: `.push`, `.tension`, `.cool`, on hooks the solver's author added.

### Why
- The photograph differs from my earlier stack in browning, wetness and disorder, more than in lighting.

### What worked
- The preset `breakfast-griddled` is close to the photograph in colour, gloss and layout.

### What didn't work
- `scatter` swallowed errors and placed fewer pieces: 22 of 38 blueberries and 0 of 9 raspberries. It now says "found room for x of n" and passes real errors on.
- A highlight showed a dot pattern. I first blamed the denoiser. The cause was that the coat was asked for in only 6% of samples; it now gets a third of the first bounces, with the weights corrected.
- `a.at().blend(b)` moved `b` into the frame of `a`.

### What I learned
- Silent repair hides faults. Every one of these was found by eye, late.

### What was tricky to build
- The outline noise of a pancake was infinitely steep at its centre. It now fades in towards the rim, and slopes fell from 3.2, 10.5 and 24.5 to 1.7, 1.8 and 1.7.

### What warrants a second pair of eyes
- On scattering material the two ways of asking for the coat differ by 0.95% in blue. The limit in the test is 1%.

### What should be done in the future
- Light scattering inside simulated liquid, and steam. Neither exists.

### Code review instructions
- `presets/breakfast-griddled.scene.js` first: it is the shortest way to see the API.

### Technical details
- 1000×750, about 220 ms per sample.

## Step 12: A picture log, and water that was black

The user asked for a page to follow the work on. A subagent finished and tested it while I went on. The first picture I posted about a fault was the black water, which turned out to affect every glass object with flat faces.

### Prompt Context
**User prompt (verbatim):** "can you run `slop help --all`, and create a small app and jsverbs to push images to slop.manuel.playback.scapegoat.dev as you render and all, so I can follow your progress? basically a bit like a tumblr I can follow as you work, with some additional info what each image is about."

**User prompt (verbatim):** "you can do that in a subagent maybe? also, maybe study in ~/code/go-go-golems/slop-computer and ~/code/go-go-golems/glazed or go-go-goja if there is a way for jsverbs to take actual filenames / read file content as arguments ? because I think currently the data needs to be passed through stdin"
**Assistant interpretation:** Post as I go, and hand the plumbing and the question to a subagent.
**Inferred user intent:** See progress without asking.
**Commit (code):** 3344ea6, f05a841, ba4dcf1

### What I did
- `feed/` (page, actor, verbs) and `scripts/post.ts`. The answer to the file-name question is in `reference/slop-verbs-file-arguments.md`.
- Coloured each path by how it ended, in a copy of the source: in the water nearly all ran out of their 48 steps. Then by what they spent steps on: hits of the tank that changed nothing.
- `normalAt` measures the slope around the point when the derivative is 0.

### Why
- On a flat face the distance can be exactly 0, and there `max(q, 0)` and `min(q, 0)` both have slope 0. The normal fell back to "up", so a ray on a wall was moved along it, never into it.

### What worked
- A clear box in a white room now vanishes:

| Shape | Before | After |
| --- | --- | --- |
| Box | −21.30% | −0.01% |
| Tank | −35.74% | −0.05% |
| Tank from the front | −55.20% | 0.00% |

### What didn't work
- The actor used a global `Buffer`, which slop actors do not have, so every post failed until it came from `use('buffer')`.
- My first version of the test called `lookAt`: `the camera has no 'lookAt': did you mean 'look'?`
- Syrup films on the pancakes are lumpy and torn, with and without surface tension. They are thinner than a cell. The solver's author is working on it.

### What I learned
- The old furnace test used a ball, which has no flat face. The tests now have both.
- A made-up normal is worse than a coarse one.

### What was tricky to build
- My first guess was wrong: I expected repeated hits of the water's own surface. Colouring the paths by what they spent their steps on showed that it was the glass.

### What warrants a second pair of eyes
- Other uses of the derivative that divide by its length, such as the solver's walls.

### What should be done in the future
- Rewrite `max` and `min` derivatives at a tie as the average of both sides, which would remove the case.

### Code review instructions
- `normalAt` in `src/render/kernel.ts` and `node --test --test-name-pattern='flat faces' test/render.test.ts`.

### Technical details
- The page is on the user's slop server at `/griddle`. The host name is not in the repository.

## Step 13: The guide, a careful reader, and light that varnish lost

The implementation guide is written, around one small scene that is followed from its text to the pixel. A test reader who had
seen neither the code nor this diary read it first without, then with the source. The report held 15 errors and 15 places
where a newcomer would stop. Some of the errors were not in the guide but in the code it described.

While looking into a speckled thumbnail I compared three ways to find bent light, and photon mapping was darker than path
tracing. My first series of ten measurements showed nothing wrong. The scene that did had a varnished table, which the test
scenes and my series lacked.

### Prompt Context

**User prompt (verbatim):** "are you continuing to push to griddle slop app?"

and shortly after: "write this down in AGENTS.md (alongside other things you think are useful to remember)"

The guide itself belongs to the request quoted in step 1.

**Assistant interpretation:** Post while working, not only at the end, and make that a rule that later sessions find.

**Inferred user intent:** Follow the work without having to ask.

**Commits (code):** 5d025cf (AGENTS.md, the example's preset), 4cea844 (varnish), c0e006a (settings and reference)

### What I did
- Wrote `design-doc/02-griddle-implementation-guide-for-new-contributors.md` and the preset `basic-bumpy`.
- Had a fresh agent review the draft, checked its corrections against the code, and worked them in.
- Wrote `AGENTS.md`: the picture log first, then what cost time so far.
- `src/render/kernel.ts`: photons keep the cosine they arrived with, `gathered` takes off what a coat reflects, and a path
  carries `own`, the part of its last bounce that the photon map does not hold.
- `settings` moved to `src/problem.ts` and is now called by coat, sheen, scatter, clear, wet, flow, cool, range, count and
  `scatter()`.
- `reference()` in `scripts/build.mjs` finds the verbs it lost, and the constructors of `shape` and `light`.
- New `test/api.test.ts`; a fourth scene in the photon test; `render.ts` creates its output folder.
- Gave the note about slop verbs frontmatter and a number: `reference/01-slop-verbs-file-arguments.md`.

### Why
- A path that had met something matt and then glass ignored the lamp, since the photon map holds that light. The map holds
  only the matt part. What a varnish mirrored of the lamp was counted by nobody.

### What worked
- Varnished floor, photons against paths: -9.63% before, -0.30% after. With five seeds each: -0.08% ± 0.22% (ball) and
  -0.04% ± 0.30% (lumpy glass).
- The new test on the old shader: -8.63%, -9.49%, -9.20%, and about -36% in the brightest twentieth. On the new one: -0.05%.
- `test/render.test.ts` 7 of 7, `test/api.test.ts` 3 of 3, and all 66 presets build with the stricter settings.

### What didn't work
- `Expected a semicolon` (`ERR_INVALID_TYPESCRIPT_SYNTAX`) at `kernel.ts:466`: a comment with backticks inside the template
  literal that holds the shader.
- `DOMException [AbortError]` twice, in scripts that ran while another job used the GPU. The same command ran fine afterwards.
- Three renders of the syrup scene in one command took longer than two minutes, mostly simulation. A still blob showed the
  same fault in seconds.
- I thought the glow was still too dim after the fix. Measured in linear light it was not: 0.329 against 0.326.

### What I learned
- The tests for photons all stood on chalk. A comparison of two methods proves nothing about cases that are not in it.
- Proved slopes for the pancakes are infinite today, not 6.3 as I remembered. Only the measured slope makes them drawable.

### What was tricky to build
- The two halves have to add up exactly. `gathered` uses the reflection of the coat as seen from the eye, and
  `evalSurface` uses it at the half angle. `own` therefore subtracts what the map used, not what `evalSurface` calls matt. It
  can be slightly negative in places, and the sum is still right.

### What warrants a second pair of eyes
- `own` survives a bounce off polished metal, because the light still belongs to the last surface that was not a mirror.

### What should be done in the future
- Check the options of pantry assets, such as `pancake({ raduis })`, which still pass silently.
- Find out why the proof for the pancakes is infinite.
- The golden speckles of small lamps in varnish far out of focus.

### Code review instructions
- Start with `radiance` in `src/render/kernel.ts`, at `var own`, then `gathered`.
- `cd griddle && node --test test/render.test.ts`, and `node --test test/api.test.ts`.

### Technical details
```
own = (f - matt) / f
matt = color (1-metal) (1-F) (1-Fc) (1 - coat F(wi)) cos / pi
```

## Step 14: A view into the liquid, skin with real depth, and syrup as a film

The request was a picture as close to reality as I can make it. Two things kept the pancakes looking painted: their relief
only bent the light, and their syrup was a tint. Both are real shape now. The syrup is solved as a film half a millimetre
deep on the surface of each cake, which the particle solver, with cells of 2 mm, cannot do. On the way came a view that
shows the simulation itself, and noise on the CPU that is twenty times faster.

### Prompt Context

**User prompt (verbatim):** "ok, so how about making a photorealistic pancake scene, with proper texture, etc... basically as close to reality as you can"

**User prompt (verbatim):** "can you overlay simulation data to the image, like the cells or other metadata that would allow you to more easily visualize / inspect the fluid simulation, without having to do the whole raytracing thing?"

**User prompt (verbatim):** "i feel it'smissing 3d texture / grain / like it's an irregular surface with little crevaces and such"

**User prompt (verbatim):** "remember to frequently slop publish your progress" and "the more frequent the better"

**User prompt (verbatim):** "why not post with `slop` CLI + jsverb?"

**Assistant interpretation:** Get as near to the reference photo as possible, see into the simulation cheaply, and post often.

**Inferred user intent:** Judge the picture against a photo, not against earlier renders, and follow every stage of it.

**Commits (code):** 1689e89 (`chart` op), d14cf37 (inspect view), 1edb2ee (charts from lambdas, fast noise), 6d0c082 (`drench`)

### What I did
- `src/render/inspect.ts` and `scripts/inspect.ts`: solids as clay with one ray a pixel, particles coloured by speed,
  distance or age, and a cut that shows cells, solid cells and the drawn surface. In the workbench it is "Inspect the liquid".
- `chart(width, cells, p => value)`: a lambda compiled for the CPU, computed once on a grid and read by any kernel.
- `noised` and `noise1` in `src/lang/ops.ts` written out without arrays.
- `shape.relief`: a displacement of x and z that `settle` bends under and that a film can fill.
- `src/api/drench.ts`: the film solver. `scripts/film.ts` draws its maps.
- `wet({ over, cloud })`: a film whose surface is already part of the shape, and melted butter in it.
- `scripts/post.ts` keeps posts while the server is away and sends them with the next one. `render.ts --raw` leaves the
  denoiser out.

### Why
- The photo has three things a bump cannot give: shadows in crevices, browned parts that stand up at their edges, and syrup
  that fills hollows. All three need height.

### What worked
- Inspect: 25 to 33 ms a view on the breakfast scene. Its counts, speeds and distances agree with the particles.
- Noise: 1150 ns before, 54 ns with the slope and 35 ns without, on 300,000 points with not one different bit. A cake with
  a relief of 1000 x 1000 points built in 1.1 s, where it took 15.9 s.
- Film solver against theory: radius of a spreading puddle 48.0 mm against 46.8 (60 s) and 57.2 against 55.7 (240 s);
  depth of a puddle at rest 1.37 mm against 1.34; no syrup lost from the top cake to the dish (within 0.2%).
- Tying the colour to the grain: crests touched the pan and are brown, hollows stayed golden. It gave the specks at the
  edges of the browned islands without any extra pattern.

### What didn't work
- First relief: cracks along the zero lines of noise looked like worms, or leather. Grain with few cracks looks right.
- The nine neighbours each bubble asked were not what made building slow. Noise was: every call made about 60 arrays.
- The film's first time step showed as a checkerboard. My limit for it was for one dimension. Then it was stable and took
  97 s. Taking the curvature from heights smoothed once removes the shortest waves, which set the limit: 8.5 s.
- Syrup poured on the top cake only stays there for minutes. That is right, and wrong for the picture. The stream now
  wanders over the lower cakes and the dish too.
- The puddle was too shallow by the square root of two. I had set the full pressure at its foot against the contact force,
  where the balance has the mean pressure.
- `dial tcp …: connect: connection refused` from slop for a few minutes, while the server was being replaced.
- A render in the foreground ran into my own limit of two minutes and left no picture.

### What I learned
- The denoiser hides exactly what this step was about. A picture is only judged without it.
- A stack of thin, wet things is a graph of surfaces. Unrolled into flat maps, one per piece, each is an ordinary grid.

### What was tricky to build
- Unrolling. Outside a cake's rim the map goes on down its side: a point belongs to the map radius r + k (top - y). It is one
  formula, so the shape, the matter and the solver all use it, and none of them needs to know where the side begins.
- The film has to be the shape's surface and still know the relief below it, for its thickness. Hence `over`.

### What warrants a second pair of eyes
- `flux` and `run` in `drench.ts`: the limiter takes at most a fifth of a cell's film through one edge in one step.
- Puddles deeper than 1.6 mm flow as if they were 1.6 mm deep. That slows the start of a pour.

### What should be done in the future
- Run `drench` on the GPU. It takes 8 to 10 s of the 13 s a scene needs to build, and turning its knobs costs that again.
- The unexplained factor of five in the speed of the pancake scenes.

### Code review instructions
- `src/api/drench.ts` from `unroll` down, then `filmed` in `src/api/pantry.ts`.
- `node --test test/drench.test.ts` (CPU only), `lockf -k out/gpu.lock node --test test/inspect.test.ts`.
- `node scripts/film.ts <scene.js>` shows the maps.

## Step 15: Colours as knobs, a stack in the dark, drops that are not beads, and light that went missing

Three requests came while the breakfast was rendering: colours as parameters, a tall stack like a new photo, and a complaint
about the drops. The stack needed syrup that runs down the sides of ten cakes and hangs between them. Getting there found
faults in the film solver, in how a bent cake finds its colours, and in the renderer, where 12% of the light that enters a
white scattering body never came out.

### Prompt Context

**User prompt (verbatim):** "can you make parameters be colors and not just sliders/ checkboxes? that's probably useful too."

**User prompt (verbatim):** "ok, after that, let's go back to a stack like this; [Image #7]"

**User prompt (verbatim):** "[Image #8] what are these drops? did you already handle them? they're quite unrealistic"

**User prompt (verbatim):** "the drops just don't look realistic, do you see that?"

**Assistant interpretation:** Make colours as easy to turn as numbers. Then match a photo of ten cakes on black with syrup
running down, with hanging syrup that looks like syrup.

**Inferred user intent:** The picture is judged by its weakest detail, so that detail comes first.

**Commits (code):** 48e4bd1 (colour knobs, drawn film equals solved film), deec7ff (stack, film edge, dough coordinates, light)

### What I did
- `s.color` existed, but 8 of 67 scenes used it. It now takes swatches; the workbench has a hex field; every "#rrggbb" in
  the text has a picker in front of it. 27 scenes have a colour knob. `test/knobs.test.ts`: each must change something and
  compile nothing.
- `clear()` on something already clear changes only what it names. `matter.shade(k)`: the same matter, darker.
- `fluffyCake`: tall pale sides with pores and a torn line, crust where the pan was. `scene-dark` is the stack.
- `drench` reports each ribbon that leaves a rim: where, how wide, how much a second, and what lies below. `hanging` makes a
  bridge, a thread or a tongue of it.
- Film edges pull themselves straight (`NOTCH` in `drench.ts`): a dry cell's resistance depends on its wet neighbours.
- A settled piece gives its matter the point as it was before bending (`was` in `matter.ts`).
- `walk` in `render/kernel.ts` asks once per step whether the next place is inside, and a lost walk leaves where it entered.

### What worked
- Turning a colour does not solve the film again, because it is no part of the film's key.
- Cutting the real drops out of the photo and building them alone, in a scene that loads in two seconds.
- Resting depth of a puddle with the new edge rule: 1.33 and 1.35 mm, theory 1.34.

### What didn't work
- The first drops: opaque pink balls on a stem. The second: a disc, because the neck was built upside down, outside its box.
- Ribbons came out striped. I took it for waves that nothing levels on an upright side, and damped those. The stripes stayed:
  each edge cell decided alone whether to get wet.
- Counting any extra wet neighbour as half a notch made a resting puddle 12% too shallow, since a slanted edge is a staircase.
- I blamed black pixels on walks that run out of steps. Measured, the noise was 0.189 before and 0.175 after. The walk was
  wrong, but it was not what I had seen.
- `a vector in a kernel has no .n`: the moved point had lost its normal, which broke every settled cake with a griddled skin.
  The knob test found it, by building those scenes.
- `.on(table)` puts a thing at the table's centre, and I had moved the table. The plate stood 8 cm too far forward.

### What I learned
- Syrup hangs in funnels, columns and tongues. A bead is what water does.
- A white room test only covers what is put in the room. No scattering body ever was.

### What was tricky to build
- The furnace test on a steep shape still lost 3.7%. Its grooves were narrower than the 60 micrometres by which rays step off
  a surface: the renderer's limit, not a fault of the walk. With grooves of 1 mm it loses 1.7%, of which 2% may be expected,
  because the inner colour is capped at 0.98.

### What warrants a second pair of eyes
- `walk` with a mean path much longer than the details of the shape: a step may cross a gap without noticing.
- `hanging` is a form fitted to a photo. Only its place, width and rate come from the solver.

### What should be done in the future
- The shader of the stack takes about 30 s to compile the first time.
- Thumbnails of all scattering things are a little too dark now and must be made again.

### Code review instructions
- `src/api/pantry.ts`: `hanging`, `fluffyCake`. `src/render/kernel.ts`: `walk`.
- `lockf -k out/gpu.lock node --test test/render.test.ts`, `node --test test/knobs.test.ts test/drench.test.ts`.

## Step 16: Half a picture blamed on noise, a shader that was too big, and syrup that could not get away

The close-up of the stack looked like pepper, and I had spent a while on its noise. The picture had hardly been sampled: my
report divided the time by the samples I had asked for, not by those that were taken. So the question was speed. The stack now
takes 209 ms a sample at 400×400 where it took 3094, and that is what made the pictures good, because syrup, crumb and light
could at last be judged. On the way, tests and pictures found four faults in the light and in the film.

### Prompt Context
**User prompt (verbatim):** see Step 15 ("the drops just don't look realistic, do you see that?"); this step continues it.

**Assistant interpretation:** Get the stack in the dark as close to the photo as possible, drops first.

**Inferred user intent:** A picture that can be taken for a photo, and an engine that stays clean and fast while getting there.

### What I did
- `scripts/render.ts` reports the samples that were taken, and the first run (the driver's compile) on its own.
- `render/bake.ts` is new. A costly shape is sampled into blocks of 9×9×9 along its surface only (0.40 mm for the stack, 92,000
  blocks, 145 MB, under a second). Empty cells know their side and how far the next block is.
- Rays ask costly shapes by their blocks alone. The tracer's shader no longer holds their formula, only colour and normal do.
- `solids` in `kernel.ts` is one loop for all objects, nearest box first; shadow rays stop at the first thing that is not clear.
- Even random numbers (Sobol, Owen-scrambled) for pixel, lens, lamps and the first two bounces.
- The first two clear surfaces are asked for their mirror image more often, with less weight: a window in syrup was grain.
- `fluffyCake`: small crumb is `relief`, so the film fills it and shines in one piece. `hanging`: flat section with round edges.
- `drench`: exact amounts at the change of a pouring interval; deep syrup moves by its real depth, in small steps of its own.

### Why
- Counting showed 466 runs of the crumb's formula per pixel, 4800 in the worst. With 54 left the time only halved. With the
  formula taken out of the shader altogether it fell to a third: the size of a shader costs, also where it does not run.

### What worked
- What-if copies of `src/` (no formula, no material, no normals), each timed: they said what would pay before I built it.
- Walking along one ray and printing what every level says. It ended two wrong guesses in one minute.

### What didn't work
- Making all rays of a group share one loop did nothing by itself (1335 → 1201 ms). I had been sure of it.
- A coarse grid with one number for its steepness. A jump somewhere in a cake made that number 22.7, steps became 22 times too
  short, rays ran out of them and flew through the cake: black spikes. I first blamed missing cells, then their sign.
- `steep is off by -3.1%` in the white room. I blamed rays that start inside, then missed cells, then the cap on the inner
  colour (0.2%). It was the shine: a scattering body took off the mirror share of the surface as a whole, a matt one facet by
  facet. At grazing angles that is far too much. Off by 0.4% now, and the test's limit is 1% instead of 3%.
- The syrup stood in a jagged mountain against the butter: the solver treats film deeper than 0.9 mm as 0.9 mm deep, to keep
  its steps long. With the real depth for everything it took 97,405 steps and 27.5 s; with small steps for the deep cells only
  13.5 s for ten cakes.
- `0.00003007081760568525`: 0.24% syrup too much. A step that crossed from one pouring interval into the next counted whole.

### What I learned
- Check the number of samples before looking for a cause of noise.
- Distance in empty space is geometry. It needs no bound on a slope, and cannot be spoilt by one.

### What was tricky to build
- Rays that leave a sampled surface were pushed off along the exact normal and may still be a hair inside. They get ten steps
  to come out before they count as buried (`HAIR`).

### What warrants a second pair of eyes
- `near()` in empty cells next to a block steps a quarter of a cell. Something thinner than 0.8 mm between two of the 27 places
  could be missed.
- Shapes with a box of more than 0.35 m² keep their formula, and the shader then holds it.

### What should be done in the future
- The film takes 13.5 s for ten cakes. Its cells could be solved on the GPU.
- Thumbnails must be made again: scattering things are brighter at their edges.

### Code review instructions
- `src/render/bake.ts` from the top; `near` and `solids` in `src/render/kernel.ts`; `sink` in `src/api/drench.ts`.
- `lockf -k out/gpu.lock node --test test/render.test.ts`, `node --test test/drench.test.ts`.

## Step 17: Next to the photo

With the render fast enough I could put it beside the photo and measure patches of colour. Most differences were in the scene:
the stream was still falling in the picture but had stopped ten seconds earlier in the simulation. Correcting that broke the film
in two places, and both faults had been there all along.

### Prompt Context
**User prompt (verbatim):** "are you still posting to slop?"

**Assistant interpretation:** Confirm that the posts arrive, not only that the script says so. Work on the stack continues.

**Inferred user intent:** To follow the work without having to ask.

### What I did
- Listed the log on the server (`slop on griddle-log post ls`): all posts had arrived, none waited in `out/unsent`.
- From the second bounce on a glaze is at least 0.45 rough (`kernel.ts`): half the grain on plate and marble.
- `scripts/hero.ts`: a long render that takes the GPU lock one turn at a time.
- `drench.ts`: pockets without a way out are walls; deep syrup on a side moves by its real depth and runs off the edge; at the
  end surface tension levels the drawn film (`draw`); pieces of less than 35 mm radius hang no ribbons.
- `scene-dark`: poured to the end, a dome of syrup over the butter as part of the stream, less light from the right.

### What didn't work
- Splinters in the shine: I gave the solver the true curvature of the cake. It got worse, the curvature on a 1.25 mm grid is
  mostly noise.
- The bead on the butter: I ruled out film correctly, blamed a ribbon hanging from the butter correctly, then set the limit to
  25 mm. The two cubes measure 28 mm, and the bead stayed.
- `sheet 9 deepest mm 143.74 cell 72 128`: a drop had landed in a pocket of one cell in a gap of 0.3 mm.
- 11 mm of syrup on an upright side: beyond 0.9 mm the solver let no more run off.
- My first test of the levelling said 17% where I expected nearly all. The levelling was right. The test counted only cells
  deeper than 0.3 mm and so left out the ridges.
- My first test for pockets passed on the old solver too: the cover lay so low that nothing was open.

### What I learned
- Running each new test on the old code found two of three tests that proved nothing.
- Chips of mirrored window are in the photo as well. Only their ragged outline was wrong.

### What warrants a second pair of eyes
- The film now takes 16.5 s for ten cakes (12.6 s before the deep cells on sides).
- The dome over the butter is modelled by hand, not simulated.

### Code review instructions
- `draw`, `spill`, `sink` and the pockets at the end of `unroll` in `src/api/drench.ts`; `node --test test/drench.test.ts`.

## Step 18: Cakes that broke

The largest difference that was left to the photo were the sides of the cakes. Enlarged next to each other it was plain that mine
looked like plaster. Three changes to `fluffyCake`, tried on three dry cakes that render in 12 seconds, brought more than all the
work on light before.

### Prompt Context
**User prompt (verbatim):** "where are we at now?"

**Assistant interpretation:** A status, in plain words, and then go on.

**Inferred user intent:** To know what works, what does not and what comes next.

### What I did
- `fluffyCake` (`src/api/pantry.ts`): pores are flat dents in clusters, in the crumb's own colour; fine lumps halved, large folds
  stronger; hollows where a piece broke out, with rough crumb inside; a ragged foot with thin crust.
- Ran all GPU tests one file at a time, taking turns with a long render: 75 pass, none fails.
- Brought the guide up to date: sampling along the surface, syrup as a film, measured numbers, known faults.

### What didn't work
- `basic-bumpy.scene.js Cannot read properties of null (reading '_compiled')`: I reported this preset as broken. It was my check
  script, which asked a floor without a matter for its matter. All 68 presets build.
- The first new sides were too smooth, with hardly a pore.

### What I learned
- Put a crop of the photo and a crop of the render next to each other at the same size, early. I had looked at whole pictures
  for hours and not seen the orange dots.

### What warrants a second pair of eyes
- Hollows make the shape steeper. The samples follow it (`render.test.ts` compares both on a cake), but `settle` and `unroll`
  see it only as finely as their own grids.

### Later in this step: the film in 11 seconds
A profile of the film solver showed 46% of the time in the small steps for deep cells, all as short as the deepest single cell
asks for. Two cells that exchange syrup can only come to one height, so the amount now follows from the exact answer for a pair,
and the steps are three times as long: 16.4 s to 11.4 s for ten cakes, volumes per cake the same within 2% where there is
more than 1 ml, film tests unchanged (`node --cpu-prof out/spike.ts ../src`).
