"""Label clean-up in the vec build (build/layers.py clean_labels): casing typos and same-name duplicates.

    python3 -m unittest tests.test_labels -v
"""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "build"))

try:
    import layers as L  # noqa: E402  (needs numpy)
except ImportError:          # pragma: no cover
    L = None


@unittest.skipIf(L is None, "numpy missing")
class Labels(unittest.TestCase):
    def test_fix_case(self):
        self.assertEqual(L.fix_case("CHester Gap"), "Chester Gap")
        self.assertEqual(L.fix_case("McKay Springs"), "McKay Springs")
        self.assertEqual(L.fix_case("US 340"), "US 340")
        self.assertEqual(L.fix_case("FRR Airport"), "FRR Airport")

    def test_chester_gap_village_and_mountain_gap_both_kept(self):
        # the village (GNIS 1492755) and the mountain gap (GNIS 1464799) are two real features 1.2 km apart: both
        # labels stay; the gap's OSM casing typo is still fixed
        pts = [("place:village", "Chester Gap", 38.8510616, -78.1361058, "OSM node/157590767"),
               ("poi", "CHester Gap", 38.861974, -78.130351, "OSM node/220431639 (notable places list)"),
               ("landing", "Public boat landing", 38.90, -78.20, "county"),
               ("landing", "Public boat landing", 38.905, -78.20, "county")]
        gnis = [("Chester Gap", 38.853455, -78.135002, "GNIS 1492755", "Populated Place"),
                ("Chester Gap", 38.862065, -78.130279, "GNIS 1464799", "Gap")]
        out, cor = L.clean_labels(pts, gnis)
        cg = [p for p in out if L.label_norm(p[1]) == "chester gap"]
        self.assertEqual(sorted(p[0] for p in cg), ["place:village", "poi"])
        self.assertEqual({p[1] for p in cg}, {"Chester Gap"})
        self.assertEqual(sum(1 for p in out if p[0] == "landing"), 2)   # generic names are not merged
        self.assertTrue(any(c["type"] == "casing" and c["source"].startswith("OSM node/220431639") for c in cor))
        self.assertFalse(any(c["type"] == "duplicate" and c["name"] == "Chester Gap" for c in cor))

    def test_same_feature_duplicate_merged_at_gnis_position(self):
        # an OSM copy of the same feature (same GNIS match, or none) still merges, at the GNIS position
        pts = [("place:village", "Chester Gap", 38.8510616, -78.1361058, "OSM node/157590767"),
               ("poi", "CHester Gap", 38.8525, -78.1355, "OSM node/1 (notable places list)")]
        gnis = [("Chester Gap", 38.853455, -78.135002, "GNIS 1492755", "Populated Place"),
                ("Chester Gap", 38.862065, -78.130279, "GNIS 1464799", "Gap")]
        out, cor = L.clean_labels(pts, gnis)
        cg = [p for p in out if L.label_norm(p[1]) == "chester gap"]
        self.assertEqual(len(cg), 1)
        self.assertAlmostEqual(cg[0][2], 38.853455)          # GNIS populated-place position
        self.assertTrue(any(c["type"] == "casing" for c in cor))
        self.assertTrue(any(c["type"] == "duplicate" for c in cor))

    def test_far_apart_same_name_kept(self):
        pts = [("place:hamlet", "Riverton", 38.95, -78.20, "a"), ("place:hamlet", "Riverton", 38.70, -78.20, "b")]
        out, _ = L.clean_labels(pts, [])
        self.assertEqual(len(out), 2)


if __name__ == "__main__":
    unittest.main()
