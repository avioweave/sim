// Interleaved A/B frame times for the tree modes (old simple trees on master, flora 'simple', flora 'procedural').
// Each config gets its own page, placed once per view (cold first frames paid up front), then rounds alternate
// between the pages: 1 warm-up render + 3 timed renders (each closed by a 1-pixel readPixels); medians reported.
//   NODE_PATH=<playwright-core> node tests/browser/trees-ab.js <out.json>
//   env OWNER, NEW=<flora base url>, OLD=<base url serving the old tree layer>, ROUNDS (default 5), ONLY=forest,town,forestHigh
const fs = require('fs');
const { launch, openPage } = require('./lib');
const VIEWS = {
  forest: { e: -1150, n: -4300, dist: 55, yaw: 2.2, pitch: 0.1 },
  town: { e: -260, n: 60, dist: 150, yaw: 1.4, pitch: 0.32 },
  forestHigh: { e: -1150, n: -4300, dist: 420, yaw: 2.2, pitch: 0.32 },
};
const ROUNDS = +(process.env.ROUNDS || 5);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
(async () => {
  const browser = await launch({});
  const cfgs = [
    ['old', process.env.OLD + '?paused=1'],
    ['simple', process.env.NEW + '?paused=1&trees=simple'],
    ['procedural', process.env.NEW + '?paused=1&trees=procedural'],
  ];
  const pages = [];
  for (const [name, url] of cfgs) {
    let p;
    for (let a = 0; a < 3 && !p; a++) {
      try { p = await openPage(browser, url, { owner: process.env.OWNER }); } catch (e) { console.log(name, 'open retry', a, e.message.split('\n')[0]); }
    }
    if (!p) throw new Error('could not open ' + name);
    await p.page.evaluate(() => sim.pause());
    pages.push({ name, ...p });
  }
  const res = {};
  const only = process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(VIEWS);
  for (const vn of only) {
    const view = VIEWS[vn];
    res[vn] = {};
    for (const P of pages) {
      const r = await P.page.evaluate(async ({ view }) => {
        sim.settings({ night: false, tod: 13.5, treeSnow: false, holidayLights: true, fog: true, treeDate: '2026-07-15' });
        sim.freeView(view);
        await sim.waitIdle(240000); sim.advance(0.2); await sim.waitIdle(60000);
        sim.freeView(view); sim.advance(0.2); await sim.waitIdle(60000); sim.advance(0.05);
        const app = sim.app, gl = app.renderer.getContext(), px = new Uint8Array(4);
        const t1 = performance.now(); app.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const cold = performance.now() - t1;
        app.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const s = sim.stats();
        return { cold: Math.round(cold), calls: s.calls, tris: s.triangles, forest: s.forest };
      }, { view });
      res[vn][P.name] = { ...r, ms: [] };
      console.log(vn, P.name, 'placed', JSON.stringify({ cold: r.cold, calls: r.calls, tris: r.tris, forest: r.forest && { near: r.forest.near, mid: r.forest.mid, far: r.forest.far, simple: r.forest.simple, buckets: r.forest.buckets, tris: r.forest.tris } }));
    }
    for (let k = 0; k < ROUNDS; k++) {
      for (const P of (k % 2 ? [...pages].reverse() : pages)) {
        const ms = await P.page.evaluate(() => {
          const app = sim.app, gl = app.renderer.getContext(), px = new Uint8Array(4);
          const render = () => { app.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
          render();
          const t1 = performance.now();
          for (let i = 0; i < 3; i++) render();
          return Math.round((performance.now() - t1) / 3);
        });
        res[vn][P.name].ms.push(ms);
      }
    }
    for (const P of pages) {
      res[vn][P.name].median = med(res[vn][P.name].ms);
      console.log(vn, P.name, 'median', res[vn][P.name].median, 'ms', JSON.stringify(res[vn][P.name].ms));
    }
    fs.writeFileSync(process.argv[2], JSON.stringify(res, null, 1));
  }
  for (const P of pages) if (P.errors.length) console.log(P.name, 'errors', JSON.stringify(P.errors.slice(0, 3)));
  await browser.close();
})();
