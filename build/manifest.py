"""Write data/manifest.json (tile coverage index per layer, routes, places to visit) and data/credits.json.

The coverage index lists which PTile keys exist for each layer as row ranges ({z: {y: [[x0, x1], ...]}}), so the
client never requests a tile that does not exist; it is an index of keys, not map content.
"""
import hashlib
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

LAYERS = {
    "terrain": ("bin", "USGS 3DEP DEM height grid, 65 x 65 int16 decimetres"),
    "vec": ("json", "roads, rail, water, rivers, labelled points"),
    "bld": ("json", "building footprints with base and height"),
    "flora": ("bin", "procedural tree instances (species, size, flags, property), 12-byte records; see build/trees.py"),
    "furn": ("json", "street furniture: poles, lamps, stop/yield/speed signs, signals, crosswalks, rail crossing hardware, substations"),
    "wire": ("json", "distribution wire spans (catenary computed in the client)"),
    "brg": ("json", "bridge decks over water, OSM-tagged bridges and grade separations (OSM / NBI / FRA / inferred), drivable; terrain cuts under overpasses"),
    "tall": ("json", "transmission towers and their spans, communication towers with aviation lights, water towers and tanks"),
}

CREDITS = [
    {"layer": "Terrain heights", "source": "USGS 3D Elevation Program (3DEP): 1/3 arc-second DEM, 1 arc-second DEM, 1 m DEM (downtown)",
     "license": "Public domain (U.S. Government work)", "credit": "Elevation data: U.S. Geological Survey, 3DEP"},
    {"layer": "Building heights (downtown)", "source": "USGS 3DEP lidar point cloud VA_NorthernShenandoah_2020 (tile 17spd425110)",
     "license": "Public domain", "credit": "U.S. Geological Survey, 3DEP"},
    {"layer": "Aerial imagery", "source": "Virginia Base Mapping Program (VBMP) most recent orthoimagery, VGIN tile service",
     "license": "Public; for general information only", "credit": "Virginia Geographic Information Network (VGIN), VBMP"},
    {"layer": "Building footprints", "source": "Virginia Building Footprints (VGIN)", "license": "CC0 1.0 (Creative Commons Zero)",
     "credit": "Virginia Geographic Information Network (VGIN), courtesy credit", "link": "https://vgin.vdem.virginia.gov/datasets/virginia-building-footprints/about"},
    {"layer": "Tree positions", "source": "NLCD Tree Canopy Cover 2021 (v2021-4, 30 m), USDA Forest Service / MRLC; OpenStreetMap natural=tree, tree_row, wood and landuse=forest; trees kept out of Overture building footprints and clear of runways, taxiways, aprons and helipads (OpenStreetMap aeroway=*, FAA runway outlines; clear zones approximate FAA AC 150/5300-13B object free areas) (positions and heights modelled, not measured)",
     "license": "Public domain (USFS / MRLC, FAA); OpenStreetMap ODbL 1.0", "credit": "USDA Forest Service, MRLC; FAA; \u00a9 OpenStreetMap contributors", "link": "https://www.mrlc.gov/data/nlcd-tree-canopy-cover-conus"},
    {"layer": "Tree species mix", "source": "USDA Forest Service Forest Inventory and Analysis (FIA DataMart: Warren and 6 neighbouring counties, basal area by elevation band and moisture class); forest type from USDA NASS Cropland Data Layer 2024; river corridors from USGS NHD; terrain from USGS 3DEP",
     "license": "Public domain (USDA FS, USDA NASS, USGS)", "credit": "USDA Forest Service FIA; USDA NASS; USGS", "link": "https://research.fs.usda.gov/programs/fia"},
    {"layer": "Tree seasons (bud break, flowers, fall colour, leaf drop)", "source": "USA National Phenology Network individual phenometrics 2012-2025 (VA, MD, WV, DC, PA, NC), normalised to Front Royal; USDA Forest Service Silvics of North America; approximations",
     "license": "CC BY 4.0 (USA-NPN); public domain (USDA FS)", "credit": "USA National Phenology Network. 2026. Plant phenology data, individual phenometrics, 2012-01-01 to 2025-12-31. USA-NPN, Tucson, Arizona, USA. http://doi.org/10.5066/F78S4N1V", "link": "https://usanpn.org/terms#DataUse"},
    {"layer": "Roads (names, speeds), railroad, boat landings, trailheads, Appalachian Trail",
     "source": "Warren County GIS public ArcGIS services", "license": "Public record; for reference only, not survey-grade",
     "credit": "Warren County, VA GIS"},
    {"layer": "Rivers, streams, water areas", "source": "USGS National Hydrography Dataset (NHD)", "license": "Public domain",
     "credit": "U.S. Geological Survey, NHD"},
    {"layer": "Bridges", "source": "FHWA National Bridge Inventory (USDOT NTAD)", "license": "Public domain", "credit": "FHWA"},
    {"layer": "Planned and under-construction streets (graded strip, barricades, no routing)",
     "source": "county-sim check of each county E911 street (build/planned_roads.py, docs/PLANNED-ROADS.md): no NAD address, no OpenStreetMap road, no Overture building, no pavement on the VBMP aerial; plus optional manual overrides (build/planned_roads_overrides.json). Barricades and barrels are placed by rule (inferred)",
     "license": "Derived from public-domain NAD (U.S. DOT), ODbL OpenStreetMap / Overture, VBMP imagery (analysis only)",
     "credit": "county-sim rules; U.S. DOT National Address Database; \u00a9 OpenStreetMap contributors, Overture Maps Foundation; VGIN VBMP"},
    {"layer": "Bridge decks", "source": "Spans where county road centrelines or the rail line cross NHD water polygons (and stream channels the road dips into), plus OpenStreetMap-tagged road and rail bridges; FHWA NBI points name and size matched spans. Spans in no bridge dataset are shown as \"bridge (inferred)\"; deck height = the higher bank, ramps and piers are modelled",
     "license": "Derived from public-domain NHD / NBI and ODbL OpenStreetMap", "credit": "county-sim rules (see docs/DATA.md); \u00a9 OpenStreetMap contributors; USGS NHD; FHWA NBI"},
    {"layer": "Grade separations (road over road, road over rail, rail over road)",
     "source": "Crossings of county road centrelines and the rail line, classified from OpenStreetMap bridge / layer tags, FHWA NBI \"features intersected\" and FRA crossing positions (RR Under / RR Over); clearances, raised decks and terrain cuts under them follow standard clearances and are \"inferred\" where heights were changed (docs/GRADE-SEPARATIONS.md)",
     "license": "Derived from public-domain NBI / FRA / USGS 3DEP and ODbL OpenStreetMap", "credit": "county-sim rules; \u00a9 OpenStreetMap contributors; FHWA NBI; U.S. DOT FRA; USGS 3DEP"},
    {"layer": "County line", "source": "U.S. Census Bureau TIGERweb", "license": "Public domain", "credit": "U.S. Census Bureau"},
    {"layer": "Shenandoah National Park boundary", "source": "National Park Service Land Resources Division",
     "license": "Public domain", "credit": "National Park Service"},
    {"layer": "Airport runway size and markings (FRR runway 10/28)",
     "source": "FAA NASR 28-day subscription (APT_RWY / APT_RWY_END: 3,008 x 75 ft asphalt, end positions, marking type basic / non-precision); markings drawn to FAA AC 150/5340-1M Standards for Airport Markings; taxiway width 25 ft is a default from FAA AC 150/5300-13B (OpenStreetMap has no widths here)",
     "license": "Public domain (U.S. Government work)", "credit": "Federal Aviation Administration", "link": "https://www.faa.gov/airports/resources/advisory_circulars"},
    {"layer": "Rail line path, runway, taxiways, apron and helipad outlines, place names, peaks, viewpoints, notable places",
     "source": "OpenStreetMap (Overpass API extracts)", "license": "Open Database License (ODbL) 1.0",
     "credit": "\u00a9 OpenStreetMap contributors", "link": "https://www.openstreetmap.org/copyright"},
    {"layer": "Power poles, towers, lines, substations; traffic signals, stop and yield signs, crosswalks, rail level crossings, street lamps, one-way, lanes, maxspeed, surface, masts",
     "source": "OpenStreetMap (Overpass API extract of the county box, 2026-12-25)", "license": "Open Database License (ODbL) 1.0",
     "credit": "\u00a9 OpenStreetMap contributors. Share-alike: the derived object and road-attribute data remain under ODbL", "link": "https://www.openstreetmap.org/copyright"},
    {"layer": "Rail grade crossings (gates, flashing lights, crossbucks)", "source": "Federal Railroad Administration (FRA) Highway-Rail Crossing Inventory",
     "license": "Public domain (U.S. Government work)", "credit": "U.S. DOT Federal Railroad Administration"},
    {"layer": "Water towers and storage tanks", "source": "OpenStreetMap man_made=water_tower / storage_tank (positions); USGS 3DEP lidar VA_NShenandoah_1_2020 height profiles for kind, height and radius (build/water_tanks_lidar.json); generic paint, no names unless OpenStreetMap has one",
     "license": "Open Database License (ODbL) 1.0; lidar public domain", "credit": "\u00a9 OpenStreetMap contributors; U.S. Geological Survey"},
    {"layer": "Communication towers (height, lighting)", "source": "FCC Antenna Structure Registration (ASR)",
     "license": "Public domain (U.S. Government work)", "credit": "Federal Communications Commission"},
    {"layer": "Obstacle heights (transmission towers, towers)", "source": "FAA Digital Obstacle File (DOF)",
     "license": "Public domain (U.S. Government work)", "credit": "Federal Aviation Administration"},
    {"layer": "Aviation marker balls on power lines", "source": "FAA Digital Obstacle File CATENARY entries (marking S) used as-is; elsewhere \"markers (inferred from FAA guidance)\" per FAA AC 70/7460-1M ch. 3 and 11 on transmission spans crossing the Shenandoah forks, within 1,500 ft of the FRR runway, or more than 200 ft above a valley (lighted steady red at night on those inferred 69 kV+ crossings)",
     "license": "Public domain (U.S. Government work); placement rules derived", "credit": "Federal Aviation Administration (DOF, AC 70/7460-1M); county-sim rules"},
    {"layer": "Building heights outside the lidar tile", "source": "Overture Maps Foundation buildings (Microsoft ML Buildings heights; OpenStreetMap heights)",
     "license": "Open Database License (ODbL) 1.0 (Overture buildings theme)", "credit": "\u00a9 OpenStreetMap contributors, Overture Maps Foundation, Microsoft",
     "link": "https://docs.overturemaps.org/attribution/"},
    {"layer": "Inferred objects (debug tint shows them)", "source": "Placed by rules, not mapped: stop signs at untagged junctions where road classes differ (from OpenStreetMap junctions), pole/tower supports at untagged power-line vertices, default tower heights by voltage where no FAA height matched",
     "license": "Derived", "credit": "county-sim rules (see docs/DATA.md)"},
    {"layer": "Traffic signal timing", "source": "GUESSED: fixed-time 90 s cycle (main street green 50 s, side street 28 s, yellow 4 s, all-red 2 s). No public signal timing exists for these intersections.",
     "license": "n/a", "credit": "guessed timing, not real"},
    {"layer": "Night ground glow", "source": "VIIRS Nighttime Lights VNL V2.2, 2025 annual average radiance (15 arc-second cells)",
     "license": "CC-BY-4.0", "credit": "This product was made utilizing VIIRS Nighttime Lights (VNL V2.2) data produced by the Earth Observation Group, Payne Institute for Public Policy, Colorado School of Mines."},
    {"layer": "Rail network: every track (main, branch, sidings, yard tracks, spurs, crossovers), switches, rail bridges, level crossings",
     "source": "avioweave-terrain track graph: OpenStreetMap railways and FRA North American Rail Network lines, checked against USDA NAIP imagery (newly detected tracks are flagged and left out unless ?rail=all); FRA crossing inventory and FHWA NBI for bridges and grade separations; bridge structure types are guessed from length where no source records them",
     "license": "ODbL 1.0 (OpenStreetMap); public domain (FRA, FHWA, USDA)", "credit": "\u00a9 OpenStreetMap contributors; U.S. DOT FRA / FHWA (BTS NTAD); USDA FSA NAIP", "link": "https://www.openstreetmap.org/copyright"},
    {"layer": "3D engine", "source": "three.js (vendored)", "license": "MIT", "credit": "three.js authors"},
    {"layer": "Steamboat model", "source": "Stern-wheel steamboat from Calliope Run by kognabo (git.lewismoten.com/kognabo/calliope-run, commit 552d24d), vendored unchanged in web/vendor/calliope-boat",
     "license": "MIT", "credit": "Copyright (c) 2026 kognabo"},
]

