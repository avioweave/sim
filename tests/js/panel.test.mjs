// Unit tests for the instrument panel (web/js/panel + vendored avioweave-instrument-panel) against mock panels:
//   node --test tests/js/
// No browser: a tiny fake DOM and a fake 2D context stand in for the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREENS, screensFor } from '../../web/js/panel/registry.js';
import { createMockPanels } from '../../web/vendor/avioweave-instrument-panel/index.js';

// ---- fakes
function fakeCtx() {
  const calls = { text: [], strokes: 0 };
  const img = { width: 320, height: 240, data: new Uint8ClampedArray(320 * 240 * 4) };
  return new Proxy({ calls }, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'fillText') return (s) => calls.text.push(String(s));
      if (k === 'stroke') return () => { calls.strokes++; };
      if (k === 'getImageData') return () => img;
      if (k.startsWith('create')) return () => ({ addColorStop() {} });
      return () => {};
    },
    set() { return true; },
  });
}
function fakeEl() {
  const kids = new Map();
  const el = {
    hidden: false, textContent: '', className: '', style: {}, value: '', options: [], innerHTML: '',
    querySelector(sel) { if (!kids.has(sel)) kids.set(sel, fakeEl()); return kids.get(sel); },
    append() {}, remove() {}, add(o) { this.options.push(o); },
    getContext() { return this._ctx || (this._ctx = fakeCtx()); },
  };
  Object.defineProperty(el, 'innerHTML', { set() { el.options = []; }, get() { return ''; } });
  return el;
}
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
globalThis.document = { getElementById: () => null, createElement: () => fakeEl() };
globalThis.Option = class { constructor(text, value) { this.text = text; this.value = value; } };
globalThis.isSecureContext = true;

const state = (over = {}) => ({ kind: 'plane', kt: 95, mph: 40, pitch: 0.05, roll: -0.2, altFt: 3200, aglFt: 2400, turnDegS: 2, slip: 0.1,
  heading: 1.2, fpm: 400, fuel: 0.6, lampsOn: true, high: false, presentsLeft: 88, sack: 100, delivered: 9, misses: 3,
  next: { label: 'Nice house #12', dist: 640, rel: 0.4, state: 'ready' }, e: 0, n: 0, night: true,
  vec: { tiles: new Map([['t', { state: 'loaded', data: { roads: [['Main St', 1, 25, [-100, -100, 100, 100]], ['US 340', 1, 55, [0, -500, 0, 500]]], rail: [[-300, 0, 300, 0]] } }]]) },
  ...over });

test('every vehicle mode has screens; the plane starts with the six-pack', () => {
  for (const kind of ['plane', 'santa', 'car', 'train', 'canoe']) assert.ok(screensFor(kind).length >= 1, kind);
  assert.deepEqual(screensFor('plane').slice(0, 6).map((s) => s.id), ['airspeed', 'attitude', 'altimeter', 'turn', 'heading', 'vsi']);
  assert.deepEqual(screensFor('santa').map((s) => s.id), ['sleigh-flight', 'sleigh-presents', 'map']);
  assert.deepEqual(screensFor('car').map((s) => s.id), ['speedometer', 'fuel', 'map']);
  assert.equal(new Set(SCREENS.map((s) => s.id)).size, SCREENS.length, 'ids are unique');
});

test('every screen draws without errors; sleigh, fuel and map show their numbers', () => {
  const prefs = { baro: 30.12, bug: 90, mapZoom: 2, trackUp: false };
  for (const scr of SCREENS) {
    const ctx = fakeCtx();
    scr.draw(ctx, state(), prefs);
    if (scr.id === 'sleigh-presents') assert.ok(ctx.calls.text.includes('88') && ctx.calls.text.includes('Nice house #12'));
    if (scr.id === 'fuel') assert.ok(ctx.calls.text.includes('8.4 gal'));
    if (scr.id === 'altimeter') assert.ok(ctx.calls.text.includes('30.12'));
    if (scr.id === 'map') assert.ok(ctx.calls.strokes >= 3, 'roads and rail drawn');
  }
  const empty = fakeCtx();
  SCREENS.find((s) => s.id === 'map').draw(empty, state({ vec: null }), prefs);
  assert.ok(empty.calls.text.includes('map data loading…'));
});

