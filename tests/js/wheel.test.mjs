// Wheel heuristic and zoom proportionality for the free view (web/js/wheel.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { wheelPixels, rawKind, zoomStep, WheelClassifier, MAX_STEP, LINE_PX } from '../../web/js/wheel.js';

const ev = (o) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, ...o });

test('line and page deltas become pixels', () => {
  assert.deepEqual(wheelPixels(ev({ deltaY: 3, deltaMode: 1 })), { dx: 0, dy: 3 * LINE_PX });
  assert.equal(wheelPixels(ev({ deltaY: 1, deltaMode: 2 })).dy, 800);
});

test('device heuristic', () => {
  assert.equal(rawKind(ev({ deltaY: 2.5, ctrlKey: true })), 'pinch');
  assert.equal(rawKind(ev({ deltaY: 3, deltaMode: 1 })), 'mouse');               // Firefox mouse notch
  assert.equal(rawKind(ev({ deltaY: 100 })), 'mouse');                           // Chrome mouse notch
  assert.equal(rawKind(ev({ deltaY: 4, wheelDeltaY: -120 })), 'mouse');          // macOS Chrome mouse notch
  assert.equal(rawKind(ev({ deltaY: 40, wheelDeltaY: -120 })), 'trackpad');      // trackpad: wheelDeltaY = -3 x deltaY
  assert.equal(rawKind(ev({ deltaY: 6 })), 'trackpad');
  assert.equal(rawKind(ev({ deltaY: 1.5 })), 'trackpad');
  assert.equal(rawKind(ev({ deltaX: 2, deltaY: 60 })), 'trackpad');
  assert.equal(rawKind(ev({ deltaY: 75.5 })), 'trackpad');                       // fractional = trackpad
});

test('a gesture keeps its kind (momentum never flips pan to zoom)', () => {
  const c = new WheelClassifier();
  assert.equal(c.classify(ev({ deltaY: 3, deltaX: 1 }), 0), 'trackpad');
  assert.equal(c.classify(ev({ deltaY: 120 }), 16), 'trackpad');                // big momentum event, same gesture
  assert.equal(c.classify(ev({ deltaY: 100 }), 1000), 'mouse');                  // new gesture after a pause
  assert.equal(c.classify(ev({ deltaY: 2, ctrlKey: true }), 1010), 'pinch');     // Ctrl always wins
  assert.equal(c.classify(ev({ deltaY: 2 }), 5000, 'zoom'), 'mouse');            // Settings override
  assert.equal(c.classify(ev({ deltaY: 100 }), 9000, 'pan'), 'trackpad');
});

test('zoom is proportional and bounded per event', () => {
  assert.ok(Math.abs(zoomStep('mouse', 100) - Math.log(1.16)) < 0.01);           // one notch ~ the old 1.15x step
  assert.equal(zoomStep('mouse', 1e6), MAX_STEP);
  assert.equal(zoomStep('pinch', -1e6), -MAX_STEP);
  // a trackpad pinch: 30 small events add up to a modest zoom, not 30 full steps (old code: 1.15^30 = 66x)
  const c = new WheelClassifier();
  let z = 0;
  for (let i = 0; i < 30; i++) z += c.handle(ev({ deltaY: 2, ctrlKey: true }), i * 16).zoom;
  assert.ok(Math.exp(z) > 1.5 && Math.exp(z) < 3, `30 small pinch events zoom ${Math.exp(z).toFixed(2)}x`);
  // halving the gesture halves the log zoom
  let z2 = 0;
  for (let i = 0; i < 30; i++) z2 += c.handle(ev({ deltaY: 1, ctrlKey: true }), i * 16).zoom;
  assert.ok(Math.abs(z2 - z / 2) < 1e-9);
});

test('a two-finger swipe pans instead of zooming', () => {
  const c = new WheelClassifier();
  const r = c.handle(ev({ deltaX: -5, deltaY: 3 }), 0);
  assert.equal(r.kind, 'trackpad'); assert.equal(r.zoom, 0); assert.deepEqual([r.panX, r.panY], [-5, 3]);
});
