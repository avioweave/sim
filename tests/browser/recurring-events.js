// Recurring events (events/recurring.js, merry-market.js, burns-night.js, oktoberfest.js): one browser session.
//   - on a plain day (2026-12-26) no event is shown;
//   - each event forced (sim.events(id, {})): shown, sim date = its next date, its group in the scene with drawn
//     pixels at the venue (render with the group hidden vs shown, count changed pixels); ending it restores the date,
//     time of day and night setting and removes the group;
//   - auto: setting the sim date to an event date shows it (props only, time of day untouched), another date hides it;
//   - the Christmas Parade camera tour: shots along the procession; units move between shots;
//   - no page errors or console errors.
//   flock <lock> nice -n 19 timeout 2400 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/recurring-events.js <base-url> [out-dir]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok, info }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); };

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'recurring-event-shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const t0 = Date.now();
  try {
    const { page, errors, failed } = await openPage(browser, base + '?paused=1&date=2026-12-26', { width: 960, height: 540, owner: process.env.OWNER });
    const shot = (name) => page.evaluate(() => { const a = window.sim.app; a.render(); return a.renderer.domElement.toDataURL('image/png'); })
      .then((u) => { const p = path.join(out, name + '.png'); fs.writeFileSync(p, Buffer.from(u.split(',')[1], 'base64')); console.log('shot', p); return p; });
    const idle = (ms = 90000) => page.evaluate((ms) => window.sim.waitIdle(ms), ms);
    // step the sim without rendering, yielding so tile fetches land (skill: never a synchronous advance loop)
    const step = (seconds, dt = 1 / 10) => page.evaluate(async ({ seconds, dt }) => {
      const a = window.sim.app;
      for (let t = 0; t < seconds; t += dt) { a.step(dt); if (Math.floor(t + dt) !== Math.floor(t)) await new Promise((r) => setTimeout(r, 30)); }
    }, { seconds, dt });
    const inScene = () => page.evaluate(() => window.sim.app.scene.children.filter((c) => c.name.startsWith('event:')).map((c) => c.name));
    // pixels changed by drawing the event group (camera fixed, render hidden vs shown)
    const coverage = (id) => page.evaluate((id) => {
      const a = window.sim.app, g = a.scene.children.find((c) => c.name === 'event:' + id);
      if (!g) return -1;
      const W = a.renderer.domElement.width, H = a.renderer.domElement.height, gl = a.renderer.getContext();
      const grab = () => { a.render(); const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
      const v0 = g.visible; g.visible = false; const off = grab(); g.visible = v0 || true; const on = grab(); g.visible = v0;
      let n = 0; for (let i = 0; i < off.length; i += 4) if (Math.abs(off[i] - on[i]) + Math.abs(off[i + 1] - on[i + 1]) + Math.abs(off[i + 2] - on[i + 2]) > 30) n++;
      return n;
    }, id);

    await idle(60000);
    let list = await page.evaluate(() => window.sim.events());
    check('three events registered', list.length === 3 && ['merry-market', 'burns-night', 'oktoberfest'].every((id) => list.some((e) => e.id === id)), list.map((e) => `${e.id} next ${e.next}`));
    check('plain day: no event shown', list.every((e) => !e.shown) && (await inScene()).length === 0, list.map((e) => e.shown));
    const menu = await page.evaluate(() => [...document.querySelectorAll('#events button')].map((b) => b.textContent));
    check('Events menu lists start / tour / end buttons', menu.filter((t) => /Merry Market|Burns Night|Oktoberfest/.test(t)).length >= 7, menu);

    const expect = { 'merry-market': '2027-12-04', 'burns-night': '2027-02-06', 'oktoberfest': '2027-09-25' };
    for (const id of Object.keys(expect)) {
      const s = await page.evaluate((id) => window.sim.events(id, {}), id);
      const st = await page.evaluate(() => ({ tod: window.sim.app.settings.tod, night: window.sim.app.settings.night, date: window.sim.app.simDate.iso() }));
      check(`${id}: forced on ${expect[id]}`, s.shown === 'forced' && st.date === expect[id], { ...st, shown: s.shown });
      await idle(90000);
      await step(3);
      await idle(30000);
      const s2 = await page.evaluate((id) => window.sim.events(id), id);
      check(`${id}: props on fine ground`, s2.heightsZ >= 16, s2);
      const px = await coverage(id);
      check(`${id}: visible when forced (changed pixels)`, px > 2000, px);
      await shot(`${id}-forced`);
      if (id === 'burns-night') {   // eye-level look at the door and the piper (free view can't come closer than 25 m)
        const pa = s2.piperAt;
        check('burns-night: wall found in the building layer', s2.wallOut !== null && Math.abs(s2.wallOut) < 4, s2.wallOut);
        await page.evaluate((pa) => {
          const a = window.sim.app, o = [0.88, 0.47], d = [-0.47, 0.88];
          a.camera.position.set(pa[0] + o[0] * 7 + d[0] * 3, pa[2] + 1.9, -(pa[1] + o[1] * 7 + d[1] * 3));
          a.camera.lookAt(pa[0], pa[2] + 1.2, -pa[1]);
          a.camera.updateMatrixWorld();
        }, pa);
        await shot('burns-night-piper');
      }
      if (id === 'oktoberfest') {
        await page.evaluate(() => { const a = window.sim.app; a.free.e = -26; a.free.n = 82; a.free.dist = 40; a.free.pitch = 0.3; a.updateFree(0, { throttle: 0, steer: 0, throttleDelta: 0 }); });
        await idle(30000);
        await shot('oktoberfest-front-and-garden');
      }
      await page.evaluate((id) => window.sim.events(id, false), id);
      const back = await page.evaluate(() => ({ date: window.sim.app.simDate.iso(), tod: window.sim.app.settings.tod, night: window.sim.app.settings.night }));
      check(`${id}: ended, date/time restored, props gone`, back.date === '2026-12-26' && back.tod === 14 && back.night === false && !(await inScene()).includes('event:' + id), back);
    }

    // auto mode: date alone turns an event on, leaves the time alone
    await page.evaluate(() => { const a = window.sim.app; a.settings.tod = 18; a.applySettings(); window.sim.date('2027-02-06'); a.step(1 / 30); });
    const auto = await page.evaluate(() => window.sim.events());
    check('auto: Burns Night shows on its date, the others stay off', auto.find((e) => e.id === 'burns-night').shown === 'auto' && auto.filter((e) => e.shown).length === 1, auto.map((e) => e.shown));
    await page.evaluate(() => window.sim.freeView({ e: 0, n: 80, dist: 45, yaw: -1.7, pitch: 0.25 }));
    await idle(30000);
    await shot('burns-night-auto-6pm');
    await page.evaluate(() => { window.sim.date('2026-12-26'); window.sim.app.step(1 / 30); });
    check('auto: another date hides it', (await page.evaluate(() => window.sim.events())).every((e) => !e.shown) && (await inScene()).length === 0);
    await page.evaluate(() => { const a = window.sim.app; a.settings.tod = 14; a.applySettings(); });

    // Christmas Parade camera tour
    await page.evaluate(() => window.sim.events('merry-market', { tour: true }));
    const pos = [];
    for (const [t, name] of [[4, 'parade-tour-01-commons'], [22, 'parade-tour-02-fire-engines'], [24, 'parade-tour-03-band-floats'], [24, 'parade-tour-04-santa']]) {
      await step(t);
      await idle(40000);
      pos.push(await page.evaluate(() => window.sim.events('merry-market').head));
      await shot(name);
    }
    const tourState = await page.evaluate(() => ({ tour: !!window.sim.app.tourState, s: window.sim.events('merry-market') }));
    check('parade tour: procession moves along the route', pos[3] > pos[0] + 50, pos);
    check('parade tour: units drawn', tourState.s.unitsVisible >= 10, tourState.s);
    await page.evaluate(() => window.sim.events('merry-market', false));

    check('no page errors', errors.length === 0, errors.slice(0, 5));
    check('no failed requests', failed.length === 0, failed.slice(0, 5));
  } catch (e) {
    check('exception', false, String(e.stack || e));
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ seconds: (Date.now() - t0) / 1000, results }, null, 1));
    const bad = results.filter((r) => !r.ok).length;
    console.log(`${results.length - bad}/${results.length} passed in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    process.exit(bad ? 1 : 0);
  }
})();
