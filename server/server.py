#!/usr/bin/env python3
"""County Sim server: static client + PTile server + bounded aerial proxy cache. Python standard library (+ Pillow
for aerial texture mosaics, optional).

Environment (set in the service unit or a gitignored .env; nothing host-specific is committed):
  COUNTY_SIM_DATA        data dir (manifest.json, credits.json, routes/, tiles/<v>/, aerial-cache/, videos/)
  COUNTY_SIM_BIND        default 127.0.0.1
  COUNTY_SIM_PORT        default 8080
  COUNTY_SIM_OWNER       owner login; requests must carry Tailscale-User-Login equal to it (from a loopback peer)
  COUNTY_SIM_PUBLIC      "1" disables the owner check (all data is public; keep off until deliberately published)
  COUNTY_SIM_AERIAL_CAP_GB  hard cap of the aerial cache (default 8)
  COUNTY_SIM_AERIAL_FETCH   "0" disables upstream fetching (serve cache only)
"""
import io
import json
import mimetypes
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from aerial_cache import AerialCache  # noqa: E402

try:
    from PIL import Image
except Exception:   # pragma: no cover - Pillow optional
    Image = None

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
DATA = os.path.expanduser(os.environ.get("COUNTY_SIM_DATA", os.path.join(ROOT, "data")))
OWNER = os.environ.get("COUNTY_SIM_OWNER", "").strip()
PUBLIC = os.environ.get("COUNTY_SIM_PUBLIC", "0") == "1"
LOOPBACK = {"127.0.0.1", "::1", "::ffff:127.0.0.1"}
TILE_RE = re.compile(r"^/t/(v\d+)/(terrain|vec|bld|tree|flora|furn|wire|tall|brg|tex|aerial)/(\d{1,2})/(\d{1,7})/(\d{1,7})\.(bin|json|jpg)$")
IMMUTABLE = "public, max-age=31536000, immutable"
NO_STORE = "no-store, max-age=0"
AERIAL_MIN_Z, AERIAL_MAX_Z = 6, 18

_cache = None
_cache_lock = threading.Lock()


def cache():
    global _cache
    with _cache_lock:
        if _cache is None:
            _cache = AerialCache(os.path.join(DATA, "aerial-cache"),
                                 cap_bytes=float(os.environ.get("COUNTY_SIM_AERIAL_CAP_GB", "8")) * 1024 ** 3,
                                 rate=float(os.environ.get("COUNTY_SIM_AERIAL_RATE", "3")),
                                 allow_fetch=os.environ.get("COUNTY_SIM_AERIAL_FETCH", "1") != "0",
                                 max_z=AERIAL_MAX_Z)
        return _cache


def authorized(peer, headers):
    if PUBLIC:
        return True
    if peer not in LOOPBACK or not OWNER:
        return False
    return headers.get("Tailscale-User-Login", "").strip().lower() == OWNER.lower()


def to_jpeg(data):
    """Normalize an upstream tile (JPEG or PNG, maybe with alpha) to JPEG bytes."""
    if data[:3] == b"\xff\xd8\xff" or Image is None:
        return data
    im = Image.open(io.BytesIO(data)).convert("RGB")
    out = io.BytesIO()
    im.save(out, "JPEG", quality=85)
    return out.getvalue()


_placeholder = None


def placeholder():
    """A small flat land-coloured JPEG for places with no imagery (outside Virginia) or while upstream is unavailable."""
    global _placeholder
    if _placeholder is None:
        if Image is not None:
            out = io.BytesIO()
            Image.new("RGB", (256, 256), (92, 98, 74)).save(out, "JPEG", quality=70)
            _placeholder = out.getvalue()
        else:
            _placeholder = b""
    return _placeholder


EMPTY = object()   # known to have no imagery upstream


def aerial_tile(z, x, y):
    if not (AERIAL_MIN_Z <= z <= AERIAL_MAX_Z):
        return EMPTY
    b = cache().get(z, x, y)
    if b == b"":
        return EMPTY
    return to_jpeg(b) if b else None


