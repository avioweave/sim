# Grade separations (`build/crossings.py`, `build/gradesep.py`, `build/terrain_cuts.py`; tiles v4)

Where a road crosses over a road or the railroad, or the railroad over a road, the upper line gets a deck and the
lower one passes UNDER it with real clearance, so a car can drive over and under an overpass.

**Finding the crossings.** Every point where two county lines cross (Warren County E911 road centrelines, the rail
lines) is checked; only lines that run straight through the point count (E911 centrelines are split at every
junction, so each line is followed through the node into the piece that carries straight on; a T junction is not a
crossing). A crossing is grade-separated when the data says so:
- OpenStreetMap: a `bridge=*` way along one of the lines there, or different `layer=*` values (ODbL);
- FHWA National Bridge Inventory: a point within 60 m whose "features intersected" names the other line (route
  number or street name, or a railroad) (public domain);
- FRA Highway-Rail Crossing Inventory: a crossing within 40 m with position "RR Under" (road over the railroad) or
  "RR Over" (railroad over the road); "At Grade" means a level crossing (public domain).
This build: 305 crossings checked, 37 grade separations (26 road over road, 5 road over rail, 6 rail over road),
32 FRA level crossings.

**Heights.** The USGS 3DEP DEM is bare earth at 10 m (1 m downtown): bridge decks are removed, but it smooths an
underpass away or keeps the upper road's fill across the gap. So the lower line keeps its own grade, interpolated
from its profile 12-45 m each side of the crossing, and the deck must clear it:

| Under / over | Clearance (deck underside to the lower surface) |
|---|---|
| road under a road bridge | 4.6 m (15 ft); 4.9 m (16 ft) when an interstate is involved |
| road under a railroad bridge | 4.3 m (14 ft) |
| railroad under a road bridge | 7.0 m (23 ft), measured from the higher of the track profile and the DEM |

Deck underside = deck top minus 1.0 m (road) or 1.5 m (rail girders and ballast). If the existing deck is too low:
a railroad is never raised (track grades are flat) and the road under it is cut down; a road over the railroad is
raised (approach ramps at 5 %, up to 160 m, landing on the ground); a road over a road is raised up to 2.5 m and the
rest is cut from the lower road. An existing OSM / water deck is reused, extended until its deck proper covers the
lower corridor, and raised if needed; a crossing with no deck gets a new one along the upper line (span from the NBI
maximum span or the lower corridor, width from NBI), and nearby decks on the same line are merged into it.
Heights changed this way, and decks we had to create, are a guess: their record carries `inferred_geom` and the HUD
says e.g. "bridge (OpenStreetMap, inferred): Rockland Road over railroad".

**Cuts.** Where the lower road's ground stands above its target (flat under the deck plus 3 m, then back up at 6 %),
`build/terrain_cuts.py` lowers the terrain tiles z14-z17 along the road (half-width + 3/4 of the sample spacing,
1:1 side slopes, never deeper than the cut) and writes only the changed tiles (hardlinked copies stay untouched).
This build: 20 cuts, 44 terrain tiles changed; the deepest are N Royal Ave (5.6 m) and Luray Ave (5.3 m) under the
Norfolk Southern bridges in Front Royal. Most others are 0.2-0.9 m humps of fill the DEM kept under an overpass.

**Structures.** Piers stand outside the lower corridor, one each side of it; none in the lower roadway or on the
track. Raised approach ramps get retaining walls down to the ground, and the deck proper gets an abutment wall at
each end. Record additions on a deck: `gs: [{lower, lk (road|rail), how, raise, cut, clr, cut_depth}]`, and `cuts`
per brg tile (`{k, name, c, h, hw, depth, at}`).

**Driving.** Vehicles keep the 3 m rule: `terrain.height(e, n, hint)` returns a deck only when the vehicle is within
3 m below it, so a car on the lower road (at least 5.3 m under the deck top) is never lifted onto the deck, and a
car on the upper road rides the deck and its ramps.

Check: `tests/browser/bridges.js` (cases in `tests/browser/bridge-drives.json`) walks a car in 2 m steps over and
under real overpasses: I-66 over Happy Creek Rd, North River Rd over I-66, Strasburg Rd over the railroad, and N
Royal Ave and Luray Ave under the railroad; `tests/test_gradesep.py` checks every recorded clearance, the labels and
the terrain cuts.
