// Camping for Hunger tree clearing (no browser):  node --test tests/js/camping-for-hunger-trees.test.mjs
// The flora layer put a 28.75 m tree on row B's painted island (e 322.7, n -768.5, bare asphalt on the 2022 ortho)
// whose crown covered the bus front and door. While the setup is shown, CFH_CLEAR keeps every generic tree and gap
// filler out of the setup's footprint plus 8 m (the landmarks' TreeLayer.clear mechanism).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
globalThis.location ??= { href: 'http://localhost/', search: '', hash: '' };
globalThis.window ??= {};             // RingLayer.tryBuild logs builds over 200 ms to window.__slow (busy box)

const { CFH_SITE, CFH_CLEAR, CFH_FOOTPRINT, CFH_CLEAR_MARGIN, cfhAt } = await import(new URL('web/js/events/camping-for-hunger-site.js', ROOT).href);
const { inClearing, clearingBox } = await import(new URL('web/js/trees/clearing.js', ROOT).href);
const { FloraLayer } = await import(new URL('web/js/trees/forest.js', ROOT).href);
const { CampingForHunger } = await import(new URL('web/js/events/camping-for-hunger.js', ROOT).href);
const { tileLat, tileLng, enu, fromEnu, latlngToTile } = await import(new URL('web/js/geo.js', ROOT).href);

const TREE = { e: 322.7, n: -768.5 };   // the flora record over the bus (tiles v7 flora 15/9267/12533)
const pts = (S) => [S.bus, S.door, S.canopy, S.pallet, S.tower, S.pool, ...S.tables.map(([e, n]) => ({ e, n })), ...S.boxes.map(([e, n]) => ({ e, n }))];

test('clearing shapes: circles as before, rectangles turned with their forward direction', () => {
  assert.ok(inClearing([{ e: 0, n: 0, r: 5 }], 3, 3) && !inClearing([{ e: 0, n: 0, r: 5 }], 4, 4));
  const s = Math.SQRT1_2, k = { e: 0, n: 0, f: [s, s], hl: 10, hw: 2 };   // 20 x 4 m, long axis north-east
  assert.ok(inClearing([k], 6, 6) && !inClearing([k], 6, -6) && !inClearing([k], 8, 8));
  assert.ok(!inClearing(null, 0, 0) && !inClearing([], 0, 0));
  const [e0, n0, e1, n1] = clearingBox(k);
  assert.ok(Math.abs(e1 - 12 * s) < 1e-9 && Math.abs(e0 + 12 * s) < 1e-9 && n1 > 0 && n0 < 0);
});

test('CFH_CLEAR covers the bus, canopy, tables, light tower and pallet plus the margin, and the tree over the bus', () => {
  assert.equal(CFH_CLEAR_MARGIN, 8);
  for (const p of pts(CFH_SITE)) assert.ok(inClearing([CFH_CLEAR], p.e, p.n), JSON.stringify(p));
  // every point of the footprint grown by just under 8 m is inside; just over 8 m beyond each side is outside
  const { f, r } = CFH_FOOTPRINT;
  for (const [ff, rr] of [[f[0] - 7.9, r[0] - 7.9], [f[1] + 7.9, r[1] + 7.9], [f[0] - 7.9, r[1] + 7.9], [f[1] + 7.9, r[0] - 7.9]]) {
    const [e, n] = cfhAt(ff, rr); assert.ok(inClearing([CFH_CLEAR], e, n), `${ff}, ${rr}`);
  }
  for (const [ff, rr] of [[f[0] - 8.5, 0], [f[1] + 8.5, 0], [0, r[0] - 8.5], [0, r[1] + 8.5]]) {
    const [e, n] = cfhAt(ff, rr); assert.ok(!inClearing([CFH_CLEAR], e, n), `${ff}, ${rr}`);
  }
  assert.ok(f[0] <= -10.5 && f[1] >= 8.4 && r[0] <= -1.2 && r[1] >= 7.5, JSON.stringify(CFH_FOOTPRINT));
  assert.ok(inClearing([CFH_CLEAR], TREE.e, TREE.n), 'the 28.75 m tree on row B\'s island');
});

