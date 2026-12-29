# Material ground (AvioWeave maps cells)

Without aerial photos (the static demo never ships them), the terrain is shaded per **ground class**: grass, forest,
fields, bare soil, water, asphalt, concrete, gravel. The classes come from the AvioWeave maps collection
([github.com/avioweave/maps](https://github.com/avioweave/maps), format: avioweave-terrain `docs/FORMAT.md`), which avioweave-terrain builds from
public-domain USDA NAIP imagery plus OpenStreetMap and NLCD. No photo pixels ever reach the sim.

## How the sim finds the data

- **Base URL**: tile manifest `maps.base`, or `?maps=<url>` (relative to the site, or absolute with CORS); `?maps=0`
  turns it off. `build/static_site.py manifest` writes `https://avioweave.github.io/maps/` (the public collection's
  GitHub Pages site); `COUNTY_SIM_MAPS_BASE` overrides it (`maps/` for a copy inside the site, `0` for none).
- **Cell URLs from coordinates** (`web/js/material.js` `cellPath`): a terrain tile z/x/y uses
  `cells/z11/<x>>(z-11)>/<y>>(z-11)>/material.pmtiles` for z >= 11 and the overview `cells/z7/...` for z 7-10.
  `index.json` (generated in the maps repo) is optional: when present, cells it does not list are never requested
  (no 404s in the console); without it the sim probes by URL and treats a failure as "no data".
- **Archives** are PMTiles v3 files fetched whole, read by `web/js/pmtiles-lite.js` (our own small MIT reader, no
  dependency) and stored in the browser Cache API (`avioweave-maps-v1`, keyed by URL + sha256 from the index).
- **Prefetch**: every 20 frames the overview cell, the cell under the camera and the cells ahead along the camera's
  direction of travel are requested (look-ahead = 1 min of travel + 3 x height above ground, up to 40 km; a ring
  when hovering high). Far archives are dropped from memory beyond 14; decoded tiles beyond 220.
- **Per terrain tile**: the deepest class tile at or above the terrain tile's level that exists (missing tile = use
  the parent) is bound to the tile's material; deeper tiles stream in and replace it.

## Shading

`MaterialGround.material()` is a `MeshLambertMaterial` with vertex colours (the old height/slope shading, kept as the
fallback) and an `onBeforeCompile` hook. The fragment shader fetches the 4 class texels around the point
(`texelFetch`, nearest), with a small noise jitter so class borders look ragged instead of stair-stepped, shades each
class with a world-space procedural recipe from the legend (`grass` fine noise, `canopy` blotchy crowns, `rows`
field rows in a random direction per ~200 m, `asphalt` fine grain, ...) and blends them bilinearly. Detail finer than
a screen pixel fades out (no shimmer). Where no class tile is bound, the vertex colours show.

## Settings

Settings > Ground: Aerial photo (live server only) / Material map / Height and slope shading; `?ground=` overrides.
Material <-> shading switches live; to or from Aerial reloads (aerial textures load per tile). On the live server the
default stays Aerial; the static demo defaults to Material when a maps base is configured.

`sim.ground()` returns the mode, base URL, archive/tile stats and how many drawn terrain tiles carry class tiles;
`sim.ground({ mode: 'shaded' })` switches.

## Tests

- `node --test tests/js/material.test.mjs`: cell addressing, prefetch direction, PMTiles reading (tile ids against
  the reference numbering), exact class ids from the indexed PNG (all five PNG row filters), legend -> shader class,
  loading with and without index.json, ground-mode rules, shader hooks.
- `tests/browser/material-ground.js <site-url> <out> [--expect-material]`: five screenshots (car on Main Street,
  plane at the airport, plane over downtown, free view over downtown, overhead county view) plus checks that drawn
  terrain tiles carry class tiles and nothing failed.

## Publishing

The public demo (https://avioweave.github.io/sim/) loads the cells straight from the public collection's Pages site,
https://avioweave.github.io/maps/ (same origin, so no CORS; nothing is copied into the sim site, which saves ~22 MB per
publish). A new or rebuilt area shows up in the demo as soon as the maps repo's Pages update; the browser cache keys
archives by URL + sha256 from `index.json`, so changed archives are fetched again. If the maps site is down or an area
has no cells, the ground falls back to height/slope shading. To pin a copy instead, copy `index.json` + `cells/` into
the site at `maps/` and rebuild the manifest with `COUNTY_SIM_MAPS_BASE=maps/`.

The static demo defaults to Material; the live server keeps Aerial as its default and does not serve `/maps/`
(use `?maps=https://avioweave.github.io/maps/` there).
