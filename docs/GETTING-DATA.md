# Getting the data

The repository holds code only. To run the sim you build the tiles yourself from public data. This guide lists
every source the Warren County build uses, where each file goes, which script reads it, and the order to run the
builds. Sizes and times are from the Warren County build on an 8-core Linux box; times marked "not measured" were not
recorded.

**Be aware before you start:**

- The scripts in `build/` read **normalized** input files (gzipped GeoJSON in WGS 84, and small `.npz` grids). The
  fetch and normalize scripts that made them for Warren County are not in this repository yet. For each input below
  the format and the fields the build reads are given, so you can produce them with your own tools (GDAL/ogr2ogr,
  `osmium`, DuckDB, a few lines of Python). Publishing the fetch kit is planned.
- Download only what you need: clip every dataset to your county plus about 2 km.
- Keep each source's license with it. The in-app Credits panel and [DATA.md](DATA.md) list them.

## Folders

| Folder | Env var | Default | Holds |
|---|---|---|---|
| inputs | `COUNTY_SIM_SRC` | `./inputs` | read-only normalized inputs: `terrain/`, `county/raw/`, `buildings3d/` |
| sources | `COUNTY_SIM_SOURCES` | `<data>/sources` | read-only per-dataset folders (`<id>/norm.geojson.gz` and raw extracts) |
| data | `COUNTY_SIM_DATA` | `./data` | everything the builds write: `tiles/<version>/`, `manifest.json`, `credits.json`, `routes/`, `aerial-cache/` |

`inputs/` and `data/` are gitignored. Put real paths in `.env` at the repo root (copy `.env.example`); the build
scripts and the server read it, and real environment variables win over it.

## Python for the builds

The server needs only the standard library. The builds need numpy and shapely; some need more:

```sh
python3 -m venv .venv
.venv/bin/pip install numpy shapely pyproj scipy pillow laspy[lazrs]
```

Docstrings in `build/*.py` say `.venv/bin/python`: that is this venv.

## Sources

Each entry: URL, license, where it goes, which script reads it, size.

### 1. County boundary: U.S. Census TIGER/Line

- URL: https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html (Counties), or TIGERweb
  https://tigerweb.geo.census.gov/
- License: public domain (U.S. Government work).
- Put: `inputs/county/raw/county-boundary.geojson.gz`, one Polygon/MultiPolygon feature (`NAME`, `GEOID`).
  For Warren County, VA the GEOID is `51187`.
- Read by: `build/common.py county_polygon()` (every builder that clips to the county), `build/aerial.py`.
- Size: under 100 KB clipped.

### 2. Elevation: USGS 3DEP DEMs through The National Map (TNM)

- URL: https://apps.nationalmap.gov/downloader/ (Elevation Products (3DEP)); direct staged files under
  `https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/`.
- License: public domain. Credit: "Elevation data: U.S. Geological Survey, 3D Elevation Program (3DEP)."
- Three grids, all heights in metres NAVD88:

| File (`inputs/terrain/`) | Product | Warren County tiles | Format |
|---|---|---|---|
| `dem-county-3dep13.npz` | 1/3 arc-second (~10 m) DEM, county + ~3 km | `13/TIFF/current/n39w078`, `n39w079`, `n40w078`, `n40w079` (`USGS_13_<tile>.tif`, a few hundred MB each) | `h_dm` int16 decimetres (row 0 = north edge, nodata < -3000), `lat0`, `lng0` (north-west sample), `dlat`, `dlng` (degrees per sample), on the DEM's native lat/lng grid |
| `dem-wide-3dep1as.npz` | 1 arc-second (~30 m) DEM, a wide box for the horizon (Warren: lng -78.74 to -77.70, lat 38.49 to 39.29) | `1/TIFF/current/...` same four 1x1 degree tiles (~50 MB each) | same keys as above |
| `dem-downtown-3dep1m.npz` | 1 m DEM for the town centre (Warren: project `VA_NorthernShenandoah_2020_D20`, tile `USGS_1M_17_x74y432`) | `1m/Projects/<project>/TIFF/` (~100-200 MB per tile; read only a window with GDAL `/vsicurl/`) | on the local metre grid: `e0`, `n0`, `step` (1.0), `h` float32 metres (Gaussian-smoothed, sigma 1.5 m), optional `h_raw`; rows grow northward |

