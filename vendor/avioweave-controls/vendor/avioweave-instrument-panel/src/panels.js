// panels.js - finds flight instrument panels and keeps track of all of them (one, two, or more).
//
//   const panels = new FlightPanels();
//   button.onclick = async () => {
//     const { panel, buttons } = await panels.connectPanel();   // screen chooser, then the buttons chooser
//     if (buttons === 'needs-click') step2Button.hidden = false; // Chrome wants one more click for the buttons
//   };
//   step2Button.onclick = () => panels.connectButtons();
//   await panels.reconnect();        // after a reload: reopens every panel this site may already use, no chooser
//
// Why two choosers: the browser shows the screen + LEDs (WebUSB) and the buttons + knobs (WebHID) as two separate
// permission requests. Each request needs a fresh click ("user activation"); the first chooser often uses it up, so
// the second may be refused. connectPanel() tries both in a row and tells you when it needs that one extra click.
//
// Every physical panel becomes one FlightPanel (panel.js) with its own id, picture, LEDs and events.
//
// Panel ids: the USB serial number when the panel reports one, otherwise "panel 1", "panel 2"... in the order
// they were connected. Show the id in your page so you can label the real panels.
//
// Linking buttons to screens ("pairing"): the buttons arrive through WebHID as a separate device, and WebHID does
// not tell us the serial number, so we can't know which buttons belong to which screen. With one panel that's no
// problem: they link by themselves. With several, we ask the user, with a knob:
//   - every screen without buttons shows its own big number: 1, 2, 3 ...
//   - every set of buttons without a screen has its own dial, starting at 1. Turning either knob on that panel
//     changes it (it wraps around after the last number), and the screen with that number lights up (yellow
//     screen, all 8 LEDs on), so you can see which screen you are "tuned" to.
//   - pressing any button links those buttons to the screen with the dialed number.
// Turning a knob is easier than finding a button on a panel that isn't bolted down, and it works for any number
// of panels (8, 18, ...). Every screen also shows what is being dialed ("Dialing: 3").
//
// Events (FlightPanels is an EventTarget):
//   'connect'     detail { panel }                 a panel's screen is ready
//   'disconnect'  detail { panel }                 a panel was unplugged or closed
//   'buttons'     detail { panel }                 a panel's buttons and knobs are linked
//   'pairing'     detail { panel, number, total }  this screen now shows its pairing number (the picture is drawn
//                                                  for you when the browser has OffscreenCanvas)
//   'dial'        detail { value, target, device, dialing }   a knob turned on buttons that wait for a screen:
//                                                  value = the dialed number, target = the panel showing it (or
//                                                  null), dialing = the same list as panels.dialing
//   'log' / 'error'  detail { panel?, message }
import { FlightPanel } from './panel.js';
import { VENDOR_ID, PRODUCT_ID, W, H, reportMask, decodeEdges } from './protocol.js';

export const FILTERS = [{ vendorId: VENDOR_ID, productId: PRODUCT_ID }];
const isPanel = (d) => d.vendorId === VENDOR_ID && d.productId === PRODUCT_ID;
const ALL_LEDS_OFF = new Array(8).fill(false);
const ALL_LEDS_ON = new Array(8).fill(true);

export class FlightPanels extends EventTarget {
  /**
   * @param {object} [o]  { usb, hid } default to navigator.usb / navigator.hid (tests pass mocks);
   *                      every other option (minFrameMs, flip, rgb, reverseKnobs) is passed to each FlightPanel.
   *                      drawPrompts: false to draw the pairing screens yourself (see drawPairingScreen).
   */
  constructor(o = {}) {
    super();
    const { usb, hid, drawPrompts = true, ...panelOptions } = o;
    this.usb = usb !== undefined ? usb : globalThis.navigator?.usb;
    this.hid = hid !== undefined ? hid : globalThis.navigator?.hid;
    this.panelOptions = panelOptions;
    this.drawPrompts = drawPrompts;
    this.panels = [];            // every open panel, in connection order
    this.count = 0;              // how many panels were ever connected (for "panel N" ids)
    this.waitingButtons = [];    // HID devices not linked to a screen yet
    // Pairing (only while some screens have no buttons). Numbers stay the same until every screen is linked,
    // so a number never jumps while you are dialing it.
    this.pairTotal = 0;          // how many numbers were handed out (the dials go 1..pairTotal)
    this.dials = new Map();      // waiting HID device -> the number it dials
    this.lastDial = null;        // the device whose knob turned last: its target screen lights up
    this.usb?.addEventListener?.('disconnect', (e) => this._usbGone(e.device));
    this.hid?.addEventListener?.('disconnect', (e) => this._hidGone(e.device));
  }

