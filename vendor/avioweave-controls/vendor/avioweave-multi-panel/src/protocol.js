// protocol.js - what the multi panel (USB id 06A3:0D06, sold as the Logitech G Flight Multi Panel, formerly
// Saitek Pro Flight Multi Panel) sends and expects. Pure functions only, no browser APIs, so tests can run in Node.
//
// The whole panel is ONE plain USB HID device (no vendor interface, unlike the instrument panel), so WebHID does
// everything:
//   - input reports (3 bytes): every switch, button and knob as bits                        panel -> computer
//   - a feature report (12 bytes): the ten display digits plus one byte of button lights     computer -> panel
// The panel itself knows nothing about autopilots: it reports bits and shows the digits and lights it is sent.
//
// Reimplemented from documented behavior (no code copied); sources, all read on 2026-12-25 (details in README):
//   - bjanders "fpanels" (github.com/bjanders/fpanels, MIT): README tables for the input bits, the digit codes,
//     the LED bits and the SET_REPORT (feature, report id 0) used for the display.
//   - Joseph D Poirier "saitek-plugin-xplane" (github.com/saitek-xplane/saitek-plugin-xplane, BSD-3-Clause):
//     panel_info.txt (same input bits, 13-byte feature buffer = report id 0 + 12 bytes, minus sign 0x0E).
//   - agentkyo "SaitekBridge-MSFS2024" (github.com/agentkyo/SaitekBridge-MSFS2024, MIT): docs/PROTOCOL.md
//     (same layout, "verified on real hardware" by its author, blank 0x0F, minus 0x0E).

export const VENDOR_ID = 0x06a3;
export const PRODUCT_ID = 0x0d06;
export const DIGITS = 5;                 // each of the two display rows has five 7-segment digits
export const REPORT_BYTES = 12;          // feature report payload: 5 + 5 digits, 1 LED byte, 1 spare byte

// ---------------------------------------------------------------- inputs (panel -> computer)
// [byte, bit mask] of every control in the 3-byte input report. All three sources agree on these, except the
// two pitch trim bits (see TRIM_* below).
export const INPUTS = {
  MODE_ALT: [0, 0x01], MODE_VS: [0, 0x02], MODE_IAS: [0, 0x04], MODE_HDG: [0, 0x08], MODE_CRS: [0, 0x10],
  KNOB_CW: [0, 0x20], KNOB_CCW: [0, 0x40],            // one pulse per click of the knob
  AP: [0, 0x80],
  HDG: [1, 0x01], NAV: [1, 0x02], IAS: [1, 0x04], ALT: [1, 0x08], VS: [1, 0x10], APR: [1, 0x20], REV: [1, 0x40],
  AUTO_THROTTLE: [1, 0x80],                           // set while the switch is on ARM
  FLAPS_UP: [2, 0x01], FLAPS_DOWN: [2, 0x02],         // set while the spring-loaded lever is held there
  // fpanels and SaitekBridge: 0x04 = nose down, 0x08 = nose up. saitek-plugin-xplane lists it both ways in two
  // tables of the same file, so we follow the two that agree. Swap with { reverseTrim: true } if yours is opposite.
  TRIM_DOWN: [2, 0x04], TRIM_UP: [2, 0x08],
};
export const MODES = ['ALT', 'VS', 'IAS', 'HDG', 'CRS'];                    // the five-position selector, left to right
export const BUTTONS = ['AP', 'HDG', 'NAV', 'IAS', 'ALT', 'VS', 'APR', 'REV'];

const isSet = (u8, [byte, mask]) => !!(u8[byte] & mask);

// Turn one input report into plain values. Pulses (knob, trim) are included as they arrived; panel.js turns them
// into +1 / -1 steps by looking for the moment a pulse bit appears.
export function decodeInput(bytes) {
  const u8 = toBytes(bytes);
  const buttons = {};
  for (const b of BUTTONS) buttons[b] = isSet(u8, INPUTS[b]);
  const modes = MODES.filter((m) => isSet(u8, INPUTS['MODE_' + m]));
  const up = isSet(u8, INPUTS.FLAPS_UP), down = isSet(u8, INPUTS.FLAPS_DOWN);
  return {
    mode: modes.length === 1 ? modes[0] : null,       // null while the selector sits between two positions
    buttons,
    autoThrottle: isSet(u8, INPUTS.AUTO_THROTTLE),
    flaps: up ? 'up' : down ? 'down' : 'center',
    knobCW: isSet(u8, INPUTS.KNOB_CW), knobCCW: isSet(u8, INPUTS.KNOB_CCW),
    trimUp: isSet(u8, INPUTS.TRIM_UP), trimDown: isSet(u8, INPUTS.TRIM_DOWN),
  };
}

