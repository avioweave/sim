// Rail look before / after: the same free-view spots and a train chase, screenshotted on any site (static demo or
// live), so two builds can be compared side by side (AvioWeave Railroad library swap).
//   NODE_PATH=<dir with playwright-core> GPU=1 node tests/browser/railroad-compare.js <site-url> <out-dir>
const { launch, openPage } = require('./lib.js');
const fs = require('fs');
const path = require('path');

const SPOTS = [
  ['truss-river-bridge', { e: 202.0, n: 2995.0, dist: 230, yaw: 0.6, pitch: 0.3 }],
  ['deck-girder-bridge', { e: -13680.9, n: -12406.2, dist: 150, yaw: 1.2, pitch: 0.28 }],
  ['yard', { e: 1423.1, n: 7700.9, dist: 160, yaw: 0.4, pitch: 0.6 }],
  ['bumper', { e: 1847.1, n: 8523.4, dist: 28, yaw: 2.2, pitch: 0.35 }],
  ['switch', { e: -9836.3, n: -8890.5, dist: 26, yaw: 0.8, pitch: 0.45 }],
  ['track-close', { e: -9700, n: -8780, dist: 9, yaw: 0.9, pitch: 0.4 }],
  ['altitude', { e: 1423.1, n: 7700.9, dist: 1600, yaw: 0.3, pitch: 0.95 }],
];

(async () => {
  const [base, out] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: !!process.env.GPU });
  const { page, errors, failed } = await openPage(browser, base.replace(/\/?$/, '/') + '?paused=1', { width: 1280, height: 720 });
  const shot = async (name) => {
    await page.evaluate(() => window.sim.waitIdle(90000));
    await page.evaluate(() => { window.sim.app.updateWorld(); window.sim.advance(1 / 30); });
    await page.evaluate(() => window.sim.waitIdle(60000));
    for (let i = 0; i < 4; i++) await page.evaluate(() => { window.sim.app.updateWorld(); window.sim.advance(1 / 30); });
    const url = await page.evaluate(() => document.getElementById('view').toDataURL('image/png'));
    fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(url.split(',')[1], 'base64'));
    const st = await page.evaluate(() => ({ calls: window.sim.app.renderer.info.render.calls, tris: window.sim.app.renderer.info.render.triangles }));
    console.log('shot', name, JSON.stringify(st));
  };
  try {
    await page.evaluate(() => window.sim.settings({ detail: 'medium' }));
    for (const [name, o] of SPOTS) {
      await page.evaluate((v) => { window.sim.freeView(v); window.sim.app.updateFree(0, { throttle: 0, steer: 0, throttleDelta: 0 }); }, o);
      await shot(name);
    }
    // the train, chase camera, rolling a few seconds
    await page.evaluate(() => { window.sim.vehicle('train'); const v = window.sim.app.vehicle; v.speed = 10; window.sim.setInput({ throttle: 0.4 }); });
    await page.evaluate(async () => { for (let i = 0; i < 6; i++) { window.sim.advance(1, 0.05); await new Promise((r) => setTimeout(r, 50)); } });
    await page.evaluate(() => { const app = window.sim.app; app.camMode = 'chase'; app.zoom = 0.8; app.orbitYaw = 2.6; app.orbitPitch = 0.25; app.updateHUD(); });
    await shot('train-chase');
    await page.evaluate(() => { const app = window.sim.app; app.camMode = 'chase'; app.zoom = 0.45; app.orbitYaw = 1.4; app.orbitPitch = 0.12; app.updateHUD(); });
    await shot('train-side');
  } catch (e) { console.error(e); errors.push(String(e)); }
  console.log('errors', JSON.stringify(errors.slice(0, 5)), 'failed', JSON.stringify(failed.slice(0, 5)));
  await browser.close();
  process.exit(errors.length || failed.length ? 1 : 0);
})();
