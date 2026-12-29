// Static demo URL building and mode detection (web/js/sitemode.js): the GitHub Pages site lives under a sub-path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baseUrl, tileUrl, isStatic, groundColor } from '../../web/js/sitemode.js';

test('baseUrl keeps the sub-path and drops query, hash and file name', () => {
  assert.equal(baseUrl('https://lewismoten.github.io/avioweave-sim/'), '/avioweave-sim/');
  assert.equal(baseUrl('https://lewismoten.github.io/avioweave-sim/index.html?static=1#x'), '/avioweave-sim/');
  assert.equal(baseUrl('https://lewismoten.github.io/avioweave-sim/?trees=procedural'), '/avioweave-sim/');
  assert.equal(baseUrl('http://127.0.0.1:18505/'), '/');
  assert.equal(baseUrl('http://127.0.0.1:18505/index.html'), '/');
});

test('tileUrl fills the template under the base, never escaping the sub-path', () => {
  assert.equal(tileUrl('/avioweave-sim/', 't/v7/terrain/{z}/{x}/{y}.bin', 14, 4634, 6270), '/avioweave-sim/t/v7/terrain/14/4634/6270.bin');
  assert.equal(tileUrl('/avioweave-sim', '/t/v7/vec/{z}/{x}/{y}.json', 14, 1, 2), '/avioweave-sim/t/v7/vec/14/1/2.json');
  assert.equal(tileUrl('/', 't/v7/bld/{z}/{x}/{y}.json', 15, 9269, 12540), '/t/v7/bld/15/9269/12540.json');
});

test('isStatic: manifest flag, missing tex layer, and the ?static override', () => {
  const live = { layers: { terrain: {}, tex: { url: 't/v7/tex/{z}/{x}/{y}.jpg' } } };
  const pages = { static: true, layers: { terrain: {} } };
  assert.equal(isStatic(live, ''), false);
  assert.equal(isStatic(pages, ''), true);
  assert.equal(isStatic({ layers: { terrain: {} } }, ''), true);
  assert.equal(isStatic(live, '?static=1'), true);
  assert.equal(isStatic(pages, '?static=0'), false);
});

test('groundColor: woods on ridges, rock on cliffs, valley fields lighter; all finite in 0..1', () => {
  const lum = (c) => c[0] + c[1] + c[2];
  const valley = groundColor(180, 0.02, 0, 0), ridge = groundColor(700, 0.1, 0, 0), cliff = groundColor(400, 2, 0, 0);
  for (const c of [valley, ridge, cliff]) for (const v of c) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1);
  assert.ok(lum(valley) > lum(ridge), 'valley lighter than forested ridge');
  assert.ok(cliff[0] > ridge[0], 'cliff redder (rock) than forest');
});
