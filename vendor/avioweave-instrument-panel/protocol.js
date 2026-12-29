// Wire protocol of the flight instrument panel with USB id 06A3:A2AE (sold as the Logitech G Flight Instrument Panel,
// formerly Saitek Pro Flight Instrument Panel). Pure functions only, no browser APIs.
//
// The panel is a composite USB device:
//   - a HID interface (class 3): one interrupt IN endpoint with 2-byte button/knob reports  -> WebHID
//   - a vendor-specific interface (class 0xFF): bulk OUT for commands + images, bulk IN for replies -> WebUSB
// Every command is a 44-byte header of eleven big-endian uint32 words; an image follows its header as raw pixels.
//
// Reimplemented here from the documented behavior (no code copied); sources, all read on 2026-12-25:
//   - EasyNetDev "Saitek-FIP" (github.com/EasyNetDev/Saitek-FIP README + gitlab.com/EasyNetDev/Saitek-FIP, Apache-2.0):
//     USB captures of DirectOutputService (init 0x0a, image 0x06 + 230400 bytes, LED 0x18 with index 1-8, clear 0x13),
//     24-bit BGR bottom-up rows (BMP pixel layout), ~200 ms between images from the Windows software.
//   - leenr "directoutput-libusb" (github.com/leenr/directoutput-libusb, MIT): header field layout, request ids,
//     HID interface + vendor interface split, 2-byte big-endian button bitmask.
// Field names follow leenr's layout; the captures show word 1 = 1 for every command after init.

export const VENDOR_ID = 0x06a3;
export const PRODUCT_ID = 0xa2ae;
export const W = 320, H = 240;
export const IMAGE_BYTES = W * H * 3;        // 230400 = 0x38400
export const HEADER_BYTES = 44;

export const REQ = { SET_IMAGE: 0x06, INIT: 0x0a, CLEAR_IMAGE: 0x13, SET_LED: 0x18 };

// LED indices (DirectOutput numbering seen in the captures): 1-6 = soft buttons S1-S6, 7/8 = page up/down arrows
export const LED_UP = 7, LED_DOWN = 8;

const WORDS = ['session', 'page', 'dataSize', 'headerError', 'headerInfo', 'request', 'param1', 'param2', 'param3', 'requestError', 'requestInfo'];

// Build a 44-byte command header. `session` is word 0 in leenr's naming; the captured traffic carries 1 in word 1
// ("page") for every command after the init request, so that is the default.
export function header(request, o = {}) {
  const buf = new Uint8Array(HEADER_BYTES);
  const dv = new DataView(buf.buffer);
  const f = { session: 0, page: request === REQ.INIT ? 0 : 1, dataSize: 0, headerError: 0, headerInfo: 0, request, param1: 0, param2: 0, param3: 0, requestError: 0, requestInfo: 0, ...o };
  WORDS.forEach((k, i) => dv.setUint32(i * 4, f[k] >>> 0, false));
  return buf;
}

export function parseHeader(bytes) {
  const u8 = bytes instanceof DataView ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes.buffer || bytes, bytes.byteOffset || 0);
  if (u8.length < HEADER_BYTES) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, HEADER_BYTES);
  const o = {};
  WORDS.forEach((k, i) => { o[k] = dv.getUint32(i * 4, false); });
  return o;
}

export const initCmd = () => header(REQ.INIT);
export const clearCmd = () => header(REQ.CLEAR_IMAGE);
export const imageCmd = () => header(REQ.SET_IMAGE, { dataSize: IMAGE_BYTES });
export const ledCmd = (index, on) => header(REQ.SET_LED, { param2: index, param3: on ? 1 : 0 });

export function toHex(u8) { return Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join(''); }

// Canvas RGBA (top-down rows) -> panel pixels: 3 bytes per pixel, BGR, rows bottom-up (the BMP pixel array layout).
// opts.flip = false keeps rows top-down; opts.rgb = true keeps R,G,B order (both only for a panel that shows the
// test pattern upside down or with red/blue swapped).
export function rgbaToPanel(rgba, out = new Uint8Array(IMAGE_BYTES), opts = {}) {
  const flip = opts.flip !== false, rgb = !!opts.rgb;
  for (let y = 0; y < H; y++) {
    const dy = flip ? H - 1 - y : y;
    let s = y * W * 4, d = dy * W * 3;
    for (let x = 0; x < W; x++, s += 4, d += 3) {
      const r = rgba[s], g = rgba[s + 1], b = rgba[s + 2];
      if (rgb) { out[d] = r; out[d + 1] = g; out[d + 2] = b; } else { out[d] = b; out[d + 1] = g; out[d + 2] = r; }
    }
  }
  return out;
}

// ---------------------------------------------------------------- buttons and knobs (HID input report)
// 16-bit big-endian bitmask (byte 0 = high byte). Names after leenr's table; the knob bits pulse once per detent.
export const BITS = {
  S1: 0x0100, S2: 0x0200, S3: 0x0400, S4: 0x0800, S5: 0x1000, S6: 0x2000,
  LEFT_CCW: 0x4000, LEFT_CW: 0x8000,
  UP: 0x0001, DOWN: 0x0002,
  RIGHT_CCW: 0x0004, RIGHT_CW: 0x0008,
};
export const LABELS = {
  S1: 'S1 button', S2: 'S2 button', S3: 'S3 button', S4: 'S4 button', S5: 'S5 button', S6: 'S6 button',
  LEFT_CCW: 'Left knob ↺', LEFT_CW: 'Left knob ↻', RIGHT_CCW: 'Right knob ↺', RIGHT_CW: 'Right knob ↻',
  UP: 'Up (page)', DOWN: 'Down (page)',
};

export function reportMask(bytes) {
  const u8 = bytes instanceof DataView ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
  if (u8.length < 2) return u8.length ? u8[0] << 8 : 0;
  return (u8[0] << 8) | u8[1];
}

// Rising edges between two masks -> list of control names (a held button reports once; each knob pulse once).
// reverse = true swaps CW/CCW for panels whose encoders report backwards.
export function decodeEdges(prev, mask, reverse = false) {
  const out = [];
  const rising = mask & ~prev;
  for (const [name, bit] of Object.entries(BITS)) {
    if (!(rising & bit)) continue;
    let n = name;
    if (reverse && /_C?CW$/.test(n)) n = n.endsWith('_CCW') ? n.replace('_CCW', '_CW') : n.replace('_CW', '_CCW');
    out.push(n);
  }
  return out;
}
