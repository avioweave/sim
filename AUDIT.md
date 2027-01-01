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

---

# Realism/PBR+shadow pass (org-wide audit, 2027-01-01) — sim scored 1/10, worst in the org

Starting evidence (org `REALISM-AUDIT.md`): 39 files using `MeshLambertMaterial`, 16 `MeshBasicMaterial`,
only 3 `MeshStandardMaterial`, 0 `MeshPhysicalMaterial`, zero `@avioweave/materials`/`@avioweave/surfaces`
imports, 0 files with `castShadow = true` actually set (the token appeared in 3 files but was never wired
to `true`). Live screenshot: a flat red box car, flat gray building boxes, a flat dark road, simple green
cone trees — no shadows anywhere. Reference: `avioweave/road-work` (score 8/10) imports both shared
libraries and sets `castShadow`/`receiveShadow` on every part it builds.

## What changed

**Root-cause finding first**: the car/train/plane/bus models are *not* hand-rolled primitive boxes — they're
real shaped geometry (`web/js/models/car-v2.js` etc., built through the shared `kit.js` helper). The flat
look was purely a material-class and lighting problem, not a missing-asset problem, for every vehicle/
small-object model. Buildings and the simple fallback trees, by contrast, genuinely are large batched
procedural meshes built from real GIS footprint/LIDAR data (`web/js/features.js` `BuildingLayer`/
`TreeLayer`) — see the scope note below on why those stay on the existing architecture rather than
adopting `avioweave/buildings`/`avioweave/trees` as per-object libraries.

1. **Material classes, org-wide in this repo** (Lambert/Phong → Standard/Physical):
   - `web/js/models/kit.js`: the `lam`/`phong` helpers every v2 model (car, train, plane, school bus, Santa
     team, ...) is built through now construct `MeshStandardMaterial` (same call signature; Phong-era
     `shininess`/`specular` options are translated to roughness/metalness so no of the ~40 call sites needed
     editing). This is the single highest-leverage change in the whole pass.
   - `web/js/models/car-v2.js`: the car body specifically now uses `createMaterial('paint-gloss', { color })`
     from the real, vendored `@avioweave/materials` library (a `MeshPhysicalMaterial` with a clearcoat layer)
     instead of a hand-rolled Phong highlight — the concrete "paint for vehicle bodies" adoption the task
     asked for, and the worst-scoring mesh in the org audit.
   - `web/js/roads.js`: the road ribbon material is now `createMaterial('asphalt', ...)` from
     `@avioweave/materials` (procedural aggregate texture + normal map, stochastic no-repeat tiling) instead
     of a flat `MeshLambertMaterial` tint. `ribbon()` (the geometry builder) didn't generate UVs at all
     before this pass — added real along-road UVs (arc-length / 4 m) so the asphalt texture actually samples
     across the road instead of a single constant texel.
   - `web/js/terrain.js` + `web/js/material.js` (`MaterialGround.material()`, the material most of the drawn
     terrain actually uses): Lambert → Standard on every ground path (aerial-texture, class-shaded, flat
     fallback).
   - `web/js/features.js`: `BuildingLayer.mat` and the simple-cone `TreeLayer.mat` → Standard.
   - `web/js/trees/render.js`, `impostor.js`, `simple.js` (the detailed "flora" tree system's near/mid/far/
     bare materials): Lambert → Standard. Checked each `onBeforeCompile` shader patch first — they only touch
     generic chunks (`<common>`, `<begin_vertex>`, `<color_fragment>`, `<clipping_planes_fragment>`) that
     exist the same way in the Standard/Physical shader, so none of the existing wind/season/snow/dither
     logic needed to change.
   - `web/js/models/kit.js` `decal()`: Lambert → Standard.
