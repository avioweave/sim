// Blueprint Hold row county-holiday-star: model r0 (frozen holiday-star-r0.js) must look as first built even though
// the Hold sends it every stored param, including the ones r1 added.  node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const noop = () => {};
const ctx2d = new Proxy({}, { get: (_, k) => (k === 'createRadialGradient' || k === 'createLinearGradient' || k === 'createPattern' ? () => ({ addColorStop: noop }) : k === 'measureText' ? () => ({ width: 10 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : noop), set: () => true });
globalThis.location = { href: 'http://localhost/', search: '' };
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }), getElementById: () => null };

const { BUILDERS } = await import(new URL('web/js/models/index.js', ROOT).href);
const catalog = JSON.parse(readFileSync(fileURLToPath(new URL('web/js/models/county-catalog.json', ROOT)), 'utf8'));

const frameBox = (o) => { let f = null; o.traverse((x) => { if (x.name === 'star-frame') f = x; }); f.geometry.computeBoundingBox(); return [f.geometry.attributes.position.count, f.geometry.boundingBox.max.y]; };
test('r0 with the Hold\'s stored r1 defaults builds exactly the first star', async () => {
  const row = catalog.objects.find((o) => o.id === 'county-holiday-star');
  const defaults = Object.fromEntries(Object.entries(row.param_schema.properties).map(([k, v]) => [k, v.default]));
  const { holidayStar: r0 } = await import(new URL('web/js/models/holiday-star-r0.js', ROOT).href);
  const plain = frameBox(r0({ lod: 'near' }));
  assert.deepEqual(frameBox(await BUILDERS['county-holiday-star']({ ...defaults, model: 'r0', lod: 'near' })), plain);
});