- Read by: `build/terrain.py` (and `common.Surface` in every builder that needs ground height).
- Output: `tiles/<v>/terrain`, ~61 MB for Warren County (5,131 tiles, z8-z17). Build time: not measured (minutes).

### 3. Lidar point cloud: USGS 3DEP LPC through TNM

- URL: TNM downloader, dataset "Lidar Point Cloud (LPC)", or the same flights as Entwine Point Tiles on AWS
  (`https://s3-us-west-2.amazonaws.com/usgs-lidar-public/`). Warren County: tile
  `USGS_LPC_VA_NorthernShenandoah_2020_D20_17spd425110.laz` (62 MB) under
  `https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/VA_NorthernShenandoah_2020_D20/`.
- License: public domain.
- Put: `inputs/buildings3d/lidar/points-above-ground.npz` with arrays `e`, `n` (local metres, float32), `h` (height
  above the DEM ground, float32), `nret` (number of returns, uint8); points above ground only. Downtown building
  heights use single-return points (roofs).
- Read by: `build/layers.py bld` (required by that step as written). Water tank heights in
  `build/water_tanks_lidar.json` were read from the same flight and ship with the repo.
- Note: the LPC tiles of this project are in NAD83(2011) UTM zone 17N (EPSG:6346).

### 4. Aerial imagery: Virginia VBMP (Virginia only)

- URL: VGIN tile service
  `https://vginmaps.vdem.virginia.gov/arcgis/rest/services/VBMP_Imagery/MostRecentImagery_WGS/MapServer/tile/{z}/{y}/{x}`.
- License: approved as public domain by the VBMP program; credit "Virginia Geographic Information Network (VGIN)".
  Carry the note that it is "for general information only" (Code of Virginia 54.1-402(C)) where measurements show.
- Put: nothing to download by hand. `build/aerial.py plan` estimates the tile count and disk use;
  `build/aerial.py fetch --zooms 9-17 --max-gb 8` prefetches politely (at most 3 requests/s, stops on 403/429) into
  `data/aerial-cache/`. The server fills missing tiles on demand through the same capped cache.
- Size: the Warren County plan estimated 320 MB for z9-z18 coverage; the cache is capped at 8 GB
  (`COUNTY_SIM_AERIAL_CAP_GB`).
