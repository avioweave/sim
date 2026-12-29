// Gas canopies vs the building layer: footprint matching (web/js/gasmath.js), the generated selection in
// web/js/gasdata.js against the real bld tiles (when the data dir is present), and web/js/gas.js day/night state with
// a stub app.   node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });

const G = await import(new URL('web/js/gasmath.js', ROOT).href);
const { GAS_CANOPIES, GAS_BLD_VERSION } = await import(new URL('web/js/gasdata.js', ROOT).href);
// public export: canopies traced from VGIN footprints (held) and the bld fingerprints were removed
const NO_FP = !GAS_CANOPIES.some((r) => r[8] && r[8].how === 'footprint') && 'public export: footprint canopies are not shipped';

const sq = (e, n, s) => [e, n, e + s, n, e + s, n + s, e, n + s];
const fp = (flat) => G.fingerprint(flat).map((v, i) => (i < 2 ? Math.round(v * 100) / 100 : v));
const rec = (osm, spec) => [0, 0, 20, 12, 0, 0, 'x', osm, spec];

test('hide empties the canopy footprint in place; every other index and footprint is unchanged', () => {
  const store = sq(0, 0, 15), canopy = sq(30, 0, 12), shed = sq(100, 100, 5);
  const items = [[150, 6, 1, store], [150, 6.5, 1, canopy], [151, 3, 1, shed]];
  const idx = G.editIndex([rec('w1', { c: [], hide: [fp(canopy)], cut: [] })]);
  const hits = [];
  const out = G.applyEdits(items, idx, hits);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], items[0]); assert.deepEqual(out[2], items[2]);
  assert.deepEqual(out[1], [150, 6.5, 1, []]);
  assert.deepEqual(items[1][3], canopy, 'input not mutated');
  assert.deepEqual(hits.map((h) => [h.station, h.kind]), [['w1', 'hide']]);
});

test('no match: null (the bld layer builds the tile as before); vertex count and 6 cm tolerance', () => {
  const canopy = sq(30, 0, 12);
  const idx = G.editIndex([rec('w1', { c: [], hide: [fp(canopy)], cut: [] })]);
  assert.equal(G.applyEdits([[1, 2, 1, sq(30.2, 0, 12)]], idx), null);                  // moved 20 cm
  assert.ok(G.applyEdits([[1, 2, 1, sq(30.04, 0, 12)]], idx));                           // 4 cm: same footprint
  assert.equal(G.applyEdits([[1, 2, 1, [...canopy, 36, 6]]], idx), null);               // another shape
  assert.equal(G.applyEdits([[1, 2, 1, canopy]], G.editIndex([rec('w2', null)])), null);
});

test('cut redraws a merged store footprint as the part outside the canopy, extra pieces appended', () => {
  const merged = [0, 0, 40, 0, 40, 20, 0, 20];
  const left = [0, 0, 15, 0, 15, 20, 0, 20], right = [35, 0, 40, 0, 40, 20, 35, 20];
  const idx = G.editIndex([rec('w1', { c: [], hide: [], cut: [[fp(merged), [left, right]]] })]);
  const out = G.applyEdits([[150, 5, 1, sq(-50, 0, 5)], [150, 8, 1, merged]], idx);
  assert.equal(out.length, 3);
  assert.deepEqual(out[1].slice(0, 3), [150, 8, 1]);
  assert.deepEqual(out[1][3].slice(0, 2), [0, 0], 'ring starts at the vertex nearest the old first vertex');
  assert.deepEqual(out[2], [150, 8, 1, right]);
});

test('rotateTo and pointInRing', () => {
  assert.deepEqual(G.rotateTo([0, 0, 10, 0, 10, 10, 0, 10], 9, 9), [10, 10, 0, 10, 0, 0, 10, 0]);
  assert.ok(G.pointInRing(5, 5, sq(0, 0, 10))); assert.ok(!G.pointInRing(15, 5, sq(0, 0, 10)));
});

test('gasdata: canopy specs are well formed', () => {
  let n = 0;
  for (const r of GAS_CANOPIES) {
    assert.equal(r.length, 9);
    const sp = r[8];
    if (!sp) continue;
    n++;
    assert.ok(['footprint', 'osm-roof', 'overture-roof'].includes(sp.how), sp.how);
    for (const [flat, base, top, bot, real, posts] of sp.c) {
      assert.ok(flat.length >= 6 && flat.length % 2 === 0);
      assert.ok(base === null || Number.isFinite(base));
      assert.ok(top - bot >= 0.5 - 1e-9, `${r[7]} top ${top} bottom ${bot}`);
      if (!real) { assert.equal(top, 5.9); assert.equal(bot, 5.0); }
      assert.ok(bot > 1.5, `${r[7]} bottom ${bot}`);
      assert.ok(posts.length >= 2);
      for (let k = 0; k < posts.length; k += 2) assert.ok(G.pointInRing(posts[k], posts[k + 1], flat), `${r[7]} post outside`);
    }
  }
  assert.ok(n >= (NO_FP ? 1 : 20), `${n} footprint canopies`);
});

