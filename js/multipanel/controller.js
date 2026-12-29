// Multi panel (USB autopilot panel: five-way selector, knob, eight buttons with lights, flaps lever, trim wheel and
// two rows of five 7-segment digits) for the airplane. Talks to the hardware through the vendored AvioWeave Multi
// Panel library (WebHID; Chrome or Edge). Works next to the instrument panel (web/js/panel); both can be connected.
//
// What it shows, by selector position (only while flying the airplane; other vehicles blank the digits):
//   ALT or VS   altitude (feet above sea level) on top, vertical speed (feet per minute) below
//   IAS         airspeed in knots
//   HDG         heading, 001-360
//   CRS         course over the ground (the direction the airplane actually moves; the same as the heading here,
//               because the sim has no wind)
// The sim has no autopilot or trim, so these are the airplane's real values, display only. The knob, the buttons,
// the AUTO THROTTLE switch and the trim wheel are shown in the status line and change nothing; the flaps lever moves
// the airplane's flaps one notch per push (flaps.js). The button lights stay off.
//
// ?multipanelmock=1: two pretend panels (tests, and trying the flow without hardware).
// Hooks in main.js: `this.multiPanel = new MultiPanelLink(this)` and `this.multiPanel.update()` once per step.
import { MultiPanels, createMockMultiPanels } from '../../vendor/avioweave-multi-panel/index.js';

const SEND_MS = 100;                    // refresh the digits 10 times a second (unchanged digits are not resent)
const OFF = { AP: false, HDG: false, NAV: false, IAS: false, ALT: false, VS: false, APR: false, REV: false };

/** The two rows for a selector position. v = { altFt, fpm, kt, hdgDeg, trkDeg } or null (not flying the plane). */
export function rowsFor(mode, v) {
  if (!v || !mode) return { top: '', bottom: '' };
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const deg = (d) => String(((Math.round(d) % 360) + 360) % 360 || 360).padStart(3, '0');   // 0 shows as 360
  if (mode === 'ALT' || mode === 'VS') {
    return { top: Math.round(clamp(v.altFt, 0, 99999)), bottom: clamp(Math.round(v.fpm / 10) * 10, -9990, 9990) };   // fits 5 digits
  }
  if (mode === 'IAS') return { top: Math.round(clamp(v.kt, 0, 999)), bottom: '' };
  if (mode === 'HDG') return { top: deg(v.hdgDeg), bottom: '' };
  if (mode === 'CRS') return { top: deg(v.trkDeg ?? v.hdgDeg), bottom: '' };
  return { top: '', bottom: '' };
}

export class MultiPanelLink {
  constructor(app) {
    this.app = app;
    this.mock = /[?&]multipanelmock=1/.test(globalThis.location?.search || '') ? createMockMultiPanels(2) : null;
    this.panels = new MultiPanels(this.mock ? { hid: this.mock.hid } : {});
    this.g = { prev: null, fpm: 0, trk: null };
    this.lastSend = 0;
    this.buildUI();
    this.panels.addEventListener('connect', (e) => this.onConnect(e.detail.panel));
    this.panels.addEventListener('disconnect', (e) => { e.detail.panel.userData.row?.remove(); this.status(`Multi panel “${e.detail.panel.id}” disconnected.`); });
    this.panels.addEventListener('error', (e) => this.status('⚠ ' + e.detail.message));
    if (this.supported) this.panels.reconnect().catch((e) => this.status('⚠ ' + e.message));
  }

  get supported() { if (this.mock) return true; const s = MultiPanels.support(); return s.hid && s.secure; }

