<a href="https://avioweave.github.io/"><img src="https://avioweave.github.io/brand/avioweave-icon-rounded.svg" width="32" height="32" alt="AvioWeave" align="left"></a>

# AvioWeave Sim

<img src="icon.svg" width="72" height="72" alt="icon" align="right">


[![AvioWeave Sim: explore by air, land and water. A high-wing trainer flies over mountains at sunset above a freight train on a river bridge, a canoe and a car on a bridge road.](docs/social-preview-640.jpg)](docs/social-preview.jpg)

AvioWeave Sim. Part of the AvioWeave family of browser-based flight simulator peripherals. Drive and fly a real US
county built only from public data; Warren County, Virginia is the first region.

It runs in a desktop browser: three.js with **no build step** (plain ES modules, three.js vendored in `web/vendor/`),
a small **Python standard-library server**, and **streaming tiles**. Terrain, roads, buildings, trees and objects are
cut into Web Mercator `z/x/y` tiles and loaded only around the camera, so the whole county is never in memory at once.

Warren County is the worked example: every name, landmark and event in the code today is from Warren County and the
town of Front Royal. Pointing it at another county takes some work (see "Another county" below).

> **Live demo: https://avioweave.github.io/sim/** (desktop Chrome, Edge, Firefox or Safari with WebGL).
> It is a static copy on GitHub Pages: no server, about 80 MB of tiles built only from openly licensed data, streamed
> as you move. It has no aerial photos: the ground is drawn per material class (grass, forest, fields, pavement, water)
> from the [AvioWeave maps](https://github.com/avioweave/maps) cells, loaded from https://avioweave.github.io/maps/
> ([docs/MATERIAL-GROUND.md](docs/MATERIAL-GROUND.md)). It has no minimap and no paper-street markings; [docs/STATIC-DEMO.md](docs/STATIC-DEMO.md) lists what differs and why. The tiles live on the `gh-pages`
> branch, not in `main`. To run the full sim locally, build the data with [docs/GETTING-DATA.md](docs/GETTING-DATA.md).

## What it looks like today

![The high-wing trainer airplane parked at the west end of runway 10 at Front Royal-Warren County Airport in the sim, with the white centerline running ahead, bare winter trees and evergreens along the field, a pond to the right, and the six-gauge instrument panel along the bottom.](docs/screenshot-airport.jpg)

The airplane ready for takeoff on runway 10 at Front Royal-Warren County Airport (v0.2.2, December 2026). This picture will be replaced
as the graphics improve.

## Features

- **Vehicles:** a car with a follow camera, a high-wing trainer airplane from the county airport, a train on the real
  rail line, a canoe on the Shenandoah forks, a stern-wheel steamboat, and a free map view (trackpad-first pan, orbit
  and pinch zoom).
- **Your own controls:** keys, game controllers and USB flight hardware (yoke, rudder pedals, throttle quadrant,
  HOTAS, panels) come from [AvioWeave Controls](https://avioweave.github.io/controls/), per vehicle type; a cockpit
  config from the [cockpit designer](https://avioweave.github.io/cockpit-designer/) sets the cockpit view
  ([docs/CONTROLS.md](docs/CONTROLS.md)).
- **Terrain** from USGS 3DEP elevation (10 m county-wide, 1 m downtown), level of detail that follows the camera,
  aerial imagery draped on it (Virginia VBMP, through a bounded local cache) or, without photos (the public demo),
  ground material classes from [AvioWeave maps](https://github.com/avioweave/maps) cells (Settings > Ground).
- **Roads** draped on the ground with lanes, one-way arrows and surface from OpenStreetMap, bridge decks and grade
  separations (FHWA NBI, FRA crossings, lidar profiles), and "paper streets" (planned roads) shown as graded dirt.
- **Buildings** extruded with lidar or Overture heights; procedural window lighting at night.
- **Trees:** about 2.3 million procedural trees placed from NLCD tree canopy and OSM, native species mixes from USFS
  FIA plots, seasons from USA-NPN phenology (bare branches in winter).
- **Objects:** power poles, towers and sagging wires, traffic signals, stop signs, crosswalks, rail crossings with
  gates, communication masts with aviation lights, water towers sized from lidar, gas station canopies.
- **Weather, night and seasons:** snow, height-based fog, a night mode with headlights and retroreflective signs.
- **Town events and landmarks:** date-driven community events, the Lone Pine, a holiday star, a weekly roaming
  easter egg, Santa mode with public-domain carols in our own synthesized arrangements.
- **Cockpit hardware:** USB instrument and autopilot panels through the AvioWeave libraries (WebUSB / WebHID, Chrome).
- **Every layer is credited** in the in-app Credits panel, with a "Considered, not used" list for sources whose terms
  are unclear.

## Quick start

You need Python 3 (tested with 3.14; the server uses only the standard library, Pillow is optional), Node 22.15+ (tested with 26) for the
JS tests, and the tile data.

```sh
git clone https://github.com/avioweave/sim.git
cd avioweave-sim
cp .env.example .env            # edit the paths; .env is gitignored
# build the data first: docs/GETTING-DATA.md (terrain, objects, trees, bridges, manifest)
COUNTY_SIM_PUBLIC=1 python3 server/server.py
# open http://127.0.0.1:8080/
```

The server binds to `127.0.0.1` by default. `COUNTY_SIM_PUBLIC=1` turns off the owner gate for local use; without
it, every request must come from a loopback proxy and carry a `Tailscale-User-Login` header equal to
`COUNTY_SIM_OWNER` (that is how the original runs behind Tailscale Serve). All the environment variables are listed in
[docs/GETTING-DATA.md](docs/GETTING-DATA.md#environment-variables).

Tests:

```sh
python3 -m unittest discover -s tests      # tests that need built tiles skip; run it with the build venv
                                           # (.venv/bin/python, docs/GETTING-DATA.md): without shapely 2 tests error
node --test tests/js/
```

## Docs

- [GETTING-DATA](docs/GETTING-DATA.md): every public source, where to put it, build order, server settings.
- [DATA](docs/DATA.md): layers, sources, licenses, tile formats and sizes.
- [CONTROLS](docs/CONTROLS.md), [TESTING](docs/TESTING.md), [TREES](docs/TREES.md), [MODELS](docs/MODELS.md),
  [BRIDGES](docs/BRIDGES.md), [PLANNED-ROADS](docs/PLANNED-ROADS.md), [STEAMBOAT](docs/STEAMBOAT.md),
  [INSTRUMENT-PANEL](docs/INSTRUMENT-PANEL.md).
- [PUBLIC-EXPORT](docs/PUBLIC-EXPORT.md): what this public copy leaves out and why.

## Another county

Today the sim is **Warren County first**. These parts are hardwired:

- the local metres origin `REF` in `build/common.py` (a public town-centre point in Front Royal) and the same origin in
  `web/js/geo.js`;
- the county boundary and the 2 km padded box used for coverage (`county-boundary` input, Census FIPS 51187);
- Warren County and Front Royal names, places, tours, landmarks and events in about 30 files under `web/js/`;
- the aerial imagery source: Virginia's VBMP tile service, which covers Virginia only;
- some inputs in the original build are county or state layers (E911 road centrelines, VGIN footprints); the public
  build guide uses open substitutes, but the code still expects the same file names and fields.

A region-config refactor (origin, boundary, names, imagery source in one file) is planned. Until then, adapting it
means editing those places by hand. [docs/GETTING-DATA.md](docs/GETTING-DATA.md#another-county) lists what to change.

## The AvioWeave family

All AvioWeave libraries: https://github.com/avioweave and https://avioweave.github.io/

AvioWeave Sim uses four AvioWeave libraries unchanged (`web/vendor/`, each with its `VERSION.md` and MIT `LICENSE`):

- [avioweave-controls](https://github.com/avioweave/controls) (keys, game controllers and USB flight hardware per
  vehicle type, set up at https://avioweave.github.io/controls/; it brings the device libraries it reads hardware with)
- [avioweave-instrument-panel](https://github.com/avioweave/instrument-panel)
- [avioweave-multi-panel](https://github.com/avioweave/multi-panel)
- [avioweave-railroad](https://github.com/avioweave/railroad) (the track, rail bridges, switches, bumping posts and
  trains)

More of the family: [yoke](https://github.com/avioweave/yoke),
[throttle quadrant](https://github.com/avioweave/throttle-quadrant),
[rudder pedals](https://github.com/avioweave/rudder-pedals),
[HOTAS](https://github.com/avioweave/hotas),
[switch panel](https://github.com/avioweave/switch-panel),
[radio panel](https://github.com/avioweave/radio-panel),
[cockpit](https://github.com/avioweave/cockpit),
[hangar](https://github.com/avioweave/hangar),
[liveries](https://github.com/avioweave/liveries),
[radio chatter](https://github.com/avioweave/radio-chatter),
[terrain](https://github.com/avioweave/terrain) (turns free aerial imagery into material maps),
[maps](https://github.com/avioweave/maps) (the material cells the demo's ground is drawn from),
[ground school](https://github.com/avioweave/ground-school).

## License and credits

Code: MIT, see [LICENSE](LICENSE). Copyright (c) 2026 Lewis Moten.

Bundled third-party and sibling code:

- three.js r187, MIT (`web/vendor/three/LICENSE`).
- AvioWeave Controls (with the device libraries it vendors), Flight Instrument Panel, Multi Panel and Railroad, MIT
  (Lewis Moten).
- Calliope Run steamboat, from Lewis Moten's Kognabo project, made with AI assistance, MIT (same as this repo)
  (`web/vendor/calliope-boat/`).
- Santa voice clips: Freesound recordings released under CC0 1.0 by metaepitome (sound 331333) and Cloud-10 (sound
  536245), credited in `web/audio/santa/CREDITS.md` although CC0 does not require it.

Data: no tiles ship here. The small derived files that do ship (tree species weights, phenology table, water tank
heights, roaming spots, gas station list) are listed with their licenses in
[docs/DATA.md](docs/DATA.md#data-shipped-in-this-repository). OpenStreetMap-derived data is © OpenStreetMap
contributors, available under the Open Database License (ODbL 1.0); Overture Maps data is ODbL as well; USA-NPN data is
CC BY 4.0; U.S. federal data (USGS, USDA, FAA, FHWA, FRA, Census) is public domain. Each tile layer you build keeps its
own license and is credited in the app.
