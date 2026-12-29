# Airport surfaces (runway, taxiways, apron, helipads)

Lewis (2026-12-29): "runway is missing for airport in the sim". The runway had no geometry of its own: the plane
spawned on the OpenStreetMap runway line and the live sim showed the pavement only because its ground is the aerial
photo. The static demo has no aerials, so the airport was grass. Now the runway, taxiways, apron and helipads are
drawn from open data in every mode (aerial or not).

## Data (`build/airport.py` -> `<data>/routes/airport-surfaces.json`)

| What | Source | Notes |
|---|---|---|
| Runway centreline | OpenStreetMap way 88611347 (`aeroway=runway`, ref 10/28), via `routes/airport.json` | the same line the plane spawns on, so the spawn stays on the painted centreline |
| Runway size, ends, surface | FAA NASR 28-day subscription effective 2026-12-24, `APT_RWY.csv` / `APT_RWY_END.csv` (FRR) | 3,008 x 75 ft asphalt; FAA end points are 0.7 m (10) and 0.5 m (28) off the OSM line; their positions along it set the thresholds. OSM has no `width` tag here |
| Marking type | NASR `RWY_MARKING_TYPE_CODE`: runway 10 `BSC` (basic), runway 28 `NPI` (non-precision); no displaced thresholds | |
| Taxiways | OSM `aeroway=taxiway` lines (no widths) | 25 ft (7.62 m) = FAA AC 150/5300-13B TDG 1A/1B width, a default |
| Apron | OSM `aeroway=apron` polygon | |
| Helipads | OSM `aeroway=helipad` polygons (3 in the county) | pad pavement only, no "H" (we don't know which pads are painted); point-only heliports skipped |

The FAA numbers are kept in `FAA_RWY` in the script (cited), so a public build needs no NASR files;
`build/airport.py` compares them with the CSVs when `COUNTY_SIM_SOURCES/faa-nasr` has them and stops on a mismatch.

## Markings (FAA AC 150/5340-1M with Change 1)

| Marking | Runway 10 (visual, Fig. A-3) | Runway 28 (non-precision, Fig. A-2) |
|---|---|---|
| Threshold stripes | none (not required on visual runways, Table 2-1 note 1) | 6 stripes (Table 2-2, 75 ft width), 150 x 5.75 ft, 5.75 ft apart, inner pair 11.5 ft apart, from 20 ft past the threshold |
| Designator | "10", 20 ft past the threshold | "28", 40 ft past the threshold stripes |
| Numerals (Fig. A-6) | 60 ft tall, 20 ft wide ("1" 7 ft), vertical strokes 5 ft, horizontal 10 ft, 15 ft apart, pair centred | same |
| Centreline | from 40 ft past the numbers: 120 ft stripes, 80 ft gaps, 18 in wide (non-precision minimum; one centreline serves both ends). The three stripes nearest the runway midpoint are 85.5 ft with 57 ft gaps so the pattern fits (the AC allows >= 80 / >= 40 ft) | |
| Not drawn | aiming points (only >= 4,200 ft runways), edge stripes (only where the full width is not usable), touchdown zone (precision only), hold-short lines (OSM maps no `aeroway=holding_position` here) | |

Taxiways get a continuous yellow centreline 12 in wide (AIM 2-3-4: 6-12 in) that stops at the runway edge. Glyphs
use the Figure A-6 rectangles with square corners (no chamfers).

## Client (`web/js/airport.js`)

- Loaded once if the manifest lists `airport` (`build/manifest.py` adds it with a content hash in the URL).
- One mesh per site (vertex colours) = one draw call per site in view; FRR is drawn within 30 km, helipads within 4 km.
- Every vertex is draped on the drawn terrain (`terrain.drawnHeight`); the build cuts every surface into <= 6 m cells
  so the ground cannot poke through. Pavement sits 0.10 m above it and paint 0.16 m (the log depth buffer ignores
  polygonOffset). A site re-drapes when a terrain tile under it changes level of detail and stays hidden until all
  its vertices have drawn ground.
- Settings: "Airport runway, taxiways and apron (painted)"; `?airport=0` / `?airport=1` override. It draws over the
  aerial photo too (opaque paint); turn it off there to see the photo.

## Approach clearing (trees under the approach surfaces)

On a 3 degree final the runway hid behind flora trees beyond each end (the tree clear zone stopped 300 m past the
end). `build/aeroway_clear.py` now tops or cuts every tree that stands above the runway's approach surface, the way an
airport clears obstructions, and leaves the trees below it.

| What | Value | Source |
|---|---|---|
| Runway category | small airplanes (gross weight 12,500 lb), FAR Part 77 code A(V) (utility, visual) at both ends, 3 degree VGSI, TCH 16 ft | FAA NASR effective 2026-12-24, `APT_RWY.csv` `GROSS_WT_SW`, `APT_RWY_END.csv` `FAR_PART_77_CODE`, `VISUAL_GLIDE_PATH_ANGLE`, `THR_CROSSING_HGT` |
| Surface | Table 3-2 "Visual Approach Surfaces", Surface 2 ("small airplanes with approach speeds of 50 knots or more"): A = 250 ft (76 m) width at the threshold, B = 700 ft (213 m) outer width, C = 2,250 ft (686 m) flare length, D = 2,750 ft (838 m) further length, slope 20:1; begins at the threshold (note 1) at the threshold elevation (Figure 3-3) | FAA AC 150/5300-13B Chg 1 (Airport Design, 8/16/2024 with errata), Table 3-2 and Figure 3-5, page 3-12 |
| Threshold elevations | runway 10: 693.0 ft (211.23 m), runway 28: 703.5 ft (214.43 m) (the 3DEP DEM is 0.17 m lower at both) | NASR `RWY_END_ELEV` |
| Rule | a tree whose top is above the surface is topped to the last 0.25 m step under it if that keeps >= 60 % and >= 6 m of its height, otherwise cut | sim choice; obstruction removal per AC 150/5300-13B Chg 1 paragraph 3.6.1 |
| Soft edge | for 60 m beside the trapezoid the allowed height rises 1 m per 7 m sideways (the 7:1 of the 14 CFR 77.19(e) transitional surfaces), so the cut has no straight wall | look choice, not an AC requirement |

Not used: Table 3-3 Surface 4 (non-precision / circling, 20:1, starts 200 ft out, 400 to 3,400 ft wide, 10,000 ft
long). Runway 28 has non-precision markings, but NASR lists its Part 77 category as visual; switching is one constant
(`APPROACH_SURFACE`). NASR also records each end's controlling obstacle (runway 10: a road 350 ft out, clearance
slope 6:1; runway 28: a pole 1,382 ft out, 28:1); the sim draws neither.

