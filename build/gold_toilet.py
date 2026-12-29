#!/usr/bin/env python3
"""Spots for the traveling gold toilet (web/js/goldtoilet/): public and commercial frontages only.

A local charity fundraiser puts a gold-painted toilet in front of a place and moves it now and then. The sim moves its
own (generic, no organization named) weekly; this script lists where it may stand. Run with the venv python (shapely):

    .venv/bin/python build/gold_toilet.py

Candidates: OpenStreetMap POIs (ODbL) in Warren County with a shop, office or amenity tag, or a park / church /
school / public building, minus anything that could be a home (see classify()). For each one: the host building
footprint (the POI's own polygon, or the Overture footprint it stands in or next to), the nearest public street
(OSM + county E911 centrelines), and a spot on the line from the building face to the street: at the edge of the lawn or
the front walk, at least 1 m off the wall and clear of the street and its sidewalk. Spots that land in another
building, on another road or a footway are dropped. One spot per host building.

Town vs county: inside the Census TIGER place boundary of the Town of Front Royal (GEOID 5129968, public domain).
Each spot carries only a general area for the in-game hint ("downtown Front Royal", "Front Royal, north side",
"near Linden"): no names, addresses or categories of the host reach the client. A private review file with the host
names is written next to the sources (never served).

Preferred hosts: businesses Lewis named as real hosts of the real one (docs/GOLD-TOILET.md) are read from a PRIVATE
file, sources/gold-toilet/preferred-hosts.json (Overture place points + category + weight; names stay there). They are
placed first, by the same rules (frontage, clear of streets, never a residential host), and their spots carry a weight
(6th field) so the weekly pick lands on them more often. No names reach spots.json.

Output: web/js/goldtoilet/spots.json   {town: [[lat, lon, face_deg, area_idx, cat(, weight)], ...], county: [...]}
"""
import gzip
import json
import math
import os
import sys

from shapely.geometry import LineString, Point, Polygon, shape
from shapely.strtree import STRtree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common as C  # noqa: E402

SOURCES = os.path.expanduser(os.environ.get('COUNTY_SIM_SOURCES', os.path.join(C.DATA, 'sources')))
OUT = os.path.join(HERE, '..', 'web', 'js', 'goldtoilet', 'spots.json')
REVIEW = os.path.join(SOURCES, 'gold-toilet', 'spots-review.json')
PREFERRED = os.path.join(SOURCES, 'gold-toilet', 'preferred-hosts.json')   # private: named real hosts (see docstring)
PLACE = os.path.join(SOURCES, 'gold-toilet', 'frontroyal-place.geojson')   # TIGERweb Places layer 4, GEOID 5129968
DOWNTOWN = (38.9179, -78.1912)    # Main St at the gazebo (manifest place 'downtown')
DOWNTOWN_R = 550                  # m: "downtown Front Royal"

# ---------------------------------------------------------------- what may host it
AMENITY_OK = {
    'restaurant', 'cafe', 'fast_food', 'ice_cream', 'bank', 'pharmacy', 'fuel', 'bar', 'pub', 'place_of_worship',
    'school', 'college', 'kindergarten', 'library', 'post_office', 'fire_station', 'police', 'townhall',
    'courthouse', 'community_centre', 'social_centre', 'arts_centre', 'theatre', 'cinema', 'marketplace',
    'clinic', 'doctors', 'dentist', 'veterinary', 'animal_shelter', 'car_wash', 'events_venue',
}
LEISURE_OK = {'park', 'sports_centre', 'fitness_centre', 'stadium'}
TOURISM_OK = {'museum', 'gallery', 'hotel', 'motel', 'attraction'}
OFFICE_OK = {'government', 'educational_institution'}   # other offices may be a room in a house: left out
SHOP_NO = {'vacant'}
CRAFT_OK = {'brewery', 'winery', 'distillery'}
HISTORIC_OK = {'church', 'school'}
# never a host: homes, lodging that is someone's house, group homes, anything private
RES_BUILDING = {'house', 'residential', 'detached', 'apartments', 'semidetached_house', 'terrace', 'bungalow',
                'cabin', 'farm', 'dormitory', 'static_caravan', 'houseboat', 'garage', 'garages', 'shed', 'hut'}
