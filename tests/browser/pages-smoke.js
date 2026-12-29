// Smoke test + screenshots for the static GitHub Pages demo (no server, no owner header, no aerial layer).
//   NODE_PATH=<dir with playwright-core> node tests/browser/pages-smoke.js <site-url> [out-dir]
// e.g. https://lewismoten.github.io/avioweave-sim/  (or a local copy served under /avioweave-sim/)
// Checks: the page loads in static mode, terrain tiles stream from the sub-path, no console/page errors and no
// failed requests, nothing requested from the server-only paths (/api, tex, aerial), the car and the plane spawn and
// move, the airport surfaces load and the plane spawns on the painted runway. Screenshots: plane over downtown, free view of the county from far away, car on Main Street.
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
  const st = await page.evaluate(() => {
    const c = document.getElementById('view'), w = 96, h = 54, t = document.createElement('canvas');
    t.width = w; t.height = h; const g = t.getContext('2d'); g.drawImage(c, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data; let s = 0, s2 = 0, black = 0;
    for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; s += l; s2 += l * l; if (l < 8) black++; }
    const n = d.length / 4, m = s / n; return { mean: Math.round(m), std: Math.round(Math.sqrt(s2 / n - m * m)), black: +(black / n).toFixed(3) };
  });
  console.log('shot', p, JSON.stringify(st));
  return st;
}

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || 'pages-shots';
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch();
  const { page, errors, requests, failed } = await openPage(browser, base + '?paused=1', { width: 1280, height: 720 });
  try {
    const mode = await page.evaluate(() => ({ static: window.sim.app.static, tex: !!window.sim.app.manifest.layers.tex,
      minimap: !document.getElementById('minimap').hidden, lede: document.querySelector('.landing .lede').textContent }));
    check('static mode detected (no tex/aerial, minimap hidden)', mode.static && !mode.tex && !mode.minimap, mode);
    await page.evaluate(() => window.sim.settings({ detail: 'medium' }));

    // car on Main Street (downtown place = East Main St), heading east, drive a few seconds
    const car = await page.evaluate(() => {
      const s0 = window.sim.vehicle('car'); window.sim.teleport('downtown');
      const v = window.sim.app.vehicle; v.heading = Math.PI / 2; v.spawn(v.e, v.n, v.heading); window.sim.advance(0.2); return { s0, s: window.sim.state() };
    });
    await page.evaluate(() => window.sim.waitIdle(60000));
    const carRun = await page.evaluate(() => {
      const a = window.sim.state(); window.sim.setInput({ throttle: 0.5 });
      for (let i = 0; i < 40; i++) window.sim.advance(0.1, 0.1);
      window.sim.setInput(null); const b = window.sim.state(); return { a, b, hud: window.sim.hud() };
    });
    await page.evaluate(() => window.sim.waitIdle(60000));
    const carMoved = Math.hypot(carRun.b.e - carRun.a.e, carRun.b.n - carRun.a.n);
    check('car spawns and drives', car.s.vehicle === 'car' && carMoved > 5 && Math.abs(carRun.b.y - carRun.b.surface) < 2,
      { moved: Math.round(carMoved), gap: +(carRun.b.y - carRun.b.surface).toFixed(2), road: carRun.hud.place });
    await shot(page, out, 'car-main-street');

    // plane: spawns on the runway, then fly it over downtown at ~350 m
    const pl = await page.evaluate(() => { const s = window.sim.vehicle('plane'); window.sim.advance(0.2); return s; });
    check('plane spawns at the airport', pl.vehicle === 'plane' && pl.onGround, { e: Math.round(pl.e), n: Math.round(pl.n) });
    // painted runway (web/js/airport.js): the layer loads and the spawn point is on the runway pavement
    const apt = await page.evaluate(async () => {
      const app = window.sim.app;
      for (let i = 0; i < 100 && app.manifest.airport && !app.airport; i++) await new Promise((r) => setTimeout(r, 100));
      const v = app.vehicle;
      return { listed: !!app.manifest.airport, loaded: !!app.airport, onRunway: !!app.airport?.onRunway(v.e, v.n) };
    });
    check('airport surfaces load and the plane spawns on the painted runway', apt.listed && apt.loaded && apt.onRunway, apt);
    await page.evaluate(() => {
      const app = window.sim.app, v = app.vehicle, P = app.manifest.places.find((p) => p.id === 'downtown');
      v.e = P.e - 1800; v.n = P.n - 300; v.heading = Math.PI / 2 - 0.1; v.y = app.terrain.height(v.e, v.n, 300) + 380;
      v.onGround = false; v.speed = 50; v.pitch = 0; v.roll = 0; v.throttle = 0.7; window.sim.advance(2, 0.1);
    });
    await page.evaluate(() => window.sim.waitIdle(90000));
    const plRun = await page.evaluate(() => { window.sim.advance(1, 0.1); return window.sim.state(); });
    await page.evaluate(() => window.sim.waitIdle(60000));
    check('plane flies (airborne, moving)', !plRun.onGround && plRun.speed > 30 && plRun.y - plRun.ground > 100, { agl: Math.round(plRun.y - plRun.ground), speed: +plRun.speed.toFixed(1) });
    await shot(page, out, 'plane-over-downtown');

    // free view of the county from far away
    await page.evaluate(() => { window.sim.freeView({ e: -2000, n: -3000, dist: 18000, yaw: 0.5, pitch: 0.75 }); window.sim.advance(0.5); });
    await page.evaluate(() => window.sim.waitIdle(90000));
    await page.evaluate(() => window.sim.advance(0.2));
    await page.evaluate(() => window.sim.waitIdle(30000));
    const far = await shot(page, out, 'free-view-county-far');
    check('far free view renders terrain', far.black < 0.05 && far.std > 8, far);

    const st = await page.evaluate(() => window.sim.stats());
    const terr = requests.filter((u) => /\/t\/v\d+\/terrain\//.test(u));
    const sub = new URL(base).pathname;
    check('terrain tiles stream from the sub-path', terr.length > 20 && terr.every((u) => new URL(u).pathname.startsWith(sub)),
      { terrain_requests: terr.length, loaded: st.terrain.loaded, failed: st.terrain.failed, sample: terr.slice(0, 2) });
    const layers = {};
    for (const u of requests) { const m = /\/t\/v\d+\/([a-z]+)\//.exec(u); if (m) layers[m[1]] = (layers[m[1]] || 0) + 1; }
    console.log('requests per layer', JSON.stringify(layers));
    const server = requests.filter((u) => /\/api\/|\/tex\/|\/aerial\/|healthz|\/videos/.test(u));
    check('no server-only requests (api, tex, aerial, videos)', server.length === 0, server.slice(0, 5));
    check('no failed requests', failed.length === 0, failed.slice(0, 10));
    check('no console or page errors', errors.length === 0, errors.slice(0, 10));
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
