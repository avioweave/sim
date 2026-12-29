// Airport clear of trees (hotfix/airport-trees, Lewis 2026-12-27: "trees are in the middle of the airport, so i can't
// take off"). Spawns the plane on runway 10 at FRR, loads every tile around it, counts drawn tree instances (flora
// tile trees + client gap fillers) inside the runway clear zone and on the pavement, screenshots from the threshold
// looking down the runway (chase view, today's date and July), then flies a full-throttle takeoff and checks the climb.
//   NODE_PATH=<dir with playwright-core> OWNER=<login> node tests/browser/airport-trees.js <base-url> [out-dir]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const base = process.argv[2] || 'http://127.0.0.1:18515/';
const out = process.argv[3] || 'shots-airport-trees';
fs.mkdirSync(out, { recursive: true });
const OWNER = process.env.OWNER;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

async function png(page, name) {
  const url = await page.evaluate(() => document.getElementById('view').toDataURL('image/png'));
  const f = path.join(out, name + '.png');
  fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
  console.log('shot', f);
  return f;
}

// trees drawn near the runway: every resident flora tile's tree list (tile trees + fillers), measured against the
// runway centreline from routes/airport.json (ENU metres). Zone is slightly inside the build's 75 m / 300 m (EPSG:5070
// vs local ENU scale), pavement = 12 m each side.
const COUNT = () => {
  const app = sim.app, r = app.runway;
  const [ax, ay] = r.west_end, [bx, by] = r.east_end;
  const L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L;
  let zone = 0, pave = 0, fillersZone = 0, total = 0, tiles = 0, near = [];
  const layer = app.trees;
  for (const t of layer.tiles.values()) {
    const T = t.trees;
    if (!T) continue;
    tiles++;
    for (let i = 0; i < T.n; i++) {
      const dx = T.e[i] - ax, dy = T.nn[i] - ay;
      const along = dx * ux + dy * uy, across = Math.abs(-dx * uy + dy * ux);
      total++;
      if (along > -290 && along < L + 290 && across < 72) {
        zone++;
        if (T.fillers && i >= T.n - T.fillers) fillersZone++;
        if (near.length < 10) near.push([Math.round(along), Math.round(across)]);
        if (along > 0 && along < L && across < 12) pave++;
      }
    }
  }
  return { zone, pave, fillersZone, total, tiles, near, mode: app.forest?.mode, runwayLen: Math.round(L) };
};

async function settle(page, date) {
  return page.evaluate(async (date) => {
    sim.settings({ treeDate: date, night: false, tod: 13.5, fog: false });
    for (let k = 0; k < 3; k++) { sim.app.step(1 / 30); await sim.waitIdle(240000); }
    for (let k = 0; k < 60; k++) { sim.app.step(1 / 30); if (k % 30 === 0) await new Promise((r) => setTimeout(r, 50)); }
    await sim.waitIdle(240000);
    sim.advance(0.05);
    return sim.state();
  }, date);
}

(async () => {
  const browser = await launch({ gpu: !!process.env.GPU });
  try {
    const { page, errors, failed } = await openPage(browser, base + '?paused=1', { owner: OWNER });
    await page.evaluate(() => { sim.pause(); sim.runway('10'); sim.vehicle('plane'); });
    for (const mode of ['simple', 'procedural']) {
      await page.evaluate((m) => sim.settings({ trees: m }), mode);
      const st = await settle(page, '2026-12-27');
      const c = await page.evaluate(COUNT);
      console.log(mode, 'state', JSON.stringify({ e: st.e, n: st.n, y: st.y }), 'count', JSON.stringify(c));
      check(`${mode}: flora tiles around the airport loaded`, c.tiles >= 4 && c.total > 1000, { tiles: c.tiles, total: c.total });
      check(`${mode}: no tree instances in the runway clear zone (incl. fillers)`, c.zone === 0, c);
      check(`${mode}: no tree instances on the runway pavement`, c.pave === 0, c.pave);
      await png(page, `${mode}-runway10-threshold-dec27`);
      if (mode === 'simple') { await settle(page, '2026-07-15'); await png(page, `${mode}-runway10-threshold-july`); }
    }
    // overhead look down the runway from above the threshold (free view), simple trees, July (leaves on)
    await page.evaluate(() => sim.settings({ trees: 'simple' }));
    await page.evaluate(() => { const r = sim.app.runway; sim.freeView({ e: r.west_end[0] - 120, n: r.west_end[1] - 5, dist: 160, yaw: -Math.PI / 2, pitch: 0.28 }); });
    await settle(page, '2026-07-15');
    await page.evaluate(() => { const r = sim.app.runway; sim.freeView({ e: r.west_end[0] - 120, n: r.west_end[1] - 5, dist: 160, yaw: -Math.PI / 2, pitch: 0.28 }); });
    await settle(page, '2026-07-15');
    await png(page, 'freeview-over-threshold-july');
    // takeoff: back to the plane on runway 10, full throttle, gentle back pressure once fast
    await page.evaluate(() => { sim.runway('10'); sim.vehicle('plane'); });
    await settle(page, '2026-12-27');
    const tk = await page.evaluate(async () => {
      const s0 = sim.state();
      const log = [];
      sim.setInput({ throttleSet: 1, throttle: 1 });
      for (let i = 0; i < 40 * 30; i++) {
        const v = sim.app.vehicle;
        sim.setInput({ throttleSet: 1, throttle: 1, pitch: v.speed > 28 ? 0.45 : 0 });
        sim.app.step(1 / 30);
        if (i % 30 === 0) { log.push({ t: i / 30, speed: +v.speed.toFixed(1), y: +v.y.toFixed(1), ground: v.onGround, msg: v.message }); await new Promise((r) => setTimeout(r, 20)); }
      }
      const v = sim.app.vehicle;
      const g = sim.app.terrain.height(v.e, v.n, 0);
      sim.setInput(null);
      return { start: { e: s0.e, n: s0.n, y: s0.y }, end: { e: v.e, n: v.n, y: v.y, agl: v.y - g, onGround: v.onGround, crash: v.crashT, msg: v.message }, log };
    });
    console.log('takeoff', JSON.stringify(tk));
    check('plane takes off from runway 10 and climbs (> 60 m above ground after 40 s, no crash)', !tk.end.onGround && tk.end.agl > 60 && !tk.end.crash, tk.end);
    await page.evaluate(() => sim.advance(0.05));
    await png(page, 'takeoff-climbout');
    check('no page errors', errors.length === 0, errors.slice(0, 5));
    check('no failed requests', failed.length === 0, failed.slice(0, 5));
  } catch (e) {
    check('script ran', false, e.message.split('\n')[0]);
  } finally {
    fs.writeFileSync(path.join(out, 'airport-trees-results.json'), JSON.stringify({ results }, null, 1));
    await browser.close();
  }
  const bad = results.filter((r) => !r.ok);
  console.log(`${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})();
