// AvioWeave Flight Instrument Panel (avioweave-instrument-panel), part of the AvioWeave family of browser-based
// flight simulator peripherals: show pictures on, light the LEDs of, and read the buttons and knobs of the
// 320x240 flight instrument panel (USB 06A3:A2AE) from a web page. No dependencies, no build step.
export const VERSION = '0.1.0';
export { FlightPanels, FILTERS, drawPairingScreen } from './panels.js';
export { FlightPanel } from './panel.js';
export { createMockPanels, createMockPanel } from './mock.js';
export { createInputTest, LAYOUT as INPUT_TEST_LAYOUT } from './screens/input-test.js';
export {
  VENDOR_ID, PRODUCT_ID, W as WIDTH, H as HEIGHT, IMAGE_BYTES, HEADER_BYTES, REQ, BITS, LABELS, LED_UP, LED_DOWN,
  header, parseHeader, initCmd, clearCmd, imageCmd, ledCmd, rgbaToPanel, reportMask, decodeEdges, toHex,
} from './protocol.js';
