// AvioWeave Radio Panel (avioweave-radio-panel), part of the AvioWeave family of browser-based flight simulator
// peripherals: read the mode selectors, ACT/STBY buttons and concentric tuning knobs of the radio panel
// (USB 06A3:0D05) and drive its four 5-digit windows from a web page (WebHID). No dependencies, no build step.
export const VERSION = '0.2.0';
export { RadioPanels, FILTERS } from './panels.js';
export { RadioPanel } from './panel.js';
export { createMockRadioPanels } from './mock.js';
export {
  VENDOR_ID, PRODUCT_ID, DIGITS, REPORT_BYTES, ROWS, MODES, WINDOWS, INPUTS, BLANK, DOT, DASH,
  decodeInput, inputValue, encodeWindow, decodeWindow, buildReport, decodeReport, toHex,
} from './protocol.js';
