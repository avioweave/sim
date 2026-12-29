// AvioWeave Knob: read a USB dual knob (two knobs stacked on the same center, the top one also a push button) from a web page.
// Plain ES modules, no build step. The Knobster V2 is read over WebUSB (src/knobster.js), which has to send it a hello
// and a set-up round before it reports anything; the HID part never sends anything to a device.
export const VERSION = '0.2.1';

export { Knobster, KNOBSTER_USB_ID, KNOBSTER_FILTERS, KNOBSTER_USB, DIAL_MAPPING, BUTTON_PIN, MSG, HELLO, RESET, SETUP_PAYLOADS,
  setupPayloads, clearSlotPayload, setChannelPayload, channelLetter, encodeFrame, streamPackets, framePackets, FrameDecoder,
  parseHelloReply, decodeMessage } from './knobster.js';
export { createMockKnobster, MockKnobsterDevice, MockUSB, REAL_HELLO_REPLY_PACKET } from './knobster-mock.js';

export { Knobs, KNOB_CONTROLS, DEFAULT_KNOB_MAPPING, KNOB_USB_IDS, KNOB_STORAGE_KEY, MOCK_KNOB_COLLECTIONS, createMockKnobs } from './knob.js';
export { Controllers, GAME_CONTROLLER_FILTERS, deviceKey, memoryStorage } from './controllers.js';
export { Controller, describeEntry } from './controller.js';
export { inputLayout, layoutSummary, decodeInputReport, encodeInputReport, describeDevice, readBits, toHex, AXIS_NAMES } from './hid-layout.js';
export { controlEvents, checkEntry, axisSteps, findMovedAxis, newlyPressed } from './mapping.js';
export { gamepadFrame, frameKey, GAMEPAD_AXES } from './gamepad.js';
export { createMockDevices } from './mock.js';
export { describeUsbDevice } from './usb-info.js';
