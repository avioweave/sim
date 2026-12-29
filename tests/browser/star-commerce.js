// The Star seen from Commerce Ave (docs/THE-STAR.md): driver views at night in the Christmas season, one browser
// session. For each eye point (1.2 m above the road, looking along the driving direction, southbound) it saves a
// screenshot and reports whether the star projects inside the frame and how many pixels drawing it changes.
//   flock <lock> nice -n 19 timeout 1800 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/star-commerce.js <base-url> [out-dir] [prefix]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

// southbound North Commerce Ave eye points from tools/landmarks/commerceview.py (s = metres from the north end)
const EYES = [
  { name: 's0700-north-straight', lat: 38.92638, lon: -78.191473, heading: 175.9 },
  { name: 's2500-south-end', lat: 38.911605, lon: -78.184765, heading: 176.2 },
];
const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok, info }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); };

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'star-commerce-shots');
  const prefix = process.argv[4] || '';
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const t0 = Date.now();
  try {
    const { page, errors, failed } = await openPage(browser, base + '?paused=1&date=2026-12-20', { width: 960, height: 540, owner: process.env.OWNER });
    await page.evaluate(() => window.sim.settings({ night: true }));
    const star = await page.evaluate(() => { const it = window.sim.app.landmarks.get('the-star'); return it ? { lat: it.spec.lat, lon: it.spec.lon, e: it.e, n: it.n } : null; });
    check('star present', !!star, star);
    const place = (o) => page.evaluate(async (o) => {
      const a = window.sim.app;
      const { enu } = await import('/js/geo.js');
      const [e, n] = enu(o.lat, o.lon);
      if (a.mode !== 'free') window.sim.freeView({ e, n, dist: 50 });
      a.free.e = e; a.free.n = n;
      a.updateWorld();
      const g = a.terrain.height(e, n, 200);
      const h = (o.heading * Math.PI) / 180;
      a.camera.position.set(e, g + 1.2, -n);
      a.camera.lookAt(e + Math.sin(h) * 1000, g + 1.2 + 25, -(n + Math.cos(h) * 1000));   // ~1.4 deg up, driver's eye line
      a.camera.updateMatrixWorld();
      a.updateWorld();
      a.landmarks.update(0);
      return { e, n, g };
    }, o);
    const coverage = () => page.evaluate(() => {
      const a = window.sim.app, L = a.landmarks, it = L.get('the-star');
      const W = a.renderer.domElement.width, H = a.renderer.domElement.height;
      const grab = () => { L.update(0); it.label.visible = false; a.render(); const gl = a.renderer.getContext(), px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
      const info = L.info().find((x) => x.id === 'the-star');
      it.visible = false; const off = grab();
      it.visible = true; const on = grab();
      let changed = 0;
      for (let i = 0; i < off.length; i += 4) if (Math.abs(off[i] - on[i]) + Math.abs(off[i + 1] - on[i + 1]) + Math.abs(off[i + 2] - on[i + 2]) > 30) changed++;
      const p = info.top; const inFrame = Math.abs(p[0]) <= 1 && Math.abs(p[1]) <= 1 && p[2] < 1;
      return { changed, inFrame, ndcTop: info.top.map((v) => Math.round(v * 100) / 100), lit: it.obj.userData.lit, dist: Math.round(it.dist) };
    });
    for (const o of EYES) {
      await place(o); await page.evaluate(() => window.sim.waitIdle(90000)); await place(o);
      await page.evaluate(() => window.sim.waitIdle(30000)); await place(o);
      const c = await coverage();
      check(`${o.name}: star lit`, c.lit === true, c);
      console.log('INFO', o.name, JSON.stringify(c));
      results.push({ name: 'info ' + o.name, ok: true, info: c });
      const u = await page.evaluate(() => { const a = window.sim.app; a.landmarks.update(0); a.render(); return a.renderer.domElement.toDataURL('image/png'); });
      fs.writeFileSync(path.join(out, `${prefix}${o.name}.png`), Buffer.from(u.split(',')[1], 'base64'));
    }
    check('no page errors', errors.length === 0, errors.slice(0, 5));
    fs.writeFileSync(path.join(out, `${prefix}results.json`), JSON.stringify({ star, results, failed: failed.slice(0, 20), wallS: (Date.now() - t0) / 1000 }, null, 1));
  } catch (e) {
    console.log('FAIL exception', e.stack || e);
    results.push({ name: 'exception', ok: false, info: String(e) });
  } finally {
    await browser.close();
  }
  const bad = results.filter((r) => !r.ok);
  console.log(`${results.length - bad.length}/${results.length} passed in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  process.exit(bad.length ? 1 : 0);
})();
