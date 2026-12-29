// AvioWeave Multi Panel (avioweave-multi-panel), part of the AvioWeave family of browser-based flight simulator
// peripherals: read the switches, knob, buttons, flaps lever and trim wheel of the multi panel (USB 06A3:0D06) and
// drive its two 5-digit displays and button lights from a web page (WebHID). No dependencies, no build step.
export const VERSION = '0.2.0';
export { MultiPanels, FILTERS } from './panels.js';
export { MultiPanel } from './panel.js';
export { createMockMultiPanels } from './mock.js';
export {
  VENDOR_ID, PRODUCT_ID, DIGITS, REPORT_BYTES, INPUTS, MODES, BUTTONS, LEDS, BLANK, MINUS,
  decodeInput, inputValue, encodeRow, buildReport, decodeReport, toHex,
} from './protocol.js';
