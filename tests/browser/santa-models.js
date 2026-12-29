// Santa team v1 vs v2 models in the running sim: draw calls, triangles and render time per frame for both, plus a
// chase-cam and side-cam still of each (canvas reads).  One browser, two page loads (?models=v1, ?models=v2).
//   NODE_PATH=<dir with playwright-core> OWNER=<login> node tests/browser/santa-models.js <base-url> [out-dir]
// Run it under the render lock at nice 19 (SwiftShader). The numbers compare the two models; absolute ms are
// software-rendered and far above a real GPU.
const fs = require('fs');
const { launch, openPage } = require('./lib');

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || 'santa-models-out';
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const result = {};
  try {
    for (const models of ['v1', 'v2']) {
      const { page, errors } = await openPage(browser, `${base}?mode=santa&paused=1&models=${models}`, { width: 960, height: 540, owner: process.env.OWNER });
      await page.evaluate(() => window.sim.settings({ detail: 'low' }));
      // airborne over the west side of town at night, chase cam
      await page.evaluate(() => window.sim.santa({ demo: false, at: { e: -2600, n: 0, heading: Math.PI / 2, speed: 38, agl: 120 }, cam: 'chase' }));
      await page.evaluate(() => { for (let i = 0; i < 30; i++) window.sim.app.step(1 / 30); });
      await page.evaluate(() => window.sim.waitIdle(60000));
      const r = await page.evaluate(() => {
        const app = window.sim.app;
        window.__sync = true;   // glFinish after each render so the time includes the GPU work
        const times = [];
        for (let i = 0; i < 18; i++) {
          app.step(1 / 30);
          const t0 = performance.now(); app.render(); app.renderer.getContext().finish(); times.push(performance.now() - t0);
        }
        times.splice(0, 3);
        times.sort((a, b) => a - b);
        const info = app.renderer.info.render;
        // team-only cost: hide everything else and render again
        const v = app.vehicle;
        const team = new Set([v.obj]);
        const hidden = [];
        app.scene.children.forEach((c) => { if (!team.has(c) && c.visible && !c.isLight) { hidden.push(c); c.visible = false; } });
        app.render();
        const teamInfo = { calls: app.renderer.info.render.calls, triangles: app.renderer.info.render.triangles };
        hidden.forEach((c) => { c.visible = true; });
        return { models: v.models, medianMs: +times[times.length >> 1].toFixed(1), meanMs: +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(1),
          calls: info.calls, triangles: info.triangles, team: teamInfo };
      });
      for (const [cam, name] of [['chase', 'chase'], ['side', 'side']]) {
        await page.evaluate((c) => { window.sim.santa({ cam: c }); window.sim.app.step(1 / 30); window.sim.app.render(); }, cam);
        const url = await page.evaluate(() => window.sim.app.renderer.domElement.toDataURL('image/png'));
        fs.writeFileSync(`${out}/${models}-${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
      }
      r.errors = errors.slice(0, 5);
      result[models] = r;
      console.log(JSON.stringify(r));
      await page.context().close();
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(`${out}/santa-models.json`, JSON.stringify(result, null, 1));
  const ok = result.v1 && result.v2 && !result.v2.errors.length && result.v2.models === 'v2';
  console.log(ok ? 'PASS santa models v1/v2 measured' : 'FAIL', result.v2 ? `v2/v1 frame ${(result.v2.medianMs / result.v1.medianMs).toFixed(2)}x` : '');
  process.exit(ok ? 0 : 1);
})();
