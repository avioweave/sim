"""Static demo build (build/static_site.py): the OSM road shim and its license gate."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "build"))
import static_site as S  # noqa: E402


class OsmShim(unittest.TestCase):
    def test_classes(self):
        self.assertEqual(S.osm_class({"highway": "motorway"})[0], 50)
        self.assertEqual(S.osm_class({"highway": "primary_link"})[0], 55)
        self.assertEqual(S.osm_class({"highway": "residential"})[0], 10)
        self.assertIsNone(S.osm_class({"highway": "track"}))
        self.assertIsNone(S.osm_class({"highway": "footway"}))
        self.assertIsNone(S.osm_class({"highway": "service", "service": "driveway"}))     # driveways lead to homes
        self.assertIsNone(S.osm_class({"highway": "service", "name": "X Lane", "access": "private"}))
        self.assertEqual(S.osm_class({"highway": "service", "name": "Commerce Ave"})[0], 98)

    def test_routenum(self):
        self.assertEqual(S.osm_routenum("US 340;US 522"), "340")
        self.assertEqual(S.osm_routenum("SR 769"), "769")
        self.assertEqual(S.osm_routenum("I 66"), "66")
        self.assertIsNone(S.osm_routenum(None))
        self.assertIsNone(S.osm_routenum("Skyline"))

    def test_fc_schema(self):
        fc = S.osm_roads_fc([
            {"geometry": {"type": "LineString", "coordinates": [[0, 0], [1, 1]]},
             "properties": {"highway": "secondary", "name": "Main Street", "ref": "VA 55", "osm": "w1"}},
            {"geometry": {"type": "LineString", "coordinates": [[0, 0], [1, 1]]}, "properties": {"highway": "path"}},
            {"geometry": {"type": "Polygon", "coordinates": []}, "properties": {"highway": "residential"}},
        ])
        self.assertEqual(len(fc["features"]), 1)
        p = fc["features"][0]["properties"]
        self.assertEqual((p["street"], p["routenum"], p["class"], p["speed"]), ("Main Street", "55", 30, 45))

    def test_no_held_raw_inputs(self):
        """The shim links only public-domain / ODbL raw layers; county GIS layers with silent terms never appear."""
        for held in ("addresses", "parcels", "zoning-county", "zoning-town", "conservation-lands", "town-boundary",
                     "historic-districts", "at-centerline", "fema-flood", "river-miles"):
            self.assertNotIn(held, S.CLEAN_RAW)
        self.assertIn("boat-landings", S.EMPTY_RAW)
        self.assertIn("place:isolated_dwelling", S.PRIVATE_KINDS)


if __name__ == "__main__":
    unittest.main()
