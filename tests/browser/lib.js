// Shared Playwright helpers for the browser tests, the screenshot probe and the video renderer.
// NODE_PATH must point at a node_modules dir that has playwright-core (see tests/browser/README in docs/TESTING).
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const os = require('os');

function chromePath() {
  if (process.env.CHROME) return process.env.CHROME;
  const root = path.join(os.homedir(), '.cache', 'ms-playwright');
  const dirs = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort() : [];
  for (const d of dirs.reverse()) {
    const p = path.join(root, d, 'chrome-linux64', 'chrome');
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

async function launch({ gpu = false } = {}) {
  const args = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage'];
  if (gpu) args.push('--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu');
  else args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist');
  return chromium.launch({ executablePath: chromePath(), headless: true, args });
}

async function openPage(browser, url, { width = 1280, height = 720, owner, mobile = false, scale = 1 } = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: scale, isMobile: mobile, hasTouch: mobile,
    extraHTTPHeaders: owner ? { 'Tailscale-User-Login': owner } : {},
  });
  const page = await ctx.newPage();
  const errors = [];
  const requests = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('request', (r) => requests.push(r.url()));
  const failed = [];
  page.on('response', (r) => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url()); });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.sim && document.body.classList.contains('ready'), null, { timeout: 120000 });
  return { ctx, page, errors, requests, failed };
}

module.exports = { launch, openPage, chromePath };
