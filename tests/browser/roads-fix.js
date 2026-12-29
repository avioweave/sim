// Roads-fix browser check + screenshots: (A) road ribbons draped on the drawn terrain on a hillside, (B) a drivable
// inferred bridge deck, (D) aviation marker balls on a Shenandoah crossing by day and night.
//   NODE_PATH=<dir with playwright-core> OWNER=<login> node tests/browser/roads-fix.js <base-url> <out-dir>
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}
async function shot(page, out, name) {
  await page.evaluate(() => window.sim.waitIdle(60000));
  await page.evaluate(() => window.sim.advance(0.05));
  await page.screenshot({ timeout: 240000, path: path.join(out, name) });
  console.log('shot', name);
}

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || 'roads-fix-shots';
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors, failed } = await openPage(browser, base + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  try {
    await page.evaluate(() => { window.sim.settings({ tod: 14, night: false, minimap: false }); window.sim.vehicle('car'); window.sim.teleport('dickey'); window.sim.advance(0.5); });
    await page.evaluate(() => window.sim.waitIdle(90000));
    await page.evaluate(() => window.sim.advance(0.3));
    await page.evaluate(() => window.sim.waitIdle(60000));
    // (A) every asphalt vertex near the car sits LIFT above the drawn ground (or a deck), and drawnHeight == mesh
    const drape = await page.evaluate(async () => {
      const THREE = await import('three');
      const app = window.sim.app, T = app.terrain, v = app.vehicle;
      let n = 0, lo = Infinity, hi = -Infinity, bad = 0;
      for (const obj of app.roads.pieces.values()) {
        const pos = obj.children[0].geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {        // every vertex (a 9-piece load gave only ~146 at every 3rd)
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          if (Math.hypot(x - v.e, -z - v.n) > 250) continue;
          const g = T.drawnHeight(x, -z);
          const dk = app.brg?.deckAt(x, -z);
          if (g === null || (dk && dk.y > g)) continue;
          const d = y - g; n++; lo = Math.min(lo, d); hi = Math.max(hi, d); if (d < 0.02 || d > 0.4) bad++;
        }
      }
      // ray down onto the terrain meshes at random points: must equal drawnHeight
      const rc = new THREE.Raycaster(); let maxErr = 0, m = 0;
      for (let k = 0; k < 60; k++) {
        const x = v.e + (Math.random() - 0.5) * 300, nn = v.n + (Math.random() - 0.5) * 300;
        rc.set(new THREE.Vector3(x, 5000, -nn), new THREE.Vector3(0, -1, 0));
        const hit = rc.intersectObjects(T.group.children, false)[0];
        const g = T.drawnHeight(x, nn);
        if (hit && g !== null) { maxErr = Math.max(maxErr, Math.abs(hit.point.y - g)); m++; }
      }
      const valid = [...app.roads.pieces.values()].every((o) => app.roads.valid(o));
      return { vertices: n, minLift: +lo.toFixed(3), maxLift: +hi.toFixed(3), bad, rayChecks: m, rayMaxErr: +maxErr.toFixed(4), allPiecesValid: valid, redraped: app.roads.redraped || 0, pieces: app.roads.pieces.size };
    });
    check('road vertices sit just above the drawn ground (no floating / buried edges)', drape.vertices >= 100 && drape.bad === 0 && drape.minLift >= 0.02 && drape.maxLift <= 0.4, drape);
    check('drawnHeight equals the visible terrain mesh', drape.rayChecks > 30 && drape.rayMaxErr < 0.05, drape);
    check('every road piece is draped on the currently drawn LOD', drape.allPiecesValid, drape);
    await page.evaluate(() => { const a = window.sim.app; a.orbitYaw = 1.25; a.orbitPitch = 0.22; a.zoom = 1.6; a.camSmooth = null; a.camOff = null; window.sim.advance(0.1); });
    await shot(page, out, 'A-hillside-road-side.png');
    await page.evaluate(() => { const a = window.sim.app; a.orbitYaw = 0; a.orbitPitch = 0.35; a.zoom = 2.2; a.camSmooth = null; a.camOff = null; window.sim.advance(0.1); });
    await shot(page, out, 'A-hillside-road-chase.png');
    // LOD change: fly the camera up (coarser terrain), back down, and check the pieces were re-draped
    await page.evaluate(async () => { window.sim.freeView({ dist: 3000, pitch: 0.9 }); await window.sim.waitIdle(30000); window.sim.vehicle('car'); window.sim.teleport('dickey'); window.sim.advance(0.5); });
    await page.evaluate(() => window.sim.waitIdle(60000));
    for (let i = 0; i < 3; i++) await page.evaluate(() => window.sim.advance(0.3));
    const re = await page.evaluate(() => ({ valid: [...window.sim.app.roads.pieces.values()].every((o) => window.sim.app.roads.valid(o)), redraped: window.sim.app.roads.redraped || 0 }));
    check('pieces re-draped after the terrain LOD changed', re.valid, re);

    // (B) drive across an inferred bridge (Rolling River Rd, 61 m over the South Fork)
    const A = [-3330.4, 4589.1], B = [-3413.5, 4657.2], M = [-3373.3, 4624.8];
    await page.evaluate(({ A, B }) => {
      const app = window.sim.app, v = app.vehicle;
      const hd = Math.atan2(B[0] - A[0], B[1] - A[1]);
      v.spawn(A[0] - Math.sin(hd) * 40, A[1] - Math.cos(hd) * 40, hd); app.camSmooth = null; app.camOff = null;
      window.sim.advance(0.2);
    }, { A, B });
    await page.evaluate(() => window.sim.waitIdle(60000));
    const br = await page.evaluate(({ M }) => window.sim.deckAt(M[0], M[1], 999), { M });
    check('inferred bridge deck loaded', br && br.src === 'inferred', br);
    let best = null, label = '';
    await page.evaluate(() => window.sim.setInput({ throttle: 0.5 }));
    for (let i = 0; i < 40; i++) {
      const s = await page.evaluate(({ M }) => { const st = window.sim.advance(0.25, 1 / 30); const h = window.sim.hud(); const app = window.sim.app; return { d: Math.hypot(st.e - M[0], st.n - M[1]), y: st.y, ground: app.terrain.heightRaw(st.e, st.n), place: h.place }; }, { M });
      if (!best || s.d < best.d) best = s;
      if (/bridge \(inferred\)/.test(s.place)) label = s.place;
      if (best.d < 4 && s.d > best.d + 30) break;
    }
    await page.evaluate(() => window.sim.setInput(null));
    check('car drives on the deck (not down in the river)', best && br && Math.abs(best.y - br.y) < 0.8 && best.y > best.ground + 1, { best, deck: br && br.y });
    check('HUD says "bridge (inferred)" on the deck', !!label, label);
    await page.evaluate(({ A, B }) => {
      const app = window.sim.app, v = app.vehicle;
      const hd = Math.atan2(B[0] - A[0], B[1] - A[1]);
      v.spawn((A[0] + B[0]) / 2, (A[1] + B[1]) / 2, hd); v.speed = 0;
      app.orbitYaw = 1.35; app.orbitPitch = 0.12; app.zoom = 3.2; app.camSmooth = null; app.camOff = null;
      window.sim.advance(0.2);
    }, { A, B });
    await shot(page, out, 'B-inferred-bridge-rolling-river-rd.png');
    const bc = await page.evaluate(() => window.sim.bridges());
    check('bridge layer stats', bc && bc.resident > 0, bc);

    // (D) Shenandoah crossing with marker balls: inferred span (lit at night) next to a DOF-marked span
    await page.evaluate(() => { window.sim.freeView({ e: 1157, n: 4979, dist: 320, yaw: 2.2, pitch: 0.18 }); });
    await page.evaluate(() => window.sim.waitIdle(90000));
    const mk = await page.evaluate(() => { const app = window.sim.app; const c = {}; for (const t of app.tall.tiles.values()) for (const [k, v] of Object.entries(t.counts || {})) if (/markers/.test(k)) c[k] = (c[k] || 0) + v; return c; });
    check('marker balls loaded (DOF and inferred)', (mk['markers (inferred from FAA guidance)'] || 0) > 0 && (mk['markers (FAA DOF)'] || 0) > 0, mk);
    await shot(page, out, 'D-markers-shenandoah-day.png');
    await page.evaluate(() => { window.sim.settings({ night: true }); window.sim.advance(0.1); });
    const lit = await page.evaluate(() => [...window.sim.app.tall.tiles.values()].filter((t) => t.markLights && t.markLights.visible).length);
    check('lighted markers on at night', lit > 0, lit);
    await shot(page, out, 'D-markers-shenandoah-night.png');
  } catch (e) {
    check('no exception', false, String(e && e.stack || e));
  }
  check('no page errors', errors.length === 0, errors.slice(0, 5));
  check('no failed requests', failed.length === 0, failed.slice(0, 5));
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 1));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(bad.length ? `${bad.length} FAILED` : 'ALL PASS');
  process.exit(bad.length ? 1 : 0);
})();
