"""Shared helpers for the offline tile build: PTile key math, local metres, DEM sampling, paths.

The PTile key is the Web Mercator slippy-map tile z/x/y (256 px, x east from 180 W, y south from the north edge),
the same key the Front Royalty Street Atlas uses (docs/PTILES.md there). Local metres use the same equirectangular
ENU frame (origin REF, E scaled by cos(REF.lat)), so a Web Mercator tile is an axis-aligned rectangle in local metres.
Standard library + numpy only; shapely is imported lazily by the builders that need it.
"""
import gzip
import json
import math
import os

REF = (38.9176, -78.1905)          # local metres origin (lat, lng); identical to the Atlas ENU origin
EARTH_R = 6371008.8                # ENU sphere radius (Atlas convention)
WM_R = 6378137.0                   # Web Mercator sphere
TILE_PX = 256
K = math.pi / 180 * EARTH_R
COS_REF = math.cos(math.radians(REF[0]))
GRID = 65                          # terrain samples per tile side (64 cells)
TILES_VERSION = "v8"               # bump when tile formats change (URLs are /t/<version>/...)


REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load_dotenv(path=os.path.join(REPO, ".env")):
    """Real paths live in a gitignored .env next to the repo root (KEY=value lines); the environment wins."""
    if not os.path.exists(path):
        return
    for line in open(path):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


_load_dotenv()


def env_path(name, default):
    return os.path.expanduser(os.environ.get(name, default))


DATA = env_path("COUNTY_SIM_DATA", os.path.join(REPO, "data"))          # derived output (tiles, routes, caches)
SRC = env_path("COUNTY_SIM_SRC", os.path.join(REPO, "inputs"))          # read-only public inputs
TILES = os.path.join(DATA, "tiles", TILES_VERSION)


# ---------------------------------------------------------------- key math (matches atlas/ptiles.py)

def latlng_to_tile(lat, lng, z):
    n = 2 ** z
    s = math.sin(math.radians(lat))
    return (int(math.floor((lng + 180.0) / 360.0 * n)),
            int(math.floor((0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n)))


def latlng_to_tilef(lat, lng, z):
    n = 2 ** z
    s = math.sin(math.radians(lat))
    return (lng + 180.0) / 360.0 * n, (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n


def px_latlng(gx, gy, z, size=TILE_PX):
    n = 2 ** z * size
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * gy / n)))), gx / n * 360.0 - 180.0


def tile_lat(y, z):
    """Latitude of the north edge of tile row y (fractional y allowed)."""
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 2 ** z))))


def tile_lng(x, z):
    return x / 2 ** z * 360.0 - 180.0


def bounds(z, x, y):
    """(south, west, north, east) in degrees."""
    north, west = px_latlng(x * TILE_PX, y * TILE_PX, z)
    south, east = px_latlng((x + 1) * TILE_PX, (y + 1) * TILE_PX, z)
    return south, west, north, east


def quadkey(z, x, y):
    out = []
    for i in range(z, 0, -1):
        m = 1 << (i - 1)
        out.append(str((1 if x & m else 0) + (2 if y & m else 0)))
    return "".join(out)


def parent(z, x, y, levels=1):
    return (z - levels, x >> levels, y >> levels) if z - levels >= 0 else None


def children(z, x, y):
    return [(z + 1, 2 * x + i, 2 * y + j) for j in (0, 1) for i in (0, 1)]


def enu(lat, lng):
    return (lng - REF[1]) * K * COS_REF, (lat - REF[0]) * K


def from_enu(e, n):
    return REF[0] + n / K, REF[1] + e / (K * COS_REF)


def local_box(z, x, y):
    s, w, n, e = bounds(z, x, y)
    e0, n0 = enu(s, w)
    e1, n1 = enu(n, e)
    return e0, n0, e1, n1


def tiles_in_bbox(z, west, south, east, north):
    x0, y0 = latlng_to_tile(north, west, z)
    x1, y1 = latlng_to_tile(south, east, z)
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            yield x, y


# ---------------------------------------------------------------- inputs

def load_geojson(name):
    p = os.path.join(SRC, "county", "raw", name + ".geojson.gz")
    with gzip.open(p, "rt") as fh:
        return json.load(fh)


