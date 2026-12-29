// Multi panel in the real page with two pretend panels (?multipanelmock=1): Settings section, Connect, the airplane's
// values on the digits per selector position, Identify, Disconnect & forget, and the instrument panel section still
// there. One browser session; run under the render lock at nice 19:
//   flock <lock> nice -n 19 timeout 900 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/multipanel.js <base-url> [out-dir]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); };

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'multipanel-shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors } = await openPage(browser, base + '?paused=1&multipanelmock=1', { width: 1280, height: 1000, owner: process.env.OWNER });
  const steps = (n) => page.evaluate((n) => { for (let i = 0; i < n; i++) window.sim.app.step(1 / 30); }, n);
  const settle = () => page.waitForTimeout(250);

  check('settings has both sections', await page.evaluate(() => !!document.getElementById('multiPanelSettings') && !!document.getElementById('panelSettings')
    && !document.getElementById('mpConnect').closest('[data-need]').hidden));
  await page.evaluate(() => { window.sim.vehicle('plane'); window.sim.app.togglePanel('#settings'); });
  await steps(10);
  await page.click('#mpConnect'); await page.waitForTimeout(150); await page.click('#mpConnect');
  await settle();
  const ids = await page.evaluate(() => window.sim.app.multiPanel.panels.panels.map((p) => p.id));
  check('two multi panels connected', ids.join() === 'panel 1,panel 2', ids);

  // put the airplane in the air at a known spot, then read the digits on each selector position
  const r = await page.evaluate(async () => {
    const app = window.sim.app, link = app.multiPanel, [m1, m2] = link.mock.panels, v = app.vehicle;
    const wait = (ms) => new Promise((res) => setTimeout(res, ms));
    v.onGround = false; v.speed = 50; v.throttle = 0.7; v.pitch = 0.02; v.roll = 0; v.heading = Math.PI / 2; v.y += 400;
    m1.setMode('ALT'); m2.setMode('HDG');
    const run = async (n) => { for (let i = 0; i < n; i++) { app.step(1 / 30); link.lastSend = -1e9; link.update(); } await wait(60); };
    await run(45);
    const o = { alt: m1.shown, hdg: m2.shown, plane: { ft: Math.round(v.y * 3.28084), kt: Math.round(v.speed * 1.94384), hdg: Math.round(((v.heading * 57.2958) % 360 + 360) % 360) } };
    m1.setMode('IAS'); m2.setMode('CRS'); await run(15);
    o.ias = m1.shown; o.crs = m2.shown; o.kt = Math.round(Math.abs(v.speed) * 1.94384);
    m1.setMode('VS'); await run(5); o.vs = m1.shown;
    o.leds = Object.values(m1.shown.leds).some(Boolean);
    return o;
  });
  check('ALT: altitude on top, vertical speed below', Math.abs(Number(r.alt.top) - r.plane.ft) <= 30 && r.alt.bottom.trim() !== '', r.alt);
  check('HDG: heading 3 digits, bottom blank', /^ {2}\d{3}$/.test(r.hdg.top) && Math.abs(Number(r.hdg.top) - r.plane.hdg) <= 3 && r.hdg.bottom === '     ', [r.hdg, r.plane]);
  check('IAS: airspeed in knots', Math.abs(Number(r.ias.top) - r.kt) <= 2 && r.ias.bottom === '     ', [r.ias, r.kt]);
  check('CRS: course over the ground', /^ {2}\d{3}$/.test(r.crs.top), r.crs);
  check('VS shows the same rows as ALT', r.vs.bottom.trim() !== '' && r.vs.top.trim() !== '', r.vs);
  check('button lights stay off (no autopilot in the sim)', r.leds === false);

  // the flaps lever moves the airplane's flaps one notch per push (spring-loaded: down, back to center, ...)
  const fl = await page.evaluate(async () => {
    const app = window.sim.app, m1 = app.multiPanel.mock.panels[0], v = app.vehicle;
    const wait = (ms) => new Promise((res) => setTimeout(res, ms));
    const push = async (pos) => { m1.flaps(pos); await wait(80); m1.flaps('center'); await wait(80); };
    await push('down'); await push('down'); const two = v.flapsSet;
    await push('up'); return { two, one: v.flapsSet };
  });
  check('flaps lever: two pushes down = 20°, one up = 10°', fl.two === 20 && fl.one === 10, fl);

  await page.click('#mpList .pPanel:nth-child(2) .mpIdentify');
  await settle();
  const idf = await page.evaluate(() => { const l = window.sim.app.multiPanel; l.lastSend = -1e9; l.update(); return l.mock.panels[1].shown; });
  await settle();
  check('Identify shows the panel number', (await page.evaluate(() => window.sim.app.multiPanel.mock.panels[1].shown.top)) === '    2', idf);

  // a car blanks the digits
  await page.evaluate(async () => { window.sim.vehicle('car'); });
  await steps(5);
  const car = await page.evaluate(async () => { const l = window.sim.app.multiPanel; await new Promise((r) => setTimeout(r, 3200)); l.lastSend = -1e9; l.update(); await new Promise((r) => setTimeout(r, 60)); return l.mock.panels.map((m) => m.shown.top + '|' + m.shown.bottom); });
  check('car: digits blank', car.every((s) => s === '     |     '), car);

  // the Settings section as Lewis sees it
  await page.evaluate(() => document.getElementById('multiPanelSettings').scrollIntoView());
  const el = await page.$('#multiPanelSettings');
  await el.screenshot({ path: path.join(out, 'multipanel-settings.png'), timeout: 60000 }).catch((e) => console.log('screenshot failed: ' + e.message));
  await page.click('#mpList .pPanel:nth-child(1) .mpForget');
  await settle();
  check('Disconnect & forget removes the row', await page.evaluate(() => document.querySelectorAll('#mpList .pPanel').length === 1));

  check('no page errors', errors.length === 0, errors.slice(0, 5));
  const fail = results.filter((x) => !x.ok).length;
  console.log(`multipanel: ${results.length - fail} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
