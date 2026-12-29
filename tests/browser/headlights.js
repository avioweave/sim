// Headlights + retroreflective signs: night shots of a mapped stop sign ~100 m ahead (low beam vs high beam, cockpit
// and chase cam), low beam at ~40 m, a day shot pair proving the day picture is unchanged (module on vs off: pixel
// diff), and frame time with the beam off vs on. One browser session; run under the render lock at nice 19:
//   flock <lock> nice -n 19 timeout 2400 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/headlights.js <base-url> [out-dir]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok, info }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); };

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'headlights-shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors } = await openPage(browser, base + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  const save = async (name, crop = true) => {
    const r = await page.evaluate((crop) => {
      const app = window.sim.app;
      app.render();
      const c = app.renderer.domElement;
      const full = c.toDataURL('image/png');
      let zoom = null, sx = null, sy = null;
      if (crop && window.__sign) {
        const s = window.__sign;
        const THREE = app.camera.position.constructor;
        const p = new THREE(s.e, s.y + 2.3, -s.n).project(app.camera);
        sx = (p.x * 0.5 + 0.5) * c.width; sy = (-p.y * 0.5 + 0.5) * c.height;
        if (p.z < 1 && sx > 0 && sy > 0 && sx < c.width && sy < c.height) {
          const z = document.createElement('canvas'); z.width = 480; z.height = 270;
          const g = z.getContext('2d'); g.imageSmoothingEnabled = false;
          g.drawImage(c, sx - 60, sy - 34, 120, 67.5, 0, 0, 480, 270);
          zoom = z.toDataURL('image/png');
        }
      }
      return { full, zoom, sx, sy };
    }, crop);
    fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(r.full.split(',')[1], 'base64'));
    if (r.zoom) fs.writeFileSync(path.join(out, name + '-zoom4x.png'), Buffer.from(r.zoom.split(',')[1], 'base64'));
    return { sx: r.sx && Math.round(r.sx), sy: r.sy && Math.round(r.sy) };
  };
  // mean brightness of the sign's screen box (the octagon at 100 m is only a few pixels)
  const signLum = () => page.evaluate(() => {
    const app = window.sim.app, s = window.__sign, c = app.renderer.domElement;
    app.render();
    const THREE = app.camera.position.constructor;
    const p = new THREE(s.e, s.y + 2.3, -s.n).project(app.camera);
    const sx = Math.round((p.x * 0.5 + 0.5) * c.width), sy = Math.round((-p.y * 0.5 + 0.5) * c.height);
    const t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
    const g = t.getContext('2d'); g.drawImage(c, 0, 0);
    const d = g.getImageData(sx - 4, sy - 4, 9, 9).data;
    let max = 0, sum = 0; for (let i = 0; i < d.length; i += 4) { const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; sum += l; max = Math.max(max, l); }
    return { sx, sy, mean: +(sum / (d.length / 4)).toFixed(1), max: +max.toFixed(1) };
  });
  try {
    await page.evaluate(() => window.sim.settings({ detail: 'low', minimap: false, night: false, objects: true, inferredStops: false, fog: true }));
    await page.evaluate(() => { localStorage.removeItem('county-sim-weather'); window.sim.app.weather.set(0, false); window.sim.app.weather.setFog(0, false); });
    const dt = await page.evaluate(() => window.sim.app.manifest.places.find((p) => p.id === 'downtown'));
    await page.evaluate(({ e, n }) => { const sim = window.sim; sim.vehicle('car'); sim.app.vehicle.spawn(e, n, 0); sim.advance(0.2); }, dt);
    await page.evaluate(() => window.sim.waitIdle(60000));
    // a mapped stop sign with a straight road 40-110 m in front of its face
    const sign = await page.evaluate(({ e, n }) => {
      const app = window.sim.app, out = [];
      for (const t of app.furn.tiles.values()) for (const o of t.data?.o || []) {
        if (o[0] !== 'stop' || o[6] === 2) continue;
        const [, se, sn, gz, hdg] = o; const r = (hdg * Math.PI) / 180, fx = Math.sin(r), fy = Math.cos(r);
        let ok = true, far = null;
        for (const d of [40, 70, 100]) {
          const q = app.vec.nearestRoad(se + fx * d, sn + fy * d, 30);
          if (!q || q.d > 9) { ok = false; break; }
          const a = Math.abs(Math.abs(fx * q.tx + fy * q.ty) / Math.hypot(q.tx, q.ty));
          if (a < 0.97) { ok = false; break; }
          if (d === 100) far = q;
        }
        if (ok) out.push({ e: se, n: sn, gz, hdg, d0: Math.hypot(se - e, sn - n), road: far.name || '' });
      }
      out.sort((a, b) => a.d0 - b.d0);
      return { n: out.length, best: out[0] || null };
    }, dt);
    check('a mapped stop sign with a straight 100 m approach near downtown', sign.best, sign);
    if (!sign.best) throw new Error('no stop sign');
    // place the car `d` m out along the face direction, on the right lane, heading at the sign
    const place = async (d, cam) => {
      await page.evaluate(({ s, d, cam }) => {
        const sim = window.sim, app = sim.app, v = app.vehicle;
        const r = (s.hdg * Math.PI) / 180, fx = Math.sin(r), fy = Math.cos(r);
        const q = app.vec.nearestRoad(s.e + fx * d, s.n + fy * d, 30);
        const hd = Math.atan2(-fx, -fy);
        const rx = Math.cos(hd), ry = -Math.sin(hd);     // right of the heading
        const e = (q ? q.px : s.e + fx * d) + rx * 1.8, n = (q ? q.py : s.n + fy * d) + ry * 1.8;
        v.spawn(e, n, hd);
        app.camMode = cam; app.orbitYaw = 0; app.orbitPitch = cam === 'cockpit' ? 0.0 : 0.08; app.zoom = 1; app.camSmooth = null; app.camOff = null;
        window.__sign = { ...s, y: app.terrain.height(s.e, s.n, s.gz / 10) };
        sim.setInput({});
        sim.advance(0.1);
      }, { s: sign.best, d, cam });
      await page.evaluate(() => window.sim.waitIdle(40000));
      await page.evaluate(() => window.sim.advance(1 / 30));
      return page.evaluate(() => { const v = window.sim.app.vehicle, s = window.__sign; return { dist: +Math.hypot(v.e - s.e, v.n - s.n).toFixed(1), speed: v.speed }; });
    };
    const beam = (high, on = true) => page.evaluate(({ high, on }) => {
      const app = window.sim.app, hl = app.headlights;
      hl.high = high; hl.enabled = on; app.retro.enabled = on;
      window.sim.advance(1 / 30);
      return hl.status();
    }, { high, on });

    // ---- day: module on vs off must give identical pixels
    let pos = await place(100, 'cockpit');
    await beam(false, true);
    const dayOn = await page.evaluate(() => { const app = window.sim.app; app.render(); return app.renderer.domElement.toDataURL('image/png'); });
    const dayStatus = await page.evaluate(() => window.sim.app.headlights.status());
    await save('day-cockpit-100m');
    // same frame with the sign materials un-patched (the shaders as they were before this change)
    const dayOff = await page.evaluate(() => {
      const app = window.sim.app, mats = [];
      app.scene.traverse((o) => { const m = o.material; if (m && m.userData?.retro && !mats.includes(m)) mats.push(m); });
      const saved = mats.map((m) => [m, m.onBeforeCompile, m.customProgramCacheKey]);
      for (const m of mats) { delete m.onBeforeCompile; delete m.customProgramCacheKey; m.needsUpdate = true; }
      app.render();
      const url = app.renderer.domElement.toDataURL('image/png');
      for (const [m, a, b] of saved) { m.onBeforeCompile = a; m.customProgramCacheKey = b; m.needsUpdate = true; }
      window.__unpatched = mats.length;
      return url;
    });
    const nMats = await page.evaluate(() => window.__unpatched);
    check('day: lamps off, no beam, picture identical to the un-patched sign shaders', !dayStatus.beamOn && !dayStatus.spot.visible && nMats > 0 && dayOn === dayOff, { pos, dayStatus: { lampsOn: dayStatus.lampsOn, beamOn: dayStatus.beamOn }, signMatsInScene: nMats, identical: dayOn === dayOff });

    // ---- night
    await page.evaluate(() => window.sim.settings({ night: true }));
    pos = await place(100, 'cockpit');
    // frame time: beam off vs low vs high (warm up each: the first frame with the light compiles new programs)
    const timeIt = (label) => page.evaluate(async (label) => {
      const app = window.sim.app, gl = app.renderer.getContext();
      for (let i = 0; i < 3; i++) { app.render(); gl.finish(); }
      const ts = [];
      for (let i = 0; i < 10; i++) { const t0 = performance.now(); app.render(); gl.finish(); ts.push(performance.now() - t0); }
      ts.sort((a, b) => a - b);
      return { label, median: +ts[5].toFixed(1), min: +ts[0].toFixed(1), calls: app.renderer.info.render.calls, programs: app.renderer.info.programs.length };
    }, label);
    const ft = [];
    for (const round of [0, 1]) {
      await beam(false, false); ft.push(await timeIt('off#' + round));
      await beam(false, true); ft.push(await timeIt('low#' + round));
      await beam(true, true); ft.push(await timeIt('high#' + round));
    }
    check('frame time measured (beam off vs low vs high, ms median of 10 SwiftShader renders)', true, ft);

    await beam(false, false);
    const lumOff = await signLum();
    await save('night-cockpit-100m-off');
    let st = await beam(false, true);
    const lumLow = await signLum();
    const shotLow = await save('night-cockpit-100m-low');
    const indLow = await page.evaluate(() => { const el = document.getElementById('beamInd'); return el && { display: el.style.display, color: el.style.color }; });
    st = await beam(true, true);
    const lumHigh = await signLum();
    const shotHigh = await save('night-cockpit-100m-high');
    const indHigh = await page.evaluate(() => { const el = document.getElementById('beamInd'); return el && { display: el.style.display, color: el.style.color }; });
    check('night, sign at ~100 m: high beam sign much brighter than low, low brighter than off', lumHigh.mean > lumLow.mean * 1.5 && lumLow.mean >= lumOff.mean, { pos, lumOff, lumLow, lumHigh, shotLow, shotHigh });
    check('tell-tale: green low beam, blue high beam', indLow?.display === 'block' && indHigh?.display === 'block' && indLow.color !== indHigh.color, { indLow, indHigh });

    pos = await place(100, 'chase');
    await beam(false, true); const chLow = await signLum(); await save('night-chase-100m-low');
    await beam(true, true); const chHigh = await signLum(); await save('night-chase-100m-high');
    check('chase cam at ~100 m: high beam sign brighter than low', chHigh.mean > chLow.mean, { pos, chLow, chHigh });

    pos = await place(40, 'cockpit');
    await beam(false, true); const n40 = await signLum(); await save('night-cockpit-40m-low');
    check('low beam at ~40 m lights the sign', n40.mean > lumOff.mean, { pos, n40 });

    // U key toggles the beam
    const key = await page.evaluate(() => {
      const app = window.sim.app, before = app.headlights.high;
      app.input.edges.add('KeyU'); window.sim.advance(1 / 30);
      const after = app.headlights.high; app.headlights.high = before;
      return { before, after, msg: app.vehicle.message };
    });
    check('U toggles high/low beam', key.before !== key.after, key);
    await page.evaluate(() => window.sim.settings({ night: false }));
  } catch (e) {
    check('no exception', false, e.stack || String(e));
  }
  check('no page errors', errors.length === 0, errors.slice(0, 5));
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 1));
  await browser.close();
  const fails = results.filter((r) => !r.ok).length;
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
