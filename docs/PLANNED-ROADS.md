# Paper streets (planned and under construction roads)

County road centreline files often include streets that exist only on a recorded plat: nothing is built yet. Those
streets must not look like finished paved roads.

`build/planned_roads.py` checks every road line part against public evidence and writes `<data>/planned-roads.json`
(not served): status per flagged segment, the reason, and the evidence.

    .venv/bin/python build/planned_roads.py --report

| Status | Meaning | In the sim |
|---|---|---|
| real | anything with addresses, an OSM road, buildings, or pavement on the aerial | unchanged |
| planned | nothing built: no address, no OSM way (or a footpath only), no buildings, no pavement on the aerial | graded strip, "(planned street, not built)" |
| under_construction | bare graded soil on the aerial, an OSM construction/proposed way, or a manual override | graded strip, "(under construction)" |

Evidence (thresholds are constants at the top of the module and are copied into the output's `rules`):

- **Addresses**: NAD (US DOT, public domain), matched by street name. An address keeps a street real. (The original
  build also reads state address points in that safe direction only; no address is ever published.)
- **OSM roads** (`sources/osm-roads`, ODbL): share of 5 m samples within 15 m of a car road, of a service/track way,
  of a footway/path; `highway=construction|proposed`.
- **Buildings**: Overture footprints (ODbL) with a centroid within 40 m.
- **Aerial**: cached aerial tiles at z17 (~0.9 m/px, never fetched by this script). Per sample: paved (grey), soil
  (red-orange graded clay; strict, because leaf-off winter fields are tan), other. Plus a corridor contrast
  (centreline minus both sides 12 m away). Missing tiles mean no imagery evidence, not "planned".
- **Recent plats** (optional): county parcels touching the segment with a plat recorded in the last 3 years, shown
  in the private report only, never used in the decision.

Decision order: overrides, then gates that keep a street real (60 m minimum length, addresses, OSM car road >= 50 %,
more than 2 buildings), OSM construction tag, pavement on the aerial (>= 60 % grey samples), then no OSM way of any
kind: soil >= 35 % = under construction, else planned. A street with only an OSM service/track way stays real and is
listed as "check".

## Manual overrides

`build/planned_roads_overrides.json`: street + bbox + status + who reported it, the date and their words. Source data
is never edited. The public repository ships this file with an empty `overrides` list and one `example` entry that
shows the format; the original build's overrides are local reports and stay private.

To confirm or clear a flagged street: add an override with `"status": "real"` (or planned / under_construction),
rerun the script, rebuild the vec tiles.

## Downstream

- `build/layers.py build_vectors`: closed segments get attributes `{"st": "uc"|"pl", "sf": "u"}` (no speed limit,
  lanes or one-way), the label suffix in the road name, and each end goes into the tile's `cl` list as
  `[e, n, heading into the street, "barricade"|"cones", "uc"|"pl"]` ("barricade" where it meets a real road).
- `build/layers.py road_graph` (tour routes) skips closed segments.
- The ids are road feature/part indexes guarded by street name and length: re-run the script after re-fetching the
  road file, or stale entries simply stop matching (nothing closes by mistake).