# Sources considered but not used (or held back) and why; shown under the credits.
CONSIDERED = [
    {"name": "Town of Front Royal GIS (poles, transformers, decorative lights, banners, school zones, structures, parking, road speeds, Civil War Trails sign points)",
     "why": "terms unclear (no license on the items); some items say must not be re-distributed", "link": "https://gis-frontroyalva.hub.arcgis.com/"},
    {"name": "Warren County GIS (facilities, POIs, driveways, hydrants, trails; E911 speed attribute)", "why": "terms unclear; some items forbid re-distribution",
     "link": "https://warrengis-warrencountyva.hub.arcgis.com/"},
    {"name": "VDOT Virginia Roads (speed limits, lanes, traffic volume, pavement, bridges, curves, signals, mile markers)",
     "why": "terms unclear (liability disclaimer only, no reuse grant)", "link": "https://www.virginiaroads.org/"},
    {"name": "Virginia DHR highway markers and historic points", "why": "terms unclear (\"for reference only\")", "link": "https://vcris.dhr.virginia.gov/"},
    {"name": "Virginia DHR VCRIS full data", "why": "needs account or paid request", "link": "https://www.dhr.virginia.gov/forms/geospatial-data-request"},
    {"name": "NSVRC Region Explorer", "why": "terms unclear", "link": "https://www.nsvregion.org/"},
    {"name": "Trust for Public Land ParkServe parks", "why": "terms unclear", "link": "https://parkserve.tpl.org/"},
    {"name": "VGIN address points", "why": "terms unclear (cartographic use and analysis only); address points only counted to keep a street drawn as real in the paper-street check, never shown", "link": "https://vgin.vdem.virginia.gov/"},
    {"name": "Virginia DCR conservation / public access lands", "why": "non-commercial only", "link": "https://www.dcr.virginia.gov/natural-heritage/"},
    {"name": "Virginia DWR fishing, boating and WMA layers", "why": "terms unclear (disclaimer only)", "link": "https://dwr.virginia.gov/"},
    {"name": "Mapillary map features (detected traffic signs)", "why": "needs account; share-alike (CC BY-SA 4.0)", "link": "https://www.mapillary.com/dashboard/developers"},
    {"name": "HIFLD substations and emergency layers", "why": "government users only (HIFLD Secure)", "link": "https://hifld-geoplatform.hub.arcgis.com/"},
    {"name": "PHMSA NPMS pipelines", "why": "government users only", "link": "https://pvnpms.phmsa.dot.gov/"},
    {"name": "Front Royal Trolley GTFS", "why": "agency retains full rights", "link": "https://drpt.virginia.gov/data/gtfs-feed-clearinghouse/"},
    {"name": "Historical Marker Database (HMdb), Civil War Trails texts, Find a Grave", "why": "copyrighted", "link": "https://www.hmdb.org/"},
    {"name": "Utility grid maps and streetlight inventories (Dominion, REC)", "why": "not published", "link": "https://www.dominionenergy.com/"},
    {"name": "Chesapeake Conservancy / UVM 1 m land use / land cover 2021 (old tree positions)", "why": "license not confirmed; replaced by NLCD tree canopy + OpenStreetMap",
     "link": "https://www.chesapeakeconservancy.org/projects/cic/"},
    {"name": "Google Maps / Street View", "why": "copyrighted; terms forbid reuse", "link": "https://www.google.com/permissions/geoguidelines/"},
]

