---
Title: Griddle implementation guide for new contributors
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
    - Path: repo://griddle/presets/basic-bumpy.scene.js
      Note: the example the guide follows
    - Path: repo://griddle/src/api/shape.ts
      Note: placement, contact and slopes
    - Path: repo://griddle/src/lang/front.ts
      Note: the builder that turns a lambda into GK
    - Path: repo://griddle/src/lang/program.ts
      Note: signature, cache, passes and slots
    - Path: repo://griddle/src/render/assemble.ts
      Note: structure and data of one shader
    - Path: repo://griddle/src/render/kernel.ts
      Note: the tracer
    - Path: repo://griddle/test/render.test.ts
      Note: white rooms, and photons against path tracing
ExternalSources: []
Summary: How Griddle works inside, from a line of a scene to a pixel, for a new contributor who knows JavaScript.
LastUpdated: 2026-12-21T17:12:41.304821-05:00
WhatFor: Understanding the system, finding the right file, making a first change.
WhenToUse: Before the first change to griddle/, and when a picture is wrong.
---

# Griddle implementation guide for new contributors

## What Griddle is

Griddle makes pictures of small things on tables: pancakes,
syrup, glass, berries. You describe a scene in a short
JavaScript file. Griddle simulates the liquids in it, traces
light through it, and shows a picture that gets cleaner while
you watch.

It runs in the browser on WebGPU. The same code runs in Node
for tests and for rendering files from the command line.

This guide explains how it works inside, for someone who knows
JavaScript but has not written a renderer, a compiler or a
fluid solver. After reading it you should be able to say what
happens between a line of a scene and a pixel, find the file
where each step happens, and make a first change safely.

Everything described here is implemented, unless a section says
otherwise. What is missing is listed at the end, under "Not
built" and "Known faults". The text describes the branch
`griddle-workbench` at commit `c0e006a`.

Paths starting with `src/`, `test/`, `scripts/` or `presets/`
are below `griddle/`. "The ticket" is the folder this document
lies in, `2026/12/21/GRIDDLE-001--…/`.

### Run it first

```bash
cd griddle
npm install
node scripts/build.mjs --serve
# open http://127.0.0.1:8137/ in Chrome
```

Click the scene's name at the top left to open the gallery, and
pick "bumpy". That is the example this guide follows.

Without a browser:

```bash
node scripts/render.ts \
  presets/basic-bumpy.scene.js \
  --size 640x480 --spp 200 --out out/bumpy.png
```

`spp` means samples per pixel: how many random light paths are
averaged for each pixel. More samples, less noise.

## The example

This is `presets/basic-bumpy.scene.js`, a ball of clay with a
lumpy skin. (The file breaks its lines in other places.)

```js
import { scene, shape, matter, light, noise,
  mm, cm, watt } from "griddle";

export default scene("bumpy", s => {
  const size = s.range("size",
    { min: 0.004, max: 0.02, value: 0.009 });
  const depth = mm(2);
  const clay = matter("clay")
    .color("#c77b4a").rough(0.6);

  s.put("floor", shape.table());
  s.put("ball", shape.sphere(mm(30))
    .displace(p => depth * noise(p / size))
    .of(clay)
    .on(s.floor));
  s.put("lamp", light.sphere(cm(5))
    .power(watt(20))
    .at(cm(-30), cm(40), cm(30)));
  s.camera(c => c.lens(mm(85), 8)
    .frame(s.ball, { up: 0.3, fill: 0.5 }));
});
```

Four things in it are unusual, and each has a section below.

- `s.range` makes a slider in the workbench. Inside the scene
  its result is a plain number.
- `p => depth * noise(p / size)` is a function of a point. It
  never runs as JavaScript while the picture is drawn. Griddle
  compiles it for the GPU.
- That function divides a point by a number. JavaScript cannot
  do that with arrays. The compiler can.
- `.on(s.floor)` moves the ball down until its real, lumpy
  surface touches the floor.

## Three ideas from outside

If you know these, skip to the next section.

### Distance functions

A solid is stored as a function: give it a point, and it returns
the distance to the solid's surface, negative inside. A ball of
radius `r` around the origin is `length(p) - r`. Such a function
is called an SDF, a signed distance function.

To find where a ray hits, evaluate the distance at the ray's
start. Nothing is closer than that, so you may step forward by
that much. Repeat until the sign changes. This is called sphere
tracing, or marching.

```
 ray start
   o------>o--------->o---->o->ox  surface
   |  d=6  |   d=9    | d=5 |2 |
   each step is as long as the distance there
```

SDFs suit us for three reasons. Two solids melt together with a
little arithmetic. A surface can be displaced by any function.
And a point can be asked whether it is inside, which glass,
milk and liquids all need.

### Path tracing

To find the colour of a pixel, follow light backwards. Send a
ray from the camera. Where it hits something, pick a random
direction in which the light could have come, and go on. When
the ray reaches a lamp or the sky, multiply its light by every
colour met on the way. One path gives a very noisy answer. The
average of many paths converges to the correct picture.

The craft is in choosing the random directions so that each
path carries much light, and in dividing by the probability of
each choice so that the average stays correct. A renderer that
gets this division wrong still makes a picture. It is only too
dark or too bright, which is why the tests matter so much.

### Particles and a grid

A liquid is a set of particles, each with a position and a
velocity. In each step they pass their momentum to a grid,
the grid applies gravity and the walls, and the particles read
their velocity back. The method is MLS-MPM. It has its own
document, design document 01 in this folder (`01-sweep-ir-….md`).

