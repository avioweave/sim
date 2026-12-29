// Unit tests for web/js/models (the Blueprint Hold catalog builders):  node --test tests/js/
// Every catalog id builds a real THREE.Object3D (never a {group} wrapper), deterministically, with triangles; v2 LOD
// levels shrink. Canvas textures get a no-op 2D context (no browser needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });

const noop = () => {};
const ctx2d = new Proxy({}, { get: (_, k) => (k === 'createRadialGradient' || k === 'createLinearGradient' || k === 'createPattern' ? () => ({ addColorStop: noop }) : k === 'measureText' ? () => ({ width: 10 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : noop), set: () => true });
globalThis.location = { href: 'http://localhost/', search: '' };
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }), getElementById: () => null };

const THREE = await import(THREE_URL);
const { BUILDERS, V2_BUILDERS } = await import(new URL('web/js/models/index.js', ROOT).href);
const catalog = JSON.parse(readFileSync(fileURLToPath(new URL('web/js/models/county-catalog.json', ROOT)), 'utf8'));

export function tris(obj) {
  let n = 0;
  obj.updateMatrixWorld(true);
  obj.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    if (o.parent?.isLOD && o.parent.levels[0]?.object !== o) return;   // count only the nearest LOD level
    const g = o.geometry;
    const t = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    n += t * (o.isInstancedMesh ? o.count : 1);
  });
  return Math.round(n);
}

test('catalog ids and BUILDERS keys match', () => {
  const ids = catalog.objects.map((o) => o.id).sort();
  assert.deepEqual(ids, Object.keys(BUILDERS).sort());
  assert.equal(new Set(ids).size, ids.length);
});

test('every catalog object builds an Object3D with triangles (default params)', async () => {
  for (const o of catalog.objects) {
    const defaults = Object.fromEntries(Object.entries(o.param_schema.properties || {}).filter(([, v]) => 'default' in v).map(([k, v]) => [k, v.default]));
    const obj = await BUILDERS[o.id](defaults);
    assert.equal(typeof obj.traverse, 'function', o.id);
    assert.ok(obj.isObject3D, o.id);
    assert.ok(tris(obj) > 20, `${o.id}: ${tris(obj)} tris`);
  }
});

test('trees are deterministic in seed and differ across seeds', async () => {
  const a = await BUILDERS['county-native-tree']({ species: 'white_oak', seed: 3 });
  const b = await BUILDERS['county-native-tree']({ species: 'white_oak', seed: 3 });
  const c = await BUILDERS['county-native-tree']({ species: 'white_oak', seed: 4 });
  const pos = (o) => { let p; o.traverse((m) => { if (m.isMesh && !p) p = m.geometry.attributes.position.array; }); return p; };
  assert.deepEqual(Array.from(pos(a).slice(0, 60)), Array.from(pos(b).slice(0, 60)));
  assert.notDeepEqual(Array.from(pos(a).slice(0, 300)), Array.from(pos(c).slice(0, 300)));
});

test('v2 models build at every LOD, keep their parts merged, and shrink from near to far', async () => {
  for (const o of catalog.objects) {
    if (!(o.param_schema.properties.model?.enum || []).includes('v2')) continue;
    const t = {};
    for (const lod of ['near', 'mid', 'far']) {
      const obj = await BUILDERS[o.id]({ model: 'v2', lod, track: false });
      assert.ok(obj.isObject3D && !obj.isLOD, o.id);
      t[lod] = tris(obj);
    }
    assert.ok(t.near >= t.mid && t.mid >= t.far && t.far > 20, `${o.id}: ${JSON.stringify(t)}`);
    const auto = await BUILDERS[o.id]({ model: 'v2' });
    assert.ok(auto.isLOD || auto.children.some((c) => c.isLOD), `${o.id}: auto LOD`);
  }
});

test('v2 reindeer and sleigh keep the sim API (pivots, attach points)', async () => {
  const { buildReindeerV2, buildSleighV2 } = await import(new URL('web/js/models/santa-v2.js', ROOT).href);
  const { buildReindeer, buildSleigh } = await import(new URL('web/js/santa.js', ROOT).href);
  const a = buildReindeer(true), b = buildReindeerV2(true, { lod: 1 });
  for (const key of ['collarLocal', 'chestLocal', 'rumpLocal', 'nosePos']) assert.deepEqual(b[key].toArray(), a[key].toArray(), key);
  assert.equal(b.legs.length, 4);
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(b.legs[i].hip.position.toArray(), a.legs[i].hip.position.toArray());
    assert.deepEqual(b.legs[i].knee.position.toArray(), a.legs[i].knee.position.toArray());
    assert.equal(b.legs[i].front, a.legs[i].front);
  }
  assert.deepEqual(b.head.position.toArray(), a.head.position.toArray());
  const s1 = buildSleigh(), s2 = buildSleighV2({ lod: 0 });
  assert.deepEqual(s2.hands.toArray(), s1.hands.toArray());
  assert.ok(s2.santa && s2.group.children.length > 3);
});
