// Adapters for the AvioWeave device libraries (vendored, pinned copies in vendor/). Each adapter only uses the
// library's public API: its finder class (connect / reconnect / events) and each device's `state`, `values` and
// events. No HID parsing happens here. Libraries load lazily, the first time a family starts.
//
// Control ids per class (used by the catalog's default bindings):
//   yoke             axis:roll axis:pitch hat:0 button:1..35 switch:ALT|BAT|BUS1|BUS2|BCN|LAND|TAXI|NAV|STROBE select:magneto
//   rudder-pedals    axis:rudder axis:left-brake axis:right-brake (brakes 0..1)
//   hotas-stick      axis:roll axis:pitch axis:twist axis:thumb-x axis:thumb-y hat:0 button:1..17
//   hotas-throttle   axis:left axis:right (0..1, forward = 1) axis:dial-f axis:dial-g axis:rty3 axis:rty4 (0..1)
//                    axis:thumb-push axis:thumb-y button:1..36 select:mode
//   throttle-quadrant axis:lever-1..6 (0..1) button:<NAME> switch:1..7 (up = on) select:gear select:selector encoder:knob encoder:trim
//   power-levers     axis:throttle axis:prop axis:mixture axis:trim (0..1) button:flaps-up button:flaps-down
//   knob             encoder:inner encoder:outer button:push
//   multi-panel      select:mode select:flaps button:AP|HDG|NAV|IAS|ALT|VS|APR|REV switch:autothrottle encoder:knob encoder:trim
//   radio-panel      select:top-mode select:bottom-mode button:top-swap button:bottom-swap encoder:<row>-<inner|outer>
//   switch-panel     switch:BAT|ALT|AVIONICS|FUEL|DE_ICE|PITOT|COWL|PANEL|BEACON|NAV|STROBE|TAXI|LANDING select:magneto select:gear
//   instrument-panel button:<name> encoder:<knob>
const V = (name) => `../../vendor/avioweave-${name}/src/index.js`;

const axis = (id, label, range = 'centered') => ({ id, kind: 'axis', range, label });
const btn = (id, label) => ({ id, kind: 'button', label });
const sw = (id, label) => ({ id, kind: 'switch', label });
const sel = (id, label, positions) => ({ id, kind: 'select', label, positions });
const enc = (id, label) => ({ id, kind: 'encoder', label });
const hat = (id, label) => ({ id, kind: 'hat', label });
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const hatDir = (d) => (!d || d === 'center' || d === 'centered' ? 'center' : d);

const deviceOf = (e) => e.detail?.device || e.detail?.yoke || e.detail?.part || e.detail?.quadrant || e.detail?.panel || null;

/**
 * Generic adapter around a finder class. spec:
 *   family, label, load() -> module, create(lib, env) -> finder, records(dev, lib) -> [record] (one device may give
 *   several, e.g. HOTAS parts each give one), wire?(dev, rec, hub) for event-driven controls, output?(rec, outputs),
 *   connect?(finder) for finders whose chooser method has another name.
 */
export function libraryAdapter(spec) {
  let finder = null, lib = null, hub = null;
  const add = (dev) => {
    if (!dev) return;
    for (const rec of spec.records(dev, lib)) {
      const r = hub.add({ family: spec.family, source: dev.source || 'hid', handle: dev, ...rec });
      if (r.wired) continue;
      r.wired = true;
      spec.wire?.(dev, r, hub, lib);
      if (spec.tap) dev.addEventListener?.('button', (e) => { if (e.detail?.pressed) { const c = spec.tap(e.detail); if (c) hub.tap(r, c); } });
      dev.addEventListener?.('disconnect', () => hub.remove(r));
    }
  };
  return {
    family: spec.family, label: spec.label, classes: spec.classes, kind: spec.kind || 'hid',
    get finder() { return finder; },
    async start(h, env = {}) {
      hub = h;
      const e = { ...(hub.env?.[spec.family] || {}), ...env };
      if (!e.hid && !e.usb && !globalThis.navigator?.hid && !globalThis.navigator?.usb) return;   // nothing to talk to
      lib = await import(spec.load);
      finder = spec.create(lib, e);
      finder.addEventListener?.('connect', (ev) => add(deviceOf(ev)));
      finder.addEventListener?.('disconnect', (ev) => { const d = deviceOf(ev); if (d) for (const r of hub.list()) if (r.handle === d) hub.remove(r); });
      finder.addEventListener?.('error', (ev) => hub.note(`${spec.label}: ${ev.detail?.message || ev.detail?.error?.message || 'error'}`));
      for (const d of spec.list?.(finder) || []) add(d);
      try { await finder.reconnect?.(); } catch (err) { hub.note(`${spec.label}: ${err.message}`); }
    },
    async connect(h) {
      if (!finder) await this.start(h || hub);
      if (!finder) throw new Error(`${spec.label}: this browser can't reach USB devices (use Chrome or Edge on a computer).`);
      const dev = spec.connect ? await spec.connect(finder) : await finder.connect();
      if (dev) add(dev);
    },
    output: spec.output,
  };
}

