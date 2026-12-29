// Gas far glow from the air at night (web/js/gas.js glowMaterial): one shot ~600 m above Front Royal plus a count of
// glow-sized bright blobs. Run against the old and the new code for a before/after pair. Under the render lock:
//   flock <lock> nice -n 19 timeout 1500 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/gas-glow.js <base-url> <out.png>
const fs = require('fs');
const { launch, openPage } = require('./lib.js');

(async () => {
  const [base, out] = process.argv.slice(2);
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors } = await openPage(browser, base + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  let res = {};
  try {
    await page.evaluate(() => window.sim.settings({ detail: 'medium', minimap: false, night: true, objects: true, fog: false, tint: false }));
    await page.evaluate(() => { localStorage.removeItem('county-sim-weather'); window.sim.app.weather.set(0, false); window.sim.app.weather.setFog(0, false); });
    await page.evaluate(() => { const P = window.sim.app.manifest.places.find((p) => p.id === 'downtown'); window.sim.freeView({ e: P.e + 300, n: P.n - 900, dist: 1000, yaw: 0.3, pitch: 0.7 }); });
    await page.evaluate(() => window.sim.waitIdle(120000));
    await page.evaluate(() => window.sim.waitIdle(30000));
    res = await page.evaluate(() => {
      const a = window.sim.app; a.updateWorld?.(); a.gas.drawV = -1; a.gas.update(a.camera.position.x, -a.camera.position.z); a.render();
      const u = a.renderer.domElement.toDataURL('image/png');
      const g = a.gas.mat.glow.uniforms;
      return { url: u, agl: Math.round(a.camAgl), worldSize: g.worldSize.value, maxPx: g.maxPx.value, peak: g.peak?.value ?? 1 };
    });
    fs.writeFileSync(out, Buffer.from(res.url.split(',')[1], 'base64'));
    delete res.url;
  } catch (e) { res.error = String(e && e.stack || e); }
  res.errors = errors.slice(0, 5);
  console.log(JSON.stringify(res));
  await browser.close();
})();
