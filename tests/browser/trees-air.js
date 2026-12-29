// Air views over the Blue Ridge forest (about 300 m and 1,000 m above ground): canopy coverage of the frame and warm
// frame times, interleaved across configs (one page each).
//   NODE_PATH=<playwright-core> node tests/browser/trees-air.js <out-dir>
//   env OWNER, CONFIGS='name=url,name=url,...' (each url gets ?paused=1 + its own query), ROUNDS (default 5)
// Coverage = share of ground pixels (rays that hit the ground within 1.5 km, inside the 1.8 km tree ring) that change
// when the trees are hidden; frame time = median over rounds of (1 warm-up + 3 renders closed by readPixels).
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');
const out = process.argv[2] || 'shots-air';
fs.mkdirSync(out, { recursive: true });
const T = { e: -1150, n: -4300 };
const VIEWS = {
  air300: { ...T, yaw: 2.2, pitch: 0.3, agl: 300 },
  air1000: { ...T, yaw: 2.2, pitch: 0.45, agl: 1000 },
};
const ROUNDS = +(process.env.ROUNDS || 5);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
(async () => {
  const browser = await launch({});
  const pages = [];
  for (const item of process.env.CONFIGS.split(',')) {
    const name = item.slice(0, item.indexOf('=')), url = item.slice(item.indexOf('=') + 1);
    const u = url.includes('?') ? url.replace('?', '?paused=1&') : url + '?paused=1';
    let p;
    for (let a = 0; a < 3 && !p; a++) { try { p = await openPage(browser, u, { owner: process.env.OWNER }); } catch (e) { console.log(name, 'open retry', e.message.split('\n')[0]); } }
    await p.page.evaluate(() => sim.pause());
    pages.push({ name, ...p });
  }
  const res = {};
  for (const [vn, view] of Object.entries(VIEWS)) {
    res[vn] = {};
    for (const P of pages) {
      const r = await P.page.evaluate(async ({ view }) => {
        sim.settings({ night: false, tod: 13.5, treeSnow: false, holidayLights: true, fog: true, treeDate: '2026-07-15' });
        const app = sim.app, gl = app.renderer.getContext();
        // free view orbits a ground target; scale its distance until the camera is at the wanted height above the
        // ground under it (trees switch off above 1.2 km)
        const v = { ...view, dist: view.agl / Math.sin(view.pitch) };
        const aglNow = () => app.camera.position.y - app.terrain.height(app.camera.position.x, -app.camera.position.z, 0);
        for (let k = 0; k < 3; k++) {
          sim.freeView(v);
          await sim.waitIdle(240000); sim.advance(0.2); await sim.waitIdle(60000);
          v.dist *= view.agl / Math.max(50, aglNow());
        }
        sim.freeView(v); sim.advance(0.2); await sim.waitIdle(60000); sim.advance(0.05);
        const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
        const grab = () => { app.render(); const b = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, b); return b; };
        const t1 = performance.now(); grab(); const cold = performance.now() - t1;
        const withT = grab();
        const shot = app.renderer.domElement.toDataURL('image/png');
        const grp = app.forest ? app.forest.group : app.trees.group;
        grp.visible = false;
        const noT = grab();
        grp.visible = true;
        // rows whose ray hits the ground within 1.5 km (flat-ground estimate from the camera's height above ground)
        const cam = app.camera;
        const agl = cam.position.y - app.terrain.height(cam.position.x, -cam.position.z, 0);
        const THREE_V = cam.position.constructor;
        let ground = 0, covered = 0;
        for (let y = 0; y < H; y++) {
          const v = new THREE_V(0, (y + 0.5) / H * 2 - 1, 0.5).unproject(cam).sub(cam.position).normalize();
          const dep = -Math.asin(v.y);
          if (dep <= 0 || agl / Math.tan(dep) > 1500) continue;
          for (let x = 0; x < W; x++) {
            const o = (y * W + x) * 4;
            ground++;
            if (Math.abs(withT[o] - noT[o]) + Math.abs(withT[o + 1] - noT[o + 1]) + Math.abs(withT[o + 2] - noT[o + 2]) > 12) covered++;
          }
        }
        const s = sim.stats();
        return { cold: Math.round(cold), agl: Math.round(agl), coverage: +(covered / Math.max(1, ground)).toFixed(3), groundPx: ground,
          calls: s.calls, tris: s.triangles, forest: s.forest, shot };
      }, { view });
      fs.writeFileSync(path.join(out, `${vn}-${P.name}.png`), Buffer.from(r.shot.split(',')[1], 'base64'));
      delete r.shot;
      res[vn][P.name] = { ...r, ms: [] };
      const f = r.forest || {};
      console.log(vn, P.name, 'agl', r.agl, 'coverage', r.coverage, 'calls', r.calls, 'tris', r.tris, JSON.stringify({ near: f.near, mid: f.mid, far: f.far, simple: f.simple, fillers: f.fillers, tris: f.tris }));
    }
    for (let k = 0; k < ROUNDS; k++) {
      for (const P of (k % 2 ? [...pages].reverse() : pages)) {
        res[vn][P.name].ms.push(await P.page.evaluate(() => {
          const app = sim.app, gl = app.renderer.getContext(), px = new Uint8Array(4);
          const render = () => { app.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
          render();
          const t1 = performance.now();
          for (let i = 0; i < 3; i++) render();
          return Math.round((performance.now() - t1) / 3);
        }));
      }
    }
    for (const P of pages) {
      res[vn][P.name].median = med(res[vn][P.name].ms);
      console.log(vn, P.name, 'median', res[vn][P.name].median, 'ms', JSON.stringify(res[vn][P.name].ms));
    }
    fs.writeFileSync(path.join(out, 'air.json'), JSON.stringify(res, null, 1));
  }
  for (const P of pages) if (P.errors.length) console.log(P.name, 'errors', JSON.stringify(P.errors.slice(0, 3)));
  await browser.close();
})();