# places to visit: coordinates come from the public layers named in "from"
PLACES = [
    {"id": "downtown", "name": "Downtown Front Royal (Main St)", "lat": 38.91790, "lng": -78.19120, "from": "county road centreline, Main St"},
    {"id": "skyline", "name": "Skyline Drive entrance (Front Royal)", "lat": 38.90560, "lng": -78.19900, "from": "OSM / NPS boundary"},
    {"id": "riverpark", "name": "Shenandoah River State Park area (Bentonville)", "lat": 38.85000, "lng": -78.30000, "from": "NHD South Fork"},
    {"id": "forks", "name": "Riverton, where the forks meet", "lat": 38.94650, "lng": -78.19940, "from": "OSM place Riverton / NHD"},
    {"id": "linden", "name": "Linden", "lat": 38.90900, "lng": -78.07555, "from": "OSM place Linden"},
    {"id": "bentonville", "name": "Bentonville", "lat": 38.83142, "lng": -78.31682, "from": "OSM place Bentonville"},
    {"id": "airport", "name": "Front Royal-Warren County Airport (FRR)", "lat": 38.91740, "lng": -78.25400, "from": "OSM aeroway"},
    {"id": "dickey", "name": "Dickey Ridge Visitor Center", "lat": 38.871711, "lng": -78.204649, "from": "OSM notable place"},
    {"id": "chester", "name": "Chester Gap", "lat": 38.85106, "lng": -78.13611, "from": "OSM place Chester Gap"},
]


