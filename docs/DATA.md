# Data: layers, sources, licenses, tile formats

Everything in the sim comes from **public datasets**. No private photos, video, Street View or other commercial
imagery is used. The in-app **Credits** panel lists the same sources. Input files are read-only; every derived
file is written to the data directory (`COUNTY_SIM_DATA`, outside the repository).

**Public repository.** This repository ships code and a few small derived files only (listed at the end under Data
shipped in this repository). It ships no tiles. Rows below describe the owner's Warren County build; two of its
inputs (VGIN building footprints, Warren County GIS road centrelines) have silent reuse terms, so nothing derived
from them is published here and docs/GETTING-DATA.md shows how to build with open substitutes.

## The PTile key

All tiles use the Web Mercator slippy-map key `z/x/y` (256 px tiles, `x` east from 180° W, `y` south from the
north edge, `2^z` tiles per side) — the same key the Front Royalty Street Atlas uses (its `docs/PTILES.md`).
Local metres use the same equirectangular ENU frame (origin 38.9176° N, 78.1905° W; east scaled by cos(latitude)),
so every tile is an axis-aligned rectangle in local metres. The unit tests compare the key math against the
Atlas implementation when it is available (`ATLAS_PTILES`).

The client loads tiles **around the camera only**:

| Layer | URL | Zooms | Loaded |
|---|---|---|---|
| Terrain heights | `t/v2/terrain/{z}/{x}/{y}.bin` | 8–16 county, 17 downtown | quadtree LOD: a tile splits into its 4 children when the camera is within ~1.6× its size (× detail) and all 4 children are ready; past the deepest data the client interpolates up to z17 |
| Aerial texture | `t/v2/tex/{z}/{x}/{y}.jpg` | per terrain tile | 512 px mosaic of the 2×2 VBMP tiles one zoom deeper; until it arrives the tile uses its parent's texture |
| Vectors | `t/v2/vec/14/{x}/{y}.json` | 14 | ring of ≤ 40 tiles within 2–3 km (wider when flying, for labels) |
| Buildings | `t/v2/bld/15/{x}/{y}.json` | 15 | ring of ≤ 60 tiles within 1.2–2.5 km; off above 2.5 km height |
| Trees (procedural, native species) | `t/v2/flora/15/{x}/{y}.bin` | 15 | ring of ≤ 30 tiles within 0.9–1.9 km; off above 1.2 km height; drawn near / mid / far by distance (docs/TREES.md) |
| Minimap | `t/v2/aerial/{z}/{x}/{y}.jpg` | 11–16 | the few tiles under the minimap, LRU of 64 images |
| Road ribbons | built from the vector tiles | — | 160 m pieces of county road within ~700 m of the camera (≤ 260 pieces), draped on full-resolution terrain; width from VDOT/OSM lanes (3.4 m (11 ft) per lane + shoulders, 5 m median if divided) else the posted speed (6.5–11 m); one-way arrows every 50 m, dashed lane lines, surface tint (asphalt, chip seal, concrete, gravel) and worn tint on poor pavement; paper streets (vec `st`) are a graded dirt strip with darker berms and no paint, with a ROAD CLOSED barricade and drums where they meet a real road and drums at dead ends (`web/js/closures.js`, owned by roads.js, within ~600 m) |
| Street furniture | `t/v2/furn/{z}/{x}/{y}.json` | 15 full detail, 13 far (one marker per signal intersection / rail crossing, substations) | ring radius by mode, see "Object rings by mode" |
| Wires | `t/v2/wire/15/{x}/{y}.json` | 15 only (single wires are invisible from far away) | by mode |
| Tall things | `t/v2/tall/{z}/{x}/{y}.json` | 13 full (towers, sagging spans, masts, VIIRS glow per cell), 11 far (lines as single conductors, masts, glow per 2×2 cells) | by mode |

`data/manifest.json` carries a **coverage index** per layer (which keys exist, as x-ranges per row) so the client
never asks for a tile that does not exist. Vehicle routes (`data/routes/*.json`) are small polylines (the rail
line, two river centrelines, the car tour, the runway); their 3D geometry (track, river surface) is built in
chunks only near the camera. Resident tiles are capped (terrain 420, features by ring caps); evicted tiles free
their GPU memory.

