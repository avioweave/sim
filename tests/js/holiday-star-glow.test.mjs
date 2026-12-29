// The Star's glow (web/js/models/holiday-star.js): nothing camera-facing may carry the star's shape.
// node --test tests/js/   (own file: it needs a canvas stub that counts strokes before the module loads)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const noop = () => {};
const draws = { stroke: 0 };   // counts outline strokes drawn into canvas textures (the glow)
const ctx2d = new Proxy({}, { get: (_, k) => (k === 'createRadialGradient' ? () => ({ addColorStop: noop }) : k === 'stroke' ? () => { draws.stroke++; } : noop), set: () => true });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }) };

const { holidayStar, STAR_DEFAULTS } = await import(new URL('web/js/models/holiday-star.js', ROOT).href);

// Lewis, Dec 27: "Their is a white star that is not rotating with the lights." It was a white outline drawn into the
// camera-facing glow sprite. Now the glow is round and every other part turns with the star.
test('no star shape in the camera-facing glow; the frame and bulbs turn together', () => {
  const o = holidayStar({ lod: 'near' });
  assert.equal(draws.stroke, 0, 'no outline drawn into the glow texture');
  const sprites = []; o.traverse((x) => { if (x.isSprite) sprites.push(x); });
  assert.deepEqual(sprites.map((x) => x.name), ['star-glow'], 'the glow is the only camera-facing part');
  let frame = null, bulbs = null; o.traverse((x) => { if (x.name === 'star-frame') frame = x; if (x.name === 'star-bulbs') bulbs = x; });
  const tip = () => { o.updateMatrixWorld(true); const m = new frame.matrixWorld.constructor(); bulbs.getMatrixAt(0, m); const b = bulbs.matrixWorld.clone().multiply(m); return [frame.matrixWorld.clone(), b]; };
  const [f0, b0] = tip();
  o.rotation.y = 1.1;
  const [f1, b1] = tip();
  // the top bulb and the frame's local top tip land at the same world point before and after turning
  const top = (M) => [M.elements[12], M.elements[13], M.elements[14]];
  const fTip = (M) => { const e = M.elements, y = STAR_DEFAULTS.starR; return [e[4] * y + e[12], e[5] * y + e[13], e[6] * y + e[14]]; };
  for (const [F, B] of [[f0, b0], [f1, b1]]) fTip(F).forEach((v, k) => assert.ok(Math.abs(v - top(B)[k]) < 1e-6));
  assert.ok(Math.abs(top(b1)[2] - top(b0)[2]) > 0.05, 'it really turned');
});
