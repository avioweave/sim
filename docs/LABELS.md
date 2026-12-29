# Label clean-up (`build/layers.py clean_labels`, tiles v3)

Place labels come from OSM place nodes, OSM peaks/viewpoints, the notable-places list (OSM-derived), county boat
landings / trailheads and NBI bridges. Before binning, the vec build
- fixes obvious casing typos on display (a word with two leading capitals then lower case, e.g. "CHester Gap" ->
  "Chester Gap"), and
- merges place / peak / point-of-interest / viewpoint labels with the same normalized name within 3 km into one,
  placed at the USGS GNIS position when GNIS has that name nearby (populated places preferred for place labels).
  Generic names (boat landings, bridges, trailheads) are never merged.
Every change is written with its source ID to `<data>/label-corrections.json` so the upstream data (OSM) can be
fixed. This build: 1 casing fix (OSM node 220431639 "CHester Gap", the Chester Gap saddle, via the notable-places
list) and 10 duplicates merged (Front Royal; Blue Mountain; several Skyline Drive overlooks; peaks). Two
same-name labels that each sit within 500 m of a DIFFERENT GNIS feature are two real places and are never merged:
Chester Gap the village (OSM node 157590767, GNIS 1492755) and the mountain gap (the saddle, GNIS 1464799) are 1.2 km
apart, so both labels stay. Changing label content needs a new tile version (immutable caching), hence tiles v3.
