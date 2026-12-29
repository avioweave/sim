// Every airplane version in Blueprint Hold's county-airplane row (models/index.js AIRPLANE_MODELS) builds a real
// Object3D with triangles, each different, and the catalog offers exactly those versions.
//   node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const noop = () => {};
const ctx2d = new Proxy({}, { get: (_, k) => (/Gradient$|^createPattern$/.test(k) ? () => ({ addColorStop: noop }) : k === 'measureText' ? () => ({ width: 10 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : noop), set: () => true });
globalThis.location = { href: 'http://localhost/', search: '', hash: '' };
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }), getElementById: () => null };

const THREE = await import(THREE_URL);
const { BUILDERS, AIRPLANE_MODELS } = await import(new URL('web/js/models/index.js', ROOT).href);
const catalog = JSON.parse(readFileSync(fileURLToPath(new URL('web/js/models/county-catalog.json', ROOT)), 'utf8'));

function tris(obj) {
  let n = 0;
  obj.traverse((o) => {
    if (!o.isMesh) return;
    for (let p = o.parent; p; p = p.parent) if (p.isLOD && !p.levels[0].object.getObjectById(o.id) && p.levels[0].object !== o) return;
    n += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
  });
  return Math.round(n);
}

test('county-airplane offers v1, v2-original, v2 and mac-r1, and each builds a different model', async () => {
  const row = catalog.objects.find((o) => o.id === 'county-airplane');
  assert.deepEqual(row.param_schema.properties.model.enum, AIRPLANE_MODELS);
  const counts = {};
  for (const model of AIRPLANE_MODELS) {
    const obj = await BUILDERS['county-airplane']({ model, lod: 'near' });
    assert.ok(obj.isObject3D, model);
    counts[model] = tris(obj);
    assert.ok(counts[model] > 100, `${model}: ${counts[model]} tris`);
  }
  assert.equal(new Set(Object.values(counts)).size, AIRPLANE_MODELS.length, JSON.stringify(counts));
  const a = tris(await BUILDERS['county-airplane']({ model: 'mac-r1', seed: 5 })), b = tris(await BUILDERS['county-airplane']({ model: 'mac-r1', seed: 5 }));
  assert.equal(a, b, 'mac-r1 seeded livery is deterministic');
});
