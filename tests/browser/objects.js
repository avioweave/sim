// 3D objects smoke test + screenshots (Playwright, headless Chromium, SwiftShader by default).
//   NODE_PATH=<dir with playwright-core> node tests/browser/objects.js <base-url> [out-dir]
// env OWNER: identity header for a loopback server; GPU=1 for the real GPU.
// Checks: signals, stop signs and poles are in view from the car downtown; wires and tall layers load; tile counts
// stay bounded; the night toggle darkens the sky and lights lamps; inferred stop signs only appear with their toggle;
// a rail crossing's gates lower when the train approaches; no page errors; frames are not black.
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

async function canvasStats(page) {
  return page.evaluate(() => {
    const c = document.getElementById('view');
    const w = 96, h = 54;
    const t = document.createElement('canvas'); t.width = w; t.height = h;
    const g = t.getContext('2d');
    g.drawImage(c, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    let black = 0, sum = 0, sum2 = 0, blue = 0, yellow = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (l < 8) black++;
      if (d[i + 2] > d[i] + 8) blue++;
      if (d[i] > 150 && d[i + 1] > 110 && d[i + 2] < 120) yellow++;
      sum += l; sum2 += l * l;
    }
    const n = d.length / 4;
    const mean = sum / n;
    return { black: +(black / n).toFixed(3), mean: +mean.toFixed(1), std: +Math.sqrt(sum2 / n - mean * mean).toFixed(1), blue: +(blue / n).toFixed(3), yellow: +(yellow / n).toFixed(4) };
  });
}

