// levers.js - the power lever controller: its controls, the starting mapping, and a PowerLevers class.
//
// Left to right: an elevator trim wheel, three push-pull levers (black, blue and red handles) and a flaps switch
// that springs back to center. To the computer it is a plain USB joystick. What a real board reported (see README
// "Seen on a real board"): vendor 0x04d8 product 0xe7e5, named "FlightSimStuff Controller"; input report id 0,
// 11 bytes:
//   byte 0      buttons 1-4 in bits 0-3 (bits 4-7 padding, NOT always zero: 0x40 at rest); flaps down = button 4,
//               flaps up = button 2
//   bytes 1-2   Rx      blue handle  (pulled out: raw 83; pushed forward: about 97%)
//   bytes 3-4   Ry      black handle (pulled out: raw 78; pushed forward: about 100%)
//   bytes 5-6   Rz      red handle   (pulled out: raw 80; pushed forward: about 97%)
//   bytes 7-8   Slider  trim wheel   (slid up all the way: raw 0; slid down: 100%)
//   bytes 9-10  Slider  (a second one; nothing seen moving it)
// The board sends a report about every millisecond even when nothing moves; the Controller ignores repeats.
// Direction (seen on the real board): pulling a handle out toward you lowers its value, so with invert: false a
// handle pushed forward reads 100%. Which trim direction is nose up is not confirmed.
import { Controllers } from './controllers.js';
import { createMockDevices } from './mock.js';
import { VERSION } from './index.js';

// Physical order on the box, left to right: trim wheel, black handle, blue handle, red handle, flaps switch. The
// levers are identified by handle color; throttle / propeller / mixture are default names from the usual
// light-aircraft color code (black, blue, red), which matches this board's left-to-right order. The data order in
// the report (Rx blue, Ry black, Rz red, Slider trim) differs from the physical order.
export const LEVER_CONTROLS = [
  { name: 'throttle', kind: 'lever', color: 'black', label: 'the black handle (throttle)' },
  { name: 'prop', kind: 'lever', color: 'blue', label: 'the blue handle (propeller)' },
  { name: 'mixture', kind: 'lever', color: 'red', label: 'the red handle (mixture)' },
  { name: 'trim', kind: 'lever', label: 'the trim wheel', teach: ['Roll the trim wheel a few turns one way.'] },
  { name: 'flaps', kind: 'updown', label: 'the flaps switch' },
];
/** Lever control names by handle color: LEVER_BY_COLOR.black === 'throttle'. */
export const LEVER_BY_COLOR = { black: 'throttle', blue: 'prop', red: 'mixture' };

// The raw range each lever was seen to travel on a real board (logical range 0..1023). The minimums are the raw
// values read with each handle pulled back to its stop (78, 83, 80); the maximums are about 97% (992) or 100%
// (1023). The trim wheel was seen at raw 0 and at 100%. A lever at either stop then reads 0 or 1. Adjust per unit
// with setMapping (or the raw min/max boxes in the demo).
export const LEVER_LOGICAL_MAX = 1023;
export const OBSERVED_LEVER_RANGES = {
  throttle: { min: 78, max: 1023 },       // black handle, Ry: raw 78 pulled out .. about 100% forward
  prop: { min: 83, max: 992 },            // blue handle, Rx: raw 83 pulled out .. about 97% forward
  mixture: { min: 80, max: 992 },         // red handle, Rz: raw 80 pulled out .. about 97% forward
  trim: { min: 0, max: 1023 },            // trim wheel, Slider: raw 0 slid up all the way .. 100% slid down
};

// Axes are named, not numbered, so the same table works on WebHID and on the Gamepad API path in Chromium on
// macOS and Windows (which puts Rx at axes[3], Ry at 4, Rz at 5, Slider at 6). invert: false everywhere: on the
// real board a handle pushed forward reads high, and the trim wheel reads 0 slid up and 100% slid down.
export const DEFAULT_LEVER_MAPPING = {
  throttle: { type: 'axis', axis: 'Ry', invert: false, ...OBSERVED_LEVER_RANGES.throttle },
  prop: { type: 'axis', axis: 'Rx', invert: false, ...OBSERVED_LEVER_RANGES.prop },
  mixture: { type: 'axis', axis: 'Rz', invert: false, ...OBSERVED_LEVER_RANGES.mixture },
  trim: { type: 'axis', axis: 'Slider', invert: false, ...OBSERVED_LEVER_RANGES.trim },
  flaps: { type: 'buttons', up: 2, down: 4 },
};