## The path of a scene

Five words first:

- A **lambda** is a function you pass to a verb, such as
  `p => depth * noise(p / size)`.
- **WGSL** is WebGPU's shader language.
- **GK** is the form a lambda has while it is being compiled. It
  has its own section.
- A **kernel** is one compiled function. Each shape has one, from
  a point to a distance. Each matter has one, from a point and a
  normal to colour, roughness, metal and so on. The file
  `src/render/kernel.ts` is not one of these. It holds the
  tracer, which calls them.
- The **slot buffer** is the array of scene numbers that the
  shader reads.

This is the whole system. The rest of the guide walks down
this diagram.

```
 scene text                         src/app/editor.ts
     |
     |  wrap every function        src/lang/instrument.ts
     v
 module runs as plain JavaScript   src/api/*.ts
     |
     |  SceneData: solids, lamps,
     |  liquids, camera, knobs
     v
 for each solid and each matter
     lambda -> GK -> passes        src/lang/*.ts
     -> WGSL text + numbers
     |
     v
 one shader, a few buffers         src/render/assemble.ts
     |
     +--> costly shapes sampled    src/render/bake.ts
     |    along their surface
     |
     +--> liquid simulated         src/sim/, src/sweep/
     |    into a 3D texture
     v
 photons, then camera paths        src/render/kernel.ts
     |                             src/render/engine.ts
     v
 denoise, tone, screen             kernel.ts: DENOISE,
                                   DISPLAY
```

Two words are used in a strict sense from here on.

- **Structure** is what decides the shader's text: which verbs
  were used, in which order, and the code of the lambdas.
- **Data** is every number that can change without changing the
  text.

The most important rule of the system is that moving a slider
changes only data, as long as the scene keeps the same parts. In
the example, moving `size` changes 6 of
the 33 numbers in the slot buffer, all of them copies of
`1 / size`. The 723 lines of shader stay the same, nothing is
compiled, and rebuilding the scene takes about 13 ms (measured
with `assemble` in Node).

## The scene API

Files: `src/api/scene.ts`, `shape.ts`, `matter.ts`, `light.ts`,
`liquid.ts`, `pantry.ts`, `patterns.ts`.

### Values that never change

`shape`, `matter`, `light` and `liquid` make values. Every verb
returns a new value and leaves the old one alone, so you can
keep half-finished things in variables and reuse them.

```js
const clay = matter("clay").color("#c77b4a");
const wet = clay.coat({ rough: 0.05 }); // clay is unchanged
```

A shape is a tree of nodes plus a placement. In the example the
ball is this:

```
ShapeImpl
  pos, rot      where it is
  matter        clay
  node  displace, fn = p => depth * noise(p / size)
          kid   sphere, args = [0.03]
```

Placement is kept outside the tree on purpose. Two pancakes in
different places have equal trees, so they share one compiled
function.

### Placing things

Nobody should have to compute that a plate's top is at
0.0182 m. Things are placed by relation:

| Verb | Meaning |
| --- | --- |
| `.at(x, y, z)` | its middle goes there |
| `.on(what, dx, dz)` | over it, then down to contact |
| `.restOn(what)` | straight down to contact |
| `pile(n, f)` | each on the one before |
| `scatter(n, o, f)` | strewn over something, apart |
| `row`, `around` | in a line, on a circle |
| `settle(pile, o)` | soft plates under gravity (pantry) |

The **pantry** (`src/api/pantry.ts`, imported as
`griddle/pantry`) is a library of ready-made food, dishes and
matter. It is written as a scene module, with the same verbs you
use.

Contact is computed from the distance functions themselves, on
the CPU. `heightAt` and `dropGap` in `shape.ts` evaluate the
compiled function as JavaScript. That is why every kernel can
also be printed as JavaScript.

### Knobs

`s.range`, `s.count`, `s.color`, `s.toggle` and `s.pick` make a
control and return its value. When a control moves, the workbench
runs the scene function again with the new value. There is no
reactive machinery, and `if (n > 3)` just works.

### Mistakes are data

A misspelt verb must not fail silently or far from its cause.
Every value is wrapped in a proxy (`guard` in `src/problem.ts`)
that turns an unknown name into a `Problem`:

```js
{ code: "no-verb", severity: "error",
  message: "the camera has no 'lookAt': "
         + "did you mean 'look'?",
  file: "t.scene.js", line: 4, col: 286 }
```

The editor underlines it, a test can assert it, and an agent can
read it. Settings objects are checked in the same way, by
`settings` in `src/problem.ts`. If you write a verb that takes
one, call it there. The options of pantry assets, such as
`pancake({ radius })`, are not checked yet.

When you add a verb, give it a one line `/** … */` comment. The
workbench's Reference tab and the editor's completions are made
from those comments (`reference` in `scripts/build.mjs`), and
`test/api.test.ts` fails if one is missing.

### Where to look things up

The Reference tab lists every verb. The larger groups are:

- **Shapes:** `sphere box cylinder capsule torus cone lathe
  prism curve field table`
- **Combining:** `join blend cut keep shell squash stretch warp
  displace`
- **Matter:** `color rough metal ior coat sheen film scatter
  clear glow bump wet flow`
- **Liquid:** `fill pour detail within warm push tension cool`
- **Scene:** `put camera inView sky look clock about`

## Reading a function's closure

