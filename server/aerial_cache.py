"""Bounded, polite cache for VBMP aerial tiles (Virginia Base Mapping Program, VGIN public tile service).

Used by the server (fetch on demand) and by build/aerial.py (prefetch). Rules:
- at most RATE requests per second to the upstream, shared by all threads in this process;
- retries with backoff on network errors and 5xx; a 403 or 429 stops all upstream fetching for BLOCK_S seconds;
- every file lives under one cache root whose total size is capped (CAP_BYTES); when over the cap the least
  recently used files (by mtime, refreshed on read) are deleted down to 95 % of the cap.
Standard library only.
"""
import os
import threading
import time
import urllib.error
import urllib.request

UPSTREAM = ("https://vginmaps.vdem.virginia.gov/arcgis/rest/services/VBMP_Imagery/"
            "MostRecentImagery_WGS/MapServer/tile/{z}/{y}/{x}")
USER_AGENT = "county-sim/1 (public-data driving sim; polite tile cache)"


class AerialCache:
    def __init__(self, root, cap_bytes=8 * 1024 ** 3, rate=3.0, block_s=900, allow_fetch=True, max_z=18):
        self.root = root
        self.cap = int(cap_bytes)
        self.rate = float(rate)
        self.block_s = block_s
        self.allow_fetch = allow_fetch
        self.max_z = max_z
        self._lock = threading.Lock()
        self._next_slot = 0.0
        self.blocked_until = 0.0
        self.stats = {"hits": 0, "fetched": 0, "missing": 0, "errors": 0, "evicted": 0, "blocked": 0}
        os.makedirs(root, mode=0o700, exist_ok=True)
        self.total = self._scan()
        self._inflight = {}

    # ------------------------------------------------------------ bookkeeping
    def _scan(self):
        total = 0
        for dp, _dn, fn in os.walk(self.root):
            for f in fn:
                try:
                    total += os.stat(os.path.join(dp, f)).st_size
                except OSError:
                    pass
        return total

    def path(self, kind, z, x, y, ext):
        return os.path.join(self.root, kind, str(z), str(x), f"{y}.{ext}")

    def _account(self, delta):
        with self._lock:
            self.total += delta
            over = self.total > self.cap
        if over:
            self.evict()

    def evict(self):
        """Delete least-recently-used files until total <= 95 % of the cap."""
        files = []
        for dp, _dn, fn in os.walk(self.root):
            for f in fn:
                p = os.path.join(dp, f)
                try:
                    st = os.stat(p)
                except OSError:
                    continue
                files.append((st.st_mtime, st.st_size, p))
        files.sort()
        total = sum(f[1] for f in files)
        target = int(self.cap * 0.95)
        for _m, size, p in files:
            if total <= target:
                break
            try:
                os.remove(p)
                total -= size
                self.stats["evicted"] += 1
            except OSError:
                pass
        with self._lock:
            self.total = total

    def put(self, p, data):
        os.makedirs(os.path.dirname(p), mode=0o700, exist_ok=True)
        tmp = f"{p}.{threading.get_ident()}.tmp"
        with open(tmp, "wb") as fh:
            fh.write(data)
        old = os.path.getsize(p) if os.path.exists(p) else 0
        os.replace(tmp, p)
        self._account(len(data) - old)

    def touch(self, p):
        try:
            os.utime(p, None)
        except OSError:
            pass

    # ------------------------------------------------------------ upstream
    def _wait_slot(self):
        with self._lock:
            now = time.monotonic()
            slot = max(now, self._next_slot)
            self._next_slot = slot + 1.0 / self.rate
        d = slot - time.monotonic()
        if d > 0:
            time.sleep(d)

    def fetch_upstream(self, z, x, y, tries=4):
        """Return bytes, b"" for a tile that does not exist upstream, or None when blocked / failing."""
        if not self.allow_fetch or time.time() < self.blocked_until or z > self.max_z:
            if time.time() < self.blocked_until:
                self.stats["blocked"] += 1
            return None
        url = UPSTREAM.format(z=z, x=x, y=y)
        delay = 2.0
        for _ in range(tries):
            self._wait_slot()
            try:
                req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(req, timeout=30) as r:
                    data = r.read()
                    ctype = r.headers.get("Content-Type", "")
                if not ctype.startswith("image/"):
                    self.stats["errors"] += 1
                    return None
                self.stats["fetched"] += 1
                return data
            except urllib.error.HTTPError as e:
                if e.code in (403, 429):
                    self.blocked_until = time.time() + self.block_s
                    self.stats["blocked"] += 1
                    return None
                if e.code == 404:
                    self.stats["missing"] += 1
                    return b""
                self.stats["errors"] += 1
            except Exception:
                self.stats["errors"] += 1
            time.sleep(delay)
            delay *= 2
        return None

    def get(self, z, x, y):
        """Raw aerial tile bytes (JPEG or PNG) from cache or upstream; b"" = known empty; None = unavailable."""
        p = self.path("raw", z, x, y, "img")
        miss = p + ".none"
        if os.path.exists(p):
            self.touch(p)
            self.stats["hits"] += 1
            with open(p, "rb") as fh:
                return fh.read()
        if os.path.exists(miss):
            return b""
        # one fetch per key at a time
        with self._lock:
            ev = self._inflight.get(p)
            owner = ev is None
            if owner:
                ev = self._inflight[p] = threading.Event()
        if not owner:
            ev.wait(60)
            if os.path.exists(p):
                with open(p, "rb") as fh:
                    return fh.read()
            return b"" if os.path.exists(miss) else None
        try:
            data = self.fetch_upstream(z, x, y)
            if data:
                self.put(p, data)
            elif data == b"":
                self.put(miss, b"")
            return data
        finally:
            with self._lock:
                self._inflight.pop(p, None)
            ev.set()