// USB ids the real board reported. 0x04d8 is Microchip Technology's vendor id, shared by many hobby boards built
// on its chips, so the filter always includes the product id. The chooser also lists any USB joystick, gamepad or
// multi-axis controller (Controllers adds those usage filters), in case another batch uses other ids.
export const LEVER_VENDOR_ID = 0x04d8;
export const LEVER_PRODUCT_ID = 0xe7e5;
export const LEVER_FILTERS = [{ vendorId: LEVER_VENDOR_ID, productId: LEVER_PRODUCT_ID }];
// where PowerLevers remembers the devices picked on its chooser (see Controllers: shared origin)
export const LEVER_STORAGE_KEY = 'avioweave-power-levers:picked';

// The real board's HID description, item for item, as the browser handed it over (see README). The pretend
// controller uses it, so the mock and the hardware decode through the same code. Bits 4-7 of byte 0 are padding;
// the real board sets bit 6 (0x40) there, so only bits 0-3 are ever read as buttons.
const u = (pageId, id) => ((pageId << 16) | id) >>> 0;
export const MOCK_LEVER_COLLECTIONS = [{
  usagePage: 0x01, usage: 0x04, type: 1, children: [], outputReports: [], featureReports: [],
  inputReports: [{ reportId: 0, items: [
    { isRange: true, usageMinimum: u(0x09, 1), usageMaximum: u(0x09, 4), usages: [], reportSize: 1, reportCount: 4, logicalMinimum: 0, logicalMaximum: 1 },
    { isConstant: true, usages: [], reportSize: 1, reportCount: 4 },
    { usages: [u(1, 0x33), u(1, 0x34), u(1, 0x35), u(1, 0x36), u(1, 0x36)], reportSize: 16, reportCount: 5, logicalMinimum: 0, logicalMaximum: 1023 },
  ] }],
}];

// Trim direction. The trim wheel holds the airplane's nose up or down so the pilot doesn't have to keep pressure on
// the controls. The `trim` lever value is the wheel's raw position: 1 (100%) = wheel slid all the way down (toward
// the pilot), 0 = slid all the way up (seen on the real board). What that MEANS is a setting, trimNoseUpAt:
//   'down' (default): wheel down (100%) = nose up, wheel up (0%) = nose down. This follows the common light-aircraft
//                     trim wheel (Cessna style), where rolling the top of the wheel back/down trims nose up.
//   'up':             the other way round: wheel up (0%) = nose up, wheel down (100%) = nose down.
// The middle (50%) is neutral either way. The trim lever value itself never changes with this setting; use
// trimPitch() (or the device's 'trim' event) for "how much nose up".
export const TRIM_NOSE_UP_AT = ['down', 'up'];
export const DEFAULT_TRIM_NOSE_UP_AT = 'down';

function checkNoseUpAt(at) {
  if (!TRIM_NOSE_UP_AT.includes(at)) throw new Error(`trimNoseUpAt must be 'down' or 'up', not ${JSON.stringify(at)}.`);
  return at;
}

/**
 * Trim value (0..1, 1 = wheel slid down) -> pitch trim from -1 (full nose down) through 0 (neutral) to +1 (full nose
 * up), for the given trimNoseUpAt ('down' default). null if the value is unknown.
 */
export function trimPitch(value, noseUpAt = DEFAULT_TRIM_NOSE_UP_AT) {
  checkNoseUpAt(noseUpAt);
  if (typeof value !== 'number' || Number.isNaN(value)) return null;
  const p = noseUpAt === 'down' ? value * 2 - 1 : 1 - value * 2;
  return Math.round(p * 10000) / 10000 || 0;                    // || 0: no -0
}

/** The labels for the top and bottom of the trim wheel's travel: 'down' -> { top: 'NOSE DOWN', bottom: 'NOSE UP' }. */
export function trimLabels(noseUpAt = DEFAULT_TRIM_NOSE_UP_AT) {
  return checkNoseUpAt(noseUpAt) === 'down' ? { top: 'NOSE DOWN', bottom: 'NOSE UP' } : { top: 'NOSE UP', bottom: 'NOSE DOWN' };
}