File: `src/lang/instrument.ts`.

The compiler receives `p => depth * noise(p / size)` as a
JavaScript function. It can get the text with `toString()`, but
not the values of `depth`, `noise` and `size`. JavaScript has no
way to read another function's closure.

So the text of a scene is changed before it runs. Every function
in it is wrapped:

```js
// what you wrote
p => depth * noise(p / size)

// what runs, slightly shortened
__k(7, p => depth * noise(p / size),
    () => ({ depth, noise, size }))
```

`__k` returns the function unchanged. In a `WeakMap` it notes
the syntax tree and the second function, which reads the
captured variables when it is called. Such a function is called
a thunk. (The real one uses getters, so that each variable is
read only when somebody asks for it.)

This has three consequences:

- Nothing is compiled until a verb asks for it. `displace` looks
  up its lambda and compiles it. `pile` just calls the function
  it was given. The same wrapping serves both.
- Line numbers do not move, so errors point at your line.
- The compiler sees values, not names. If you pass a function
  from the pantry into a lambda, the compiler follows it into
  its own closure.

## GK, the kernel IR

Files: `src/lang/ir.ts`, `ops.ts`, `front.ts`.

An IR (intermediate representation) is the form a program has
inside a compiler. Ours is called GK. It is defined on
`@go-go-golems/compiler-toolkit`, which supplies values, blocks,
rewrite rules, passes and history.

A GK kernel is one block with no loops and no branches. The
builder in `front.ts` walks the syntax tree once, as an
interpreter would, except that its numbers are IR values. This
is what it makes of the example (derivatives left out):

```
%2  = in p:v3             the point
%3  = length %2
%4  = slot 0:f            the radius, 0.03
%5  = sub %3, %4
%6  = bound %5, %2, lip=1
%7  = slot 1:f            size
%8  = splat %7            as a vector
%9  = div %2, %8
%10 = noise %9
%11 = slot 2:f            depth
%12 = mul %11, %10
%13 = sub %6, %12         the distance
```

What to notice:

- `in` is what differs from point to point.
- `slot` is a number captured from the scene. The code says
  "slot 1". The value 0.009 is stored elsewhere.
- `bound` is a promise. Read it as "%5 changes at most 1 times
  as fast as %2, the point". The sphere made it. A later section
  uses it, and the printers skip it.
- Every value has a type: `f`, `b`, `v2`, `v3` or `v4`. This is
  how `p / size` works. The builder sees a `v3` and an `f`.

How the rest of JavaScript is handled:

- A call is inlined.
- A `for` loop whose count is known is unrolled, up to 256
  turns. Any other loop is an error that says so.
- `if` runs both sides, for every point. A flag called `live` is
  true for the points that take the branch. An assignment under
  it becomes `x = select(live, new, old)`, a ternary that
  computes both of its values.
- When a number is needed to shape the code, such as a loop's
  bound, it is **frozen**: read now, and remembered as part of
  this program.

The meaning of every op is written once, in the tables of
`ops.ts` and `ir.ts`. The interpreter, the WGSL printer and the
JavaScript printer all read them there.

## Optimising and caching

Files: `src/lang/program.ts`, `passes.ts`, `rate.ts`.

### The signature

Compiling one kernel takes a few milliseconds. A slider asks for
sixty rebuilds a second. So the first question is always whether
this kernel exists already. `signature` prints the tree with
each number replaced by `#`:

```
displace, sphere(#),
  λ1fl41…@bumpy.scene.js:8:46 {depth:#, noise, size:#}
```

(shortened here). The lambda is named by a hash of its text and
by where it stands. Equal signatures mean equal code. Only the slot
values have to be read again.

```
compile(tree):
  key = kind + signature(tree)
  if cache has key, and its frozen values still match:
      program = cache[key]            # microseconds
  else:
      program = build, optimise, print
      cache[key] = program            # milliseconds
  return program + slot values read from the tree
```

**A trap.** The matter kernel leaves out terms that are 0. Chalk,
for example, gets no code for metal. That is a decision made from a
value, and the signature hides values. For a while brass came out
as chalk if chalk was compiled first. The rule is: *if you
decide anything from a captured value, put the decision into the
key, or freeze the value.* See `leftOut` in `matter.ts` and
`test/matter.test.ts`.

### The passes

`pipeline` in `passes.ts` repeats five small passes until
nothing changes: fold constants, apply identities such as
`x * 1 = x`, take components out of vectors, turn a division by a
slot into a multiplication, and merge equal values. Values that
nobody uses are dropped.

Rules are written as patterns:

```js
.rule('select-not')
  .match('select(not(c), x, y)')
  .to(({ c, x, y }, b) =>
    b.select(c, y, x, { ty: tyOf(x) }))
```

### Rates

A value that depends only on slots is the same for every point.
It is wasteful to compute `1 / size` for each step of each ray.
`splitRates` gives each value a rate:

```
rate 0  constant      known when the code is built
rate 1  only slots    once per object, on the CPU
rate 2  needs p       at every point, on the GPU
```

Each value of rate 1 that is used by a value of rate 2 becomes a
new slot. After that the passes run once more. In the example,
with its derivatives, 66 operations were built. 50 are left for
the GPU, and five values are computed on the CPU, among them
`1 / size`.

In the shader below, `S` is the slot buffer, and `o` is where
this object's numbers begin. Slot 0 is the radius. Slots 1 to 3
hold `1 / size`, three times, because `p` is multiplied by it as
a vector. Their value is 111.1, not 0.009. Slot 4 is `depth`.

