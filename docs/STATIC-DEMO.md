# Static demo (GitHub Pages)

A server-free copy of the sim runs at https://avioweave.github.io/sim/ from plain files on the
`gh-pages` branch of github.com/avioweave/sim. It streams the same PTiles as the live sim, built from
openly licensed inputs only. No aerial photos: the ground is drawn per material class (grass, forest, fields,
pavement, water) from the public AvioWeave maps cells (docs/MATERIAL-GROUND.md), with height/slope shading where no
cells exist.

## How the client knows

`web/js/sitemode.js` (tests: `tests/js/sitemode.test.mjs`):

- `baseUrl(location.href)` is the page's directory (`/sim/` on Pages, `/` on the live server). Every
  data and tile URL is that base plus a relative path from the manifest, so the site works under any sub-path.
- `isStatic(manifest, search)`: static when the manifest says `"static": true` or has no `tex` layer. `?static=1`
  forces it on the live server (for testing), `?static=0` turns it off.
- In static mode the client drops the `tex` and `aerial` layers, hides the minimap, never calls `/api/stats`, and
  rewrites the landing text. Terrain tiles get vertex colours from `groundColor(height, slope)` instead of aerial
  photos (valley fields, forested ridges and valley slopes, rock on cliffs), a placeholder until the material layer.

The live server's manifest still lists `tex` and `aerial`, so the live sim does not change.

## What is off in static mode, and why

| Feature | Why |
|---|---|
| Aerial imagery on the terrain, minimap | VBMP tiles come through the server's bounded cache; the static demo draws ground classes from AvioWeave maps cells instead (docs/MATERIAL-GROUND.md) |
| Owner gate, `/api/stats`, `/healthz`, `/videos` | server-only |
| Paper streets (planned / under construction) | the classifier checks county E911 centrelines (terms unclear) |
| GPS address search | not on master; the static build ships no addresses either way (NAD stays out) |
| Boat-landing canoe start | county boat landings are held; the canoe starts near the top of the river route |
| Gas canopies traced from footprints | the export drops the 18 canopies traced from VGIN footprints (tools/public/scrub.py) |

## Building the tile set

```sh
COUNTY_SIM_PY=.venv/bin/python .venv/bin/python build/static_site.py
```

`build/static_site.py` writes to `data-static` (override with `COUNTY_SIM_STATIC`), never the
live data dir. It runs the normal builders against a shim input dir (see the module docstring):

| Layer | Static source | Live source it replaces |
|---|---|---|
| terrain | USGS 3DEP (live tiles; the tiles cut under county-road overpasses rebuilt from the DEM, then cut along the OSM-based grade separations) | same DEM, county-road cuts |
| vec roads, rail | OpenStreetMap `highway=*` car roads (no tracks, paths, driveways or private service roads) and `railway=rail` | Warren County E911 centrelines, county railroad |
| vec water, labels | USGS NHD; OSM places, peaks, viewpoints, notable public places; GNIS positions; NBI bridges. No county boat landings or trailheads, no OSM `place=isolated_dwelling` / `farm` names | + county boat landings, trailheads |
| bld | Overture buildings (OpenStreetMap + Microsoft ML Buildings), heights from USGS lidar downtown, else Overture, else size estimates | VGIN footprints |
| brg | bridge and grade-separation spans along the OSM roads and rail (OSM bridge tags, NBI, FRA, NHD) | same rules along county centrelines |
| flora, furn, wire, tall | live tiles (NLCD, FIA, CDL, NHD, OSM, Overture, FAA, FCC, FRA, HIFLD, VIIRS; `HELD_SOURCES` already excluded), hardlinked from the live version (this branch's, else the newest live one); the `approach` step then tops or cuts the flora trees above FRR's approach surfaces (`build/approach_clear.py`, docs/AIRPORT.md), rewriting only the tiles it changes | — |
| routes | rail (OSM), rivers (NHD), car tour on OSM roads, runway (OSM) | car tour on county centrelines |
| airport surfaces | `build/airport.py`: runway 10/28 painted to FAA AC 150/5340-1M (FAA NASR size and marking type), OSM taxiways, apron, helipads (docs/AIRPORT.md) | same file (not built on the live data dir yet) |

Road width falls back to a per-class speed guess where OSM has no lanes; the car HUD limit still shows only OSM
`maxspeed`. The manifest gets `"static": true` and no `tex` / `aerial` layers; `credits.json` lists the static
sources (OpenStreetMap and Overture under ODbL with attribution) and the held ones under "Considered, not used".

## Publishing

`tools/public/publish-pages.sh` (branch `tools/publish-public`): exports the code through the same scrub as the
public repo, uses `web/` as the site root, adds `data/` and `t/<version>/` from the static tile set and a
`.nojekyll`, runs `tools/public/scan.py` over the whole site, then commits and pushes `gh-pages` and turns Pages on.
`--site DIR` only writes the site to a directory (serve it under `/sim/` to test locally).

Browser check: `NODE_PATH=... node tests/browser/pages-smoke.js https://avioweave.github.io/sim/ <out>`
(static mode, terrain from the sub-path, no server requests, no errors, car and plane spawn, three screenshots).
