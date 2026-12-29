# Unrecorded-bridge finder (`build/bridge_review.py`)

Lewis: "elevations of each spot could reveal bridges that we don't have recorded - especially when one road crosses
another, or a train goes under." The finder checks every road/road and road/rail crossing inside the county (the
same crossings as docs/GRADE-SEPARATIONS.md) for one that LOOKS like a bridge in the ground but is in no dataset:
- the two lines' own USGS 3DEP profiles, interpolated across the crossing from 12-45 m each side, differ by more
  than 4 m (13 ft): approach fills are bare-earth ground, the deck itself is removed;
- the DEM at the crossing follows the lower line within 1.5 m (on a saddle or a hillside junction it sits between
  the two, so those are not flagged);
- no OSM bridge / layer tag, no NBI point naming the line underneath, no FRA crossing record.
Output (private, never in the tiles): `<data>/bridges-review.json` with `candidates` (> 4 m), `near` (2.5-4 m,
same test) and `recorded_not_modelled` (NBI grade separations and FRA grade-separated crossings that matched no
crossing of two lines we draw: private roads and farm crossings missing from the county centrelines, the I-66
bridges over the railroad that the line intersection misses). Each entry has lat/lng, both line names, the
interpolated heights, the DEM at the crossing and which line the DEM puts on top.

Result (Dec 25, 2026 build): 305 crossings checked, 0 candidates over 4 m, 0 in the 2.5-4 m band, 12 recorded but
not modelled. Every overpass the ground profiles reveal is already tagged in OSM; recorded overpasses themselves
show only 2-5 m of profile difference in the 10 m DEM, so the threshold sits close to the noise floor and a
finer DEM (1 m lidar county-wide) would be the next step. No "bridge (inferred)" grade-separation decks were added
(none to add); the switch for them would go in build/gradesep.py, off by default.