```wgsl
let v0: f32 = length(p);
let v1: f32 = S[o + 0u];
let v2: f32 = (v0 - v1);
let v3: f32 = S[o + 4u];
let v4: vec3f = vec3f(S[o + 1u], S[o + 2u],
                      S[o + 3u]);
let v5: vec3f = (p * v4);
let n0: vec4f = noised(v5);
```

Slots are numbered in the order of their use. Two objects that
differ only in numbers print the same text and share one GPU
function. The Kernels tab of the workbench shows all of this for
any scene: the IR before and after, the WGSL, and the scene line
each shader line comes from.

## Two questions a kernel can answer about itself

A compiler that knows what a program means can derive other
programs from it. Two of these carry the renderer.

### Its derivative

File: `src/lang/grad.ts`.

A surface's normal is the direction in which the distance grows
fastest, its gradient. The usual way is to evaluate the distance
at four or six nearby points. This costs four to six times as
much, and the spacing is always wrong for some feature.

`gradient` walks the kernel and appends the derivative of each
value, by the chain rule. The normal is then exact, and it
shares work with the distance. Noise, for example, returns its
value and its gradient from one walk, `noised`. `along` gives the
derivative in one direction. Applied to a gradient it gives the
curvature, which so far only a test uses.

There is one catch, found the hard way. A derivative can be 0
where the surface is fine. On a flat face of a box the distance
is sometimes exactly 0, and there both `max(q, 0)` and
`min(q, 0)` have slope 0. `normalAt` in `kernel.ts` therefore
measures the slope around the point when the derivative vanishes.
Before it did, clear water in a glass tank rendered black.

### How fast it can change

File: `src/lang/bounds.ts`.

Marching is only safe if the distance never overstates the room
around it. A displaced ball breaks this rule: its value can
change faster than the point moves. If it changes at most `L`
times as fast, steps of `distance / L` are safe. `L` is called a
Lipschitz constant.

`bounds` computes, for each value, the smallest and largest it
can be over the object's box, and its `L`. The rules are those of
interval arithmetic. For `a * b`, for instance:

```
L(a * b) = L(a) * max|b| + L(b) * max|a|
```

For the example the proof gives 2.07. The proof adds up worst
cases that never happen together, so it is often far too careful.
For the syrup pool of `breakfast-griddled` it says 19. For its
pancakes it finds no limit at all. Steps divided by such numbers
would hardly move.

So `_compiled` in `shape.ts` also measures. If the proof gives at
most 1.3, it is used. Otherwise the slope is measured at 700
points, a margin of 20% and 0.05 is added, and the smaller of
this and the proof is used. That gives 1.63 for the example, 2.6
for the pool and 1.7 for the pancakes.

A sharper spot could hide between the 700 points. The marcher
looks for a change of sign, so the worst result is a missed
sliver. If you see one, `.slope(k)` sets the number by hand.

The tracer uses at most 6. A steeper shape gets a warning in the
editor and may show holes.

The bounds have other uses. They find a displacement that has no
largest value, warn about steep fields, and give the box of a
displaced shape.

## From a scene to one shader

File: `src/render/assemble.ts`.

`assemble` turns the scene into text and buffers. The text holds
one function for each distinct shape and matter, and a `switch`
that picks one:

```wgsl
fn sdf_0(p: vec3f, o: u32) -> f32 { … }
fn sdf_1(p: vec3f, o: u32) -> f32 { … }
fn sdfD(id: u32, p: vec3f, o: u32) -> f32 {
  switch id {
    case 0u: { return sdf_0(p, o); }
    case 1u: { return sdf_1(p, o); }
    default: { return 1e3; }
  }
}
```

Behind the generated part comes the fixed part, the tracer from
`kernel.ts`.

Each object has a record of 144 bytes (`STRIDE` counts it in
numbers):

| Field | Holds |
| --- | --- |
| `r0 r1 r2` | rotation, and position in `w` |
| `lo hi` | its box; `lo.w` is 1 / L, L from 1 to 6 |
| `med` | absorption and index, if clear |
| `ix` | shape function, slots, matter, slots |
| `fl` | flags: clear, exact gradient, throws caustics |
| `bk` | corner of its box, its place in the index of samples |

If the text is the same as before, the GPU pipeline is reused
(`Engine.pipeline` keeps up to 80, by text). This is where
separating structure from data pays off.

## The tracer

File: `src/render/kernel.ts`. This is the longest file, and it
is worth reading with this section at hand.

### Finding a surface

`trace` asks `solids` for the nearest solid and then looks for a
liquid in front of it. `solids` tests the boxes of all objects,
then steps along the ray through the nearest one, then the next,
until no box begins before the best hit. It differs from the
textbook in four ways.

- It is **one loop**. Every turn asks one distance, for whichever
  object this ray has come to. A graphics card runs rays in
  groups that wait for each other. With a loop of steps inside a
  loop over objects, they would wait at every object.
- It stops at a **change of sign**, not at "close enough". A ray
  that starts on a surface, or inside glass, just looks for the
  next change. (One that starts inside something solid stops at
  once.)
- When the sign has changed, two steps of *regula falsi* (a
  straight line through the last two values) find the crossing.
- There is one call of the distance function in the whole loop.
  GPU compilers copy a function into every place that calls it.
  Bringing five places down to one cut the compile time of a
  large scene from 27 s to 5 s.