  /** What this browser can do. WebUSB is needed for the screens, WebHID for the buttons and knobs. */
  static support() {
    const n = globalThis.navigator || {};
    return { usb: !!n.usb, hid: !!n.hid, secure: globalThis.isSecureContext !== false };
  }

  _emit(type, detail) { const e = new Event(type); e.detail = detail; this.dispatchEvent(e); }

  /** Show the browser's USB chooser (must be called from a click), open the chosen panel and return it. */
  async connect() {
    if (!this.usb) throw new Error('This browser has no WebUSB. Use Chrome or Edge on a secure (https) page.');
    const device = await this.usb.requestDevice({ filters: FILTERS });
    return this._add(device);
  }

  /**
   * One click, whole panel: the USB chooser (screen + LEDs), then the HID chooser (buttons + knobs).
   * Call it from a click. Resolves to { panel, buttons } where buttons is
   *   'linked'       buttons and knobs work
   *   'pairing'      several panels: turn a knob to the screen's number, then press any button
   *   'needs-click'  the browser refused the second chooser without a new click: show a "Step 2" button that
   *                  calls connectButtons()
   *   'skipped'      the buttons chooser was closed without picking anything (same remedy as needs-click)
   *   'unsupported'  this browser has no WebHID (screen only)
   * Closing the first (screen) chooser rejects with a NotFoundError, as connect() does.
   */
  async connectPanel() {
    const panel = await this.connect();
    if (!this.hid) return { panel, buttons: 'unsupported' };
    // buttons allowed on an earlier visit link without a chooser
    for (const d of ((await this.hid.getDevices?.()) || []).filter(isPanel)) await this._offerButtons(d);
    if (panel.hidDevice) return { panel, buttons: 'linked' };
    if (!this.buttonsMissing) return { panel, buttons: 'pairing' };
    // Chrome only shows a chooser while the click is still "fresh"; asking anyway would just log an error.
    const activation = globalThis.navigator?.userActivation;
    if (activation && !activation.isActive) return { panel, buttons: 'needs-click' };
    try {
      await this.connectButtons();
    } catch (e) {
      if (e.name === 'SecurityError' || e.name === 'NotAllowedError' || /gesture|activation/i.test(e.message)) return { panel, buttons: 'needs-click' };
      if (e.name === 'NotFoundError' || /No device chosen/.test(e.message)) return { panel, buttons: 'skipped' };
      throw e;
    }
    return { panel, buttons: panel.hidDevice ? 'linked' : 'pairing' };
  }

  /** true when some open screen still needs its buttons allowed (show the "Step 2" button then). */
  get buttonsMissing() {
    if (!this.hid) return false;
    const unlinked = this.panels.filter((p) => p.displayConnected && !p.hidDevice).length;
    this.waitingButtons = this.waitingButtons.filter((h) => h.opened !== false);   // drop closed or forgotten ones
    return unlinked > this.waitingButtons.length;
  }

  /** USB devices this site is already allowed to use (no chooser needed). */
  async permittedDevices() {
    return ((await this.usb?.getDevices?.()) || []).filter(isPanel);
  }

  /** Reopen every panel (screens and buttons) the site may already use. Returns the list of open panels. */
  async reconnect() {
    for (const device of await this.permittedDevices()) {
      try { await this._add(device); } catch (e) { this._emit('error', { message: e.message }); }
    }
    for (const hidDevice of ((await this.hid?.getDevices?.()) || []).filter(isPanel)) this._offerButtons(hidDevice);
    return this.panels;
  }

  /** Show the browser's HID chooser (must be called from a click) and link the chosen buttons to a screen. */
  async connectButtons() {
    if (!this.hid) throw new Error('This browser has no WebHID. Use Chrome or Edge on a secure (https) page.');
    const chosen = await this.hid.requestDevice({ filters: FILTERS });
    if (!chosen.length) throw new Error('No device chosen. If the panel is missing from the list, the browser does not allow its button interface.');
    // Chrome lists every panel under the same name, including ones already linked; say so instead of doing nothing.
    const fresh = chosen.filter((d) => !this.panels.some((p) => p.hidDevice === d));
    if (!fresh.length) {
      const owner = this.panels.find((p) => p.hidDevice === chosen[0]);
      throw new Error(`Those buttons already belong to panel “${owner?.id}”. Chrome shows both panels with the same name: try again and pick the other one.`);
    }
    for (const d of fresh) await this._offerButtons(d);
  }

