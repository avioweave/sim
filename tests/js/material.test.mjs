// node --test tests/js/ : material ground (web/js/material.js, ground.js, pmtiles-lite.js). Cells are addressed by
// coordinates, a cell archive (PMTiles) loads, a class tile decodes to exact class ids (all PNG row filters) and each
// id maps to the right shader class. Fixture: tests/js/fixtures/material/maps (one z11 cell holding one 8 x 8 px
// z15 tile at downtown Front Royal; expected.json has its ids; written with the pmtiles Python writer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const THREE_URL = new URL('../../web/vendor/three/three.module.js', import.meta.url).href;
registerHooks({
  resolve(spec, ctx, next) { return spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx); },
});
globalThis.location ??= { search: '', href: 'http://localhost/' };
const M = await import('../../web/js/material.js');
const G = await import('../../web/js/ground.js');
const PM = await import('../../web/js/pmtiles-lite.js');
const { latlngToTile, tileBox, enu } = await import('../../web/js/geo.js');

const FIX = new URL('./fixtures/material/', import.meta.url);
const requested = [];
const fixFetch = async (u) => {
  const p = new URL(u).pathname.replace(/^.*fixtures\/material\//, '');
  requested.push(p);
  try { return new Response(readFileSync(new URL(p, FIX)), { status: 200 }); } catch { return new Response('', { status: 404 }); }
};
const BASE = 'http://localhost/fixtures/material/maps/';
const expected = JSON.parse(readFileSync(new URL('expected.json', FIX))).ids;
const CELL = 'cells/z11/579/783/material.pmtiles';
const archiveBuf = () => { const b = readFileSync(new URL('maps/' + CELL, FIX)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };

test('cell URLs come from coordinates alone', () => {
  const [x15, y15] = latlngToTile(38.9176, -78.1905, 15);
  assert.equal(M.cellPath(15, x15, y15), CELL);
  assert.equal(M.cellPath(17, x15 * 4 + 3, y15 * 4), CELL);
  assert.equal(M.cellPath(9, x15 >> 6, y15 >> 6), `cells/z7/${x15 >> 8}/${y15 >> 8}/material.pmtiles`);
  assert.equal(M.cellPath(6, 0, 0), null);
  const c = M.candidates(16, x15 * 2, y15 * 2);
  assert.deepEqual(c.map((k) => k.z), [16, 15, 14, 13, 12, 11, 10, 9, 8, 7]);
  assert.equal(c[1].path, CELL);
  assert.ok(c.at(-1).path.startsWith('cells/z7/'));
});

test('prefetch: the cell under the camera, the overview, and cells ahead along the direction of travel', () => {
  const still = M.prefetchCells(0, 0, 0, 0, 2);
  assert.deepEqual(still.sort(), [CELL, `cells/z7/36/48/material.pmtiles`].sort());
  const east = M.prefetchCells(10000, 0, 60, 0, 600);   // plane 2.5 km short of the cell edge, heading east at 60 m/s
  const xs = east.filter((p) => p.startsWith('cells/z11/')).map((p) => +p.split('/')[2]);
  assert.ok(Math.max(...xs) > 579, 'a cell east of the camera is prefetched');
  assert.ok(Math.min(...xs) >= 579, 'nothing behind');
});

test('pmtiles-lite reads the archive; tile ids match the reference (Hilbert) numbering', async () => {
  assert.equal(PM.zxyToTileId(0, 0, 0), 0);
  assert.equal(PM.zxyToTileId(1, 0, 0), 1);
  assert.equal(PM.zxyToTileId(1, 0, 1), 2);
  assert.equal(PM.zxyToTileId(1, 1, 1), 3);
  assert.equal(PM.zxyToTileId(1, 1, 0), 4);
  const a = await PM.openArchive(archiveBuf());
  assert.equal(a.header.tileType, 'png');
  assert.equal(a.metadata.layer, 'material');
  assert.equal(a.tileCount, 1);
  assert.ok(a.has(15, 9266, 12532));
  assert.ok(!a.has(15, 9267, 12532));
});

test('decodeIndexedPng: exact palette indices through filters 0-4, nodata 255 kept', async () => {
  const a = await PM.openArchive(archiveBuf());
  const png = await M.decodeIndexedPng(a.get(15, 9266, 12532));
  assert.equal(png.width, 8); assert.equal(png.height, 8);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) assert.equal(png.data[y * 8 + x], expected[y][x], `pixel ${x},${y}`);
});

test('legend maps every class id to the right shader class', () => {
  const legend = JSON.parse(readFileSync(new URL('legend.json', FIX)));
  for (const T of [M.legendTable(legend), M.legendTable(M.DEFAULT_LEGEND)]) {
    const want = { 0: 'forest_floor', 1: 'grass', 2: 'canopy', 3: 'rows', 4: 'soil', 5: 'water', 6: 'asphalt', 7: 'asphalt', 8: 'concrete', 9: 'concrete', 10: 'concrete', 11: 'gravel' };
    for (const [id, recipe] of Object.entries(want)) assert.equal(T.recipe[id], M.RECIPES[recipe], `class ${id}`);
    assert.equal(M.classKey(T, 6), 'asphalt_road');
    assert.equal(M.classKey(T, 255), 'nodata');
    assert.equal(M.classKey(T, 12), 'nodata');
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    assert.ok(lum(T.color[6]) < lum(T.color[8]), 'asphalt darker than concrete');
    assert.ok(T.color[1][1] > T.color[1][0] && T.color[2][1] > T.color[2][0], 'grass and forest are green');
    assert.ok(lum(T.color[2]) < lum(T.color[1]), 'forest darker than grass');
  }
  assert.deepEqual(M.legendTable(legend).color, M.legendTable(M.DEFAULT_LEGEND).color, 'built-in legend = archive legend');
});

async function loadedMap(opts) {
  const map = await M.MaterialMap.load(BASE, { fetch: fixFetch, cacheName: null, ...opts });
  const [x15, y15] = latlngToTile(38.9176, -78.1905, 15);
  for (let i = 0; i < 100; i++) {
    const e = map.classFor(17, x15 * 4 + 1, y15 * 4 + 2);
    map.pump();
    if (e) return { map, e, x15, y15 };
    await new Promise((r) => setTimeout(r, 5));
  }
  return { map, e: null, x15, y15 };
}

test('with index.json: only existing cells are fetched; a class pixel at a point maps to its class', async () => {
  requested.length = 0;
  const { map, e, x15, y15 } = await loadedMap();
  assert.ok(map.index, 'index loaded');
  assert.ok(e && e.z === 15 && e.state === 'ready', 'z17 terrain tile falls back to the z15 tile (missing tile = parent)');
  assert.deepEqual(e.size, [8, 8]);
  assert.ok(requested.every((p) => p === 'maps/index.json' || p === 'maps/' + CELL), `only the existing cell: ${requested}`);
  const [e0, n0, e1, n1] = tileBox(15, x15, y15);
  const pe = e0 + (5.5 / 8) * (e1 - e0), pn = n1 - (3.5 / 8) * (n1 - n0);
  const id = map.classAt(pe, pn);
  assert.equal(id, expected[3][5]);
  assert.equal(M.classKey(map.table, id), map.table.keys[expected[3][5]]);
  assert.ok(Math.abs(enu(38.9176, -78.1905)[0]) < 1e-6);
});

test('without index.json: cells are probed by URL; a missing cell just falls back', async () => {
  requested.length = 0;
  const { map, e } = await loadedMap({ useIndex: false });
  assert.equal(map.index, null);
  assert.ok(e && e.state === 'ready');
  assert.ok(requested.some((p) => p.startsWith('maps/cells/z7/')), 'overview cell probed');
  assert.ok([...map.archives.values()].some((a) => a.state === 'failed'), 'missing overview recorded, no crash');
});

test('ground mode: aerial only with a server, material when a maps base exists, URL wins', () => {
  assert.equal(G.groundMode({ hasAerial: true, hasMaterials: true }), 'aerial');
  assert.equal(G.groundMode({ hasAerial: false, hasMaterials: true }), 'material');
  assert.equal(G.groundMode({ hasAerial: false, hasMaterials: false }), 'shaded');
  assert.equal(G.groundMode({ hasAerial: false, hasMaterials: true, search: '?ground=aerial' }), 'material');
  assert.equal(G.groundMode({ hasAerial: true, hasMaterials: true, search: '?ground=material' }), 'material');
  assert.equal(G.groundMode({ hasAerial: false, hasMaterials: true, saved: 'shaded' }), 'shaded');
  assert.equal(G.mapsBase({ maps: { base: 'maps/' } }), 'maps/');
  assert.equal(G.mapsBase({ maps: { base: 'maps/' } }, '?maps=0'), null);
  assert.equal(G.mapsBase({}, '?maps=https://example.org/avioweave-maps/'), 'https://example.org/avioweave-maps/');
});

test('ground material compiles its shader hooks', async () => {
  const THREE = await import('three');
  const g = new M.MaterialGround(new M.MaterialMap(BASE, { fetch: fixFetch }));
  const mat = g.material();
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
  mat.onBeforeCompile(sh);
  assert.ok(sh.vertexShader.includes('vMatW = '), 'world position varying');
  assert.ok(sh.fragmentShader.includes('texelFetch(uCls'), 'class lookup in the fragment shader');
  assert.ok(!/pow\(/.test(sh.fragmentShader.split('#include')[0]), 'no pow() in the class shading (GPU portability)');
  assert.equal(sh.uniforms.uPal.value.length, M.MAX_CLASSES);
});
