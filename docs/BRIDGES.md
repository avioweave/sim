# Bridge decks (`build/bridges.py`, layer `brg` z14)

The DEM is bare earth, so roads and rail draped on it dipped into every river. The build finds every place a county
road centreline or the rail line crosses water and gives it a deck:
- crossings of NHD river / pond polygons at least 6 m long that really cross the water (not along a shore);
- small streams (NHD flowlines without a polygon) are culverts and ignored, unless the road dips into the stream
  channel in the DEM (a notch more than 2 m deeper than the road within 25 m on both sides);
- OSM-tagged road and rail bridges (`bridge=*`) along the line, even with no water mapped (overpasses).
Each deck spans bank to bank at the higher bank height (at least 2 m over the water), with 5 % approach ramps
(10-60 m), 1.05 m railings on the deck and piers every <= 30 m on spans over 30 m. Source per deck: `osm` (an OSM
bridge way along it), `nbi` (an FHWA NBI point within 40 m: name and deck width) or `inferred` (no bridge in any
dataset). Decks are drivable: `terrain.height(e, n, hint)` returns the deck when the hint (the vehicle's height) is
within 3 m below it, the road ribbon of the bridged road lies on its deck (roads crossing under are not lifted),
and the train's rail profile is raised to rail decks. The HUD shows "bridge (inferred)" / "(OpenStreetMap)" /
"(FHWA NBI)" while on a deck.
This build: 144 decks: road 104 OSM + 3 NBI + 18 inferred (10 over water, 8 stream channels the road dips into),
rail 16 OSM + 3 inferred; 68 with piers; 630 road and 55 rail stream crossings were culverts and skipped
(`<data>/bridges-build.json`). 0.10 MB in 66 tiles.

Size: 66 tiles, 0.10 MB (tiles v3).
