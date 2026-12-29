// Minimal PMTiles v3 reader (MIT, written for AvioWeave; no dependencies, no build step). Reads a whole archive
// that is already in memory (an ArrayBuffer fetched once and cached) and returns tiles by z/x/y.
// Spec: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md (directories are varint-encoded columns,
// gzip-compressed when internal_compression = 2; tile ids walk a Hilbert curve per zoom).

const COMPRESSION = { 0: 'unknown', 1: 'none', 2: 'gzip', 3: 'brotli', 4: 'zstd' };
export const TILE_TYPES = { 0: 'unknown', 1: 'mvt', 2: 'png', 3: 'jpeg', 4: 'webp', 5: 'avif', 6: 'mlt' };

// z/x/y -> PMTiles tile id (plain arithmetic, safe past 2^32: ids stay below 2^53 up to z26)
export function zxyToTileId(z, x, y) {
  let acc = (4 ** z - 1) / 3;
  for (let a = z - 1; a >= 0; a--) {
    const s = 2 ** a;            // s, x, y stay below 2^31, so 32-bit bit ops are exact (as in the reference code)
    const rx = s & x, ry = s & y;
    acc += ((3 * rx) ^ ry) * s;  // reference: ((3 * rx) ^ ry) << a, with rx, ry in {0, s}
    if (ry === 0) {
      if (rx !== 0) { x = s - 1 - x; y = s - 1 - y; }
      const t = x; x = y; y = t;
    }
  }
  return acc;
}

async function decompress(bytes, kind) {
  if (kind === 1 || kind === 0) return bytes;
  if (kind !== 2) throw new Error(`PMTiles compression ${COMPRESSION[kind]} not supported`);
  const out = new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')));
  return new Uint8Array(await out.arrayBuffer());
}

function varints(b) {
  let p = 0;
  return () => {
    let v = 0, mul = 1, byte;
    do { byte = b[p++]; v += (byte & 0x7f) * mul; mul *= 128; } while (byte & 0x80);
    return v;
  };
}

function parseDirectory(b) {
  const next = varints(b);
  const n = next();
  const ids = new Array(n), runs = new Array(n), lens = new Array(n), offs = new Array(n);
  let last = 0;
  for (let i = 0; i < n; i++) { last += next(); ids[i] = last; }
  for (let i = 0; i < n; i++) runs[i] = next();
  for (let i = 0; i < n; i++) lens[i] = next();
  for (let i = 0; i < n; i++) {
    const v = next();
    offs[i] = v === 0 && i > 0 ? offs[i - 1] + lens[i - 1] : v - 1;
  }
  return { ids, runs, lens, offs };
}

export function parseHeader(buf) {
  const b = new Uint8Array(buf, 0, 127), dv = new DataView(buf, 0, 127);
  if (String.fromCharCode(...b.subarray(0, 7)) !== 'PMTiles') throw new Error('not a PMTiles archive');
  if (b[7] !== 3) throw new Error(`PMTiles version ${b[7]} not supported`);
  const u64 = (o) => dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 2 ** 32;
  const i32 = (o) => dv.getInt32(o, true) / 1e7;
  return {
    rootOffset: u64(8), rootLength: u64(16), metadataOffset: u64(24), metadataLength: u64(32),
    leafOffset: u64(40), leafLength: u64(48), dataOffset: u64(56), dataLength: u64(64),
    addressed: u64(72), entries: u64(80), contents: u64(88), clustered: b[96] === 1,
    internalCompression: b[97], tileCompression: b[98], tileType: TILE_TYPES[b[99]] || 'unknown',
    minZoom: b[100], maxZoom: b[101], bounds: [i32(102), i32(106), i32(110), i32(114)],
  };
}

// Whole archive in memory -> { header, metadata, get(z, x, y) -> Uint8Array | null, has(z, x, y), tileCount }
export async function openArchive(buf) {
  const h = parseHeader(buf);
  const all = new Uint8Array(buf);
  const dir = async (off, len) => parseDirectory(await decompress(all.subarray(off, off + len), h.internalCompression));
  const meta = h.metadataLength
    ? JSON.parse(new TextDecoder().decode(await decompress(all.subarray(h.metadataOffset, h.metadataOffset + h.metadataLength), h.internalCompression)))
    : {};
  const tiles = new Map();   // tile id -> [offset, length] (run lengths expanded)
  const walk = async (d, depth) => {
    if (depth > 4) throw new Error('PMTiles directory too deep');
    for (let i = 0; i < d.ids.length; i++) {
      if (d.runs[i] === 0) await walk(await dir(h.leafOffset + d.offs[i], d.lens[i]), depth + 1);
      else for (let r = 0; r < d.runs[i]; r++) tiles.set(d.ids[i] + r, [d.offs[i], d.lens[i]]);
    }
  };
  await walk(await dir(h.rootOffset, h.rootLength), 0);
  if (h.tileCompression !== 1 && h.tileCompression !== 0) throw new Error('compressed tile payloads not supported');
  return {
    header: h, metadata: meta, tileCount: tiles.size,
    has: (z, x, y) => tiles.has(zxyToTileId(z, x, y)),
    get(z, x, y) {
      const e = tiles.get(zxyToTileId(z, x, y));
      return e ? all.subarray(h.dataOffset + e[0], h.dataOffset + e[0] + e[1]) : null;
    },
  };
}
