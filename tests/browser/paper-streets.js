// Paper streets browser check + screenshots near Samuels Public Library: the new subdivision streets (Noble Ter,
// Rutherford Dr) draw as a graded strip with no paint, the ROAD CLOSED barricade stands where Rutherford Dr meets the
// open road, the HUD names the street "(under construction)". Works against old tiles too (then it just reports and
// takes the "before" shots).
//   NODE_PATH=<dir with playwright-core> OWNER=<login> node tests/browser/paper-streets.js <base-url> <out-dir> [tag]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}
async function shot(page, out, name) {
  await page.evaluate(() => window.sim.waitIdle(90000));
  const url = await page.evaluate(() => { window.sim.advance(0.05); return window.sim.app.renderer.domElement.toDataURL('image/png'); });
  fs.writeFileSync(path.join(out, name), Buffer.from(url.split(',')[1], 'base64'));
  console.log('shot', path.join(out, name));
}

// Rutherford Dr meets the open road at (275.8, -1308.4); the street runs north (heading 0.163 rad) into the site
const J = [275.8, -1308.4], HD = 0.163;

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || 'paper-streets-shots';
  const tag = process.argv[4] || 'after';
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors, failed } = await openPage(browser, base + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  try {
    await page.evaluate(({ J, HD }) => {
      window.sim.settings({ tod: 13, night: false, minimap: false });
      window.sim.vehicle('car');
      const app = window.sim.app, v = app.vehicle;
      v.spawn(J[0] - Math.sin(HD) * 26, J[1] - Math.cos(HD) * 26, HD); app.camSmooth = null; app.camOff = null;
      window.sim.advance(0.3);
    }, { J, HD });
    for (let i = 0; i < 3; i++) { await page.evaluate(() => window.sim.waitIdle(90000)); await page.evaluate(() => window.sim.advance(0.2)); }
    const info = await page.evaluate(({ J, HD }) => {
      const app = window.sim.app;
      let closedRoads = [], closures = 0, barricades = 0;
      for (const t of app.vec.tiles.values()) {
        if (t.state !== 'loaded') continue;
        for (const r of t.data.roads) if (r[4] && r[4].st) closedRoads.push([r[0], r[4].st]);
      }
      if (app.roads.closures) for (const g of app.roads.closures.items.values()) { closures++; if (g.userData.kind === 'barricade') barricades++; }
      const v = app.vehicle;
      v.spawn(J[0] + Math.sin(HD) * 60, J[1] + Math.cos(HD) * 60, HD); window.sim.advance(0.1);
      const onStrip = window.sim.hud().place;
      const road = app.vec.nearestRoad(v.e, v.n, 30);
      v.spawn(J[0] - Math.sin(HD) * 26, J[1] - Math.cos(HD) * 26, HD); app.camSmooth = null; app.camOff = null; window.sim.advance(0.1);
      return { closedRoads, closures, barricades, onStrip, road: road && { name: road.name, attrs: road.attrs }, pieces: app.roads.pieces.size };
    }, { J, HD });
    console.log(JSON.stringify(info));
    if (tag !== 'before') {
      check('Noble Ter and Rutherford Dr are closed (st=uc) in the loaded tiles',
        ['Noble Ter (under construction)', 'Rutherford Dr (under construction)'].every((n) => info.closedRoads.some((r) => r[0] === n && r[1] === 'uc')), info.closedRoads);
      check('a barricade stands where Rutherford Dr meets the open road', info.barricades >= 1, { closures: info.closures, barricades: info.barricades });
      check('HUD names the street "(under construction)" on the strip', /under construction/.test(info.onStrip), info.onStrip);
    }
    await page.evaluate(() => { const a = window.sim.app; a.orbitYaw = 0; a.orbitPitch = 0.16; a.zoom = 1.3; a.camSmooth = null; a.camOff = null; window.sim.advance(0.1); });
    await shot(page, out, `paper-${tag}-car.png`);
    await page.evaluate(() => { window.sim.freeView({ e: 290, n: -1190, dist: 260, yaw: 0, pitch: 1.35 }); window.sim.advance(0.1); });
    await shot(page, out, `paper-${tag}-overhead.png`);
    await page.evaluate(() => { window.sim.freeView({ e: 300, n: -1240, dist: 110, yaw: 0.35, pitch: 0.55 }); window.sim.advance(0.1); });
    await shot(page, out, `paper-${tag}-oblique.png`);
  } catch (e) {
    check('scenario ran', false, String(e && e.stack || e));
  }
  check('no page errors', errors.length === 0, errors.slice(0, 5));
  check('no failed requests', failed.length === 0, failed.slice(0, 5));
  fs.writeFileSync(path.join(out, `paper-${tag}-results.json`), JSON.stringify(results, null, 1));
  await browser.close();
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})();