// ---------------------------------------------------------------------------------------------- yoke
const YOKE_SWITCHES = ['ALT', 'BAT', 'BUS1', 'BUS2', 'BCN', 'LAND', 'TAXI', 'NAV', 'STROBE'];
export const yokeAdapter = (opts) => libraryAdapter({
  family: 'yoke', label: 'Yoke', classes: ['yoke'], load: V('yoke'),
  create: (lib, e) => new lib.Yokes({ hid: e.hid, gamepads: e.gamepads, ...opts }),
  list: (f) => f.yokes,
  tap: (d) => (d.number ? `button:${d.number}` : null),
  records: (y) => [{
    class: 'yoke', name: `Yoke ${y.number ?? ''}`.trim(), vendorId: y.hidDevice?.vendorId, productId: y.hidDevice?.productId,
    controls: [axis('axis:roll', 'Roll'), axis('axis:pitch', 'Pitch (pull = +)'), hat('hat:0', 'Hat'),
      ...Array.from({ length: 35 }, (_, i) => btn(`button:${i + 1}`, `Button ${i + 1}`)),
      ...YOKE_SWITCHES.map((s) => sw(`switch:${s}`, `${s} switch`)),
      sel('select:magneto', 'Key (magnetos)', ['OFF', 'R', 'L', 'BOTH', 'START'])],
    read() {
      const s = y.state || {};
      const f = { 'axis:roll': num(s.roll), 'axis:pitch': num(s.pitch), 'hat:0': hatDir(s.hat) };
      (s.buttons || []).forEach((on, i) => { f[`button:${i + 1}`] = on ? 1 : 0; });
      for (const k of YOKE_SWITCHES) f[`switch:${k}`] = !!s.switches?.[k];
      if (s.magneto) f['select:magneto'] = s.magneto;
      return f;
    },
  }],
});

// ---------------------------------------------------------------------------------------------- rudder pedals
export const pedalsAdapter = (opts) => libraryAdapter({
  family: 'rudder-pedals', label: 'Rudder pedals', classes: ['rudder-pedals'], load: V('rudder-pedals'),
  create: (lib, e) => new lib.RudderPedals({ hid: e.hid, gamepads: e.gamepads, ...opts }),
  list: (f) => f.devices,
  records: (p) => [{
    class: 'rudder-pedals', name: 'Rudder pedals', vendorId: p.hidDevice?.vendorId, productId: p.hidDevice?.productId,
    controls: [axis('axis:rudder', 'Rudder'), axis('axis:left-brake', 'Left toe brake', 'unit'), axis('axis:right-brake', 'Right toe brake', 'unit')],
    read() { const v = p.values || {}; return { 'axis:rudder': num(v.rudder), 'axis:left-brake': num(v.leftBrake), 'axis:right-brake': num(v.rightBrake) }; },
  }],
});