from objects import SRC_IDS as OBJ_SOURCES  # noqa: E402


def coverage(layer_dir):
    out = {}
    if not os.path.isdir(layer_dir):
        return out
    for z in sorted(os.listdir(layer_dir), key=int):
        rows = {}
        for x in os.listdir(os.path.join(layer_dir, z)):
            for f in os.listdir(os.path.join(layer_dir, z, x)):
                if f.endswith(".tmp"):
                    continue
                rows.setdefault(int(f.split(".")[0]), []).append(int(x))
        zr = {}
        for y, xs in rows.items():
            xs.sort()
            ranges = []
            for x in xs:
                if ranges and x == ranges[-1][1] + 1:
                    ranges[-1][1] = x
                else:
                    ranges.append([x, x])
            zr[str(y)] = ranges
        out[z] = zr
    return out


def dir_size(p):
    n = b = 0
    for dp, _dn, fn in os.walk(p):
        for f in fn:
            n += 1
            b += os.path.getsize(os.path.join(dp, f))
    return n, b


def main():
    layers = {}
    for name, (ext, desc) in LAYERS.items():
        d = os.path.join(C.TILES, name)
        cov = coverage(d)
        n, b = dir_size(d)
        layers[name] = {"url": f"t/{C.TILES_VERSION}/{name}/{{z}}/{{x}}/{{y}}.{ext}", "desc": desc, "coverage": cov,
                        "zooms": sorted(int(z) for z in cov), "tiles": n, "bytes": b}
    layers["tex"] = {"url": f"t/{C.TILES_VERSION}/tex/{{z}}/{{x}}/{{y}}.jpg",
                     "desc": "512 px aerial texture for a terrain tile (2 x 2 VBMP tiles one zoom deeper), made on demand"}
    layers["aerial"] = {"url": f"t/{C.TILES_VERSION}/aerial/{{z}}/{{x}}/{{y}}.jpg", "desc": "VBMP aerial tile (minimap)"}
    routes = json.load(open(os.path.join(C.DATA, "routes", "index.json")))
    airport = os.path.join(C.DATA, "routes", "airport-surfaces.json")     # build/airport.py (optional)
    places = []
    for p in PLACES:
        e, n = C.enu(p["lat"], p["lng"])
        places.append(dict(p, e=round(e, 1), n=round(n, 1)))
    man = {"format": "county-sim/manifest@1", "version": C.TILES_VERSION, "ref": list(C.REF), "earth_r": C.EARTH_R,
           "grid": C.GRID, "layers": layers, "obj_sources": OBJ_SOURCES, "routes": routes, "places": places,
           "built_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    if os.path.exists(airport):
        h = hashlib.sha256(open(airport, "rb").read()).hexdigest()[:10]
        man["airport"] = {"url": "routes/airport-surfaces.json?v=" + h, "bytes": os.path.getsize(airport),
                          "desc": "runway with FAA markings, taxiways, apron, helipads (build/airport.py)"}
    C.write_json(os.path.join(C.DATA, "manifest.json"), man)
    C.write_json(os.path.join(C.DATA, "credits.json"), {"credits": CREDITS, "considered": CONSIDERED})
    total = sum(v.get("bytes", 0) for v in layers.values())
    print(json.dumps({k: {"tiles": v.get("tiles"), "MB": round(v.get("bytes", 0) / 1e6, 2), "zooms": v.get("zooms")}
                      for k, v in layers.items() if "tiles" in v}), "total MB", round(total / 1e6, 1))


if __name__ == "__main__":
    main()
