// Bridge drive check: a car is moved along real roads over and under bridge decks, and its height is checked against
// the surface it rides at every 2 m step (the car's own ground logic: terrain.height with its y as the 3 m deck hint).
//   NODE_PATH=<dir with playwright-core> OWNER=<login> node tests/browser/bridges.js <base-url> <out-dir> [cases.json]
// cases.json (default tests/browser/bridge-drives.json): [{ name, kind: "over" | "under", path: [[e, n], ...],
//   at: [e, n] (where the path crosses the deck) }]
// Checks per case: the vehicle is never below the bare ground (y - ground >= -0.05 m) and never more than 0.6 m off
// the surface it rides; "over": at the crossing it is on the deck (within 0.6 m); "under": at the crossing a deck is
// overhead (>= 3 m above) and the vehicle stayed below it (no snapping up onto the deck from below).
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || 'bridges-shots';
  const cases = JSON.parse(fs.readFileSync(process.argv[4] || path.join(__dirname, 'bridge-drives.json'), 'utf8'));
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors, failed } = await openPage(browser, base + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  const summary = [];
  try {
    await page.evaluate(() => { window.sim.settings({ tod: 14, night: false, minimap: false }); window.sim.vehicle('car'); });
    for (const c of cases) {
      // start: settle at the first point (full-resolution ground and the bridge tiles loaded)
      await page.evaluate(({ c }) => {
        const app = window.sim.app, v = app.vehicle, [a, b] = c.path;
        v.settleTop = false; app.roadSnapUntil = 0;
        v.e = a[0]; v.n = a[1]; v.heading = Math.atan2(b[0] - a[0], b[1] - a[1]); v.speed = 0;
        v.y = app.terrain.height(a[0], a[1], -1e9);
        app.camSmooth = null; app.camOff = null;
        app.step(0.1);
      }, { c });
      for (let k = 0; k < 3; k++) { await page.evaluate(() => window.sim.waitIdle(60000)); await page.evaluate(() => window.sim.app.step(0.1)); }
      await page.evaluate(({ c }) => { const v = window.sim.app.vehicle; v.y = window.sim.app.terrain.height(c.path[0][0], c.path[0][1], -1e9); }, { c });
      // walk the path in 2 m steps; every ~40 m let tile fetches land
      const pts = await page.evaluate(({ c }) => {
        const P = [];
        for (let i = 1; i < c.path.length; i++) {
          const [ax, ay] = c.path[i - 1], [bx, by] = c.path[i], L = Math.hypot(bx - ax, by - ay);
          for (let s = 0; s < L; s += 2) P.push([ax + ((bx - ax) * s) / L, ay + ((by - ay) * s) / L, Math.atan2(bx - ax, by - ay)]);
        }
        P.push([...c.path[c.path.length - 1], P[P.length - 1][2]]);
        return P;
      }, { c });
      const rows = [];
      for (let i0 = 0; i0 < pts.length; i0 += 20) {
        const part = await page.evaluate(({ seg, at }) => {
          const app = window.sim.app, v = app.vehicle, T = app.terrain, r = [];
          for (const [e, n, hd] of seg) {
            v.e = e; v.n = n; v.heading = hd; v.speed = 0; app.roadSnapUntil = 0;
            app.step(1 / 15);
            const top = app.brg?.deckAt(e, n, null, NaN);
            r.push({ e, n, y: v.y, bare: T.height(e, n, -1e9), surface: T.height(e, n, v.y), deck: top ? top.y : null,
              onDeck: !!(top && top.onDeck), dAt: Math.hypot(e - at[0], n - at[1]), place: window.sim.hud().place, z: T.dataZAt(e, n) });
          }
          return r;
        }, { seg: pts.slice(i0, i0 + 20), at: c.at });
        rows.push(...part);
        await page.evaluate(() => window.sim.waitIdle(8000));
      }
      const minBare = Math.min(...rows.map((r) => r.y - r.bare));
      const maxOff = Math.max(...rows.map((r) => Math.abs(r.y - r.surface)));
      const near = rows.reduce((a, r) => (r.dAt < a.dAt ? r : a), rows[0]);
      const lowZ = rows.filter((r) => r.z < 16).length;
      const s = { name: c.name, kind: c.kind, steps: rows.length, minAboveGround: +minBare.toFixed(2), maxOffSurface: +maxOff.toFixed(2),
        atCrossing: { y: +near.y.toFixed(2), deck: near.deck && +near.deck.toFixed(2), bare: +near.bare.toFixed(2), place: near.place }, lowResSteps: lowZ };
      summary.push(s);
      check(`${c.name}: never below the ground`, minBare >= -0.05, s);
      check(`${c.name}: rides its surface (|y - surface| <= 0.6 m)`, maxOff <= 0.6, { maxOffSurface: s.maxOffSurface });
      if (c.kind === 'over') check(`${c.name}: on the deck at the crossing`, near.deck !== null && Math.abs(near.y - near.deck) <= 0.6 && near.y > near.bare + 2, s.atCrossing);
      else check(`${c.name}: passes under the deck (deck >= 3 m overhead, never snapped onto it)`, near.deck !== null && near.deck - near.y >= 3 && rows.every((r) => r.deck === null || r.y < r.deck - 2.5 || Math.abs(r.deck - r.bare) < 2.5), s.atCrossing);
      // one screenshot at the crossing
      await page.evaluate(({ near, kind }) => {
        const app = window.sim.app, v = app.vehicle;
        v.e = near.e; v.n = near.n; v.y = near.y; v.speed = 0; app.step(1 / 15);   // keep the level it drove at
        app.orbitYaw = 1.3; app.orbitPitch = kind === 'under' ? 0.05 : 0.2; app.zoom = 2.6; app.camSmooth = null; app.camOff = null;
      }, { near, kind: c.kind });
      await page.evaluate(() => window.sim.waitIdle(30000));
      const png = await page.evaluate(() => { window.sim.advance(0.05); return document.querySelector('canvas').toDataURL('image/png'); });
      fs.writeFileSync(path.join(out, c.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.png'), Buffer.from(png.split(',')[1], 'base64'));
    }
  } catch (e) {
    check('no exception', false, String(e && e.stack || e));
  }
  check('no page errors', errors.length === 0, errors.slice(0, 5));
  check('no failed requests', failed.length === 0, failed.slice(0, 5));
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ results, summary }, null, 1));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(bad.length ? `${bad.length} FAILED` : 'ALL PASS');
  process.exit(bad.length ? 1 : 0);
})();
