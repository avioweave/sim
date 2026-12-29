// Gas station canopies (web/js/gas.js) day and night, two sites, the same cameras for every run:
//   southst  South St / Remount Rd: Shell (mapped roof; the county footprint merged it with the 7-Eleven store, so the
//            store footprint is cut back to the store) and Speedway (inferred station, ML footprint = canopy)
//   north    N Royal Ave / Commerce Ave cluster: Mobil and Royal Farms (mapped, real OSM heights), Truck Fuel
//            (inferred, estimated height), next to the 7-Eleven store
// Shots: <site>-<day|night>-<close|air>-<label>.png. With LABEL=before (an old tree) it only takes the shots. Otherwise
// it also checks: by day and at night no bld triangle stands inside a canopy outline above the ground except the
// canopy model; the canopy is drawn by day (unlit) and the lamps (underside, pool, glow) only at night; the stores are
// still there; draw calls / triangles the canopies add. Under the render lock at nice 19:
//   flock <lock> nice -n 19 timeout 3000 env NODE_PATH=<playwright-core dir> OWNER=<login> [LABEL=before] node tests/browser/gas.js <base-url> [out-dir]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok, info }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); };
const LABEL = process.env.LABEL || 'after';
const SHOTS_ONLY = LABEL === 'before';
const SITES = [
  { id: 'southst', e: 590, n: -760, close: { dist: 190, yaw: 2.6, pitch: 0.5 }, air: { dist: 420, yaw: 0.6, pitch: 0.8 },
    stores: [{ name: '7-Eleven (South St)', e: 598.0, n: -836.3 }], stations: ['w407505329', 'n9265088913'] },
  { id: 'north', e: 150, n: 5480, close: { dist: 210, yaw: 3.6, pitch: 0.45 }, air: { dist: 420, yaw: 0.6, pitch: 0.8 },
    stores: [{ name: '7-Eleven (N Royal)', e: 170.6, n: 5450.2 }], stations: ['w389125625', 'w699302002', 'w389126021'] },
];

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'gas-shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors, failed } = await openPage(browser, base + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  const shot = (name) => page.evaluate(() => { const a = window.sim.app; a.gas.drawV = -1; a.updateWorld(); a.render(); return a.renderer.domElement.toDataURL('image/png'); })
    .then((u) => { const p = path.join(out, `${name}-${LABEL}.png`); fs.writeFileSync(p, Buffer.from(u.split(',')[1], 'base64')); return p; });
  const settle = async (ms = 120000) => { await page.evaluate((ms) => window.sim.waitIdle(ms), ms); await page.evaluate(() => window.sim.waitIdle(30000)); };
  // bld triangles whose centroid is inside a canopy outline (>= 0.3 m in from its edges) and above the ground
  const intruders = (osms) => page.evaluate((osms) => {
    const app = window.sim.app, t = app.terrain, g = app.gas;
    const rings = [];
    for (const s of g.stations) if (osms.includes(s.osm)) {
      if (s.fp) for (const c of s.fp.c) rings.push({ osm: s.osm, f: c[0] });
    }
    const inRing = (e, n, f) => { let c = false; const m = f.length / 2; for (let i = 0, j = m - 1; i < m; j = i++) { const xi = f[2 * i], yi = f[2 * i + 1], xj = f[2 * j], yj = f[2 * j + 1]; if ((yi > n) !== (yj > n) && e < xi + ((n - yi) * (xj - xi)) / (yj - yi)) c = !c; } return c; };
    const edge = (e, n, f) => { let d = Infinity; const m = f.length / 2; for (let i = 0; i < m; i++) { const j = (i + 1) % m, ax = f[2 * i], ay = f[2 * i + 1], bx = f[2 * j], by = f[2 * j + 1]; const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy; const u = L ? Math.max(0, Math.min(1, ((e - ax) * dx + (n - ay) * dy) / L)) : 0; d = Math.min(d, Math.hypot(e - ax - u * dx, n - ay - u * dy)); } return d; };
    const bad = [], tiles = new Set();
    let tris = 0;
    app.bld.group.traverse((m) => {
      if (!m.isMesh || !m.geometry?.attributes?.position) return;
      const p = m.geometry.attributes.position.array;
      for (let i = 0; i < p.length; i += 9) {
        const e = (p[i] + p[i + 3] + p[i + 6]) / 3, y = (p[i + 1] + p[i + 4] + p[i + 7]) / 3, n = -(p[i + 2] + p[i + 5] + p[i + 8]) / 3;
        for (const r of rings) {
          if (!inRing(e, n, r.f) || edge(e, n, r.f) < 0.3) continue;
          tris++; tiles.add(m.name);
          if (y > t.height(e, n, NaN) + 1.0) bad.push({ osm: r.osm, e: +e.toFixed(1), n: +n.toFixed(1), y: +y.toFixed(1), mesh: m.name });
        }
      }
    });
    return { rings: rings.length, trisInside: tris, above: bad.length, sample: bad.slice(0, 5) };
  }, osms);
  // store present: bld roof/wall triangles within 6 m of the store point, standing > 2 m above the ground
  const store = (p) => page.evaluate(({ e, n }) => {
    const app = window.sim.app, t = app.terrain; let k = 0, top = -1e9;
    app.bld.group.traverse((m) => {
      if (!m.isMesh || !m.geometry?.attributes?.position) return;
      const a = m.geometry.attributes.position.array;
      for (let i = 0; i < a.length; i += 9) {
        const ce = (a[i] + a[i + 3] + a[i + 6]) / 3, y = (a[i + 1] + a[i + 4] + a[i + 7]) / 3, cn = -(a[i + 2] + a[i + 5] + a[i + 8]) / 3;
        if (Math.hypot(ce - e, cn - n) < 6 && y > t.height(e, n, NaN) + 2) { k++; top = Math.max(top, y - t.height(e, n, NaN)); }
      }
    });
    return { tris: k, topAgl: +top.toFixed(1) };
  }, p);
  const cost = () => page.evaluate(() => {
    const a = window.sim.app, g = a.gas, r = a.renderer;
    r.info.autoReset = true; a.render(); const on = { calls: r.info.render.calls, tris: r.info.render.triangles };
    const v = g.group.visible; g.group.visible = false; a.render(); const off = { calls: r.info.render.calls, tris: r.info.render.triangles };
    g.group.visible = v; a.render();
    return { addedCalls: on.calls - off.calls, addedTris: on.tris - off.tris };
  });
  try {
    await page.evaluate(() => window.sim.settings({ detail: 'medium', minimap: false, night: false, tod: 14, objects: true, fog: false, tint: false }));
    await page.evaluate(() => { localStorage.removeItem('county-sim-weather'); window.sim.app.weather.set(0, false); window.sim.app.weather.setFog(0, false); });
    const info = await page.evaluate(() => window.sim.gas());
    if (!SHOTS_ONLY) {
      check('gas module loaded', info && info.stations.length > 20, info && { stations: info.stations.length, footprint: info.footprint, realHeight: info.realHeight, edits: info.edits });
      check('footprint canopies listed', info.footprint >= 20, { footprint: info.footprint });
    }
    for (const site of SITES) {
      for (const night of [false, true]) {
        await page.evaluate((night) => window.sim.settings(night ? { night: true } : { night: false, tod: 14 }), night);
        const when = night ? 'night' : 'day';
        for (const view of ['close', 'air']) {
          await page.evaluate(({ e, n, v }) => window.sim.freeView({ e, n, ...v }), { e: site.e, n: site.n, v: site[view] });
          await settle();
          const p = await shot(`${site.id}-${when}-${view}`);
          if (SHOTS_ONLY) { console.log('shot ' + p); continue; }
          if (view !== 'close') continue;
          const st = await page.evaluate(() => { const g = window.sim.app.gas; return { group: g.group.visible, fpRoof: g.fpRoof.visible, fpTris: g.fpRoof.geometry.attributes.position.count / 3, posts: g.posts.visible, under: g.under.visible, fpUnder: g.fpUnder.visible, pool: g.pool.visible, glow: g.glow.visible, emissive: g.mat.roof.emissive.getHex() }; });
          if (!night) check(`${site.id} day: canopy drawn, unlit, no lamps`, st.group && st.fpRoof && st.fpTris > 0 && st.posts && !st.under && !st.fpUnder && !st.pool && !st.glow && st.emissive === 0, { ...st, shot: p });
          else check(`${site.id} night: canopy and lamps drawn`, st.group && st.fpRoof && st.under && st.fpUnder && st.pool && st.glow, { ...st, shot: p });
          const ix = await intruders(site.stations);
          check(`${site.id} ${when}: no bld block inside the canopy outlines above ground`, ix.rings >= site.stations.length && ix.above === 0, ix);
          for (const s of site.stores) {
            const sp = await store(s);
            check(`${site.id} ${when}: store still there (${s.name})`, sp.tris > 0 && sp.topAgl > 2.5, sp);
          }
          if (night) check(`${site.id}: draw cost of the canopies`, true, await cost());
        }
      }
    }
    if (!SHOTS_ONLY) {
      const list = await page.evaluate(() => window.sim.gas());
      check('bld hook replaced blocks', list.hiddenBlocks > 0 && list.cutBlocks > 0, { hiddenBlocks: list.hiddenBlocks, cutBlocks: list.cutBlocks });
    }
    check('no page errors', errors.length === 0, errors.slice(0, 5));
    check('no failed requests', failed.length === 0, failed.slice(0, 5));
  } catch (e) {
    check('exception', false, String(e && e.stack || e));
  }
  fs.writeFileSync(path.join(out, `results-${LABEL}.json`), JSON.stringify({ results }, null, 1));
  await browser.close();
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})();
