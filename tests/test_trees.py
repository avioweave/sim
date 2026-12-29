"""Procedural trees: species table, phenology order, FIA weights, species assignment rules, built flora tiles."""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "build"))
import trees_species as TS  # noqa: E402

DOC = json.load(open(os.path.join(HERE, "..", "web", "js", "trees", "species.json")))
SP = {s["key"]: s for s in DOC["species"]}
NPN = os.path.join(HERE, "..", "build", "trees_data", "trees_npn.json")


def doy(month, day):
    import datetime
    return datetime.date(2026, month, day).timetuple().tm_yday


class SpeciesTable(unittest.TestCase):
    def test_ids_unique_and_byte_sized(self):
        ids = [s["id"] for s in DOC["species"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertTrue(all(0 < i < 256 for i in ids))

    def test_required_species_present(self):
        for k in ("white_oak", "chestnut_oak", "red_oak", "scarlet_oak", "red_maple", "sugar_maple", "tulip_poplar",
                  "mockernut", "pignut", "black_walnut", "sycamore", "black_locust", "dogwood", "redbud", "black_cherry",
                  "sassafras", "beech", "white_ash", "white_pine", "virginia_pine", "pitch_pine", "hemlock", "red_cedar",
                  "callery_pear", "crape_myrtle", "norway_spruce", "leyland"):
            self.assertIn(k, SP)

    def test_planted_flags(self):
        for k in ("callery_pear", "crape_myrtle", "norway_spruce", "leyland"):
            self.assertTrue(SP[k]["planted"], k)
            self.assertFalse(SP[k]["native"], k)
        self.assertTrue(SP["white_oak"]["native"])

    def test_deciduous_phenology_order(self):
        for s in DOC["species"]:
            if s["kind"] != "broad":
                continue
            p = s["pheno"]
            self.assertLess(p["bud"], p["leaf"], s["key"])
            self.assertLess(p["leaf"], p["color"], s["key"])
            self.assertLess(p["color"], p["peak"], s["key"])
            self.assertLess(p["peak"], p["drop"], s["key"])
            self.assertTrue(60 <= p["bud"] <= 125 and 240 <= p["color"] <= 300 and p["drop"] <= 340, s["key"])
            self.assertEqual(len(s["colors"]["fall"]), 2)

    def test_flowering_species_and_colours(self):
        def rgb(h):
            v = int(h[1:], 16)
            return (v >> 16) & 255, (v >> 8) & 255, v & 255
        r, g, b = rgb(SP["redbud"]["colors"]["flower"])
        self.assertTrue(r > g and b > g, "redbud is pink/magenta")
        for k in ("dogwood", "black_locust", "black_cherry", "callery_pear"):
            self.assertTrue(min(rgb(SP[k]["colors"]["flower"])) > 200, k + " flowers are white")
        # flowers before leaves: red maple, redbud, Callery pear, sassafras open before full leaf-out
        for k in ("red_maple", "redbud", "callery_pear", "sassafras", "dogwood"):
            self.assertLess(SP[k]["pheno"]["flower"][0], SP[k]["pheno"]["leaf"], k)
        self.assertGreater(SP["crape_myrtle"]["pheno"]["flower"][0], doy(6, 15), "crape myrtle flowers in summer")

    def test_fall_colour_order_and_hues(self):
        # red maple / blackgum / dogwood colour early, oaks late; red maple scarlet, sugar maple orange, poplar yellow
        self.assertLess(SP["red_maple"]["pheno"]["peak"], SP["red_oak"]["pheno"]["peak"])
        self.assertLess(SP["dogwood"]["pheno"]["color"], SP["white_oak"]["pheno"]["color"])
        self.assertLess(SP["black_walnut"]["pheno"]["drop"], SP["white_oak"]["pheno"]["drop"])

        def hue(h):
            import colorsys
            v = int(h[1:], 16)
            return colorsys.rgb_to_hsv(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255)[0] * 360
        self.assertLess(hue(SP["red_maple"]["colors"]["fall"][0]), 12)
        self.assertTrue(20 <= hue(SP["sugar_maple"]["colors"]["fall"][0]) <= 40)
        self.assertTrue(40 <= hue(SP["tulip_poplar"]["colors"]["fall"][0]) <= 60)
        self.assertTrue(hue(SP["dogwood"]["colors"]["fall"][0]) > 340 or hue(SP["dogwood"]["colors"]["fall"][0]) < 10)

    def test_conifers_are_evergreen(self):
        for s in DOC["species"]:
            if s["kind"] == "conifer":
                self.assertNotIn("drop", s["pheno"], s["key"])

    @unittest.skipUnless(os.path.exists(NPN), "build/trees_data/trees_npn.json not built")
    def test_table_close_to_npn_medians(self):
        npn = json.load(open(NPN))["species"]
        checked = 0
        for s in DOC["species"]:
            ph = npn.get(s["latin"], {}).get("phases", {})
            b = ph.get("Breaking leaf buds")
            if b and b["n"] >= 25 and s["kind"] == "broad":
                self.assertLessEqual(abs(b["first_median"] - s["pheno"]["bud"]), 12, s["key"])
                checked += 1
            f = ph.get("Open flowers")
            if f and f["n"] >= 40 and s["pheno"].get("flower"):
                self.assertLessEqual(abs(f["first_median"] - s["pheno"]["flower"][0]), 14, s["key"])
                checked += 1
        self.assertGreater(checked, 12)


class Assignment(unittest.TestCase):
    def dist(self, **site):
        w = TS.weights(**site)
        self.assertAlmostEqual(sum(w.values()), 1.0, places=6)
        return w

    def test_fia_strata_loaded(self):
        f = TS.fia()
        self.assertIn("*/*/hard", f)
        self.assertIn("*/*/soft", f)
        self.assertGreater(f["*/*/hard"]["plots"], 100)

    def test_river_corridor_favours_sycamore(self):
        w = self.dist(land=141, elev_m=150, slope_deg=2, aspect_deg=0, tpi_m=-3, stream_m=10, near_home=False)
        top = max(w, key=w.get)
        self.assertEqual(top, "sycamore")
        self.assertGreater(w.get("silver_maple", 0) + w.get("boxelder", 0), 0.2)

    def test_dry_ridge_favours_chestnut_oak_and_pines(self):
        w = self.dist(land=141, elev_m=700, slope_deg=25, aspect_deg=225, tpi_m=30, stream_m=900, near_home=False)
        self.assertEqual(TS.moisture_class(25, 225, 30, 900), "xeric")
        self.assertEqual(max(w, key=w.get), "chestnut_oak")
        self.assertLess(w.get("sycamore", 0), 0.01)
        we = self.dist(land=142, elev_m=700, slope_deg=25, aspect_deg=225, tpi_m=30, stream_m=900, near_home=False)
        self.assertGreater(sum(we.get(k, 0) for k in ("virginia_pine", "pitch_pine", "white_pine", "red_cedar")), 0.6)

    def test_cove_favours_tulip_poplar(self):
        cove = self.dist(land=141, elev_m=350, slope_deg=10, aspect_deg=0, tpi_m=-20, stream_m=300, near_home=False)
        ridge = self.dist(land=141, elev_m=350, slope_deg=10, aspect_deg=0, tpi_m=25, stream_m=300, near_home=False)
        self.assertGreater(cove.get("tulip_poplar", 0), ridge.get("tulip_poplar", 0))

    def test_yard_trees_include_planted(self):
        w = self.dist(land=122, elev_m=180, slope_deg=3, aspect_deg=90, tpi_m=0, stream_m=500, near_home=True)
        planted = sum(v for k, v in w.items() if TS.BY_KEY[k]["planted"])
        self.assertTrue(0.2 < planted < 0.6, planted)
        town = self.dist(land=123, elev_m=180, slope_deg=3, aspect_deg=90, tpi_m=0, stream_m=500, near_home=True, in_town=True)
        self.assertGreater(town.get("callery_pear", 0), w.get("callery_pear", 0))

    def test_old_field_edge_red_cedar(self):
        w = self.dist(land=176, elev_m=220, slope_deg=6, aspect_deg=90, tpi_m=0, stream_m=600, near_home=False)
        self.assertEqual(max(w, key=w.get), "red_cedar")

    def test_evergreen_class_is_mostly_conifer(self):
        w = self.dist(land=142, elev_m=250, slope_deg=8, aspect_deg=90, tpi_m=0, stream_m=600, near_home=False)
        self.assertGreater(sum(v for k, v in w.items() if k in TS.CONIFERS), 0.7)
        d = self.dist(land=141, elev_m=250, slope_deg=8, aspect_deg=90, tpi_m=0, stream_m=600, near_home=False)
        self.assertLess(sum(v for k, v in d.items() if k in TS.CONIFERS), 0.15)

    def test_pick_deterministic_and_covers(self):
        w = {"a": 0.25, "b": 0.5, "c": 0.25}
        self.assertEqual(TS.pick(w, 0.1), "a")
        self.assertEqual(TS.pick(w, 0.5), "b")
        self.assertEqual(TS.pick(w, 0.99), "c")
        self.assertEqual(TS.assign(0.3, land=141, elev_m=300, slope_deg=5, aspect_deg=10, tpi_m=0, stream_m=500,
                                   near_home=False),
                         TS.assign(0.3, land=141, elev_m=300, slope_deg=5, aspect_deg=10, tpi_m=0, stream_m=500,
                                   near_home=False))


class BuiltTiles(unittest.TestCase):
    """Checks the built flora tiles when COUNTY_SIM_DATA points at a data dir that has them."""

    def setUp(self):
        import common as C
        self.root = os.path.join(C.TILES, "flora", "15")
        if not os.path.isdir(self.root):
            self.skipTest("no flora tiles in " + self.root)

    def test_records(self):
        import numpy as np
        rec = np.dtype([("x", "<u2"), ("y", "<u2"), ("g", "<i2"), ("h4", "u1"), ("cr", "u1"), ("sp", "u1"),
                        ("fl", "u1"), ("prop", "<u2")])
        ids = {s["id"] for s in DOC["species"]}
        n = 0
        xs = sorted(os.listdir(self.root))[:40]
        for x in xs:
            for f in os.listdir(os.path.join(self.root, x))[:5]:
                b = open(os.path.join(self.root, x, f), "rb").read()
                self.assertEqual(len(b) % 12, 0)
                r = np.frombuffer(b, rec)
                self.assertLessEqual(len(r), 4000)
                self.assertTrue(set(np.unique(r["sp"]).tolist()) <= ids)
                self.assertTrue(((r["g"] > 500) & (r["g"] < 13000)).all(), "ground 50..1300 m")
                self.assertTrue((r["h4"] >= 8).all())
                n += len(r)
        self.assertGreater(n, 1000)


if __name__ == "__main__":
    unittest.main()
