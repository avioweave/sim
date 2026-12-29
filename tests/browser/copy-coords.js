// Copy location check: the Copy button by the HUD coordinates and the Y key both put "lat, lng" (first line) plus the
// HUD altitude line on the clipboard, the button says "Copied", and there are no page errors.
//   NODE_PATH=<dir with playwright-core> OWNER=<login> node tests/browser/copy-coords.js <base-url>
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

(async () => {
  const base = process.argv[2];
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { ctx, page, errors } = await openPage(browser, base + '?paused=1', { owner: process.env.OWNER });
  try {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
    await page.evaluate(() => { window.sim.vehicle('plane'); window.sim.advance(0.3); });
    const hud = await page.evaluate(() => window.sim.hud());
    await page.click('#bCopyPos');
    await page.waitForTimeout(200);
    const label = await page.textContent('#bCopyPos');
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    const first = clip.split('\n')[0];
    check('button says Copied', label === 'Copied', label);
    check('first line is plain lat, lng', /^-?\d+\.\d{5}, -?\d+\.\d{5}$/.test(first), first);
    check('second line has the HUD altitude and coords', clip.includes(hud.elev) && clip.includes(hud.coords), clip);
    await page.evaluate(() => navigator.clipboard.writeText('x'));
    await page.keyboard.press('KeyY');
    await page.evaluate(() => window.sim.advance(0.1));
    await page.waitForTimeout(200);
    const clip2 = await page.evaluate(() => navigator.clipboard.readText());
    check('Y key copies too', clip2.split('\n')[0] === first, clip2);
    check('no page errors', errors.length === 0, errors);
  } finally {
    await browser.close();
  }
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})();