// the selection against the tiles it was made from: each hidden/cut fingerprint is found exactly once
const DATA = process.env.COUNTY_SIM_DATA || new URL('../../data', import.meta.url).pathname;
const BLD = path.join(DATA, 'tiles', GAS_BLD_VERSION, 'bld', '15');
test('gasdata: every listed footprint matches exactly one building in the bld tiles', { skip: !fs.existsSync(BLD) && 'no data dir' }, () => {
  const idx = G.editIndex(GAS_CANOPIES);
  const seen = new Map();
  for (const x of fs.readdirSync(BLD)) for (const f of fs.readdirSync(path.join(BLD, x))) {
    const items = JSON.parse(fs.readFileSync(path.join(BLD, x, f))).b;
    const hits = [];
    if (G.applyEdits(items, idx, hits)) for (const h of hits) seen.set(h.fp, (seen.get(h.fp) || 0) + 1);
  }
  const want = GAS_CANOPIES.flatMap((r) => (r[8] ? [...r[8].hide, ...r[8].cut.map((c) => c[0])] : []));
  assert.equal(idx.count, want.length);
  for (const f of want) assert.equal(seen.get(f), 1, `fingerprint ${f} matched ${seen.get(f) || 0} times`);
});

// ---------------------------------------------------------------- gas.js with a stub app
function stubCanvas() {
  const ctx = { createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {}, fillRect() {},
    createRadialGradient: () => ({ addColorStop() {} }) };
  return { width: 0, height: 0, getContext: () => ctx };
}
globalThis.document = { createElement: () => stubCanvas() };
const { GasCanopies } = await import(new URL('web/js/gas.js', ROOT).href);

function app(ground = 160) {
  return {
    night: false, settings: { objects: true }, clock: 0, camAgl: 50,
    terrain: { drawVersion: 1, exag: 1, href: 150, height: () => ground, drawnHeight: () => ground },
    renderer: { domElement: { height: 720 } }, camera: { fov: 60 },
  };
}

test('gas.js: canopies drawn by day (unlit), lamps only at night', () => {
  const a = app(), g = new GasCanopies(a);
  g.update(0, 0);
  assert.equal(g.group.visible, true);
  for (const m of [g.roof, g.posts, g.fpRoof]) assert.equal(m.visible, true, m.name);
  for (const m of [g.under, g.pool, g.glow, g.fpUnder]) assert.equal(m.visible, false, m.name);
  assert.equal(g.mat.roof.emissive.getHex(), 0);
  assert.ok(g.fpRoof.geometry.attributes.position.count > 100);
  a.night = true; a.clock = 10; g.update(0, 0);
  for (const m of [g.under, g.pool, g.glow, g.fpUnder]) assert.equal(m.visible, true, m.name);
  assert.ok(g.mat.roof.emissive.getHex() > 0);
  a.settings.objects = false; g.update(0, 0);
  assert.equal(g.group.visible, false);
});

test('gas.js: footprint canopy heights: real keeps its top, estimated is the 5-5.9 m slab; posts reach the bottom', { skip: NO_FP }, () => {
  const a = app(), g = new GasCanopies(a);
  g.update(0, 0);
  const pos = g.fpRoof.geometry.attributes.position;
  const ys = new Set();
  for (let i = 0; i < pos.count; i++) ys.add(Math.round(pos.getY(i) * 100) / 100);
  for (const s of g.stations) if (s.fp) for (const c of s.fp.c) {
    const b = c[1] ?? 160;
    assert.ok(ys.has(Math.round((b + c[2]) * 100) / 100), `${s.osm} top`);
    assert.ok(ys.has(Math.round((b + c[3]) * 100) / 100), `${s.osm} bottom`);
  }
  // footprint stations have no generic roof box
  const M = new (g.roof.instanceMatrix.array.constructor)(16);
  g.stations.forEach((s, i) => { if (s.fp) { for (let k = 0; k < 16; k++) M[k] = g.roof.instanceMatrix.array[16 * i + k]; assert.equal(M[0] + M[5] + M[10], 0, s.osm); } });
  assert.equal(g.posts.count, g.nPosts + g.fpPostList.length);
  const list = g.list();
  assert.ok(list.some((s) => s.height === 'real') && list.some((s) => s.height === 'estimated') && list.some((s) => s.outline === 'guessed'));
});

test('gas.js: the bld hook drops listed canopy blocks and leaves other tiles alone', { skip: NO_FP }, () => {
  const sp = GAS_CANOPIES.find((r) => r[8] && r[8].hide.length)[8];
  const flatFor = (f) => { // a square whose vertex mean is the fingerprint
    const [e, n] = f; const h = 2; return f[2] === 4 ? [e - h, n - h, e + h, n - h, e + h, n + h, e - h, n + h] : null; };
  const f4 = GAS_CANOPIES.flatMap((r) => (r[8] ? r[8].hide : [])).find((f) => f[2] === 4);
  const bld = { build: (t) => t.data.b, dispose() {} };
  const a = app(); a.bld = bld;
  const g = new GasCanopies(a);
  const items = [[150, 5, 1, [0, 0, 1, 0, 1, 1]], [150, 6.5, 1, flatFor(f4)]];
  const out = bld.build({ k: 'bld:15/1/2', data: { b: items } }, {});
  assert.equal(out.length, 2); assert.deepEqual(out[0], items[0]); assert.deepEqual(out[1][3], []);
  assert.equal(bld.build({ k: 'bld:15/1/3', data: { b: [items[0]] } }, {})[0], items[0]);
  assert.equal(g.stats.hiddenBlocks, 1, 'stats kept current without list()');
  bld.dispose({ k: 'bld:15/1/2' }); assert.equal(g.stats.hiddenBlocks, 0);
});
