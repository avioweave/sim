// protocol.js - what the radio panel (USB id 06A3:0D05, sold as the Logitech G Flight Radio Panel, formerly
// Saitek Pro Flight Radio Panel) sends and expects. Pure functions only, no browser APIs, so tests run in Node.
//
// The panel has two identical halves stacked on top of each other ("top" and "bottom" row). Each half has a
// seven-position mode selector, a two-ring (concentric) tuning knob, an ACT/STBY button and two 5-digit windows:
// "active" on the left and "standby" on the right.
//
// The whole panel is ONE plain USB HID device, so WebHID does everything:
//   - input reports (3 bytes): both selectors, both buttons and the four knob rings as bits     panel -> computer
//   - a feature report (22 bytes): the 20 display digits (+ 2 unused bytes)                      computer -> panel
// The panel itself knows nothing about radios: it reports bits and shows the digits it is sent.
//
// Reimplemented from documented behavior (no code copied); sources, all read on 2026-12-27 (details in README):
//   - bjanders "fpanels" (github.com/bjanders/fpanels, MIT): README.adoc, radio panel section (input bits,
//     22-byte display message, digit codes incl. decimal point 0xD_ and dash 0xE_).
//   - Joseph D Poirier "saitek-plugin-xplane" (github.com/saitek-xplane/saitek-plugin-xplane, BSD-3-Clause):
//     panel_info.txt, Radio Panel section (same input bits, window order, 0xD0 decimal point, last 2 bytes).
//   - agentkyo "SaitekBridge-MSFS2024" (github.com/agentkyo/SaitekBridge-MSFS2024, MIT): docs/PROTOCOL.md
//     (same layout, "verified on real hardware" by its author, blank 0x0F, example 118.25 = 01 01 D8 02 05).

export const VENDOR_ID = 0x06a3;
export const PRODUCT_ID = 0x0d05;       // Logitech's own spec page also lists VID_06A3&PID_0D05
export const DIGITS = 5;                // every window has five 7-segment digits
export const REPORT_BYTES = 22;         // feature report payload: 4 windows x 5 digits + 2 unused bytes
export const ROWS = ['top', 'bottom'];
// The seven selector positions, in the order the panel numbers its bits (and the order printed on the panel).
export const MODES = ['COM1', 'COM2', 'NAV1', 'NAV2', 'ADF', 'DME', 'XPDR'];
// The four windows, in the order their digits travel in the feature report.
export const WINDOWS = ['topActive', 'topStandby', 'bottomActive', 'bottomStandby'];

// ---------------------------------------------------------------- inputs (panel -> computer)
// [byte, bit mask] of every control in the 3-byte input report. All three sources agree on every bit.
// "Inner" is the small knob on top (fine tuning), "outer" the big ring around it (coarse tuning).
export const INPUTS = {
  TOP_COM1: [0, 0x01], TOP_COM2: [0, 0x02], TOP_NAV1: [0, 0x04], TOP_NAV2: [0, 0x08],
  TOP_ADF: [0, 0x10], TOP_DME: [0, 0x20], TOP_XPDR: [0, 0x40],
  BOTTOM_COM1: [0, 0x80], BOTTOM_COM2: [1, 0x01], BOTTOM_NAV1: [1, 0x02], BOTTOM_NAV2: [1, 0x04],
  BOTTOM_ADF: [1, 0x08], BOTTOM_DME: [1, 0x10], BOTTOM_XPDR: [1, 0x20],
  TOP_SWAP: [1, 0x40], BOTTOM_SWAP: [1, 0x80],          // ACT/STBY buttons: set while held down
  TOP_INNER_CW: [2, 0x01], TOP_INNER_CCW: [2, 0x02], TOP_OUTER_CW: [2, 0x04], TOP_OUTER_CCW: [2, 0x08],
  BOTTOM_INNER_CW: [2, 0x10], BOTTOM_INNER_CCW: [2, 0x20], BOTTOM_OUTER_CW: [2, 0x40], BOTTOM_OUTER_CCW: [2, 0x80],
};

const isSet = (u8, [byte, mask]) => !!(u8[byte] & mask);

// Turn one input report into plain values, one object per row:
//   { top: { mode: 'COM1', swap: false, innerCW, innerCCW, outerCW, outerCCW }, bottom: { ... } }
// Knob bits are included as they arrived; panel.js turns them into +1 / -1 steps.
export function decodeInput(bytes) {
  const u8 = toBytes(bytes);
  const out = {};
  for (const row of ROWS) {
    const R = row.toUpperCase();
    const modes = MODES.filter((m) => isSet(u8, INPUTS[`${R}_${m}`]));
    out[row] = {
      mode: modes.length === 1 ? modes[0] : null,       // null while the selector sits between two positions
      swap: isSet(u8, INPUTS[`${R}_SWAP`]),
      innerCW: isSet(u8, INPUTS[`${R}_INNER_CW`]), innerCCW: isSet(u8, INPUTS[`${R}_INNER_CCW`]),
      outerCW: isSet(u8, INPUTS[`${R}_OUTER_CW`]), outerCCW: isSet(u8, INPUTS[`${R}_OUTER_CCW`]),
    };
  }
  return out;
}