// ---------------------------------------------------------------------------------------------- HOTAS
export const hotasAdapter = (opts) => libraryAdapter({
  family: 'hotas', label: 'HOTAS (stick and throttle)', classes: ['hotas-stick', 'hotas-throttle'], load: V('hotas'),
  create: (lib, e) => new lib.Hotas({ hid: e.hid, gamepads: e.gamepads, ...(e.settleMs !== undefined ? { settleMs: e.settleMs } : {}), ...opts }),
  list: (f) => [f.stick, f.throttle].filter(Boolean),
  tap: (d) => (d.number ? `button:${d.number}` : null),
  records: (part) => {
    const base = { vendorId: part.hidDevice?.vendorId, productId: part.hidDevice?.productId };
    if (part.part === 'stick') {
      return [{
        ...base, class: 'hotas-stick', name: 'HOTAS stick',
        controls: [axis('axis:roll', 'Roll'), axis('axis:pitch', 'Pitch (pull = +)'), axis('axis:twist', 'Twist'),
          axis('axis:thumb-x', 'Thumb stick left/right'), axis('axis:thumb-y', 'Thumb stick up/down'), hat('hat:0', 'Hat (POV)'),
          ...Array.from({ length: 17 }, (_, i) => btn(`button:${i + 1}`, `Button ${i + 1}`))],
        read() {
          const s = part.state || {}, n = s.named || {};
          const f = { 'axis:roll': num(n.roll), 'axis:pitch': num(n.pitch), 'axis:twist': num(n.twist),
            'axis:thumb-x': num(n.thumbX), 'axis:thumb-y': num(n.thumbY), 'hat:0': hatDir(s.hat) };
          for (let i = 1; i <= 17; i++) f[`button:${i}`] = 0;
          for (const b of s.buttons || []) f[`button:${b}`] = 1;
          return f;
        },
      }];
    }
    return [{
      ...base, class: 'hotas-throttle', name: 'HOTAS throttle',
      controls: [axis('axis:left', 'Left lever (forward = full)', 'unit'), axis('axis:right', 'Right lever (forward = full)', 'unit'),
        axis('axis:dial-f', 'Dial F', 'unit'), axis('axis:dial-g', 'Dial G', 'unit'), axis('axis:rty3', 'Dial RTY3', 'unit'),
        axis('axis:rty4', 'Dial RTY4', 'unit'), axis('axis:thumb-push', 'Thumb stick push/pull'), axis('axis:thumb-y', 'Thumb stick up/down'),
        ...Array.from({ length: 36 }, (_, i) => btn(`button:${i + 1}`, `Button ${i + 1}`)), sel('select:mode', 'MODE knob', ['M1', 'M2', 'S1'])],
      read() {
        const s = part.state || {}, n = s.named || {}, L = s.levers || {};
        const f = { 'axis:left': num(L.left?.power ?? n.left), 'axis:right': num(L.right?.power ?? n.right),
          'axis:dial-f': num(n.dialF), 'axis:dial-g': num(n.dialG), 'axis:rty3': num(n.rty3), 'axis:rty4': num(n.rty4),
          'axis:thumb-push': num(n.thumbPush), 'axis:thumb-y': num(n.thumbY) };
        for (let i = 1; i <= 36; i++) f[`button:${i}`] = 0;
        for (const b of s.buttons || []) f[`button:${b}`] = 1;
        if (s.controls?.mode) f['select:mode'] = s.controls.mode;
        return f;
      },
    }];
  },
});

