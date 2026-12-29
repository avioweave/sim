// Old Silk Mill water tower (landmarks/silk-mill-water-tower.js) and the generic OSM water tanks (tall layer `wt`):
// one browser session, the same cameras on any server, so a "before" tree and the live site give matching shots.
//   - views: street level on the drive south of the tower, above the downtown Village Commons (25 m), from the air
//     2.5 km south (500 m up), and a 40 m hero close-up
//   - with the landmark present: on screen in every view (pixels change when it is drawn), hero level at the
//     close-up, standing on the drawn ground, label visible with its text, Places button, no page errors
//   - OSM tanks (if the tall layer has `wt` records): count resident ones near the Royal Ave tank cluster
//   flock <lock> nice -n 19 timeout 2400 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/silk-mill-tower.js <base-url> <out-dir> <prefix>
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok, info }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); };
const ID = 'silk-mill-water-tower';
const LAT = 38.925767, LON = -78.18863;

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'silk-mill-shots');
  const prefix = process.argv[4] || 'shot';
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  try {
    const { page, errors, failed } = await openPage(browser, base + '?paused=1&date=2026-10-15&tod=14', { width: 960, height: 540, owner: process.env.OWNER });
    const shot = (name) => page.evaluate(() => { const a = window.sim.app; a.render(); return a.renderer.domElement.toDataURL('image/png'); })
      .then((u) => { const p = path.join(out, `${prefix}-${name}.png`); fs.writeFileSync(p, Buffer.from(u.split(',')[1], 'base64')); console.log('shot', p); return p; });
    const idle = (ms = 90000) => page.evaluate((ms) => window.sim.waitIdle(ms), ms);
    const T = await page.evaluate(async ([lat, lon]) => { const g = await import('/js/geo.js'); const [e, n] = g.enu(lat, lon); return { e, n }; }, [LAT, LON]);
    const has = await page.evaluate((id) => !!window.sim.app.landmarks?.get(id), ID);
    console.log('tower enu', T, 'landmark present', has);
    const camAt = (o) => page.evaluate(([o, id, T]) => {
      const a = window.sim.app;
      if (a.mode !== 'free') window.sim.freeView({ e: o.e, n: o.n, dist: 50 });
      a.free.e = o.e; a.free.n = o.n;
      a.updateWorld();
      const g = a.terrain.height(o.e, o.n, 200);
      a.camera.position.set(o.e, o.abs ?? g + o.h, -o.n);
      const lm = a.landmarks?.get(id);
      a.landmarks?.update(0);
      const ty = lm ? lm.y + lm.spec.height * lm.k * 0.6 : a.terrain.height(T.e, T.n, 167) + 20;
      a.camera.lookAt(T.e, ty, -T.n);
      a.camera.updateMatrixWorld();
      a.updateWorld();
      a.landmarks?.update(0);
      a.camera.lookAt(T.e, ty, -T.n);
      return { g: +g.toFixed(1), y: +a.camera.position.y.toFixed(1) };
    }, [o, ID, T]);
    const coverage = () => page.evaluate((id) => {
      const a = window.sim.app, L = a.landmarks, it = L.get(id);
      const W = a.renderer.domElement.width, H = a.renderer.domElement.height;
      const grab = () => { L.update(0); it.label.visible = false; a.render(); const gl = a.renderer.getContext(), px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
      const info = L.info().find((x) => x.id === id);
      it.visible = false; const off = grab();
      it.visible = true; const on = grab();
      const sx = (x) => Math.round((x * 0.5 + 0.5) * W), sy = (y) => Math.round((y * 0.5 + 0.5) * H);
      const bx = sx(info.base[0]), by = sy(info.base[1]), ty = sy(info.top[1]);
      const half = Math.max(12, Math.abs(ty - by));
      let changed = 0, total = 0;
      for (let y = Math.max(0, by - 4); y < Math.min(H, ty + 6); y++) for (let x = Math.max(0, bx - half); x < Math.min(W, bx + half); x++) {
        const i = (y * W + x) * 4; total++;
        if (Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]) > 24) changed++;
      }
      L.update(0);
      const inFrame = Math.abs(info.base[0]) < 1 && info.base[1] > -1 && info.top[1] < 1 && info.base[2] < 1;
      return { inFrame, screenPx: [bx, H - by], heightPx: Math.abs(ty - by), changed, box: total, k: +info.k.toFixed(2), distKm: +(info.dist / 1000).toFixed(2), level: it.obj.isLOD ? it.obj.getCurrentLevel() : -1 };
    }, ID);
    const views = [
      { name: 'street-south-60m', e: T.e - 15, n: T.n - 60, h: 1.7 },
      { name: 'downtown-commons-25m', e: 45.9, n: 7.7, h: 25 },
      { name: 'air-south-2500m', e: T.e + 300, n: T.n - 2500, h: 500 },
      { name: 'hero-40m', e: T.e + 25, n: T.n - 30, h: 14 },
    ];
    for (const v of views) {
      const c0 = await camAt(v); await idle(); await camAt(v); await idle(20000); await camAt(v);
      if (has) {
        const c = await coverage();
        check(`tower on screen at true size: ${v.name}`, c.inFrame && c.k === 1 && c.changed >= Math.max(1, Math.min(20, c.heightPx)), { ...c, cam: c0 });   // thin legs: ~1 px per px of height
      }
      await shot(v.name);
    }
    if (has) {
      await page.evaluate((id) => window.sim.landmark(id), ID);
      await idle();
      await page.evaluate((id) => window.sim.landmark(id), ID);
      const near = await page.evaluate((id) => {
        const a = window.sim.app, it = a.landmarks.get(id); a.landmarks.update(0); a.render();
        const lod = it.obj;
        return { k: it.k, level: lod.isLOD ? lod.getCurrentLevel() : -1, y: +it.y.toFixed(2), drawn: a.terrain.drawnHeight(it.e, it.n), ground: +a.terrain.height(it.e, it.n, 0).toFixed(2),
          labelVisible: it.label.visible, labelName: it.label.name, labelInScene: !!a.scene.getObjectByName('landmark-label:' + id), labelText: it.spec.label };
      }, ID);
      check('close-up: hero level, real size, on the drawn ground', near.level === 0 && near.k === 1 && Math.abs(near.y - (near.drawn ?? near.ground)) < 1.5, near);
      check('label present and visible', near.labelVisible && near.labelInScene && near.labelText === 'Old Silk Mill water tower (1922)', near);
      await shot('places-closeup');
      const places = await page.evaluate(() => [...document.querySelectorAll('#placesList [data-landmark]')].map((b) => b.textContent));
      check('Places panel lists the tower', places.includes('Old Silk Mill water tower (1922)'), places);
      const credit = await page.evaluate(() => [...document.querySelectorAll('#creditsList li')].some((li) => /Old Silk Mill water tower/.test(li.textContent)));
      check('credits line', credit);
    }
    // OSM water tanks in the tall layer (records 'wt'): the three Royal Ave / Happy Creek tanks
    const tanks = await page.evaluate(() => {
      const a = window.sim.app; let n = 0; const names = [];
      a.scene.traverse((o) => { if (o.name && o.name.startsWith('wtanks:')) { n += o.userData.count || 0; names.push(o.name); } });
      return { n, groups: names.length };
    });
    console.log('osm tanks resident near the last camera', JSON.stringify(tanks));
    if (process.env.TANKS === '1') {
      const v = { name: 'osm-tanks-royal-ave', e: 2210 - 250, n: -2930 + 150, h: 60 };
      await page.evaluate((v) => { const a = window.sim.app; window.sim.freeView({ e: v.e, n: v.n, dist: 50 }); }, v);
      const tv = await page.evaluate(async ([lat, lon]) => { const g = await import('/js/geo.js'); return g.enu(lat, lon); }, [38.891807, -78.162628]);
      const o = { e: tv[0] - 160, n: tv[1] - 120, h: 45 };
      await page.evaluate(([o, tv]) => { const a = window.sim.app; a.free.e = o.e; a.free.n = o.n; a.updateWorld(); const g = a.terrain.height(o.e, o.n, 200); a.camera.position.set(o.e, g + o.h, -o.n); a.camera.lookAt(tv[0], g + 5, -tv[1]); a.camera.updateMatrixWorld(); a.updateWorld(); }, [o, tv]);
      await idle(); await idle(20000);
      await page.evaluate(([o, tv]) => { const a = window.sim.app; const g = a.terrain.height(o.e, o.n, 200); a.camera.position.set(o.e, g + o.h, -o.n); a.camera.lookAt(tv[0], a.terrain.height(tv[0], tv[1], 200) + 6, -tv[1]); a.camera.updateMatrixWorld(); }, [o, tv]);
      const t2 = await page.evaluate(() => { const a = window.sim.app; let n = 0; a.scene.traverse((o) => { if (o.name && o.name.startsWith('wtanks:')) n += o.userData.count || 0; }); return n; });
      check('OSM water tanks resident near Royal Ave tanks', t2 >= 2, { t2 });
      await shot('osm-tanks-royal-ave');
      const air = { e: tv[0] + 600, n: tv[1] - 1800, h: 450 };
      await page.evaluate(([o, tv]) => { const a = window.sim.app; a.free.e = o.e; a.free.n = o.n; a.updateWorld(); const g = a.terrain.height(o.e, o.n, 200); a.camera.position.set(o.e, g + o.h, -o.n); a.camera.lookAt(tv[0], 200, -tv[1]); a.camera.updateMatrixWorld(); a.updateWorld(); }, [air, tv]);
      await idle(); await idle(20000);
      await shot('osm-tanks-air');
    }
    const errs = errors.filter((e) => !/favicon/.test(e));
    check('no page errors', errs.length === 0, errs.slice(0, 5));
    check('no failed requests', failed.length === 0, failed.slice(0, 5));
  } catch (e) {
    check('run', false, String(e && e.stack || e));
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(out, `${prefix}-results.json`), JSON.stringify(results, null, 1));
    const bad = results.filter((r) => !r.ok);
    console.log(`${results.length - bad.length}/${results.length} passed`);
    process.exit(bad.length ? 1 : 0);
  }
})();
