# API design by example (design 1)

The first deliverable of this ticket was a page of example scenes, explanations and wireframes for the scene API. It is a
private artifact: https://claude.ai/artifact/KmZ7acZhmxRY4dj2uk3hSa

The implementation follows it, with these corrections:

- Knobs are plain numbers inside the scene function, not objects.
- The liquid solver needs no implicit viscosity at cells of 2 to 2.5 mm.
- The setting for caustics is `look({ caustics })`, not a separate verb.
- `.on()`, `.restOn()`, `c.frame()`, `s.inView()`, `settle()`, `.wet()` and the `griddle/patterns` module were added
  because the scenes needed them.