// a synthetic flora tile on the real z15 tile under the bus: the tree over the bus plus a 6 m grid of trees across the
// whole tile, so gap fillers (midpoints between nearest neighbours) land in the footprint too
function siteTile() {
  const [lat, lng] = fromEnu(CFH_SITE.bus.e, CFH_SITE.bus.n);
  const [x, y] = latlngToTile(lat, lng, 15), z = 15, REC = 12;
  const [e0, n0] = enu(tileLat(y, z), tileLng(x, z)), [e1, n1] = enu(tileLat(y + 1, z), tileLng(x + 1, z));
  const recs = [TREE];
  for (let e = Math.min(e0, e1) + 3; e < Math.max(e0, e1); e += 6) for (let n = Math.min(n0, n1) + 3; n < Math.max(n0, n1); n += 6) recs.push({ e, n });
  const buf = new ArrayBuffer(recs.length * REC), dv = new DataView(buf);
  recs.forEach((p, i) => {
    const o = i * REC;
    dv.setUint16(o, Math.round((p.e - e0) / (e1 - e0) * 65536), true); dv.setUint16(o + 2, Math.round((p.n - n0) / (n1 - n0) * 65536), true);
    dv.setInt16(o + 4, 1830, true); dv.setUint8(o + 6, i ? 80 : 115); dv.setUint8(o + 7, i ? 40 : 137); dv.setUint16(o + 10, 0, true);
  });
  return { z, x, y, k: `${z}/${x}/${y}`, data: buf, state: 'loaded' };
}
const inside = (layer) => {
  let n = 0, fillers = 0, tree = 0;
  for (const t of layer.tiles.values()) for (let i = 0; i < t.trees.n; i++) {
    if (!inClearing([CFH_CLEAR], t.trees.e[i], t.trees.nn[i])) continue;
    n++; if (t.trees.fl[i] & 128) fillers++;
    if (Math.hypot(t.trees.e[i] - TREE.e, t.trees.nn[i] - TREE.n) < 0.3) tree++;
  }
  return { n, fillers, tree };
};

test('shown setup: 0 flora trees and 0 gap fillers in the footprint; hidden: they come back', () => {
  const layer = new FloraLayer({ layers: { flora: { url: 't/v7/flora/{z}/{x}/{y}.bin', zooms: [15] } } }, { base: '/' }, { fill: true, dirty: false });
  const t = siteTile();
  layer.tiles.set(t.k, t);
  layer.ctx = {};                       // RingLayer.update keeps the last build context
  layer.tryBuild(t, layer.ctx);
  const before = inside(layer);
  assert.ok(before.tree === 1 && before.n > 20 && before.fillers > 5, JSON.stringify(before));
  const scene = new Set();
  const app = { trees: layer, noLabel: true, scene: { add: (o) => scene.add(o), remove: (o) => scene.delete(o) },
    terrain: { height: () => 183, drawnHeight: () => 183, dataZAt: () => 18 }, settings: {}, simDate: { iso: () => '2026-11-19', y: 2026, m: 11, d: 19 } };
  const ev = new CampingForHunger(app);
  ev.show(true);
  assert.ok(scene.size === 1 && layer.clear.includes(CFH_CLEAR));
  assert.deepEqual(inside(layer), { n: 0, fillers: 0, tree: 0 });
  assert.deepEqual(ev.treesInClearing(), { n: 0, fillers: 0 });
  const kept = t.trees.n;
  assert.ok(kept > 1000, `trees kept outside the clearing: ${kept}`);
  ev.show(true);                        // no double push
  assert.equal(layer.clear.filter((k) => k === CFH_CLEAR).length, 1);
  ev.show(false);
  assert.ok(!layer.clear.includes(CFH_CLEAR));
  assert.deepEqual(inside(layer), before);
  // a tile that arrives while the setup is shown is built without them
  ev.show(true);
  const t2 = siteTile(); layer.tiles.set(t2.k, t2); layer.tryBuild(t2, layer.ctx);
  assert.deepEqual(inside(layer), { n: 0, fillers: 0, tree: 0 });
});