/**
 * Finds power lever controllers (WebHID chooser: the known board ids or any joystick; Gamepad API fallback).
 * Extra option: trimNoseUpAt ('down' default | 'up'), see above; change it any time with levers.trimNoseUpAt = 'up'.
 * Each controller gets trimNoseUpAt (its own override; reads the library's setting until set), trimPitch(), and a
 * 'trim' event { value, pitch, noseUpAt } after every trim lever event.
 */
export class PowerLevers extends Controllers {
  constructor(o = {}) {
    super({
      ...o, name: 'levers', controls: LEVER_CONTROLS, mapping: o.mapping || DEFAULT_LEVER_MAPPING,
      filters: [...LEVER_FILTERS, ...(o.filters || [])],
      library: `AvioWeave Power Levers ${VERSION}`, storageKey: o.storageKey || LEVER_STORAGE_KEY,
    });
    this._trimNoseUpAt = checkNoseUpAt(o.trimNoseUpAt ?? DEFAULT_TRIM_NOSE_UP_AT);
  }

  get trimNoseUpAt() { return this._trimNoseUpAt; }
  set trimNoseUpAt(at) { this._trimNoseUpAt = checkNoseUpAt(at); }

  _add(d) {
    const lib = this;
    let own = null;
    Object.defineProperty(d, 'trimNoseUpAt', {
      configurable: true, enumerable: true,
      get: () => own ?? lib.trimNoseUpAt,
      set: (at) => { own = at === null ? null : checkNoseUpAt(at); },
    });
    d.trimPitch = () => trimPitch(d.values.trim, d.trimNoseUpAt);
    d.addEventListener('lever', (e) => {
      if (e.detail.control !== 'trim') return;
      const ev = new Event('trim');
      ev.detail = { value: e.detail.value, pitch: trimPitch(e.detail.value, d.trimNoseUpAt), noseUpAt: d.trimNoseUpAt };
      d.dispatchEvent(ev);
    });
    return super._add(d);
  }
}

const axisOf = (m, e) => (typeof e.axis === 'number' ? m.axisOrder[e.axis] : e.axis);

/**
 * n pretend controllers with the real board's description and ids. They start the way a real board was logged
 * (handles pulled back: Rx 83, Ry 78, Rz 80; trim slid up: 0; byte 0 = 0x40, a padding bit set), so the first
 * report is 40 53 00 4e 00 50 00 00 00 00 00. By default each one repeats its report every 4 ms while open, like
 * the real board (opts.chatterMs: 0 turns that off; opts.paddingBytes: {} clears the padding bit). Mock methods: setLever(name, 0..1) moves
 * a lever to that CONTROL value through the default mapping (calibration and flip included), leverValue(name),
 * flaps('up'|'down'|'center') holds button 2 or 4; plus everything from createMockDevices (axis, press ...).
 */
export function createMockLevers(n = 1, opts = {}) {
  const r = OBSERVED_LEVER_RANGES;
  const start = (name, v) => (r[name].min + v * (r[name].max - r[name].min)) / LEVER_LOGICAL_MAX;
  const bus = createMockDevices(n, {
    collections: MOCK_LEVER_COLLECTIONS, productName: 'FlightSimStuff Controller (mock)', vendorId: LEVER_VENDOR_ID, productId: LEVER_PRODUCT_ID,
    startAxes: { Ry: start('throttle', 0), Rx: start('prop', 0), Rz: start('mixture', 0), Slider: start('trim', 0) },   // all pulled back, trim up
    chatterMs: 4, paddingBytes: { 0: 0x40 }, ...opts,
  });
  for (const m of bus.devices) {
    m.setLever = (name, value) => {
      const e = DEFAULT_LEVER_MAPPING[name];
      const v = e.invert ? 1 - value : value;
      m.axis(axisOf(m, e), (e.min + v * (e.max - e.min)) / LEVER_LOGICAL_MAX);
    };
    m.leverValue = (name) => {
      const e = DEFAULT_LEVER_MAPPING[name];
      const raw = Math.round(m.axes[axisOf(m, e)] * LEVER_LOGICAL_MAX);
      const v = Math.min(1, Math.max(0, (raw - e.min) / (e.max - e.min)));
      return e.invert ? 1 - v : v;
    };
    m.flaps = (position) => {
      const { up, down } = DEFAULT_LEVER_MAPPING.flaps;
      if (position !== 'up' && m.pressed.has(up)) m.release(up);
      if (position !== 'down' && m.pressed.has(down)) m.release(down);
      if (position === 'up') m.press(up);
      if (position === 'down') m.press(down);
    };
  }
  return bus;
}
