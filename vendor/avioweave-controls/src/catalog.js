// The action registry and the vehicle-type tree. Both are data: the built-in catalog comes from catalog/*.json
// (bundled into src/generated/catalog-data.js); apps can register more domains and vehicle types at run time.
import { ACTION_DOMAINS, VEHICLE_TYPES } from './generated/catalog-data.js';
import { validateDomain, validateVehicleType } from './schema.js';

export const ROOT_TYPE = 'base';

export class CatalogError extends Error {
  constructor(message, problems = []) { super(message); this.name = 'CatalogError'; this.problems = problems; }
}

export class Catalog {
  constructor() {
    this.domains = new Map();     // domain -> { domain, label, help, actions: [ids] }
    this.actions = new Map();     // id -> action (with .domain)
    this.types = new Map();       // id -> vehicle type doc
  }

  /** Add one actions file ({ format, version, domain, label, actions }). Same ids replace earlier ones. */
  addDomain(doc) {
    const problems = validateDomain(doc);
    if (problems.length) throw new CatalogError(`actions file "${doc?.domain}" is not valid`, problems);
    const ids = [];
    for (const a of doc.actions) {
      const action = { spring: a.type === 'axis' || a.type === 'half-axis' ? true : undefined, ...a, domain: doc.domain };
      if (action.spring === undefined) delete action.spring;
      this.actions.set(a.id, Object.freeze(action));
      ids.push(a.id);
    }
    const old = this.domains.get(doc.domain);
    this.domains.set(doc.domain, { domain: doc.domain, label: doc.label || doc.domain, help: doc.help || '',
      actions: [...new Set([...(old?.actions || []), ...ids])] });
    return this;
  }

  /** Add one vehicle type file. Its parent must already exist (base excepted). */
  addVehicleType(doc) {
    const problems = validateVehicleType(doc, 'vehicle', this.actions.size ? new Set(this.actions.keys()) : null);
    if (problems.length) throw new CatalogError(`vehicle type "${doc?.id}" is not valid`, problems);
    if (doc.id !== ROOT_TYPE && !this.types.has(doc.parent)) throw new CatalogError(`vehicle type "${doc.id}": parent "${doc.parent}" is not loaded`);
    for (const d of doc.domains || []) if (!this.domains.has(d)) throw new CatalogError(`vehicle type "${doc.id}": unknown domain "${d}"`);
    this.types.set(doc.id, Object.freeze(structuredClone(doc)));
    return this;
  }

  action(id) { return this.actions.get(id) || null; }
  type(id) { return this.types.get(id) || null; }

  /** ['base', 'aircraft', 'aircraft/fixed-wing', ...id] (root first). Unknown ids fall back to the nearest known ancestor path. */
  chain(id) {
    let t = this.types.get(id);
    if (!t) {
      const parts = String(id || '').split('/');
      while (parts.length && !t) { parts.pop(); t = this.types.get(parts.join('/')); }
      if (!t) t = this.types.get(ROOT_TYPE);
    }
    const out = [];
    const seen = new Set();
    while (t) {
      if (seen.has(t.id)) throw new CatalogError(`vehicle type loop at "${t.id}"`);
      seen.add(t.id);
      out.unshift(t.id);
      t = t.parent ? this.types.get(t.parent) : null;
    }
    return out;
  }

  /** Nearest known type for an id (exact, else closest ancestor path, else base). */
  resolveTypeId(id) { const c = this.chain(id); return c[c.length - 1]; }

  children(id) { return [...this.types.values()].filter((t) => t.parent === id).map((t) => t.id).sort(); }

  /** The tree as nested { id, name, children: [...] } from base. */
  tree(id = ROOT_TYPE) {
    const t = this.types.get(id);
    return { id, name: t?.name || id, children: this.children(id).map((c) => this.tree(c)) };
  }

  /** Domains a type has (inherited union, root first). */
  domainsOf(id) {
    const out = [];
    for (const tid of this.chain(id)) for (const d of this.types.get(tid).domains || []) if (!out.includes(d)) out.push(d);
    return out;
  }

  /** Action ids a vehicle type offers: its domains' actions, minus `exclude`, plus `include`, applied root first. */
  actionsOf(id) {
    const set = new Set();
    for (const tid of this.chain(id)) {
      const t = this.types.get(tid);
      for (const d of t.domains || []) for (const a of this.domains.get(d)?.actions || []) set.add(a);
      for (const a of t.exclude || []) set.delete(a);
      for (const a of t.include || []) if (this.actions.has(a)) set.add(a);
    }
    return [...set];
  }

  /** Which vehicle type a sim's vehicle kind or mode maps to (types list `sim: { kinds: [...], modes: [...] }`). */
  typeForSim({ kind, mode } = {}) {
    for (const t of this.types.values()) {
      if (mode && t.sim?.modes?.includes(mode)) return t.id;
    }
    for (const t of this.types.values()) if (kind && t.sim?.kinds?.includes(kind)) return t.id;
    return null;
  }

  /** Which vehicle type a cockpit-designer preset belongs to (`cockpit: { designerPresets: [...] }`). */
  typeForDesignerPreset(preset) {
    for (const t of this.types.values()) if (t.cockpit?.designerPresets?.includes(preset)) return t.id;
    return null;
  }
}

/** A catalog with every built-in domain and vehicle type loaded. */
export function createCatalog({ domains = ACTION_DOMAINS, vehicles = VEHICLE_TYPES, extraDomains = [], extraVehicles = [] } = {}) {
  const c = new Catalog();
  for (const d of [...domains, ...extraDomains]) c.addDomain(d);
  // parents first, whatever the file order: add in passes until nothing more can be added
  let pending = [...vehicles, ...extraVehicles];
  while (pending.length) {
    const ready = pending.filter((v) => v.id === ROOT_TYPE || c.types.has(v.parent));
    if (!ready.length) throw new CatalogError(`vehicle types with a missing parent: ${pending.map((v) => `${v.id} (parent ${v.parent})`).join(', ')}`);
    for (const v of ready) c.addVehicleType(v);
    pending = pending.filter((v) => !ready.includes(v));
  }
  return c;
}

let shared = null;
/** The built-in catalog (made once). */
export function defaultCatalog() { return (shared ||= createCatalog()); }