### Which medium am I in?

Many renderers keep a stack: entering glass pushes, leaving pops.
Rounding errors then lose track, and syrup that touches a glass
wall has no clean answer. Here nothing is remembered.
`mediumAt(p)` asks the distance functions which clear thing
contains the point.

Solids come before liquids. So a liquid may overlap the glass
that holds it, and it should. A small overlap avoids a gap of air
that would shine like a mirror.

```
        glass            water
   |#############|~~~~~~~~~~~~~~~
   |#########|~~~~~~|  both: glass wins
   |#############|~~~~~~~~~~~~~~~
```

At a surface of something clear the path asks for the medium on
the far side. If it is the one the path is in, nothing happens.
Otherwise the path is reflected or refracted by Fresnel's
equations, chosen at random by their share. Along the way light
fades with `exp(-sigma * distance)`.

### Surfaces

`Mat` holds what the matter kernel returned for a point: colour,
roughness, metal and so on. `lobes`, `evalSurface` and
`sampleSurface` are the model:

- **Matt body:** light sent evenly in all directions.
- **Facets:** the GGX model of tiny mirrors. `facet` picks only
  facets that the eye can see (Dupuy and Benyoub 2023).
- **Coat:** a second, clear layer of facets on top.
- **Sheen:** a soft rim for cloth and dust.
- **Film:** the colours of a soap bubble.

The facet model ignores light that bounces between facets, so
rough metal gets too dark. `loss.ts` holds a 16 x 16 table of
what is lost, computed by integration. `oneBounce` reads it, and
the missing light is given back. The table replaced a formula
that was wrong by 5.8% for polished metal.

### Asking the lamps

Random paths rarely hit a small lamp. So at each surface that is
not clear, the path also picks a lamp and asks how much light
arrives from it. The shader function `reach` estimates what each
lamp can contribute, and lamps are picked in proportion. (There
is also a method `Engine.reach` in `engine.ts`. It is unrelated
and advances a liquid.)

Now there are two ways to find the same light: hitting the lamp
by chance, and asking it. Counting both would be too bright. The
two are weighted by how likely each was to find it:

```
weight = a*a / (a*a + b*b)
  a  probability of the way used
  b  probability of the other way
```

This is multiple importance sampling (MIS). It appears in the
`lh.i >= 0` block of `radiance`, for hits by chance, and in the
block after `reachAll`, for lamps that were asked.

### Light inside things

A pancake is not painted yellow. Light enters it, wanders, and
leaves elsewhere, which makes its edge glow. `walk` follows this:

```
walk from the point where light entered:
  left = random flight length
  loop:
    d = distance to the surface
    if d says outside: leave here
    room = d / L            # a step that is surely safe
    if left >= room:
        move by room; left -= room
    else:
        move by left                 # a collision
        tint, turn to a random direction
        left = new random length
```

`L` is the Lipschitz constant from above. The distance function
helps here. If the flight is shorter than the room, it cannot
leave, and one evaluation settles it. Meshes have no such
shortcut. Walks are taken only at the first surface
the camera sees. Later in a path a matt surface of the same
colour takes its place. This changed the brightness by less than
0.1% and saved a quarter of the time.

### Caustics

The bright curve in a tea cup is light that a mirror or glass
has bent before it reached something matt. Camera paths almost
never find it, since they would have to hit the lamp by chance
through the glass. Paths from the lamp find it at once.

`photons` sends 131,072 photons with each sample, aimed at things
that bend light. When one has been bent and lands on something
matt, it is stored in a hashed grid. `gathered` looks up photons
around a point of the camera's path. The radius of this search
shrinks from pass to pass, so blur turns into noise, and noise
averages out (Hachisuka and others, 2008).

Light must not be counted twice, and none may be forgotten. Once a
camera path has touched something that is neither clear nor
polished metal (`landed`) and then passed glass (`bent`), it has found light that the map
may hold already. The map holds what the *matt* part of that
surface received. It does not hold what a varnish or a rough
metal mirrors. So the path carries `own`, the share of its last
bounce that was not matt, and counts only that share of the lamp.

For a while the whole lamp was left out. On a varnished table
this lost 9% of all light, and nobody noticed. The test with a
glass ball on varnish now covers it.

### Splitting colours

A prism bends blue more than red. How much is given by the Abbe
number of a glass, and a small number means strong splitting. A
scene sets it with `clear({ abbe: 36 })`. A path starts out
carrying all colours. When it first meets something with an Abbe
number, `part` picks one wavelength and multiplies by its colour. Scenes
without such things pay nothing.

### The lens

Rays start on a disc, the aperture, and meet at the distance in
focus. A small lamp far behind that becomes a large bright disc.
Too few random rays would hit the lamp, so `lampsThroughLens`
works the other way round. It picks a point on the lamp and joins
it to the pixel through the lens.

### After the light

`DENOISE` is an edge-avoiding wavelet filter (Dammertz and
others, 2010). It divides by the surface's colour first, so
texture stays sharp. How much it smooths depends on the measured
noise of each pixel, and it does less as samples come in.
`DISPLAY` applies exposure and a film curve.

## Sampling costly shapes

File: `src/render/bake.ts`.

Noise makes a distance expensive. The crumb of a pancake is a
formula of more than a thousand lines, and a pixel of a stack
used to ask it 466 times. So a costly shape is sampled when the
scene loads, but only along its surface:

```
   box of a shape, in cells of 8 steps

   | 2 | 1 | 1 | 1 | 2 |     block: a cell that the surface
   | 1 |###|###|###| 1 |            passes. 9x9x9 samples
   |###|   |   |   |###|     number: an empty cell. How far
   | 1 |###|###|###| 1 |            the next block is
```

1. `FIND` asks the formula at 27 places of every cell: is there
   a surface, or is all of it inside, or outside?
2. `FILL` samples the cells with a surface into blocks. A block
   has 9 samples on an axis, not 8, so that it can be read
   without its neighbours.
3. `CHECK` compares each block with the formula at 64 places,
   and measures how steep it is.
4. `gaps` computes, for every empty cell, the distance to the
   next block.

`near` then answers a ray:

```
near(object, q):
  if the object is not sampled:
      return formula(q) / (how steep it could be)
  cell = the one that q lies in
  if cell has no block:
      return its gap, negative inside
  return sample(q) / (how steep this block is)
```

The samples are the surface from then on. For a stack of ten
cakes they are 0.40 mm apart, and half of the blocks are off by
less than 0.04 mm. The colour, the normal and the relief still
come from the formula, at the place that was hit.

Two lessons are built into this. They cost a day.

- **The size of a shader costs, also where it does not run.**
  With sampling, the formula ran 54 times instead of 466, and
  the picture took half as long. Taking the formula out of the
  tracer's shader altogether brought it to a third.
- **Distance in empty space is geometry.** Before the gaps there
  was a coarse grid of distances, divided by one number for its
  steepness. A jump somewhere in a cake made that number 22, all
  steps became 22 times too short, and rays gave up and flew
  through the cake.

`worthBaking` in `assemble.ts` picks the shapes: more than 60
operations or a steepness of more than 3, and a box of less than
0.35 square metres. The test "a shape traced from its samples
stands where its formula says" compares both ways.

## Liquids

Files: `src/api/liquid.ts`, `src/sim/`, `src/sweep/`.

A scene says what flows, where it starts and how fine the cells
are:

```js
s.put("syrup", liquid(syrup)
  .fill(shape.cylinder(mm(42), mm(4))
    .at(0, top + mm(3), 0))
  .pour(j => j.from([0, cm(24), 0])
    .nozzle(mm(4)).perSecond(ml(12)))
  .tension(0.08)
  .detail(mm(2)));
s.clock({ seconds: 4, show: 2.6 });
```

`plan` in `src/sim/run.ts` turns this into a box, a time step and
a list of particles with the moment each is born. `LiquidRun`
then simulates 24 film frames a second and keeps each one, so
moving the timeline back costs nothing.

The tracer never sees particles. Each kept frame is turned into a
distance field in a 3D texture (`src/sim/surface.ts`), and
`marchLiquid` marches through that texture. To the rest of the
tracer, a liquid is one more clear or matt thing.

The equations are written once, in about 100 lines of JavaScript
(`src/sweep/mpm.ts`). A second compiler turns them into passes
over particles and cells. It has its own IR, the **sweep IR**,
because GK describes one point and cannot say "every particle
adds to its 27 cells". Each sweep operation holds a GK kernel, so
the two fit together. Read design document 01 before you change
anything there.

One practical rule: always advance with `Engine.reach`, never
with a single long `seek`. Queueing 80 frames at once looks like
a hang to the driver, which then takes the GPU away.

To see what a liquid does without tracing light, use
`scripts/inspect.ts`. It draws particles, cells or the surface,
coloured by speed, distance or age. The workbench has the same
view.

## Syrup as a film

File: `src/api/drench.ts`.

The particle solver works with cells of about 2 mm. Syrup on a
pancake is half a millimetre deep, so it would be a quarter of a
cell. `drench` therefore solves a different problem. A thin film
has only one unknown at each place, its depth `h`:

```
flow = h^3 / (3 * viscosity)
       * slope of (weight * height - tension * curvature)
```

The cube matters most. Twice the depth flows eight times as
much, which is why syrup runs in ribbons and thin places hardly
move at all.

```
 pour --> top cake --> its rim --> next cake --> ... --> dish
          a flat map   what runs   a flat map
          of its       off falls
          surface      down
```

1. `unroll` makes a flat map of each piece, with the side of the
   cake laid out around its top. A cell is open, covered by
   another piece, or the edge that syrup drips from.
2. `solve` goes from the top piece to the dish. On each map, depth
   moves from cell to cell, so that none is made or lost.
3. What reaches an edge becomes a source for the piece below. It
   is also noted as a **drip**, with its place, width and rate.
4. `draw` lets surface tension smooth the film at the end.
5. The depths become a **chart**, a small grid that a kernel can
   read. `filmed` in `pantry.ts` adds it to the cake's shape and
   colour. `hanging` builds a funnel, a thread or a tongue for
   each drip.

The drips' shapes and the dome of syrup where a stream lands are
modelled by hand. Everything else about the film is solved.

Three things to know before you change it:

- **`cap`.** The deepest cell sets the time step for all, by the
  cube of its depth. So the main step treats what is deeper than
  0.9 mm as 0.9 mm deep, and `sink` and `spill` move the rest in
  small steps of their own. Without them syrup stood 16 mm deep
  on a side where theory says 1.1 mm.
- **Pockets.** A few open cells between covered ones have no way
  out. `unroll` closes them. A single drop in one of them once
  stood 14 cm high.