class Dem:
    """A lat/lng-gridded DEM (h_dm int16 decimetres, row 0 = north edge lat0, columns east from lng0)."""

    def __init__(self, path):
        import numpy as np
        z = np.load(path)
        self.h = z["h_dm"].astype("float32") / 10.0
        self.nodata = self.h < -3000
        self.lat0, self.lng0 = float(z["lat0"]), float(z["lng0"])
        self.dlat, self.dlng = float(z["dlat"]), float(z["dlng"])
        self.rows, self.cols = self.h.shape
        if self.nodata.any():
            self.h[self.nodata] = float(np.median(self.h[~self.nodata]))

    def covers(self, lat, lng):
        r = (self.lat0 - lat) / self.dlat
        c = (lng - self.lng0) / self.dlng
        return 0 <= r <= self.rows - 1 and 0 <= c <= self.cols - 1

    def sample(self, lat, lng):
        """Bilinear sample (numpy arrays or scalars) in metres; clamps at edges."""
        import numpy as np
        r = np.clip((self.lat0 - np.asarray(lat, dtype="float64")) / self.dlat, 0, self.rows - 1.001)
        c = np.clip((np.asarray(lng, dtype="float64") - self.lng0) / self.dlng, 0, self.cols - 1.001)
        r0 = np.floor(r).astype(np.int64)
        c0 = np.floor(c).astype(np.int64)
        fr, fc = r - r0, c - c0
        h = self.h
        return ((h[r0, c0] * (1 - fc) + h[r0, c0 + 1] * fc) * (1 - fr) +
                (h[r0 + 1, c0] * (1 - fc) + h[r0 + 1, c0 + 1] * fc) * fr)


class Dem1m:
    """The downtown 1 m DEM on the local ENU grid (h float32 m NAVD88, smoothed)."""

    def __init__(self, path):
        import numpy as np
        z = np.load(path)
        self.h = z["h"].astype("float32")
        self.e0, self.n0, self.step = float(z["e0"]), float(z["n0"]), float(z["step"])
        self.rows, self.cols = self.h.shape   # row index grows with n (checked against the json: shape [n, e])

    def sample(self, e, n):
        """Return (heights, valid mask)."""
        import numpy as np
        e = np.asarray(e, dtype="float64")
        n = np.asarray(n, dtype="float64")
        c = (e - self.e0) / self.step
        r = (n - self.n0) / self.step
        ok = (c >= 0) & (c <= self.cols - 1.001) & (r >= 0) & (r <= self.rows - 1.001)
        cc = np.clip(c, 0, self.cols - 1.001)
        rr = np.clip(r, 0, self.rows - 1.001)
        r0, c0 = np.floor(rr).astype(np.int64), np.floor(cc).astype(np.int64)
        fr, fc = rr - r0, cc - c0
        h = self.h
        v = ((h[r0, c0] * (1 - fc) + h[r0, c0 + 1] * fc) * (1 - fr) +
             (h[r0 + 1, c0] * (1 - fc) + h[r0 + 1, c0 + 1] * fc) * fr)
        ok &= np.isfinite(v) & (v > 0)
        return v, ok


class Surface:
    """Best available ground height: downtown 1 m DEM > county 1/3" DEM > wide 1" DEM."""

    def __init__(self, use_1m=True):
        t = os.path.join(SRC, "terrain")
        self.county = Dem(os.path.join(t, "dem-county-3dep13.npz"))
        self.wide = Dem(os.path.join(t, "dem-wide-3dep1as.npz"))
        self.fine = Dem1m(os.path.join(t, "dem-downtown-3dep1m.npz")) if use_1m else None

    def sample(self, lat, lng):
        import numpy as np
        lat = np.asarray(lat, dtype="float64")
        lng = np.asarray(lng, dtype="float64")
        out = self.wide.sample(lat, lng)
        inside = ((lat <= self.county.lat0) & (lat >= self.county.lat0 - self.county.dlat * (self.county.rows - 1)) &
                  (lng >= self.county.lng0) & (lng <= self.county.lng0 + self.county.dlng * (self.county.cols - 1)))
        if inside.any():
            out = np.where(inside, self.county.sample(lat, lng), out)
        if self.fine is not None:
            e = (lng - REF[1]) * K * COS_REF
            n = (lat - REF[0]) * K
            v, ok = self.fine.sample(e, n)
            if ok.any():
                out = np.where(ok, v, out)
        return out


def county_polygon():
    from shapely.geometry import shape
    from shapely.ops import unary_union
    d = load_geojson("county-boundary")
    return unary_union([shape(f["geometry"]) for f in d["features"]])


def write_bytes(path, data):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "wb") as fh:
        fh.write(data)
    os.replace(tmp, path)


def write_json(path, doc):
    write_bytes(path, json.dumps(doc, separators=(",", ":")).encode())