Counts on the flora tiles (live v7 -> v8, the static demo's set): above the plain trapezoid before 49 trees short of
runway 10 (worst 20.4 m over) and 11 short of 28 (9.3 m); with the soft edge 97 and 13. After: runway 10 28 cut and
69 topped, runway 28 13 topped, 0 trees and 0 client gap fillers above either surface (716 + 636 trees still stand
under them). Five z15 tiles changed. (The 87 / 27 counted earlier came from a rougher 20:1 check, not this trapezoid.)

## Build and test

```sh
COUNTY_SIM_DATA=<data dir> .venv/bin/python build/airport.py    # then build/manifest.py
.venv/bin/python build/static_site.py airport manifest           # static demo tile set
```

Tests: `tests/test_airport.py` (marking geometry; spawn points inside the runway pavement, edges 11.43 m either side,
centreline paint on the spawn line), `tests/js/airport.test.mjs` (merge, drape, re-drape, toggle),
`tests/browser/airport.js <url> <out>` (draped lift, spawn on the runway for both ends, draw calls, toggle; shots on
the runway, on short final to each end, overhead), and a check in `tests/browser/pages-smoke.js`.

Approach clearing: `build/approach_clear.py <tiles>/<v>/flora [--count]` (also run by `build/static_site.py approach`
and inside `build/trees.py`), `tests/test_approach_clear.py`, and `tests/browser/approach-final.js <url> <out>`
(cockpit on a 3 degree final at 2, 1 and 0.5 NM to each end: share of the painted runway's pixels the trees leave
visible, >= 95 %; overhead and oblique shots of each cleared approach).

The live server gets the surfaces once `build/airport.py` and `build/manifest.py` run against the live data dir after
this branch merges.
