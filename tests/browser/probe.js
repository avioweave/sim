// Screenshot probe: node tests/browser/probe.js <base-url> <out-dir> [shot ...]
// shots: landing car plane train canoe tour-flight ; env OWNER for the identity header, GPU=1 for the real GPU.
const path = require('path');
const fs = require('fs');
const { launch, openPage } = require('./lib');

(async () => {
  const base = process.argv[2];
  const out = process.argv[3];
  const shots = process.argv.slice(4);
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const W = +(process.env.W || 1280), H = +(process.env.H || 720);
  const { page, errors, requests } = await openPage(browser, base + '?paused=1', { width: W, height: H, owner: process.env.OWNER, mobile: process.env.MOBILE === '1' });
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const d = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown';
  });
  console.log('renderer:', renderer);
  const report = {};
  for (const s of shots) {
    const t0 = Date.now();
    if (s === 'landing') {
      await page.evaluate(() => window.sim.advance(1));
    } else if (s.startsWith('tour-')) {
      const [name, secs] = s.slice(5).split('@');
      await page.evaluate((n) => window.sim.tour(n), name);
      await page.evaluate((sec) => { const n = Math.round(sec * 10); for (let i = 0; i < n; i++) window.sim.advance(0.1, 0.1); }, +(secs || 5));
    } else {
      const [veh, secs] = s.split('@');
      await page.evaluate((v) => window.sim.vehicle(v), veh);
      await page.evaluate(() => window.sim.advance(0.5));
      await page.evaluate(() => window.sim.waitIdle(30000));
      if (secs) {
        await page.evaluate(({ v, sec }) => {
          const inp = v === 'plane' ? { throttleSet: 1, pitch: 0 } : { throttle: 1 };
          window.sim.setInput(inp);
          const n = Math.round(sec * 10);
          for (let i = 0; i < n; i++) window.sim.advance(0.1, 0.1);
          window.sim.setInput(null);
        }, { v: veh, sec: +secs });
      }
    }
    const pend = await page.evaluate(() => window.sim.waitIdle(45000));
    await page.evaluate(() => window.sim.advance(1 / 30));
    const file = path.join(out, `${s.replace(/[@]/g, '-')}.png`);
    await page.screenshot({ path: file });
    const st = await page.evaluate(() => ({ state: window.sim.state(), stats: window.sim.stats(), hud: window.sim.hud() }));
    report[s] = { file, pending: pend, ms: Date.now() - t0, ...st };
    console.log(s, JSON.stringify({ pending: pend, ms: Date.now() - t0, state: st.state, hud: st.hud, fetched: st.stats.fetched, resident: st.stats.resident, calls: st.stats.calls }));
  }
  console.log('errors:', errors.length, errors.slice(0, 10));
  console.log('requests:', requests.length);
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ renderer, report, errors }, null, 1));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