  /**
   * Waiting buttons and what each one dials, for your page: [{ device, value, target }] in the order they arrived.
   * target = the panel whose screen shows that number (null if that number is already linked or gone).
   */
  get dialing() {
    return this.waitingButtons.filter((h) => this.dials.has(h)).map((device) => {
      const value = this.dials.get(device);
      return { device, value, target: this._screenNumbered(value) };
    });
  }

  /**
   * Unlink every panel's buttons and pair them again (every screen shows a number; turn a knob to it and press any
   * button). Use it when buttons ended up on the wrong screen (all panels look the same in Chrome's chooser).
   */
  pairAgain() {
    this._endPairing();
    for (const p of this.panels) {
      const hid = p.hidDevice;
      if (!hid) continue;
      p._dropButtons();
      if (!this.waitingButtons.includes(hid)) this.waitingButtons.push(hid);
    }
    this._updatePairing();
  }

  /** Close every panel (LEDs off, screen cleared). */
  async closeAll() {
    for (const p of [...this.panels]) await p.close();
    this.panels = [];
  }

  /** Disconnect one panel and drop the browser's permission for it (USB and HID), e.g. to test the first-time Connect. */
  async forget(panel) {
    const hid = panel.hidDevice;
    await panel.forget();
    this.waitingButtons = this.waitingButtons.filter((h) => h !== hid && h.opened !== false);
    this.panels = this.panels.filter((p) => p !== panel);
    this._emit('disconnect', { panel });
    this._updatePairing();
  }

  /**
   * Clean slate: close every panel and drop every USB and HID permission this site has for panels, including buttons
   * that are waiting or ended up on the wrong screen. The next connectPanel() shows both choosers again.
   */
  async forgetAll() {
    for (const p of [...this.panels]) {
      await p.close();
      this.panels = this.panels.filter((x) => x !== p);
      this._emit('disconnect', { panel: p });
    }
    for (const h of this.waitingButtons) this._stopListening(h);
    this.waitingButtons = [];
    this._endPairing();
    for (const d of ((await this.usb?.getDevices?.()) || []).filter(isPanel)) { try { await d.close?.(); } catch { /* */ } try { await d.forget?.(); } catch { /* */ } }
    for (const d of ((await this.hid?.getDevices?.()) || []).filter(isPanel)) { try { await d.close?.(); } catch { /* */ } try { await d.forget?.(); } catch { /* */ } }
  }

  // ---------------------------------------------------------------- internals
  _idFor(device) {
    this.count++;
    const serial = device.serialNumber || '';
    // a serial number only helps if it is unique among the open panels
    if (serial && !this.panels.some((p) => p.id === serial)) return serial;
    return `panel ${this.count}`;
  }

  async _add(device) {
    const open = this.panels.find((p) => p.usbDevice === device);
    if (open) return open;
    const panel = new FlightPanel(device, { ...this.panelOptions, id: this._idFor(device) });
    for (const t of ['log', 'error']) panel.addEventListener(t, (e) => this._emit(t, e.detail));
    await panel.open();
    this.panels.push(panel);
    this._emit('connect', { panel });
    // buttons that were waiting for a screen (e.g. HID connected first)
    for (const h of [...this.waitingButtons]) this._offerButtons(h);
    return panel;
  }

  async _offerButtons(hidDevice) {
    if (this.panels.some((p) => p.hidDevice === hidDevice)) return;
    if (!hidDevice.opened) await hidDevice.open();
    if (!this.waitingButtons.includes(hidDevice)) this.waitingButtons.push(hidDevice);
    this._updatePairing();
  }

  async _link(panel, hidDevice) {
    this.waitingButtons = this.waitingButtons.filter((h) => h !== hidDevice);
    this._stopListening(hidDevice);
    this.dials.delete(hidDevice);
    if (this.lastDial === hidDevice) this.lastDial = null;
    await panel.attachButtons(hidDevice);
    if (panel.userData.pairNumber) {
      // the pairing picture is gone: LEDs off, and make sure the app's next picture is sent even if it looks the same
      delete panel.userData.pairNumber;
      panel.setLeds(ALL_LEDS_OFF);
      panel.frame.lastHash = null;
    }
    this._emit('buttons', { panel });
    this._updatePairing();
  }