## Layers and sources

| Layer | Source | License / credit | Used for |
|---|---|---|---|
| Elevation (county) | USGS 3DEP 1/3 arc-second DEM (~10 m), tiles n39w078, n39w079, n40w078, n40w079 | Public domain. "Elevation data: U.S. Geological Survey, 3DEP" | terrain z12–z16, ground height for vehicles |
| Elevation (horizon) | USGS 3DEP 1 arc-second DEM (~30 m), wide box | Public domain | terrain z8–z11 |
| Elevation (downtown) | USGS 3DEP 1 m bare-earth DEM, project VA_NorthernShenandoah_2020_D20 | Public domain | terrain z15–z17 inside the 1 m window |
| Building heights (downtown) | USGS 3DEP lidar point cloud tile 17spd425110 (2020), single-return points above ground | Public domain | 90th percentile roof height per footprint (621 buildings) |
| Lone Pine (landmark) | USGS 3DEP lidar point cloud VA_NorthernShenandoah_2020_D20, tiles 17spd410065 (pine), 17spd410035 (Signal Knob check); NPS Shenandoah mileposts + Skyline Drive centreline; Town of Front Royal Lone Pine Day press release 2024 (facts) | Public domain (USGS, NPS); facts only from the town | the pine's position, height (26.5 m), crown (11 m) and mileage (docs/LANDMARKS.md) |
| Aerial imagery | Virginia Base Mapping Program (VBMP) most recent orthoimagery, VGIN tile service | Public; "for general information only"; credit VGIN | terrain textures, minimap |
| Building footprints | Virginia Building Footprints (VGIN, https://vgin.vdem.virginia.gov/datasets/virginia-building-footprints/about) | CC0 1.0 (Creative Commons Zero); courtesy credit VGIN | extruded buildings (42,561); heights outside the lidar tile are **estimates** from footprint area (3.5 m sheds, 6.5 m houses, 8–9.5 m larger) |
| Tree positions | NLCD Tree Canopy Cover 2021 (USFS / MRLC, 30 m; `sources/nlcd-tcc`); OpenStreetMap `natural=tree/tree_row/wood`, `landuse=forest/residential` (`sources/osm-trees`); Overture buildings keep trees out of footprints and mark yards; OpenStreetMap `aeroway=*` + FAA runway outlines (`sources/faa-aeronautical/runways.geojson.gz`) keep airports clear | Public domain; ODbL 1.0 | 2.29 M trees in 917 z15 tiles (≤ 4,000 per tile), positions and heights **modelled**, kept off road centrelines and out of runway / taxiway / apron / helipad clear zones (docs/TREES.md "Airports") |
| Tree species | USFS FIA DataMart (Warren + 6 neighbouring counties, `sources/usfs-fia`, weights in `build/trees_data/trees_fia.json`); USDA NASS CDL 2024 forest classes (`sources/usda-cdl`); USGS 3DEP terrain; USGS NHD river corridors | Public domain | 33 species incl. 4 planted yard/street trees, rules in docs/TREES.md |
| Tree seasons | USA-NPN individual phenometrics 2012–2025 (`sources/usanpn`, `build/trees_data/trees_npn.json`); USDA FS Silvics of North America | CC BY 4.0 (credit shown); public domain | bud break, flowers, fall colour, leaf drop per species (approximate) |
| ~~Trees (old)~~ | Chesapeake Conservancy / UVM 1 m land cover 2021 | license **not confirmed** → held | replaced by the rows above; old `tree` tiles are not in the manifest |
| Roads | Warren County GIS E911 road centrelines (names, route numbers, speed limits) | Public record, for reference only | HUD road name, snap-to-road assist, car tour path, tree clearing |
| Planned / under-construction streets | E911 streets with no NAD address, no OSM road, no Overture building and no pavement on the VBMP aerial (`build/planned_roads.py`, docs/PLANNED-ROADS.md), plus optional manual overrides (`build/planned_roads_overrides.json`; the public file is an empty example, see docs/PLANNED-ROADS.md) | derived (public domain NAD, ODbL OSM/Overture, VBMP analysis only) | vec road attribute `st` (`uc` / `pl`) and closures `cl`: graded strip, no paint, barricades and barrels (**inferred** placement), name suffix "(under construction)" / "(planned street, not built)"; tours skip them |
| Railroad | OpenStreetMap `railway=rail` (Norfolk Southern main lines), stitched into one 40.5 km path | ODbL 1.0, © OpenStreetMap contributors | train route (the county railroad layer is fragmented and was used only to cross-check) |
| Rail network | avioweave-terrain track graph (`routes/railnet.json` via `build/railnet.py`): OpenStreetMap railways + FRA North American Rail Network lines, checked against USDA NAIP 2025; switches, sidings, yards, crossovers, rail bridges (OSM tags, FRA "RR Over", river crossings) | ODbL 1.0 (OSM) + public domain (FRA, FHWA, USDA) | the train's network (switches the player picks), track drawn in every mode; the single path above stays as a fallback when railnet.json is missing; newly detected tracks are flagged and only driven with `?rail=all`; manual corrections (positions measured on NAIP) confirm or delete track, set bumping posts and a track `activity` (active / light / disused / unknown); bridge structure types are **guessed** from length unless a source records them |
| Ground materials (static demo) | AvioWeave maps cells ([github.com/avioweave/maps](https://github.com/avioweave/maps), loaded from https://avioweave.github.io/maps/): ground classes detected by avioweave-terrain from USDA NAIP 2025 4-band imagery with OpenStreetMap and NLCD 2021; no photo pixels | ODbL 1.0 (derived from OpenStreetMap), credit "© OpenStreetMap contributors; USDA FSA NAIP; MRLC NLCD"; NAIP and NLCD public domain | terrain shading per class (grass, forest, fields, pavement, water) when there is no aerial photo (`web/js/material.js`, docs/MATERIAL-GROUND.md); Settings > Ground |
| Rivers | USGS NHD flowlines (South Fork, North Fork, Shenandoah River) and NHD areas | Public domain | canoe routes (centreline, water width from the area polygons, water surface from the DEM made non-rising downstream), draped water |
| Boat landings | Warren County GIS | Public record | canoe start points, labels |
| Old Silk Mill water tower (landmark) | Virginia DHR, *Town of Front Royal Historic Resources Survey Report* (1995, VDHR 112-0071) for the history (1922, Chicago Bridge and Iron Works, for the silk mill); USGS 3DEP lidar tile 17spd425110 for position and size; VGIN VBMP 2022 3-inch ortho as a cross-check | Facts from the report, not reproduced; lidar public domain; imagery analysis only | the tower model at the lidar position (docs/SILK-MILL-WATER-TOWER.md); bottom, riser, rods, railing **estimated** |
| Bridges | FHWA National Bridge Inventory | Public domain | labels |
| Grade separations | FRA crossing positions (RR Under / RR Over), NBI "features intersected", OSM `bridge` / `layer`, USGS 3DEP profiles (docs/GRADE-SEPARATIONS.md) | Public domain + ODbL 1.0 | decks over roads and the railroad with clearance; terrain cut under the lower road where needed (labelled inferred) |
| County line | U.S. Census Bureau TIGERweb | Public domain | coverage (county + 2 km) |
| Places, peaks, viewpoints, runway | OpenStreetMap (county extract + one Overpass query for `aeroway`/`place`) | ODbL 1.0 | labels, teleport list, airport runway 10/28 (way 88611347: 909 m, true heading 86.7° west to east) |
| Airport surfaces (runway, taxiways, apron, helipads) | OpenStreetMap `aeroway=runway/taxiway/apron/helipad` geometry; FAA NASR 28-day subscription (eff. 2026-12-24) runway size, end positions and marking type; markings per FAA AC 150/5340-1M; taxiway width default from AC 150/5300-13B | ODbL 1.0; public domain (FAA) | `routes/airport-surfaces.json` (`build/airport.py`, ~115 KB): FRR runway 10/28 3,008 x 75 ft painted along the OSM centreline, taxiways 25 ft (default), apron and helipad polygons; docs/AIRPORT.md |
| Notable places | OpenStreetMap (front-royal-adventure research pack) | ODbL 1.0 | labels |
| The Star (landmark) | Northern Virginia Daily, "Star over Front Royal will continue shining" (Dec 17, 2018) for the story; USGS 3DEP lidar tile 17spd440080 (ground, canopy) | News article cited for facts, not reproduced; lidar public domain | the star's description; shape from the owner's description of reference photos (not copied), sizes estimated (docs/THE-STAR.md) |
| Shenandoah NP boundary | National Park Service | Public domain | credits only in this version |
| Power poles, towers, lines, substations | OpenStreetMap `power=*` (Overpass extract of the county box, 2026-12-25; sources/`osm-power`) | ODbL 1.0, © OpenStreetMap contributors | poles and lattice / H-frame towers on mapped lines, catenary wires between consecutive line nodes, substation pads |
| Town poles, decorative lights, substations, town road speeds | Town of Front Royal GIS (`tofr-power`, `tofr-roads`) | **No license or terms on the ArcGIS items (blank licenseInfo) — HELD BACK**, not in the deployed tiles (`build/objects.py HELD_SOURCES`; `COUNTY_SIM_ALLOW_HELD=1` builds them for local evaluation only) | would give every town pole at its real height, decorative lamps |
| Traffic signals, stop/yield signs, crosswalks, street lamps | OpenStreetMap (`osm-traffic-control`) | ODbL 1.0 | signal masts with heads per approach; MUTCD stop / yield signs facing the approach; continental crosswalk stripes |
| Gas station canopies | OpenStreetMap `amenity=fuel` nodes/ways + `building=roof` canopy outlines from the cached `osm-3d` extract; Overture `building=roof` outlines, buildings and convenience-store places (classifier signals only) (`build/gas_canopies.py` -> `web/js/gasdata.js`, 38 stations) | ODbL 1.0, © OpenStreetMap contributors; Overture Maps (ODbL) | day and night: bld footprints that trace a canopy are drawn as the canopy (same outline, raised: real lidar/OSM heights keep their top, estimated ones become a 5-5.9 m slab, no windows); store footprints merged with a mapped canopy are cut back to the store; lit underside, light pool and far glow at night (`web/js/gas.js`, `web/js/gasmath.js`); a generic box canopy, **inferred** (~20 x 12 m, debug tint), where no outline or footprint matches |
| Junction analysis (inferred stop signs) | `osm-traffic-control/junction-analysis.json` (untagged junctions where road classes differ) | derived from ODbL data | **inferred** stop signs on minor approaches (off by default) |
| Rail crossings | FRA Highway-Rail Crossing Inventory (`fra-crossings`), matched to OSM `railway=level_crossing` within 60 m | Public domain | crossbucks, flashing lights, gates (lowered when the sim's train approaches), stop signs at private crossings |
| Speed limits | OSM `maxspeed` only (90 county roads); VDOT posted limits, town speeds and the Warren County E911 speed attribute are **held back** (terms silent) | ODbL 1.0 | car HUD limit with its source, else "Limit unknown (no openly licensed source)"; no speed-limit sign models in this deploy |
| Lanes, one-way, surface | OSM `lanes`, `oneway`, `surface` (VDOT lanes / pavement **held back**: their items carry only a liability disclaimer, no reuse license) | ODbL 1.0 | road width, lane lines, one-way arrows, surface tint |
| Unrecorded-bridge review list | USGS 3DEP profiles at every crossing vs OSM / NBI / FRA (`build/bridge_review.py`, docs/BRIDGE-REVIEW.md) | Public domain + ODbL 1.0 | private `bridges-review.json` only; nothing in the tiles |
| Communication towers | FCC Antenna Structure Registration (`fcc-asr`); FAA Digital Obstacle File (`faa-obstacles`); OSM masts | Public domain; ODbL | masts at real heights (FCC > FAA > OSM 45 m default, inferred), red aviation lights at night where lit |
| Water towers and storage tanks | OpenStreetMap `man_made=water_tower` / `storage_tank` (`osm-structures`, 13 features, 10 within the county + 2 km); USGS 3DEP lidar (VA_NShenandoah_1_2020 Entwine copy on AWS) height profiles read per tank into `build/water_tanks_lidar.json` (`tools/landmarks/ept_tanks.py`, `tank_profiles.py`) | ODbL 1.0; lidar public domain | tall-layer `wt` records: 4-leg / 6-leg elevated, pedestal or ground tanks at lidar heights and radii, drawn with the water-tower model in generic light grey; without a lidar reading 35 m / 10 m defaults (inferred). No names unless OSM has one |
| Transmission tower heights | FAA DOF `T-L TWR` obstacles matched within 50 m; else defaults by voltage (500 kV 42 m, 138 kV 25 m, 34.5 kV 15 m; **guessed**) | Public domain | tall-layer tower heights |
| Building heights (outside lidar) | Overture Maps buildings theme (`overture`): Microsoft ML Buildings heights, OSM heights; matched to VGIN footprints with IoU > 0.5 | ODbL 1.0 (Overture buildings theme); credit "© OpenStreetMap contributors, Overture Maps Foundation, Microsoft" | 18,724 buildings use an Overture height instead of the area estimate |
| Night ground glow | VIIRS Nighttime Lights VNL V2.2 (Earth Observation Group, Colorado School of Mines), 2025 annual average radiance, county subset prepared for the blog | CC-BY-4.0; "This product was made utilizing VIIRS Nighttime Lights (VNL V2.2) data produced by the Earth Observation Group, Payne Institute for Public Policy, Colorado School of Mines." | warm additive glow patches (one per ~460 m cell brighter than 1.5 nW/cm²/sr) in the tall tiles, shown at night above 120 m |
| Signal timing | none public | — | **guessed** fixed-time plan: 90 s cycle, main street green 50 s, side street 28 s, yellow 4 s, all-red 2 s |

## Object tiles (`build/objects.py`, tiles v2)

Every object carries provenance: `src` (index into the manifest's `obj_sources`, dataset ids under the data dir's
`sources/`) and `conf`: 0 **mapped**, 1 **authoritative** (agency inventory: FRA, FCC, FAA), 2 **inferred** (placed by
a rule). Settings has a debug toggle that tints inferred objects magenta; inferred stop signs and inferred wire
connections are separate toggles, off by default.

**License gate.** Only sources with clear reuse terms go into tiles: OpenStreetMap (ODbL), Overture buildings
(ODbL), FRA / FCC / FAA (U.S. federal, public domain), VIIRS VNL (CC BY 4.0). Town of Front Royal and VDOT layers are
held back (see Layers and sources) and listed in the in-app "Considered, not used" list under the credits.

Object record (furn, tall): `[type, e, n, ground_dm, heading_deg, height_dm, conf, src, extra]`; heading is the
compass bearing the face points toward (signs and signal heads face the drivers they control; poles and towers:
crossarm direction, the bisector of the line at that node). Span record (wire, tall):
`[e0, n0, h0, e1, n1, h1, conductors, sag_ratio, kind, conf, src, arm0_deg, arm1_deg, spread_m]`, h = attachment
height above ground; the client draws a parabola with mid-span sag = span length × ratio (0.025 distribution, 0.04
transmission) and offsets the conductors along each end's crossarm. A span lives in the tile of its midpoint.

| Type (zoom) | Meaning (extra) | Count (this build) |
|---|---|---|
| `pole` (furn 15) | wood pole, crossarm `a`, `tf` transformer | 2,796 (2,400 OSM mapped, 396 inferred supports at untagged line vertices) |
| `lamp` (furn 15) | OSM street lamps | 49 |
| `sig` (furn 15) | signal mast per approach: `arm`, phase group `g`, cycle offset `o`, heads `nh` | 165 masts at 47 intersections (51 OSM clusters within 40 m) |
| `stop`, `yield` (furn 15) | MUTCD R1-1 / R1-2 on a post, `all` for all-way | 245 mapped stop, 10 yield, 1,783 inferred stop |
| `xw` (furn 15) | continental crosswalk stripes (`w` road width) | 163 |
| `rx` (furn 15) | FRA crossing assembly per approach: crossbuck, `fl` flashers, `gate`, `st` stop sign | 96 assemblies at 48 crossings (9 gated) |
| `sub` (furn 15 + 13) | substation pad + fence + equipment (`w`, `l`) | 16 |
| `sigx`, `rxx` (furn 13) | far markers: one per signal intersection / rail crossing | 47 / 48 |
| `twr` (tall 13) | transmission tower (`kv`, design, `hs` height source faa or default) | 624 (554 mapped, 70 inferred supports) |
| `mast` (tall 13 + 11) | communication tower (`k`, `lit`) | 38 (16 FCC, 13 FAA, 9 OSM) |
| spans | wire 15 (`d`), tall 13 (`t` + shield wire), tall 11 (`T` single line) | 2,775 distribution, 637 transmission |
| glow (tall 13 / 11) | VIIRS 2025 radiance cells > 1.5 nW/cm²/sr / 2×2 aggregates | 762 / 199 |

### Object rings by mode (radius in metres, `-` = off; detail high, low detail shrinks the near rings)

| Mode | furn z15 | furn z13 | wire z15 | tall z13 | tall z11 |
|---|---|---|---|---|---|
| Car / train / canoe | 1,200 (low 700) | - | 900 (low 600) | 8,000 (low 5,000) | - |
| Airplane or free view, below 250 m above ground | 960 | 3,000 | 720 | 8,000 | - |
| Airplane or free view, 250–1,200 m | - | 4,000 | - | 8,000 | 20,000 |
| Airplane cruise / free view above 1,200 m | - | 5,000 (off above 3 km) | - | 6,000 (off above 2.5 km) | 30,000 |
| Caps (tiles) | 30 | 16 | 24 | 30 | 12 |

Free view (Vehicles → Free view, or `sim.freeView({e, n, dist, yaw, pitch})`): drag to orbit, wheel or Shift/Ctrl
to zoom, W/A/S/D to pan (speed scales with distance).

Dedupe: towers within 100 m: FCC > FAA > OSM; signal nodes within 40 m form one intersection; FRA crossings snap to
the nearest OSM level crossing within 60 m. Signal approaches come from the OSM car roads within 12 m of the
intersection centre (legs merged within 25°); the mast stands on the far-right corner of each approach with the arm
over the approach lanes; timing is a **guessed** fixed 90 s cycle. Mapped stop signs face the traffic named by the
OSM `direction` tag, else the traffic heading to the nearest junction, 1.2 m beyond the right road edge. Rail gates
lower about 30 s (at least 150 m) before the sim's train reaches the crossing and rise when the last car has
cleared. Night mode (Settings or N) darkens the sky to dark blue and lights lamps, windows (procedural, ~40 % lit),
signal lenses, red aviation lights and the VIIRS ground glow.

## How tiles are built (`build/`)

- `terrain.py`: for each tile, a 65×65 grid evenly spaced in latitude/longitude across the tile (shared edges),
  sampled bilinearly from the best DEM (1 m downtown > 1/3" county > 1" wide), stored as little-endian int16
  decimetres (8,450 bytes). The client adds skirts to hide cracks between levels.
- `layers.py vec`: county roads, the county railroad layer, NHD water polygons and named rivers are clipped to
  each z14 tile (+2 m) with shapely and simplified (0.8 m lines, 1.5 m polygons); labelled points are binned by
  tile. Coordinates are local metres rounded to 0.1 m.
- `layers.py bld`: footprints simplified 0.3 m, base = lowest DEM height under the outline, height from lidar
  where the footprint lies inside the lidar tile, else an Overture height (footprint IoU > 0.5, height 2.5–80 m),
  else the area estimate; binned by centroid into z15 tiles. The third field of each building records the source:
  0 lidar, 1 area estimate, 2 Overture/Microsoft ML Buildings, 3 Overture/OSM.
- `layers.py vec` also conflates road attributes onto each county centreline (`build/roadattrs.py`): samples every
  ~25 m look for VDOT, town and OSM lines within 8 m and 20°; the best-voted feature per source wins. The fifth field
  of each road is `{mph, ms, ow, ln, dv, sf, cd}` (only known keys): 90 roads with an OSM limit (VDOT, town and county
  speeds are held back), 114 one-way, 82 with lanes, 342 with surface, all OSM. Note: the road geometry, names and
  the legacy `speed` field (ribbon width fallback) are the pre-existing Warren County E911 centrelines; their terms
  are silent too: they are not redistributed here (docs/GETTING-DATA.md).
- `objects.py`: furn / wire / tall object tiles from the normalized sources (`COUNTY_SIM_SOURCES`, default
  `<data>/sources`), ground heights from the same DEMs; writes `objects-build.json` with counts.
- `trees.py` (flora): samples trees from the NLCD canopy raster + OSM, assigns species (`trees_species.py`, FIA
  weights from `trees_fia.py`), writes 12-byte records (x, y u16; ground dm i16 absolute; height 0.25 m u8; crown dm
  u8; species u8; flags u8; property u16), ≤ 4,000 per z15 tile, and `flora-build.json` with counts (~40 s).
- `layers.py routes`: graph stitching (endpoints snapped, longest shortest-path), resampling, elevation profiles,
  clipping to the county + 1.5 km, river half-widths, nearest boat landing, runway geometry.
- `manifest.py`: coverage index, places, credits.
- `aerial.py`: counts aerial tiles per zoom over the coverage, samples real tile sizes, prints a disk estimate,
  refuses to start if the estimate exceeds 90 % of the cap, then prefetches politely (≤ 3 requests/s, retries
  with backoff, stops on 403/429).

## Sizes on disk (this build)

| Layer | Tiles | Bytes (apparent) | On disk |
|---|---|---|---|
| terrain | 5,131 (z8 2, z9 4, z10 12, z11 42, z12 26, z13 79, z14 261, z15 973, z16 3,720, z17 12) | 43.4 MB | 61 MB |
| vec | 939 | 2.4 MB | 4.8 MB |
| bld | 1,008 | 4.4 MB | 6.8 MB |
| flora (replaces tree) | 917 (2.29 M trees) | 27.5 MB | 29 MB |
| routes | 5 files | 0.3 MB | 0.3 MB |
| furn (v2: z15 441 + z13 23) | 464 | 0.30 MB | 1.9 MB |
| wire (v2) | 205 | 0.20 MB | 0.8 MB |
| tall (v2: z13 41 + z11 6, incl. VIIRS glow) | 47 | 0.16 MB | 0.2 MB |
| vec (v2, with OSM road attributes) | 939 | 2.42 MB (+0.02 MB) | 4.8 MB |
| bld (v2, with Overture heights) | 1,008 | 4.38 MB | 6.8 MB |
| **tiles total** | 7,781 | **65 MB** | **89 MB** |
| aerial cache | see below | capped at 8 GB | |

**Aerial cache.** The plan before fetching counted 20,404 tiles for z9–z18 (z9–z12 wide box, z13–z17 county
+ 2 km, z18 corridors) and estimated 320 MB from sampled tile sizes. The cache (raw VBMP tiles plus 512 px
texture mosaics) has a hard cap of 8 GB with least-recently-used eviction; the server fills missing tiles on
demand through the same cap and rate limit. Logs are bounded (the prefetch log is overwritten each run; the
server writes no request log and its unit sends stdout to null).


## Santa mode (Christmas 2026)

- Delivery targets: house-like footprints (50-400 m2, under 12 m tall) from the building tiles already loaded around
  the camera; never labelled with addresses, streets or names ("Nice house #N" only).
- County outline (`web/js/santa-county.js`): union of the 2020 Census TIGER/Line voting districts for county 51187
  (`sources/census-geographies/norm.geojson.gz`), simplified to 25 m. US Census Bureau, public domain.
- Music (`web/js/santa-audio.js`): public-domain compositions ("Jingle Bells" 1857, "We Wish You a Merry Christmas",
  "Deck the Halls", "O Christmas Tree", "God Rest Ye Merry Gentlemen") written as note lists and arranged/synthesized
  in-house; no recordings are used.
- Voice (`web/audio/santa/*.mp3`): four short real recordings from Freesound, all CC0 1.0 (public domain
  dedication): sounds 331333 by metaepitome and 536245 by Cloud-10, trimmed and loudness-normalized
  (`web/audio/santa/CREDITS.md`). Fallback: the device's own speechSynthesis.
- No trademarked characters: on screen the lead is "the red-nosed lead reindeer".



## Traveling gold toilet (weekly easter egg)

- Spots (`web/js/goldtoilet/spots.json`, `build/gold_toilet.py`): OpenStreetMap POIs (ODbL 1.0) with shop / amenity /
  office / leisure tags, Overture Maps building footprints (ODbL), OSM streets; town limits from the US Census TIGERweb
  Places layer (Town of Front Royal, GEOID 5129968, public domain); hint areas from USGS GNIS populated places (public
  domain). Only `[lat, lon, facing, area, category]` is published: no host names or addresses. docs/GOLD-TOILET.md.


## Data shipped in this repository

No tiles ship. These small derived files do, each judged against its source license:

| File | Built from | License / credit |
|---|---|---|
| `build/trees_data/trees_fia.json` | USDA Forest Service FIA DataMart plots (Warren + 6 neighbouring counties) | Public domain (USDA FS) |
| `build/trees_data/trees_npn.json` | USA National Phenology Network individual phenometrics 2012-2025 | CC BY 4.0: "USA National Phenology Network. 2026. Plant and animal phenology data. http://doi.org/10.5066/F78S4N1V" |
| `build/water_tanks_lidar.json` | OSM `man_made=water_tower` / `storage_tank` ids + USGS 3DEP lidar (VA_NShenandoah_1_2020) height readings | ODbL 1.0 (© OpenStreetMap contributors); lidar public domain |
| `web/js/goldtoilet/spots.json` | OSM POIs, Overture buildings, Census TIGER town limits, USGS GNIS area names; positions only, no names or addresses | ODbL 1.0 (© OpenStreetMap contributors, Overture Maps Foundation); TIGER and GNIS public domain |
| `web/js/gasdata.js` | OSM `amenity=fuel` stations and `building=roof` outlines, Overture roof outlines | ODbL 1.0 (© OpenStreetMap contributors, Overture Maps Foundation) |
| `web/js/trees/species.json` | species table: USA-NPN phenology medians (normalized to Front Royal), USDA FS Silvics of North America facts | CC BY 4.0 (USA-NPN, credited); USDA FS public domain |
| `web/js/models/county-catalog.json` | the sim's own model catalog | MIT (this repo) |
| `tests/browser/bridge-drives.json` | test paths along OSM road spans | ODbL 1.0 (© OpenStreetMap contributors) |
| `tests/js/fixtures/material/` | a small excerpt of one AvioWeave maps material cell and its index (github.com/avioweave/maps): ground classes only | ODbL 1.0 (© OpenStreetMap contributors; USDA FSA NAIP; MRLC NLCD) |
| `web/audio/santa/*.mp3` | Freesound sounds 331333 (metaepitome) and 536245 (Cloud-10) | CC0 1.0; credited in `web/audio/santa/CREDITS.md` |
| `web/vendor/calliope-boat/` | Calliope Run steamboat, from Lewis Moten's Kognabo project, made with AI assistance | MIT (same as this repo) |

ODbL: the OSM-, Overture- and AvioWeave maps-derived files above are Derived Databases under the Open Database License 1.0
(https://opendatacommons.org/licenses/odbl/1-0/); keep the attribution and share changes to them under the same
license. Nothing from the held sources (Town of Front Royal GIS, VDOT layers, VGIN building footprints, county or town
zoning, Chesapeake Conservancy land cover, Warren County GIS layers) ships in any form. In the public export, the gas
canopy outlines that were traced from VGIN footprints were removed (`web/js/gasdata.js` keeps the OSM station list
and OSM/Overture outlines only), and the roaming-spot weights for named host businesses were removed.