- **The tests compare with theory** (`test/drench.test.ts`): a
  spreading puddle, a puddle at rest, a film running down a side.
  Run them after every change. They take half a minute and need
  no GPU.

## Gravity for soft things

File: `src/api/settle.ts`.

A pile of pancakes sags. Each cake is treated as a thin elastic
plate whose height is a polynomial of degree 4 over its disc,
which is 15 numbers. The whole pile has one energy:

```
  weight      heavy parts want to be low
+ bending     a plate resists being bent
+ squeezing   only where two things touch
```

The energy has a single minimum. Newton's method finds it on the
CPU, in 180 unknowns for a pile of twelve. The 15 numbers of each
cake then become data: the first raises or lowers it, the other
14 bend its distance function. A pile that settles differently
needs no new shader.

## The workbench

Files: `src/app/main.tsx`, `stage.ts`, `editor.ts`.

`Stage` owns the loop. Each animation frame it does a little of
everything and then waits for the GPU, so the page stays
responsive:

```
tick:
  if the text or a knob changed: reload
  if the window changed: resize
  simulate at most one liquid frame
  add one sample; if it took under 12 ms, up to 3 more
  show the picture
```

What happens when you type:

1. The editor reports the new text. `Stage.open` keeps only the
   latest version.
2. At the next tick, `load` wraps and runs the module, and
   `build` runs the scene function.
3. If anything throws, `toProblem` turns it into a `Problem`. The
   editor underlines it, and the last good picture stays.
4. `Engine.load` assembles the scene. It reuses the pipeline if
   the text is the same, and the simulated liquid if its key is
   the same.
5. The sample count returns to 0, and the picture builds up again.

While a knob moves, the picture is drawn at half size. The
exposure is kept, so the brightness does not jump.

## How we know it is right

A renderer can be wrong and still look good. So most tests
compare with something known.

| Test file | Compares with |
| --- | --- |
| `api.test.ts` | misspelt names, a complete reference |
| `lang.test.ts` | an interpreter, finite differences |
| `render.test.ts` | white rooms, a second method |
| `matter.test.ts` | the same kernel, compiled alone |
| `settle.test.ts` | statics and plate theory |
| `liquid*.test.ts` | known flows |
| `drench.test.ts` | theory of thin films |
| `chart.test.ts`, `inspect.test.ts` | the same thing, computed on the CPU |
| `knobs.test.ts` | nothing: it checks that turning a knob compiles nothing |
| `sweep.test.ts` | an interpreter of the sweep IR |

The best example is the **white room**. Put an object that
absorbs nothing into an evenly white room. Every path ends in
white, whatever happens on the way, so the object must vanish.
Any light that is lost or counted twice shows up as a shadow or
a glow. Measured:

| Object | Off by |
| --- | --- |
| Matt | 0.04% |
| Metal, all roughnesses | at most 0.22% |
| Glass ball | 0.05% |
| Glass box, tank | at most 0.07% |
| Something light enters | at most 0.44% |

The second good example is **two ways to the same answer**. Path
tracing without a photon map is slow but simple. With 1,536
samples it agrees with the photon map within about 0.3% over the
whole picture, in all four scenes of the test.

A test only covers the cases somebody thought of. The first three
of those scenes had a floor of chalk, so they could not see the
light that varnish lost. When you find a fault by eye, add the
case that shows it.

Run the tests in parts, since they share the GPU:

```bash
node --test test/api.test.ts test/lang.test.ts
node --test test/matter.test.ts
node --test test/render.test.ts
node --test test/liquid.test.ts
```

### When a picture is wrong

Do not guess. Make the shader tell you. This is how the black
water was found:

1. Copy `src/` to `out/dbg/`, and change `radiance` there.
2. Give each way of ending a path a colour, and return that
   colour instead of light. `radiance` follows a path for at most
   48 hits. Nearly all paths in the water had used them up.
3. Do the same for what the steps were spent on. They were hits
   of the glass that changed nothing.
4. Print the facts of such a hit as colours: its normal, its
   distance, its medium. The normal pointed up on a wall.
5. Fix it, and write the test that would have caught it. Check
   that the test fails without the fix.

The view menu of the workbench shows normals, surface colour and
depth, which is often enough.

## What came from where

Griddle builds on earlier work by the same group. Knowing what
was kept and what was changed on purpose saves you from "fixing"
things back.

**From Candela**, the path tracer in the repository
`go-go-golems/jig` (`import/candela` at `f867de4`): the workbench
layout with IR and shader views, units, the fluent style, and
many scene ideas. What was changed:

- Candela records field formulas with proxies, so you write
  `x.mul(2)`. Griddle reads the source, so you write `x * 2`.
- Its hash is `fract(sin(…) * 43758.5)`, which differs between
  GPUs. Griddle hashes integers (`pcg3`).
- It takes the medium from the object that was hit. Griddle asks
  the point, so liquids may touch glass.
- Its height fields march with a fixed factor of 0.6. Griddle
  measures each shape.
- Its normals use differences with a step of 0.0005. Griddle
  differentiates the kernel.

**From ctk-fx**, a compiler from JavaScript kernels to
WebAssembly: running a function on IR values, unrolling, the
`live` flag for branches, and ranges for values. New here are
vectors, captured values read from live closures, slots instead
of frozen constants, derivatives, and Lipschitz bounds.

**From compiler-toolkit** (npm, 0.2.0): the IR framework itself,
with rules, passes and the history of each value.

## Decisions

### Numbers are data