  // ---------------------------------------------------------------- Settings section (below the instrument panel)
  buildUI() {
    const host = document.getElementById('settings');
    if (!host) return;
    const box = document.createElement('fieldset');
    box.id = 'multiPanelSettings';
    box.innerHTML = `<legend>Multi panel (USB autopilot panel)</legend>
      <p class="fine">For the USB autopilot panel with two rows of digits (works with the Logitech G Flight Multi Panel, USB 06A3:0D06). Use Chrome or Edge; click Connect multi panel and pick the panel. In the airplane, turn its selector: ALT/VS shows altitude and vertical speed, IAS airspeed, HDG heading, CRS course over the ground. The flaps lever moves the airplane's flaps one notch per push; the sim has no autopilot or trim, so the rest only shows values.</p>
      <div class="pRow" data-need="hid"><button type="button" id="mpConnect">Connect multi panel</button>
        <button type="button" id="mpForgetAll" title="Disconnect every multi panel and make Chrome forget them">Forget all multi panels</button></div>
      <p class="fine" data-need="nohid" hidden>This browser can't talk to USB HID devices. Open the sim in Chrome or Edge on a computer to use the multi panel.</p>
      <div id="mpList"></div>
      <p id="mpStatus" class="fine"></p>`;
    host.append(box);
    const credits = document.getElementById('credits');
    if (credits) {
      const c = document.createElement('p'); c.className = 'fine'; c.id = 'multiPanelCredits';
      c.innerHTML = '<b>Multi panel (USB):</b> our own AvioWeave Multi Panel library 0.1.0 (MIT). Its USB protocol was reimplemented from published notes, no code copied: bjanders "fpanels" (MIT), saitek-plugin-xplane (BSD-3-Clause) and SaitekBridge-MSFS2024 (MIT). Logitech and Saitek are trademarks of their owners; this sim is not affiliated with them.';
      credits.append(c);
    }
    const help = document.querySelector('#help table');
    if (help) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<th>Multi panel</th><td>Settings → Multi panel → Connect multi panel. In the airplane the selector picks what the digits show: ALT/VS altitude over vertical speed, IAS airspeed, HDG heading, CRS course over the ground. The flaps lever moves the flaps one notch per push; the rest is display only (no autopilot or trim in the sim). Identify shows a panel\'s number on its digits.</td>';
      help.append(tr);
    }
    const $ = (id) => box.querySelector('#' + id);
    box.querySelector('[data-need=hid]').hidden = !this.supported;
    box.querySelector('[data-need=nohid]').hidden = this.supported;
    $('mpConnect').onclick = async () => {
      try { await this.panels.connect(); } catch (e) { if (e.name !== 'NotFoundError') this.status('⚠ ' + e.message); }
    };
    $('mpForgetAll').onclick = () => this.panels.forgetAll().then(() => this.status('All multi panels disconnected and forgotten.')).catch((e) => this.status('⚠ ' + e.message));
    this.ui = { list: $('mpList'), status: $('mpStatus') };
  }

  status(t) { if (this.ui) this.ui.status.textContent = t; }

  onConnect(panel) {
    const row = document.createElement('div');
    row.className = 'pPanel';
    row.innerHTML = '<b></b> <button type="button" class="mpIdentify" title="Show this panel\'s number on its digits for 3 seconds">Identify</button> <button type="button" class="mpForget">Disconnect &amp; forget</button> <span class="fine"></span>';
    row.querySelector('b').textContent = `Multi panel “${panel.id}”`;
    row.querySelector('.mpIdentify').onclick = () => panel.identify();
    row.querySelector('.mpForget').onclick = () => this.panels.forget(panel).catch((e) => this.status('⚠ ' + e.message));
    panel.userData.row = row;
    this.ui?.list.append(row);
    const say = (t) => this.status(`Multi panel “${panel.id}”: ${t}`);
    panel.addEventListener('mode', (e) => say(`selector on ${e.detail.mode}`));
    panel.addEventListener('knob', (e) => say(`knob ${e.detail.delta > 0 ? '+1' : '-1'} (display only: the sim has no autopilot to set)`));
    panel.addEventListener('button', (e) => { if (e.detail.pressed) say(`${e.detail.control} pressed (display only)`); });
    panel.addEventListener('autothrottle', (e) => say(`auto throttle ${e.detail.armed ? 'ARM' : 'OFF'} (display only)`));
    panel.addEventListener('flaps', (e) => {   // spring-loaded lever: each push moves the airplane's flaps one notch
      const v = this.app.vehicle;
      if (e.detail.position === 'center') return;
      if (this.kind() === 'plane' && v?.stepFlaps) say(`flaps ${v.stepFlaps(e.detail.position === 'down' ? 1 : -1)}°`);
      else say(`flaps lever ${e.detail.position} (flaps work in the airplane)`);
    });
    panel.addEventListener('trim', (e) => say(`trim ${e.detail.delta > 0 ? 'nose up' : 'nose down'} (the sim has no trim)`));
    panel.setLeds(OFF);
    say('connected. Turn its selector once so the sim knows where it points.');
  }

  kind() { const v = this.app.vehicle; return v && this.app.mode === 'drive' ? v.kind : null; }

  // ---------------------------------------------------------------- per step
  update() {
    try { this._update(); } catch (e) { if (!this.failed) { this.failed = true; console.warn('multi panel:', e); this.status('⚠ ' + e.message); } }
  }

  _update() {
    if (!this.panels.panels.length) return;
    const now = performance.now();
    if (now - this.lastSend < SEND_MS) return;
    this.lastSend = now;
    const v = this.readValues();
    for (const p of this.panels.panels) {
      const r = rowsFor(p.mode, v);
      p.setDisplay(r.top, r.bottom);
      const span = p.userData.row?.querySelector('.fine');
      if (span) span.textContent = !p.mode ? 'turn the selector once' : v ? `selector ${p.mode}` : `selector ${p.mode} (digits show in the airplane)`;
    }
  }

  // The airplane's values in panel units; vertical speed and course come from the sim clock (smoothed a little).
  readValues() {
    const app = this.app, v = app.vehicle, g = this.g;
    if (!v || this.kind() !== 'plane') { g.prev = null; return null; }
    const p = g.prev;
    if (p && p.v === v && app.clock > p.t) {
      const dt = app.clock - p.t, de = v.e - p.e, dn = v.n - p.n;
      g.fpm += (((v.y - p.y) / dt) * 196.85 - g.fpm) * Math.min(1, dt / 0.5);
      if (Math.hypot(de, dn) > 0.5) g.trk = Math.atan2(de, dn) * 57.2958;   // only while actually moving
    } else { g.fpm = 0; g.trk = null; }
    g.prev = { v, t: app.clock, y: v.y, e: v.e, n: v.n };
    return { altFt: v.y * 3.28084, fpm: g.fpm, kt: Math.abs(v.speed) * 1.94384, hdgDeg: v.heading * 57.2958, trkDeg: g.trk };
  }
}
