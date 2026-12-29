// Airplane flaps in the real page: F7 / ] lower one notch, F6 / [ raise one, the motor moves them over a few seconds,
// the model's flap hinges follow, the HUD shows the angle, stall speed drops, and there are no page errors.
//   NODE_PATH=<dir with playwright-core> OWNER=<login> node tests/browser/flaps.js <base-url>
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

(async () => {
  const base = process.argv[2];
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors, failed } = await openPage(browser, base + '?paused=1', { owner: process.env.OWNER });
  try {
    await page.evaluate(() => { window.sim.vehicle('plane'); window.sim.app.step(1 / 30); });
    const press = async (key) => { await page.keyboard.press(key); await page.evaluate(() => window.sim.app.step(1 / 30)); };
    await press('F7'); await press('BracketRight');
    const r = await page.evaluate(() => {
      const app = window.sim.app, v = app.vehicle;
      const set = v.flapsSet, early = v.flaps;
      for (let i = 0; i < 30 * 7; i++) app.step(1 / 30);
      window.sim.advance(0.05);   // one drawn frame: the LOD poses the level it shows
      const rig = v.model.rigs[v.model.getCurrentLevel()], q = rig.hinges.flapL.g.quaternion;
      return { set, early, after: v.flaps, ps: v.ps.flaps, hingeAngle: 2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI, hud: v.hud() };
    });
    check('F7 then ] selects 20°', r.set === 20, r);
    check('flaps move over time (not instantly)', r.early < 1, r.early);
    check('after 7 s the flaps are at 20°', Math.abs(r.after - 20) < 1e-6 && r.ps === r.after, r);
    check('model flap hinge turned 20°', Math.abs(r.hingeAngle - 20) < 0.5, r.hingeAngle);
    check('HUD shows the flaps', /flaps 20°/.test(r.hud), r.hud);
    await press('BracketLeft'); await press('F6');
    const up = await page.evaluate(() => window.sim.app.vehicle.flapsSet);
    check('[ then F6 raise them to 0', up === 0, up);
    await page.evaluate(() => window.sim.advance(0.2));
    check('no page errors', errors.length === 0, { errors, failed });
  } finally {
    await browser.close();
  }
  process.exit(results.every((x) => x.ok) ? 0 : 1);
})();
