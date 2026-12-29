// AvioWeave Rudder Pedals: read USB rudder pedals with toe brakes from a web page (WebHID, with a Gamepad API
// fallback). Plain ES modules, no build step, no dependencies. Read-only: nothing is ever sent to the pedals.
//
//   import { RudderPedals } from '@lewismoten/avioweave-rudder-pedals';
//   const finder = new RudderPedals();
//   button.onclick = async () => {
//     const pedals = await finder.connect();
//     pedals.addEventListener('change', (e) => console.log(e.detail.rudder, e.detail.leftBrake, e.detail.rightBrake));
//   };
export const VERSION = '0.1.2';

export { RudderPedals } from './rudder-pedals.js';
export { PedalDevice } from './pedal-device.js';
export { unpackReport, packReport, bytesOf, toHex, rawText, FIELDS, RAW_MAX, REPORT_BYTES, PADDING_BIT } from './report.js';
export { DEFAULT_CALIBRATION, DEFAULT_AXES, CONTROLS, normCalibration, normAxes, rudderValue, brakeValue, pedalValues, rawFor, calibrationFromSeen, calibrationFromSteps, round4 } from './calibration.js';
export { PEDALS_VENDOR_ID, PEDALS_PRODUCT_ID, PEDALS_FILTERS, PEDALS_PRODUCT_NAME, PEDALS_COLLECTIONS, OTHER_PEDALS_FILTERS, describeDevice, layoutProblems, isPedals } from './descriptor.js';
export { GAMEPAD_AXIS_INDEX, GAMEPAD_AXIS_INDEX_PACKED, gamepadAxisIndex, rawFromGamepad, rawFromAxis, isPedalsGamepad } from './gamepad.js';
export { buildReportText } from './report-text.js';
export { createAutoCalibration, autoResult, AUTO_STEPS, AUTO_DEFAULTS, NO_MOVEMENT_HINT, RELEASE_HINT } from './auto-calibration.js';
export { createMockPedals, OTHER_JOYSTICK } from './mock.js';