  // The unlinked screen that shows this number, or null.
  _screenNumbered(n) {
    return this.panels.find((p) => !p.hidDevice && p.displayConnected && p.userData.pairNumber === n) || null;
  }

  // Forget all pairing numbers and dials (pairing finished, or starting over).
  _endPairing() {
    for (const p of this.panels) if (p.userData.pairNumber) { delete p.userData.pairNumber; p.setLeds(ALL_LEDS_OFF); p.frame.lastHash = null; }
    this.pairTotal = 0;
    this.dials.clear();
    this.lastDial = null;
  }

  _stopListening(hidDevice) {
    if (!hidDevice._pairListener) return;
    hidDevice.removeEventListener('inputreport', hidDevice._pairListener);
    delete hidDevice._pairListener;
    delete hidDevice._pairPrev;
  }

  // Decide how waiting buttons find their screen: directly if there is only one panel, otherwise by knob dial.
  _updatePairing() {
    const screens = this.panels.filter((p) => p.displayConnected && !p.hidDevice);
    const waiting = this.waitingButtons;
    if (!waiting.length || !screens.length) { if (this.pairTotal) this._endPairing(); return; }
    // Link without asking only when there is just one panel at all. With two or more, Chrome's buttons chooser shows
    // them all under the same name in a shifting order, so a guess could cross them: ask the user instead.
    const shown = this.panels.filter((p) => p.displayConnected).length;
    if (shown === 1 && screens.length === 1 && waiting.length === 1) { this._link(screens[0], waiting[0]); return; }

    // Every unlinked screen gets a number. Numbers already handed out stay put; a screen that arrives later gets
    // the next one. (Linked screens keep theirs out of use until pairing ends, so nothing renumbers mid-dial.)
    for (const panel of screens) {
      if (panel.userData.pairNumber) continue;
      panel.userData.pairNumber = ++this.pairTotal;
      this._emit('pairing', { panel, number: panel.userData.pairNumber, total: screens.length });
    }
    // Every waiting set of buttons gets a dial (starting at 1) and listens for knob turns and presses.
    for (const hidDevice of waiting) {
      if (!this.dials.has(hidDevice)) this.dials.set(hidDevice, 1);
      if (hidDevice._pairListener) continue;
      hidDevice._pairPrev = 0;
      hidDevice._pairListener = (e) => this._pairInput(hidDevice, reportMask(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength)));
      hidDevice.addEventListener('inputreport', hidDevice._pairListener);
    }
    this._showPairing();
  }

  // One report from buttons that wait for a screen: a knob click moves the dial, a button press links.
  _pairInput(hidDevice, mask) {
    const edges = decodeEdges(hidDevice._pairPrev || 0, mask, this.panelOptions.reverseKnobs);
    hidDevice._pairPrev = mask;
    for (const control of edges) {
      if (!this.dials.has(hidDevice)) return;              // linked (or forgotten) by an earlier edge
      if (control.endsWith('_CW') || control.endsWith('_CCW')) {
        const step = control.endsWith('_CCW') ? -1 : 1;
        const n = this.pairTotal;
        // wrap around: ... N-1, N, 1, 2 ... (and backwards from 1 to N)
        const value = ((this.dials.get(hidDevice) - 1 + step) % n + n) % n + 1;
        this.dials.set(hidDevice, value);
        this.lastDial = hidDevice;
        this._emit('dial', { value, target: this._screenNumbered(value), device: hidDevice, dialing: this.dialing });
        this._showPairing();
      } else {
        // Any button: link to the screen showing the dialed number. If that number is already linked (or its panel
        // went away) there is nothing to link to, so the press is ignored and the user can dial again.
        const value = this.dials.get(hidDevice);
        const target = this._screenNumbered(value);
        if (target) { this._link(target, hidDevice); return; }
        this._emit('log', { message: `number ${value} is already linked; turn a knob to a number that is still waiting` });
      }
    }
  }

  // Redraw every unlinked screen: its number, what is being dialed, and the highlight on the screen the last
  // turned knob points at (all 8 LEDs on, so it shows even when the picture is slow to arrive).
  _showPairing() {
    const dialing = this.dialing.map((d) => d.value);
    const lit = this.lastDial && this.dials.has(this.lastDial) ? this._screenNumbered(this.dials.get(this.lastDial)) : null;
    for (const panel of this.panels) {
      if (panel.hidDevice || !panel.userData.pairNumber || !panel.displayConnected) continue;
      const highlighted = panel === lit;
      panel.setLeds(highlighted ? ALL_LEDS_ON : ALL_LEDS_OFF);
      if (this.drawPrompts) showPairingScreen(panel, { number: panel.userData.pairNumber, highlighted, dialing });
    }
  }

  _usbGone(device) {
    const panel = this.panels.find((p) => p.usbDevice === device);
    if (!panel) return;
    panel._dropDisplay('Panel unplugged');
    if (panel.hidDevice) { this.waitingButtons = this.waitingButtons.filter((h) => h !== panel.hidDevice); panel._dropButtons(); }
    this.panels = this.panels.filter((p) => p !== panel);
    this._emit('disconnect', { panel });
    this._updatePairing();
  }

  _hidGone(hidDevice) {
    this.waitingButtons = this.waitingButtons.filter((h) => h !== hidDevice);
    this._stopListening(hidDevice);
    this.dials.delete(hidDevice);
    this.panels.find((p) => p.hidDevice === hidDevice)?._dropButtons();
    this._updatePairing();
  }
}

