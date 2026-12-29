# What this public copy leaves out

AvioWeave Sim is developed in a private repository. This public repository is a cleaned export of it: a fresh history
(no private commits), with private material removed and a few files replaced. Code comments may still point at the
files below; they are not missing by accident.

## Left out, and why

| Path | Why |
|---|---|
| `tools/landmarks/` | lidar research scripts for placing landmarks: hard-coded private paths and the owner's map points |
| `docs/THE-STAR.md` | names a private person and his home street; the owner's search points |
| `docs/GOLD-TOILET.md` | names real host businesses with their street addresses |
| `docs/RED-KETTLES.md`, `docs/EVENTS-BEER-MUSEUM.md` | street addresses of event spots |
| `docs/EVENTS-DECEMBER.md`, `docs/CAMPING-FOR-HUNGER*.md` | event research notes built around the owner's own spot reports |
| `docs/SILK-MILL-WATER-TOWER.md`, `docs/LANDMARKS.md` | a business street address, the owner's map points, private working paths |
| `docs/BACKLOG.md` | the owner's idea log, quoting local people and places |

## Replaced or changed

| Path | Change |
|---|---|
| `build/planned_roads_overrides.json` | empty example; the owner's on-the-ground reports stay private (docs/PLANNED-ROADS.md) |
| `docs/PLANNED-ROADS.md` | rewritten without the owner's report |
| `web/js/goldtoilet/spots.json` | the weights for host businesses the owner named were removed (positions only, no names) |
| `web/js/gasdata.js` | canopy outlines traced from VGIN building footprints (terms silent) and the footprint fingerprints were removed |
| a few comments and descriptions | a private person's name, his home street, two event street numbers and the owner's map points were removed; private paths became `data/`, `inputs/` and `.venv/` |
| `docs/DATA.md` | a public-repository note, corrected voice-clip credit, and the "Data shipped in this repository" table |
| two tests | the weighted-host test skips and the overrides test checks the format only, since that data is private |

## Not shipped at all

- Tiles, the manifest, the aerial cache, source extracts: build them with [GETTING-DATA.md](GETTING-DATA.md).
- Anything derived from held sources (Town of Front Royal GIS, VDOT layers, VGIN building footprints, zoning,
  Chesapeake Conservancy land cover, Warren County GIS layers).
- Private reference photos and video, screenshots and the demo reel.
