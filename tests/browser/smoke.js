// Browser smoke tests (Playwright + headless Chromium, SwiftShader by default).
//   NODE_PATH=<dir with playwright-core> node tests/browser/smoke.js <base-url> [out-dir]
// env OWNER: identity header to send (when testing a loopback server); GPU=1 to use the real GPU.
// Checks, for desktop 1280x720 and iPad portrait 820x1180:
//  - the landing view renders real pixels (not blank / not black)
//  - each vehicle loads, moves after N simulated seconds, stays on the terrain (or water / rails)
//  - the initial load fetches a bounded number of tiles, and the resident tile count stays bounded
//    while the car is moved across the county (teleport hops of several km)
//  - no page errors and no failed requests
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
    let black = 0, sum = 0, sum2 = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (l < 8) black++;
      sum += l; sum2 += l * l;
    }
    const n = d.length / 4;
    const mean = sum / n;
    return { black: black / n, mean, std: Math.sqrt(sum2 / n - mean * mean) };
  });
}

async function runViewport(browser, base, label, vp, out) {
  const t0 = Date.now();
  const { ctx, page, errors, requests, failed } = await openPage(browser, base + '?paused=1', { ...vp, owner: process.env.OWNER });
  await page.evaluate(() => window.sim.settings({ detail: 'low', minimap: true }));
  await page.evaluate(() => {
    window.sixpackHash = () => {
      const c = document.getElementById('sixpack');
      if (!c.width) return 'empty';
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let h = 0; for (let i = 0; i < d.length; i += 16) h = (h * 31 + d[i] + d[i + 1] * 7 + d[i + 2] * 13) >>> 0;
      return String(h);
    };
  });
  // landing
  await page.evaluate(() => window.sim.advance(0.5));
  await page.evaluate(() => window.sim.waitIdle(25000));
  const st0 = await page.evaluate(() => window.sim.stats());
  const cs = await canvasStats(page);
  check(`${label}: landing renders terrain (not black, has detail)`, cs.black < 0.05 && cs.std > 8, cs);
  check(`${label}: initial load is bounded (< 400 tile requests, of ~7,800 tiles + aerial)`, st0.fetched < 400, { fetched: st0.fetched, resident: st0.resident });
  await page.screenshot({ path: path.join(out, `${label}-landing.png`), timeout: 120000 });

  const vehicles = [
    { v: 'car', secs: 6, inp: { throttle: 1 }, minMove: 15 },
    { v: 'plane', secs: 16, inp: { throttleSet: 1, pitch: 0.6 }, minMove: 120 },
    { v: 'train', secs: 10, inp: { throttle: 1 }, minMove: 20 },
    { v: 'canoe', secs: 10, inp: { throttle: 1 }, minMove: 10 },
    { v: 'santa', secs: 16, inp: { throttleSet: 1, pitch: 0.4 }, minMove: 120 },
  ];
  for (const t of vehicles) {
    const s0 = await page.evaluate((v) => { const s = window.sim.vehicle(v); window.sim.advance(0.2); return s; }, t.v);
    const g0 = t.v === 'plane' ? await page.evaluate(() => ({ g: window.sim.gauges(), px: sixpackHash() })) : null;
    await page.evaluate(() => window.sim.waitIdle(20000));
    const s1 = await page.evaluate(({ inp, secs }) => {
      window.sim.setInput(inp);
      const out = [];
      const n = Math.round(secs * 10);
      for (let i = 0; i < n; i++) { const s = window.sim.advance(0.1, 0.1); out.push(s); }
      window.sim.setInput(null);
      return { last: out[out.length - 1], maxGap: Math.max(...out.map((s) => { const g = s.vehicle === 'car' && isFinite(s.surface) ? s.surface : s.ground; return isFinite(g) ? Math.abs(s.y - g) : 0; })) };
    }, t);
    await page.evaluate(() => window.sim.waitIdle(15000));
    const moved = Math.hypot(s1.last.e - s0.e, s1.last.n - s0.n);
    check(`${label}: ${t.v} moves (${t.secs} s)`, moved > t.minMove, { moved: Math.round(moved), speed_mps: +s1.last.speed.toFixed(1) });
    if (t.v === 'car') check(`${label}: car stays on the terrain`, s1.maxGap < 1.5, { maxGap: +s1.maxGap.toFixed(2) });
    if (t.v === 'plane') {
      check(`${label}: airplane took off (above ground)`, s1.last.y - s1.last.ground > 5 && !s1.last.onGround, { agl: +(s1.last.y - s1.last.ground).toFixed(1) });
      const g1 = await page.evaluate(() => ({ g: window.sim.gauges(), px: sixpackHash(), shown: getComputedStyle(document.getElementById('sixpack')).display }));
      const hdgDeg = (g1.g.heading * 180) / Math.PI;
      check(`${label}: six-pack shown in airplane mode`, g1.shown === 'block', { display: g1.shown });
      check(`${label}: six-pack gauges follow the flight model (airspeed, altimeter, VSI, heading, attitude)`,
        g0.g && g0.g.kt < 5 && g1.g.kt > 50 && g1.g.altFt > g0.g.altFt + 150 && g1.g.fpm > 200 && Math.abs(hdgDeg - 86.7) < 15 && g1.g.pitch > 0 && g1.px !== g0.px,
        { before: { kt: +g0.g.kt.toFixed(1), altFt: Math.round(g0.g.altFt) }, after: { kt: +g1.g.kt.toFixed(1), altFt: Math.round(g1.g.altFt), fpm: Math.round(g1.g.fpm), hdg: +hdgDeg.toFixed(1), pitchDeg: +(g1.g.pitch * 57.3).toFixed(1), turnDegS: +g1.g.turnDegS.toFixed(2) }, canvasChanged: g1.px !== g0.px });
      // runway 28: take off to the west
      const r28 = await page.evaluate(() => {
        window.sim.runway('28'); window.sim.advance(0.2);
        const a = window.sim.state();
        window.sim.setInput({ throttleSet: 1, pitch: 0.6 });
        for (let k = 0; k < 160; k++) window.sim.advance(0.1, 0.1);
        window.sim.setInput(null);
        const b = window.sim.state(); const g = window.sim.gauges();
        window.sim.runway('10');
        return { startE: a.e, e: b.e, agl: b.y - b.ground, onGround: b.onGround, hdg: (g.heading * 180) / Math.PI };
      });
      check(`${label}: airplane takes off from runway 28 too (westbound)`, !r28.onGround && r28.agl > 5 && r28.e < r28.startE - 100 && Math.abs(r28.hdg - 266.7) < 15, r28);
      // fly over the whole county: hop the airplane over places spanning the county and let tiles load under it
      const sweep = [];
      for (const [name, lat, lng] of [['Rockland (north)', 38.9896, -78.1411], ['Howellsville (north-east)', 38.9748, -78.0792], ['Linden (east)', 38.909, -78.0756],
        ['Browntown (south)', 38.8112, -78.2337], ['Bentonville (south-west)', 38.8314, -78.3168], ['Waterlick (west)', 38.9662, -78.2858], ['Front Royal (centre)', 38.9179, -78.1918]]) {
        const r = await page.evaluate(({ lat, lng }) => {
          const app = window.sim.app, v = app.vehicle;
          const K = Math.PI / 180 * 6371008.8, e = (lng + 78.1905) * K * Math.cos(38.9176 * Math.PI / 180), n = (lat - 38.9176) * K;
          v.e = e; v.n = n; v.y = app.terrain.height(e, n, 400) + 600; v.onGround = false; v.speed = 50; v.pitch = 0; v.roll = 0; v.throttle = 0.7;
          window.sim.advance(2, 0.1);
          return { e, n };
        }, { lat, lng });
        const pend = await page.evaluate(() => window.sim.waitIdle(20000));
        const st = await page.evaluate(({ e, n }) => { const app = window.sim.app; const s = window.sim.state(); return { dataZ: app.terrain.dataZAt(s.e, s.n), drawn: app.terrain.stats.drawn, agl: Math.round(s.y - s.ground), resident: app.terrain.tiles.size }; }, r);
        const cs = await canvasStats(page);
        sweep.push({ name, pending: pend, ...st, black: +cs.black.toFixed(3), std: Math.round(cs.std) });
      }
      check(`${label}: airplane can fly over the whole county with tiles loading (7 places)`, sweep.every((x) => x.dataZ >= 14 && x.drawn > 20 && x.black < 0.05 && x.std > 8 && x.agl > 100 && x.resident <= 640), sweep);
    }
    if (t.v === 'train') check(`${label}: train rides near ground level (within embankment range)`, Math.abs(s1.last.y - s1.last.ground) < 12, { gap: +(s1.last.y - s1.last.ground).toFixed(1) });
    if (t.v === 'santa') check(`${label}: Santa's sleigh takes off from FRR (above ground)`, !s1.last.onGround && s1.last.y - s1.last.ground > 5, { agl: +(s1.last.y - s1.last.ground).toFixed(1) });
    if (t.v === 'canoe') check(`${label}: canoe floats near the river surface`, Math.abs(s1.last.y - s1.last.ground) < 4, { gap: +(s1.last.y - s1.last.ground).toFixed(1) });
    const cs2 = await canvasStats(page);
    check(`${label}: ${t.v} view renders (not black)`, cs2.black < 0.1 && cs2.std > 6, cs2);
    await page.screenshot({ path: path.join(out, `${label}-${t.v}.png`), timeout: 120000 });
  }

  // tile counts stay bounded while driving across the county (car hops between far-apart places)
  await page.evaluate(() => window.sim.vehicle('car'));
  const hops = ['downtown', 'forks', 'linden', 'chester', 'bentonville', 'riverpark', 'airport', 'downtown'];
  let maxRes = 0, maxTerrain = 0;
  const per = [];
  for (const h of hops) {
    await page.evaluate((id) => { window.sim.teleport(id); window.sim.setInput({ throttle: 1 }); window.sim.advance(3, 0.1); window.sim.setInput(null); }, h);
    await page.evaluate(() => window.sim.waitIdle(12000));
    const st = await page.evaluate(() => window.sim.stats());
    const cs = await page.evaluate(() => { const s = window.sim.state(); window.sim.setInput({ throttle: 1 }); let maxGap = 0; for (let k = 0; k < 30; k++) { const q = window.sim.advance(0.1, 0.1); maxGap = Math.max(maxGap, Math.abs(q.y - (isFinite(q.surface) ? q.surface : q.ground))); } window.sim.setInput(null); const q = window.sim.state(); return { moved: Math.round(Math.hypot(q.e - s.e, q.n - s.n)), maxGap: +maxGap.toFixed(2), dataZ: window.sim.app.terrain.dataZAt(q.e, q.n), road: window.sim.hud().place }; });
    maxRes = Math.max(maxRes, st.resident); maxTerrain = Math.max(maxTerrain, st.terrain.resident);
    per.push({ at: h, resident: st.resident, terrain: st.terrain.resident, vec: st.vec.resident, bld: st.bld.resident, tree: st.tree.resident,
      furn: st.furn?.resident ?? 0, furnFar: st.furnFar?.resident ?? 0, wire: st.wire?.resident ?? 0, tall: st.tall?.resident ?? 0, tallFar: st.tallFar?.resident ?? 0, fetched: st.fetched, car: cs });
  }
  // caps: terrain 640 + vec 40 + bld 60 + tree 30 + furn z15 30 + furn z13 16 + wire 24 + tall z13 30 + tall z11 12
  check(`${label}: resident tiles stay bounded across the county (terrain <= 640, objects <= 112, all <= 882)`,
    maxTerrain <= 640 && maxRes <= 882 && per.every((p) => p.furn <= 30 && p.furnFar <= 16 && p.wire <= 24 && p.tall <= 30 && p.tallFar <= 12), { maxTerrain, maxRes, per });
  check(`${label}: car drives anywhere in the county (8 places: moves, stays on full-resolution terrain)`, per.every((p) => p.car.moved > 20 && p.car.maxGap < 1.5 && p.car.dataZ >= 16), per.map((p) => ({ at: p.at, ...p.car })));
  // net::ERR_NETWORK_CHANGED comes from the host's network interfaces changing (VPN / containers), not the app
  const appErrors = errors.filter((e) => !/ERR_NETWORK_CHANGED/.test(e));
  check(`${label}: no page errors`, appErrors.length === 0, { errors: appErrors.slice(0, 5), network_changed_ignored: errors.length - appErrors.length });
  check(`${label}: no failed requests`, failed.length === 0, failed.slice(0, 5));
  console.log(`${label}: ${requests.length} requests, ${Math.round((Date.now() - t0) / 1000)} s`);
  await ctx.close();
}

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'smoke-shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  try {
    const only = process.env.ONLY;
    if (!only || only === 'desktop') await runViewport(browser, base, 'desktop', { width: 1280, height: 720 }, out);
    if (!only || only === 'ipad') await runViewport(browser, base, 'ipad', { width: 820, height: 1180, mobile: true, scale: 1 }, out);
  } finally {
    await browser.close();
  }
  const pass = results.filter((r) => r.ok).length;
  console.log(`\n${pass}/${results.length} checks passed`);
  fs.writeFileSync(path.join(out, 'smoke-results.json'), JSON.stringify(results, null, 1));
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