// The pairing picture, drawn with OffscreenCanvas when the browser has it (not in Node tests).
function showPairingScreen(panel, info) {
  if (typeof OffscreenCanvas === 'undefined') return;
  const canvas = new OffscreenCanvas(W, H);
  drawPairingScreen(canvas.getContext('2d'), { ...info, id: panel.id });
  panel.drawCanvas(canvas);
}

/**
 * Draw the pairing screen on any 320x240 2D context (use it with drawPrompts: false, or to mirror it on your page).
 * info = { number, highlighted, dialing: [3, 1, ...] (one value per waiting set of buttons), id }
 */
export function drawPairingScreen(g, { number, highlighted = false, dialing = [], id = '' }) {
  // highlighted = some knob is dialing this screen's number: yellow screen, black text, easy to spot across a room
  const fg = highlighted ? '#000' : '#fff', accent = highlighted ? '#000' : '#ffd166', dim = highlighted ? '#333' : '#9fd2ff';
  g.fillStyle = highlighted ? '#ffd166' : '#000'; g.fillRect(0, 0, W, H);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (highlighted) {
    // Lewis, Dec 26: besides the highlight, a big word that says "this is the screen these knobs will control"
    g.fillStyle = '#000'; g.fillRect(0, 0, W, 52);
    g.fillStyle = '#ffd166'; g.font = '900 42px system-ui, sans-serif'; g.fillText('TARGET', W / 2, 28, W - 16);
    g.fillStyle = accent; g.font = '800 72px system-ui, sans-serif'; g.fillText(String(number), W / 2, 96);
  } else {
    g.fillStyle = accent; g.font = '800 100px system-ui, sans-serif'; g.fillText(String(number), W / 2, 74);
  }
  // the last argument (max width) squeezes a line rather than letting it run off the screen
  g.fillStyle = fg; g.font = '600 17px system-ui, sans-serif';
  if (highlighted) {
    g.fillText('The knob you turned controls this screen', W / 2, 146, W - 16);
    g.fillText('Press any button on that panel to link it', W / 2, 170, W - 16);
  } else {
    g.fillText('Turn a knob on this panel', W / 2, 146, W - 16);
    g.fillText(`to show ${number}, then press any button`, W / 2, 170, W - 16);
  }
  // "Dialing: 3" when one set of buttons is waiting, otherwise every dial (wrapped onto a second line if long)
  g.fillStyle = dim; g.font = '500 13px system-ui, sans-serif';
  const words = dialing.length ? dialing.join(', ') : 'nothing yet';
  const line = `Dialing: ${words}`;
  if (line.length <= 44) g.fillText(line, W / 2, 204, W - 16);
  else { const cut = line.lastIndexOf(', ', 44); g.fillText(line.slice(0, cut + 1), W / 2, 198, W - 16); g.fillText(line.slice(cut + 2), W / 2, 214, W - 16); }
  g.font = '500 11px system-ui, sans-serif'; g.fillText(`id ${id}`, W / 2, 230);
}