def tex_tile(z, x, y):
    """512 px texture for terrain tile z/x/y: 2 x 2 aerial tiles at z+1 (or the tile itself, upsampled, past max)."""
    c = cache()
    p = c.path("tex", z, x, y, "jpg")
    if os.path.exists(p):
        c.touch(p)
        with open(p, "rb") as fh:
            return fh.read()
    if Image is None:
        return aerial_tile(min(z, AERIAL_MAX_Z), x, y)
    cz = z + 1
    if cz > AERIAL_MAX_Z:
        # deeper than the imagery: crop the ancestor at AERIAL_MAX_Z
        d = z - AERIAL_MAX_Z
        b = aerial_tile(AERIAL_MAX_Z, x >> d, y >> d)
        if b is EMPTY or b is None:
            return b
        im = Image.open(io.BytesIO(b)).convert("RGB")
        n = 1 << d
        s = 256 // n
        ox, oy = (x % n) * s, (y % n) * s
        im = im.crop((ox, oy, ox + s, oy + s)).resize((512, 512), Image.Resampling.BILINEAR)
    else:
        im = Image.new("RGB", (512, 512), (58, 74, 52))
        got = 0
        missing_upstream = 0
        for j in (0, 1):
            for i in (0, 1):
                b = cache().get(cz, 2 * x + i, 2 * y + j)
                if b:
                    try:
                        im.paste(Image.open(io.BytesIO(b)).convert("RGB"), (256 * i, 256 * j))
                        got += 1
                    except Exception:
                        pass
                elif b is None:
                    missing_upstream += 1
        if got == 0:
            return None if missing_upstream else EMPTY
        if missing_upstream:
            # incomplete (upstream refused or failed): serve it, but do not store, so it heals later
            out = io.BytesIO()
            im.save(out, "JPEG", quality=82)
            return out.getvalue()
    out = io.BytesIO()
    im.save(out, "JPEG", quality=82)
    data = out.getvalue()
    c.put(p, data)
    return data


