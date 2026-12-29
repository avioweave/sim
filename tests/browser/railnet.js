// Rail network in the browser (static demo or live): the switch indicator and switching both ways, a run into a
// siding and back out, the track minimap, and screenshots of a yard, a switch close-up, parallel tracks, a rail
// bridge over a road and the switching HUD.
//   NODE_PATH=<dir with playwright-core> node tests/browser/railnet.js <site-url> <out-dir>
const { launch, openPage } = require('./lib.js');
const fs = require('fs');
const path = require('path');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

(async () => {
  const [base, out] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: !!process.env.GPU });
  const { page, errors, failed } = await openPage(browser, base.replace(/\/?$/, '/') + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  const canvasShot = async (name) => {
    await page.evaluate(() => window.sim.waitIdle(90000));
    await page.evaluate(() => { window.sim.app.updateWorld(); window.sim.advance(1 / 30); });
    await page.evaluate(() => window.sim.waitIdle(60000));
    await page.evaluate(() => window.sim.advance(1 / 30));
    const url = await page.evaluate(() => document.getElementById('view').toDataURL('image/png'));
    const f = path.join(out, name + '.png');
    fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
    console.log('shot', f);
    return f;
  };
  try {
    const rail = await page.evaluate(() => window.sim.rail());
    check('rail network loaded', rail && rail.edges > 100 && rail.switches > 40, rail && { edges: rail.edges, switches: rail.switches, bridges: rail.bridges });
    await page.evaluate(() => window.sim.settings({ detail: 'medium' }));

    // ---------------------------------------------------------------- switching, both ways
    const sw = await page.evaluate(() => {
      const net = window.sim.app.railnet;
      const ok = [...net.switches.values()].filter((s) => net.edges.get(s.trunk).len > 320 && s.legs.every((l) => net.edges.get(l).len > 150) && !net.edges.get(s.trunk).service);
      const s = ok[0];
      return s && { node: s.node, trunk: s.trunk, legs: s.legs, side: s.side, at: s.at, dir: s.dir };
    });
    for (const side of ['L', 'R']) {
      const r = await page.evaluate(({ sw, side }) => {
        const app = window.sim.app, net = app.railnet;
        window.sim.vehicle('train');
        const v = app.vehicle;
        const tr = net.edges.get(sw.trunk), toB = tr.b === sw.node;
        v.spawnOnEdge(sw.trunk, toB ? tr.len - 260 : 260, toB ? 1 : -1);
        v.speed = 8;
        window.sim.setInput({ throttle: 0.2, steer: side === 'L' ? -1 : 1 });
        window.sim.advance(0.5, 1 / 30);
        window.sim.setInput({ throttle: 0.2, steer: 0 });
        app.updateHUD();
        const hud = document.getElementById('railHud');
        const info = v.switchInfo();
        const hudShown = !hud.hidden, hudText = hud.textContent;
        let n = 0;
        const s0 = v.s;
        while (Math.abs(v.s - s0) < 360 && n++ < 4000) window.sim.advance(0.2, 0.05);
        window.sim.setInput(null);
        return { info, hudShown, hudText, edge: v.edgeHere(), mm: !document.getElementById('minimap').hidden };
      }, { sw, side });
      const want = sw.side === side ? sw.legs[1] : sw.legs[0];
      check(`switch ${sw.node}: choosing ${side === 'L' ? 'left' : 'right'} takes ${want}`, r.edge === want && r.hudShown && /Next switch/.test(r.hudText), { edge: r.edge, hud: r.hudText, lined: r.info && r.info.lined });
      check('track minimap shown while driving the train', r.mm);
    }

    // ---------------------------------------------------------------- into a siding and back out
    const sid = await page.evaluate(() => {
      const app = window.sim.app, net = app.railnet;
      const sw = [...net.switches.values()].find((s) => {
        const d = net.edges.get(s.legs[1]); const far = d.a === s.node ? d.b : d.a;
        return d.service && net.endAt.has(far) && d.len > 80 && d.len < 1500 && net.edges.get(s.trunk).len > 200;
      });
      window.sim.vehicle('train');
      const v = app.vehicle, tr = net.edges.get(sw.trunk), toB = tr.b === sw.node;
      v.spawnOnEdge(sw.trunk, toB ? tr.len - 150 : 150, toB ? 1 : -1);
      v.speed = 0;
      const want = sw.side;                 // the diverging leg is on the switch's side
      window.sim.setInput({ throttle: 0.4, steer: want === 'L' ? -1 : 1 });
      window.sim.advance(0.4, 1 / 30);
      const seen = new Set();
      let n = 0;
      window.sim.setInput({ throttle: 0.4 });
      while (n++ < 3000) { window.sim.advance(0.2, 0.05); seen.add(v.edgeHere()); if (v.endAhead && v.speed < 0.05 && v.endAhead.d < 40) break; }
      const stopped = { msg: v.message, d: v.endAhead && v.endAhead.d, inSiding: seen.has(sw.legs[1]) };
      // reverse: stopped + X flips the direction, then drive back out through the (now trailing) switch
      window.sim.setInput({ throttle: 0, reverse: true }); window.sim.advance(0.1, 0.05);
      window.sim.setInput({ throttle: 0.5 });
      const back = new Set(); n = 0;
      while (n++ < 4000) { window.sim.advance(0.2, 0.05); back.add(v.edgeHere()); if (back.has(sw.trunk) && v.switchInfo() === null) break; }
      window.sim.setInput(null);
      return { node: sw.node, siding: sw.legs[1], stopped, dir: v.dir, backOnTrunk: back.has(sw.trunk) };
    });
    check('train enters a siding, stops at its end and comes back out on the main', sid.stopped.inSiding && sid.backOnTrunk && sid.dir === -1, sid);

    // ---------------------------------------------------------------- HUD screenshot: approaching a switch
    await page.evaluate(({ sw }) => {
      const app = window.sim.app, net = app.railnet;
      window.sim.vehicle('train');
      const v = app.vehicle, tr = net.edges.get(sw.trunk), toB = tr.b === sw.node;
      v.spawnOnEdge(sw.trunk, toB ? tr.len - 140 : 140, toB ? 1 : -1);
      v.speed = 6; window.sim.setInput({ throttle: 0.1, steer: sw.side === 'L' ? -1 : 1 }); window.sim.advance(0.3, 1 / 30); window.sim.setInput(null);
      v.speed = 0; app.camMode = 'chase'; app.zoom = 0.7; app.orbitYaw = 0.4; app.orbitPitch = 0.22; app.updateHUD();
    }, { sw });
    console.log('# hud shot', new Date().toISOString());
    await page.evaluate(() => window.sim.waitIdle(60000)).catch((e) => console.log('waitIdle', String(e)));
    await page.evaluate(() => { window.sim.advance(1 / 30); window.sim.app.updateHUD(); });
    console.log('# screenshot', new Date().toISOString());
    await page.screenshot({ path: path.join(out, 'switching-hud.png'), timeout: 300000 });
    console.log('shot', path.join(out, 'switching-hud.png'));

    // ---------------------------------------------------------------- scenery shots (free view)
    const spots = await page.evaluate(() => {
      const net = window.sim.app.railnet, doc = net.doc;
      const yard = doc.yards.slice().sort((a, b) => b.tracks - a.tracks)[0];
      const par = [...net.edges.values()].filter((e) => e.parallel_group && !e.service && e.len > 300).sort((a, b) => b.len - a.len)[0];
      const pm = par && par.pts[(par.pts.length / 2) | 0];
      const road = doc.bridges.filter((b) => (b.over_kind || []).includes('road')).sort((a, b) => a.length - b.length)
        .find((b) => b.length > 10) || doc.bridges[0];
      const swn = [...net.switches.values()].find((s) => s.tagged && !net.edges.get(s.trunk).service && s.legs.every((l) => net.edges.get(l).len > 80));
      return { yard, par: pm && { e: pm[0], n: pm[1], id: par.id }, road, sw: swn && { at: swn.at, dir: swn.dir, node: swn.node } };
    });
    console.log('SPOTS', JSON.stringify({ yard: spots.yard, par: spots.par, road: spots.road && { way: spots.road.way, over: spots.road.over, length: spots.road.length, structure: spots.road.structure }, sw: spots.sw }));
    const free = async (name, o) => { await page.evaluate((o) => { window.sim.freeView(o); window.sim.app.updateFree(0, { throttle: 0, steer: 0, throttleDelta: 0 }); }, o); return canvasShot(name); };
    await free('yard', { e: spots.yard.at[0], n: spots.yard.at[1], dist: 420, yaw: 0.4, pitch: 0.95 });
    const hd = Math.atan2(spots.sw.dir[0], spots.sw.dir[1]);
    await free('switch-closeup', { e: spots.sw.at[0] + spots.sw.dir[0] * 8, n: spots.sw.at[1] + spots.sw.dir[1] * 8, dist: 26, yaw: hd + 0.5, pitch: 0.6 });
    await free('parallel-tracks', { e: spots.par.e, n: spots.par.n, dist: 70, yaw: 0.3, pitch: 0.55 });
    await free('bridge-over-road', { e: spots.road.at[0], n: spots.road.at[1], dist: Math.max(45, spots.road.length * 1.4), yaw: 1.2, pitch: 0.16 });
    const drawn = await page.evaluate(() => { const L = window.sim.app.railLayer; let chunks = 0; for (const rb of L.ribbons) chunks += rb.chunks.size; return { bridges: L.bridges.size, switches: L.sw.size, chunks, attached: L.ribbons.every((rb) => rb.group.parent === L.group) && L.group.parent === window.sim.app.scene }; });
    check('rail bridges and track are built near the camera and stay attached to the scene', drawn.bridges > 0 && drawn.chunks > 0 && drawn.attached, drawn);
  } catch (e) {
    console.error(e);
    check('no exception', false, String(e));
  }
  check('no page errors', errors.length === 0, errors.slice(0, 5));
  check('no failed requests', failed.length === 0, failed.slice(0, 5));
  await browser.close();
  const bad = results.filter((r) => !r.ok).length;
  console.log(`${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