// The 3 report bytes as one number (byte 0 lowest), handy for logs and for comparing two reports.
export function inputValue(bytes) {
  const u8 = toBytes(bytes);
  return (u8[0] | 0) | ((u8[1] | 0) << 8) | ((u8[2] | 0) << 16);
}

// ---------------------------------------------------------------- display (computer -> panel)
// One byte per digit:
//   0x00-0x09   that digit                                        (all three sources)
//   0x0F        blank                                             (fpanels, SaitekBridge; saitek-plugin-xplane
//                                                                   uses 0xFF: any non-digit value blanks it)
//   0xD0 | n    digit n with the decimal point after it lit       (all three sources)
//   0xE0-0xEF   a dash / minus sign                               (fpanels: "1110xxxx"; seen on a real panel, all windows)
// Seen on a real panel (Display lab, top active window, bytes 13 D3 E0 FF showed "33.-" and a blank): with any other
// high hex digit (seen with 0x1_) only the low hex digit counts, so 0x13 shows 3; a low hex digit above 9 is blank.
export const BLANK = 0x0f;
export const DOT = 0xd0;
export const DASH = 0xe0;

// Text -> five digit codes, lined up on the right like a calculator. A '.' lights the decimal point of the digit
// before it, so it takes no digit of its own:
//   '118.02' -> 01 01 D8 00 02       '362' -> 0F 0F 03 06 02       '' / null -> five blanks
// Allowed: 0-9, space, '-' and a '.' right after a digit. Numbers are turned into text as they are (format them
// yourself, e.g. (118.025).toFixed(2)). Too long is an error rather than a silent cut, so a wrong value never shows.
export function encodeWindow(value) {
  const text = value === null || value === undefined ? '' : String(value);
  const cells = [];
  for (const c of text) {
    if (c >= '0' && c <= '9') cells.push(c.charCodeAt(0) - 48);
    else if (c === ' ') cells.push(BLANK);
    else if (c === '-') cells.push(DASH);
    else if (c === '.') {
      const last = cells.length - 1;
      if (last < 0 || cells[last] > 9) throw new RangeError(`"${text}": a decimal point must follow a digit`);
      cells[last] |= DOT;
    } else throw new RangeError(`the display can't show "${c}" (only 0-9, space, - and .)`);
  }
  if (cells.length > DIGITS) throw new RangeError(`"${text}" does not fit in ${DIGITS} digits`);
  const out = new Uint8Array(DIGITS).fill(BLANK);
  out.set(cells, DIGITS - cells.length);
  return out;
}

// Five digit codes -> text, the reverse of encodeWindow (blanks stay as spaces): 01 01 D8 00 02 -> '118.02'
export function decodeWindow(bytes) {
  let s = '';
  for (const b of toBytes(bytes)) {
    const hi = b & 0xf0, lo = b & 0x0f;
    if (hi === DASH) s += '-';
    else if (lo > 9) s += ' ';
    else s += String(lo) + (hi === DOT ? '.' : '');
  }
  return s;
}

// Build the 22-byte feature report from { topActive, topStandby, bottomActive, bottomStandby } (missing = blank).
// The last two bytes: fpanels and SaitekBridge send 0 (fpanels: needed on Windows "for it to work");
// saitek-plugin-xplane lists 0xFF 0xFF. We send 0.
export function buildReport(windows = {}) {
  const r = new Uint8Array(REPORT_BYTES);
  WINDOWS.forEach((name, i) => r.set(encodeWindow(windows[name]), i * DIGITS));
  return r;
}

// The reverse of buildReport, for page mirrors and the mock panel: what each window would show.
export function decodeReport(bytes) {
  const u8 = toBytes(bytes);
  const out = {};
  WINDOWS.forEach((name, i) => { out[name] = decodeWindow(u8.slice(i * DIGITS, i * DIGITS + DIGITS)); });
  return out;
}

export function toHex(bytes) { return Array.from(toBytes(bytes), (b) => b.toString(16).padStart(2, '0')).join(' '); }

function toBytes(b) {
  if (b instanceof Uint8Array) return b;
  if (b instanceof DataView) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  return new Uint8Array(b);
}
