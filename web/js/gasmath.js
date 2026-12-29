// Gas canopies vs the building layer (pure logic, no three.js; unit-tested in tests/js/gasmath.test.mjs).
// build/gas_canopies.py lists, per station, the bld footprints that are really the canopy (hide) and store footprints
// merged with the canopy (cut: redrawn as the part outside the canopy). Footprints are found by fingerprint (vertex
// mean to 0.01 m + vertex count), not by tile index, so a rebuilt tile with the same footprints still matches and a
// changed footprint is simply left alone. Every remaining building keeps its index in the tile (colours hash from it).

const TOL = 0.06;

export function fingerprint(flat) {
  const n = flat.length / 2;
  let e = 0, m = 0;
  for (let i = 0; i < n; i++) { e += flat[2 * i]; m += flat[2 * i + 1]; }
  return [e / n, m / n, n];
}

const cell = (e, n) => Math.floor(e) + ',' + Math.floor(n);

// edits index from the GAS_CANOPIES records: Map(cell -> [{fp, kind: 'hide'|'cut', rings, station}])
export function editIndex(records) {
  const idx = new Map();
  let count = 0;
  const add = (fp, kind, rings, station) => {
    for (const de of [-TOL, TOL]) for (const dn of [-TOL, TOL]) {
      const k = cell(fp[0] + de, fp[1] + dn);
      let a = idx.get(k);
      if (!a) idx.set(k, (a = []));
      if (!a.some((x) => x.fp === fp)) a.push({ fp, kind, rings, station });
    }
    count++;
  };
  for (const r of records) {
    const sp = r[8];
    if (!sp) continue;
    for (const fp of sp.hide || []) add(fp, 'hide', null, r[7]);
    for (const [fp, rings] of sp.cut || []) add(fp, 'cut', rings, r[7]);
  }
  idx.count = count;
  return idx;
}

export function findEdit(idx, flat) {
  if (!idx.size || flat.length < 6) return null;
  const [e, n, nv] = fingerprint(flat);
  const a = idx.get(cell(e, n));
  if (!a) return null;
  return a.find((x) => x.fp[2] === nv && Math.abs(x.fp[0] - e) <= TOL && Math.abs(x.fp[1] - n) <= TOL) || null;
}

// start a ring at the vertex nearest (e0, n0) (keeps a cut building's colour hash close to the original's)
export function rotateTo(flat, e0, n0) {
  const n = flat.length / 2;
  let best = 0, bd = Infinity;
  for (let i = 0; i < n; i++) {
    const d = (flat[2 * i] - e0) ** 2 + (flat[2 * i + 1] - n0) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return flat.slice(2 * best).concat(flat.slice(0, 2 * best));
}

// bld tile items -> items with canopy footprints emptied (same index, nothing drawn) and merged store footprints
// cut back to the part outside the canopy (extra pieces appended at the end). Returns null when nothing matched.
export function applyEdits(items, idx, hits) {
  let out = null;
  const extra = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const ed = findEdit(idx, it[3]);
    if (!ed) continue;
    if (!out) out = items.slice();
    if (ed.kind === 'hide') out[i] = [it[0], it[1], it[2], []];
    else {
      const [first, ...rest] = ed.rings;
      out[i] = [it[0], it[1], it[2], rotateTo(first, it[3][0], it[3][1])];
      for (const r of rest) extra.push([it[0], it[1], it[2], r]);
    }
    if (hits) hits.push({ station: ed.station, kind: ed.kind, fp: ed.fp });
  }
  if (out && extra.length) out.push(...extra);
  return out;
}

export function pointInRing(e, n, flat) {
  let c = false;
  const m = flat.length / 2;
  for (let i = 0, j = m - 1; i < m; j = i++) {
    const xi = flat[2 * i], yi = flat[2 * i + 1], xj = flat[2 * j], yj = flat[2 * j + 1];
    if ((yi > n) !== (yj > n) && e < xi + ((n - yi) * (xj - xi)) / (yj - yi)) c = !c;
  }
  return c;
}