test('knob settings: altimeter setting, heading bug wraps, map zoom clamps', () => {
  const p = {};
  const by = (id) => SCREENS.find((s) => s.id === id);
  by('altimeter').onKnob(3, {}, p); assert.equal(p.baro, 29.95);
  by('heading').onKnob(-1, {}, p); assert.equal(p.bug, 359);
  for (let i = 0; i < 10; i++) by('map').onKnob(1, {}, p);
  assert.equal(p.mapZoom, 0);
  by('map').onButton({}, p); assert.equal(p.trackUp, true);
});

test('controller with two mock panels: input test first, then page through screens per vehicle', async () => {
  const bus = createMockPanels(2, { serials: ['FIP-L', 'FIP-R'] });
  Object.defineProperty(globalThis, 'navigator', { value: { usb: bus.usb, hid: bus.hid }, configurable: true });
  const { InstrumentPanel } = await import('../../web/js/panel/controller.js');
  const app = { vehicle: { kind: 'plane', heading: 0, speed: 50, y: 1000, e: 0, n: 0, pitch: 0, roll: 0 }, mode: 'drive', clock: 0,
    vec: { tiles: new Map() }, terrain: { heightRaw: () => 200 } };
  const ip = new InstrumentPanel(app);
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const a = await ip.panels.connect(); const b = await ip.panels.connect();
  assert.deepEqual([a.id, b.id], ['FIP-L', 'FIP-R']);
  assert.equal(a.userData.screenId, 'input-test');
  await ip.panels.connectButtons(); await ip.panels.connectButtons(); await settle();
  // knob pairing: screen A shows 1, B shows 2; every dial starts at 1
  assert.deepEqual([a.userData.pairNumber, b.userData.pairNumber], [1, 2]);
  bus.panels[0].click('S1'); await settle();                              // panel A's dial is already on 1
  bus.panels[1].turn('right', 1); bus.panels[1].click('S2'); await settle();   // panel B dials 2, then presses
  assert.ok(a.buttonsConnected && b.buttonsConnected);

  // input test: controls only light up there
  bus.panels[0].turn('right', 2);
  assert.equal(a.userData.test.knobs.right, 2);
  assert.equal(a.userData.screenId, 'input-test');
  // UP + DOWN together leaves it
  bus.panels[0].press('UP'); bus.panels[0].press('DOWN'); bus.panels[0].release('UP'); bus.panels[0].release('DOWN');
  assert.equal(ip.current(a).id, 'airspeed');
  await settle();
  assert.equal(bus.panels[0].leds[1], true); assert.equal(bus.panels[0].leds[7], true);
  bus.panels[0].turn('right', 1); assert.equal(ip.current(a).id, 'attitude');
  bus.panels[0].click('S5'); assert.equal(ip.current(a).id, 'heading');
  bus.panels[0].turn('left', 3); assert.equal(ip.prefs.bug, 3);
  assert.equal(b.userData.screenId, 'input-test', 'the other panel keeps its own screen');

  // pictures reach the panel
  ip.lastSend = -1e9; ip.update(); await new Promise((r) => setTimeout(r, 400));
  assert.ok(bus.panels[0].frames.length >= 1);

  // switch to the car: the panel goes to the car's first screen; S3 = map, S3 again = track-up, left knob zooms
  app.vehicle = { kind: 'car', heading: 0, speed: 20, y: 200, e: 0, n: 0 };
  ip.update();
  assert.equal(ip.current(a).id, 'speedometer');
  bus.panels[0].click('S3'); assert.equal(ip.current(a).id, 'map');
  bus.panels[0].click('S3'); assert.equal(ip.prefs.trackUp, true);
  const z = ip.prefs.mapZoom; bus.panels[0].turn('left', -1); assert.equal(ip.prefs.mapZoom, z + 1);
  // back to the plane: remembers the heading screen
  app.vehicle = { kind: 'plane', heading: 0, speed: 50, y: 1000, e: 0, n: 0, pitch: 0, roll: 0 };
  ip.update();
  assert.equal(ip.current(a).id, 'heading');
  await ip.panels.closeAll();
});