class Handler(BaseHTTPRequestHandler):
    server_version = "county-sim/1"
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):   # no per-request logging (bounded disk)
        pass

    def send(self, code, body=b"", ctype="text/plain; charset=utf-8", cache_control=NO_STORE, extra=None, head=False):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache_control)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def do_HEAD(self):
        self.handle_req(head=True)

    def do_GET(self):
        self.handle_req(head=False)

    def handle_req(self, head):
        path = unquote(urlparse(self.path).path)
        peer = self.client_address[0]
        if path == "/healthz" and peer in LOOPBACK:
            return self.send(200, b"ok\n", head=head)
        if not authorized(peer, self.headers):
            return self.send(403, b"forbidden\n", head=head)
        try:
            m = TILE_RE.match(path)
            if m:
                return self.tile(m, head)
            if path in ("/data/manifest.json", "/data/credits.json"):
                return self.file(os.path.join(DATA, path.split("/")[-1]), NO_STORE, head)
            if path.startswith("/data/routes/") and re.match(r"^/data/routes/[a-z0-9-]+\.json$", path):
                return self.file(os.path.join(DATA, "routes", path.split("/")[-1]), NO_STORE, head)
            if path == "/api/stats":
                c = cache()
                body = json.dumps({"aerial_cache_bytes": c.total, "aerial_cap_bytes": c.cap, "stats": c.stats,
                                   "blocked_until": c.blocked_until}).encode()
                return self.send(200, body, "application/json", head=head)
            if path in ("/videos", "/videos/"):
                return self.video_index(head)
            if path.startswith("/videos/") and re.match(r"^/videos/[A-Za-z0-9._-]+\.(mp4|jpg|png|json)$", path):
                return self.file(os.path.join(DATA, "videos", path.split("/")[-1]), "private, max-age=300", head, ranged=True)
            return self.static(path, head)
        except BrokenPipeError:
            pass
        except Exception as e:  # pragma: no cover
            return self.send(500, f"error: {type(e).__name__}\n".encode(), head=head)

    def tile(self, m, head):
        ver, layer, z, x, y, ext = m.group(1), m.group(2), int(m.group(3)), int(m.group(4)), int(m.group(5)), m.group(6)
        if not (0 <= x < 2 ** z and 0 <= y < 2 ** z):
            return self.send(404, b"no tile\n", cache_control="public, max-age=3600", head=head)
        if layer in ("tex", "aerial"):
            data = tex_tile(z, x, y) if layer == "tex" else aerial_tile(z, x, y)
            if data is EMPTY:      # no imagery exists here (e.g. outside Virginia): flat land colour, cacheable
                return self.send(200, placeholder(), "image/jpeg", "public, max-age=86400", {"X-Placeholder": "empty"}, head)
            if data is None:       # upstream refused or failed: placeholder now, ask again later
                return self.send(200, placeholder(), "image/jpeg", NO_STORE, {"X-Placeholder": "retry"}, head)
            return self.send(200, data, "image/jpeg", IMMUTABLE, head=head)
        p = os.path.join(DATA, "tiles", ver, layer, str(z), str(x), f"{y}.{ext}")
        if not os.path.isfile(p):
            return self.send(404, b"no tile\n", cache_control="public, max-age=3600", head=head)
        ctype = "application/json" if ext == "json" else "application/octet-stream"
        with open(p, "rb") as fh:
            return self.send(200, fh.read(), ctype, IMMUTABLE, head=head)

    def file(self, p, cc, head, ranged=False):
        if not os.path.isfile(p):
            return self.send(404, b"not found\n", head=head)
        ctype = mimetypes.guess_type(p)[0] or "application/octet-stream"
        size = os.path.getsize(p)
        rng = self.headers.get("Range") if ranged else None
        if rng:
            mm = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
            if mm:
                a = int(mm.group(1)) if mm.group(1) else max(0, size - int(mm.group(2) or 0))
                b = int(mm.group(2)) if (mm.group(2) and mm.group(1)) else size - 1
                b = min(b, size - 1)
                if a <= b:
                    with open(p, "rb") as fh:
                        fh.seek(a)
                        body = fh.read(b - a + 1)
                    return self.send(206, body, ctype, cc, {"Content-Range": f"bytes {a}-{b}/{size}", "Accept-Ranges": "bytes"}, head)
        with open(p, "rb") as fh:
            return self.send(200, fh.read(), ctype, cc, {"Accept-Ranges": "bytes"} if ranged else None, head)

    def video_index(self, head):
        d = os.path.join(DATA, "videos")
        rows = []
        if os.path.isdir(d):
            for f in sorted(os.listdir(d)):
                if f.endswith(".mp4"):
                    meta = {}
                    mp = os.path.join(d, f[:-4] + ".json")
                    if os.path.exists(mp):
                        try:
                            meta = json.load(open(mp))
                        except Exception:
                            meta = {}
                    mb = os.path.getsize(os.path.join(d, f)) / 1e6
                    desc = meta.get("description", "")
                    rows.append(f'<section><h2>{f}</h2><video controls preload="metadata" src="/videos/{f}"></video>'
                                f'<p>{desc}</p><p class="m">{meta.get("summary", "")} &middot; {mb:.1f} MB &middot; '
                                f'<a href="/videos/{f}" download>download</a></p></section>')
        body = ("<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
                "<title>Warren County Drive &amp; Fly · videos</title><style>body{background:#0e1216;color:#e8ecef;font:16px/1.5 system-ui,sans-serif;"
                "max-width:1000px;margin:0 auto;padding:16px}a{color:#8cc8ff}video{width:100%;background:#000;border-radius:8px}"
                "section{margin:24px 0}.m{color:#aab4bd}</style><p><a href='/'>&larr; back to the sim</a></p><h1>Demo videos</h1>"
                + ("".join(rows) or "<p>No videos yet.</p>") + "</html>").encode()
        return self.send(200, body, "text/html; charset=utf-8", head=head)

    def static(self, path, head):
        if path == "/":
            path = "/index.html"
        p = os.path.realpath(os.path.join(WEB, path.lstrip("/")))
        if not p.startswith(os.path.realpath(WEB) + os.sep) or not os.path.isfile(p):
            return self.send(404, b"not found\n", head=head)
        ctype = mimetypes.guess_type(p)[0] or "application/octet-stream"
        if p.endswith(".js"):
            ctype = "text/javascript; charset=utf-8"
        with open(p, "rb") as fh:
            return self.send(200, fh.read(), ctype, NO_STORE, head=head)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64


def main():
    bind = os.environ.get("COUNTY_SIM_BIND", "127.0.0.1")
    port = int(os.environ.get("COUNTY_SIM_PORT", "8080"))
    srv = Server((bind, port), Handler)
    print(f"county-sim on http://{bind}:{srv.server_address[1]}/ data={DATA}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
