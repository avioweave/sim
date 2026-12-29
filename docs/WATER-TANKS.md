# Water towers and storage tanks (OpenStreetMap + lidar)

Until now `build/objects.py` took only masts and communication towers from `sources/osm-structures`, so none of the
13 `man_made=water_tower` / `storage_tank` features in the extract were drawn. `build_water_tanks` now writes them as
tall-layer records `wt` (z13 near, copied to z11 far so they show from the air); `web/js/objects.js` draws each with
the landmark tower's builder (`models/water-tower.js`, `waterTankParams`) in generic light grey paint, no lettering,
no names (none of the 13 has an OSM name; a name would be shown if OSM had one). Tiles v6: only `tall` changes
(10 records: 7 near tiles + 3 far tiles change); every other layer is a hardlink of v5.

## Sizes from the lidar

`tools/landmarks/ept_tanks.py` reads the USGS 3DEP point cloud (VA_NShenandoah_1_2020, the public Entwine copy on AWS,
EPSG:3857) around each tank, fetching only the octree nodes there; at the Silk Mill tower it gives the same ground
(167.06 m) and top (31.57 m) as the full tile. `tools/landmarks/tank_profiles.py` prints the 2 m height bands of
non-ground returns over each footprint; the reading of each profile is recorded, with its evidence, in
`build/water_tanks_lidar.json` (kind, top, tank radius, tank bottom, lidar offset from the OSM point). Without a
reading the build falls back to 35 m 4-leg towers and 10 m ground tanks (inferred, debug tint).

| OSM | Tag | Kind (lidar) | Top | Radius | Notes |
|---|---|---|---|---|---|
| n8247918026 | water_tower | elevated, 4 legs | 31.9 m | 3.7 m | tank 26-30 m; drawn at the lidar centre 5.3 m west of the OSM node |
| n1055901666 | water_tower (mobile phone) | pedestal | 54.7 m | 9.4 m | bowl 42-52 m, antenna mast to 54.7 m; no returns 6-42 m (one column) |
| w306850945 | water_tower | ground | 6.5 m | 5.0 m | the lidar shows only a ~6 m structure here (tower gone or mistagged?) |
| n13986292382 | storage_tank (water) | ground | 18.1 m | 10 m | |
| w1315224003 | storage_tank | ground | 19.7 m | 14.5 m | |
| w1389669116 | storage_tank | ground | 18.0 m | 9 m | |
| w827375978 | storage_tank (water) | ground | 6.0 m | 7 m | higher returns there are trees |
| w827375979 | storage_tank (water) | ground | 5.5 m | 8 m | |
| w1165862846 | storage_tank | ground | 8.0 m | 2.5 m | |
| w1287763101 | storage_tank (water) | ground | 3.5 m | 4 m | just outside the county (Shenandoah NP) |

Outside the county + 2 km box (read but not drawn): n6789370026 (6-leg elevated, 43.8 m), n6789370028 (wide 25.8 m
tank, standpipe or pedestal: uncertain), w1212053688 (4-leg elevated, 45.6 m).

Estimated for every tank: leg count of the elevated ones (4 below 5 m radius, 6 above), roof rise, bottom shape,
column width of the pedestal tank, colours.
