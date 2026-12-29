// Unit tests for the multi panel link (web/js/multipanel + vendored avioweave-multi-panel) against pretend panels:
//   node --test tests/js/
// No browser: a tiny fake DOM stands in for the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';

function fakeEl() {
  const kids = new Map();
  return {
    hidden: false, textContent: '', className: '', innerHTML: '', onclick: null,
    querySelector(sel) { if (!kids.has(sel)) kids.set(sel, fakeEl()); return kids.get(sel); },
    append() {}, remove() {},
  };
}
globalThis.document = { getElementById: (id) => (id === 'settings' ? fakeEl() : null), createElement: () => fakeEl(), querySelector: () => null };
globalThis.location = { search: '?multipanelmock=1' };
globalThis.isSecureContext = true;
const { rowsFor, MultiPanelLink } = await import('../../web/js/multipanel/controller.js');
const settle = (ms = 10) => new Promise((r) => setTimeout(r, ms));

test('rowsFor: what each selector position shows', () => {
  const v = { altFt: 3281.2, fpm: -734, kt: 95.4, hdgDeg: 359.7, trkDeg: 4.2 };
  assert.deepEqual(rowsFor('ALT', v), { top: 3281, bottom: -730 });
  assert.deepEqual(rowsFor('VS', v), { top: 3281, bottom: -730 });
  assert.deepEqual(rowsFor('IAS', v), { top: 95, bottom: '' });
  assert.deepEqual(rowsFor('HDG', v), { top: '360', bottom: '' });     // 359.7 rounds to 360, never 000
  assert.deepEqual(rowsFor('CRS', v), { top: '004', bottom: '' });
  assert.deepEqual(rowsFor('CRS', { ...v, trkDeg: null }), { top: '360', bottom: '' });   // not moving: heading
  assert.deepEqual(rowsFor('HDG', { ...v, hdgDeg: -90 }), { top: '270', bottom: '' });
  assert.deepEqual(rowsFor('ALT', { ...v, altFt: 123456, fpm: 20000 }), { top: 99999, bottom: 9990 });   // clamped to 5 digits
  assert.deepEqual(rowsFor('VS', { ...v, altFt: -50, fpm: -20000 }), { top: 0, bottom: -9990 });
  assert.deepEqual(rowsFor('ALT', null), { top: '', bottom: '' });     // not flying the airplane
  assert.deepEqual(rowsFor(null, v), { top: '', bottom: '' });         // selector not reported yet
});

test('in the airplane the pretend panels show the plane values per selector; other vehicles blank them', async () => {
  const app = { mode: 'drive', clock: 0, vehicle: { kind: 'plane', e: 0, n: 0, y: 1000, speed: 50, heading: Math.PI / 2 } };
  const link = new MultiPanelLink(app);
  assert.ok(link.supported);
  const [m1, m2] = link.mock.panels;
  const a = await link.panels.connect(), b = await link.panels.connect();
  assert.deepEqual([a.id, b.id], ['panel 1', 'panel 2']);
  m1.setMode('HDG'); m2.setMode('ALT');
  const tick = async (dt = 0.5) => {
    app.clock += dt;
    const v = app.vehicle; v.e += Math.sin(v.heading) * v.speed * dt; v.n += Math.cos(v.heading) * v.speed * dt; v.y += 2.54 * dt;   // ~500 ft/min climb
    link.lastSend = -1e9; link.update(); await settle(); await Promise.all(link.panels.panels.map((p) => p.settled()));
  };
  for (let i = 0; i < 8; i++) await tick();
  assert.equal(m1.shown.top, '  090');
  assert.equal(m1.shown.bottom, '     ');
  assert.equal(m2.shown.top, ' ' + String(Math.round(app.vehicle.y * 3.28084)));
  assert.ok(Math.abs(Number(m2.shown.bottom) - 500) <= 20, m2.shown.bottom);
  m1.setMode('IAS'); await tick();
  assert.equal(m1.shown.top, '   97');                               // 50 m/s = 97 kt
  m1.setMode('CRS'); await tick();
  assert.equal(m1.shown.top, '  090');
  // knob, buttons, lever and trim change nothing in the sim (it has no autopilot, flaps or trim)
  const before = JSON.stringify(app.vehicle);
  m1.turn(3); m1.click('AP'); m1.flaps('down'); m1.flaps('center'); m1.trim(2); m1.autoThrottle(true);
  assert.equal(JSON.stringify(app.vehicle), before);
  assert.equal(Object.values(m1.shown.leds).some(Boolean), false);    // lights stay off
  app.vehicle = { kind: 'car', e: 0, n: 0, y: 200, speed: 20, heading: 0 }; await tick();
  assert.equal(m1.shown.top, '     ');
  assert.equal(m2.shown.bottom, '     ');
});
