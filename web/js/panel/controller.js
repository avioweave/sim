// Instrument panel (USB flight instrument panel, 320x240 colour screen + 8 LEDs + 6 soft buttons + up/down + 2 knobs)
// for every vehicle mode. Talks to the hardware through the vendored AvioWeave Flight Instrument Panel library
// (WebUSB for the screen and LEDs, WebHID for the buttons and knobs; Chrome or Edge). Screens live in ./screens/
// (see registry.js).
//
// Connecting: one "Connect panel" click asks for the screen and then the buttons. If Chrome won't open the second
// window without another click, a big "Step 2 of 2: allow knobs & buttons" button appears. Panels allowed before come
// back by themselves on the next visit (no clicks).
//
// Two or more panels: Chrome can't tell us which buttons belong to which screen, so each screen without buttons
// shows a big number. On each panel, turn a knob until that panel's own screen turns yellow, then press any button.
//
// Hooks in main.js: `this.panel = new InstrumentPanel(this)` and `this.panel.update()` once per step.
//
// Controls on the panel (defaults; meant to be remappable later):
//   right after Connect: the library's input test (every control lights up); hold UP + DOWN to leave it
//   S1-S6           pick the vehicle's screen 1-6 (pressing the showing screen's button again = screen option,
//                   e.g. north-up / track-up on the map)
//   right knob, UP/DOWN   previous / next screen
//   left knob       the screen's setting (heading bug, altimeter setting, map zoom)
// LEDs: the showing screen's soft button, and both arrows when there is more than one screen.
import { FlightPanels, createInputTest, createMockPanels, drawPairingScreen } from '../../vendor/avioweave-instrument-panel/index.js';
import { screensFor } from './registry.js';
import { SCREEN_W, SCREEN_H } from './draw.js';

const INPUT_TEST = 'input-test';
const SACK = 100;                       // presents in the sack at the start of a sleigh flight (game count)
const TANK_GAL = 14, MPG = 28;          // simulated car fuel
const SEND_MS = 100;                    // offer the panel a picture 10 times a second (it takes ~4-5 over USB)
const OPTS_KEY = 'county-sim-panel-opts', PREFS_KEY = 'county-sim-panel-prefs';

const load = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return { ...d }; } };

export class InstrumentPanel {
  constructor(app) {
    this.app = app;
    this.opts = load(OPTS_KEY, { flip: true, rgb: false, reverseKnobs: false });
    this.prefs = load(PREFS_KEY, { baro: 29.92, bug: 360, mapZoom: 2, trackUp: false });   // shared by all panels
    // ?panelmock=1: two pretend panels (tests, and trying the flow without hardware)
    // ?panelmock=strict: the same, but like Chrome refusing the second chooser until a new click (Step 2 button)
    const pm = (globalThis.location?.search || '').match(/[?&]panelmock=(1|strict)/)?.[1];
    this.mock = pm ? createMockPanels(2, { serials: ['MOCK-A', 'MOCK-B'], oneChooserPerClick: pm === 'strict' }) : null;
    this.panels = new FlightPanels({ ...this.opts, ...(this.mock ? { usb: this.mock.usb, hid: this.mock.hid } : {}) });
    this.lastSend = 0;
    this.g = { turnDegS: 0, fpm: 0, prev: null, odo: 0, fuelVeh: null, drops: 0, dropT: null, santa: null };
    this.preview = { screenId: null };     // the on-page preview when no panel is connected
    this.buildUI();
    this.panels.addEventListener('connect', (e) => this.onConnect(e.detail.panel));
    this.panels.addEventListener('disconnect', (e) => { e.detail.panel.userData.row?.remove(); this.status(`Panel “${e.detail.panel.id}” disconnected.`); });
    this.panels.addEventListener('buttons', (e) => { this.status(`Panel “${e.detail.panel.id}”: buttons and knobs linked.`); this.refreshRow(e.detail.panel); this.updateStep2(); this.showDialing(); });
    this.panels.addEventListener('pairing', (e) => { this.refreshRow(e.detail.panel); this.showDialing(); this.status('Linking buttons: every panel without buttons shows a big number. On each panel, turn a knob until its own screen turns yellow, then press any button. If a panel\'s knobs do nothing, its buttons aren\'t allowed yet: use Step 2.'); });
    this.panels.addEventListener('dial', (e) => { this.showDialing(); this.status(`Knob turned: dialing ${e.detail.value}` + (e.detail.target ? ` (panel “${e.detail.target.id}” is yellow). Press any button on the same panel if that is its screen.` : ' (already linked: keep turning).')); });
    this.panels.addEventListener('error', (e) => this.status('⚠ ' + e.detail.message));
    this.panels.addEventListener('disconnect', () => this.updateStep2());
    if (this.supported) this.panels.reconnect().catch((e) => this.status('⚠ ' + e.message)).finally(() => this.updateStep2());
  }