- **Outside Virginia** the upstream URL in `server/aerial_cache.py` (`UPSTREAM`) must point at another public tile
  source. USDA NAIP (https://naip-usdaonline.hub.arcgis.com/, public domain, 60 cm, every state, leaf-on) is the
  usual choice; some states run their own public orthoimagery services. Check the terms of any tile service before
  you cache it.

### 5. OpenStreetMap (Overpass API or a Geofabrik extract)

- URL: Overpass API https://overpass-api.de/ (one bounding-box query per theme), or a state extract from
  https://download.geofabrik.de/ cut with `osmium extract`.
- License: ODbL 1.0. Credit "© OpenStreetMap contributors". Derived tiles stay under ODbL.
- Put:

| File | What | Read by |
|---|---|---|
| `inputs/county/raw/osm.geojson.gz` | labelled points: `name`, `natural` (peak, ...), `ele`, `osm_id` | `layers.py` (labels, places) |
| `inputs/county/raw/railroad.geojson.gz` | `railway=rail` lines (geometry only) | `layers.py routes`, `bridges.py`, `crossings.py` |
| `data/raw/overpass-aeroway-place.json` | raw Overpass JSON (`out geom`) of `aeroway=*` (runways, taxiways, aprons, helipads, aerodromes) and `place=*` in the county box | `layers.py` (runway spawn line, places), `airport.py`, `aeroway_clear.py` |
| `<sources>/osm-3d/overpass-3d.json.gz` | raw Overpass JSON (`out body geom`) with way node ids: highways, bridges, railways, power, barriers, fuel, `building=roof` | `objects.py`, `bridges.py`, `crossings.py`, `gas_canopies.py` |
| `<sources>/osm-power/norm.geojson.gz` | `power=*` poles, towers, lines, substations | `objects.py` |
| `<sources>/osm-traffic-control/norm.geojson.gz` | signals, stop/yield signs, crossings, street lamps | `objects.py` |
| `<sources>/osm-structures/norm.geojson.gz` | `man_made=water_tower` / `storage_tank` | `objects.py` |
| `<sources>/osm-roads/norm.geojson.gz` | `highway=*` lines with `highway`, `maxspeed`, `lanes`, `oneway`, `surface`, `layer` | `roadattrs.py`, `planned_roads.py`, `gold_toilet.py` |
| `<sources>/osm-trees/overpass-trees.json.gz` | `natural=tree/tree_row/wood`, `landuse=forest/residential` | `trees.py` |
| `<sources>/osm-pois/norm.geojson.gz` | shop / amenity / office / leisure points | `gold_toilet.py` |

- Size: the Warren County Overpass extracts total about 35 MB.

### 6. Overture Maps (buildings, places)

- URL: https://docs.overturemaps.org/getting-data/ (GeoParquet on S3/Azure; DuckDB with a bbox filter works well).
- License: buildings and places themes are ODbL 1.0 (they include OSM and Microsoft ML Buildings). Credit
  "© OpenStreetMap contributors, Overture Maps Foundation".
- Put: `inputs/county/raw/buildings.geojson.gz` (footprint polygons; the bld layer needs geometry only),
  `<sources>/overture/buildings.geojson.gz` and `norm.geojson.gz` (with `height`, `class`, `src`), and
  `<sources>/overture/places.geojson.gz` (`name`, `category`).
- Read by: `layers.py bld` (footprints and heights), `trees.py` (keeps trees out of footprints), `gas_canopies.py`,
  `planned_roads.py`, `gold_toilet.py`.
- Size: about 6 MB for Warren County.
- The original build uses Virginia's VGIN building footprints for `buildings.geojson.gz`. Their terms are silent, so
  use Overture footprints instead; nothing VGIN-derived is published here.

### 7. Tree canopy: NLCD Tree Canopy Cover (USFS / MRLC)

- URL: https://www.mrlc.gov/data/nlcd-tree-canopy-cover-conus (the MRLC WCS 2.0.1 service can cut a subset in EPSG:5070
  metres).
- License: public domain.
- Put: `<sources>/nlcd-tcc/tcc_2021_warren_alb30.tif` (30 m, EPSG:5070) plus a `.json` with its grid origin and size
  (the TIFF from the WCS has no geo tags). Rename for your county, or edit the two paths at the top of `trees.py`.
- Also: USDA NASS Cropland Data Layer for forest classes, https://www.nass.usda.gov/Research_and_Science/Cropland/
  (public domain), at `<sources>/usda-cdl/CDL_2024_<county FIPS>.tif`.
- Read by: `build/trees.py`. Size: ~2 MB (canopy) and ~3 MB (CDL) for one county.

### 8. Tree species: USFS Forest Inventory and Analysis (FIA)

- URL: https://apps.fs.usda.gov/fia/datamart/ (state CSV files `<ST>_PLOT`, `<ST>_COND`, `<ST>_TREE`).
- License: public domain.
- Put: `<sources>/usfs-fia/` (the Warren County subset of 7 counties is ~31 MB of CSV).
- Read by: `build/trees_fia.py`, which writes `build/trees_data/trees_fia.json`. **That file ships** for Warren County
  and its neighbours, so you need FIA only for another region.
- Phenology: USA-NPN individual phenometrics (https://www.usanpn.org/data, CC BY 4.0) are summarized in
  `build/trees_data/trees_npn.json`, which also ships.

### 9. Addresses: US DOT National Address Database (NAD)

- URL: https://www.transportation.gov/gis/national-address-database (or its public FeatureServer; filter one county
  by bbox and `County LIKE '<name>%'`).
- License: not subject to copyright, re-use without limitation (data.gov lists it CC0). Condition: it is not a mailing
  list; don't offer a bulk list or export.
- Put: `<sources>/nad/nad-<county>-<st>.json.gz` (Warren: `nad-warren-va.json.gz`, ~1 MB).
- Read by: `build/planned_roads.py` (a street with addresses stays real).

