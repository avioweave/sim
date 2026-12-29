// Landmarks are drawn at true size (k = 1) at any distance (no browser):  node --test tests/js/landmarks-true-size.test.mjs
// Lewis, Dec 27 2026: "lone pine tree is gigantic" (the old min-screen-size boost drew it ~210 m tall from 4 km).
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
const { Landmarks, landmarkScale } = await import(new URL('web/js/landmarks.js', ROOT).href);
const { LONE_PINE } = await import(new URL('web/js/landmarks/lone-pine.js', ROOT).href);
const { LONE_PINE_LEVELS } = await import(new URL('web/js/models/lone-pine.js', ROOT).href);

const GROUND = 520;
function stubApp() {
  const camera = new THREE.PerspectiveCamera(60, 960 / 540, 0.5, 60000);
  return {
    scene: new THREE.Scene(), camera, settings: { labels: true }, trees: {}, credits: [], night: false,
    renderer: { domElement: { clientHeight: 540 } },
    terrain: { drawnHeight: () => GROUND, height: () => GROUND, href: 150, exag: 1 },
  };
}
// camera `km` from the landmark toward town (bearing viewFrom), 80 m above its base, looking at it
function place(app, it, km) {
  const b = (LONE_PINE.viewFrom * Math.PI) / 180, d = km * 1000;
  app.camera.position.set(it.e + Math.sin(b) * d, GROUND + 80, -(it.n + Math.cos(b) * d));
  app.camera.lookAt(it.e, GROUND + 13, -it.n);
  app.camera.updateMatrixWorld(); app.camera.updateProjectionMatrix();
}

test('Lone Pine is drawn at true size (k = 1) at 1, 5 and 15 km; label just above the real top', () => {
  const app = stubApp(), L = new Landmarks(app, [LONE_PINE]), it = L.get('lone-pine');
  for (const km of [1, 5, 15]) {
    place(app, it, km); L.update(0);
    assert.equal(it.k, 1, `k at ${km} km`);
    assert.equal(it.root.scale.x, 1); assert.equal(it.root.scale.y, 1);
    it.root.updateMatrixWorld(true);
    const top = new THREE.Box3().setFromObject(it.root).max.y - it.y;
    assert.ok(Math.abs(top - LONE_PINE.height) < LONE_PINE.height * 0.15, `drawn ${top.toFixed(1)} m tall at ${km} km`);
    assert.ok(Math.abs(it.label.position.y - (it.y + LONE_PINE.height + 6)) < 1e-6, 'label 6 m above the real top');
    assert.ok(Math.abs(it.dist - km * 1000) < 10, `dist ${it.dist}`);
  }
});

test('beyond 2.5 km the Lone Pine shows its impostor at true size, inside the view frustum (not culled)', () => {
  const app = stubApp(), L = new Landmarks(app, [LONE_PINE]), it = L.get('lone-pine');
  for (const km of [3, 5, 15]) {
    place(app, it, km); L.update(0);
    it.root.updateMatrixWorld(true);
    it.obj.update(app.camera);
    assert.equal(LONE_PINE_LEVELS[it.obj.getCurrentLevel()], 'impostor', `level at ${km} km`);
    const imp = it.obj.levels[it.obj.levels.length - 1].object;
    assert.equal(imp.visible, true);
    const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(app.camera.projectionMatrix, app.camera.matrixWorldInverse));
    assert.ok(fr.intersectsSprite(imp), `impostor in frustum at ${km} km`);
    const h = imp.scale.y * it.root.scale.y;
    assert.ok(h > 20 && h <= LONE_PINE.height * 1.1, `impostor ${h.toFixed(1)} m tall at ${km} km`);
  }
  // mid / far mesh levels come up at their own distances, also unscaled
  for (const [km, lvl] of [[0.4, 'mid'], [1.5, 'far']]) {
    place(app, it, km); L.update(0); it.root.updateMatrixWorld(true); it.obj.update(app.camera);
    assert.equal(LONE_PINE_LEVELS[it.obj.getCurrentLevel()], lvl, `level at ${km} km`); assert.equal(it.k, 1);
  }
});

test('landmarkScale: 1 by default for every landmark spec; an opt-in maxK caps any boost', () => {
  for (const km of [1, 5, 15]) {
    assert.equal(landmarkScale({ height: 26.5 }, km * 1000, 540, 60), 1);
    assert.equal(landmarkScale({ height: 26.5, minFrac: 0.045 }, km * 1000, 540, 60), 1, 'minFrac alone does nothing');
    assert.equal(landmarkScale({ height: 26.5, minFrac: 0.045, maxK: 1 }, km * 1000, 540, 60), 1);
  }
  assert.equal(landmarkScale({ height: 26.5, minFrac: 0.045, maxK: 3 }, 5000, 540, 60), 3);
  assert.equal(landmarkScale({ height: 26.5, minFrac: 0.045, maxK: 3 }, 100, 540, 60), 1);
});