// ---------------------------------------------------------------------------------------------- throttle quadrant
export const quadrantAdapter = (opts) => libraryAdapter({
  family: 'throttle-quadrant', label: 'Throttle quadrant', classes: ['throttle-quadrant'], load: V('throttle-quadrant'),
  create: (lib, e) => new lib.ThrottleQuadrants({ hid: e.hid, gamepads: e.gamepads, ...opts }),
  list: (f) => f.quadrants,
  tap: (d) => (d.control ? `button:${d.control}` : null),
  records: (q, lib) => [{
    class: 'throttle-quadrant', name: `Throttle quadrant ${q.number ?? ''}`.trim(), vendorId: q.hidDevice?.vendorId, productId: q.hidDevice?.productId,
    controls: [...[1, 2, 3, 4, 5, 6].map((n) => axis(`axis:lever-${n}`, `Lever ${n}`, 'unit')),
      ...Object.keys(q.state?.buttons || {}).map((b) => btn(`button:${b}`, b.replace(/_/g, ' ').toLowerCase())),
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => sw(`switch:${n}`, `Switch ${n}`)),
      sel('select:gear', 'Gear lever', ['up', 'down']), sel('select:selector', 'Autopilot selector', ['ALT', 'VS', 'HDG', 'CRS', 'IAS']),
      enc('encoder:knob', 'DEC/INC knob'), enc('encoder:trim', 'Trim wheel')],
    read() {
      const s = q.state || {};
      const f = {};
      for (let n = 1; n <= 6; n++) f[`axis:lever-${n}`] = num(s.levers?.[n]);
      for (const [k, v] of Object.entries(s.buttons || {})) f[`button:${k}`] = v ? 1 : 0;
      for (let n = 1; n <= 7; n++) if (s.switches?.[n] != null) f[`switch:${n}`] = s.switches[n] === 'up';
      if (s.gear) f['select:gear'] = s.gear;
      if (s.selector) f['select:selector'] = s.selector;
      return f;
    },
  }],
  wire: (q, rec, hub) => {
    q.addEventListener('knob', (e) => hub.bump(rec, 'encoder:knob', e.detail?.delta || 0));
    q.addEventListener('trim', (e) => hub.bump(rec, 'encoder:trim', e.detail?.delta || 0));
  },
  output: (rec, o) => {
    const q = rec.handle;
    if (!q.canLight && q.canLight !== undefined) return;
    if (o['gear.lights']) q.setGear?.(o['gear.lights']);
    if (o.annunciators) {
      const known = {};
      for (const [k, v] of Object.entries(o.annunciators)) known[k] = !!v;
      try { q.setLights?.(known); } catch { /* unknown light names are ignored */ }
    }
  },
});

// ---------------------------------------------------------------------------------------------- power levers
export const leversAdapter = (opts) => libraryAdapter({
  family: 'power-levers', label: 'Power levers (lever box)', classes: ['power-levers'], load: V('power-levers'),
  create: (lib, e) => new lib.PowerLevers({ hid: e.hid, gamepads: e.gamepads, storage: e.storage, ...opts }),
  list: (f) => f.devices,
  records: (c) => [{
    class: 'power-levers', name: `Lever box ${c.number ?? ''}`.trim(), vendorId: c.hidDevice?.vendorId, productId: c.hidDevice?.productId,
    controls: [axis('axis:throttle', 'Black lever', 'unit'), axis('axis:prop', 'Blue lever', 'unit'), axis('axis:mixture', 'Red lever', 'unit'),
      axis('axis:trim', 'Trim wheel', 'unit'), btn('button:flaps-up', 'Flaps switch up'), btn('button:flaps-down', 'Flaps switch down')],
    read() {
      const v = c.values || {};
      return { 'axis:throttle': num(v.throttle), 'axis:prop': num(v.prop), 'axis:mixture': num(v.mixture), 'axis:trim': num(v.trim),
        'button:flaps-up': v.flaps === 'up' ? 1 : 0, 'button:flaps-down': v.flaps === 'down' ? 1 : 0 };
    },
  }],
});

// ---------------------------------------------------------------------------------------------- knob (WebUSB)
export const knobAdapter = (opts) => {
  let hub = null, lib = null, knob = null, rec = null;
  const attach = () => {
    if (rec || !knob) return;
    rec = hub.add({
      class: 'knob', family: 'knob', name: 'Knob', source: 'usb', vendorId: 0x16d0, productId: 0x0e8a, handle: knob,
      controls: [enc('encoder:inner', 'Inner (top) knob'), enc('encoder:outer', 'Outer (bottom) knob'), btn('button:push', 'Push')],
      read: () => ({ 'button:push': knob.values?.push ? 1 : 0 }),
    });
  };
  return {
    family: 'knob', label: 'Knob (USB)', classes: ['knob'], kind: 'usb',
    async start(h, env = {}) {
      hub = h;
      const e = { ...(hub.env?.knob || {}), ...env };
      const usb = e.usb || globalThis.navigator?.usb;
      if (!usb) return;
      lib = await import(V('knob'));
      knob = new lib.Knobster({ usb, ...opts });
      knob.addEventListener('ready', attach);
      knob.addEventListener('turn', (ev) => { attach(); hub.bump(rec, `encoder:${ev.detail.dial}`, ev.detail.direction === 'ccw' || ev.detail.direction < 0 ? -1 : 1); });
      knob.addEventListener('disconnect', () => { if (rec) hub.remove(rec); rec = null; });
      try { await knob.reconnect?.(); } catch (err) { hub.note(`Knob: ${err.message}`); }
    },
    async connect(h) {
      if (!knob) await this.start(h || hub);
      if (!knob) throw new Error('Knob: this browser has no WebUSB (use Chrome or Edge on a computer).');
      await knob.connect();
      attach();
    },
  };
};