  get supported() { if (this.mock) return true; const s = FlightPanels.support(); return s.usb && s.secure; }

  // ---------------------------------------------------------------- Settings section
  buildUI() {
    const host = document.getElementById('settings');
    if (!host) return;
    const box = document.createElement('fieldset');
    box.id = 'panelSettings';
    box.innerHTML = `<legend>Instrument panel (USB)</legend>
      <p class="fine">For the USB flight instrument panel with a 320×240 screen (works with the Logitech G Flight Instrument Panel, USB 06A3:A2AE). Use Chrome or Edge; click Connect panel and pick the panel in each window the browser shows.</p>
      <div class="pRow" data-need="usb"><button type="button" id="pConnect">Connect panel</button></div>
      <div id="pStep2" hidden style="margin:8px 0;padding:10px;border:2px solid #ffd166;border-radius:8px;background:#2a2414">
        <button type="button" id="pButtons" style="font-size:16px;font-weight:700;padding:8px 14px;background:#ffd166;color:#000;border:1px solid #ffd166;border-radius:6px">Step 2 of 2: allow knobs &amp; buttons</button>
        <p class="fine" style="margin:6px 0 0">Chrome asks separately for the screen and for the buttons, so it needs one more click. With two or more panels, Chrome lists their buttons under the same name, without serial numbers, in a changing order: pick any one. If it belongs to a panel that is already set up, you'll be told to pick another. Then, on each panel, turn a knob until its own screen (with the big number) turns yellow, and press any button.</p>
      </div>
      <div class="pRow" data-need="usb" style="margin:6px 0">
        <button type="button" id="pPairAgain" title="Every screen shows a number: on each panel, turn a knob until its own screen turns yellow, then press any button">Pair buttons again</button>
        <button type="button" id="pForgetAll" title="Disconnect every panel and make Chrome forget all of them, then start over with Connect panel">Forget all panels</button>
        <span class="fine">Buttons on the wrong screen? Pair again (turn a knob to the panel's own number, press a button). Still stuck? Forget all and connect again.</span>
      </div>
      <p id="pDialing" class="fine" hidden style="margin:6px 0;padding:6px 10px;border-left:4px solid #ffd166;background:#2a2414"></p>
      <p class="fine" data-need="nousb" hidden>This browser can't talk to USB devices. Open the sim in Chrome or Edge on a computer to use the panel.</p>
      <div id="pList"></div>
      <label><input type="checkbox" id="pFlip"> Picture upside down: flip it</label>
      <label><input type="checkbox" id="pRgb"> Red and blue swapped: swap them</label>
      <label><input type="checkbox" id="pRev"> Knobs turn the wrong way: reverse them</label>
      <div class="pRow"><b>Preview</b> <button type="button" id="pPrev">◀</button> <button type="button" id="pNext">▶</button> <span id="pPrevName" class="fine"></span></div>
      <canvas id="pPreview" width="${SCREEN_W}" height="${SCREEN_H}" style="width:320px;max-width:100%;border:1px solid #3a4756;border-radius:6px"></canvas>
      <p id="pStatus" class="fine"></p>`;
    host.append(box);
    // credits and help lines live with the feature so it reverts as one piece
    const credits = document.getElementById('credits');
    if (credits) {
      const c = document.createElement('p'); c.className = 'fine'; c.id = 'panelCredits';
      c.innerHTML = '<b>Instrument panel (USB):</b> our own AvioWeave Flight Instrument Panel library 0.1.0 (MIT). Its USB protocol was reimplemented from published notes, no code copied: EasyNetDev "Saitek-FIP" (Apache-2.0) and leenr "directoutput-libusb" (MIT). Logitech and Saitek are trademarks of their owners; this sim is not affiliated with them.';
      credits.append(c);
    }
    const help = document.querySelector('#help table');
    if (help) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<th>Instrument panel</th><td>Settings → Instrument panel → Connect. Starts on the input test (hold UP + DOWN to leave). S1-S6 pick a screen (press again for its option, e.g. map north-up/track-up), right knob or ▲/▼ next/previous screen, left knob adjusts the screen (heading bug, altimeter setting, map zoom).</td>';
      help.append(tr);
    }
    const $ = (id) => box.querySelector('#' + id);
    box.querySelector('[data-need=usb]').hidden = !this.supported;
    box.querySelector('[data-need=nousb]').hidden = this.supported;
    const oops = (e) => e.name !== 'NotFoundError' && this.status('⚠ ' + e.message);
    $('pConnect').onclick = async () => {
      this.mock?.userClick();                 // pretend panels: a click is a fresh "user activation", like Chrome
      this.connecting = true;
      try {
        const { panel, buttons } = await this.panels.connectPanel();
        if (buttons === 'needs-click' || buttons === 'skipped') this.status(`Panel “${panel.id}”: screen connected. One more click: Step 2 of 2 allows its knobs & buttons.`);
      } catch (e) { oops(e); }
      this.connecting = false;
      this.updateStep2();
    };
    $('pPairAgain').onclick = () => {
      if (!this.panels.panels.length) return this.status('No panel connected yet.');
      this.panels.pairAgain(); this.updateStep2(); this.showDialing();
      if (this.panels.panels.length === 1) this.status('Buttons linked again.');
    };
    $('pForgetAll').onclick = async () => {
      try { await this.panels.forgetAll(); this.status('All panels disconnected and forgotten. Click Connect panel to start over (one panel at a time).'); }
      catch (e) { this.status('⚠ ' + e.message); }
      this.updateStep2();
    };
    $('pButtons').onclick = () => { this.mock?.userClick(); this.panels.connectButtons().catch(oops).finally(() => this.updateStep2()); };
    const opt = (id, key, flip = false) => {
      $(id).checked = flip ? !this.opts[key] : this.opts[key];
      $(id).onchange = () => {
        this.opts[key] = flip ? !$(id).checked : $(id).checked;
        localStorage.setItem(OPTS_KEY, JSON.stringify(this.opts));
        for (const p of this.panels.panels) { p[key] = this.opts[key]; p.frame.lastHash = null; }
        this.panels.panelOptions[key] = this.opts[key];
      };
    };
    opt('pFlip', 'flip', true); opt('pRgb', 'rgb'); opt('pRev', 'reverseKnobs');
    $('pPrev').onclick = () => { this.preview.screenId = this.step(this.preview.screenId, -1); };
    $('pNext').onclick = () => { this.preview.screenId = this.step(this.preview.screenId, +1); };
    this.ui = { box, step2: $('pStep2'), dialing: $('pDialing'), list: $('pList'), preview: $('pPreview'), previewName: $('pPrevName'), status: $('pStatus') };
    this.ui.previewCtx = this.ui.preview.getContext('2d', { willReadFrequently: true });
  }

  status(t) { if (this.ui) this.ui.status.textContent = t; }

  // While pairing: what each waiting set of buttons dials, and every pairing screen copied onto the page.
  showDialing() {
    if (!this.ui) return;
    const list = this.panels.dialing;
    this.ui.dialing.hidden = !list.length;
    this.ui.dialing.textContent = list.length === 1 ? `Dialing: ${list[0].value}`
      : `Dialing: ${list.map((d, i) => `buttons ${i + 1} → ${d.value}`).join(' · ')}`;
    const lit = this.panels.lastDial && this.panels.dials.get(this.panels.lastDial);
    for (const p of this.panels.panels) {
      if (!p.userData.pairNumber || !p.userData.ctx) continue;
      drawPairingScreen(p.userData.ctx, { number: p.userData.pairNumber, highlighted: lit === p.userData.pairNumber, dialing: list.map((d) => d.value), id: p.id });
    }
  }

  // the big "Step 2 of 2" button shows while some panel's screen works but its buttons aren't allowed yet
  updateStep2() { if (this.ui) this.ui.step2.hidden = !!this.connecting || !this.panels.buttonsMissing; }

  onConnect(panel) {
    panel.userData.byKind = {};               // screen per vehicle kind, so each mode remembers its own
    panel.userData.test = createInputTest(panel);
    panel.userData.test.onChange = () => this.drawPanel(panel, this.lastState, true);   // light up at once
    const row = document.createElement('div');
    row.className = 'pPanel';
    row.innerHTML = `<b></b> <select></select> <button type="button" class="pForget" title="Disconnect this panel and make Chrome forget it, so Connect panel asks again">Disconnect &amp; forget</button> <span class="fine"></span><br><canvas width="${SCREEN_W}" height="${SCREEN_H}" style="width:320px;max-width:100%;border:1px solid #3a4756;border-radius:6px"></canvas>`;
    row.querySelector('b').textContent = `Panel “${panel.id}”`;
    panel.userData.row = row;
    panel.userData.canvas = row.querySelector('canvas');
    panel.userData.ctx = panel.userData.canvas.getContext('2d', { willReadFrequently: true });
    row.querySelector('select').onchange = (e) => this.show(panel, e.target.value);
    row.querySelector('.pForget').onclick = async () => {
      try { await this.panels.forget(panel); this.status(`Panel “${panel.id}” disconnected and forgotten. Click Connect panel to set it up again.`); }
      catch (e) { this.status('⚠ ' + e.message); }
    };
    panel.addEventListener('button', (e) => this.onButton(panel, e.detail));
    panel.addEventListener('knob', (e) => this.onKnob(panel, e.detail));
    this.ui?.list.append(row);
    this.show(panel, INPUT_TEST);
    this.status(`Panel “${panel.id}” connected: it shows the input test. Hold UP + DOWN on the panel (or pick a screen here) to leave it.`);
  }

  kind() { const v = this.app.vehicle; return v && this.app.mode === 'drive' ? v.kind : null; }

  screens() { return screensFor(this.kind()); }

  current(panel) {
    const id = panel.userData.screenId;
    if (id === INPUT_TEST) return null;
    const list = this.screens();
    return list.find((s) => s.id === id) || list.find((s) => s.id === panel.userData.byKind[this.kind()]) || list[0] || null;
  }

  // next/previous screen id in the current vehicle's list
  step(id, delta) {
    const list = this.screens();
    if (!list.length) return null;
    const i = Math.max(0, list.findIndex((s) => s.id === id));
    return list[(i + delta + list.length) % list.length].id;
  }

  show(panel, id) {
    panel.userData.screenId = id;
    if (id !== INPUT_TEST && this.kind()) panel.userData.byKind[this.kind()] = id;
    this.refreshRow(panel);
    this.updateLeds(panel);
    this.drawPanel(panel, this.lastState, true);
  }

  refreshRow(panel) {
    const row = panel.userData.row;
    if (!row) return;
    const sel = row.querySelector('select');
    const list = this.screens();
    const want = [['Input test', INPUT_TEST], ...list.map((s, i) => [`${i < 6 ? 'S' + (i + 1) + ' ' : ''}${s.title}`, s.id])];
    if (sel.options.length !== want.length || want.some(([, v], i) => sel.options[i].value !== v)) {
      sel.innerHTML = '';
      for (const [t, v] of want) sel.add(new Option(t, v));
    }
    const cur = this.current(panel);
    sel.value = panel.userData.screenId === INPUT_TEST ? INPUT_TEST : cur?.id || INPUT_TEST;
    const n = panel.userData.pairNumber;
    row.querySelector('.fine').textContent = panel.buttonsConnected ? 'knobs + buttons linked'
      : n ? `pairing number ${n}: turn a knob on this panel until its screen turns yellow, then press any button`
        : 'screen only (click “Step 2 of 2: allow knobs & buttons”)';
  }

  updateLeds(panel) {
    const leds = { 1: false, 2: false, 3: false, 4: false, 5: false, 6: false, 7: false, 8: false };
    if (panel.userData.screenId !== INPUT_TEST) {
      const list = this.screens(), cur = this.current(panel);
      const i = list.indexOf(cur);
      if (i >= 0 && i < 6) leds[i + 1] = true;
      if (list.length > 1) { leds[7] = true; leds[8] = true; }
    }
    panel.setLeds(leds);
  }

  onButton(panel, { control, pressed }) {
    if (panel.userData.screenId === INPUT_TEST) {
      if (panel.userData.test.wantsExit) this.show(panel, this.screens()[0]?.id || null);
      return;
    }
    if (!pressed) return;
    const list = this.screens(), cur = this.current(panel);
    if (/^S[1-6]$/.test(control)) {
      const target = list[+control[1] - 1];
      if (!target) return;
      if (target === cur && target.onButton) { target.onButton(this.lastState || {}, this.prefs); this.savePrefs(); this.drawPanel(panel, this.lastState, true); }
      else this.show(panel, target.id);
    } else if (control === 'UP' || control === 'DOWN') this.show(panel, this.step(cur?.id, control === 'UP' ? -1 : 1));
  }

  onKnob(panel, { knob, delta }) {
    if (panel.userData.screenId === INPUT_TEST) return;
    const cur = this.current(panel);
    if (knob === 'right') { this.show(panel, this.step(cur?.id, delta)); return; }
    if (cur?.onKnob) { cur.onKnob(delta, this.lastState || {}, this.prefs); this.savePrefs(); this.drawPanel(panel, this.lastState, true); }
  }

  savePrefs() { localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs)); }

  // ---------------------------------------------------------------- per step
  update() {
    // never let a panel problem stop the sim loop: report it once and carry on
    try { this._update(); } catch (e) { if (!this.failed) { this.failed = true; console.warn('instrument panel:', e); this.status('⚠ ' + e.message); } }
  }

  _update() {
    const now = performance.now();
    const kind = this.kind();
    if (kind !== this.lastKind) {            // vehicle changed: every panel goes to that vehicle's remembered screen
      this.lastKind = kind;
      for (const p of this.panels.panels) {
        if (p.userData.screenId !== INPUT_TEST) p.userData.screenId = p.userData.byKind[kind] || this.screens()[0]?.id || null;
        this.refreshRow(p); this.updateLeds(p);
      }
    }
    const previewOn = this.ui && !document.getElementById('settings')?.hidden;
    if (now - this.lastSend < SEND_MS || (!this.panels.panels.length && !previewOn)) return;
    this.lastSend = now;
    const s = this.readState();
    this.lastState = s;
    for (const p of this.panels.panels) this.drawPanel(p, s);
    if (this.panels.pairTotal) this.showDialing();
    if (previewOn) this.drawPreview(s);
  }

  drawPanel(panel, s, force = false) {
    if (!panel.userData.ctx || panel.userData.pairNumber) return;   // the pairing screen (big number) is showing
    if (panel.userData.screenId === INPUT_TEST) panel.userData.test.draw(panel.userData.ctx);
    else {
      const scr = this.current(panel);
      if (!scr || !s) return;
      scr.draw(panel.userData.ctx, s, this.prefs);
      softLabels(panel.userData.ctx, this.screens(), scr);
    }
    if (force) panel.frame.lastHash = null;
    panel.drawCanvas(panel.userData.canvas);
  }

  drawPreview(s) {
    const list = this.screens();
    let scr = list.find((x) => x.id === this.preview.screenId) || list[0];
    if (!scr) { this.ui.previewName.textContent = 'pick a vehicle'; return; }
    this.preview.screenId = scr.id;
    this.ui.previewName.textContent = scr.title;
    scr.draw(this.ui.previewCtx, s, this.prefs);
    softLabels(this.ui.previewCtx, list, scr);
  }

  // Everything the screens read, in plain numbers. Rates come from the sim clock (smoothed like real needles).
  readState() {
    const app = this.app, v = app.vehicle, g = this.g;
    const s = { kind: this.kind(), kt: 0, mph: 0, pitch: 0, roll: 0, altFt: 0, aglFt: 0, turnDegS: 0, slip: 0, heading: 0, fpm: 0,
      fuel: 1, lampsOn: false, high: false, presentsLeft: SACK, sack: SACK, delivered: 0, misses: 0, next: null,
      e: 0, n: 0, vec: app.vec, night: !!app.night };
    if (!v || !s.kind) return s;
    const heading = ((v.heading % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const p = g.prev;
    if (p && p.v === v && app.clock > p.t) {
      const dt = app.clock - p.t;
      let dh = heading - p.h;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      const k = Math.min(1, dt / 0.5);
      g.turnDegS += ((dh / dt) * 57.2958 - g.turnDegS) * k;
      g.fpm += (((v.y - p.y) / dt) * 196.85 - g.fpm) * k;
      const d = Math.hypot(v.e - p.e, v.n - p.n);
      if (d < 200) g.odo += d; else g.odo = 0;          // a jump = respawn / teleport: tank filled again
    } else { g.turnDegS = 0; g.fpm = 0; g.odo = 0; }
    g.prev = { v, t: app.clock, h: heading, y: v.y, e: v.e, n: v.n };
    const ground = app.terrain?.heightRaw?.(v.e, v.n) ?? 0;
    Object.assign(s, { kt: Math.abs(v.speed) * 1.94384, mph: Math.abs(v.speed) * 2.23694, pitch: v.pitch || 0, roll: v.roll || 0,
      altFt: v.y * 3.28084, aglFt: Math.max(0, (v.y - ground) * 3.28084), heading, slip: v.slip || 0, turnDegS: g.turnDegS, fpm: g.fpm, e: v.e, n: v.n });
    if (v.kind === 'car') {
      s.fuel = Math.max(0, 1 - g.odo / 1609.34 / (TANK_GAL * MPG));
      s.lampsOn = !!app.headlights?.lampsOn; s.high = !!app.headlights?.high;
    }
    if (v.kind === 'santa') {
      if (g.santa !== v || (v.onGround && v.speed === 0)) { g.santa = v; g.drops = 0; g.dropT = v.lastDropT ?? null; }
      if ((v.lastDropT ?? null) !== g.dropT) { g.dropT = v.lastDropT; g.drops++; }   // a present went out
      s.presentsLeft = Math.max(0, SACK - g.drops);
      s.delivered = v.gps?.delivered || 0; s.misses = v.gps?.misses || 0;
      const T = v.gps?.target;
      if (T) {
        const de = T.e - v.e, dn = T.n - v.n;
        s.next = { label: T.label, dist: Math.hypot(de, dn), rel: Math.atan2(de, dn) - heading, state: v.gps.cue?.state || 'far' };
      }
    }
    return s;
  }
}

// Names of the vehicle's first six screens down the left edge, next to the panel's S1-S6 buttons; the showing one
// in yellow.
function softLabels(ctx, list, current) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  list.slice(0, 6).forEach((scr, i) => {
    ctx.fillStyle = scr === current ? '#ffd166' : '#6f7c89';
    ctx.fillText(scr.short, 4, 20 + i * 40);
  });
  ctx.restore();
}
