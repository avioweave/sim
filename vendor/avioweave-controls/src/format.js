// The AvioWeave Controls file: export everything, one vehicle type, or one controller as versioned JSON; read it
// back (with migration from older versions); merge or replace. Pure functions over plain profile objects.
import { validateBindingTable, validateCalibration, VEHICLE_ID_RE } from './schema.js';
import { isDeviceId } from './bindings.js';
import { validateCockpitConfig } from './cockpit-config.js';

export const FORMAT = 'avioweave-controls';
export const VERSION = 1;
export const KINDS = ['all', 'vehicle', 'device'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** An empty profile: what a first visit starts from (every binding then comes from the catalog defaults). */
export function emptyProfile() {
  return { devices: {}, overrides: {}, cockpits: {}, settings: {} };
}

/** Make sure a profile has every part (old or hand-made files may lack some). */
export function normalizeProfile(p = {}) {
  return { devices: { ...(p.devices || {}) }, overrides: { ...(p.overrides || {}) }, cockpits: { ...(p.cockpits || {}) },
    settings: { ...(p.settings || {}) } };
}

/**
 * Build an export document.
 *   kind 'all': the whole profile.
 *   kind 'vehicle': overrides (every device) and the cockpit config of one vehicle type ({ vehicle }).
 *   kind 'device': every vehicle type's overrides of one device key ({ device: id or class }), plus its calibration;
 *                  with a device id, `withClass: true` also takes the class-wide overrides (default true).
 */
export function exportProfile(profile, { kind = 'all', vehicle, device, withClass = true, app = '', now = new Date() } = {}) {
  const p = normalizeProfile(profile);
  const doc = { format: FORMAT, version: VERSION, kind, app, exported: now.toISOString() };
  if (kind === 'all') return { ...doc, ...clone(p) };
  if (kind === 'vehicle') {
    if (!vehicle) throw new Error('export vehicle: which vehicle type?');
    return { ...doc, scope: { vehicle }, devices: {}, overrides: p.overrides[vehicle] ? { [vehicle]: clone(p.overrides[vehicle]) } : {},
      cockpits: p.cockpits[vehicle] ? { [vehicle]: clone(p.cockpits[vehicle]) } : {}, settings: {} };
  }
  if (kind === 'device') {
    if (!device) throw new Error('export device: which device?');
    const cls = isDeviceId(device) ? (p.devices[device]?.class || device.split('/')[0]) : device;
    const keys = isDeviceId(device) ? (withClass ? [cls, device] : [device]) : [device];
    const overrides = {};
    for (const [vt, byKey] of Object.entries(p.overrides)) {
      for (const k of keys) if (byKey[k]) (overrides[vt] ||= {})[k] = clone(byKey[k]);
    }
    const devices = isDeviceId(device) && p.devices[device] ? { [device]: clone(p.devices[device]) } : {};
    return { ...doc, scope: { device, class: cls }, devices, overrides, cockpits: {}, settings: {} };
  }
  throw new Error(`unknown export kind "${kind}"`);
}

// ---------------------------------------------------------------------------- migration
/**
 * Upgrades, one version at a time. Version 0 = the pre-release draft shape:
 *   { format, version: 0, bindings: [{ vehicle, device, action, inputs }], calibration: { deviceId: { control: cal } } }
 */
export const MIGRATIONS = {
  0: (d) => {
    const out = { format: FORMAT, version: 1, kind: 'all', app: d.app || '', exported: d.exported || null,
      devices: {}, overrides: {}, cockpits: {}, settings: {} };
    for (const b of d.bindings || []) {
      const vt = b.vehicle || 'base';
      ((out.overrides[vt] ||= {})[b.device] ||= {})[b.action] = b.inputs === null ? null : (b.inputs || []);
    }
    for (const [id, cal] of Object.entries(d.calibration || {})) {
      out.devices[id] = { class: id.split('/')[0], calibration: cal };
    }
    return out;
  },
};

/** Bring any known version up to VERSION. Throws for a newer or unknown file. */
export function migrate(doc) {
  if (!isObj(doc) || doc.format !== FORMAT) throw new FormatError(`not an AvioWeave Controls file (format must be "${FORMAT}")`);
  let d = clone(doc);
  if (typeof d.version !== 'number') throw new FormatError('the file has no version number');
  if (d.version > VERSION) throw new FormatError(`this file is version ${d.version}; this app reads up to version ${VERSION}. Update the app.`);
  const steps = [];
  while (d.version < VERSION) {
    const m = MIGRATIONS[d.version];
    if (!m) throw new FormatError(`no upgrade from version ${d.version}`);
    steps.push(`${d.version} -> ${d.version + 1}`);
    d = m(d);
  }
  return { doc: d, steps };
}

export class FormatError extends Error {
  constructor(message, problems = []) { super(message); this.name = 'FormatError'; this.problems = problems; }
}

/** Problems in a (current-version) document; empty list = fine. Pass a catalog to also flag unknown actions. */
export function validateDocument(doc, catalog = null) {
  const p = [];
  const bad = (path, message) => p.push({ path, message });
  if (!isObj(doc)) return [{ path: '', message: 'must be a JSON object' }];
  if (doc.format !== FORMAT) bad('format', `must be "${FORMAT}"`);
  if (doc.version !== VERSION) bad('version', `must be ${VERSION}`);
  if (!KINDS.includes(doc.kind)) bad('kind', `must be one of ${KINDS.join(', ')}`);
  if (doc.kind === 'vehicle' && !doc.scope?.vehicle) bad('scope.vehicle', 'a vehicle file names its vehicle type');
  if (doc.kind === 'device' && !doc.scope?.device) bad('scope.device', 'a device file names its device');
  const known = catalog ? new Set(catalog.actions.keys()) : null;
  for (const part of ['devices', 'overrides', 'cockpits', 'settings']) if (doc[part] !== undefined && !isObj(doc[part])) bad(part, 'must be an object');
  for (const [id, dev] of Object.entries(doc.devices || {})) {
    if (!isObj(dev)) { bad(`devices.${id}`, 'must be an object'); continue; }
    if (typeof dev.class !== 'string' || !dev.class) bad(`devices.${id}.class`, 'is required');
    for (const [c, cal] of Object.entries(dev.calibration || {})) p.push(...validateCalibration(cal, `devices.${id}.calibration.${c}`));
  }
  for (const [vt, byKey] of Object.entries(doc.overrides || {})) {
    if (!VEHICLE_ID_RE.test(vt)) bad(`overrides.${vt}`, 'is not a vehicle type id');
    if (!isObj(byKey)) { bad(`overrides.${vt}`, 'must map device keys to binding tables'); continue; }
    for (const [k, table] of Object.entries(byKey)) p.push(...validateBindingTable(table, `overrides.${vt}.${k}`, known));
  }
  for (const [vt, cfg] of Object.entries(doc.cockpits || {})) p.push(...validateCockpitConfig(cfg, `cockpits.${vt}`));
  return p;
}

/** Read text (or an object) into a current, valid document. Throws FormatError with problems. */
export function parseDocument(input, catalog = null) {
  let raw = input;
  if (typeof input === 'string') {
    try { raw = JSON.parse(input); } catch (e) { throw new FormatError(`not valid JSON: ${e.message}`); }
  }
  const { doc, steps } = migrate(raw);
  const problems = validateDocument(doc, catalog);
  if (problems.length) throw new FormatError(`the file has ${problems.length} problem${problems.length > 1 ? 's' : ''}`, problems);
  return { doc, steps };
}

/**
 * Apply a document to a profile and return { profile, summary }. The input profile is not changed.
 *   mode 'merge' (default): the file's entries replace the same entries (per action, per calibrated control); the
 *     rest of the profile stays. mode 'replace': the file's whole scope is cleared first (everything, the vehicle
 *     type, or the device) and then filled from the file.
 *   targetDevice: for a device file, put its device-id entries on this device instead (another unit, a new id).
 */
export function applyDocument(profile, doc, { mode = 'merge', targetDevice = null } = {}) {
  const p = clone(normalizeProfile(profile));
  const summary = { kind: doc.kind, mode, actions: 0, devices: 0, cockpits: 0, vehicles: new Set() };
  const srcDevice = doc.scope?.device;
  const remap = (key) => (targetDevice && srcDevice && isDeviceId(srcDevice) && key === srcDevice ? targetDevice : key);

  if (mode === 'replace') {
    if (doc.kind === 'all') { p.devices = {}; p.overrides = {}; p.cockpits = {}; p.settings = {}; }
    if (doc.kind === 'vehicle') { delete p.overrides[doc.scope.vehicle]; delete p.cockpits[doc.scope.vehicle]; }
    if (doc.kind === 'device') {
      const keys = new Set(Object.values(doc.overrides || {}).flatMap((byKey) => Object.keys(byKey)).map(remap));
      keys.add(remap(srcDevice));
      for (const byKey of Object.values(p.overrides)) for (const k of keys) delete byKey[k];
    }
  }
  for (const [vt, byKey] of Object.entries(doc.overrides || {})) {
    for (const [k0, table] of Object.entries(byKey)) {
      const k = remap(k0);
      const dest = ((p.overrides[vt] ||= {})[k] ||= {});
      for (const [action, inputs] of Object.entries(table)) { dest[action] = clone(inputs); summary.actions++; }
      summary.vehicles.add(vt);
    }
  }
  for (const [id0, dev] of Object.entries(doc.devices || {})) {
    const id = remap(id0);
    const old = p.devices[id] || {};
    p.devices[id] = { ...old, ...clone(dev), calibration: { ...(mode === 'merge' ? old.calibration : {}), ...clone(dev.calibration || {}) } };
    summary.devices++;
  }
  for (const [vt, cfg] of Object.entries(doc.cockpits || {})) { p.cockpits[vt] = clone(cfg); summary.cockpits++; }
  if (doc.kind === 'all') Object.assign(p.settings, clone(doc.settings || {}));
  summary.vehicles = [...summary.vehicles];
  return { profile: p, summary };
}

// ---------------------------------------------------------------------------- share links
/** base64url text for a #preset= link (deflated when the browser can). */
export async function encodeShare(doc) {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  let data = bytes, tag = 'j';
  if (typeof CompressionStream === 'function') {
    data = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    tag = 'z';
  }
  let s = '';
  for (const b of data) s += String.fromCharCode(b);
  return tag + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeShare(text) {
  const tag = text[0];
  const b64 = text.slice(1).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
  let bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  if (tag === 'z') bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  else if (tag !== 'j') throw new FormatError('unknown share link format');
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** A file name for a download: avioweave-controls-<what>-<date>.json */
export function fileNameFor(doc) {
  const what = doc.kind === 'all' ? 'all' : doc.kind === 'vehicle' ? doc.scope.vehicle.replace(/\//g, '-') : doc.scope.device.replace(/[/:]/g, '-');
  return `avioweave-controls-${what}-${String(doc.exported || '').slice(0, 10) || 'export'}.json`;
}