- **Context:** a slider must feel immediate, and GPU compilers
  need up to seconds.
- **Options:** constants in the text, recompiled in the
  background; or a buffer of numbers.
- **Decision:** a buffer. Only values that shape the code are
  frozen.
- **Consequence:** the GPU compiler cannot fold those numbers. The
  rate split wins most of that back.

### Source is read, not recorded

- **Context:** field formulas should be ordinary JavaScript.
- **Options:** proxies that record method calls; or parsing.
- **Decision:** parsing, with wrapped functions for the closures.
- **Consequence:** operators, loops and local functions work.
  Scenes must pass through `runModule`. A scene file imported
  directly by Node will not compile its lambdas.

### Distance functions, no meshes

- **Context:** food is soft, displaced and see-through.
- **Decision:** SDFs for everything.
- **Consequence:** contact, media and walks inside matter are
  simple. Each ray costs more, and there is no way to import a
  model yet.

### Measured slopes under a proved limit

- **Context:** proved slopes are several times too careful, or
  infinite.
- **Decision:** measure at 700 points, add a margin, stay below
  the proof.
- **Consequence:** faster, but no longer proved. `.slope(k)` is
  the way out.

### Photons only for what paths cannot find

- **Context:** a photon map blurs what it stores.
- **Decision:** store only light that was bent and then landed on
  something matt. Everything else is path traced.
- **Consequence:** two methods share the light, so each change to
  one of them needs the test that compares both.

### Few settings

- **Context:** the author of a scene should not tune the
  renderer.
- **Decision:** baking, slopes, photon mapping and exposure are
  chosen by the system. `s.look` can override the last two.

## Not built

- **Scattering inside a simulated liquid.** Cream is drawn with a
  matt body. Cloudy syrup is not possible.
- **Steam and smoke.**
- **More than one liquid in a scene.** A second one is ignored,
  with a warning.
- **Motion blur**, and photons that carry over between frames.
- **Importing meshes.**
- **Type checking.** The code is TypeScript, but no step runs
  `tsc`.

## Known faults

- In the particle solver, films thinner than a cell come out
  lumpy, with holes. Use `drench` for syrup on food.
- `drench` takes about 11 s for a stack of ten cakes.
- In the test with a coat on something light enters, two ways of
  sampling differ by 0.73% in blue. The limit is 1%.
- In the brightest twentieth of the picture of a colour-splitting
  ball, the photon map is about 0.7% low in blue.
- Small lamps mirrored in a varnished table far out of focus
  leave golden speckles, which need many samples to go away.
- `scene-breakfast` needs 150 to 250 ms per sample at 960 x 540.
  Almost half of a large scene's time goes into walks inside
  matter.

## Your first changes

Each of these can be done alone, and each has a test to lean on.
They are ordered from small to large.

1. **Add a pattern** to `src/api/patterns.ts`, for example
   herringbone. Write a one line comment above it. Check that it
   appears in the Reference tab, and make a preset for it.
2. **Add a rewrite rule.** Open `bumpy`, and in the Kernels tab
   choose the IR of the ball. For the derivative, `p` is taken
   apart and put together again as
   `x*(1,0,0) + y*(0,1,0) + z*(0,0,1)`. One `vec(x, y, z)` would
   do. Add a rule for this to `passes.ts`, and run
   `lang.test.ts`. Then time a large scene with
   `scripts/stages.ts`. The GPU's compiler may already do this.
   If so, say so and leave the rule out.
3. **Average the slopes of `max` and `min` at a tie** in
   `grad.ts`. This removes the case that `normalAt` now catches.
   The test with flat faces covers it.
4. **Add a shape.** Its distance goes into `STD_SOURCE` in
   `src/lang/std.ts`, and its constructor, with its box, into
   `shape` in `src/api/shape.ts`. If its value changes no faster
   than the point moves, add it to `LIP1`. Give it sample
   arguments in `shapes` in `test/lang.test.ts`, or that promise
   is not tested.
5. **Scattering in liquids.** `through` in `radiance` leaves
   liquids out, and `walk` asks `near`, which knows only solids.
   Let it ask `liqAt` too.

## Where to find things

| Question | Start at |
| --- | --- |
| What can a scene say? | `src/api/scene.ts` |
| Why does my lambda not compile? | `lang/front.ts`, `fail` |
| Why was it recompiled? | `lang/program.ts`, `signature` |
| Why is there a hole? | `api/shape.ts`, `_compiled` |
| What does a pixel do? | `render/kernel.ts`, `radiance` |
| Who starts the GPU work? | `render/engine.ts`, `sample` |
| Where does the liquid move? | `sweep/mpm.ts` |
| Who draws the page? | `app/main.tsx`, `app/stage.ts` |

Paths in this table are below `griddle/src/`.

Scripts, all in `griddle/scripts/`:

- `render.ts` draws one scene to a file. `hero.ts` renders for
  long and takes turns on the GPU by itself.
- `inspect.ts` shows what a liquid does, without tracing light.
- `presets.ts <regex>` draws presets and their thumbnails.
  `--check` only builds them.
- `stages.ts` times the parts of a render.
- `baking.ts` and `ablate.ts` compare speed with and without a
  feature.
- `browser.ts` opens the workbench in headless Chrome.
- `post.ts` sends a picture to the project's picture log.

The diaries in the ticket's `diary/` folder tell the story in
order, with every wrong turn. Read them when you want to know why
something is the way it is.
