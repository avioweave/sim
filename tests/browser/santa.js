// Santa mode browser test (Playwright, SwiftShader):
//   NODE_PATH=<dir with playwright-core> OWNER=<login> node tests/browser/santa.js <base-url> [out-dir]
// Checks: Santa mode opens from ?mode=santa on runway 10 at night; the lead leaves the ground first and the sleigh
// last; a hard turn shows headings differing along the chain (lead first, sleigh last) with spacing in limits; the
// demo autopilot reaches downtown Front Royal; every camera renders; a present drops; no page errors.
// Saves stills (takeoff, chase turn, over town, side, seat, lead) to out-dir.
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:18505/';
  const out = process.argv[3] || 'santa-out';
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: !!process.env.GPU });
  const { page, errors, failed, requests } = await openPage(browser, base + '?mode=santa&paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  await page.evaluate(() => window.sim.settings({ detail: 'low', minimap: false }));
  const shot = async (name, idle = 20000) => { await page.evaluate((t) => window.sim.waitIdle(t), idle); await page.screenshot({ path: path.join(out, name), timeout: 120000 }); };
  const S = () => page.evaluate(() => window.sim.santa());

  const W = () => page.evaluate(() => ({ state: window.weather.state, fog: window.weather.fog, flakes: window.weather.flakes }));
  const w0 = await W();
  check('santa starts with falling snow and thick fog', w0.state === 1 && w0.fog === 2, w0);
  let s = await S();
  check('santa mode opens from ?mode=santa, on the ground at FRR', s.onGround && Math.abs(s.members[0].e - -5600) < 600 && Math.abs(s.members[0].n) < 200, s.members[0]);
  check('night is on', await page.evaluate(() => window.sim.app.night));
  check('nine reindeer + sleigh', s.members.length === 9 && !!s.sleigh, s.members.length);
  await page.evaluate(() => window.sim.advance(0.2));
  await shot('preview-01-runway-fog.png');

  // takeoff run on the runway with full reins and a little back pressure: record who leaves the ground first
  const lift = await page.evaluate(() => {
    window.sim.setInput({ throttleSet: 1, pitch: 0.4 });
    const firstUp = {};
    for (let i = 0; i < 300; i++) {
      window.sim.app.step(0.05); window.sim.app.step(0.05);
      const s = window.sim.santa();
      const app = window.sim.app;
      const gnd = (e, n) => app.terrain.height(e, n, 0);
      const agls = [s.members[0], s.members[1], s.members[8]].map((m) => m.y - gnd(m.e, m.n)).concat([s.sleigh.y - gnd(s.sleigh.e, s.sleigh.n)]);
      agls.forEach((a, k) => { if (firstUp[k] === undefined && a > 0.5) firstUp[k] = i; });
      if (Object.keys(firstUp).length === 4 && s.agl > 25) break;
    }
    return { firstUp, s: window.sim.santa() };
  });
  check('takeoff: lead leaves the ground first, the sleigh last', lift.firstUp[0] <= lift.firstUp[1] && lift.firstUp[1] <= lift.firstUp[2] && lift.firstUp[2] <= lift.firstUp[3] && lift.firstUp[0] < lift.firstUp[3], lift.firstUp);
  await shot('takeoff.png');

  // climb a bit, then a hard right bank: headings along the chain differ and turn in order; spacing in limits
  const turn = await page.evaluate(() => {
    window.sim.setInput({ throttleSet: 0.8, pitch: 0.2 });
    for (let i = 0; i < 80; i++) window.sim.app.step(0.05);
    window.sim.setInput({ throttleSet: 0.8, roll: 1 });
    const h0 = window.sim.santa().chain.headings;
    const when = new Array(6).fill(null);
    let spread = 0, gapMin = 99, gapMax = 0, ropeMin = 99, ropeMax = 0;
    for (let i = 0; i < 80; i++) {
      window.sim.app.step(0.05);
      const c = window.sim.santa().chain;
      c.headings.forEach((h, k) => { let d = h - h0[k]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; if (when[k] === null && d > 0.08) when[k] = i; });
      spread = Math.max(spread, Math.abs(((c.headings[0] - c.headings[5] + 3 * Math.PI) % (2 * Math.PI)) - Math.PI));
      gapMin = Math.min(gapMin, ...c.gaps); gapMax = Math.max(gapMax, ...c.gaps);
      ropeMin = Math.min(ropeMin, c.rope); ropeMax = Math.max(ropeMax, c.rope);
    }
    window.sim.setInput(null);
    return { when, spread, gapMin, gapMax, ropeMin, ropeMax, slack: window.sim.santa().slack };
  });
  const ordered = turn.when.every((w, k) => w !== null && (k === 0 || w >= turn.when[k - 1])) && turn.when[5] > turn.when[0];
  check('hard turn: the lead turns first, each pair after, the sleigh last', ordered, turn.when);
  check('hard turn: lead and sleigh headings differ (lead ahead of the sleigh by > 2 deg)', turn.spread > 0.035, +turn.spread.toFixed(3));
  check('hard turn: pair spacing stays 2.4-3.3 m, sleigh rope 3.0-5.6 m', turn.gapMin > 2.4 && turn.gapMax < 3.3 && turn.ropeMin >= 2.99 && turn.ropeMax <= 5.61, turn);
  await shot('preview-02-chase-turn.png');

  // demo autopilot: takeoff in fog, climb out, downtown, deliveries; record every target pick and landing
  await page.evaluate(async () => { window.__gps = await import('./js/santa-gps.js'); window.__county = (await import('./js/santa-county.js')).COUNTY_OUTLINE; });
  await page.evaluate(() => window.sim.santa({ demo: true, cam: 'chase' }));
  // simulate without rendering (fast under SwiftShader), yielding every simulated second so tiles keep streaming in
  const runDemo = async (maxSecs, until) => page.evaluate(async ({ maxSecs, until }) => {
    const G = window.__gps, C = window.__county, app = window.sim.app;
    const picks = window.__picks ||= [], landings = window.__landings ||= [];
    let s, lastT = window.__lastT || null, lastLand = window.__lastLand || null, minAgl = 1e9, stop = false;
    for (let i = 0; i < maxSecs * 20 && !stop; i++) {
      app.step(0.05);
      s = window.sim.santa();
      if (s.phase === 'deliver') minAgl = Math.min(minAgl, s.agl);
      const T = s.gps && s.gps.target;
      const key = T ? T.label : null;
      if (key && key !== lastT) {
        const r = G.rel(T, s.lead);
        picks.push({ label: key, margin: G.margin(T.e, T.n, C), offDeg: r.off * 57.3, dist: r.dist, fallback: s.gps.fallback });
      }
      lastT = key;
      const L = s.lastLanding;
      if (L && JSON.stringify(L) !== lastLand) { landings.push(L); lastLand = JSON.stringify(L); }
      if (until === 'over-fog' && s.agl > 150 && !s.onGround) stop = true;
      if (until === 'downtown' && s.phase === 'deliver') stop = true;
      if (until === 'drop' && s.gps?.cue?.state === 'drop') stop = true;
      if (until === 'hit' && s.gps?.event === 'Delivered!') stop = true;
      if (until === 'final' && s.phase === 'final') stop = true;
      if (i % 20 === 19) await new Promise((r) => setTimeout(r, 40));
    }
    window.__lastT = lastT; window.__lastLand = lastLand;
    app.render(); app.updateHUD();
    return { s, picks, landings, minAgl };
  }, { maxSecs, until });
  let d = await runDemo(60, 'over-fog');
  await shot('preview-02-climb-out-above-fog.png', 30000);
  d = await runDemo(200, 'downtown');
  check('demo autopilot reaches downtown Front Royal', d.s.phase === 'deliver', { lead: d.s.lead, phase: d.s.phase });
  await runDemo(4, 'none');
  await shot('preview-03-gps-arrow.png', 30000);
  d = await runDemo(120, 'drop');
  await shot('preview-04-drop-now.png', 15000);
  d = await runDemo(60, 'hit');
  await shot('preview-05-delivered.png', 15000);
  d = await runDemo(200, 'final');
  const hits = d.landings.filter((l) => l.result === 'hit');
  check('demo makes 2-3 deliveries over town', hits.length >= 2, { hits: hits.length, landings: d.landings });
  check('obeyed DROP cues land within 15 m (50 ft)', hits.length > 0 && hits.every((l) => l.d <= 15), d.landings.map((l) => l.d && +l.d.toFixed(1)));
  check('every target is >= 1.5 km inside the county line', d.picks.length > 0 && d.picks.every((p) => p.margin >= 1500), d.picks.map((p) => Math.round(p.margin)));
  check('every target is in the forward cone (+-70 deg) when picked', d.picks.every((p) => Math.abs(p.offDeg) <= 70.5), d.picks.map((p) => Math.round(p.offDeg)));
  check('targets are labelled only "Nice house #N"', d.picks.every((p) => /^Nice house #\d+$/.test(p.label)), d.picks.map((p) => p.label));
  check('deliveries stay clear of the ground', d.minAgl > 20, d.minAgl);

  // miss rule: fly straight past the target (no drop) -> a new target within ~2 s of the rule triggering
  const miss = await page.evaluate(async () => {
    const G = window.__gps, C = window.__county, app = window.sim.app;
    window.sim.santa({ demo: false, at: { e: -2600, n: 0, heading: Math.PI / 2, speed: 38, agl: 120 } });
    window.sim.setInput({ throttleSet: 0.55 });
    let first = null, trig = null, out = null;
    for (let i = 0; i < 2400; i++) {
      app.step(0.05);
      if (i % 20 === 19) await new Promise((r) => setTimeout(r, 40));
      const s = window.sim.santa();
      const T = s.gps && s.gps.target;
      if (!first) { if (T) first = { ...T }; continue; }
      // the rule: behind (> 100 deg) and > 300 m away, or behind and only reachable with a sharp U-turn
      if (trig === null && G.missed(first, s.lead, Math.max(s.speed, 20))) trig = i * 0.05;
      if (T && T.label !== first.label) {
        const r2 = G.rel(T, s.lead);
        out = { first: first.label, next: T.label, trig, at: i * 0.05, offDeg: r2.off * 57.3, dist: r2.dist, margin: G.margin(T.e, T.n, C), misses: s.gps.misses };
        break;
      }
    }
    window.sim.setInput(null);
    return out;
  });
  check('flying past a house: a new house is chosen within ~2 s', !!miss && miss.trig !== null && miss.at - miss.trig <= 2.1, miss);
  check('the new house is ahead and inside the county margin', !!miss && Math.abs(miss.offDeg) <= 70.5 && miss.margin >= 1500, miss);

  // cameras + snow on/off over town at night
  await page.evaluate(() => window.sim.santa({ demo: false, at: { e: -900, n: 30, heading: Math.PI / 2, speed: 38, agl: 110 } }));
  await page.evaluate(() => { window.sim.santa({ cam: 'chase' }); for (let i = 0; i < 40; i++) window.sim.app.step(0.05); });
  await shot('preview-06-over-town-snow.png', 30000);
  await page.evaluate(() => { window.weather.set(0); window.weather.setFog(0); window.sim.advance(0.1, 0.05); });
  await shot('preview-07-over-town-no-snow.png', 15000);
  await page.evaluate(() => { window.weather.set(1); window.weather.setFog(1); });
  for (const [cam, name] of [['side', 'preview-08-side.png'], ['cockpit', 'preview-09-santas-view.png'], ['lead', 'preview-10-nose-glow-lead-cam.png']]) {
    await page.evaluate((c) => { window.sim.santa({ cam: c }); window.sim.advance(0.5, 0.05); }, cam);
    await shot(name, 15000);
  }
  await page.evaluate(() => window.sim.santa({ cam: 'chase' }));

  // weather toggles: no leaks (geometries/textures and flake count stable over repeated toggles); render cost
  const leak = await page.evaluate(() => {
    // toggle and step only the weather (no world update, so no tiles stream in between the two counts)
    const app = window.sim.app, info = app.renderer.info.memory;
    app.render();
    const m0 = { g: info.geometries, t: info.textures, children: app.scene.children.length };
    const counts = [];
    for (let i = 0; i < 30; i++) { window.weather.cycle(); window.weather.setFog(window.weather.fog + 1); app.weather.step(0.05, app.camera, [], null); app.render(); counts.push(window.weather.flakes); }
    window.weather.set(1); window.weather.setFog(1); app.render();
    return { m0, m1: { g: info.geometries, t: info.textures, children: app.scene.children.length }, flakes: [...new Set(counts)] };
  });
  check('weather toggles do not leak (geometries/textures stable)', leak.m1.g === leak.m0.g && leak.m1.t === leak.m0.t && leak.m1.children === leak.m0.children, leak);
  const perf = async (label) => page.evaluate((label) => {
    const app = window.sim.app, gl = app.renderer.getContext();
    const ms = (st, fog) => {
      window.weather.set(st); window.weather.setFog(fog); app.render(); gl.finish();
      const t0 = performance.now();
      for (let i = 0; i < 6; i++) { app.step(1 / 30); app.render(); }
      gl.finish();
      return (performance.now() - t0) / 6;
    };
    const off = ms(0, 0), on = ms(1, 1), heavy = (window.weather.setDensity('heavy'), ms(2, 2));
    window.weather.setDensity('light'); window.weather.set(1); window.weather.setFog(1);
    return { label, offMs: +off.toFixed(1), snowFogMs: +on.toFixed(1), heavySnowThickFogCoverMs: +heavy.toFixed(1) };
  }, label);
  const p1 = await perf('desktop 1280x720 SwiftShader');
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.evaluate(() => { window.sim.app.resize(); window.sim.settings({ detail: 'low' }); });
  const p2 = await perf('iPad-class 820x1180 low detail SwiftShader');
  console.log('PERF', JSON.stringify([p1, p2]));
  check('snow + fog cost is modest (< 1.6x the frame time without)', p2.snowFogMs < p2.offMs * 1.6 + 5, [p1, p2]);
  const origin = new URL(base).origin;
  const external = requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:'));
  check('no external URLs requested', external.length === 0, external.slice(0, 5));
  const badFail = failed.filter((f) => !/favicon/.test(f));
  check('no page errors', errors.length === 0, errors.slice(0, 5));
  check('no failed requests', badFail.length === 0, badFail.slice(0, 5));
  fs.writeFileSync(path.join(out, 'santa-results.json'), JSON.stringify(results, null, 1));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
