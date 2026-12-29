// Lone Pine model + skeleton tests (no browser):  node --test tests/js/lone-pine.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const noop = () => {};
const ctx2d = new Proxy({}, { get: (_, k) => (/^create(Radial|Linear)Gradient$|^createPattern$/.test(k) ? () => ({ addColorStop: noop }) : k === 'measureText' ? () => ({ width: 10 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : noop), set: () => true });
globalThis.location = { href: 'http://localhost/', search: '' };
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }), getElementById: () => null };

const THREE = await import(THREE_URL);
const { lonePineSkeleton, LONE_PINE_DEFAULTS } = await import(new URL('web/js/trees/lone-pine.js', ROOT).href);
const { lonePine, LONE_PINE_LEVELS } = await import(new URL('web/js/models/lone-pine.js', ROOT).href);

const box = (o) => { o.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o); };

test('skeleton is deterministic and normalised to height ~1', () => {
  const a = lonePineSkeleton({}, 0), b = lonePineSkeleton({}, 0);
  assert.deepEqual(a, b);
  const top = Math.max(...a.segs.map((s) => Math.max(s.a[1], s.b[1])), ...a.cards.map((c) => c.p[1]));
  assert.ok(top > 0.93 && top < 1.08, `top ${top}`);
});

test('crown is wind-flagged: more foliage downwind (south-east) than upwind', () => {
  const sk = lonePineSkeleton({}, 0);
  const lee = (LONE_PINE_DEFAULTS.windFrom + 180) * Math.PI / 180;
  const ld = [Math.sin(lee), -Math.cos(lee)];   // (x east, z south)
  let down = 0, up = 0;
  for (const c of sk.cards) { const d = c.p[0] * ld[0] + c.p[2] * ld[1]; if (d > 0.02) down++; else if (d < -0.02) up++; }
  assert.ok(down > up * 2, `down ${down} up ${up}`);
});

test('model: real size, four LOD levels, triangles shrink with distance', () => {
  const lod = lonePine({ model: 'v1' });
  assert.ok(lod.isLOD);
  assert.equal(lod.levels.length, 4);
  const tris = LONE_PINE_LEVELS.map((l) => { let n = 0; lonePine({ lod: l }).traverse((o) => { if (o.isMesh && o.geometry?.index) n += o.geometry.index.count / 3; if (o.isSprite) n += 2; }); return n; });
  console.log('tris per level', Object.fromEntries(LONE_PINE_LEVELS.map((l, i) => [l, tris[i]])));
  for (let i = 1; i < 4; i++) assert.ok(tris[i] < tris[i - 1], `level ${i} ${tris[i]} >= ${tris[i - 1]}`);
  const b = box(lonePine({ lod: 'hero' }));
  const h = b.max.y - b.min.y, w = Math.max(b.max.x - b.min.x, b.max.z - b.min.z);
  console.log('hero size', h.toFixed(1), 'x', w.toFixed(1));
  assert.ok(h > 25 && h < 30, `height ${h}`);
  assert.ok(w > 8 && w < 16, `crown ${w}`);
});
