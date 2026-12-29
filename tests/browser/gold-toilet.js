// The golden throne / traveling gold toilet (web/js/goldtoilet/, models/gold-toilet.js): one browser session.
//   - in season (sim date a Wednesday in the 2027 stretch, May 24 - June 20): this week's spot is on the ground and the toilet is drawn there
//     (pixels change with it hidden vs shown) from a walk-up view, the street and a low pass on a sunny day (glint on)
//   - top-down close-ups of both plantings (2027 = '2021' style, 2028 = '2022' style), the notice in place
//   - label on approach and on hover (hover card with the description, host never named)
//   - "Found it!" toast when the car comes within 15 m; the find is stored per week in localStorage
//   - Places > Landmarks hint (general area only); move-day welcome group (Monday 10 am - 2 pm)
//   - off season (2026-12-26): hidden, hint "in storage"; sim.goldToilet({force}) brings it out;
//     ?toiletWeek=YYYY-Www and ?event=golden-throne pages
//   flock <lock> nice -n 19 timeout 1800 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/gold-toilet.js <base-url> [out-dir]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok, info }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); };

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'gold-toilet-shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  try {
    const { page, errors, failed } = await openPage(browser, base + '?paused=1', { width: 960, height: 540, owner: process.env.OWNER });
    await page.waitForFunction(() => window.sim.goldToilet, null, { timeout: 30000 });
    const shot = async (name, dom = false) => {
      const p = path.join(out, name + '.png');
      if (dom) {
        try { await page.evaluate(() => window.sim.app.render()); await page.screenshot({ path: p, timeout: 60000 }); return p; } catch (e) { console.log('page.screenshot failed, canvas only', e.message); }
      }
      const u = await page.evaluate(() => { const a = window.sim.app; a.render(); return a.renderer.domElement.toDataURL('image/png'); });
      fs.writeFileSync(p, Buffer.from(u.split(',')[1], 'base64'));
      return p;
    };
    await page.evaluate(() => { window.sim.app.simDate.set('2027-05-26'); window.sim.settings({ tod: 12, night: false }); window.sim.app.landmarks.update(0); });
    const info0 = await page.evaluate(() => window.sim.goldToilet());
    check('in season: this week is picked from the sim date', info0.active && info0.key === '2027-W21' && info0.planting === '2021', { key: info0.key, monday: info0.monday, hint: info0.hint, planting: info0.planting, notice: info0.notice });
    // camera at distance d in front of the toilet (along its facing), height h above its ground, looking at it
    const camAt = (d, h, side = 0) => page.evaluate(async ({ d, h, side }) => {
      const a = window.sim.app, gt = a.goldToilet;
      if (a.mode !== 'free') window.sim.freeView({ e: gt.e, n: gt.n, dist: Math.max(20, d) });
      a.free.e = gt.e; a.free.n = gt.n;
      const f = (gt.spot.face + side) * Math.PI / 180;
      for (let k = 0; k < 2; k++) {
        a.updateWorld();
        await window.sim.waitIdle(60000);
        const y = gt.y ?? a.terrain.height(gt.e, gt.n, 200);
        a.camera.position.set(gt.e + Math.sin(f) * d, y + h, -(gt.n + Math.cos(f) * d));
        a.camera.lookAt(gt.e, y + 0.45, -gt.n);
        a.camera.updateMatrixWorld();
        a.landmarks.update(0);
      }
      return window.sim.goldToilet();
    }, { d, h, side });
    // pixels changed by drawing the toilet (label hidden) in a box around it
    const coverage = () => page.evaluate(() => {
      const a = window.sim.app, gt = a.goldToilet, W = a.renderer.domElement.width, H = a.renderer.domElement.height;
      const grab = (on) => { a.landmarks.update(0); gt.obj.visible = on; gt.label.visible = false; a.render(); const gl = a.renderer.getContext(), px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
      const off = grab(false), on = grab(true);
      const THREE = a.camera.position.constructor;
      const p = new THREE(gt.e, gt.y + 0.4, -gt.n).project(a.camera);
      const cx = Math.round((p.x * 0.5 + 0.5) * W), cy = Math.round((p.y * 0.5 + 0.5) * H);
      let changed = 0;
      for (let y = Math.max(0, cy - 60); y < Math.min(H, cy + 60); y++) for (let x = Math.max(0, cx - 60); x < Math.min(W, cx + 60); x++) {
        const i = (y * W + x) * 4;
        if (Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]) > 24) changed++;
      }
      a.landmarks.update(0);
      return { screen: [cx, H - cy], inFrame: Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1, changed };
    });

    // 1. walk-up view, 4 m in front, eye height
    let i1 = await camAt(2.6, 1.5, 18);
    check('toilet on the ground at this week\'s spot', i1.visible && Number.isFinite(i1.y), { e: +i1.e.toFixed(1), n: +i1.n.toFixed(1), y: i1.y, face: i1.face, lidUp: i1.lidUp });
    let c1 = await coverage();
    check('toilet drawn (walk-up)', c1.inFrame && c1.changed > 400, c1);
    check('label shows on approach', i1.labelVisible, { dist: +i1.dist.toFixed(1) });
    console.log('shot', await shot('01-walk-up'));
    // 2. from the street (driver's eye, 22 m)
    const i2 = await camAt(22, 1.3, 0);
    const c2 = await coverage();
    check('toilet visible from the street', c2.inFrame && c2.changed > 20, c2);
    console.log('shot', await shot('02-from-the-street'));
    // 3. low pass on a sunny day: 400 m out, 150 m up; glint at a twinkle peak
    await camAt(320, 170, 0);
    const g3 = await page.evaluate(() => { const gt = window.sim.app.goldToilet; gt.t = 0.9; window.sim.app.landmarks.update(0); return window.sim.goldToilet(); });
    const gp = await page.evaluate(() => {
      const a = window.sim.app, gt = a.goldToilet, W = a.renderer.domElement.width, H = a.renderer.domElement.height;
      const grab = (on) => { gt.t = 0.9; a.landmarks.update(0); if (!on) gt.glint.visible = false; a.render(); const gl = a.renderer.getContext(), px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
      const off = grab(false), on = grab(true);
      let changed = 0, cx = W / 2, cy = H / 2;
      for (let y = cy - 30; y < cy + 30; y++) for (let x = cx - 30; x < cx + 30; x++) { const i = (y * W + x) * 4; if (on[i] + on[i + 1] + on[i + 2] - off[i] - off[i + 1] - off[i + 2] > 30) changed++; }
      a.landmarks.update(0);
      return changed;
    });
    check('glint on in sunshine from a low pass', g3.glint > 0.2 && gp > 15, { glint: g3.glint, glintPx: gp, dist: Math.round(g3.dist), labelVisible: g3.labelVisible });
    console.log('shot', await shot('03-low-pass-glint'));
    const night = await page.evaluate(() => { window.sim.settings({ night: true }); window.sim.app.landmarks.update(0); const g = window.sim.goldToilet().glint; window.sim.settings({ night: false, tod: 12 }); return g; });
    check('no glint at night', night === 0, { glint: night });
    // 3b. top-down close-ups: flowers in the bowl and tank (2027 = '2021' planting), notice in place
    const topShot = async (name) => {
      const i = await camAt(0.25, 2.3, 0);
      await page.evaluate(() => { const a = window.sim.app, gt = a.goldToilet; a.camera.lookAt(gt.e, gt.y + 0.5, -gt.n - 0.01); a.camera.updateMatrixWorld(); });
      console.log('shot', await shot(name));
      return i;
    };
    const t21 = await topShot('06-top-down-2021-planting');
    check('top-down 2021 planting, notice placed', t21.planting === '2021' && /^(holder|window)$/.test(t21.notice), { planting: t21.planting, notice: t21.notice, wallDist: t21.wallDist });
    await page.evaluate(() => { window.sim.app.simDate.set('2028-05-03'); window.sim.app.landmarks.update(0); });
    const t22 = await topShot('07-top-down-2022-planting');
    check('2028 uses the 2022 planting', t22.active && t22.planting === '2022', { key: t22.key, planting: t22.planting, notice: t22.notice });
    await camAt(2.8, 1.5, 0);
    console.log('shot', await shot('08-walk-up-2022-planting'));
    await page.evaluate(() => { window.sim.app.simDate.set('2027-05-26'); window.sim.settings({ tod: 12, night: false }); window.sim.app.landmarks.update(0); });
    // 4. hover: pointer over the toilet from the street view, label + card
    await camAt(30, 1.4, -12);
    const c4 = await coverage();
    await page.mouse.move(c4.screen[0], c4.screen[1]);
    const h4 = await page.evaluate(() => { window.sim.app.landmarks.update(0); const c = document.getElementById('goldToiletCard'); return { ...window.sim.goldToilet(), card: c && !c.hidden ? c.textContent : '' }; });
    check('hover shows the label and the description card', h4.hovered && h4.labelVisible && /The golden throne \(traveling gold toilet\)/.test(h4.card) && /plumbing insurance/.test(h4.card) && !/habitat|humanity|\$/i.test(h4.card), { card: h4.card, dist: Math.round(h4.dist) });
    console.log('shot', await shot('04-hover-card', true));
    await page.mouse.move(5, 5);
    // 5. Places > Landmarks hint
    const hint = await page.evaluate(() => { const b = document.querySelector('#placesList button[data-gold-toilet]'); return b ? { text: b.textContent, title: b.title, afterLandmarks: !!b.previousElementSibling?.dataset?.landmark } : null; });
    check('Places > Landmarks hint (general area, no digits)', hint && hint.text.includes(info0.hint) && !/\d/.test(hint.text) && hint.afterLandmarks, hint);
    // 6. drive up: car spawned 12 m in front -> Found it! toast + localStorage
    const f6 = await page.evaluate(async () => {
      const a = window.sim.app, gt = a.goldToilet;
      localStorage.removeItem('county-sim-gold-toilet-found'); gt.finds = {}; gt.inside = false;
      window.sim.vehicle('car');
      const f = gt.spot.face * Math.PI / 180;
      const v = a.vehicle; v.spawn(gt.e + Math.sin(f) * 12, gt.n + Math.cos(f) * 12, f + Math.PI);
      for (let i = 0; i < 20; i++) { a.step(1 / 30); }
      a.landmarks.update(0);
      const t = document.getElementById('goldToiletToast');
      return { ...window.sim.goldToilet(), toast: t && !t.hidden ? t.textContent : '', stored: localStorage.getItem('county-sim-gold-toilet-found'), car: [v.e - gt.e, v.n - gt.n].map((x) => +x.toFixed(1)) };
    });
    check('Found it! toast within 15 m', /^Found it!/.test(f6.toast) && f6.found, { toast: f6.toast, car: f6.car });
    check('find remembered per week in localStorage', f6.stored && JSON.parse(f6.stored)[info0.key], { stored: f6.stored });
    console.log('shot', await shot('05-found-it-toast', true));
    const hint2 = await page.evaluate(() => document.querySelector('#placesList button[data-gold-toilet]')?.textContent);
    check('hint marks it found', /\(found!\)/.test(hint2 || ''), { hint2 });
    // 6b. move day: Monday 10 am - 2 pm, a welcome group of 3-6 people with a phone; not at 4 pm
    await page.evaluate(() => { window.sim.app.simDate.set('2027-05-24'); window.sim.settings({ tod: 11, night: false }); });
    let ar = null;
    for (let k = 0; k < 20; k++) { ar = await page.evaluate(() => { window.sim.app.landmarks.update(0); return window.sim.goldToilet(); }); if (ar.arrival) break; await page.waitForTimeout(250); }
    check('move-day welcome group (3-6 people)', ar.arrival && ar.arrivalPeople >= 3 && ar.arrivalPeople <= 6, { key: ar.key, monday: ar.monday, people: ar.arrivalPeople });
    await camAt(7, 1.7, 30);
    console.log('shot', await shot('09-move-day-welcome'));
    const ar4 = await page.evaluate(() => { window.sim.settings({ tod: 16 }); window.sim.app.landmarks.update(0); return window.sim.goldToilet(); });
    check('no welcome group after 2 pm', !ar4.arrival, { arrival: ar4.arrival });
    // 6c. off season: in storage; forcing brings it out
    const off = await page.evaluate(() => {
      window.sim.app.simDate.set('2026-12-26'); window.sim.settings({ tod: 12 }); window.sim.app.landmarks.update(0);
      const b = document.querySelector('#placesList button[data-gold-toilet]');
      return { ...window.sim.goldToilet(), hintBtn: b ? b.textContent : '' };
    });
    check('off season: hidden, Places says in storage', !off.active && !off.visible && !off.labelVisible && off.hintBtn === 'The golden throne: in storage (it travels for about a month each spring)', { active: off.active, visible: off.visible, hint: off.hintBtn });
    const forced = await page.evaluate(async () => { window.sim.goldToilet({ force: true }); for (let k = 0; k < 40; k++) { window.sim.app.landmarks.update(0); if (window.sim.goldToilet().visible) break; await new Promise((r) => setTimeout(r, 250)); } return window.sim.goldToilet(); });
    check('forced out of storage off season', forced.active && forced.forced && forced.visible, { active: forced.active, visible: forced.visible });
    const ev = await page.evaluate(() => [...document.querySelectorAll('#events button[data-event="golden-throne"]')].map((b) => b.textContent));
    check('Events menu entries', ev.length === 2, ev);
    await page.evaluate(() => window.sim.goldToilet({ force: false }));
    check('no page errors', errors.length === 0, errors.slice(0, 5));
    check('no failed requests', failed.length === 0, failed.slice(0, 5));
    await page.context().close();
    // 7. ?toiletWeek override
    const p2 = await openPage(browser, base + '?paused=1&toiletWeek=2027-W05', { width: 640, height: 360, owner: process.env.OWNER });
    await p2.page.waitForFunction(() => window.sim.goldToilet, null, { timeout: 30000 });
    const o7 = await p2.page.evaluate(() => window.sim.goldToilet());
    check('?toiletWeek=2027-W05 pins the week', o7.key === '2027-W05' && o7.monday === '2027-02-01', { key: o7.key, hint: o7.hint });
    check('no page errors (override page)', p2.errors.length === 0, p2.errors.slice(0, 5));
    await p2.page.context().close();
    // 8. ?event=golden-throne off season
    const p3 = await openPage(browser, base + '?paused=1&date=2026-12-26&event=golden-throne', { width: 640, height: 360, owner: process.env.OWNER });
    await p3.page.waitForFunction(() => window.sim.goldToilet, null, { timeout: 30000 });
    const o8 = await p3.page.evaluate(() => window.sim.goldToilet());
    check('?event=golden-throne brings it out off season', o8.active && o8.forced, { key: o8.key, active: o8.active });
    check('no page errors (event page)', p3.errors.length === 0, p3.errors.slice(0, 5));
  } catch (e) {
    check('run', false, String(e && e.stack || e));
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 1));
    const bad = results.filter((r) => !r.ok);
    console.log(`${results.length - bad.length}/${results.length} passed`);
    process.exit(bad.length ? 1 : 0);
  }
})();
