"""Unit tests: PTile math (against the Street Atlas atlas/ptiles.py when present), terrain encode/decode round trip,
clip/simplify, path stitching (rail, river), and the server (owner gate, tiles, cache headers, video ranges).

Run:  python3 -m unittest discover -s tests -v      (needs numpy + shapely; set ATLAS_PTILES to compare tile math)
"""
import http.client
import importlib.util
import json
import math
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "build"))
sys.path.insert(0, os.path.join(ROOT, "server"))

import common as C  # noqa: E402

ATLAS_PTILES = os.path.expanduser(os.environ.get("ATLAS_PTILES", ""))   # optional reference implementation


def load_atlas():
    if not ATLAS_PTILES or not os.path.exists(ATLAS_PTILES):
        return None
    spec = importlib.util.spec_from_file_location("atlas_ptiles", ATLAS_PTILES)
    m = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(m)
    except Exception:
        return None
    return m


class TileMath(unittest.TestCase):
    KNOWN = [  # (lat, lng, z) -> expected key from the PTILES doc and hand checks
        (38.9176, -78.1905, 22, (1186155, 1604208)),
        (38.9176, -78.1905, 15, None),
        (38.94, -78.19, 14, None),
    ]

    def test_known_key_from_ptiles_doc(self):
        # docs/PTILES.md example tile 22/1186155/1604208 contains the atlas origin area
        x, y = C.latlng_to_tile(38.91770, -78.19145, 22)
        self.assertEqual((x, y), (1186155, 1604208))
        s, w, n, e = C.bounds(22, 1186155, 1604208)
        self.assertAlmostEqual(s, 38.917683251, places=6)
        self.assertAlmostEqual(w, -78.19149971, places=6)

    def test_matches_atlas_module(self):
        A = load_atlas()
        if A is None:
            self.skipTest("atlas ptiles.py not available")
        for lat, lng in [(38.9176, -78.1905), (38.95, -78.2), (38.8314, -78.3168), (39.06, -78.0)]:
            for z in (8, 12, 14, 15, 16, 17, 22):
                self.assertEqual(C.latlng_to_tile(lat, lng, z), A.latlng_to_tile(lat, lng, z))
                k = C.latlng_to_tile(lat, lng, z)
                self.assertEqual(C.bounds(z, *k), A.bounds(z, *k))
                self.assertEqual(C.quadkey(z, *k), A.quadkey(z, *k))
        self.assertEqual(C.enu(38.95, -78.2), A.enu(38.95, -78.2))
        self.assertEqual(C.REF, A.REF)

    def test_parent_children_roundtrip(self):
        z, x, y = 15, 9258, 12530
        for c in C.children(z, x, y):
            self.assertEqual(C.parent(*c), (z, x, y))

    def test_enu_roundtrip_and_tile_is_rectangle(self):
        e, n = C.enu(38.9, -78.25)
        la, lo = C.from_enu(e, n)
        self.assertAlmostEqual(la, 38.9, places=9)
        self.assertAlmostEqual(lo, -78.25, places=9)
        e0, n0, e1, n1 = C.local_box(15, 9258, 12530)
        self.assertGreater(e1 - e0, 900)
        self.assertLess(abs((e1 - e0) - (n1 - n0)), 2.0)   # square to < 2 m at z15 here


class TerrainTiles(unittest.TestCase):
    def test_encode_decode_roundtrip(self):
        import numpy as np
        import terrain as T
        h = (np.random.RandomState(1).rand(C.GRID, C.GRID) * 1100 + 50).astype("float32")
        b = T.encode(h)
        self.assertEqual(len(b), C.GRID * C.GRID * 2)
        back = T.decode(b)
        self.assertLessEqual(float(np.abs(back - h).max()), 0.05 + 1e-6)

    def test_built_tile_matches_dem(self):
        import numpy as np
        import terrain as T
        p = os.path.join(C.TILES, "terrain", "15")
        if not os.path.isdir(p):
            self.skipTest("tiles not built")
        x, y = C.latlng_to_tile(38.9176, -78.1905, 15)
        b = open(os.path.join(p, str(x), f"{y}.bin"), "rb").read()
        h = T.decode(b)
        S = C.Surface(use_1m=True)
        LAT, LNG = T.grid_latlng(15, x, y)
        ref = S.sample(LAT.ravel(), LNG.ravel()).reshape(LAT.shape)
        self.assertLessEqual(float(np.abs(h - ref).max()), 0.06)
        self.assertTrue(150 < float(h.mean()) < 260)

    def test_neighbours_share_edges(self):
        import numpy as np
        import terrain as T
        p = os.path.join(C.TILES, "terrain", "16")
        if not os.path.isdir(p):
            self.skipTest("tiles not built")
        x, y = C.latlng_to_tile(38.9176, -78.1905, 16)
        a = T.decode(open(os.path.join(p, str(x), f"{y}.bin"), "rb").read())
        b = T.decode(open(os.path.join(p, str(x + 1), f"{y}.bin"), "rb").read())
        self.assertLessEqual(float(np.abs(a[:, -1] - b[:, 0]).max()), 0.11)