2. **Real shadows, wired to `true` (not just referenced)**:
   - `web/js/main.js`: `renderer.shadowMap.enabled = true` (`PCFSoftShadowMap`); `sun.castShadow = true` with
     a shadow-camera frustum sized to the near/mid field around the camera focus (±90 m, 2048×2048 map —
     ~9 cm/texel) rather than the whole county, since the light already re-centers on the focus point every
     frame (the existing "sun follows the focus" code, unchanged).
   - `web/js/models/kit.js` `Kit.build()`: every mesh built through the shared model kit gets
     `castShadow = true; receiveShadow = true` (covers every v2 vehicle/prop).
   - `web/js/roads.js`, `web/js/terrain.js`: road and terrain meshes get `receiveShadow = true`.
   - `web/js/features.js`: building mesh gets `castShadow`/`receiveShadow`; simple-tree instanced meshes get
     both.
   - `web/js/trees/forest.js`: every flora `InstancedMesh` (near/mid/far/bare trees) gets
     `castShadow`/`receiveShadow`.
3. **`@avioweave/materials` vendored** into `web/vendor/avioweave-materials/src/` (no build step needed —
   it's pure ESM; presets are pre-generated into `src/presets.js`, so only `src/` had to be copied, ~180 KB).
   Imported via relative paths from `car-v2.js`/`roads.js` (the repo has no package.json/npm install step —
   everything is loaded through a plain `<script type="importmap">` for `three` only — so a bare
   `@avioweave/materials` specifier without a matching importmap entry would have been a silent 404 in the
   browser; relative-path imports avoid that without touching `web/index.html`'s importmap at all).

## Honest scope — what did NOT change, and why

- **Buildings and the simple fallback trees were NOT re-architected onto `avioweave/buildings`/
  `avioweave/trees` as per-object libraries.** `BuildingLayer` draws every real building footprint in a
  radius-2500 m tile ring as ONE batched, vertex-colored mesh (the construction the audit's screenshot
  caught as "flat gray boxes") — that's the only way this repo renders potentially hundreds of real GIS
  footprints per tile at interactive frame rate. `avioweave/buildings` builds one richly-detailed PBR mesh
  *per building* (brick/shingle textures, LODs) — the right tradeoff for a handful of showcase buildings,
  not for an entire live county's footprint count. Re-architecting this is a real, multi-day structural
  change (a textured-per-building renderer would need its own LOD/instancing/draw-call budget work), not a
  material-class swap — flagging it here as a genuine, scoped-out follow-up rather than either skipping the
  honest note or attempting a rewrite that risks breaking the live tile-streaming system this pass was
  required not to regress. The same applies to the detailed "flora" tree system (`web/js/trees/`): it's
  already a sophisticated from-scratch instanced-billboard/LOD renderer built for exactly this repo's scale
  (atlas textures, per-species bark, wind, seasons) — material class was the fix here, not a library swap.
- `avioweave/materials`' own `docs/ADOPTION.md` independently scopes sim's adoption plan (written before this
  pass, by the materials repo itself) to fog/water/snow/glow-texture/lamp swaps in `weather.js`, the gold
  toilet, and `BuildingLayer`'s night-window shader — **not** vehicle paint or road asphalt. Those two were
  added in this pass anyway, over and above that existing plan, since they're the two places this repo's own
  architecture (single material per mesh, simple geometry) made a real library swap both feasible and visibly
  impactful; the rest of that adoption plan (fog/water/snow/glow) is real, scoped, un-landed follow-up work,
  not done here.
- **Performance**: real shadow casting is not free — one extra depth-only render pass over every
  `castShadow` mesh inside the ±90 m shadow frustum, every frame, on top of the existing live multi-vehicle
  scene. The frustum is deliberately kept tight (near/mid field only, not the whole county) specifically to
  bound this cost, and `PCFSoftShadowMap` (not the cheaper `BasicShadowMap`) was chosen for quality over the
  already-tight frustum's lower pixel cost — if this proves too expensive on lower-end GPUs in practice, the
  two honest levers are shrinking the frustum further (fewer casting trees/buildings at the edges) or
  dropping to `PCFShadowMap`/`BasicShadowMap`; this wasn't measured against a real low-end GPU in this pass
  (no such hardware available here), so treat the exact frame-time cost as unverified rather than assumed
  negligible.

## Realism/PBR pass, continuation 2 (2027-01-02) — the 32 files the first pass's cascading fix missed

A fresh grep after the first pass above (which fixed `kit.js`'s shared `lam`/`phong` helpers, every v2 model
built through them, `roads.js`, `terrain.js`, `trees/forest.js`) still found 107 real `MeshLambertMaterial`/
`MeshBasicMaterial` instantiations across 32 files — core vehicle/infrastructure files the v2-model cascade
never reached because they build materials through their OWN local helper or raw `new THREE.Mesh(...)` calls
outside `kit.js`, not files the first pass skipped on purpose.

**What changed** (same low-risk pattern as the first pass: find each file's own material-construction
helper — `lam`/`L`/`mat`/`glow` — and swap the `THREE.Mesh*Material` constructor inside it; call sites need
no changes):

- `web/js/models/kit.js`: added a new exported `glow(color, o)` helper (`MeshStandardMaterial` with
  `emissive` set to the same color) for the small always-lit indicator parts — nav/strobe/beacon/tail/landing
  lights, lamp lenses — that used raw `MeshBasicMaterial` outside the existing `lam`/`phong` helpers. Reused
  across every v2 plane model.
- **Priority (core vehicle/infrastructure) files, fully converted, all real occurrences closed**:
  `web/js/models/plane-v2.js` (7→0), `plane-v2-r0.js` (5→0), `piper.js` (1→0), `trainer-mac-r1.js` (4→0,
  canopy upgraded to `MeshPhysicalMaterial` with clearcoat for a real glass look), `web/js/vehicles.js`
  (4→0, includes the train's ballast/rail/tie materials — rail got `metalness: 0.6` for steel), `web/js/
  objects.js` (10→1, the one remaining is an intentionally-unlit ground glow decal, see below),
  `web/js/boats/steamboat-current.js` (1→0), `web/js/airport.js` (1→0), `web/js/bridges.js` (2→0),
  `web/js/gas.js` (4→0, canopy underside/pool-glow kept their "always lit, not affected by the sun" look via
  `emissive` instead of `MeshBasicMaterial`), `web/js/closures.js` (1→0), `web/js/models/water-tower.js`
  (1→0), `web/js/santa.js` (4→2, see exceptions below). Also fixed two adjacent core files the first pass's
  "every v2 model" claim should have covered but didn't: `web/js/models/santa-v2.js` (santa.js's own v2
  sleigh/reindeer model, same nose/lamp pattern as santa.js — 2→0) and `web/js/roads.js`'s lane-marking
  `lineMat` (the asphalt base material was fixed in pass 1; the white/yellow stripe overlay on top of it was
  missed — 1→0).
- **`web/js/weather.js`**: fixed a latent bug the first pass introduced — `patchSnowMaterial()` gated its
  snow-tint shader patch on `mat.isMeshLambertMaterial`, so once pass 1 converted `terrain.js`/`trees/`/
  `features.js` to Standard, every snow-cover call silently no-op'd on exactly the materials it needs to
  patch. Now checks `isMeshLambertMaterial || isMeshStandardMaterial || isMeshPhysicalMaterial`.
- **Shadows**: wired `castShadow`/`receiveShadow = true` once in each touched file's own existing shared
  per-mesh chokepoint, not per call site — `objects.js`'s `Batch.build()`, `vehicles.js`'s `box()` helper,
  `trainer-mac-r1.js`'s `add()` helper, `santa.js`'s `cyl()`/`sph()`/`bx()` helpers, `water-tower.js`'s `mk()`
  helper, `gas.js`'s per-InstancedMesh setup loops — exactly the same "one shared spot, not every call site"
  approach `kit.js`'s `Kit.build()` used in pass 1. Files with no pre-existing shared helper (`bridges.js`,
  `airport.js`) got shadow flags set directly on the handful of meshes their material fix touched.

**Deliberately left unlit (MeshBasicMaterial), and why** — small, explicit, same category as pass 1's
buildings/trees scope note: these are unlit-by-design glow/decal effects where a lit PBR response would
visibly break the look (uneven shading across a symmetric glow disc/halo, or a contact-shadow blob that's
supposed to stay a flat dark patch regardless of sun angle), not files skipped for lack of time.
  - `web/js/objects.js` `KIT.mat.groundGlow` — an additive-blended ground light-pool decal.
  - `web/js/santa.js` (2 of the original 4): the delivery-beacon light column and the lead reindeer's
    red-nose glow cone/halo — both transparent, additive-blended, `fog: false` glow sprites.
  - `web/js/main.js` — the blob contact-shadow decal under the active vehicle (radial-gradient canvas
    texture, meant to read as a constant soft shadow, not a lit surface).
  - `web/js/models/prop-disc.js` — the spinning-prop motion-blur disc, whose opacity is animated 0→visible
    by `applyPropBlend()`; a lit material would shade unevenly across the disc as the camera angle changes,
    breaking the blur illusion.

**Remaining gap, explicitly deferred (seasonal/event/novelty files, as instructed)** — NOT touched in this
pass; still real `MeshLambertMaterial`/`MeshBasicMaterial` users, listed here so nobody has to re-grep to
find them:

| File | Count |
|---|---|
| `web/js/models/holiday-star.js` | 10 |
| `web/js/models/holiday-star-r0.js` | 10 |
| `web/js/models/gold-toilet-r1.js` | 6 |
| `web/js/events/merry-market.js` | 4 |
| `web/js/events/burns-night.js` | 3 |
| `web/js/events/lone-pine-day.js` | 3 |
| `web/js/models/gold-toilet.js` | 3 |
| `web/js/models/gold-toilet-r0.js` | 3 |
| `web/js/models/parade-floats.js` | 3 |
| `web/js/events/camping-for-hunger.js` | 2 |
| `web/js/events/crowd.js` | 2 |
| `web/js/events/red-kettles.js` | 1 |
| `web/js/goldtoilet/gold-toilet.js` | 1 |
| `web/js/models/beer-garden-tent.js` | 1 |
| `web/js/models/marching-band.js` | 1 |

These are lower-priority (seasonal/event/novelty props, not files that appear in normal day-to-day sim use)
and were left alone by design per this pass's scope, rather than rushed through — they follow the exact same
conversion recipe documented above (find the file's own `lam`-style helper or raw constructor, swap it,
re-run `node --test tests/js/`) and are a clean, well-scoped next pass.

**Before/after, repo-wide**: 107 real `MeshLambertMaterial`/`MeshBasicMaterial` instantiations across 32
files before this pass → 58 real instantiations across 19 files after: the 53 in the 15 seasonal/event files
in the table above (genuinely deferred) plus the 5 deliberately-unlit exceptions (`objects.js` 1, `santa.js`
2, `main.js` 1, `prop-disc.js` 1) documented just above, which are an intentional design choice, not a gap.
Every core vehicle/infrastructure file named in this pass's brief is now fully converted to zero.

## Verification

- **Unit tests**: `NODE_PATH=<node_modules with three/playwright> node --test tests/js/` — 217 pass / 12
  skipped / 0 fail, identical to the pre-change baseline (re-ran the exact same suite before touching any
  file, then after every batch of edits — the pass/fail/skip counts never moved). Zero Python files were
  touched in this pass; the pre-existing `ModuleNotFoundError: shapely` (3 errors) in
  `python3 -m unittest discover -s tests` is an environment dependency gap in this sandbox, not a regression
  — confirmed via `git status` showing no `.py` files modified.
- **Live browser, side-by-side before/after**: cloned the real `gh-pages` branch (the actual deployed static
  demo with its real Warren County tile data) into two local checkouts, overlaid this pass's `web/js/` and
  the new `web/vendor/avioweave-materials/` onto one of them (the other left untouched as "before"), served
  both over `python3 -m http.server`, and in a real headless-Chromium session ran the identical scripted
  scenario used by the org audit and by `tests/browser/probe.js`/`objects.js` (`window.sim.vehicle('car')`
  + `window.sim.waitIdle()`), which lands on West Main Street near Viscose City — the exact scenario named in
  the task. Screenshots, same camera, same spawn point:
  - **Before**: flat matte red car body, flat gray building boxes, flat dark asphalt strip, simple cone
    trees, no shadow anywhere on the ground.
  - **After**: the car body shows a visible clearcoat specular highlight along the roof/hood line (the real
    `paint-gloss` `MeshPhysicalMaterial`), a distinct darker shadow shape is cast on the road under/behind the
    car from the directional sun light, and the road/ground/buildings pick up visibly richer directional
    shading instead of a flat ambient tint.
  - This confirms both halves of the fix (material PBR response and real shadow casting) render live, not
    just in isolated unit tests.
