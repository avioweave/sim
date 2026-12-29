// Debug helper: time individual steps for one vehicle.  node tests/browser/timing.js <url> <vehicle> <secs>
const { launch, openPage } = require('./lib');
(async () => {
  const [url, veh, secs] = process.argv.slice(2);
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors } = await openPage(browser, url + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  await page.evaluate(() => window.sim.settings({ detail: 'low' }));
  if (process.env.EXPR) await page.evaluate(process.env.EXPR);
  const T = async (label, fn, arg) => { const t0 = Date.now(); const r = await page.evaluate(fn, arg); console.log(label, Date.now() - t0, 'ms', JSON.stringify(r).slice(0, 700)); return r; };
  await T('vehicle', (v) => { window.sim.vehicle(v); return window.sim.advance(0.2); }, veh);
  await T('waitIdle', () => window.sim.waitIdle(20000));
  for (let i = 0; i < +secs; i++) {
    await T('advance1s', (v) => { const T0 = performance.now(); window.sim.setInput(v === 'plane' ? { throttleSet: 1, pitch: 0.6 } : { throttle: 1 }); for (let k = 0; k < 10; k++) window.sim.advance(0.1, 0.1); window.sim.setInput(null); const s = window.sim.stats(); const slow = (window.__slow || []).splice(0); return { inner: Math.round(performance.now() - T0), slow, st: window.sim.state(), res: s.resident, calls: s.calls, tri: s.triangles }; }, veh);
  }
  await T('waitIdle', () => window.sim.waitIdle(20000));
  const t0 = Date.now();
  await page.screenshot({ path: 'timing.png', timeout: 300000 });
  console.log('screenshot', Date.now() - t0, 'ms');
  console.log('errors', errors);
  await browser.close();
})();
