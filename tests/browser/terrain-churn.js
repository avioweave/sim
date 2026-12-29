// Terrain load/unload churn test (headless, SwiftShader). Two scenes, played the way a viewer sees them (advance
// 1/30 s, render, let the network run a moment; no waiting for tiles):
//   drive: the demo car tour through downtown Front Royal
//   hover: a still free-view camera over downtown (nothing should change once loaded)
// Counts from the terrain's own counters: textures freed, per-tile reloads (heights or texture loaded again within
// 30 s of the previous load), tiles re-entering the draw set, parent re-merges, coarse<->fine swaps within 300 m of
// the vehicle, and the drawn level under the vehicle going coarser. Targets: zero 30 s reloads; no draw-set changes
// while the camera is still (after warm-up); no coarser re-merge under the vehicle.
//   NODE_PATH=<playwright-core dir> node tests/browser/terrain-churn.js <base-url> [out.json]
// env OWNER, FRAMES (drive frames, 300), HOVER (hover frames, 240), WARM (frames, 90)
const fs = require('fs');
const { launch, openPage } = require('./lib');

const C = ['flips10s', 'texFreed', 'reloads30s', 'texLoads', 'hLoads', 'texUpLoads', 'enters', 'reenters', 'merges', 'mergesNear', 'splitsNear'];

async function snap(page) {
  return page.evaluate((C) => {
    const app = window.sim.app, T = app.terrain, s = T.stats, v = app.vehicle;
    const o = { clock: app.clock, frame: T.frame, drawn: T.group.children.length, textures: [...T.tiles.values()].filter((t) => t.tex).length };
    for (const k of C) o[k] = s[k] || 0;
    if (v && app.mode === 'drive') {
      // LOD drawn under the vehicle (the finest drawn tile containing it)
      const keys = new Set(T.group.children.map((m) => m.userData.tile));
      o.underZ = 0;
      for (let z = T.maxZ; z >= T.minZ; z--) { const [x, y] = T.tileAt(v.e, v.n, z); if (keys.has(`${z}/${x}/${y}`)) { o.underZ = z; break; } }
    }
    return o;
  }, C);
}

async function run(page, frames, setProbe, orbit = 0) {
  const rows = [];
  for (let f = 0; f < frames; f++) {
    await page.evaluate(([sp, orbit]) => {
      const app = window.sim.app, v = app.vehicle;
      if (sp && v) app.terrain.probe = [v.e, v.n];
      if (orbit && app.free) app.free.yaw += orbit;
      window.sim.advance(1 / 30, 1 / 30);
    }, [setProbe, orbit]);
    await new Promise((r) => setTimeout(r, 30));
    rows.push(await snap(page));
    if (f % 60 === 0) console.error(`frame ${f} ${new Date().toISOString()}`);
  }
  return rows;
}

function summarize(rows, warm) {
  const a = rows[0], w = rows[Math.min(warm, rows.length - 1)], z = rows[rows.length - 1];
  const sec = (z.clock - a.clock) || 1, secW = (z.clock - w.clock) || 1;
  const d = (k, from = a) => z[k] - from[k];
  let coarser = 0;
  for (let i = 1; i < rows.length; i++) if (rows[i].underZ && rows[i - 1].underZ && rows[i].underZ < rows[i - 1].underZ) coarser++;
  return { frames: rows.length, simSeconds: +sec.toFixed(1), texFreed: d('texFreed'), texFreedPerSec: +(d('texFreed') / sec).toFixed(2),
    reloadsWithin30s: d('reloads30s'), texLoads: d('texLoads'), heightLoads: d('hLoads'), texUpgrades: d('texUpLoads'),
    drawSetEntersPerSec: +(d('enters') / sec).toFixed(1),
    levelChangesPerTilePerMin: +((d('enters') / Math.max(1, rows.reduce((q, r) => q + r.drawn, 0) / rows.length) / sec) * 60).toFixed(2),
    flipsWithin10s: d('flips10s'), reentersPerMin: +((d('reenters') / sec) * 60).toFixed(1),
    mergesPerMin: +((d('merges') / sec) * 60).toFixed(1), coarserUnderVehicle: coarser,
    afterWarm: { enters: d('enters', w), reenters: d('reenters', w), merges: d('merges', w), reloads: d('reloads30s', w),
      flips10s: d('flips10s', w), coarseToFineNear300: d('splitsNear', w), mergesNear300: d('mergesNear', w), entersPerSec: +(d('enters', w) / secW).toFixed(2) },
    maxTextures: Math.max(...rows.map((r) => r.textures)) };
}

(async () => {
  const base = process.argv[2], out = process.argv[3];
  const frames = +(process.env.FRAMES || 300), hover = +(process.env.HOVER || 240), warm = +(process.env.WARM || 90);
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors } = await openPage(browser, base + '?paused=1', { width: 480, height: 270, owner: process.env.OWNER });
  await page.evaluate(() => window.sim.settings({ detail: 'high', minimap: false, night: false }));
  // drive
  await page.evaluate(() => { window.sim.tour('car-downtown'); window.sim.advance(1 / 30, 1 / 30); });
  await page.evaluate(() => window.sim.waitIdle(60000));
  const drive = summarize(await run(page, frames, true), warm);
  // hover: slow orbit over downtown (camera drifting ~2 m per frame)
  await page.evaluate(() => { const P = window.sim.app.manifest.places.find((p) => p.id === 'downtown'); window.sim.freeView({ e: P.e, n: P.n, dist: 700, yaw: 0.6, pitch: 0.55 }); window.sim.app.terrain.probe = null; });
  await page.evaluate(() => window.sim.waitIdle(60000));
  const hov = summarize(await run(page, hover, false, 0.004), warm);
  // still camera over downtown
  await page.evaluate(() => window.sim.waitIdle(60000));
  const still = summarize(await run(page, hover, false, 0), warm);
  const res = { drive, hover: hov, still, errors: errors.slice(0, 5) };
  console.log(JSON.stringify(res, null, 1));
  if (out) fs.writeFileSync(out, JSON.stringify(res, null, 1));
  await browser.close();
  const bad = drive.reloadsWithin30s > 0 || drive.coarserUnderVehicle > 0 || drive.afterWarm.flips10s > 0 || hov.afterWarm.flips10s > 0 ||
    still.reloadsWithin30s > 0 || still.enters > 0 || (still.afterWarm && still.afterWarm.enters > 0);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
