// PTile key math and the local metre frame. Matches build/common.py and the Street Atlas atlas/ptiles.py:
// Web Mercator z/x/y, 256 px, x east from 180 W, y south from the north edge. Local metres: equirectangular ENU from
// REF, E scaled by cos(REF.lat). World (three.js) axes: x = east, y = up (metres NAVD88), z = -north.

export const REF = { lat: 38.9176, lng: -78.1905 };
const EARTH_R = 6371008.8;
const K = (Math.PI / 180) * EARTH_R;
const COS_REF = Math.cos((REF.lat * Math.PI) / 180);

export function enu(lat, lng) {
  return [(lng - REF.lng) * K * COS_REF, (lat - REF.lat) * K];
}

export function fromEnu(e, n) {
  return [REF.lat + n / K, REF.lng + e / (K * COS_REF)];
}

export function latlngToTile(lat, lng, z) {
  const n = 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return [Math.floor(((lng + 180) / 360) * n), Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n)];
}

export function latlngToTileF(lat, lng, z) {
  const n = 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return [((lng + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

export function tileLat(y, z) {
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
}

export function tileLng(x, z) {
  return (x / 2 ** z) * 360 - 180;
}

// Tile rectangle in local metres: [e0, n0, e1, n1] (west, south, east, north)
export function tileBox(z, x, y) {
  const [e0, n1] = enu(tileLat(y, z), tileLng(x, z));
  const [e1, n0] = enu(tileLat(y + 1, z), tileLng(x + 1, z));
  return [e0, n0, e1, n1];
}

export function tileOfEnu(e, n, z) {
  const [lat, lng] = fromEnu(e, n);
  return latlngToTile(lat, lng, z);
}

export function key(z, x, y) {
  return `${z}/${x}/${y}`;
}

// coverage: {z: {y: [[x0, x1], ...]}} as written by build/manifest.py
export function makeCoverage(cov) {
  const sets = {};
  for (const [z, rows] of Object.entries(cov || {})) {
    const m = new Map();
    for (const [y, ranges] of Object.entries(rows)) m.set(+y, ranges);
    sets[+z] = m;
  }
  return {
    has(z, x, y) {
      const m = sets[z];
      if (!m) return false;
      const r = m.get(y);
      if (!r) return false;
      for (const [a, b] of r) if (x >= a && x <= b) return true;
      return false;
    },
    zooms: Object.keys(sets).map(Number).sort((a, b) => a - b),
    tilesAt(z) {
      const out = [];
      const m = sets[z];
      if (!m) return out;
      for (const [y, ranges] of m) for (const [a, b] of ranges) for (let x = a; x <= b; x++) out.push([x, y]);
      return out;
    },
  };
}

export function fmtDist(m) {
  const ft = m * 3.28084;
  if (Math.abs(m) >= 1000) return `${(m / 1000).toFixed(1)} km (${(m / 1609.344).toFixed(1)} mi)`;
  return `${Math.round(m)} m (${Math.round(ft).toLocaleString('en-US')} ft)`;
}

export function fmtLatLng(lat, lng) {
  return `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(5)}° ${lng >= 0 ? 'E' : 'W'}`;
}