// ---------------------------------------------------------------------------------------------- multi panel
export const multiPanelAdapter = (opts) => libraryAdapter({
  family: 'multi-panel', label: 'Multi panel (autopilot)', classes: ['multi-panel'], load: V('multi-panel'),
  create: (lib, e) => new lib.MultiPanels({ hid: e.hid, ...opts }),
  list: (f) => f.panels,
  tap: (d) => (d.control ? `button:${d.control}` : null),
  records: (p) => [{
    class: 'multi-panel', name: `Multi panel ${p.number ?? ''}`.trim(), vendorId: p.hidDevice?.vendorId, productId: p.hidDevice?.productId,
    controls: [sel('select:mode', 'Mode selector', ['ALT', 'VS', 'IAS', 'HDG', 'CRS']), sel('select:flaps', 'Flaps lever', ['up', 'center', 'down']),
      ...['AP', 'HDG', 'NAV', 'IAS', 'ALT', 'VS', 'APR', 'REV'].map((b) => btn(`button:${b}`, `${b} button`)),
      sw('switch:autothrottle', 'Auto throttle ARM'), enc('encoder:knob', 'Knob'), enc('encoder:trim', 'Trim wheel')],
    read() {
      const s = p.state || {};
      const f = { 'switch:autothrottle': !!s.autoThrottle };
      if (s.mode) f['select:mode'] = s.mode;
      if (s.flaps) f['select:flaps'] = s.flaps;
      for (const [k, v] of Object.entries(s.buttons || {})) f[`button:${k}`] = v ? 1 : 0;
      return f;
    },
  }],
  wire: (p, rec, hub) => {
    p.addEventListener('knob', (e) => hub.bump(rec, 'encoder:knob', e.detail?.delta || 0));
    p.addEventListener('trim', (e) => hub.bump(rec, 'encoder:trim', e.detail?.delta || 0));
  },
  output: (rec, o) => {
    const d = o['autopilot.display'];
    if (d) rec.handle.setDisplay?.(d.top ?? '', d.bottom ?? '');
    if (o['autopilot.leds']) rec.handle.setLeds?.(o['autopilot.leds']);
  },
});

// ---------------------------------------------------------------------------------------------- radio panel
export const radioPanelAdapter = (opts) => libraryAdapter({
  family: 'radio-panel', label: 'Radio panel', classes: ['radio-panel'], load: V('radio-panel'),
  create: (lib, e) => new lib.RadioPanels({ hid: e.hid, ...opts }),
  list: (f) => f.panels,
  records: (p) => [{
    class: 'radio-panel', name: `Radio panel ${p.number ?? ''}`.trim(), vendorId: p.hidDevice?.vendorId, productId: p.hidDevice?.productId,
    controls: [sel('select:top-mode', 'Top selector'), sel('select:bottom-mode', 'Bottom selector'),
      btn('button:top-swap', 'Top swap'), btn('button:bottom-swap', 'Bottom swap'),
      ...['top', 'bottom'].flatMap((r) => ['inner', 'outer'].map((g) => enc(`encoder:${r}-${g}`, `${r} ${g} knob`)))],
    read() {
      const s = p.state || {};
      const f = { 'button:top-swap': s.top?.swap ? 1 : 0, 'button:bottom-swap': s.bottom?.swap ? 1 : 0 };
      if (s.top?.mode) f['select:top-mode'] = s.top.mode;
      if (s.bottom?.mode) f['select:bottom-mode'] = s.bottom.mode;
      return f;
    },
  }],
  wire: (p, rec, hub) => p.addEventListener('knob', (e) => hub.bump(rec, `encoder:${e.detail.row}-${e.detail.ring}`, e.detail.delta || 0)),
  output: (rec, o) => { if (o['radio.display']) rec.handle.setWindows?.(o['radio.display']); },
});

