// The profile store: the user's overrides, device calibrations, cockpit configs and settings. Autosaves to
// IndexedDB (falls back to localStorage, then memory). Every AvioWeave page on the same site (the controls app,
// the sim) reads the same store, so bindings made here are what the sim uses.
import { emptyProfile, normalizeProfile, exportProfile, applyDocument, parseDocument } from './format.js';
import { validateCockpitConfig } from './cockpit-config.js';

export const DB_NAME = 'avioweave-controls';
export const STORE_NAME = 'profiles';
export const PROFILE_KEY = 'default';
export const LOCAL_KEY = 'avioweave-controls:profile';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function idbBackend(indexedDB) {
  const open = () => new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE_NAME);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const tx = async (mode, fn) => {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const t = db.transaction(STORE_NAME, mode);
        const req = fn(t.objectStore(STORE_NAME));
        t.oncomplete = () => resolve(req?.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      });
    } finally { db.close(); }
  };
  return {
    name: 'indexeddb',
    read: () => tx('readonly', (s) => s.get(PROFILE_KEY)),
    write: (doc) => tx('readwrite', (s) => s.put(doc, PROFILE_KEY)),
  };
}

function localBackend(ls) {
  return {
    name: 'localStorage',
    read: async () => { const t = ls.getItem(LOCAL_KEY); return t ? JSON.parse(t) : null; },
    write: async (doc) => ls.setItem(LOCAL_KEY, JSON.stringify(doc)),
  };
}

export function memoryBackend(initial = null) {
  let doc = clone(initial);
  return { name: 'memory', read: async () => clone(doc), write: async (d) => { doc = clone(d); }, peek: () => clone(doc) };
}

export class ProfileStore extends EventTarget {
  /**
   * options: backend ('auto' | 'indexeddb' | 'localStorage' | 'memory' | a backend object), autosaveMs (400; 0 =
   * save only on save()), catalog (to validate imports), indexedDB / localStorage (tests).
   */
  constructor({ backend = 'auto', autosaveMs = 400, catalog = null, indexedDB, localStorage } = {}) {
    super();
    this.catalog = catalog;
    this.autosaveMs = autosaveMs;
    this.profile = emptyProfile();
    this.savedAt = null;
    this.dirty = false;
    this._timer = null;
    const idb = () => indexedDB || globalThis.indexedDB;
    const ls = () => { try { return localStorage || globalThis.localStorage; } catch { return null; } };
    if (typeof backend === 'object' && backend) this.backend = backend;
    else if ((backend === 'auto' || backend === 'indexeddb') && idb()) this.backend = idbBackend(idb());
    else if ((backend === 'auto' || backend === 'localStorage') && ls()) this.backend = localBackend(ls());
    else this.backend = memoryBackend();
  }

  /** Read the saved profile (keeps the empty one if nothing is saved or the saved one can't be read). */
  async load() {
    try {
      const doc = await this.backend.read();
      if (doc) {
        const { doc: d } = parseDocument(doc, null);
        this.profile = normalizeProfile(d);
      }
    } catch (e) {
      // IndexedDB can be blocked (private mode): fall back to memory so the page still works
      this.loadError = e.message;
      if (this.backend.name === 'indexeddb' && globalThis.localStorage) this.backend = localBackend(globalThis.localStorage);
    }
    this._emit('change', { reason: 'load' });
    return this;
  }

  async save() {
    clearTimeout(this._timer);
    this._timer = null;
    await this.backend.write(exportProfile(this.profile, { kind: 'all', app: 'avioweave-controls' }));
    this.savedAt = new Date();
    this.dirty = false;
    this._emit('saved', { at: this.savedAt });
  }

  _changed(reason, detail = {}) {
    this.dirty = true;
    this._emit('change', { reason, ...detail });
    if (this.autosaveMs > 0) {
      clearTimeout(this._timer);
      this._timer = setTimeout(() => this.save().catch((e) => this._emit('error', { message: e.message })), this.autosaveMs);
    }
  }

  _emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // ------------------------------------------------------------------ bindings
  /** The user's table for one vehicle type + device key (class or device id), or null. */
  overrides(vehicle, key) { return this.profile.overrides[vehicle]?.[key] || null; }

  /** Set an action's inputs at one level (vehicle type) for a device class or id. inputs = [] binds nothing; null unbinds an inherited default. */
  setBinding(vehicle, key, action, inputs) {
    ((this.profile.overrides[vehicle] ||= {})[key] ||= {})[action] = inputs === null ? null : clone(inputs);
    this._changed('binding', { vehicle, key, action });
  }

