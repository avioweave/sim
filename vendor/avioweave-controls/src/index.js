// AvioWeave Controls: configure every USB device and the keyboard, per vehicle type, for AvioWeave sims.
export const VERSION = '0.1.1';

export { createControls, Controls, defaultAdapters } from './runtime.js';
export { Catalog, CatalogError, createCatalog, defaultCatalog, ROOT_TYPE } from './catalog.js';
export { ProfileStore, openProfileStore, memoryBackend, DB_NAME, STORE_NAME, PROFILE_KEY, LOCAL_KEY } from './store.js';
export { ActionEngine, mapAxis } from './engine.js';
export { resolveBindings, defaultBindings, detectConflicts, unboundActions, describeInput, keyName, inputMode, inputKind,
  modeProblem, isDeviceId } from './bindings.js';
export { applyCalibration, rescale, deadzone, saturate, curve, curvePoints, calibrationFromSamples, DEFAULT_CALIBRATION } from './curves.js';
export { FORMAT, VERSION as FORMAT_VERSION, KINDS, MIGRATIONS, emptyProfile, normalizeProfile, exportProfile, migrate,
  validateDocument, parseDocument, applyDocument, encodeShare, decodeShare, fileNameFor, FormatError } from './format.js';
export { COCKPIT_FORMAT, COCKPIT_VERSION, COCKPIT_SCHEMA_URL, FIELD_ACTIONS, CONTROL_ACTIONS, DESIGNER_DEVICE_CLASSES, EYE_DEFAULTS,
  eyeDefaults, defaultCockpitConfig, validateCockpitConfig, actionForControl, cockpitBindingRows, cockpitView, stepHead } from './cockpit-config.js';
export { ACTION_TYPES, INPUT_MODES, DEVICE_CLASSES, CONTROL_KINDS, HAT_DIRECTIONS, validateAction, validateDomain, validateInput,
  validateBindingTable, validateVehicleType, validateCalibration, controlKind } from './schema.js';
export { DeviceHub } from './devices/hub.js';
export { keyboardAdapter, mouseAdapter, KEY_CODES } from './devices/keyboard-mouse.js';
export { gamepadAdapter, genericHidAdapter, hidControls, hidFrame } from './devices/generic.js';
export { familyAdapters, libraryAdapter, yokeAdapter, pedalsAdapter, hotasAdapter, quadrantAdapter, leversAdapter, knobAdapter,
  multiPanelAdapter, radioPanelAdapter, switchPanelAdapter, instrumentPanelAdapter, FAMILY_USB_IDS } from './devices/families.js';