// The 3 report bytes as one number (byte 0 lowest), handy for logs and for comparing two reports.
export function inputValue(bytes) {
  const u8 = toBytes(bytes);
  return (u8[0] | 0) | ((u8[1] | 0) << 8) | ((u8[2] | 0) << 16);
}

// ---------------------------------------------------------------- display and lights (computer -> panel)
// One byte per digit. 0-9 show that digit; 0x0F is blank (fpanels, SaitekBridge; any value from 0x0A up blanks a
// digit per fpanels and saitek-plugin-xplane). The minus sign is 0x0E in saitek-plugin-xplane and SaitekBridge;
// fpanels uses 0xDE (both end in E). The minus only shows on the bottom row (fpanels; seen on the real panel:
// 0x0E on the top row stays blank), so buildReport refuses a '-' on the top row.
export const BLANK = 0x0f;
export const MINUS = 0x0e;

// LED bits of the button lights (byte 11 of the report); all three sources agree.
export const LEDS = { AP: 0x01, HDG: 0x02, NAV: 0x04, IAS: 0x08, ALT: 0x10, VS: 0x20, APR: 0x40, REV: 0x80 };

// A number or text -> five digit codes, lined up on the right like a calculator.
//   12      -> '   12'      -120 -> ' -120'      '0 5' -> '  0 5'      null / '' -> blank
// Allowed characters: 0-9, space and '-'. Numbers are rounded. Too long is an error rather than a silent cut,
// so a wrong value is never shown.
export function encodeRow(value) {
  let text = value === null || value === undefined ? '' : typeof value === 'number' ? String(Math.round(value)) : String(value);
  if (text === '-0') text = '0';
  if (text.length > DIGITS) throw new RangeError(`"${text}" does not fit in ${DIGITS} digits`);
  const out = new Uint8Array(DIGITS).fill(BLANK);
  const start = DIGITS - text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c >= '0' && c <= '9') out[start + i] = c.charCodeAt(0) - 48;
    else if (c === '-') out[start + i] = MINUS;
    else if (c === ' ') out[start + i] = BLANK;
    else throw new RangeError(`the display can't show "${c}" (only 0-9, space and -)`);
  }
  return out;
}

// Build the 12-byte feature report: top row, bottom row, LED byte, spare byte.
// leds: { AP: true, VS: false, ... } (missing = off). The spare (12th) byte: fpanels notes the Windows software
// sends 0xFF there with no visible effect; saitek-plugin-xplane and SaitekBridge send 0. We send 0.
export function buildReport(top, bottom, leds = {}) {
  const r = new Uint8Array(REPORT_BYTES);
  const topCodes = encodeRow(top);
  if (topCodes.includes(MINUS)) throw new RangeError(`the top row can't show a minus (only the bottom row can): "${top}"`);
  r.set(topCodes, 0);
  r.set(encodeRow(bottom), DIGITS);
  let bits = 0;
  for (const [name, bit] of Object.entries(LEDS)) if (leds[name]) bits |= bit;
  r[10] = bits;
  return r;
}

// The reverse of buildReport, for page mirrors and the mock panel: what a report would light up.
export function decodeReport(bytes) {
  const u8 = toBytes(bytes);
  // Seen on the real panel (Dec 2026): a digit byte shows its low nibble, so 0x13 shows 3 just like 0x03.
  // What the high nibble does, if anything, isn't known yet. The letter cells don't react to the digit bytes.
  // The minus follows the same low-nibble rule, but only on the bottom row: there 0x0E, 0x1E, 0x2E ... all show a
  // dash; on the top row any byte ending in E shows blank (both seen on the real panel).
  const row = (from, minusOk) => Array.from(u8.slice(from, from + DIGITS), (b) => { const n = b & 0x0f; return n <= 9 ? String(n) : minusOk && n === 0x0e ? '-' : ' '; }).join('');
  const leds = {};
  for (const [name, bit] of Object.entries(LEDS)) leds[name] = !!(u8[10] & bit);
  return { top: row(0, false), bottom: row(DIGITS, true), leds };
}

export function toHex(bytes) { return Array.from(toBytes(bytes), (b) => b.toString(16).padStart(2, '0')).join(' '); }

function toBytes(b) {
  if (b instanceof Uint8Array) return b;
  if (b instanceof DataView) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  return new Uint8Array(b);
}
