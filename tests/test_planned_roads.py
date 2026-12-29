"""Paper-street classifier (build/planned_roads.py): pure rules, name matching, override file, id guard."""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "build"))
import planned_roads as P  # noqa: E402


def ev(nad=0, vgin=0, car=0.0, lane=0.0, foot=0.0, build=0.0, bld=0, img=None, length=200.0):
    return {"length_m": length, "addresses": {"street_nad": nad, "street_vgin": vgin, "near_segment": 0},
            "osm": {"car": car, "lane": lane, "foot": foot, "build": build}, "buildings": bld, "imagery": img}


def img(paved=0.1, soil=0.0, corridor=0.0):
    return {"z": 17, "samples": 40, "paved": paved, "soil": soil, "other": round(1 - paved - soil, 2), "corridor": corridor}


class Decide(unittest.TestCase):
    def test_addresses_keep_it_real(self):
        self.assertEqual(P.decide(ev(nad=3))[0], "real")
        self.assertEqual(P.decide(ev(vgin=1))[0], "real")      # either source keeps a street (safe direction only)

    def test_osm_car_road_keeps_it_real(self):
        self.assertEqual(P.decide(ev(car=0.8)), ("real", "OSM maps a road along it"))

    def test_buildings_keep_it_real(self):
        self.assertEqual(P.decide(ev(bld=P.BLD_MAX + 1))[0], "real")

    def test_short_connectors_never_flagged(self):
        self.assertEqual(P.decide(ev(length=40))[0], "real")

    def test_nothing_there_is_planned(self):
        self.assertEqual(P.decide(ev(img=img(paved=0.1)))[0], "planned")
        self.assertEqual(P.decide(ev(foot=0.8, img=img()))[0], "planned")     # a footpath is not a street
        self.assertEqual(P.decide(ev(img=None))[0], "planned")                # no imagery cached: other evidence decides

    def test_soil_means_under_construction(self):
        self.assertEqual(P.decide(ev(img=img(paved=0.1, soil=0.5)))[0], "under_construction")

    def test_osm_construction_tag(self):
        self.assertEqual(P.decide(ev(build=0.6))[0], "under_construction")

    def test_pavement_on_aerial_keeps_it_real(self):
        self.assertEqual(P.decide(ev(img=img(paved=0.9))), ("real", "aerial shows pavement"))

    def test_osm_lane_is_a_check_not_hidden(self):
        st, why = P.decide(ev(lane=0.9, img=img(paved=0.1)))
        self.assertEqual(st, "real")
        self.assertTrue(why.startswith("check"))

    def test_override_wins(self):
        st, why = P.decide(ev(nad=0, car=0.0), {"status": "under_construction", "by": "Lewis"})
        self.assertEqual(st, "under_construction")
        self.assertIn("Lewis", why)


class Pixels(unittest.TestCase):
    def test_classes(self):
        self.assertEqual(P.pixel_class((150, 150, 148)), "paved")      # grey asphalt
        self.assertEqual(P.pixel_class((190, 150, 110)), "soil")       # red-orange graded clay
        self.assertEqual(P.pixel_class((165, 142, 114)), "other")      # tan dormant winter field (behind the library)
        self.assertEqual(P.pixel_class((70, 90, 50)), "other")         # grass / trees
        self.assertEqual(P.pixel_class((30, 30, 30)), "other")         # deep shadow

    def test_imagery_evidence_stub(self):
        class Flat:
            z = 17

            def rgb(self, e, n, r=1):
                return (150, 150, 150) if abs(e) < 3 else (60, 80, 40)
        out = P.imagery_evidence(Flat(), [(0, n) for n in range(0, 50, 5)])
        self.assertEqual(out["paved"], 1.0)
        self.assertGreater(out["corridor"], 50)

    def test_no_tiles_no_evidence(self):
        class Empty:
            z = 17

            def rgb(self, e, n, r=1):
                return None
        self.assertIsNone(P.imagery_evidence(Empty(), [(0, 0), (0, 5)]))


