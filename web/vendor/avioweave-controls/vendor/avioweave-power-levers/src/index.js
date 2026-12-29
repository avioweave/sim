// AvioWeave Power Levers: read a USB throttle / propeller / mixture controller with trim wheel and flaps switch
// from a web page. Plain ES modules, no build step. Input only: the library never sends anything to the device.
export const VERSION = '0.4.1';

export { PowerLevers, LEVER_CONTROLS, LEVER_BY_COLOR, TRIM_NOSE_UP_AT, DEFAULT_TRIM_NOSE_UP_AT, trimPitch, trimLabels, DEFAULT_LEVER_MAPPING, OBSERVED_LEVER_RANGES, LEVER_LOGICAL_MAX, MOCK_LEVER_COLLECTIONS, LEVER_FILTERS, LEVER_STORAGE_KEY, LEVER_VENDOR_ID, LEVER_PRODUCT_ID, createMockLevers } from './levers.js';
export { Controllers, GAME_CONTROLLER_FILTERS, deviceKey, memoryStorage } from './controllers.js';
export { Controller, describeEntry } from './controller.js';
export { inputLayout, layoutSummary, decodeInputReport, encodeInputReport, describeDevice, axisOrderOf, hatDirection, hatValue, readBits, toHex, AXIS_NAMES, HAT_DIRECTIONS } from './hid-layout.js';
export { controlEvents, leverValue, checkEntry, axisSteps, axisName, hatIs, findMovedAxis, newlyPressed } from './mapping.js';
export { gamepadFrame, frameKey, hatAxisDirection, hatAxisValue, dpadDirection, GAMEPAD_AXES, GAMEPAD_HAT_AXIS, DPAD_BUTTONS } from './gamepad.js';
export { createMockDevices } from './mock.js';