### 10. Obstacles and towers: FAA Digital Obstacle File (DOF) and FCC ASR

- URL: FAA DOF https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dof/ ; FCC Antenna Structure
  Registration https://www.fcc.gov/uls/transactions/daily-weekly (`r_tower.zip`).
- License: public domain.
- Put: `<sources>/faa-obstacles/norm.geojson.gz` (`type`, `agl_ft`, `lighting`, `marking`, `oas`),
  `<sources>/fcc-asr/norm.geojson.gz` (`reg_no`, `overall_agl_m`, ...). FAA runway outlines go in
  `<sources>/faa-aeronautical/runways.geojson.gz` (`DESIGNATOR`, `LENGTH`, `WIDTH`, `COMP_CODE`).
- Read by: `objects.py` (mast and tower heights, aviation lights), `markers.py` (wire markers), `aeroway_clear.py`.
- Size: tens of KB for one county.

### 11. Bridges: FHWA National Bridge Inventory (NBI)

- URL: https://www.fhwa.dot.gov/bridge/nbi/ascii.cfm or the NTAD layer https://geodata.bts.gov/
- License: public domain.
- Put: `inputs/county/raw/nbi-bridges.geojson.gz`, points with `structure_` (structure number), `facility_c`
  (facility carried), `features_d` (features intersected), `year_built`, `deck_width`.
