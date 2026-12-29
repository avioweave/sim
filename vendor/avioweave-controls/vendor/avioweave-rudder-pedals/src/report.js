// report.js - the pedals' input report, bit for bit.
//
// The pedals send one tiny message (an "input report") every time something moves: 3 bytes = 24 bits. The USB
// description the pedals give the computer (read from a real unit, see README) packs three numbers into those bits,
// least significant bit first ("little-endian bit packing"):
//
//   bits  0-6   X    7 bits, 0..127    left toe brake: 0 released .. 127 pressed
//   bits  7-13  Y    7 bits, 0..127    right toe brake: 0 released .. 127 pressed
//   bits 14-22  Rz   9 bits, 0..511    rudder: 0 left pedal forward, 256 center, 511 right
//   bit  23          padding (always ignored)
//   (What each field does was seen on real pedals, model J-U0005, macOS + Chrome.)
//
// Read the three bytes as one 24-bit number, byte 0 lowest: n = byte0 + byte1 * 256 + byte2 * 65536. Then
// X = n & 127, Y = (n >> 7) & 127, Rz = (n >> 14) & 511. Fields cross byte borders: Y starts in byte 0 (its lowest
// bit is byte 0's top bit) and Rz starts in byte 1. Pure functions: no browser, no device.

/** Bytes in one input report (report id 0, so WebHID hands over exactly these 3 bytes). */
export const REPORT_BYTES = 3;

/** The three fields, in report order: raw key, HID usage name and id, first bit, size in bits, largest value. */
export const FIELDS = [
  { key: 'x', usage: 'X', usageId: 0x00010030, bit: 0, size: 7, max: 127 },
  { key: 'y', usage: 'Y', usageId: 0x00010031, bit: 7, size: 7, max: 127 },
  { key: 'rz', usage: 'Rz', usageId: 0x00010035, bit: 14, size: 9, max: 511 },
];

/** The last bit (byte 2, bit 7) is padding: a filler bit that carries no data. */
export const PADDING_BIT = 23;

/** Largest raw values: RAW_MAX.x === 127, RAW_MAX.rz === 511. */
export const RAW_MAX = Object.fromEntries(FIELDS.map((f) => [f.key, f.max]));

/** Any byte container (DataView, Uint8Array, ArrayBuffer, plain array) -> a plain array of byte values. */
export function bytesOf(data) {
  if (data instanceof DataView) return Array.from({ length: data.byteLength }, (_, i) => data.getUint8(i));
  if (data instanceof ArrayBuffer) return [...new Uint8Array(data)];
  if (ArrayBuffer.isView(data)) return [...new Uint8Array(data.buffer, data.byteOffset, data.byteLength)];
  if (Array.isArray(data)) return data.map((b) => b & 0xff);
  throw new TypeError('Expected the report bytes (DataView, Uint8Array, ArrayBuffer or array).');
}

/**
 * The report's 3 bytes -> { x, y, rz } raw numbers (x, y 0..127; rz 0..511). Extra bytes are ignored; fewer than 3
 * throw, because a short report means a different device or a different layout.
 */
export function unpackReport(data) {
  const b = bytesOf(data);
  if (b.length < REPORT_BYTES) throw new RangeError(`A pedals report has ${REPORT_BYTES} bytes; this one has ${b.length}.`);
  const n = b[0] | (b[1] << 8) | (b[2] << 16);
  return { x: n & 0x7f, y: (n >> 7) & 0x7f, rz: (n >> 14) & 0x1ff };
}

/**
 * { x, y, rz } raw numbers -> the 3 report bytes (a Uint8Array). The mock pedals and the tests use it. Each value
 * must be a whole number in its field's range; padding (0 or 1) sets the unused top bit, which unpackReport ignores.
 */
export function packReport({ x = 0, y = 0, rz = 256 } = {}, padding = 0) {
  const raw = { x, y, rz };
  for (const f of FIELDS) {
    const v = raw[f.key];
    if (!Number.isInteger(v) || v < 0 || v > f.max) throw new RangeError(`${f.usage} must be a whole number 0..${f.max}, not ${v}.`);
  }
  const n = (x | (y << 7) | (rz << 14) | ((padding ? 1 : 0) << PADDING_BIT)) >>> 0;
  return new Uint8Array([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff]);
}

/** Bytes as hex: [0, 0, 64] -> '00 00 40'. */
export const toHex = (data) => bytesOf(data).map((b) => b.toString(16).padStart(2, '0')).join(' ');

/** Raw numbers as one short line: 'X 0 Y 0 Rz 256'. */
export const rawText = (raw) => FIELDS.map((f) => `${f.usage} ${raw?.[f.key] ?? '?'}`).join(' ');