  /** Add one input to whatever the action resolves to now (pass the current resolved inputs). */
  addInput(vehicle, key, action, currentInputs, input) {
    const list = [...(currentInputs || []).filter((i) => i.control !== input.control || JSON.stringify(i.modifiers || []) !== JSON.stringify(input.modifiers || [])), input];
    this.setBinding(vehicle, key, action, list);
  }

  /** Back to the inherited/default binding for one action (removes the user's entry at this level). */
  resetAction(vehicle, key, action) {
    const t = this.profile.overrides[vehicle]?.[key];
    if (!t || !(action in t)) return false;
    delete t[action];
    this._tidy(vehicle, key);
    this._changed('reset-action', { vehicle, key, action });
    return true;
  }

  /** Every user binding of a vehicle type (one device key, or all). */
  resetVehicle(vehicle, key = null) {
    if (!this.profile.overrides[vehicle]) return false;
    if (key) { delete this.profile.overrides[vehicle][key]; this._tidy(vehicle); } else delete this.profile.overrides[vehicle];
    this._changed('reset-vehicle', { vehicle, key });
    return true;
  }

  /** Every user binding of a device key, in every vehicle type (and its calibration when it is a device id). */
  resetDevice(key, { calibration = true } = {}) {
    for (const vt of Object.keys(this.profile.overrides)) { delete this.profile.overrides[vt][key]; this._tidy(vt); }
    if (calibration && this.profile.devices[key]) this.profile.devices[key].calibration = {};
    this._changed('reset-device', { key });
  }

  _tidy(vehicle, key) {
    const byKey = this.profile.overrides[vehicle];
    if (!byKey) return;
    if (key && byKey[key] && !Object.keys(byKey[key]).length) delete byKey[key];
    if (!Object.keys(byKey).length) delete this.profile.overrides[vehicle];
  }

  // ------------------------------------------------------------------ devices and calibration
  rememberDevice(d) {
    const old = this.profile.devices[d.id];
    const info = { class: d.class, name: d.name, vendorId: d.vendorId ?? null, productId: d.productId ?? null,
      ...(d.serial ? { serial: d.serial } : {}), ...(d.instance ? { instance: d.instance } : {}) };
    if (old && JSON.stringify({ ...old, calibration: undefined, label: undefined }) === JSON.stringify({ ...info, calibration: undefined, label: undefined })) return;
    this.profile.devices[d.id] = { ...info, ...(old?.label ? { label: old.label } : {}), calibration: old?.calibration || {} };
    this._changed('device', { id: d.id });
  }

  calibrationOf(id) { return this.profile.devices[id]?.calibration || {}; }

  setCalibration(id, control, cal) {
    const d = (this.profile.devices[id] ||= { class: id.split('/')[0], calibration: {} });
    d.calibration ||= {};
    if (cal === null) delete d.calibration[control];
    else d.calibration[control] = clone(cal);
    this._changed('calibration', { id, control });
  }

  setDeviceLabel(id, label) {
    const d = (this.profile.devices[id] ||= { class: id.split('/')[0], calibration: {} });
    if (label) d.label = String(label).slice(0, 60); else delete d.label;
    this._changed('device', { id });
  }

  // ------------------------------------------------------------------ cockpit configs and settings
  cockpit(vehicle) { return this.profile.cockpits[vehicle] || null; }

  setCockpit(vehicle, cfg) {
    if (cfg === null) delete this.profile.cockpits[vehicle];
    else {
      const problems = validateCockpitConfig(cfg);
      if (problems.length) throw Object.assign(new Error('cockpit config is not valid'), { problems });
      this.profile.cockpits[vehicle] = clone(cfg);
    }
    this._changed('cockpit', { vehicle });
  }

  setting(name, fallback = null) { return this.profile.settings[name] ?? fallback; }
  setSetting(name, value) { this.profile.settings[name] = clone(value); this._changed('setting', { name }); }

  // ------------------------------------------------------------------ import / export
  export(opts = {}) { return exportProfile(this.profile, { app: 'avioweave-controls', ...opts }); }

  /** Read a file (text or object), migrate, validate, apply. Returns { summary, steps }. Throws FormatError. */
  import(input, opts = {}) {
    const { doc, steps } = parseDocument(input, this.catalog);
    const { profile, summary } = applyDocument(this.profile, doc, opts);
    this.profile = profile;
    this._changed('import', { summary });
    return { summary, steps, doc };
  }

  /** Look at a file without applying it: { doc, steps, summary } of what would change. */
  preview(input, opts = {}) {
    const { doc, steps } = parseDocument(input, this.catalog);
    const { summary } = applyDocument(this.profile, doc, opts);
    return { doc, steps, summary };
  }
}

/** Make and load a store in one go. */
export async function openProfileStore(opts) {
  return new ProfileStore(opts).load();
}