test('controller state: santa presents count down per drop, car fuel drains with distance', async () => {
  const { InstrumentPanel } = await import('../../web/js/panel/controller.js');
  const santa = { kind: 'santa', heading: 0, speed: 40, y: 500, e: 0, n: 0, onGround: false, lastDropT: undefined,
    gps: { delivered: 2, misses: 1, target: { e: 0, n: 500, label: 'Nice house #3' }, cue: { state: 'ready' } } };
  const app = { vehicle: santa, mode: 'drive', clock: 0, vec: null, terrain: { heightRaw: () => 100 } };
  const ip = new InstrumentPanel(app);
  let s = ip.readState();
  assert.equal(s.presentsLeft, 100);
  santa.lastDropT = 5; app.clock = 1; s = ip.readState();
  santa.lastDropT = 9; app.clock = 2; s = ip.readState();
  assert.equal(s.presentsLeft, 98);
  assert.equal(s.next.label, 'Nice house #3'); assert.ok(Math.abs(s.next.dist - 500) < 1e-6);
  const car = { kind: 'car', heading: 0, speed: 30, y: 200, e: 0, n: 0 };
  app.vehicle = car; s = ip.readState(); assert.equal(s.fuel, 1);
  for (let i = 1; i <= 100; i++) { car.n = i * 100; app.clock = 2 + i; s = ip.readState(); }   // 10 km
  assert.ok(s.fuel < 1 && s.fuel > 0.98, `fuel ${s.fuel}`);
  car.n += 5000; app.clock++; s = ip.readState();                                             // teleport = full tank
  assert.equal(s.fuel, 1);
});

test('Settings UI: one Connect panel button; Step 2 appears only when Chrome refuses the second chooser', async () => {
  const { InstrumentPanel } = await import('../../web/js/panel/controller.js');
  const saved = { doc: globalThis.document, loc: Object.getOwnPropertyDescriptor(globalThis, 'location') };
  globalThis.document = { getElementById: (id) => (id === 'settings' ? fakeEl() : null), createElement: () => fakeEl(), querySelector: () => null };
  Object.defineProperty(globalThis, 'location', { value: { search: '?panelmock=strict' }, configurable: true });
  try {
    const app = { vehicle: null, mode: 'drive', clock: 0, vec: null, terrain: { heightRaw: () => 0 } };
    const ip = new InstrumentPanel(app);
    const settle = () => new Promise((r) => setTimeout(r, 30));
    const btn = (id) => ip.ui.box.querySelector('#' + id);
    await settle();
    assert.equal(ip.ui.step2.hidden, true, 'no Step 2 before connecting');
    await btn('pConnect').onclick(); await settle();
    const [a] = ip.panels.panels;
    assert.ok(a.displayConnected && !a.buttonsConnected);
    assert.equal(ip.ui.step2.hidden, false, 'Step 2 shown when the second chooser was refused');
    btn('pButtons').onclick(); await settle();
    assert.ok(a.buttonsConnected);
    assert.equal(ip.ui.step2.hidden, true, 'Step 2 gone once the buttons are linked');
    await ip.panels.closeAll();
  } finally {
    globalThis.document = saved.doc;
    if (saved.loc) Object.defineProperty(globalThis, 'location', saved.loc); else delete globalThis.location;
  }
});