class ClipSimplify(unittest.TestCase):
    def test_clip_lines_and_polys(self):
        from shapely.geometry import LineString, Polygon
        import layers as L
        z, x, y = 14, *C.latlng_to_tile(38.9176, -78.1905, 14)
        tb = L.tile_box_m(z, x, y)
        e0, n0, e1, n1 = C.local_box(z, x, y)
        line = LineString([(e0 - 500, (n0 + n1) / 2), ((e0 + e1) / 2, (n0 + n1) / 2 + 0.2), (e1 + 500, (n0 + n1) / 2)])
        parts = L.clip_lines(line, tb, 0.8)
        self.assertEqual(len(parts), 1)
        xs = [p[0] for p in parts[0]]
        self.assertAlmostEqual(min(xs), e0, delta=0.01)
        self.assertAlmostEqual(max(xs), e1, delta=0.01)
        self.assertEqual(len(parts[0]), 2)   # the 0.2 m kink is simplified away at 0.8 m tolerance
        poly = Polygon([(e0 - 100, n0 - 100), (e0 + 300, n0 - 100), (e0 + 300, n0 + 300), (e0 - 100, n0 + 300)])
        out = L.clip_polys(poly, tb, 1.0)
        self.assertEqual(len(out), 1)
        ring = out[0][0]
        self.assertAlmostEqual(min(ring[0::2]), e0, delta=0.1)
        self.assertAlmostEqual(min(ring[1::2]), n0, delta=0.1)