TOURISM_NO = {'chalet', 'guest_house', 'apartment', 'alpine_hut', 'camp_site', 'camp_pitch', 'caravan_site',
              'hostel', 'wilderness_hut'}
# restricted federal compound (CBP canine training center, two OSM ways): no public frontage
EXCLUDE_OSM = {'w827375981', 'w827217011'}
AMENITY_NO = {'social_facility', 'nursing_home', 'shelter', 'grave_yard', 'parking'}
OVERTURE_RES = {'residential', 'outbuilding', 'agricultural'}          # Overture subtype of the host footprint


def classify(tags, host_subtype=None, host_class=None):
    """Category of a POI that may host the toilet ('shop', 'food', 'church', 'school', 'public', 'park',
    'lodging', 'business'), or None. Homes and anything that could be one are always None."""
    t = tags
    if t.get('access') in ('private', 'no') or t.get('osm') in EXCLUDE_OSM:
        return None
    if any(w in (t.get('name') or '') for w in ('Owners Association', 'Homeowners')):
        return None   # owners' association clubhouses sit inside private subdivisions
    if t.get('building') in RES_BUILDING or t.get('tourism') in TOURISM_NO or t.get('amenity') in AMENITY_NO:
        return None
    if t.get('residential') or t.get('landuse') == 'residential' or 'addr:unit' in t and not t.get('shop'):
        return None
    if host_subtype in OVERTURE_RES or host_class in RES_BUILDING:
        return None
    a, s, o, le, tu = t.get('amenity'), t.get('shop'), t.get('office'), t.get('leisure'), t.get('tourism')
    if s and s not in SHOP_NO:
        return 'shop'
    if a in ('restaurant', 'cafe', 'fast_food', 'ice_cream', 'bar', 'pub'):
        return 'food'
    if a == 'place_of_worship' or t.get('historic') == 'church' or t.get('building') == 'church':
        return 'church'
    if a in ('school', 'college', 'kindergarten') or t.get('building') == 'school':
        return 'school'
    if a in AMENITY_OK:
        return 'public' if a in ('library', 'post_office', 'fire_station', 'police', 'townhall', 'courthouse',
                                 'community_centre', 'social_centre', 'arts_centre') else 'business'
    if le in LEISURE_OK:
        return 'park' if le == 'park' else 'business'
    if o in OFFICE_OK:
        return 'public'
    if tu in TOURISM_OK:
        return 'lodging' if tu in ('hotel', 'motel') else 'public'
    if t.get('craft') in CRAFT_OK:
        return 'business'
    if t.get('historic') in HISTORIC_OK:
        return 'public'
    return None


# ---------------------------------------------------------------- streets and clearances
STREET_HALF = {'motorway': 12, 'trunk': 7.5, 'primary': 7, 'secondary': 6, 'tertiary': 5.5, 'unclassified': 4.5,
               'residential': 4.5, 'living_street': 4, 'primary_link': 5, 'secondary_link': 5, 'tertiary_link': 4.5,
               'trunk_link': 5, 'motorway_link': 6}
OTHER_CLEAR = {'service': 3.2, 'footway': 1.3, 'path': 1.2, 'cycleway': 1.6, 'pedestrian': 2.5, 'steps': 1.5}
WALK = 2.2          # sidewalk / shoulder allowance beyond the pavement edge (town); 1.0 in the county
WALL = 1.0          # m off the host wall
MAX_STREET = {True: 70, False: 140}    # m from the building face to the street centreline (town / county)
DRAWN_WALL = 1.5    # m: the toilet centre stays this far outside every DRAWN building footprint (bld tiles)
DRAWN_ROAD = 0.8    # m: ... and this far beyond the edge of every DRAWN road ribbon (vec tiles)
DRAWN_ROAD_WALK = 0.4   # m: named downtown hosts on a narrow drawn sidewalk: off the pavement edge by this much
FURN_CLEAR = 1.2    # m: clear of every drawn street-furniture point (furn tiles: poles, signs, signals, lamps); 2027-W09
                    #    stood 0.39 m from a utility pole, which filled a top-down shot as a big dark wedge


