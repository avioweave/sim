// Material ground screenshots + checks (web/js/material.js). Same shots work on a site without the material layer
// (the "before" build), so the two runs compare frame for frame.
//   NODE_PATH=<dir with playwright-core> node tests/browser/material-ground.js <site-url> <out-dir> [--expect-material]
// Shots: plane over downtown, plane at the airport, car on Main Street, overhead county view, free view over
// downtown at ~1.2 km. With --expect-material it also checks that the package loaded, drawn terrain tiles carry class
// tiles, no request failed and no console errors.
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

async function shot(page, out, name) {
  const url = await page.evaluate(() => document.getElementById('view').toDataURL('image/png'));
  const p = path.join(out, name + '.png');
  fs.writeFileSync(p, Buffer.from(url.split(',')[1], 'base64'));
  const g = await page.evaluate(() => window.sim.ground?.() || null);
  console.log('shot', p, JSON.stringify(g));
  return g;
}

const settle = async (page, ms = 90000) => {
  await page.evaluate((m) => window.sim.waitIdle(m), ms);
  await page.evaluate(() => window.sim.advance(0.2, 0.1));
  await page.evaluate((m) => window.sim.waitIdle(m), 30000);
};

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || 'material-shots';
  const expect = process.argv.includes('--expect-material');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch();
  const { page, errors, failed } = await openPage(browser, base + '?paused=1&date=2026-07-15', { width: 1280, height: 720 });
  try {
    await page.evaluate(() => window.sim.settings({ detail: 'medium', tod: 13 }));
    const g0 = await page.evaluate(() => window.sim.ground?.() || null);
    if (expect) check('maps base configured, ground = material', g0 && g0.mode === 'material' && g0.base, g0);

    // car on Main Street, heading east
    await page.evaluate(() => {
      window.sim.vehicle('car'); window.sim.teleport('downtown');
      const v = window.sim.app.vehicle; v.heading = Math.PI / 2; v.spawn(v.e, v.n, v.heading); window.sim.advance(0.2);
    });
    await settle(page);
    await page.evaluate(() => { window.sim.setInput({ throttle: 0.4 }); for (let i = 0; i < 20; i++) window.sim.advance(0.1, 0.1); window.sim.setInput(null); });
    await settle(page);
    await shot(page, out, 'car-main-street');

    // plane on the runway at the airport (chase camera), then a few seconds after takeoff roll
    await page.evaluate(() => { window.sim.vehicle('plane'); window.sim.advance(2, 0.1); });
    await settle(page);
    await shot(page, out, 'plane-at-airport');

    // plane over downtown at ~380 m
    await page.evaluate(() => {
      const app = window.sim.app, v = app.vehicle, P = app.manifest.places.find((p) => p.id === 'downtown');
      v.e = P.e - 1800; v.n = P.n - 300; v.heading = Math.PI / 2 - 0.1; v.y = app.terrain.height(v.e, v.n, 300) + 380;
      v.onGround = false; v.speed = 50; v.pitch = 0; v.roll = 0; v.throttle = 0.7; window.sim.advance(2, 0.1);
    });
    await settle(page);
    await page.evaluate(() => window.sim.advance(1, 0.1));
    await settle(page, 60000);
    const gp = await shot(page, out, 'plane-over-downtown');
    if (expect) check('plane view: drawn terrain tiles use class tiles', gp && gp.drawnWithClasses > gp.drawn * 0.5, gp);

    // free view over downtown, ~1.2 km out
    await page.evaluate(() => { const P = window.sim.app.manifest.places.find((p) => p.id === 'downtown'); window.sim.freeView({ e: P.e, n: P.n, dist: 1200, yaw: 0.3, pitch: 0.6 }); window.sim.advance(0.5); });
    await settle(page);
    await shot(page, out, 'free-view-downtown');

    // overhead county view
    await page.evaluate(() => { window.sim.freeView({ e: -2000, n: -3000, dist: 18000, yaw: 0.5, pitch: 0.75 }); window.sim.advance(0.5); });
    await settle(page);
    const gc = await shot(page, out, 'free-view-county-far');
    if (expect) check('county view: drawn terrain tiles use class tiles', gc && gc.drawnWithClasses > gc.drawn * 0.5, gc);

    if (expect) {
      check('no failed requests', failed.length === 0, failed.slice(0, 10));
      check('no console or page errors', errors.length === 0, errors.slice(0, 10));
    } else console.log('errors', JSON.stringify(errors.slice(0, 5)), 'failed', JSON.stringify(failed.slice(0, 5)));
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
