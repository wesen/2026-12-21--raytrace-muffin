# Working in this repository

Griddle is a scene language, a fluid simulator and a path tracer for pictures of small things on tables. The code is in
`griddle/`. The ticket with design documents and diaries is `2026/12/21/GRIDDLE-001--…/`. Read
`design-doc/02-griddle-implementation-guide-for-new-contributors.md` there before a first change.

## Keep the picture log going

The user follows the work on a picture log, a small slop app in `griddle/feed/`. Post while you work, not only at the end. The
user asked for frequent posts, and the more frequent the better: a rough picture now beats a finished one in an hour.

- **When:** after every render worth looking at, every fault found (before and after, side by side), every experiment that
  settles a question, also when it proves you wrong. If ten minutes of work have passed without a post, post what you are
  looking at, also when it is half done. Set the status line whenever the task changes.
- **How**, from `griddle/`:
  ```bash
  node scripts/post.ts out/x.png "Title" --note "What it shows." \
    --tags liquid,bugs --facts "64 samples,2 mm cells" --now "What I am doing next"
  ```
  `--now` also works alone. A fact cannot contain a comma.
- **What to write:** one to four plain sentences: what the picture shows, what is new or wrong, what comes next. Look at the
  picture before you describe it.
- **The log can be read by anyone with the link.** No names, email addresses, home directory paths, host names or tokens.
- To change the app: edit `griddle/feed/`, then `slop push feed --store griddle-log` from `griddle/`. This uploads the whole
  folder, so keep other files out of it. Do not change the store's grants.

## Pictures and correctness

- Look at every picture you make. Most faults so far were seen by eye, long after they were made.
- Do not guess why a picture is wrong. Copy `src/` to `griddle/out/dbg/`, let the shader paint the reason (how each path ended,
  what its steps were spent on), then fix it. The guide has the recipe under "When a picture is wrong".
- A test that passes at first try may test the wrong thing. Check that it fails without the fix.
- Whatever scatters or absorbs light must pass the white room test (`test/render.test.ts`). Whatever touches caustics must
  agree with plain path tracing there.
- If a compiler decides anything from a captured value, that decision belongs in the kernel's cache key (`leftOut` in
  `src/api/matter.ts`), or the value must be frozen.

## Running things

- Node runs the TypeScript directly: only syntax that can be erased, no enums or parameter properties. Nothing type-checks yet.
- Temporary files go to `griddle/out/`, which git ignores.
- One GPU is shared by everything. Start every command that uses it as `lockf -k out/gpu.lock <command>` from `griddle/`, and
  keep each one under a minute, so that two agents take turns. Run timings alone and interleaved, and run tests in parts (one file at a time).
  `AbortError` or a lost device usually means too much work was queued or another job had the GPU: queue less, then try again.
- Advance liquids with `await engine.reach(t)`, one frame at a time, never with one long `seek`.
- To see what a liquid does, use `scripts/inspect.ts <scene> --by speed|distance|age [--cut z=0.01] [--surface]`: particles, cells
  and surface in 30 ms, without tracing light. The workbench has the same view.
- Useful: `scripts/render.ts` (one scene), `scripts/hero.ts` (a long render that takes turns on the GPU by itself: start it without `lockf`), `scripts/presets.ts '<regex>' [--check]` (presets and thumbnails),
  `scripts/browser.ts` (the workbench in headless Chrome), `scripts/stages.ts` (where the time goes).
- A new verb or pantry item needs a one-line `/** … */` comment. The workbench's reference and completions are made from it.
- A new preset needs a first line `// Group: what it shows` and a thumbnail from `scripts/presets.ts`.

## Writing and committing

- Keep the diary (`diary/` in the ticket) as you work, in the format of the diary skill: the user's words verbatim, what
  failed with its exact message, what was learned. Check claims against the code before you write them down.
- Commit at sensible points. Two agents may share this working tree: name the paths (`git add <paths>`,
  `git commit -- <paths>`), and never use `git add -A`, stash, reset or a branch switch.
- Who owns what while two work at once: the solver and compilers are `src/sim`, `src/sweep`, `src/lang`; the renderer, scene
  API and workbench are `src/render`, `src/api`, `src/app`.
- Improve the scene API when a scene needs it. Scenes stay clean, and the compiler finds the fast form.