class Stitching(unittest.TestCase):
    def test_stitch_out_of_order_segments(self):
        import layers as L
        segs = [[(100, 0), (150, 0), (200, 0)], [(0, 0), (100.5, 0.4)], [(300, 0), (200, 0.3)], [(200, 0), (200, 80)]]
        nodes, adj = L.stitch_graph(segs, snap=1.0)
        pts = L.longest_path(adj, nodes)
        ends = sorted([pts[0], pts[-1]])
        self.assertEqual(ends[0], (0, 0))
        self.assertEqual(ends[1], (300, 0))
        length = sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
        self.assertAlmostEqual(length, 300, delta=2)

    def test_resample_spacing(self):
        import layers as L
        pts = L.resample([(0, 0), (0, 95), (40, 95)], 10.0)
        d = [math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 2)]
        self.assertTrue(all(abs(v - 10) < 1e-6 or v < 10 for v in d))
        self.assertEqual(pts[-1], (40, 95))

    def test_built_routes(self):
        rdir = os.path.join(C.DATA, "routes")
        if not os.path.isdir(rdir):
            self.skipTest("routes not built")
        rail = json.load(open(os.path.join(rdir, "rail.json")))
        self.assertGreater(rail["length_m"], 30000)
        p = rail["points"]
        gaps = [math.dist(p[i][:2], p[i + 1][:2]) for i in range(len(p) - 1)]
        self.assertLess(max(gaps), 10.5)                        # continuous
        for name in ("river-south-fork", "river-north-fork"):
            r = json.load(open(os.path.join(rdir, name + ".json")))
            hs = [q[2] for q in r["points"]]
            self.assertTrue(all(b <= a + 1e-6 for a, b in zip(hs, hs[1:])), name + " water surface must not rise downstream")
            self.assertEqual(len(r["half_width"]), len(r["points"]))
            self.assertIsNotNone(r["landing"])
        rw = json.load(open(os.path.join(rdir, "airport.json")))
        self.assertAlmostEqual(rw["length_m"], 917, delta=30)      # FAA: 3,007 ft runway
        self.assertTrue(80 < rw["heading_true_deg_west_to_east"] < 95)


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="cs-test-")
        d = cls.tmp
        os.makedirs(os.path.join(d, "tiles", "v1", "terrain", "15", "9258"))
        with open(os.path.join(d, "tiles", "v1", "terrain", "15", "9258", "12530.bin"), "wb") as fh:
            fh.write(b"\x01\x00" * (65 * 65))
        os.makedirs(os.path.join(d, "routes"))
        json.dump({"name": "rail", "points": []}, open(os.path.join(d, "routes", "rail.json"), "w"))
        json.dump({"format": "x"}, open(os.path.join(d, "manifest.json"), "w"))
        json.dump({"credits": []}, open(os.path.join(d, "credits.json"), "w"))
        os.makedirs(os.path.join(d, "videos"))
        with open(os.path.join(d, "videos", "demo.mp4"), "wb") as fh:
            fh.write(bytes(range(256)) * 40)
        cls.port = free_port()
        env = dict(os.environ, COUNTY_SIM_DATA=d, COUNTY_SIM_OWNER="owner@example.com", COUNTY_SIM_PORT=str(cls.port),
                   COUNTY_SIM_AERIAL_FETCH="0")
        cls.proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "server", "server.py")], env=env,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                if cls.get("/healthz")[0] == 200:
                    break
            except OSError:
                time.sleep(0.05)

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(5)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    @classmethod
    def get(cls, path, headers=None, source=None):
        c = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=5, source_address=(source, 0) if source else None)
        c.request("GET", path, headers=headers or {})
        r = c.getresponse()
        body = r.read()
        out = (r.status, dict(r.getheaders()), body)
        c.close()
        return out

    OWN = {"Tailscale-User-Login": "owner@example.com"}

    def test_owner_gate(self):
        self.assertEqual(self.get("/")[0], 403)
        self.assertEqual(self.get("/", {"Tailscale-User-Login": "someone@else.com"})[0], 403)
        self.assertEqual(self.get("/t/v1/terrain/15/9258/12530.bin")[0], 403)
        self.assertEqual(self.get("/", self.OWN)[0], 200)

    def test_spoofed_header_from_non_loopback_peer(self):
        try:
            st = self.get("/", self.OWN, source="127.0.0.2")[0]
        except OSError:
            self.skipTest("cannot bind 127.0.0.2")
        # 127.0.0.2 is not the trusted proxy address: refused even with the owner header
        self.assertEqual(st, 403)

    def test_tile_cache_headers(self):
        st, h, body = self.get("/t/v1/terrain/15/9258/12530.bin", self.OWN)
        self.assertEqual(st, 200)
        self.assertEqual(len(body), 65 * 65 * 2)
        self.assertIn("immutable", h["Cache-Control"])
        st, h, _ = self.get("/t/v1/terrain/15/9258/99999.bin", self.OWN)
        self.assertEqual(st, 404)
        st, h, _ = self.get("/", self.OWN)
        self.assertEqual(h["Cache-Control"], "no-store, max-age=0")
        st, h, _ = self.get("/js/main.js", self.OWN)
        self.assertEqual(st, 200)
        self.assertEqual(h["Cache-Control"], "no-store, max-age=0")
        self.assertTrue(h["Content-Type"].startswith("text/javascript"))

    def test_data_and_traversal(self):
        self.assertEqual(self.get("/data/manifest.json", self.OWN)[0], 200)
        self.assertEqual(self.get("/data/routes/rail.json", self.OWN)[0], 200)
        self.assertEqual(self.get("/data/routes/../manifest.json", self.OWN)[0], 404)
        self.assertEqual(self.get("/../server/server.py", self.OWN)[0], 404)

    def test_aerial_without_upstream(self):
        # fetching disabled and nothing cached: a placeholder the client knows to ask for again (not cached)
        st, h, body = self.get("/t/v1/tex/15/9258/12530.jpg", self.OWN)
        self.assertEqual(st, 200)
        self.assertEqual(h.get("X-Placeholder"), "retry")
        self.assertEqual(h["Cache-Control"], "no-store, max-age=0")
        self.assertTrue(body[:3] == b"\xff\xd8\xff")

    def test_video_range(self):
        st, h, body = self.get("/videos/demo.mp4", dict(self.OWN, Range="bytes=100-199"))
        self.assertEqual(st, 206)
        self.assertEqual(len(body), 100)
        self.assertEqual(h["Content-Range"], "bytes 100-199/10240")
        st, h, body = self.get("/videos/", self.OWN)
        self.assertEqual(st, 200)
        self.assertIn(b"demo.mp4", body)


class AerialCacheTests(unittest.TestCase):
    def test_lru_cap(self):
        from aerial_cache import AerialCache
        d = tempfile.mkdtemp(prefix="cs-aer-")
        try:
            c = AerialCache(d, cap_bytes=10_000, allow_fetch=False)
            for i in range(30):
                c.put(c.path("raw", 15, i, 0, "img"), b"x" * 1000)
                time.sleep(0.002)
            self.assertLessEqual(c.total, 10_000)
            self.assertLessEqual(c._scan(), 10_000)
            self.assertGreater(c.stats["evicted"], 0)
            # newest survive
            self.assertTrue(os.path.exists(c.path("raw", 15, 29, 0, "img")))
            self.assertFalse(os.path.exists(c.path("raw", 15, 0, 0, "img")))
        finally:
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
