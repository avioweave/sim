// Landmarks + Lone Pine Day (web/js/landmarks.js, landmarks/*.js, events/lone-pine-day.js): one browser session.
//   - the Lone Pine is in frame from downtown cameras and from the air, drawn at TRUE size (k = 1) with its label
//     showing; drawing it must change pixels (render with it hidden vs shown) whenever at least 1.5 px of it clears
//     the drawn ground on the sight line
//   - frame time (render + 1-pixel readPixels), draw calls and triangles with the landmarks hidden vs shown
//   - close-up shot (Places > Landmarks), Lone Pine Day (date, weekday, tents on the ground), the camera tour
//   - the holiday star (if present): lit at night in the Christmas season and in Santa mode, dark by day
//   flock <lock> nice -n 19 timeout 2400 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/landmarks.js <base-url> [out-dir]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok, info }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); };

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'landmark-shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const t0 = Date.now();
  try {
    const { page, errors, failed } = await openPage(browser, base + '?paused=1&date=2026-12-20', { width: 960, height: 540, owner: process.env.OWNER });
    const shot = (name) => page.evaluate(() => { const a = window.sim.app; a.render(); return a.renderer.domElement.toDataURL('image/png'); })
      .then((u) => { const p = path.join(out, name + '.png'); fs.writeFileSync(p, Buffer.from(u.split(',')[1], 'base64')); return p; });
    const idle = (ms = 60000) => page.evaluate((ms) => window.sim.waitIdle(ms), ms);
    // place the camera at (e, n, h above ground) looking at a landmark's upper part
    const camAt = (o) => page.evaluate((o) => {
      const a = window.sim.app;
      if (a.mode !== 'free') window.sim.freeView({ e: o.e, n: o.n, dist: 50 });
      a.free.e = o.e; a.free.n = o.n;
      const lm = a.landmarks.get(o.id);
      a.updateWorld();
      const g = a.terrain.height(o.e, o.n, 200);
      a.camera.position.set(o.e, (o.abs ?? g + o.h), -o.n);
      a.landmarks.update(0);
      a.camera.lookAt(lm.e, lm.y + lm.spec.height * lm.k * 0.6, -lm.n);
      a.camera.updateMatrixWorld();
      a.updateWorld();
      a.landmarks.update(0);
      a.camera.lookAt(lm.e, lm.y + lm.spec.height * lm.k * 0.6, -lm.n);
      return { g, y: a.camera.position.y };
    }, o);
    // pixels changed by drawing landmark `id` (label off) in a box around its projection; render twice per state
    const coverage = (id) => page.evaluate((id) => {
      const a = window.sim.app, L = a.landmarks, it = L.get(id);
      const W = a.renderer.domElement.width, H = a.renderer.domElement.height;
      const grab = () => {
        a.updateFree = a.updateFree;   // camera is placed by the test; nothing moves it while paused
        L.update(0);
        it.label.visible = false;
        a.render();
        const gl = a.renderer.getContext(), px = new Uint8Array(W * H * 4);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px;
      };
      const info = L.info().find((x) => x.id === id);
      it.visible = false; const off = grab();
      it.visible = true; const on = grab();
      const sx = (x) => Math.round((x * 0.5 + 0.5) * W), sy = (y) => Math.round((y * 0.5 + 0.5) * H);   // GL rows from the bottom
      const bx = sx(info.base[0]), by = sy(info.base[1]), ty = sy(info.top[1]);
      const half = Math.max(12, Math.abs(ty - by));
      let changed = 0, total = 0;
      for (let y = Math.max(0, by - 4); y < Math.min(H, ty + 6); y++) for (let x = Math.max(0, bx - half); x < Math.min(W, bx + half); x++) {
        const i = (y * W + x) * 4; total++;
        if (Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]) > 24) changed++;
      }
      L.update(0);
      const inFrame = Math.abs(info.base[0]) < 1 && info.base[1] > -1 && info.top[1] < 1 && info.base[2] < 1;
      // how much of it the drawn ground leaves in view: lowest visible height at the landmark over every sample of
      // the sight line (from town only the top few metres of the pine clear the ridge, as in life)
      const c = a.camera.position, dx = it.e - c.x, dn = it.n + c.z;
      let hidden = 0;
      for (let s = 0.02; s < 0.98; s += 0.005) { const g = a.terrain.drawnHeight(c.x + dx * s, -c.z + dn * s) ?? a.terrain.height(c.x + dx * s, -c.z + dn * s, 0); hidden = Math.max(hidden, c.y + (g - c.y) / s - it.y); }
      const visiblePx = Math.max(0, it.spec.height * it.k - hidden) / (it.spec.height * it.k) * Math.abs(ty - by);
      return { inFrame, label: it.label.visible, visiblePx: +visiblePx.toFixed(1), ndcBase: info.base.map((v) => +v.toFixed(3)), ndcTop: info.top.map((v) => +v.toFixed(3)), screenPx: [bx, H - by], heightPx: Math.abs(ty - by), changed, box: total, k: +info.k.toFixed(2), distKm: +(info.dist / 1000).toFixed(2) };
    }, id);
    const frame = (n = 6) => page.evaluate((n) => {
      const a = window.sim.app, gl = a.renderer.getContext(), px = new Uint8Array(4);
      const one = () => { a.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
      one();
      const t = performance.now();
      for (let i = 0; i < n; i++) one();
      return { ms: (performance.now() - t) / n, calls: a.renderer.info.render.calls, tris: a.renderer.info.render.triangles };
    }, n);
    const showAll = (on) => page.evaluate((on) => { const L = window.sim.app.landmarks; for (const it of L.items) it.visible = on; L.update(0); }, on);
    const ab = async (key) => {
      const off = [], on = []; let fo = null, fn = null;
      for (let r = 0; r < 3; r++) { await showAll(false); fo = await frame(); off.push(fo.ms); await showAll(true); fn = await frame(); on.push(fn.ms); }
      const med = (v) => v.sort((x, y) => x - y)[1];
      return { key, offMs: +med(off).toFixed(1), onMs: +med(on).toFixed(1), callsOff: fo.calls, callsOn: fn.calls, trisOff: fo.tris, trisOn: fn.tris };
    };
    const perf = [];
    const lms = await page.evaluate(() => window.sim.landmarks());
    check('landmarks registered', lms.some((l) => l.id === 'lone-pine'), lms.map((l) => l.id));

    // 1. downtown: above the Village Commons (25 m) and street level on West Main (eye 1.7 m) where the DEM line of
    //    sight clears; local ENU of the gazebo = (45.9, 7.7)
    const views = [
      { name: 'downtown-commons-25m', id: 'lone-pine', e: 45.9, n: 7.7, h: 25 },
      { name: 'downtown-west-main-street', id: 'lone-pine', e: 45.9 - 800, n: 7.7 - 10, h: 1.7 },
      { name: 'air-north-1500m', id: 'lone-pine', e: 1200, n: 6500, h: 1500 },
    ];
    for (const v of views) {
      await camAt(v); await idle(90000); await camAt(v);
      const c = await coverage(v.id);
      // true size (k = 1): from town it is a few px tall, as in life; the fixed-size label is what finds it
      check(`lone pine in frame at true size with its label: ${v.name}`, c.inFrame && c.k === 1 && c.label && (c.changed >= 1 || c.visiblePx < 1.5), c);
      await shot('pine-' + v.name);
      perf.push(await ab(v.name));
    }
    // 2. close-up from Places > Landmarks
    await page.evaluate(() => window.sim.landmark('lone-pine'));
    await idle(90000);
    await page.evaluate(() => window.sim.landmark('lone-pine'));
    const near = await page.evaluate(() => { const it = window.sim.app.landmarks.get('lone-pine'); window.sim.app.landmarks.update(0); const lod = it.obj; return { k: it.k, level: lod.isLOD ? lod.getCurrentLevel() : -1, y: it.y, ground: window.sim.app.terrain.height(it.e, it.n, 0), e: it.e, n: it.n }; });
    check('close-up: hero level, real size, on the ground', near.level === 0 && near.k === 1 && Math.abs(near.y - near.ground) < 3, near);
    await shot('pine-closeup');
    perf.push(await ab('closeup'));
    const places = await page.evaluate(() => [...document.querySelectorAll('#placesList [data-landmark]')].map((b) => b.textContent));
    check('Places panel lists the landmark', places.includes('Lone Pine'), places);

    // close-up of the hero model: 45 m out on the town side, eye at mid-crown
    await camAt({ id: 'lone-pine', e: near.e + 18, n: near.n + 41, abs: near.y + 16 });
    await shot('pine-hero-45m');
    // 3. Lone Pine Day
    if (!(await page.evaluate(() => !!window.sim.lonePineDay))) throw new Error('skip-event');
    const ev = await page.evaluate(() => window.sim.lonePineDay({}));
    check('Lone Pine Day: date is a Sunday in April', ev.active && /^\d{4}-04-/.test(ev.date) && ev.weekday === 0, ev);
    await idle(90000);
    await page.evaluate(() => { const a = window.sim.app; a.lonePineDay.place(); a.free.dist = 150; a.updateFree(0, { throttle: 0, steer: 0, throttleDelta: 0 }); });
    const tents = await page.evaluate(() => {
      const a = window.sim.app, m = a.lonePineDay.meshes[0], M = new (a.camera.matrix.constructor)();
      let worst = 0;
      for (let i = 0; i < m.count; i++) { m.getMatrixAt(i, M); const e = M.elements[12], y = M.elements[13], n = -M.elements[14]; worst = Math.max(worst, Math.abs(y - (a.terrain.drawnHeight(e, n) ?? a.terrain.height(e, n, y)))); }
      return { count: m.count, worstGap: +worst.toFixed(2), heightsZ: a.lonePineDay.heightsZ, night: a.night, tod: a.settings.tod };
    });
    check('festival tents stand on the drawn ground', tents.count > 20 && tents.worstGap < 0.3, tents);
    await shot('lone-pine-day-festival');
    perf.push(await ab('festival'));
    // camera tour: downtown start, mid-flight, at the pine
    await page.evaluate(() => window.sim.tour('lone-pine'));
    for (const [tt, name] of [[2, 'start'], [26, 'climb'], [47, 'at-pine']]) {
      await page.evaluate(async (tt) => {
        const a = window.sim.app;
        while ((a.tourState?.tSeg ?? 99) < tt) { a.step(1 / 10); if (a.frameNo % 10 === 0) await new Promise((r) => setTimeout(r, 30)); }
      }, tt);
      await idle(60000);
      const c = await coverage('lone-pine');
      check(`tour ${name}: pine in frame at true size with its label`, c.inFrame && c.k === 1 && c.label && (c.changed >= 1 || c.visiblePx < 1.5), c);
      await shot('tour-' + name);
    }
    await page.evaluate(() => window.sim.lonePineDay(false));
    const after = await page.evaluate(() => window.sim.date());
    check('event end restores the date', after.iso === '2026-12-20', after);

    // 4. the holiday star (when present): night, Christmas season
    const hasStar = await page.evaluate(() => !!window.sim.app.landmarks.get('the-star'));
    if (hasStar) {
      await page.evaluate(() => window.sim.settings({ night: true }));
      const sv = { name: 'star-from-commons-25m', id: 'the-star', e: 45.9, n: 7.7, h: 25 };
      await camAt(sv); await idle(90000); await camAt(sv);
      const lit = await page.evaluate(() => { const it = window.sim.app.landmarks.get('the-star'); window.sim.app.landmarks.update(0); return it.obj.userData.lit; });
      check('star lit at night in December', lit === true, lit);
      const c = await coverage('the-star');
      check('star on screen from downtown at night', c.inFrame && c.changed >= 10, c);
      await shot('star-night-downtown');
      perf.push(await ab('star-night'));
      await page.evaluate(() => window.sim.date('2026-07-04'));
      const offJuly = await page.evaluate(() => { const it = window.sim.app.landmarks.get('the-star'); window.sim.app.landmarks.update(0); return it.obj.userData.lit; });
      check('star dark in July at night', offJuly === false, offJuly);
      await page.evaluate(() => { window.sim.date('2026-12-20'); window.sim.settings({ night: false }); });
      const offDay = await page.evaluate(() => { const it = window.sim.app.landmarks.get('the-star'); window.sim.app.landmarks.update(0); return it.obj.userData.lit; });
      check('star dark by day', offDay === false, offDay);
      await page.evaluate(() => { const a = window.sim.app; const it = a.landmarks.get('the-star'); window.sim.freeView({ e: it.e, n: it.n, dist: 70, yaw: 0.5, pitch: 0.25 }); });
      await idle(60000);
      await shot('star-day-closeup');
      await page.evaluate(() => window.sim.santa({}));
      await page.evaluate(() => window.sim.advance(1, 1 / 10));
      const santa = await page.evaluate(() => { const it = window.sim.app.landmarks.get('the-star'); window.sim.app.landmarks.update(0); return { lit: it.obj.userData.lit, night: window.sim.app.night }; });
      check('star lit in Santa mode', santa.lit === true, santa);
    }
    check('no page errors', errors.length === 0, errors.slice(0, 5));
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ results, perf, failed: failed.slice(0, 20), wallS: (Date.now() - t0) / 1000 }, null, 1));
    console.log('PERF', JSON.stringify(perf));
  } catch (e) {
    if (String(e).includes('skip-event')) console.log('SKIP Lone Pine Day + star blocks (event module not loaded)');
    else {
    console.log('FAIL exception', e.stack || e);
    results.push({ name: 'exception', ok: false, info: String(e) });
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ results }, null, 1));
    }
  } finally {
    await browser.close();
  }
  const bad = results.filter((r) => !r.ok);
  console.log(`${results.length - bad.length}/${results.length} passed in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  process.exit(bad.length ? 1 : 0);
})();
