// Instrument panel in the real page with two pretend panels (?panelmock=1): Settings section, input test first,
// pairing, paging through screens, the map from loaded vector tiles, and PNGs of every screen. One browser session;
// run under the render lock at nice 19:
//   flock <lock> nice -n 19 timeout 900 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/panel.js <base-url> [out-dir]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); };

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'panel-shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors } = await openPage(browser, base + '?paused=1&panelmock=1', { width: 1280, height: 900, owner: process.env.OWNER });
  const shot = async (sel, name) => {
    const url = await page.evaluate((sel) => document.querySelector(sel).toDataURL('image/png'), sel);
    fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(url.split(',')[1], 'base64'));
  };
  const steps = (n) => page.evaluate((n) => { for (let i = 0; i < n; i++) window.sim.app.step(1 / 30); }, n);

  check('settings section present', await page.evaluate(() => !!document.getElementById('panelSettings') && !document.getElementById('pConnect').closest('[data-need]').hidden));
  await page.evaluate(() => { window.sim.vehicle('plane'); window.sim.app.togglePanel('#settings'); });
  await steps(10);

  // connect both pretend panels through the real buttons
  // one "Connect panel" click per panel asks for the screen and the buttons; Step 2 stays hidden
  await page.click('#pConnect'); await page.waitForTimeout(200); await page.click('#pConnect');
  await page.waitForTimeout(300);
  check('one Connect click per panel, no Step 2 needed', await page.evaluate(() => document.getElementById('pStep2').hidden));
  const r1 = await page.evaluate(async () => {
    const ip = window.sim.app.panel, m = ip.mock, wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const [a, b] = ip.panels.panels;
    const out = { ids: [a.id, b.id], first: [a.userData.screenId, b.userData.screenId] };
    // the second panel shows pairing number 1 and its buttons already dial 1: one press links them
    out.pairNumber = b.userData.pairNumber;
    m.panels[1].click('S1'); await wait(100);
    out.linked = [a.buttonsConnected, b.buttonsConnected];
    m.panels[0].turn('right', 2); m.panels[0].press('S4'); await wait(50);
    out.knob = a.userData.test.knobs.right;
    return out;
  });
  check('two panels, input test first, buttons linked', r1.ids.join() === 'MOCK-A,MOCK-B' && r1.first.every((s) => s === 'input-test') && r1.pairNumber === 1 && r1.linked.every(Boolean) && r1.knob === 2, r1);
  await shot('#pList .pPanel canvas', 'input-test');
  await page.evaluate(() => window.sim.app.panel.mock.panels[0].release('S4'));

  // leave the test on panel A and page through the airplane screens; keep PNGs of each
  const planeIds = await page.evaluate(async () => {
    const ip = window.sim.app.panel, m = ip.mock.panels[0], a = ip.panels.panels[0];
    m.press('UP'); m.press('DOWN'); m.release('UP'); m.release('DOWN');
    return ip.screens().map((s) => s.id).concat([ip.current(a).id]);
  });
  check('UP + DOWN leaves the test, airplane starts on airspeed', planeIds[planeIds.length - 1] === 'airspeed', planeIds);
  for (let i = 0; i < planeIds.length - 1; i++) {
    await page.evaluate((i) => { const ip = window.sim.app.panel; const a = ip.panels.panels[0]; ip.show(a, ip.screens()[i].id); ip.lastSend = -1e9; ip.update(); }, i);
    await shot('#pList .pPanel canvas', 'plane-' + planeIds[i]);
  }
  // the panel got the same picture as the page mirror
  await page.waitForTimeout(600);
  const same = await page.evaluate(() => {
    const ip = window.sim.app.panel, a = ip.panels.panels[0], m = ip.mock.panels[0];
    const d = a.userData.ctx.getImageData(0, 0, 320, 240).data;
    let diff = 0;
    for (const [x, y] of [[178, 120], [40, 40], [300, 200], [120, 60]]) { const p = m.pixel(x, y), i = (y * 320 + x) * 4; diff += Math.abs(p[0] - d[i]) + Math.abs(p[1] - d[i + 1]) + Math.abs(p[2] - d[i + 2]); }
    return { diff, frames: m.frames.length, leds: m.leds };
  });
  check('panel picture equals the mirror; LEDs follow the screen', same.diff === 0 && same.frames > 3 && same.leds[7] === true, same);

  // car on the roads: map from loaded vector tiles
  await page.evaluate(() => window.sim.vehicle('car'));
  await page.evaluate(() => window.sim.waitIdle(60000));
  await steps(5);
  const car = await page.evaluate(() => {
    const ip = window.sim.app.panel, a = ip.panels.panels[0];
    const ids = ip.screens().map((s) => s.id);
    ip.show(a, 'map'); ip.lastSend = -1e9; ip.update();
    const tiles = [...window.sim.app.vec.tiles.values()].filter((t) => t.state === 'loaded').length;
    return { ids, tiles, cur: ip.current(a).id };
  });
  check('car screens and map with loaded roads', car.ids.join() === 'speedometer,fuel,map' && car.tiles > 0, car);
  await shot('#pList .pPanel canvas', 'car-map');
  for (const id of ['speedometer', 'fuel']) {
    await page.evaluate((id) => { const ip = window.sim.app.panel; ip.show(ip.panels.panels[0], id); ip.lastSend = -1e9; ip.update(); }, id);
    await shot('#pList .pPanel canvas', 'car-' + id);
  }

  // Santa's sleigh
  await page.evaluate(() => window.sim.vehicle('santa'));
  await steps(30);
  for (const id of ['sleigh-flight', 'sleigh-presents']) {
    await page.evaluate((id) => { const ip = window.sim.app.panel; ip.show(ip.panels.panels[0], id); ip.lastSend = -1e9; ip.update(); }, id);
    await shot('#pList .pPanel canvas', id);
  }
  await shot('#pPreview', 'settings-preview');

  check('no page errors', errors.length === 0, errors.slice(0, 5));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? `FAIL ${failed}` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
