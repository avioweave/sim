// Lone Pine impostor mips keep the tree (no WebGL, no render lock): every mip level of the impostor texture must keep
// at least one texel that passes the sprite's alpha test, so the far impostor still draws at its true size of 2-4 px
// (GL's own box-filtered mips fell below the test from the 2 x 4 level down and the tree vanished beyond ~3 km).
//   nice -n 19 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/lone-pine-impostor-mips.js <base-url>
const { launch } = require('./lib.js');

(async () => {
  const base = process.argv[2];
  const browser = await launch({});
  let ok = false;
  try {
    const ctx = await browser.newContext({ extraHTTPHeaders: process.env.OWNER ? { 'Tailscale-User-Login': process.env.OWNER } : {} });
    const page = await ctx.newPage();
    await page.route('**/__mips.html', (r) => r.fulfill({ contentType: 'text/html', body: '<script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script><body></body>' }));
    await page.goto(new URL('__mips.html', base).href);
    const res = await page.evaluate(async () => {
      const m = await import('/js/models/lone-pine.js');
      const { LONE_PINE } = await import('/js/landmarks/lone-pine.js');
      const tex = m.impostorTexture({ height: LONE_PINE.height, crownW: LONE_PINE.crownW, windFrom: LONE_PINE.windFrom }, LONE_PINE.viewFrom);
      const cut = m.IMPOSTOR_ALPHA_TEST;
      const levels = tex.mipmaps.map((c) => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let pass = 0; for (let i = 3; i < d.length; i += 4) if (d[i] / 255 >= cut) pass++;
        return { w: c.width, h: c.height, pass, share: +(pass / (d.length / 4)).toFixed(3) };
      });
      return { generateMipmaps: tex.generateMipmaps, levels };
    });
    console.log(JSON.stringify(res));
    const L = res.levels;
    const chain = L.length > 1 && L.every((l, i) => i === 0 || (l.w === Math.max(1, L[i - 1].w >> 1) && l.h === Math.max(1, L[i - 1].h >> 1))) && L.at(-1).w === 1 && L.at(-1).h === 1;
    ok = res.generateMipmaps === false && chain && L.every((l) => l.pass >= 1) && L.slice(0, 5).every((l) => Math.abs(l.share - L[0].share) < 0.06);
    console.log((ok ? 'PASS' : 'FAIL') + ' impostor mip chain complete; every level keeps the tree; upper levels keep its coverage');
  } catch (e) {
    console.log('FAIL exception', e.stack || e);
  } finally {
    await browser.close();
  }
  process.exit(ok ? 0 : 1);
})();