def road_width(attrs, speed):
    """Drawn road width in m: same rule as web/js/objmath.js roadWidthFrom (keep in step)."""
    a = attrs or {}
    mph = a.get('mph') or speed or 25
    if a.get('ln'):
        sh = 1.2 if mph >= 45 else 0.4
        return min(24, max(5, a['ln'] * 3.4 + 2 * sh + (5 if a.get('dv') else 0)))
    if a.get('ow'):
        return 8 if mph >= 45 else 5.5
    return 11 if mph >= 55 else 9 if mph >= 45 else 8 if mph >= 35 else 6.5


def load_drawn(tiles=None):
    """What the sim actually draws: building footprints from the bld tiles and road ribbons (centreline, half width)
    from the vec tiles of the current TILES_VERSION. The bld layer's footprints are not the Overture/OSM outlines the
    frontage is measured from and can reach metres past them (the 2028-W10 spot stood inside a drawn wall).
    Returns (polys, roads) or ([], []) when the tiles aren't built here."""
    import glob
    tiles = tiles or C.TILES
    polys, roads = [], []
    for f in glob.glob(os.path.join(tiles, 'bld', '15', '*', '*.json')):
        for b in json.load(open(f))['b']:
            c = b[3]
            if len(c) >= 6:
                pg = Polygon(list(zip(c[0::2], c[1::2])))
                polys.append(pg if pg.is_valid else pg.buffer(0))
    seen = set()
    for f in glob.glob(os.path.join(tiles, 'vec', '14', '*', '*.json')):
        for r in json.load(open(f)).get('roads') or []:
            c = r[3]
            if len(c) < 4:
                continue
            key = (round(c[0], 1), round(c[1], 1), round(c[-2], 1), round(c[-1], 1))
            if key in seen:      # a road crossing a tile edge is listed in each tile
                continue
            seen.add(key)
            roads.append((LineString(list(zip(c[0::2], c[1::2]))), road_width(r[4] if len(r) > 4 else None, r[2]) / 2))
    return polys, roads


def load_furniture(tiles=None):
    """Street-furniture points the sim draws (furn z15 tiles: [kind, e, n, ...])"""
    import glob
    out = []
    for f in glob.glob(os.path.join(tiles or C.TILES, 'furn', '15', '*', '*.json')):
        out += [Point(o[1], o[2]) for o in json.load(open(f)).get('o') or []]
    return out


def ll_to_xy(coords):
    return [C.enu(lat, lon) for lon, lat in coords]


def geom_xy(g):
    t = g['type']
    if t == 'Point':
        return Point(C.enu(g['coordinates'][1], g['coordinates'][0]))
    if t == 'LineString':
        return LineString(ll_to_xy(g['coordinates']))
    if t == 'Polygon':
        return Polygon(ll_to_xy(g['coordinates'][0]), [ll_to_xy(r) for r in g['coordinates'][1:]])
    if t == 'MultiPolygon':
        return max((Polygon(ll_to_xy(p[0])) for p in g['coordinates']), key=lambda p: p.area)
    return None


# villages and crossroads locals know (GNIS populated places; subdivision names are left out of the hints)
VILLAGES = {'Browntown', 'Riverton', 'Overall', 'Happy Creek', 'Buckton', 'Waterlick', 'Rockland', 'Reliance',
            'Joy Spring', 'Mineral Springs', 'Chester Gap', 'Ashby', 'Cedarville', 'Limeton', 'Milldale', 'Boyds Mill',
            'Bentonville', 'Karo', 'Arco', 'Howellsville', 'Bethel', 'Linden', 'Nineveh'}


def area_names():
    """GNIS points of the VILLAGES (Linden and Chester Gap sit on the county line, so in_county is not required)."""
    g = json.load(gzip.open(os.path.join(SOURCES, 'usgs-gnis', 'norm.geojson.gz')))
    out = []
    for f in g['features']:
        p = f['properties']
        if p.get('class') != 'Populated Place' or p['name'] not in VILLAGES:
            continue
        if p['name'] == 'Bethel' and not p.get('in_county'):
            continue
        gg = f['geometry']
        if gg['type'] == 'MultiPoint':
            gg = {'type': 'Point', 'coordinates': gg['coordinates'][0]}
        if gg['type'] != 'Point':
            continue
        lon, lat = gg['coordinates'][:2]
        out.append((p['name'], Point(C.enu(lat, lon))))
    return out


