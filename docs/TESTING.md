# Testing

## Unit tests (Python)

```sh
python3 -m unittest discover -s tests -v       # needs numpy + shapely
```

Covers: PTile key math (and, when `ATLAS_PTILES` points at the Street Atlas `atlas/ptiles.py`, an exact match of
keys, bounds, quadkeys and local metres against it), terrain encode/decode round trip and a built tile against the
DEM, shared tile edges, line/polygon clipping and simplification, path stitching of out-of-order segments, the
built routes (continuous rail, river surface never rising downstream, runway length and heading), the server
(owner gate including a spoofed header from a non-proxy peer, tile and HTML cache headers, path traversal, video
range requests) and the aerial cache's LRU cap.

## Unit tests (JavaScript)

```sh
node --test tests/js/          # web/js/objmath.js: face rotation, sag, conductor offsets, guessed signal plan, rail gates, road widths
```

`tests/test_objects.py` (part of the Python suite) covers the object builders: bearings and right-of-travel,
crossarm bisectors, stop-sign facing and side on a synthetic junction, town pole embedment, tower heights by voltage,
the guessed signal plan (never two greens), road attribute precedence, and checks the built object tiles (records
inside their tile, plausible heights and ground, tile sizes, span lengths and sag).

## Browser smoke tests (Playwright, headless Chromium)

```sh
NODE_PATH=/path/to/node_modules node tests/browser/smoke.js <base-url> <out-dir>
# env: OWNER=<login> when testing a loopback server directly; GPU=1 for a real GPU; ONLY=desktop|ipad
```

For desktop 1280×720 and iPad portrait 820×1180 it checks: the landing view draws real pixels; each vehicle
loads, moves after simulated seconds and stays on the ground / rails / water; the airplane takes off; the
initial load fetches a bounded number of tiles; the resident tile count stays bounded while the car hops across
the county; no page errors and no failed requests. Screenshots land in `<out-dir>`.

The page exposes `window.sim`: `pause()`, `advance(seconds, dt)` (deterministic steps, one draw at the end),
`waitIdle(ms)` (keep selecting/loading tiles without advancing time), `vehicle(kind)`, `tour(name)`,
`teleport(id)`, `setInput({...})`, `settings({...})`, `state()`, `stats()`, `hud()`. Load the page with
`?paused=1` so the real-time loop never starts.

`tests/browser/probe.js` takes named screenshots; `tests/browser/timing.js` times steps for one vehicle.

Models (docs/MODELS.md): `node --test tests/js/models.test.mjs` builds every Blueprint Hold catalog id (v1 and v2,
every LOD) and checks the v2 Santa team keeps the sim's pivots; `node tests/node/model_tris.mjs [--trees]` prints
triangle counts; `tests/browser/santa-models.js <base-url> <out-dir>` compares draw calls, triangles and frame time
of the v1 and v2 Santa team in the running sim (render lock, nice 19).

`tests/browser/objects.js <base-url> <out-dir>` checks the 3D objects: signals, stop signs and poles in view from
the car downtown, wire spans and transmission towers load, object tile counts stay bounded, the HUD shows the
speed limit and its source, inferred stop signs appear only with their toggle, night darkens the frame and lights
lamps, the gates at an FRA crossing lower when the train approaches, no page errors. Screenshots:
`car-downtown-day.png`, `car-downtown-inferred-tint.png`, `car-downtown-night.png`, `flight-town-night.png`,
`flight-power-lines.png`, `rail-crossing-gates.png`.

`tests/browser/gas.js <base-url> <out-dir>` checks the gas canopies (`web/js/gas.js`) at South St / Remount Rd and the
N Royal Ave cluster, day and night, close and ~300 m up, from fixed cameras (`LABEL=before` against an old tree takes the
same shots only): by day and at night no bld triangle stands inside a canopy outline above the ground except the canopy
model, the canopy is drawn by day (unlit) and the lamps only at night, the 7-Eleven stores are still there, and the draw
calls/triangles the canopies add. `tests/browser/gas-glow.js` shoots the far glow from ~600 m. Offline: `tests/test_gas.py`
(footprint selection) and `tests/js/gasmath.test.mjs` (matching, generated data against the bld tiles, day/night state).
`.venv/bin/python build/gas_canopies.py [--report] [--check]` regenerates `web/js/gasdata.js` from the
cached OSM extract, the Overture sources and the current bld tiles (rerun after any bld tile rebuild; the client matches
footprints by fingerprint, so a changed footprint is just left as a building).

## Demo video

```sh
NODE_PATH=/path/to/node_modules node tools/render_video.js <base-url> out.mp4 --tour demo --w 1280 --h 720 --fps 30 [--gpu]
```

Headless SwiftShader note: a GPU-accelerated 2D canvas (the minimap) stalled the main thread for ~100 s at a time
under SwiftShader; the minimap uses a software canvas (`willReadFrequently`) for that reason.
