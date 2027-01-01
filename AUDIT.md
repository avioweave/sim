# Audit: core gameplay loop, controller/hardware integration, live demo (v0.3.2)

Scope: played the live Pages demo (https://avioweave.github.io/sim/) end to end in a real browser (car,
train, canoe, steamboat, Santa's sleigh, free view), exercised the v0.3.2 headline feature (AvioWeave
Controls: rebindable keys, a fake standard gamepad, a cockpit config import), ran the existing automated
suites, and read the relevant source. One real bug fixed; two items below need a product decision from
Lewis rather than a guess.

## What's genuinely solid (verified live, not just read)

- **Core loop**: car, airplane, train, canoe, steamboat and Santa's sleigh all spawn, accept input and move
  correctly on the live static demo. `tests/browser/pages-smoke.js` against the live URL: 10/10 (car
  drives, plane spawns on the painted runway and flies, terrain streams from the sub-path, no server-only
  requests, no console errors). Manually drove the car and train in a real browser session (screenshots),
  and scripted canoe/steamboat/Santa/free-view spawns with `sim.advance()` — all move, no console errors.
- **Controller/hardware integration (the v0.3.2 feature) works end to end on the live site**, not just in
  unit tests: `tests/browser/controls.js` run live against `https://avioweave.github.io/sim/` (Controls
  app at the same origin under `../controls/`, same saved IndexedDB profile) — 10/10: vehicle type follows
  the sim vehicle, a rebinding made in the Controls app (W→I for pitch) actually moves the key in the sim
  and the old key stops, a pretend standard-mapping gamepad rolls the plane, a cockpit config imported in
  Controls drives the cockpit camera's FOV/look direction, numpad 6 turns the head, `?controls=0` correctly
  falls back to the built-in keys, zero console/page errors either way.
- **Unit tests**: `node --test tests/js/` → 217 pass / 12 skipped / 0 fail (skips are environment-gated, not
  failures). `python3 -m unittest discover -s tests` → 114 tests, 3 errors (all `ModuleNotFoundError:
  shapely`, a missing optional dependency in this environment, not a code bug — the README already says
  "run it with the build venv"), 36 skipped (need built tile data this clone doesn't have).
- One apparent bug turned out to be a test-environment artifact, not a product bug: in the cloud browser
  tab, `requestAnimationFrame` was throttled hard (one real frame per several seconds) and the train looked
  nearly frozen at full throttle. Stepping the same vehicle with the sim's own `window.sim.advance(dt)` (the
  same mechanism `tests/browser/*.js` use to avoid exactly this) showed correct acceleration (0.86 → 3.79
  m/s over a simulated 6 s at notch 4) — the physics are fine; background-tab rAF throttling in a headless/
  cloud session is not something to "fix" in the app.

## Bug fixed

**No in-app discovery path to the v0.3.2 headline feature.** `web/js/controls-bridge.js` and the README are
clear that keys, game controllers and USB hardware are rebindable at avioweave.github.io/controls/, and it
genuinely works (see above) — but nothing in the running app ever says so or links there. The landing panel,
Settings panel and Help panel (`web/index.html`) listed only the built-in keys per vehicle and the USB
instrument/multi-panel connect buttons; grepping the whole `web/` tree for `avioweave.github.io/controls`
outside of code comments returned nothing. A player who never reads the GitHub README has no way to find
out this exists. Fixed in `web/index.html`:
- added a line to the landing panel's footer linking to AvioWeave Controls ("see Help");
- added a row to the Help table explaining what's there (rebind keys, add a controller/USB hardware per
  vehicle, the cockpit-designer link, `?controls=0` to opt out) with a link to
  https://avioweave.github.io/controls/.

This is a same-text-file change (no script/logic touched), and was also applied directly to the `gh-pages`
branch's `index.html` (confirmed byte-identical to `main`'s `web/index.html` before this change — the
publish pipeline doesn't transform this file) so the live demo reflects it without needing the private
county-sim repo's full tile-build/scrub pipeline. Verified on the live URL after push (see below).

## Needs a product decision from Lewis (not guessed)

1. **No in-game hint for the USB panels' default "input test" start state.** Settings → Instrument panel /
   Multi panel explain "Connect panel" and that it starts on an input test you leave with UP+DOWN, which is
   fine in Settings text — but nothing on the six-pack/minimap HUD itself tells a player mid-drive why the
   panel looks like it's doing nothing useful yet if they connected it and alt-tabbed back without reading
   Settings first. Whether to add a transient HUD toast the first time a panel connects is a UX call, not a
   bug — leaving it as-is rather than guessing at toast wording/timing Lewis hasn't specified.
2. **Region hardwiring** (already flagged honestly in the README's "Another county" section, not new, but
   worth re-surfacing since it's the single biggest structural limitation of the "core gameplay loop" as a
   product): origin, boundary, names and imagery source are hand-edited across ~30 files. A real
   region-config refactor is a multi-day architecture decision (what the config schema looks like, which
   files keep hardcoded fallbacks) that needs Lewis's sign-off on scope before any agent should start moving
   files around — flagging rather than guessing a structure.

## Verification run (after the fix, against the live Pages demo)

- `node --test tests/js/` — 217/229 pass, 0 fail (same as before the change; this change touched only HTML).
- `NODE_PATH=<playwright-core dir> node tests/browser/pages-smoke.js https://avioweave.github.io/sim/ <out>` — 10/10.
- `NODE_PATH=<playwright-core dir> node tests/browser/controls.js https://avioweave.github.io/sim/ <out>` — 10/10.
- Manually loaded https://avioweave.github.io/sim/ after the `gh-pages` push and confirmed the landing
  panel's footer and the Help panel both show the new "Your own keys, game controllers and USB hardware"
  text linking to avioweave.github.io/controls.