def side_of_town(x, y):
    dx, dy = x - C.enu(*DOWNTOWN)[0], y - C.enu(*DOWNTOWN)[1]
    if math.hypot(dx, dy) <= DOWNTOWN_R:
        return 'downtown Front Royal'
    b = math.degrees(math.atan2(dx, dy)) % 360
    side = ['north', 'east', 'south', 'west'][int(((b + 45) % 360) // 90)]
    return f'Front Royal, {side} side'


def main():
    pois = json.load(gzip.open(os.path.join(SOURCES, 'osm-pois', 'norm.geojson.gz')))['features']
    with gzip.open(os.path.join(SOURCES, 'overture', 'buildings.geojson.gz'), 'rt') as fh:
        obld = json.load(fh)['features']
    roads = json.load(gzip.open(os.path.join(SOURCES, 'osm-roads', 'norm.geojson.gz')))['features']
    town = geom_xy(json.load(open(PLACE))['features'][0]['geometry'])

    bpolys, bprops = [], []
    for f in obld:
        g = geom_xy(f['geometry'])
        if g is not None and g.is_valid and g.area > 12:
            bpolys.append(g); bprops.append(f['properties'])
    btree = STRtree(bpolys)

    streets, others = [], []          # (LineString, clearance)
    for f in roads:
        hw = f['properties'].get('highway')
        if f['geometry']['type'] != 'LineString':
            continue
        if hw in STREET_HALF and f['properties'].get('access') not in ('private', 'no'):
            streets.append((geom_xy(f['geometry']), STREET_HALF[hw]))
        elif hw in OTHER_CLEAR:
            others.append((geom_xy(f['geometry']), OTHER_CLEAR[hw]))
    try:   # county E911 centrelines (the roads the sim draws): clearance only
        for f in C.load_geojson('county-roads')['features']:
            g = f['geometry']
            parts = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates'] if g['type'] == 'MultiLineString' else []
            for p in parts:
                others.append((LineString(ll_to_xy(p)), 5.0))
    except OSError:
        pass
    stree = STRtree([s for s, _ in streets])
    otree = STRtree([s for s, _ in others])
    areas = area_names()
    dpolys, droads = load_drawn()
    if not dpolys:
        sys.exit(f'no drawn bld tiles under {C.TILES}: set COUNTY_SIM_DATA to the data dir (spots must clear drawn walls)')
    dtree, rtree = STRtree(dpolys), STRtree([r for r, _ in droads])
    furn = load_furniture()
    ftree = STRtree(furn) if furn else None

    def clear_of_drawn(q, road=DRAWN_ROAD):
        """>= DRAWN_WALL outside every drawn footprint and >= `road` beyond every drawn road edge"""
        if any(dpolys[k].distance(q) < DRAWN_WALL + 0.1 for k in dtree.query(q.buffer(DRAWN_WALL + 0.5))):   # +0.1: 6-decimal rounding
            return False
        if ftree is not None and any(furn[k].distance(q) < FURN_CLEAR for k in ftree.query(q.buffer(FURN_CLEAR))):
            return False
        return not any(droads[k][0].distance(q) < droads[k][1] + road for k in rtree.query(q.buffer(15)))

    def host_for(g, tags):
        if isinstance(g, Polygon) and (tags.get('building') or g.area < 4000):
            # the POI is itself a building (or a small lot): use the Overture footprint it overlaps most, else itself
            best, bi = None, 0
            for i in btree.query(g):
                a = bpolys[i].intersection(g).area
                if a > bi:
                    best, bi = i, a
            if best is not None and bi > 0.3 * min(bpolys[best].area, g.area):
                return bpolys[best], bprops[best]
            return (g, {}) if tags.get('building') else (None, None)
        pt = g if isinstance(g, Point) else g.representative_point()
        if isinstance(g, Polygon) and tags.get('leisure') == 'park':
            return g, {}
        if isinstance(g, Polygon):
            inside = [i for i in btree.query(g) if g.contains(bpolys[i].centroid)]
            if inside:
                i = max(inside, key=lambda k: bpolys[k].area)
                return bpolys[i], bprops[i]
            return None, None
        cand = [i for i in btree.query(pt.buffer(25)) if bpolys[i].distance(pt) < 25]
        if not cand:
            return None, None
        i = min(cand, key=lambda k: bpolys[k].distance(pt))
        return bpolys[i], bprops[i]

    spots = {True: [], False: []}
    review = []
    used_hosts = set()
    nudged = 0
    rejected = {'preferred missed': 0, 'not a host': 0, 'no building': 0, 'residential host': 0, 'no street': 0, 'no clear spot': 0, 'dup': 0}
    preferred = []
    if os.path.exists(PREFERRED):
        pj = json.load(open(PREFERRED))
        for h in pj.get('hosts', []):
            preferred.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [h['lon'], h['lat']]},
                              'properties': {'name': h['name'], 'osm': h.get('osm') or ('overture:' + h['id']), 'in_county': True,
                                             '_pref': h['cat'], '_w': int(h.get('weight', pj.get('weight', 6))), '_status': h.get('status')}})
    for f in preferred + pois:
        p = f['properties']
        if not p.get('in_county'):
            continue
        if not p.get('_pref') and classify(p) is None:
            rejected['not a host'] += 1
            continue
        g = geom_xy(f['geometry'])
        if g is None or isinstance(g, LineString):
            continue
        host, hp = host_for(g, p)
        if host is None:
            rejected['no building'] += 1
            continue
        cat = classify(p, hp.get('subtype'), hp.get('class')) if not p.get('_pref') else (
            None if hp.get('subtype') in OVERTURE_RES or hp.get('class') in RES_BUILDING else p['_pref'])
        if cat is None:
            rejected['residential host'] += 1
            continue
        key = tuple(round(v, 1) for v in host.centroid.coords[0])
        if key in used_hosts:
            rejected['dup'] += 1
            continue
        c = host.centroid
        in_town = town.contains(c)
        walk = WALK if in_town else 1.0
        best = None
        for i in stree.query(host.buffer(MAX_STREET[in_town])):
            line, half = streets[i]
            d = line.distance(host)
            if d > MAX_STREET[in_town]:
                continue
            if best is None or d < best[0]:
                best = (d, line, half)
        if best is None:
            rejected['no street'] += 1
            continue
        d, line, half = best
        # front point on the host's outline nearest the street, and the street point nearest it
        ring = host.exterior
        fpt = ring.interpolate(ring.project(line.interpolate(line.project(c))))
        spt = line.interpolate(line.project(fpt))
        dx, dy = spt.x - fpt.x, spt.y - fpt.y
        L = math.hypot(dx, dy)
        if L < 1e-6:
            rejected['no clear spot'] += 1
            continue
        ux, uy = dx / L, dy / L
        need = half + walk + 0.6          # toilet centre this far from the street centreline at least
        sidewalk = False
        if cat == 'park':
            # parks: just inside the edge of the park nearest the street
            s_min, s_max = -6.0, L - need
            tries = [s for s in (-3.0, -5.0, -1.5) if s <= s_max]
        else:
            s_min, s_max = WALL, L - need
            if s_max < s_min and p.get('_pref'):
                # a named host whose storefront meets the sidewalk (downtown rows): stand it on the sidewalk against
                # the wall, still off the pavement (Lewis's photos: the real one stood at the shop fronts)
                walk, need = 0.3, half + 0.9
                s_min, s_max = 0.6, L - need
                sidewalk = True
            if s_max < s_min:
                rejected['no clear spot'] += 1
                continue
            # the edge of the lawn: 70 % of the way from the wall to the sidewalk, but no more than 6 m off the wall
            tries = [min(s_min + 0.7 * (s_max - s_min), 6.0), s_min + 0.3 * (s_max - s_min), s_min]
        # slide sideways a little too (the front walk is rarely at the exact nearest point)
        def ok(x, y, relaxed=False):
            q = Point(x, y)
            if cat != 'park' and host.distance(q) < min(WALL, s_min) - 0.05:
                return False
            if cat == 'park' and not host.buffer(-0.5).contains(q):
                return False
            if any(bpolys[k].distance(q) < 0.8 for k in btree.query(q.buffer(1.5))):
                return False
            if relaxed:
                # narrow downtown sidewalk: the drawn walls and drawn road edges are what counts (the OSM street
                # widths and the sidewalk footway itself would rule out the whole frontage)
                return clear_of_drawn(q, DRAWN_ROAD_WALK)
            if any(streets[k][0].distance(q) < streets[k][1] + walk + 0.6 for k in stree.query(q.buffer(25))):
                return False
            if any(others[k][0].distance(q) < others[k][1] for k in otree.query(q.buffer(15))):
                return False
            if not clear_of_drawn(q):
                blocked[0] = True      # the old rules took it; only the drawn walls/roads say no
                return False
            return True
        spot = None
        blocked = [False]
        for s in tries:
            for lat_off in (0.0, 2.5, -2.5, 5.0, -5.0) + ((7.5, -7.5, 10.0, -10.0, 12.5, -12.5) if p.get('_pref') else ()):   # named hosts: look farther along the front
                x = fpt.x + ux * s - uy * lat_off
                y = fpt.y + uy * s + ux * lat_off
                if ok(x, y):
                    spot = (x, y)
                    break
            if spot:
                break
        if spot is None and (blocked[0] or sidewalk):
            # nudge: the drawn walls/roads ruled out the usual spots; take the nearest clear point on a finer grid
            # between the wall and the street, up to 15 m along the front
            grid = []
            k = 0
            while s_min + 0.5 * k <= (L if sidewalk else s_max):
                grid.append(s_min + 0.5 * k); k += 1
            cands = sorted(((abs(s - (tries or [s_min])[0]) + 0.6 * abs(lo), s, lo) for s in grid for lo in [0.5 * j for j in range(-30, 31)]))
            for _, s, lo in cands:
                x, y = fpt.x + ux * s - uy * lo, fpt.y + uy * s + ux * lo
                if ok(x, y, sidewalk):
                    spot = (x, y); nudged += 1
                    break
        if spot is None:
            rejected['preferred missed' if p.get('_pref') else 'no clear spot'] += 1
            continue
        if Point(spot).distance(line) > MAX_STREET[in_town] + 10:
            rejected['no clear spot'] += 1
            continue
        used_hosts.add(key)
        sp = line.interpolate(line.project(Point(spot)))
        face = round(math.degrees(math.atan2(sp.x - spot[0], sp.y - spot[1])) % 360)
        if in_town:
            area = side_of_town(*spot)
        else:
            nm, _ = min(areas, key=lambda a: a[1].distance(Point(spot)))
            area = f'near {nm}'
        lat, lon = C.from_enu(spot[0], spot[1])
        spots[in_town].append({'lat': round(lat, 6), 'lon': round(lon, 6), 'face': face, 'area': area, 'cat': cat, 'w': p.get('_w', 1)})
        review.append({'name': p.get('name'), 'osm': p.get('osm'), 'cat': cat, 'town': in_town, 'area': area,
                       **({'preferred': p['_status'], 'weight': p['_w']} if p.get('_pref') else {}),
                       'lat': round(lat, 6), 'lon': round(lon, 6), 'face': face,
                       'street_m': round(Point(spot).distance(line), 1), 'wall_m': round(host.distance(Point(spot)), 1)})

    # compact, stable output (sorted so a rebuild with the same data gives the same file = the same weekly spots)
    area_list = sorted({s['area'] for v in spots.values() for s in v})
    def pack(v):
        v = sorted(v, key=lambda s: (s['lat'], s['lon']))
        return [[s['lat'], s['lon'], s['face'], area_list.index(s['area']), s['cat']] + ([s['w']] if s['w'] > 1 else []) for s in v]
    doc = {
        'format': 'county-sim/gold-toilet-spots@1',
        'note': 'Public and commercial frontages only (no homes): build/gold_toilet.py. [lat, lon, face_deg, area, cat, weight if > 1].',
        'source': 'OpenStreetMap contributors (ODbL 1.0); Overture Maps buildings (ODbL); US Census TIGER (public domain); USGS GNIS (public domain)',
        'areas': area_list,
        'town': pack(spots[True]),
        'county': pack(spots[False]),
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT + '.tmp', 'w') as fh:
        json.dump(doc, fh, separators=(',', ':'))
        fh.write('\n')
    os.replace(OUT + '.tmp', OUT)
    os.makedirs(os.path.dirname(REVIEW), exist_ok=True)
    with open(REVIEW, 'w') as fh:
        json.dump({'rejected': rejected, 'spots': review}, fh, indent=1)
    print(f"town {len(doc['town'])}  county {len(doc['county'])}  areas {len(area_list)}  nudged off drawn walls/roads {nudged}  rejected {rejected}")


if __name__ == '__main__':
    main()
