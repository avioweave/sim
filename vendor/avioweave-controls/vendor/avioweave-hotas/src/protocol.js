// protocol.js - the facts this library is built on: USB ids, the stick's report layout, and the throttle's
// control map. Everything here is either seen on a real unit (marked FACT) or a guess / hint (marked HINT or
// PRETEND). See the README's "Where the facts come from" for the sources.
//
// A HOTAS ("hands on throttle and stick") here is two USB devices that work as a pair:
//   - the STICK, held in the right hand: tilts left/right (X) and forward/back (Y), twists (Rz), has a small thumb
//     stick (Rx, Ry), a hat switch and 17 buttons;
//   - the THROTTLE, held in the left hand: two levers you push forward for more power, dials, a thumb stick, hats,
//     switches, toggles and a mode knob (see THROTTLE_BUTTONS below).

/** USB vendor id shared by both parts. */
export const VENDOR_ID = 0x0738;
/** FACT: the stick's USB product id. */
export const STICK_PRODUCT_ID = 0x2221;
/** FACT: the throttle's USB product id. */
export const THROTTLE_PRODUCT_ID = 0xa221;

// Every HID device describes itself as one or more "collections". The controls (axes and buttons) live in a
// collection on usage page 1 (Generic Desktop) with usage 4 (Joystick). The throttle ALSO has a second, separate
// interface on vendor-defined page 0xFF00 with no controls at all (probably lights and settings): this library never
// picks, opens, reads or writes it.
export const DESKTOP_PAGE = 0x01;
export const JOYSTICK_USAGE = 0x04;
export const VENDOR_PAGE = 0xff00;

/** The two parts, by name. */
export const PARTS = {
  stick: { part: 'stick', productId: STICK_PRODUCT_ID, name: 'stick', confirmed: true },
  throttle: { part: 'throttle', productId: THROTTLE_PRODUCT_ID, name: 'throttle', confirmed: true },
};

export const HAT_DIRECTIONS = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left'];

// ---------------------------------------------------------------- the stick (FACT, from a real unit)
// Input report id 0, 11 bytes (88 bits), least significant bit first (the HID rule):
//   bits  0-15  X      16 bits, 0..65535   stick tilted left / right
//   bits 16-31  Y      16 bits, 0..65535   stick pushed forward / pulled back
//   bits 32-43  Rz     12 bits, 0..4095    stick twisted left / right
//   bits 44-47  hat     4 bits, 1..8 clockwise from up; anything else = centered
//   bits 48-64  buttons 1-17, one bit each
//   bits 65-71  padding (always 0, means nothing)
//   bits 72-79  Rx      8 bits, 0..255     probably the thumb stick left / right (not confirmed)
//   bits 80-87  Ry      8 bits, 0..255     probably the thumb stick up / down (not confirmed)
export const STICK_REPORT_ID = 0;
export const STICK_REPORT_BYTES = 11;
export const STICK_BUTTON_COUNT = 17;
export const STICK_BUTTON_BIT0 = 48;      // button n is bit 47 + n
export const STICK_FIELDS = [
  { name: 'X', usage: 0x30, offset: 0, size: 16, min: 0, max: 65535 },
  { name: 'Y', usage: 0x31, offset: 16, size: 16, min: 0, max: 65535 },
  { name: 'Rz', usage: 0x35, offset: 32, size: 12, min: 0, max: 4095 },
  { name: 'Hat', usage: 0x39, offset: 44, size: 4, min: 1, max: 8 },
  { name: 'Rx', usage: 0x33, offset: 72, size: 8, min: 0, max: 255 },
  { name: 'Ry', usage: 0x34, offset: 80, size: 8, min: 0, max: 255 },
];

/**
 * The stick's named axes and which raw axis each one reads (change with setAxes() if yours differ).
 * roll  = tilt left (-1) / right (+1)         -> ailerons in an airplane
 * pitch = push forward (-1) / pull back (+1)  -> elevator (pull back = nose up)
 * twist = twist left (-1) / right (+1)        -> rudder
 * thumbX, thumbY = the thumb stick (thumbY -1 = pushed up / forward); often used to look around
 */
export const STICK_AXES = { roll: 'X', pitch: 'Y', twist: 'Rz', thumbX: 'Rx', thumbY: 'Ry' };

