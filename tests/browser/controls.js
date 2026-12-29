// Browser test for AvioWeave Controls in the sim (web/js/controls-bridge.js), against a static copy of the site.
//   NODE_PATH=<dir with playwright-core> node tests/browser/controls.js <origin>/sim/ [out-dir]
// The Controls app must be served on the same origin at ../controls/ (same saved profile, as on avioweave.github.io).
// Checks: Controls loads and picks the vehicle type per sim vehicle; default keys fly the plane; a pretend standard
// game controller rolls it; a binding changed in the Controls app moves the key in the sim (and the old key stops);
// a cockpit config imported in Controls sets the cockpit camera (field of view, look direction); ?controls=0 keeps
// the built-in keys. Screenshots: cockpit view with the config, Controls cockpit tab.
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

// a pretend standard-mapping game controller (window.__pad.axes / buttons are writable from the test)
const FAKE_PAD = () => {
  const pad = { id: 'Pretend pad (STANDARD GAMEPAD Vendor: 045e Product: 028e)', index: 0, connected: true, mapping: 'standard',
    timestamp: 1, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
  window.__pad = pad;
  navigator.getGamepads = () => { pad.timestamp++; return [pad, null, null, null]; };
};

async function shot(page, out, name) {
  const url = await page.evaluate(() => document.getElementById('view').toDataURL('image/png'));
  const p = path.join(out, name + '.png');
  fs.writeFileSync(p, Buffer.from(url.split(',')[1], 'base64'));
  console.log('shot', p);
}

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || 'controls-shots';
  const controlsUrl = new URL('../controls/', base).href;
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch();
  try {
    // 1. clean profile, set up in the Controls app: KeyI = pitch down (instead of W) for light singles, and the
    //    cockpit designer's example config for the light single
    // one browser context for both pages: same origin + same context = same saved profile (IndexedDB)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript(FAKE_PAD);
    const cp = await ctx.newPage();
    await cp.goto(controlsUrl + '?mock=0');
    await cp.waitForFunction(() => window.controlsApp?.controls, null, { timeout: 60000 });
    const example = await (await fetch(new URL('docs/examples/light-single.cockpit.json', controlsUrl))).json().catch(() => null);
    const setup = await cp.evaluate(async (cfg) => {
      const c = window.controlsApp.controls, s = c.store;
      s.import({ format: 'avioweave-controls', version: 1, kind: 'all', devices: {}, overrides: {}, cockpits: {}, settings: {} }, { mode: 'replace' });
      s.setBinding('aircraft/fixed-wing/light-single', 'keyboard', 'flight.pitch',
        [{ control: 'key:KeyI', value: -1 }, { control: 'key:ArrowUp', value: -1 }, { control: 'key:KeyS', value: 1 }, { control: 'key:ArrowDown', value: 1 }]);
      if (cfg) s.setCockpit('aircraft/fixed-wing/light-single', cfg);
      await s.save();
      return { cockpit: !!s.cockpit('aircraft/fixed-wing/light-single'), fov: cfg?.eye?.fov, pitch: cfg?.eye?.look?.pitch };
    }, example);
    check('Controls app saved a rebinding and the cockpit config', setup.cockpit, setup);
    await cp.close();

    // 2. the sim, same origin -> same saved profile; pretend game controller plugged in
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.goto(base + '?paused=1', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.sim && document.body.classList.contains('ready'), null, { timeout: 120000 });
    await page.waitForFunction(() => window.__controls && window.sim.app.input.bridge, null, { timeout: 30000 });
    await page.evaluate(() => window.sim.settings({ detail: 'low' }));

    const types = await page.evaluate(() => {
      const r = {};
      for (const k of ['car', 'train', 'plane']) { window.sim.vehicle(k); window.sim.advance(0.1); r[k] = window.__controls.vehicle; }
      return r;
    });
    check('vehicle type follows the sim vehicle (car, train, plane)', types.car === 'ground/car' && /^rail\/locomotive/.test(types.train)
      && types.plane === 'aircraft/fixed-wing/light-single', types);

    // keys: the rebinding moved pitch-down from W to I; S still pitches up; D rolls right
    const readPitch = async (code) => {
      await page.keyboard.down(code);
      const v = await page.evaluate(() => { window.sim.advance(0.1, 1 / 30); return window.sim.app.input.state(); });
      await page.keyboard.up(code);
      await page.evaluate(() => window.sim.advance(0.1, 1 / 30));
      return v;
    };
    await page.click('#view', { position: { x: 640, y: 300 } }).catch(() => {});
    const keyI = await readPitch('KeyI'), keyW = await readPitch('KeyW'), keyS = await readPitch('KeyS'), keyD = await readPitch('KeyD');
    check('rebinding from the Controls app: I pitches down, W no longer does', keyI.pitch < -0.5 && Math.abs(keyW.pitch) < 0.01,
      { I: keyI.pitch, W: keyW.pitch });
    check('default keys still work: S pitches up, D rolls right', keyS.pitch > 0.5 && keyD.roll > 0.5, { S: keyS.pitch, D: keyD.roll });

    // pretend game controller: left stick right = roll right, right trigger... (standard mapping)
    const pad = await page.evaluate(() => {
      window.__pad.axes[0] = 0.8;
      window.sim.advance(0.1, 1 / 30);
      const s = window.sim.app.input.state();
      window.__pad.axes[0] = 0;
      window.sim.advance(0.1, 1 / 30);
      const s0 = window.sim.app.input.state();
      return { roll: s.roll, rest: s0.roll, devices: window.__controls.hub.list().map((d) => d.class) };
    });
    check('pretend game controller: left stick rolls the plane, centered = 0', pad.roll > 0.4 && Math.abs(pad.rest) < 0.01, pad);

    // C = cockpit camera from the designer's config
    await page.evaluate(() => window.sim.waitIdle(60000));
    await page.keyboard.press('KeyC');
    const cam = await page.evaluate(() => {
      window.sim.advance(0.2, 1 / 30);
      const app = window.sim.app, c = app.camera;
      const d = new c.position.constructor(); c.getWorldDirection(d);
      return { mode: app.camMode, fov: c.fov, lookDownDeg: +(Math.asin(-d.y) * 180 / Math.PI).toFixed(1) };
    });
    check('cockpit camera uses the config (mode, field of view, look down)', cam.mode === 'cockpit' && Math.abs(cam.fov - setup.fov) < 0.01
      && Math.abs(cam.lookDownDeg + setup.pitch) < 3, cam);
    await page.evaluate(() => window.sim.waitIdle(60000));
    await page.evaluate(() => window.sim.advance(0.05, 1 / 30));
    await shot(page, out, 'sim-cockpit-config');
    // look right with numpad 6, then numpad 5 recenters
    const look = await page.evaluate(() => {
      const c = window.sim.app.camera, d = new c.position.constructor();
      c.getWorldDirection(d); const a = Math.atan2(d.x, -d.z);
      return a;
    });
    await page.keyboard.down('Numpad6');
    const looked = await page.evaluate((a0) => {
      window.sim.advance(0.6, 1 / 30);
      const c = window.sim.app.camera, d = new c.position.constructor(); c.getWorldDirection(d);
      let da = Math.atan2(d.x, -d.z) - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      return +(da * 180 / Math.PI).toFixed(1);
    }, look);
    await page.keyboard.up('Numpad6');
    check('numpad 6 turns the head in the cockpit', Math.abs(looked) > 10, { turnedDeg: looked });
    check('no console or page errors (controls run)', errors.length === 0, errors.slice(0, 8));
    await ctx.close();

    // 3. ?controls=0: the built-in keys (W pitches down, as before)
    const { page: p2, errors: e2, ctx: ctx2 } = await openPage(browser, base + '?paused=1&controls=0');
    const off = await p2.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 1500));
      window.sim.vehicle('plane'); window.sim.advance(0.1);
      return { bridge: !!window.sim.app.input.bridge, controls: !!window.__controls };
    });
    await p2.keyboard.down('KeyW');
    const w = await p2.evaluate(() => { window.sim.advance(0.1, 1 / 30); return window.sim.app.input.state(); });
    await p2.keyboard.up('KeyW');
    check('?controls=0 keeps the built-in keys (no Controls, W still moves pitch)', !off.bridge && !off.controls && Math.abs(w.pitch) > 0.5,
      { ...off, pitch: w.pitch });
    check('no console or page errors (?controls=0)', e2.length === 0, e2.slice(0, 8));
    await ctx2.close();
  } catch (e) {
    check('run completed', false, String(e && e.stack || e));
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 1));
    const bad = results.filter((r) => !r.ok).length;
    console.log(`${results.length - bad}/${results.length} passed`);
    process.exit(bad ? 1 : 0);
  }
})();