// ---------------------------------------------------------------------------------------------- switch panel
const PANEL_SWITCHES = ['BAT', 'ALT', 'AVIONICS', 'FUEL', 'DE_ICE', 'PITOT', 'COWL', 'PANEL', 'BEACON', 'NAV', 'STROBE', 'TAXI', 'LANDING'];
export const switchPanelAdapter = (opts) => libraryAdapter({
  family: 'switch-panel', label: 'Switch panel', classes: ['switch-panel'], load: V('switch-panel'),
  create: (lib, e) => new lib.SwitchPanels({ hid: e.hid, ...opts }),
  list: (f) => f.panels,
  records: (p) => [{
    class: 'switch-panel', name: `Switch panel ${p.number ?? ''}`.trim(), vendorId: p.hidDevice?.vendorId, productId: p.hidDevice?.productId,
    controls: [...PANEL_SWITCHES.map((s) => sw(`switch:${s}`, `${s} switch`)),
      sel('select:magneto', 'Magneto key', ['OFF', 'R', 'L', 'BOTH', 'START']), sel('select:gear', 'Gear lever', ['up', 'down'])],
    read() {
      const s = p.state || {};
      const f = {};
      if (p.known === false) return f;     // switch positions unknown until the panel reports
      for (const k of PANEL_SWITCHES) f[`switch:${k}`] = !!s.switches?.[k];
      if (s.magneto) f['select:magneto'] = s.magneto;
      if (s.gear) f['select:gear'] = s.gear;
      return f;
    },
  }],
  output: (rec, o) => { if (o['gear.lights']) rec.handle.setGearLights?.(o['gear.lights']); },
});

// ---------------------------------------------------------------------------------------------- instrument panel
export const instrumentPanelAdapter = (opts) => libraryAdapter({
  family: 'instrument-panel', label: 'Instrument panel (screen)', classes: ['instrument-panel'], kind: 'usb', load: V('instrument-panel'),
  create: (lib, e) => new lib.FlightPanels({ usb: e.usb, hid: e.hid, ...opts }),
  connect: async (f) => { const r = await f.connectPanel(); return r?.panel || null; },
  list: (f) => f.panels,
  records: (p) => [{
    class: 'instrument-panel', name: `Instrument panel ${p.id ?? ''}`.trim(), source: 'usb',
    vendorId: p.usbDevice?.vendorId ?? p.hidDevice?.vendorId, productId: p.usbDevice?.productId ?? p.hidDevice?.productId,
    serial: p.serialNumber || null,
    controls: [...['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'UP', 'DOWN'].map((b) => btn(`button:${b}`, b)),
      enc('encoder:left', 'Left knob'), enc('encoder:right', 'Right knob')],
    held: {},
    read() { const f = {}; for (const [k, v] of Object.entries(this.held)) f[`button:${k}`] = v ? 1 : 0; return f; },
  }],
  wire: (p, rec, hub) => {
    p.addEventListener('button', (e) => {
      const name = String(e.detail.control).toUpperCase();
      rec.held[name] = !!e.detail.pressed;
      if (e.detail.pressed) hub.tap(rec, `button:${name}`);
    });
    p.addEventListener('knob', (e) => hub.bump(rec, `encoder:${e.detail.knob}`, e.detail.delta || 0));
  },
});

/** Every family adapter, in the order the app lists them. */
export function familyAdapters(opts = {}) {
  return [yokeAdapter(opts.yoke), pedalsAdapter(opts['rudder-pedals']), hotasAdapter(opts.hotas), quadrantAdapter(opts['throttle-quadrant']),
    leversAdapter(opts['power-levers']), knobAdapter(opts.knob), multiPanelAdapter(opts['multi-panel']), radioPanelAdapter(opts['radio-panel']),
    switchPanelAdapter(opts['switch-panel']), instrumentPanelAdapter(opts['instrument-panel'])];
}

/** vendor:product pairs the family libraries handle (the generic HID adapter leaves these alone). */
export const FAMILY_USB_IDS = [[0x294b, 0x1900], [0x06a3, 0x0763], [0x0738, 0x2221], [0x0738, 0xa221], [0x294b, 0x1901],
  [0x04d8, 0xe6d5], [0x16d0, 0x0e8a]];