// The stick's buttons. CONFIRMED on a real stick (control by control): 1 index-finger trigger, 2 silver button A (on
// top, upper right of the hats), 3 silver button B (right side face, level with and right of H1, index finger), 5
// button D (right behind the pinky switch), 6 the pinky switch (a lower lever pulled by the ring finger and pinky), 7-10 hat
// witch hat H1 (pointy), 11-14 hat H2 (below H1), 4 the thumb stick pressed in; the POV hat sits left of H1 / H2;
// the thumb stick comes out of the stalk below them. NOT confirmed: which of 7-10 / 11-14 is up, right, down or left
// (assumed in that order), and buttons 15-17 (their names are the earlier public-chart guesses). `note` says what is still open.
const DIR4 = ['up', 'right', 'down', 'left'];
export const STICK_BUTTONS = [
  { number: 1, id: 'TRIGGER', label: 'trigger (index finger)', group: 'TRIGGER' },
  { number: 2, id: 'A', label: 'A (silver button)', group: 'A' },
  { number: 3, id: 'B', label: 'B (silver button, right side)', group: 'B' },
  { number: 4, id: 'THUMB_PRESS', label: 'thumb stick pressed in', group: 'THUMB' },
  { number: 5, id: 'D', label: 'D', group: 'D' },
  { number: 6, id: 'PINKY_SWITCH', label: 'Pinky switch', group: 'PINKY_SWITCH' },
  ...DIR4.map((d, k) => ({ number: 7 + k, id: `H1_${d.toUpperCase()}`, label: `witch hat H1 ${d}`, group: 'H1', note: 'direction order not confirmed yet' })),
  ...DIR4.map((d, k) => ({ number: 11 + k, id: `H2_${d.toUpperCase()}`, label: `hat H2 ${d}`, group: 'H2', note: 'direction order not confirmed yet' })),
  ...[1, 2, 3].map((k) => ({ number: 14 + k, id: `MODE${k}`, label: `mode ${k}`, group: 'MODE', note: 'not confirmed' })),
];
export const STICK_BUTTON_BY_NUMBER = Object.fromEntries(STICK_BUTTONS.map((b) => [b.number, b]));
export const STICK_BUTTON_BY_ID = Object.fromEntries(STICK_BUTTONS.map((b) => [b.id, b]));
/** The stick's two 4-way hats: direction -> button number (the direction order is not confirmed yet). */
export const STICK_HATS = { H1: { up: 7, right: 8, down: 9, left: 10 }, H2: { up: 11, right: 12, down: 13, left: 14 } };
/** The stick buttons that are still guesses, with their guessed names (kept for older code). */
export const STICK_BUTTON_HINTS = Object.fromEntries(STICK_BUTTONS.filter((b) => b.note === 'not confirmed').map((b) => [b.number, b.label]));

// ---------------------------------------------------------------- the throttle (FACT: control map, seen on a real throttle)
// The throttle has TWO interfaces: a vendor-defined one (page 0xFF00, input report 255, feature reports 1, 8, 9, 11;
// no controls: never picked, opened, read or written) and the joystick interface with the controls. The control map
// below was checked on a real throttle, control by control. Its report (FACT, from the real throttle's description):
//   input report id 0, 13 bytes: bits 0-9 X (left lever), bits 10-19 Y (right lever), bits 20-55 buttons 1-36
//   (button n at bit 19 + n), byte 7 Z (dial F), byte 8 Rx (thumb push/pull), byte 9 Rz (dial G), byte 10 Ry (thumb
//   up/down), byte 11 Slider (RTY4), byte 12 Dial (RTY3). No hat, no padding.
// Note the axis order: Rx comes before Rz, and Rz before Ry. The library never assumes an order: it reads the
// positions from the throttle's own description when it opens and finds each control by its usage name.
export const THROTTLE_REPORT_ID = 0;
export const THROTTLE_REPORT_BYTES = 13;
export const THROTTLE_BUTTON_BIT0 = 20;

/**
 * The throttle's axes by usage name. Levers: forward = small number (about 14 left / 7 right at the forward stop;
 * 0 when held hard forward; 11 / 6-7 after springing back from the stop), back = 1023. Dials: clockwise = 255,
 * counter-clockwise = 0. Thumb stick: rests at 127 / 127; up = Ry 0, down = Ry 255; pushed forward = Rx 255,
 * pulled back = Rx 0.
 */
export const THROTTLE_AXIS_INFO = {
  X: { key: 'left', label: 'left lever', max: 1023, kind: 'lever' },
  Y: { key: 'right', label: 'right lever', max: 1023, kind: 'lever' },
  Z: { key: 'dialF', label: 'dial F (top, right grip)', max: 255, kind: 'dial' },
  Rz: { key: 'dialG', label: 'dial G (bottom, right grip)', max: 255, kind: 'dial' },
  Rx: { key: 'thumbPush', label: 'thumb stick push (+) / pull (-)', max: 255, kind: 'centered' },
  Ry: { key: 'thumbY', label: 'thumb stick up (-) / down (+)', max: 255, kind: 'centered' },
  Dial: { key: 'rty3', label: 'RTY3 (base)', max: 255, kind: 'dial' },
  Slider: { key: 'rty4', label: 'RTY4 (base)', max: 255, kind: 'dial' },
};
/** Which raw axis each named throttle axis reads (change with setAxes()). `power` is worked out from left + right. */
export const THROTTLE_AXES = Object.fromEntries(Object.entries(THROTTLE_AXIS_INFO).map(([axis, i]) => [i.key, axis]));
/**
 * Default throttle calibration by raw axis. Levers are flipped (forward = small raw number = full power) and get a 2%
 * dead zone at each end, so the forward stop (raw 0-20, including the 11 / 7 it springs back to) reads exactly 100%
 * power and the back stop exactly 0%.
 */
