"""Traveling gold toilet candidates: homes never qualify (build/gold_toilet.py classify()).
python -m unittest tests.test_gold_toilet   (no shapely needed: the classifier is imported without the geometry code)"""
import json
import os
import sys
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'build'))
# build/gold_toilet.py imports shapely at the top; the classifier itself doesn't need it
if 'shapely' not in sys.modules:
    try:
        import shapely  # noqa: F401
    except ImportError:
        geo = types.ModuleType('shapely.geometry')
        for n in ('LineString', 'Point', 'Polygon', 'shape'):
            setattr(geo, n, object)
        tree = types.ModuleType('shapely.strtree')
        tree.STRtree = object
        root = types.ModuleType('shapely')
        for m in (root, geo, tree):
            m.STUB = True
        sys.modules.update({'shapely': root, 'shapely.geometry': geo, 'shapely.strtree': tree})
import gold_toilet as G  # noqa: E402

for _k in ('shapely', 'shapely.geometry', 'shapely.strtree'):   # don't leak the stub into other test modules
    if getattr(sys.modules.get(_k), 'STUB', False):
        del sys.modules[_k]


class Classify(unittest.TestCase):
    def test_public_and_commercial_qualify(self):
        for tags, cat in [({'shop': 'hardware'}, 'shop'), ({'amenity': 'restaurant'}, 'food'),
                          ({'amenity': 'place_of_worship'}, 'church'), ({'amenity': 'school'}, 'school'),
                          ({'amenity': 'library'}, 'public'), ({'leisure': 'park'}, 'park'),
                          ({'office': 'government'}, 'public'), ({'tourism': 'motel'}, 'lodging'),
                          ({'amenity': 'bank'}, 'business')]:
            self.assertEqual(G.classify(tags), cat, tags)

    def test_residences_never_qualify(self):
        homes = [
            {'shop': 'hairdresser', 'building': 'house'},          # salon in a house
            {'office': 'lawyer'}, {'office': 'yes'}, {'office': 'insurance'},   # untyped / home offices
            {'tourism': 'chalet'}, {'tourism': 'guest_house'}, {'tourism': 'apartment'},
            {'amenity': 'social_facility'}, {'amenity': 'nursing_home'},
            {'craft': 'roofer'}, {'building': 'residential'}, {'building': 'apartments', 'amenity': 'cafe'},
            {'amenity': 'community_centre', 'name': 'Lake Owners Association'},
            {'shop': 'convenience', 'access': 'private'},
            {'amenity': 'cafe', 'landuse': 'residential'},
        ]
        for tags in homes:
            self.assertIsNone(G.classify(tags), tags)

    def test_residential_host_footprint_excluded(self):
        self.assertIsNone(G.classify({'shop': 'gift'}, host_subtype='residential'))
        self.assertIsNone(G.classify({'amenity': 'restaurant'}, host_subtype='outbuilding'))
        self.assertIsNone(G.classify({'amenity': 'restaurant'}, host_class='detached'))
        self.assertEqual(G.classify({'amenity': 'restaurant'}, host_subtype='commercial'), 'food')

    def test_shipped_spots_carry_no_names(self):
        p = os.path.join(HERE, '..', 'web', 'js', 'goldtoilet', 'spots.json')
        doc = json.load(open(p))
        for s in doc['town'] + doc['county']:
            self.assertIn(len(s), (5, 6))   # 6th field = weight (named real hosts), no names; the public export has none
            self.assertIn(s[4], {'shop', 'food', 'church', 'school', 'public', 'park', 'lodging', 'business'})
        for a in doc['areas']:
            self.assertFalse(any(ch.isdigit() for ch in a), a)


def _seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = 0.0 if dx == dy == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return ((px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2) ** 0.5


class ClearOfDrawnBuildings(unittest.TestCase):
    """Every shipped spot stands >= 1.5 m outside every footprint the sim DRAWS (bld tiles), not just the OSM/Overture
    outline (the 2028-W10 spot stood inside a drawn wall). Skipped where the tiles aren't built."""

    def test_spots_clear_drawn_footprints(self):
        import glob
        import common as C
        data = os.environ.get('COUNTY_SIM_DATA') or os.path.expanduser('data')
        files = glob.glob(os.path.join(data, 'tiles', C.TILES_VERSION, 'bld', '15', '*', '*.json'))
        if not files:
            self.skipTest('no bld tiles here')
        doc = json.load(open(os.path.join(HERE, '..', 'web', 'js', 'goldtoilet', 'spots.json')))
        pts = [C.enu(s[0], s[1]) for s in doc['town'] + doc['county']]
        cell = {}
        for i, (x, y) in enumerate(pts):
            cell.setdefault((int(x // 50), int(y // 50)), []).append(i)
        worst = {}
        for f in files:
            for b in json.load(open(f))['b']:
                c = b[3]
                xs, ys = c[0::2], c[1::2]
                near = set()
                for cx in range(int(min(xs) // 50) - 1, int(max(xs) // 50) + 2):
                    for cy in range(int(min(ys) // 50) - 1, int(max(ys) // 50) + 2):
                        near.update(cell.get((cx, cy), ()))
                for i in near:
                    px, py = pts[i]
                    n = len(xs)
                    inside = False
                    d = min(_seg_dist(px, py, xs[k], ys[k], xs[(k + 1) % n], ys[(k + 1) % n]) for k in range(n))
                    for k in range(n):
                        (x1, y1), (x2, y2) = (xs[k], ys[k]), (xs[(k + 1) % n], ys[(k + 1) % n])
                        if (y1 > py) != (y2 > py) and px < x1 + (py - y1) * (x2 - x1) / (y2 - y1):
                            inside = not inside
                    d = 0.0 if inside else d
                    worst[i] = min(worst.get(i, 99.0), d)
        bad = {i: round(d, 2) for i, d in worst.items() if d < 1.5}
        self.assertEqual(bad, {}, 'spot index: metres from a drawn wall')

    def test_spots_clear_street_furniture(self):
        import glob
        import common as C
        data = os.environ.get('COUNTY_SIM_DATA') or os.path.expanduser('data')
        files = glob.glob(os.path.join(data, 'tiles', C.TILES_VERSION, 'furn', '15', '*', '*.json'))
        if not files:
            self.skipTest('no furn tiles here')
        doc = json.load(open(os.path.join(HERE, '..', 'web', 'js', 'goldtoilet', 'spots.json')))
        pts = [C.enu(s[0], s[1]) for s in doc['town'] + doc['county']]
        cell = {}
        for i, (x, y) in enumerate(pts):
            cell.setdefault((int(x // 10), int(y // 10)), []).append(i)
        bad = {}
        for f in files:
            for o in json.load(open(f)).get('o') or []:
                for cx in (-1, 0, 1):
                    for cy in (-1, 0, 1):
                        for i in cell.get((int(o[1] // 10) + cx, int(o[2] // 10) + cy), ()):
                            d = ((pts[i][0] - o[1]) ** 2 + (pts[i][1] - o[2]) ** 2) ** 0.5
                            if d < 1.2:
                                bad[i] = (o[0], round(d, 2))
        self.assertEqual(bad, {}, 'spot index: (furniture kind, metres)')


if __name__ == '__main__':
    unittest.main()
