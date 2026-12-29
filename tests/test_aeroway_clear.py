"""Airport clear zones for the flora build (build/aeroway_clear.py): geometry rules and the real FRR runway."""
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "build"))

try:
    import shapely  # noqa: F401
    import numpy as np
    HAVE = True
except ImportError:          # system python has no shapely; run with .venv/bin/python
    HAVE = False


@unittest.skipUnless(HAVE, "needs shapely + numpy")
class RunwayZone(unittest.TestCase):
    def setUp(self):
        import aeroway_clear as A
        self.A = A
        line = shapely.LineString([(0, 0), (1000, 0)])
        self.z = {"hard": A.runway_zone(line), "infield": shapely.GeometryCollection()}

    def inside(self, x, y):
        return bool(self.A.clear_mask(self.z, [x], [y])[0])

    def test_runway_and_sides(self):
        self.assertTrue(self.inside(500, 0))
        self.assertTrue(self.inside(500, self.A.RUNWAY_HALF_M - 1))
        self.assertTrue(self.inside(500, -(self.A.RUNWAY_HALF_M - 1)))
        self.assertFalse(self.inside(500, self.A.RUNWAY_HALF_M + 1))

    def test_clear_zone_beyond_each_end(self):
        e = self.A.RUNWAY_END_M
        self.assertTrue(self.inside(-(e - 1), 0))
        self.assertTrue(self.inside(1000 + e - 1, 10))
        self.assertFalse(self.inside(-(e + 1), 0))
        self.assertFalse(self.inside(1000 + e + 1, 0))

    def test_numbers_stay_generous(self):
        # FAA AC 150/5300-13B: widest small-aircraft ROFA half-width ~76 m; RPZ ends ~366 m past the end
        self.assertGreaterEqual(self.A.RUNWAY_HALF_M, 60)
        self.assertGreaterEqual(self.A.RUNWAY_END_M, 240 * 0.3048)
        self.assertGreaterEqual(self.A.TAXIWAY_HALF_M, 15)


@unittest.skipUnless(HAVE, "needs shapely + numpy")
class Infield(unittest.TestCase):
    def test_woodland_and_mapped_trees_survive_only_outside_hard_zones(self):
        import aeroway_clear as A
        z = {"hard": shapely.box(0, 0, 10, 10), "infield": shapely.box(0, 0, 100, 100)}
        xs, ys = [5, 50, 50, 50, 150], [5, 50, 60, 70, 50]
        wood = [True, False, True, False, False]
        osm = [True, False, False, True, False]
        m = A.clear_mask(z, xs, ys, woodland=wood, osm_mapped=osm)
        # in the hard zone even woods go; bare infield goes; woods / mapped trees stay; outside untouched
        self.assertEqual(list(m), [True, True, False, False, False])


DATA = os.environ.get("COUNTY_SIM_DATA", os.path.expanduser("data"))


@unittest.skipUnless(HAVE and os.path.exists(os.path.join(DATA, "raw", "overpass-aeroway-place.json")), "no OSM aeroway extract")
class RealAirport(unittest.TestCase):
    def test_frr_runway_zone_covers_the_runway_and_spawn_points(self):
        import aeroway_clear as A
        from pyproj import Transformer
        inv = Transformer.from_crs("EPSG:4326", "EPSG:5070", always_xy=True)
        z = A.zones(inv.transform, data_dir=DATA, sources=os.path.join(DATA, "sources"))
        labels = [r[0] for r in z["runways"]]
        self.assertTrue(any("10/28" in s for s in labels), labels)
        self.assertGreaterEqual(z["features"].get("taxiway", 0), 1)
        # both runway ends (OSM way 88611347) and the mid-field point are tree-free
        for lon, lat in ((-78.25866, 38.91734), (-78.24811, 38.91775), (-78.25339, 38.91755)):
            x, y = inv.transform(lon, lat)
            self.assertTrue(A.clear_mask(z, [x], [y])[0], (lon, lat))


if __name__ == "__main__":
    unittest.main()