- Read by: `layers.py` (labels), `bridges.py`, `crossings.py`, `gradesep.py`. Rail crossings come from the FRA
  Highway-Rail Crossing Inventory (https://data.transportation.gov/ dataset `m2f8-22s6`, public domain) at
  `<sources>/fra-crossings/norm.geojson.gz`.

### 12. Water: USGS National Hydrography Dataset (NHD)

- URL: https://www.usgs.gov/national-hydrography (NHD or NHDPlus HR by HU4 or state).
- License: public domain.
- Put: `inputs/county/raw/nhd-flowlines.geojson.gz` (`gnis_name`, `ftype`, `fcode`) and `nhd-areas.geojson.gz`
  (`GNIS_NAME`, `FTYPE`).
- Read by: `layers.py` (water, canoe routes), `bridges.py`, `markers.py`, `trees.py`.

### 13. Roads: the road centreline input

- The original build uses the Warren County E911 road centrelines (`inputs/county/raw/county-roads.geojson.gz`,
  fields `street`, `routenum`, `class`, `oneway`, `speed`). Their reuse terms are silent, so they are **not**
  redistributed and are not recommended for a public build.
- Open substitute: OSM `highway=*` car roads converted to the same file and fields (`street` = `name`, `routenum` =
  `ref`, `class` = `highway`, `speed` = `maxspeed` in mph or empty, `oneway` from OSM). The road ribbons, bridges,
  tours and paper-street check all read this file.
- Optional, same caveat (county layers, terms silent, use only if your county's terms allow it):
  `boat-landings`, `trailheads`, `addresses`, `parcels` in `inputs/county/raw/`.

### 14. Optional extras

- Night glow: VIIRS Nighttime Lights VNL V2.2 (Earth Observation Group, Colorado School of Mines, CC BY 4.0), a county
  subset as `.npz` at `COUNTY_SIM_VIIRS` (default `inputs/viirs/vnl_2025_warren.npz`). Off by default in the app.
- Place hints: USGS GNIS (public domain), `<sources>/usgs-gnis/norm.geojson.gz`, for `gold_toilet.py`.
- Notable places list: `COUNTY_SIM_NOTABLE` (a GeoJSON of points); optional.

## Build order

Run from the repo root with your venv. Each step writes into `data/tiles/<TILES_VERSION>/` (`build/common.py`).

| Step | Command | Needs | Writes | Time (Warren) |
|---|---|---|---|---|
| 1. Terrain | `python build/terrain.py` | DEMs, boundary | `terrain` | not measured |
| 2. Paper streets (optional) | `python build/planned_roads.py` | roads, OSM roads, NAD, Overture, aerial cache | `data/planned-roads.json` | not measured |
| 3. Vectors, buildings, routes | `python build/layers.py vec bld routes` | roads, rail, NHD, NBI, OSM points, footprints, lidar | `vec`, `bld`, `data/routes/` | not measured |
| 3b. Airport surfaces | `python build/airport.py` | `data/routes/airport.json` (step 3), OSM aeroway extract (`data/raw/overpass-aeroway-place.json`); FAA NASR runway numbers are built in (optional check: `<sources>/faa-nasr/APT_RWY.csv`, `APT_RWY_END.csv` from the FAA 28-day subscription) | `data/routes/airport-surfaces.json` (docs/AIRPORT.md) | ~1 s |
| 4. Objects | `python build/objects.py` | sources (OSM, FRA, FCC, FAA) | `furn`, `wire`, `tall` | ~6 s |
| 5. Trees | `python build/trees.py` | NLCD, CDL, OSM trees, Overture, NHD, aeroways | `flora` (~29 MB) | ~31 s |
| 6. Bridges | `python build/bridges.py` then `python build/terrain_cuts.py` | roads, rail, NHD, NBI, FRA, OSM | `brg`, terrain cuts | ~39 s + ~1 s |
| 7. Gas canopies (optional) | `python build/gas_canopies.py` | `bld` tiles, OSM, Overture | `web/js/gasdata.js` | not measured |
| 8. Manifest | `python build/manifest.py` | all tiles | `data/manifest.json`, `data/credits.json` | seconds |
| 9. Aerial prefetch (optional) | `python build/aerial.py plan`, then `fetch` | boundary, routes | `data/aerial-cache/` | depends on the rate limit |

Do not run `layers.py tree`: that old tree layer came from a land cover dataset with an unconfirmed license and is
not in the manifest.

Tile formats are immutable in browsers (cached for a year). If you change a tile format, bump `TILES_VERSION` in
`build/common.py` so the URLs change.

## Run the server

```sh
COUNTY_SIM_PUBLIC=1 python3 server/server.py      # http://127.0.0.1:8080/
```

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `COUNTY_SIM_DATA` | `./data` | data dir the server reads and the builds write |
| `COUNTY_SIM_SRC` | `./inputs` | normalized inputs (builds only) |
| `COUNTY_SIM_SOURCES` | `<data>/sources` | per-dataset source folders (builds only) |
| `COUNTY_SIM_BIND` | `127.0.0.1` | server bind address |
| `COUNTY_SIM_PORT` | `8080` | server port |
| `COUNTY_SIM_PUBLIC` | `0` | `1` = no owner gate (local use) |
| `COUNTY_SIM_OWNER` | empty | when not public: requests must come from a loopback proxy with `Tailscale-User-Login` equal to this |
| `COUNTY_SIM_AERIAL_CAP_GB` | `8` | hard cap of the aerial cache (LRU eviction) |
| `COUNTY_SIM_AERIAL_RATE` | `3` | upstream aerial requests per second |
| `COUNTY_SIM_AERIAL_FETCH` | `1` | `0` = serve the cache only, never fetch |
| `COUNTY_SIM_ALLOW_HELD` | unset | `1` builds held sources for local evaluation only; never publish such tiles |
| `COUNTY_SIM_VIIRS`, `COUNTY_SIM_NOTABLE` | see above | optional inputs |
| `ATLAS_PTILES` | unset | tests only: compare tile math with another implementation |

A sample systemd unit and env file are in `deploy/`.

## Another county

Today the code is Warren County first. To try another county:

1. Set the local origin `REF` (a public point near the centre) in `build/common.py` **and** `web/js/geo.js`.
2. Build every input above for your county (boundary first; clip everything to it plus 2 km).
3. Change the aerial `UPSTREAM` in `server/aerial_cache.py` if you are outside Virginia, and its credit in
   `build/manifest.py`.
4. Search `web/js/` for Warren / Front Royal (about 30 files: places, tours, landmarks, events, Santa mode, labels)
   and remove or replace what doesn't apply. Landmarks and events are separate modules, each hooked by one line.
5. Rebuild, run `build/manifest.py`, and check the Credits panel names every source you used.

A region config (origin, boundary, names, imagery in one place) is planned so this becomes a settings change.