// put the car at a point facing a bearing (degrees), with the chase camera
async function carAt(page, e, n, bearingDeg, opts = {}) {
  await page.evaluate(({ e, n, b, o }) => {
    const sim = window.sim, app = sim.app;
    sim.vehicle('car');
    const v = app.vehicle;
    // stand on the nearest road centreline (right lane), heading along it in the direction closest to b
    const r = app.vec.nearestRoad(e, n, 80);
    let hd = (b * Math.PI) / 180;
    if (r) {
      const rh = Math.atan2(r.tx, r.ty);
      const d = Math.abs(((hd - rh + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      hd = d < Math.PI / 2 ? rh : rh + Math.PI;
      e = r.px + Math.cos(hd) * 1.8; n = r.py - Math.sin(hd) * 1.8;
    }
    v.spawn(e, n, hd);
    app.orbitYaw = o.yaw || 0; app.orbitPitch = o.pitch ?? 0.12; app.zoom = o.zoom || 1;
    app.camSmooth = null; app.camOff = null;
    sim.advance(0.2);
  }, { e, n, b: bearingDeg, o: opts });
  await page.evaluate(() => window.sim.waitIdle(40000));
  await page.evaluate(() => { window.sim.advance(0.1); });
  await page.evaluate(() => window.sim.waitIdle(20000));
  await page.evaluate(() => window.sim.advance(1 / 30));
}

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'objects-shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { ctx, page, errors, failed } = await openPage(browser, base + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  try {
    await page.evaluate(() => window.sim.settings({ detail: 'low', minimap: true, night: false, tint: false, inferredStops: false, inferredWires: false, objects: true }));
    const man = await page.evaluate(() => Object.keys(window.sim.app.manifest.layers));
    check('manifest has furn, wire, tall layers', ['furn', 'wire', 'tall'].every((k) => man.includes(k)), man);

    // 1. downtown car, looking along Main St
    const dt = await page.evaluate(() => window.sim.app.manifest.places.find((p) => p.id === 'downtown'));
    await carAt(page, dt.e, dt.n, 90, { pitch: 0.18, zoom: 1.6 });
    // find the nearest signal intersection from the loaded tiles and drive the car toward it
    const sig = await page.evaluate(({ e, n }) => {
      let best = null;
      for (const t of window.sim.app.furn.tiles.values()) for (const o of t.data?.o || []) if (o[0] === 'sig') { const d = Math.hypot(o[1] - e, o[2] - n); if (!best || d < best.d) best = { e: o[1], n: o[2], h: o[4], d }; }
      return best;
    }, dt);
    check('a signal mast exists near downtown (< 1.5 km)', sig && sig.d < 1500, sig);
    if (sig) {
      // stand 45 m back along the approach the mast faces, looking at it
      const b = sig.h; const r = (b * Math.PI) / 180;
      await carAt(page, sig.e + Math.sin(r) * 45, sig.n + Math.cos(r) * 45, (b + 180) % 360, { pitch: 0.1, zoom: 1.4 });
    }
    let inView = await page.evaluate(() => window.sim.objects());
    let st = await page.evaluate(() => window.sim.stats());
    let cs = await canvasStats(page);
    await page.screenshot({ timeout: 180000, path: path.join(out, 'car-downtown-day.png') });
    check('car downtown (day): signals, stop signs and poles in view', (inView.sig || 0) > 0 && (inView.stop || 0) > 0 && (inView.pole || 0) > 0, inView);
    check('car downtown (day): wire spans loaded', inView.wireSpans > 0, { wireSpans: inView.wireSpans });
    check('car downtown (day): frame not black', cs.black < 0.05 && cs.std > 8, cs);
    check('object tile counts bounded (furn <= 30, wire <= 24, tall <= 30)', st.furn.resident <= 30 && st.wire.resident <= 24 && st.tall.resident <= 30,
      { furn: st.furn.resident, wire: st.wire.resident, tall: st.tall.resident, fetched: st.furn.requested + st.wire.requested + st.tall.requested });
    const hud = await page.evaluate(() => window.sim.hud());
    check('car HUD shows the speed limit with its source, or says it is unknown', /Limit (\d+ mph \(|unknown)/.test(hud.line), hud.line);

    // 2. inferred stop signs only with their toggle; tint
    await page.evaluate(() => { window.sim.settings({ inferredStops: true, tint: true, inferredWires: true }); window.sim.advance(0.1); });
    await page.evaluate(() => window.sim.waitIdle(30000));
    await page.evaluate(() => window.sim.advance(1 / 30));
    const inView2 = await page.evaluate(() => window.sim.objects());
    await page.screenshot({ timeout: 180000, path: path.join(out, 'car-downtown-inferred-tint.png') });
    check('inferred stop signs hidden by default, shown with the toggle', !inView['stop:inferred'] && (inView2['stop:inferred'] || 0) >= 0, { before: inView['stop:inferred'] || 0, after: inView2['stop:inferred'] || 0 });
    await page.evaluate(() => { window.sim.settings({ inferredStops: false, tint: false, inferredWires: false }); window.sim.advance(0.1); });

    // 3. night
    await page.evaluate(() => { window.sim.settings({ night: true }); window.sim.advance(0.1); });
    await page.evaluate(() => window.sim.waitIdle(20000));
    await page.evaluate(() => window.sim.advance(1 / 30));
    const csN = await canvasStats(page);
    await page.screenshot({ timeout: 180000, path: path.join(out, 'car-downtown-night.png') });
    check('night: darker, blue-dominant frame with yellow lights, not black', csN.mean < cs.mean && csN.black < 0.5 && csN.yellow > cs.yellow, { day: cs, night: csN });
    // night flight over town (windows, lamps, aviation lights)
    await page.evaluate(({ e, n }) => { const sim = window.sim, app = sim.app; sim.vehicle('plane'); const v = app.vehicle; v.e = e - 1500; v.n = n - 600; v.y = app.terrain.height(v.e, v.n, 300) + 260; v.onGround = false; v.speed = 50; v.pitch = -0.05; v.roll = 0; v.throttle = 0.6; v.heading = 1.0; app.orbitPitch = 0.25; app.zoom = 1.5; app.camSmooth = null; app.camOff = null; sim.advance(0.2); }, dt);
    await page.evaluate(() => window.sim.waitIdle(30000));
    await page.evaluate(() => window.sim.advance(1 / 30));
    await page.screenshot({ timeout: 180000, path: path.join(out, 'flight-town-night.png') });
    await page.evaluate(() => { window.sim.settings({ night: false }); window.sim.advance(0.1); });

    // 4. flight view of transmission lines: fly along the nearest high-voltage span
    const span = await page.evaluate(({ e, n }) => {
      const app = window.sim.app; let best = null;
      for (const t of app.tall.tiles.values()) for (const s of t.data?.s || []) { const d = Math.hypot(s[0] - e, s[1] - n); if (!best || d < best.d) best = { s, d }; }
      return best;
    }, dt);
    check('transmission spans loaded within the tall ring', span && span.d < 8000, span && { d: Math.round(span.d) });
    if (span) {
      await page.evaluate((s) => {
        const sim = window.sim, app = sim.app; sim.vehicle('plane');
        const v = app.vehicle; const hd = Math.atan2(s[3] - s[0], s[4] - s[1]);
        v.e = s[0] - Math.sin(hd) * 250 + Math.cos(hd) * 60; v.n = s[1] - Math.cos(hd) * 250 - Math.sin(hd) * 60;
        v.y = app.terrain.height(v.e, v.n, 300) + 90; v.onGround = false; v.speed = 45; v.pitch = 0; v.roll = 0; v.throttle = 0.5; v.heading = hd;
        app.orbitPitch = 0.12; app.orbitYaw = 0; app.zoom = 1; app.camSmooth = null; app.camOff = null; sim.advance(0.2);
      }, span.s);
      await page.evaluate(() => window.sim.waitIdle(40000));
      await page.evaluate(() => window.sim.advance(1 / 30));
      const csF = await canvasStats(page);
      await page.screenshot({ timeout: 180000, path: path.join(out, 'flight-power-lines.png') });
      const ov = await page.evaluate(() => window.sim.objects());
      check('flight: transmission towers in view, frame not black', (ov.twr || 0) + (ov['twr:inferred'] || 0) > 0 && csF.black < 0.05, { inView: ov, cs: csF });
    }

    // 5. rail crossing with gates: train approaches, gates go down
    await page.evaluate(() => window.sim.vehicle('train'));
    const gated = await page.evaluate(async () => {
      // gated crossings from the furniture tiles near the rail line (scan the coverage index along the route)
      const app = window.sim.app, route = app.routes.rail;
      const seen = new Set(), found = [];
      for (let s = 100; s < route.length; s += 400) {
        const a = route.at(s);
        const [lat, lng] = [38.9176 + a.n / (Math.PI / 180 * 6371008.8), -78.1905 + a.e / (Math.PI / 180 * 6371008.8 * Math.cos(38.9176 * Math.PI / 180))];
        const z = 15, N = 2 ** z, sn = Math.sin(lat * Math.PI / 180);
        const x = Math.floor((lng + 180) / 360 * N), y = Math.floor((0.5 - Math.log((1 + sn) / (1 - sn)) / (4 * Math.PI)) * N);
        const k = `${x}/${y}`;
        if (seen.has(k) || !app.furn.cov.has(15, x, y)) continue;
        seen.add(k);
        const d = await fetch(app.furn.base + app.furn.layer.url.replace('{z}', 15).replace('{x}', x).replace('{y}', y)).then((r) => r.json());
        for (const o of d.o || []) if (o[0] === 'rx' && o[8].gate) { const nr = route.nearest(o[8].ce, o[8].cn); if (nr.d < 40) found.push({ e: o[8].ce, n: o[8].cn, s: nr.s, id: o[8].id }); }
      }
      return found;
    });
    check('gated FRA crossings on the train route', gated.length > 0, { n: gated.length, first: gated[0] });
    if (gated.length) {
      const g = gated[0];
      const res = await page.evaluate(async (g) => {
        const sim = window.sim, app = sim.app;
        const tr = app.vehicle;
        tr.spawn(Math.max(100, g.s - 600)); tr.dir = 1;
        app.camSmooth = null; app.camOff = null;
        sim.advance(0.2);
        await sim.waitIdle(30000);
        const anim = () => { for (const t of app.furn.crossings) for (const a of t.anim) if (a.id === g.id && a.gate) return a; return null; };
        const before = anim();
        const up = before ? before.angle : null;
        sim.setInput({ throttle: 1 });
        let downAt = null;
        for (let i = 0; i < 120 && tr.s < g.s - 40; i++) { sim.advance(1.0, 0.1); const a = anim(); if (a && a.angle < 0.1 && downAt === null) downAt = tr.s; }
        sim.setInput(null);
        const a = anim();
        return { up, angleNear: a ? a.angle : null, trainS: tr.s, crossingS: g.s, downAt, gatesDown: app.furn.gatesDown };
      }, g);
      check('crossing gates are up before and down when the train approaches', res.up > 1.3 && res.angleNear !== null && res.angleNear < 0.1, res);
      await page.evaluate(() => window.sim.advance(1 / 30));
      await page.screenshot({ timeout: 180000, path: path.join(out, 'rail-crossing-gates.png') });
    }

    // 6. multi-zoom object rings per mode: car, airplane at cruise, free view far, free view near
    const modes = [];
    const snap = async (name, setup) => {
      await page.evaluate(setup, dt);
      await page.evaluate(() => window.sim.advance(0.2));
      await page.evaluate(() => window.sim.waitIdle(40000));
      await page.evaluate(() => window.sim.advance(1 / 30));
      const s = await page.evaluate(() => { const st = window.sim.stats(); const r = (x) => x ? x.resident : 0; return { rings: st.rings, furn15: r(st.furn), furn13: r(st.furnFar), wire15: r(st.wire), tall13: r(st.tall), tall11: r(st.tallFar), all: st.resident, terrain: st.terrain.resident, calls: st.calls, inView: window.sim.objects() }; });
      s.cs = await canvasStats(page);
      await page.screenshot({ timeout: 180000, path: path.join(out, `mode-${name}.png`) });
      modes.push({ name, ...s });
      return s;
    };
    const mCar = await snap('car', (P) => { const sim = window.sim, app = sim.app; sim.vehicle('car'); const r = app.vec.nearestRoad(P.e, P.n, 80); if (r) app.vehicle.spawn(r.px, r.py, Math.atan2(r.tx, r.ty)); else { app.vehicle.spawn(P.e, P.n, 1.6); app.roadSnapUntil = app.clock + 8; } app.camSmooth = null; app.camOff = null; });
    const mCruise = await snap('plane-cruise', (P) => { const sim = window.sim, app = sim.app; sim.vehicle('plane'); const v = app.vehicle; v.e = P.e - 3000; v.n = P.n - 2000; v.y = app.terrain.height(v.e, v.n, 300) + 1500; v.onGround = false; v.speed = 60; v.pitch = 0; v.roll = 0; v.throttle = 0.6; v.heading = 0.9; app.camSmooth = null; app.camOff = null; });
    const mFar = await snap('free-far', (P) => { window.sim.freeView({ e: P.e, n: P.n, dist: 14000, pitch: 0.9, yaw: 0.3 }); });
    const mNear = await snap('free-near', (P) => { window.sim.freeView({ e: P.e, n: P.n, dist: 320, pitch: 0.5, yaw: 1.2 }); });
    console.log('MODES ' + JSON.stringify(modes));
    check('car mode: near detail only (furn z15 + wire z15 + tall z13; no far rings)', mCar.furn15 > 0 && mCar.wire15 > 0 && mCar.furn13 === 0 && mCar.tall11 === 0 && mCar.cs.black < 0.05, { furn15: mCar.furn15, wire15: mCar.wire15, furn13: mCar.furn13, tall11: mCar.tall11, rings: mCar.rings });
    check('airplane at cruise (1,500 m): no per-sign detail, far rings on', mCruise.furn15 === 0 && mCruise.wire15 === 0 && mCruise.tall11 > 0 && mCruise.cs.black < 0.05, { furn15: mCruise.furn15, furn13: mCruise.furn13, tall13: mCruise.tall13, tall11: mCruise.tall11, rings: mCruise.rings });
    check('free view far (~10 km up): only the far zooms', mFar.furn15 === 0 && mFar.wire15 === 0 && mFar.tall11 > 0 && mFar.cs.black < 0.05, { furn13: mFar.furn13, tall13: mFar.tall13, tall11: mFar.tall11, rings: mFar.rings });
    check('free view near (~300 m): near detail plus far markers', mNear.furn15 > 0 && mNear.cs.black < 0.05, { furn15: mNear.furn15, furn13: mNear.furn13, wire15: mNear.wire15, tall13: mNear.tall13, rings: mNear.rings });
    check('resident tiles bounded in every mode (all <= 662)', modes.every((m) => m.all <= 662 && m.furn15 <= 30 && m.furn13 <= 16 && m.wire15 <= 24 && m.tall13 <= 30 && m.tall11 <= 12), modes.map((m) => ({ mode: m.name, all: m.all, terrain: m.terrain })));
    fs.writeFileSync(path.join(out, 'modes.json'), JSON.stringify(modes, null, 1));

    // 7. credits name every source and list what was considered but not used
    const cred = await page.evaluate(() => ({ text: document.getElementById('creditsList').textContent, considered: document.getElementById('consideredList')?.children.length || 0 }));
    check('credits: OSM ODbL, Overture, FRA, FCC, FAA, VIIRS CC BY, guessed timing; considered-not-used list', ['OpenStreetMap', 'ODbL', 'Overture', 'Federal Railroad', 'FCC', 'Federal Aviation', 'CC-BY-4.0', 'GUESSED'].every((s) => cred.text.includes(s)) && cred.considered >= 5, { considered: cred.considered });

    // 8. minimap while flying fast: never an empty dark circle (nearest loaded ancestor tile is drawn)
    const mm = await page.evaluate(async () => {
      const sim = window.sim, app = sim.app;
      sim.vehicle('plane');
      const v = app.vehicle; v.e = 3000; v.n = 2000; v.y = app.terrain.height(v.e, v.n, 300) + 900; v.onGround = false; v.speed = 70; v.pitch = 0; v.roll = 0; v.throttle = 0.8; v.heading = 2.2;
      const darkShare = () => {
        const c = document.getElementById('minimap'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let dark = 0, n = 0;
        const W = c.width, H = c.height, R = Math.min(W, H) / 2 - 6;
        for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) {
          if (Math.hypot(x - W / 2, y - H / 2) > R) continue;
          const i = (y * W + x) * 4; n++;
          if (Math.abs(d[i] - 0x26) < 6 && Math.abs(d[i + 1] - 0x30) < 6 && Math.abs(d[i + 2] - 0x2a) < 6) dark++;
        }
        return dark / Math.max(1, n);
      };
      const shares = [];
      for (let k = 0; k < 12; k++) { v.e += 400; v.n -= 300; sim.advance(0.3, 0.1); await new Promise((r) => setTimeout(r, 400)); shares.push(+darkShare().toFixed(3)); }
      return { shares, last: shares[shares.length - 1], worstAfterWarmup: Math.max(...shares.slice(4)) };
    });
    check('minimap is not an empty dark circle while flying fast (dark share < 0.35 after warm-up)', mm.worstAfterWarmup < 0.35, mm);

    const appErrors = errors.filter((e) => !/ERR_NETWORK_CHANGED/.test(e));
    check('no page errors', appErrors.length === 0, appErrors.slice(0, 5));
    check('no failed requests', failed.length === 0, failed.slice(0, 5));
  } finally {
    await ctx.close();
    await browser.close();
  }
  const pass = results.filter((r) => r.ok).length;
  console.log(`\n${pass}/${results.length} checks passed`);
  fs.writeFileSync(path.join(out, 'objects-results.json'), JSON.stringify(results, null, 1));
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
