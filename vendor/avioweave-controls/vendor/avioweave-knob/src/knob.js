// knob.js - the knob controller: its controls, the starting mapping guess, and a Knobs class ready to use.
//
// Two knobs stacked on the same center: a smaller top knob ('inner') that also pushes in as the button, and a larger
// knob under it ('outer'). Each turns in clicks (detents) with no end stop. 'inner'/'outer' are only labels for
// top/bottom; nothing here assumes how the inside is built.
//
// The starting mapping is a GUESS (no public source gives this device's HID layout): many hobby knob boxes report
// each click as a short press of a button, one button per direction. Click Teach in the demo, or call
// knob.teach('inner'), to learn the real one; then paste the demo's Copy report back so the default can be fixed.
import { Controllers } from './controllers.js';
import { createMockDevices } from './mock.js';
import { VERSION } from './index.js';

export const KNOB_CONTROLS = [
  { name: 'inner', kind: 'turn', label: 'the top (smaller) knob' },
  { name: 'outer', kind: 'turn', label: 'the bottom (larger) knob' },
  { name: 'push', kind: 'button', label: 'the knob push (press the top knob in)' },
];

export const DEFAULT_KNOB_MAPPING = {
  inner: { type: 'buttons', cw: 1, ccw: 2 },
  outer: { type: 'buttons', cw: 3, ccw: 4 },
  push: { type: 'button', button: 5 },
};

// The published USB id of the knob this was written for (see README: public sources say that unit is a
// vendor-specific USB device, not HID, in which case WebHID never lists it). Kept in the chooser filter so a unit
// that does show up as HID under that id is listed too.
export const KNOB_USB_IDS = [{ vendorId: 0x16d0, productId: 0x0e8a }];
// where Knobs remembers the devices picked on its chooser (see Controllers: shared origin)
export const KNOB_STORAGE_KEY = 'avioweave-knob:picked';

// A MADE-UP descriptor for the pretend knob: one report (id 1) with 8 one-bit buttons, inside a Game Pad
// collection. Replace it with the real one once the lab's "Ask the device" has been run on the real knob.
const u = (pageId, id) => ((pageId << 16) | id) >>> 0;
export const MOCK_KNOB_COLLECTIONS = [{
  usagePage: 0x01, usage: 0x05, type: 1, children: [], outputReports: [], featureReports: [],
  inputReports: [{ reportId: 1, items: [
    { isRange: true, usageMinimum: u(0x09, 1), usageMaximum: u(0x09, 8), usages: [], reportSize: 1, reportCount: 8, logicalMinimum: 0, logicalMaximum: 1 },
  ] }],
}];

/** Finds knobs (WebHID chooser for any game controller, plus the Gamepad API fallback). See Controllers. */
export class Knobs extends Controllers {
  constructor(o = {}) {
    super({
      ...o, name: 'knob', controls: KNOB_CONTROLS, mapping: o.mapping || DEFAULT_KNOB_MAPPING,
      filters: [...KNOB_USB_IDS, ...(o.filters || [])], library: `AvioWeave Knob ${VERSION}`, storageKey: o.storageKey || KNOB_STORAGE_KEY,
    });
  }
}

/** n pretend knobs (made-up descriptor above). Mock methods: turn(knob, steps) ('inner' = top, 'outer' = bottom), push(), let go: release(5). */
export function createMockKnobs(n = 1, opts = {}) {
  const bus = createMockDevices(n, { collections: MOCK_KNOB_COLLECTIONS, productName: 'Knob (mock)', ...opts });
  for (const m of bus.devices) {
    // steps > 0 = clockwise; each click = one report with the button down, one with it up (default mapping)
    m.turn = (knob, steps = 1) => {
      const map = DEFAULT_KNOB_MAPPING[knob];
      for (let i = 0; i < Math.abs(steps); i++) m.click(steps > 0 ? map.cw : map.ccw);
    };
    m.push = (down = true) => m.hold(DEFAULT_KNOB_MAPPING.push.button, down);
  }
  return bus;
}
