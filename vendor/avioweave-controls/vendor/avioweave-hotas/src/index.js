// AvioWeave HOTAS (avioweave-hotas), part of the AvioWeave family of browser-based flight simulator peripherals:
// read a two-part hands-on-throttle-and-stick set (a flight stick and a twin throttle) from a web page: the stick's
// tilt, twist, thumb stick, hat and 17 buttons; the throttle's two levers, dials, thumb stick and 36 buttons. WebHID, with a Gamepad API
// fallback. Read-only: nothing is ever sent to either part. No dependencies, no build step.
// The throttle's controls were seen on a real throttle; their bit positions are read from its description at open.
export const VERSION = '0.1.5';
export { Hotas, FILTERS, partOf, isHotasDevice, WrongDeviceError, wrongDeviceMessage } from './hotas.js';
export { HotasPart, DEFAULT_SMOOTHING } from './hotas-part.js';
export { createCalibration, CAL_STEPS, STICK_CAL_STEPS, THROTTLE_CAL_STEPS, CAL_DEFAULTS } from './calibration.js';
export { createMockHotas } from './mock.js';
export { normalizeAxis, normCalibration, defaultCalibration, axisPosition } from './axes.js';
export { isSignificant, bandOf, smoothToward, DEFAULT_SIGNIFICANT_PERCENT } from './jitter.js';
export {
  inputLayout, decodeReport, encodeReport, readBits, writeBits, hatDirection, hatValue, changedBits, changedText,
  fieldAt, fieldName, undescribedBits, describeDevice, usageName, AXIS_NAMES,
} from './hid-layout.js';
export { stickCollections, throttleSettingsCollections, throttleCollections, checkStickLayout, checkThrottleLayout, layoutSummary, hasJoystickCollection, isVendorDefinedOnly } from './descriptors.js';
export { gamepadPart, gamepadFrame, gamepadHat, GAMEPAD_HAT_AXIS, GAMEPAD_BUTTON_CAP } from './gamepad.js';
export { buildReportText, partReportText } from './report-text.js';
export { throttleControls, modeButtons, dialReading } from './throttle-controls.js';
export { createToggle, createSwitchPair, latch, DEFAULT_DEBOUNCE_MS } from './toggle.js';
export { leverScale, scalePosition, rawForPosition, SCALE_POINTS, SCALE_BACK, SCALE_FULL, SCALE_END, EXTRA_LINES } from './lever-scale.js';
export {
  VENDOR_ID, STICK_PRODUCT_ID, THROTTLE_PRODUCT_ID, DESKTOP_PAGE, JOYSTICK_USAGE, VENDOR_PAGE, PARTS, HAT_DIRECTIONS,
  STICK_REPORT_ID, STICK_REPORT_BYTES, STICK_BUTTON_COUNT, STICK_BUTTON_BIT0, STICK_FIELDS, STICK_AXES, STICK_BUTTON_HINTS, STICK_BUTTONS, STICK_BUTTON_BY_NUMBER, STICK_BUTTON_BY_ID, STICK_HATS,
  THROTTLE_REPORT_ID, THROTTLE_REPORT_BYTES, THROTTLE_BUTTON_BIT0, THROTTLE_AXIS_INFO, THROTTLE_AXES, THROTTLE_DEFAULT_CALIBRATION, THROTTLE_CENTERED, THROTTLE_BUTTONS, THROTTLE_BUTTON_COUNT,
  THROTTLE_BUTTON_BY_NUMBER, THROTTLE_BUTTON_BY_ID, THROTTLE_HATS, IMPOSSIBLE_PAIRS, DEFAULT_SETTLE_MS, MODE_POSITIONS, MODE_BUTTON, SLD_BUTTON, toHex, hex4,
} from './protocol.js';