class Names(unittest.TestCase):
    def test_nad(self):
        self.assertEqual(P.nad_street({"St_Name": "Noble", "St_PosTyp": "Terrace"}), "NOBLE TER")
        self.assertEqual(P.nad_street({"St_PreDir": "East", "St_Name": "Criser", "St_PosTyp": "Road"}), "E CRISER RD")
        self.assertEqual(P.nad_street({"St_Name": "Lost Corner", "St_PosTyp": "Road"}), "LOST CORNER RD")

    def test_vgin(self):
        self.assertEqual(P.vgin_street("1897 ISLAND FORD RD"), "ISLAND FORD RD")
        self.assertEqual(P.vgin_street("12B RUTHERFORD DR APT 3"), "RUTHERFORD DR")

    def test_label(self):
        self.assertEqual(P.label("Noble Ter", "under_construction"), "Noble Ter (under construction)")
        self.assertEqual(P.label("Cyrus Ln", "planned"), "Cyrus Ln (planned street, not built)")
        self.assertEqual(P.label("Main St", "real"), "Main St")


class Overrides(unittest.TestCase):
    def test_file(self):
        ovs = P.load_overrides()
        # public export: the owner's overrides are private; the shipped file is empty (format checked below)
        for o in ovs:
            self.assertIn(o["status"], P.STATUSES)
            self.assertTrue(o["quote"] and o["by"] and o["date"])
            self.assertEqual(len(o["bbox"]), 4)

    def test_bbox_scopes_override(self):
        ovs = [{"street": "NOBLE TER", "bbox": [-78.19, 38.905, -78.185, 38.909], "status": "under_construction"}]
        self.assertIsNotNone(P.override_for("NOBLE TER", (38.9072, -78.1874), ovs))
        self.assertIsNone(P.override_for("NOBLE TER", (38.80, -78.30), ovs))      # same name elsewhere: untouched
        self.assertIsNone(P.override_for("RUTHERFORD DR", (38.9072, -78.1874), ovs))


class ClosedIndex(unittest.TestCase):
    roads = [{"properties": {"street": "MAIN ST"}, "geometry": {"type": "LineString", "coordinates": [[-78.19, 38.91], [-78.18, 38.91]]}},
             {"properties": {"street": "NOBLE TER"}, "geometry": {"type": "LineString", "coordinates": [[-78.1880, 38.9070], [-78.1870, 38.9070]]}}]

    def seg(self, sid="1.0", street="NOBLE TER", status="under_construction"):
        L = P.length_m(P.to_m(self.roads[1]["geometry"]["coordinates"]))
        return {"id": sid, "street": street, "status": status, "length_m": round(L, 1)}

    def test_match(self):
        self.assertIn((1, 0), P.closed_index({"flagged": [self.seg()]}, self.roads))

    def test_stale_ids_miss(self):
        self.assertEqual(P.closed_index({"flagged": [self.seg(sid="0.0")]}, self.roads), {})     # name differs
        self.assertEqual(P.closed_index({"flagged": [self.seg(sid="5.0")]}, self.roads), {})
        self.assertEqual(P.closed_index(None, self.roads), {})

    def test_real_ignored(self):
        self.assertEqual(P.closed_index({"flagged": [self.seg(status="real")]}, self.roads), {})

    def test_attrs(self):
        self.assertEqual(P.closed_attrs("under_construction"), {"st": "uc", "sf": "u"})
        self.assertEqual(P.closed_attrs("planned"), {"st": "pl", "sf": "u"})


class Ends(unittest.TestCase):
    def test_barricade_where_it_meets_a_real_road(self):
        roads = ClosedIndex.roads + [{"properties": {"street": "CROSS RD"}, "geometry": {"type": "LineString",
                                      "coordinates": [[-78.1880, 38.9060], [-78.1880, 38.9080]]}}]
        segs = [{"id": "1.0", "status": "under_construction"}]
        P.mark_ends(segs, roads)
        kinds = [e[3] for e in segs[0]["ends"]]
        self.assertEqual(kinds, ["barricade", "cones"])
        # heading at the barricade points into the closed street (east)
        self.assertAlmostEqual(segs[0]["ends"][0][2], 1.5708, places=2)


if __name__ == "__main__":
    unittest.main()
