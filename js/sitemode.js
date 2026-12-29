// Site mode: the same client runs behind the Python server (owner's live sim: aerial textures, minimap, /api/stats)
// or from plain static files (GitHub Pages demo under a sub-path, e.g. https://lewismoten.github.io/avioweave-sim/).
// Static mode is picked by detection, not a fork: a manifest written for static hosting says `static: true` and has
// no `tex` / `aerial` layers; `?static=1` / `?static=0` overrides it for tests. Pure functions, no DOM (node-tested in
// tests/js/sitemode.test.mjs).

// Directory of the page, always with a trailing slash, never with query or hash: '/avioweave-sim/' on Pages,
// '/' on the live server. Every data and tile URL is BASE + a relative path, so the site works under any sub-path.
export function baseUrl(href) {
  return new URL('.', href).pathname.replace(/\/$/, '') + '/';
}

// Fill a manifest URL template ('t/v7/terrain/{z}/{x}/{y}.bin') under the base. Leading slashes on the template are
// dropped (an absolute '/t/...' would escape the sub-path).
export function tileUrl(base, tmpl, z, x, y) {
  const b = base.endsWith('/') ? base : base + '/';
  return b + String(tmpl).replace(/^\/+/, '').replace('{z}', z).replace('{x}', x).replace('{y}', y);
}

export function isStatic(manifest, search = '') {
  const q = new URLSearchParams(search).get('static');
  if (q === '1') return true;
  if (q === '0') return false;
  return !!(manifest && (manifest.static || !manifest.layers?.tex));
}

// Server-only features and why they are off in static mode (shown in the debug overlay and docs).
export const STATIC_DISABLED = {
  aerial: 'no aerial imagery: terrain is shaded from height and slope, no minimap',
  stats: 'no server: no aerial cache stats',
  videos: 'no demo video page',
};

const lin = (c) => Math.pow(c, 2.2);
const mix = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Placeholder ground colour without aerial imagery, from height (m) and slope (rise/run): valley fields and pasture,
// forested ridges above ~330 m, bare rock and scree on steep slopes, a little position noise so it is not flat.
// Returns linear RGB (vertex colours). Until the material layer (NAIP) arrives.
export function groundColor(h, slope, e = 0, n = 0) {
  const field = [0.47, 0.52, 0.31], pasture = [0.40, 0.48, 0.27], forest = [0.20, 0.29, 0.16], rock = [0.43, 0.40, 0.35];
  const nz = Math.sin(Math.floor(e / 90) * 12.9898 + Math.floor(n / 90) * 78.233) * 43758.5453;
  const r = nz - Math.floor(nz);                       // 0..1, constant over ~90 m cells
  const low = r < 0.45 ? field : pasture;
  const f = Math.min(1, sstep(300, 420, h) + sstep(0.18, 0.4, slope) * 0.8);   // woods on ridges and valley slopes
  const k = sstep(0.75, 1.3, slope);                   // rock on cliffs
  const v = 0.93 + r * 0.14;
  return [0, 1, 2].map((i) => lin(mix(mix(low[i], forest[i], f), rock[i], k) * v));
}