export const THROTTLE_DEFAULT_CALIBRATION = {
  X: { invert: true, deadzone: 0.02 },
  Y: { invert: true, deadzone: 0.02 },
};
/** The thumb stick axes are centered (-1..+1); the levers and dials read 0..1. */
export const THROTTLE_CENTERED = ['Rx', 'Ry'];

/** FACT: every throttle button, by number. `group` ties the buttons of one control together. */
export const THROTTLE_BUTTONS = [
  { number: 1, id: 'E', label: 'E (silver button)', group: 'E' },
  { number: 2, id: 'F_PRESS', label: 'dial F pressed', group: 'F' },
  { number: 3, id: 'G_PRESS', label: 'dial G pressed', group: 'G' },
  { number: 4, id: 'I', label: 'trigger I', group: 'I' },
  { number: 5, id: 'H', label: 'trigger H', group: 'H' },
  ...[1, 2, 3, 4, 5, 6].map((k) => ({ number: 5 + k, id: `SW${k}`, label: `SW${k}`, group: `SW${k}` })),
  ...[1, 2, 3, 4].flatMap((k) => [
    { number: 10 + k * 2, id: `TGL${k}_UP`, label: `TGL${k} up`, group: `TGL${k}` },
    { number: 11 + k * 2, id: `TGL${k}_DOWN`, label: `TGL${k} down`, group: `TGL${k}` },
  ]),
  ...['up', 'push', 'down', 'pull'].map((d, k) => ({ number: 20 + k, id: `H3_${d.toUpperCase()}`, label: `hat H3 ${d}`, group: 'H3' })),
  ...['up', 'push', 'down', 'pull'].map((d, k) => ({ number: 24 + k, id: `H4_${d.toUpperCase()}`, label: `hat H4 ${d}`, group: 'H4' })),
  { number: 28, id: 'K1_UP', label: 'rocker K1 up', group: 'K1' },
  { number: 29, id: 'K1_DOWN', label: 'rocker K1 down', group: 'K1' },
  { number: 30, id: 'KNOB_FORWARD', label: 'left lever knob forward', group: 'KNOB' },
  { number: 31, id: 'KNOB_BACK', label: 'left lever knob backward', group: 'KNOB' },
  { number: 32, id: 'THUMB_PRESS', label: 'thumb stick pressed down', group: 'THUMB' },
  { number: 33, id: 'SLD', label: 'SLD slide switch right (on)', group: 'SLD' },   // label as best read: the print is hard to read
  { number: 34, id: 'MODE_M1', label: 'mode M1', group: 'MODE' },
  { number: 35, id: 'MODE_M2', label: 'mode M2', group: 'MODE' },
  { number: 36, id: 'MODE_S1', label: 'mode S1', group: 'MODE' },
];
export const THROTTLE_BUTTON_COUNT = 36;
export const THROTTLE_BUTTON_BY_NUMBER = Object.fromEntries(THROTTLE_BUTTONS.map((b) => [b.number, b]));
export const THROTTLE_BUTTON_BY_ID = Object.fromEntries(THROTTLE_BUTTONS.map((b) => [b.id, b]));
/** The four-way silver hats: direction -> button number. */
export const DEFAULT_SETTLE_MS = 20;        // a button change must last this long to count (glitch filter)
export const THROTTLE_HATS = { H3: { up: 20, push: 21, down: 22, pull: 23 }, H4: { up: 24, push: 25, down: 26, pull: 27 } };

/**
 * Button pairs that can't both be pressed: the two ends of one switch, or opposite directions of one hat. A report
 * showing both is not real input (see HotasPart's glitch filter). [a, b, what].
 */
export const IMPOSSIBLE_PAIRS = {
  stick: [[7, 9, 'H1 up + down'], [8, 10, 'H1 right + left'], [11, 13, 'H2 up + down'], [12, 14, 'H2 right + left']],
  throttle: [
    [6, 7, 'SW1 + SW2'], [8, 9, 'SW3 + SW4'], [10, 11, 'SW5 + SW6'],
    [12, 13, 'TGL1 up + down'], [14, 15, 'TGL2 up + down'], [16, 17, 'TGL3 up + down'], [18, 19, 'TGL4 up + down'],
    [20, 22, 'H3 up + down'], [21, 23, 'H3 push + pull'], [24, 26, 'H4 up + down'], [25, 27, 'H4 push + pull'],
    [28, 29, 'K1 up + down'], [30, 31, 'knob forward + back'],
  ],
};
export const MODE_POSITIONS = ['M1', 'M2', 'S1'];
export const MODE_BUTTON = { M1: 34, M2: 35, S1: 36 };
export const SLD_BUTTON = 33;

/** Bytes as lowercase hex pairs, "0a ff 00". */
export const toHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
/** A USB id as four uppercase hex digits. */
export const hex4 = (n) => ((n ?? 0) >>> 0).toString(16).padStart(4, '0').toUpperCase();
