// Airport surfaces (web/js/airport.js, build/airport.py): the painted runway, taxiways and apron load, drape on the
// drawn terrain, and line up with the plane spawn. Works on the static demo and the live server.
//   NODE_PATH=<dir with playwright-core> node tests/browser/airport.js <site-url> [out-dir] [owner-login]
// Checks: manifest lists the layer, the FRR site is draped and visible near the runway, the plane spawn point for
// runway 10 and runway 28 is inside the runway pavement and within 1 m of its centreline, every runway vertex sits
// LIFT_PAVE above the drawn ground, the layer costs <= 1 draw call per site, ?airport toggle hides it, no console
// errors. Screenshots: plane on runway 10 and 28, short final to 10 and 28, overhead of the airport.
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

async function shot(page, out, name) {
  const url = await page.evaluate(() => { window.sim.app.render?.(); return document.getElementById('view').toDataURL('image/png'); });
  const p = path.join(out, name + '.png');
  fs.writeFileSync(p, Buffer.from(url.split(',')[1], 'base64'));
  console.log('shot', p);
  return p;
}

async function settle(page, ms = 90000) {
  await page.evaluate((t) => window.sim.waitIdle(t), ms);
  await page.evaluate(() => window.sim.advance(0.3, 0.1));
  await page.evaluate((t) => window.sim.waitIdle(t), 30000);
  await page.evaluate(() => window.sim.advance(0.1, 0.1));
}

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || 'airport-shots';
  const owner = process.argv[4];
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch();
  const { page, errors, failed } = await openPage(browser, base + '?paused=1', { width: 1280, height: 720, owner });
  try {
    await page.evaluate(() => window.sim.settings({ detail: 'medium' }));
    const man = await page.evaluate(() => window.sim.app.manifest.airport || null);
    check('manifest lists airport surfaces', !!man, man);
    await page.waitForFunction(() => !!window.sim.app.airport, null, { timeout: 60000 });

    for (const end of ['10', '28']) {
      await page.evaluate((e) => { window.sim.runway(e); window.sim.vehicle('plane'); window.sim.advance(0.2); }, end);
      await settle(page);
      await page.evaluate(() => window.sim.advance(2, 0.1));    // spawn lands on coarse heights; step so it settles
      await settle(page);
      const r = await page.evaluate(() => {
        const app = window.sim.app, A = app.airport, v = app.vehicle, rw = A.runway.centreline;
        const [we, wn] = rw.west_end, [ee, en] = rw.east_end, L = Math.hypot(ee - we, en - wn);
        const off = Math.abs(((v.e - we) * (en - wn) - (v.n - wn) * (ee - we)) / L);
        const s = A.site('FRR'), pos = s.mesh.geometry.attributes.position.array;
        let worst = 0, sampled = 0;
        // runway part = the first vertices of the merged mesh (parts are merged in file order: runway first)
        const nRunway = s.parts.runway.v.length / 2;
        for (let j = 0; j < nRunway; j += 7) {
          const g = app.terrain.drawnHeight(pos[j * 3], -pos[j * 3 + 2]);
          if (g === null) continue;
          worst = Math.max(worst, Math.abs(pos[j * 3 + 1] - g - 0.10)); sampled++;
        }
        return { e: v.e, n: v.n, onRunway: A.onRunway(v.e, v.n), off, visible: s.mesh.visible, draped: s.draped, worst, sampled,
          planeOverGround: v.y - app.terrain.drawnHeight(v.e, v.n), stats: A.stats() };
      });
      check(`runway ${end}: spawn is on the painted runway`, r.onRunway && r.off < 1.0, { e: +r.e.toFixed(1), n: +r.n.toFixed(1), offCentre: +r.off.toFixed(2) });
      check(`runway ${end}: FRR surfaces draped and visible`, r.visible && r.draped > 0 && r.sampled > 50 && r.worst < 0.02, { draped: r.draped, sampled: r.sampled, worstLiftErr: +r.worst.toFixed(3) });
      await page.evaluate(() => { window.sim.app.camMode = 'chase'; window.sim.advance(0.1, 0.1); });
      await shot(page, out, `plane-runway-${end}-chase`);
      await page.evaluate(() => { window.sim.app.camMode = 'cockpit'; window.sim.advance(0.1, 0.1); });
      await shot(page, out, `plane-runway-${end}-cockpit`);
      await page.evaluate(() => { window.sim.app.camMode = 'chase'; });
    }

    // short final: 1.6 km before the threshold on the extended centreline, ~3 degree glide path (85 m above it)
    for (const end of ['10', '28']) {
      await page.evaluate((end) => {
        const app = window.sim.app, A = app.airport, v = app.vehicle, rw = A.runway.centreline;
        let [we, wn] = rw.west_end, [ee, en] = rw.east_end;
        if (end === '28') [we, wn, ee, en] = [ee, en, we, wn];
        const L = Math.hypot(ee - we, en - wn), ux = (ee - we) / L, uy = (en - wn) / L;
        v.e = we - ux * 1600; v.n = wn - uy * 1600; v.heading = Math.atan2(ux, uy);
        v.y = app.terrain.height(we, wn, 200) + 85; v.onGround = false; v.speed = 33; v.pitch = -0.02; v.roll = 0; v.throttle = 0.25;
        window.sim.advance(0.3, 0.1);
      }, end);
      await settle(page);
      await page.evaluate(() => window.sim.advance(0.2, 0.1));
      await settle(page, 30000);
      const diag = await page.evaluate(async (end) => {
        const app = window.sim.app, A = app.airport, v = app.vehicle, rw = A.runway.centreline, cam = app.camera;
        const THREE = await import(new URL('vendor/three/three.module.js', document.baseURI).href);
        let [we, wn] = rw.west_end, [ee, en] = rw.east_end;
        if (end === '28') [we, wn, ee, en] = [ee, en, we, wn];
        const L = Math.hypot(ee - we, en - wn), ux = (ee - we) / L, uy = (en - wn) / L;
        const pe = we + ux * 150, pn = wn + uy * 150, py = app.terrain.drawnHeight(pe, pn) ?? 0;
        const p = new THREE.Vector3(pe, py + 0.2, -pn);
        cam.updateMatrixWorld();
        const ndc = p.clone().project(cam);
        const ray = new THREE.Raycaster(cam.position.clone(), p.clone().sub(cam.position).normalize()); ray.camera = cam;
        const hits = ray.intersectObjects(app.scene.children, true).filter((h) => h.object.visible && h.distance < cam.position.distanceTo(p) + 5);
        const names = hits.slice(0, 4).map((h) => `${h.object.name || h.object.type}@${h.distance.toFixed(0)}`);
        return { plane: { e: +v.e.toFixed(0), n: +v.n.toFixed(0), agl: +(v.y - app.terrain.height(v.e, v.n, 0)).toFixed(0), hdg: +(v.heading * 180 / Math.PI).toFixed(1) },
          aimNdc: [+ndc.x.toFixed(2), +ndc.y.toFixed(2), +ndc.z.toFixed(3)], firstHits: names, siteVisible: A.site('FRR').mesh.visible, toAim: +cam.position.distanceTo(p).toFixed(0) };
      }, end);
      console.log('final', end, JSON.stringify(diag));
      await shot(page, out, `short-final-${end}-chase`);
      await page.evaluate(() => { window.sim.app.camMode = 'cockpit'; window.sim.advance(0.1, 0.1); });
      await shot(page, out, `short-final-${end}-cockpit`);
      await page.evaluate(() => { window.sim.app.camMode = 'chase'; });
    }
    // approach views from the extended centreline (free view: lowest pitch 0.08 rad, ~4.6 degrees), aimed 150 m past
    // each threshold
    for (const end of ['10', '28']) {
      await page.evaluate((end) => {
        const rw = window.sim.app.airport.runway.centreline;
        let [we, wn] = rw.west_end, [ee, en] = rw.east_end;
        if (end === '28') [we, wn, ee, en] = [ee, en, we, wn];
        const L = Math.hypot(ee - we, en - wn), ux = (ee - we) / L, uy = (en - wn) / L;
        window.sim.freeView({ e: we + ux * 150, n: wn + uy * 150, dist: 1500, yaw: Math.atan2(ux, uy), pitch: 0.08 }); window.sim.advance(0.3);
      }, end);
      await settle(page);
      await shot(page, out, `approach-view-${end}`);
    }

    // overhead
    await page.evaluate(() => {
      const c = window.sim.app.airport.site('FRR').center;
      window.sim.freeView({ e: c[0], n: c[1], dist: 1400, yaw: 0, pitch: 1.25 }); window.sim.advance(0.5);
    });
    await settle(page);
    const top = await page.evaluate(() => {
      const app = window.sim.app; app.renderer.info.autoReset = false; app.renderer.info.reset();
      app.renderer.render(app.scene, app.camera); const withA = app.renderer.info.render.calls;
      app.airport.group.visible = false; app.renderer.info.reset(); app.renderer.render(app.scene, app.camera);
      const without = app.renderer.info.render.calls; app.airport.group.visible = true; app.renderer.info.autoReset = true;
      return { withA, without, stats: app.airport.stats() };
    });
    check('airport layer adds <= 1 draw call per visible site', top.withA - top.without <= top.stats.sites.filter((s) => s.visible).length && top.withA > top.without,
      { added: top.withA - top.without, visibleSites: top.stats.sites.filter((s) => s.visible).map((s) => s.id) });
    await shot(page, out, 'overhead-airport');
    await page.evaluate(() => {
      const c = window.sim.app.airport.site('FRR').center;
      window.sim.freeView({ e: c[0] - 900, n: c[1] - 900, dist: 2200, yaw: 0.8, pitch: 0.45 }); window.sim.advance(0.5);
    });
    await settle(page);
    await shot(page, out, 'oblique-airport');

    // toggle
    const tog = await page.evaluate(() => {
      const cb = document.querySelector('#settingsForm [name=airport]');
      const shown = !cb.closest('label').hidden;
      cb.click(); window.sim.advance(0.1); const off = window.sim.app.airport.group.visible;
      cb.click(); window.sim.advance(0.1); const on = window.sim.app.airport.group.visible;
      return { shown, off, on };
    });
    check('settings toggle hides and shows the airport', tog.shown && tog.off === false && tog.on === true, tog);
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
