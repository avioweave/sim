// High-wing four-seat trainer (reference for shape and numbers: Cessna 172S; generic paint, made-up registration, no
// badging). Wingspan 11.0 m, length 8.3 m, height 2.7 m. Local frame: -z forward, +x right, y = 0 at the ground under
// the wheels. Lights per the real layout: red left / green right wingtip nav lights with white strobes in the tips,
// white tail light, red flashing beacon on top of the fin, landing + taxi lights in the left wing leading edge.
import * as THREE from 'three';

const L = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0, ...o });
const BOX_GEOMETRIES = new Map();
function sharedBox(w, h, d) {
  const key = `${w}/${h}/${d}`;
  if (!BOX_GEOMETRIES.has(key)) BOX_GEOMETRIES.set(key, new THREE.BoxGeometry(w, h, d));
  return BOX_GEOMETRIES.get(key);
}

function shapeMesh(pts, depth, mat) {
  const sh = new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b)));
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  return new THREE.Mesh(g, mat);
}

function regTexture(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#1d3c78'; g.font = 'bold 44px sans-serif'; g.textBaseline = 'middle'; g.fillText(text, 8, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export const TRAINER = {
  span: 11.0, length: 8.3, height: 2.7,
  // knots, from the 172S POH ballpark
  vs0: 40, vs1: 48, vr: 55, vy: 74, vno: 129, vne: 163, cruise: 120, climbFpm: 700,
  lights: {
    left: [-5.54, 2.31, -1.55], right: [5.54, 2.31, -1.55], tail: [0, 1.32, 3.53], beacon: [0, 2.72, 3.21],
    landing: [-2.4, 2.22, -1.82], taxi: [-2.75, 2.23, -1.80],
  },
};

// The same lamps in the spec format of the engine helper's LightRig (feature/reel-engine web/js/lights.js PRESETS),
// so the player airplane can switch to that framework when it lands on master without moving any lamp. Taxi light
// sits in the LEFT wing leading edge beside the landing light, as on the reference airplane.
export function trainerLightSpec() {
  const T = TRAINER.lights;
  return [
    { id: 'navL', role: 'nav', pos: T.left, color: 'red', lens: [0.08, 0.1, 0.18], strong: true },
    { id: 'navR', role: 'nav', pos: T.right, color: 'green', lens: [0.08, 0.1, 0.18], strong: true },
    { id: 'navTail', role: 'nav', pos: T.tail, color: 'white', lens: [0.08, 0.08, 0.06] },
    { id: 'strobeL', role: 'strobe', pos: [T.left[0], T.left[1], T.left[2] + 0.15], color: 'strobe', lens: [0.06, 0.06, 0.1], strong: true },
    { id: 'strobeR', role: 'strobe', pos: [T.right[0], T.right[1], T.right[2] + 0.15], color: 'strobe', lens: [0.06, 0.06, 0.1], strong: true },
    { id: 'beacon', role: 'beacon', pos: T.beacon, color: 'aviRed', lens: [0.12, 0.12, 0.12], strong: true },
    { id: 'landing', role: 'landing', pos: T.landing, color: 'white', lens: [0.16, 0.12, 0.04], strong: true },
    { id: 'taxi', role: 'taxi', pos: T.taxi, color: 'white', lens: [0.14, 0.1, 0.04] },
  ];
}

// When each lamp is lit (same rules as docs/VEHICLE-LIGHTS.md on feature/reel-engine): nav + beacon with the engine
// running (beacon before start, AIM 4-3-23), strobes entering the runway / rolling and in flight, landing light on the
// takeoff roll and below 1,000 ft AGL, taxi light on the ground while moving or about to.
export function trainerLightRules({ running, onGround, speed, agl, onRunway = true, switches = {} }) {
  const automatic = {
    nav: running, beacon: running,
    strobe: running && (!onGround || onRunway || speed > 15),
    landing: running && (onGround ? speed > 10 : agl < 305),
    taxi: running && onGround,
  };
  return Object.fromEntries(Object.entries(automatic).map(([name, active]) =>
    [name, switches[name] ?? active]));
}

export const TRAINER_PATTERNS = ['stripes', 'swoosh', 'two-tone', 'ribbon', 'chevron'];
export const TRAINER_PALETTES = [
  { base: 0xf4f4ef, primary: 0x1d3c78, accent: 0xc9a227, trim: 0xe8e7e0 },
  { base: 0xfffaf0, primary: 0xa3292f, accent: 0x303f56, trim: 0xe2d8cd },
  { base: 0xf5f7f4, primary: 0x176b72, accent: 0xd0a446, trim: 0xe4e8e7 },
  { base: 0xf9f8f3, primary: 0x55437b, accent: 0x9cb8d3, trim: 0xe0dbe6 },
  { base: 0xeeeae0, primary: 0x386443, accent: 0xb77c36, trim: 0xd4d5cf },
];

export function seededTrainerLivery(seed, index = 0) {
  let hash = 2166136261;
  for (const char of String(seed)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  const offset = hash % TRAINER_PATTERNS.length;
  return {
    registration: `N0${((hash + index * 7919) % 46656).toString(36).toUpperCase().padStart(3, '0')}`,
    pattern: TRAINER_PATTERNS[(offset + index) % TRAINER_PATTERNS.length],
    colors: TRAINER_PALETTES[(offset + index) % TRAINER_PALETTES.length],
  };
}

export function poseTrainerControls(model, { flaps = 0, roll = 0, pitch = 0, yaw = 0, steer = 0, trim = 0 } = {}) {
  const bounded = n => Math.max(-1, Math.min(1, Number.isFinite(n) ? n : 0));
  for (const f of model.flaps) f.rotation.x = Math.max(0, Math.min(30, flaps)) * Math.PI / 180;
  model.ailerons.forEach((a, i) => { a.rotation.x = (i === 0 ? 1 : -1) * bounded(roll) * 0.22; });
  model.elev.rotation.x = -bounded(pitch) * 0.23;
  model.rud.rotation.y = bounded(yaw) * 0.28;
  model.trimTab.rotation.x = bounded(trim) * 0.15;
  model.noseWheel.rotation.y = bounded(steer) * 0.35;
  for (const yoke of model.yokes) { yoke.rotation.z = -bounded(roll) * 0.35; yoke.position.z = -2.38 + bounded(pitch) * 0.09; }
  model.pedals.forEach((p, i) => { p.rotation.x = bounded(yaw) * (i % 2 ? -0.2 : 0.2); });
}

export function setTrainerInstruments(model, { speed = 0, altitude = 0, verticalSpeed = 0, heading = 0,
  pitch = 0, roll = 0, yaw = 0, rpm = 0, fuel = 1, oilTemp = 0, oilPressure = 0, amperage = 0, flaps = 0 } = {}) {
  const v = (n, max) => Math.max(0, Math.min(1, n / max));
  const values = {
    airspeed: v(speed * 1.94384, 160), attitude: pitch + roll, altimeter: (altitude * 3.28084 % 1000) / 1000,
    turn: yaw, heading: (heading % 360) / 360, vsi: Math.max(-1, Math.min(1, verticalSpeed / 10)),
    tach: v(rpm, 3000), fuel: fuel, oilTemp, oilPressure, ammeter: amperage,
  };
  for (const [name, needle] of Object.entries(model.instruments)) {
    const value = Math.max(-1, Math.min(1, values[name] || 0));
    needle.rotation.z = name === 'attitude' || name === 'turn' || name === 'vsi'
      ? -value * 1.3 : -2.3 + Math.max(0, value) * 4.6;
  }
  model.cockpit.flapIndicator.rotation.z = -(flaps / 30) * 1.2;
  model.cockpit.flapSwitch.rotation.x = (flaps / 30) * 0.45;
  model.cockpit.throttleLever.position.z = -2.31 + v(rpm, 3000) * 0.08;
}

export function buildTrainer({ registration, reg, pattern = 'stripes', colors = {}, stripe, stripe2, doorOpen = false, detail = 'near' } = {}) {
  const mark = registration ?? reg ?? 'N0WRN';
  const base = colors.base ?? 0xf4f4ef;
  const primary = colors.primary ?? stripe ?? 0x1d3c78;
  const accent = colors.accent ?? stripe2 ?? 0xc9a227;
  const g = new THREE.Group();
  const white = L(base), dark = L(0x22262b),
    glass = new THREE.MeshPhysicalMaterial({ color: 0x2b4256, transparent: true, opacity: 0.55, side: THREE.DoubleSide, roughness: 0.05, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05 }),
    tire = L(0x151515), metal = L(0xa9adb1);
  const s1 = L(primary), s2 = L(accent);
  const add = (m, x, y, z, rx = 0, ry = 0, rz = 0) => { m.position.set(x, y, z); m.rotation.set(rx, ry, rz); if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } g.add(m); return m; };
  const box = (w, h, d, m) => new THREE.Mesh(sharedBox(w, h, d), m);
  // fuselage: cowling, cabin, tapering tail cone
  const cowlProfile = [[0, -4.19], [0.32, -4.18], [0.42, -4.03], [0.50, -3.58], [0.55, -2.82], [0.55, -2.66], [0, -2.66]];
  const cowling = new THREE.Mesh(new THREE.LatheGeometry(cowlProfile.map(([r, z]) => new THREE.Vector2(r, z)), 20), white);
  cowling.geometry.rotateX(Math.PI / 2); cowling.scale.y = 0.86;
  cowling.name = 'cowling-shell';
  add(cowling, 0, 1.27, 0);
  for (const s of [-1, 1]) {
    const inlet = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), dark);
    inlet.name = `air-inlet-${s < 0 ? 'left' : 'right'}`;
    inlet.scale.set(0.14, 0.11, 0.012); add(inlet, s * 0.23, 1.13, -4.17);
  }
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.28, 8), dark);
  exhaust.name = 'exhaust'; add(exhaust, -0.29, 0.82, -3.86, Math.PI / 2);
  // Cabin shell: floor, roof, lower doors, and narrow window posts instead of a solid box.
  add(box(1.16, 0.18, 2.7, white), 0, 0.88, -1.6);
  add(box(1.16, 0.13, 2.7, white), 0, 2.12, -1.6);
  for (const s of [-1, 1]) {
    add(box(0.06, 0.62, 2.7, white), s * 0.57, 1.15, -1.6);
    for (const z of [-2.75, -0.88, -0.3]) add(box(0.07, 0.67, 0.08, white), s * 0.57, 1.81, z);
  }
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.62, 3.5, 4, 1), white);
  cone.geometry.rotateY(Math.PI / 4); cone.scale.set(1.12, 1, 1.1);
  add(cone, 0, 1.45, 1.5, Math.PI / 2 - 0.06);
  // windows: windshield, side windows (both doors), rear window behind the wing
  add(box(1.0, 0.75, 0.06, glass), 0, 1.95, -2.75, -0.95);
  for (const s of [-1, 1]) {
    add(box(0.04, 0.55, 1.3, glass), s * 0.57, 1.8, -1.75);
    const quarter = new THREE.Shape();
    quarter.moveTo(0.28, 1.53); quarter.lineTo(0.92, 1.54);
    quarter.lineTo(0.80, 2.02); quarter.lineTo(0.46, 2.02); quarter.closePath();
    const rearGlass = new THREE.Mesh(new THREE.ExtrudeGeometry(quarter, { depth: 0.045, bevelEnabled: false }), glass);
    rearGlass.geometry.rotateY(Math.PI / 2); rearGlass.position.x = s < 0 ? -0.595 : 0.55;
    rearGlass.name = 'rear-quarter-window'; g.add(rearGlass);
  }
  add(box(0.8, 0.35, 0.06, glass), 0, 2.0, -0.2, 0.9);
  // cabin interior seen from the cockpit view: instrument panel + glareshield, two front seats
  add(box(1.04, 0.42, 0.12, dark), 0, 1.5, -2.5);
  add(box(1.04, 0.05, 0.3, L(0x15171a)), 0, 1.73, -2.55);
  for (const s of [-1, 1]) add(box(0.42, 0.7, 0.12, L(0x3a3f47)), s * 0.27, 1.2, -1.2, 0.12);
  // Livery geometry: five simple paint layouts, with a separate generated registration texture per aircraft.
  const paint = {
    stripes: [0.12, 0.06, 0, 0],
    swoosh: [0.16, 0.045, 0.07, -0.025],
    'two-tone': [0.31, 0.045, 0, 0],
    ribbon: [0.085, 0.085, -0.03, 0.03],
    chevron: [0.11, 0.055, -0.06, 0.06],
  }[pattern] || [0.12, 0.06, 0, 0];
  const paintBand = (side, material, label, height, yOffset) => {
    const segment = box(0.02, height, 2.5, material);
    segment.name = `paint-${label}-${side}`;
    add(segment, side * 0.605, 1.06 + yOffset, -1.5);
  };
  const regMap = regTexture(mark);
  for (const s of [-1, 1]) {
    paintBand(s, s1, 'main', paint[0], paint[2]);
    paintBand(s, s2, 'trim', paint[1], paint[3] - 0.14);
    if (pattern === 'two-tone') add(box(0.015, 0.22, 2.6, s1), s * 0.60, 0.91, -1.45);
    if (pattern === 'chevron') {
      const slash = add(box(0.022, 0.075, 0.8, s2), s * 0.60, 1.04, -1.22);
      slash.rotation.x = 0.55;
    }
    const r = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.4), new THREE.MeshStandardMaterial({ map: regMap, roughness: 0.8, transparent: true }));
    r.rotation.y = s * Math.PI / 2; r.position.set(s * 0.47, 1.55, 2.3); g.add(r);
  }
  // doors on both sides (outline seams); the right one can swing open for the jumper
  for (const s of [-1, 1]) add(box(0.02, 1.0, 0.03, dark), s * 0.575, 1.45, -2.25), add(box(0.02, 1.0, 0.03, dark), s * 0.575, 1.45, -1.0);
  const doorR = new THREE.Group(); doorR.position.set(0.58, 1.42, -2.25); g.add(doorR);
  const dp = box(0.04, 0.57, 1.2, white); dp.position.set(0, -0.22, 0.62); doorR.add(dp);
  const dw = box(0.05, 0.5, 0.9, glass); dw.position.set(0, 0.3, 0.6); doorR.add(dw);
  if (doorOpen) doorR.rotation.y = 1.25;
  // wing (dihedral ~1.7 deg), rectangular inboard / tapered outboard, flaps and ailerons as separate parts
  const wing = new THREE.Group(); wing.position.set(0, 2.15, -1.05); g.add(wing);
  const flaps = [], ailerons = [], elevators = [], seats = [], yokes = [], pedals = [], doors = [], lampHousings = [];
  for (const s of [-1, 1]) {
    const half = new THREE.Group(); half.rotation.z = s * 0.03; wing.add(half);
    const inb = box(2.6, 0.16, 1.2, white); inb.position.set(s * 1.3, 0, -0.2); half.add(inb);
    const outerOutline = new THREE.Shape();
    outerOutline.moveTo(s * 2.6, -0.8);
    outerOutline.lineTo(s * 5.5, -0.45);
    outerOutline.lineTo(s * 5.5, 0.46);
    outerOutline.lineTo(s * 2.6, 0.8);
    outerOutline.closePath();
    const outb = new THREE.Mesh(new THREE.ExtrudeGeometry(outerOutline, { depth: 0.14, bevelEnabled: false }), white);
    outb.geometry.translate(0, 0, -0.07); outb.geometry.rotateX(Math.PI / 2);
    outb.name = 'tapered-outer-wing'; half.add(outb);
    const tip = box(0.09, 0.14, 0.91, white); tip.position.set(s * 5.48, 0, 0); half.add(tip);
    const fl = new THREE.Group(); fl.position.set(s * 1.6, -0.02, 0.4); half.add(fl);
    const fp = box(2.0, 0.06, 0.4, white); fp.position.set(0, 0, 0.2); fl.add(fp);
    flaps.push(fl);
    const ail = new THREE.Group(); ail.position.set(s * 4.4, -0.02, 0.29); half.add(ail);
    const ap = box(1.8, 0.05, 0.30, white); ap.position.z = 0.15; ail.add(ap);
    ailerons.push(ail);
    const bs = box(0.04, 0.17, 0.88, s1); bs.position.set(s * 5.5, 0, 0); half.add(bs);
  }
  // one lift strut per side, fuselage bottom to the wing
  for (const s of [-1, 1]) {
    const a = new THREE.Vector3(s * 0.55, 0.85, -1.05), b = new THREE.Vector3(s * 2.65, 2.06, -1.1);
    const st = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, a.distanceTo(b)), metal);
    st.position.copy(a).add(b).multiplyScalar(0.5); st.lookAt(b); g.add(st);
  }
  // swept fin with dorsal fillet and rudder, tailplane with elevators and a trim tab
  const fin = shapeMesh([[0, 0], [1.4, 0], [1.45, 1.2], [0.95, 1.2], [0.2, 0.25]], 0.08, white);
  fin.rotation.y = -Math.PI / 2; fin.position.set(0, 1.55, 2.1); g.add(fin);
  const rud = box(0.06, 1.1, 0.35, s1); rud.position.set(0, 2.15, 3.55); g.add(rud);
  const tp = box(3.4, 0.08, 0.75, white); tp.position.set(0, 1.42, 2.9); g.add(tp);
  const elev = new THREE.Group(); elev.position.set(0, 1.42, 3.27); g.add(elev);
  for (const s of [-1, 1]) {
    const e = new THREE.Group(); e.position.x = s * 0.82; elev.add(e);
    const ep = box(1.62, 0.05, 0.4, white); ep.position.z = 0.2; e.add(ep);
    elevators.push(e);
  }
  const trimTab = new THREE.Group(); trimTab.position.set(0.6, 0, 0.4); elevators[1].add(trimTab);
  const tab = box(0.5, 0.03, 0.12, dark); tab.position.z = 0.06; trimTab.add(tab);
  // fixed tricycle gear: spring-steel mains with wheel fairings, nose strut; a step on the right main leg
  for (const s of [-1, 1]) {
    const a = new THREE.Vector3(s * 0.45, 0.8, -0.75), b = new THREE.Vector3(s * 1.22, 0.32, -0.7);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.04, a.distanceTo(b)), dark); leg.position.copy(a).add(b).multiplyScalar(0.5); leg.lookAt(b); g.add(leg);
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.14, 12), tire), s * 1.25, 0.21, -0.7, 0, 0, Math.PI / 2);
    const fair = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 6), white); fair.scale.set(0.45, 0.7, 1.4); add(fair, s * 1.25, 0.28, -0.7);
  }
  add(box(0.3, 0.04, 0.22, dark), 0.85, 0.62, -0.72);       // jump step on the right leg
  const noseWheel = new THREE.Group(); noseWheel.position.set(0, 0.55, -3.35); g.add(noseWheel);
  const noseLeg = box(0.08, 0.75, 0.08, metal); noseLeg.position.y = 0; noseWheel.add(noseLeg);
  const noseTire = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.12, 12), tire);
  noseTire.rotation.z = Math.PI / 2; noseTire.position.y = -0.36; noseWheel.add(noseTire);
  // propeller: spinner, two blades, and a faint disc at speed
  const prop = new THREE.Group(); prop.position.set(0, 1.18, -4.25); g.add(prop);
  const sp = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.4, 12), white); sp.rotation.x = -Math.PI / 2; sp.position.z = -0.1; prop.add(sp);
  const blade = box(1.9, 0.14, 0.04, dark); prop.add(blade);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.95, 24), new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.9, metalness: 0, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }));
  disc.position.set(0, 1.18, -4.27); g.add(disc);
  // Lamp lenses remain attached to the airframe when the sprites are switched off.
  for (const light of trainerLightSpec()) {
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6),
      new THREE.MeshStandardMaterial({ color: light.color === 'strobe' ? 0xffffff : light.color === 'aviRed' ? 0xcc2020 : light.color,
        emissive: light.color === 'strobe' ? 0xffffff : light.color === 'aviRed' ? 0xcc2020 : light.color, emissiveIntensity: 1.1, roughness: 0.35, metalness: 0 }));
    lens.position.set(...light.pos); lens.name = `lens-${light.id}`; lens.castShadow = true; lens.receiveShadow = true; g.add(lens);
    lampHousings.push(lens);
  }
  // The cockpit is a separate group so its controls can be driven by the flight model.
  const cockpitGroup = new THREE.Group(); cockpitGroup.name = 'trainer-cockpit'; g.add(cockpitGroup);
  const upholstery = L(0x444b50), gauge = L(0x101417), instrument = L(0xd9d8ca);
  if (detail !== 'far') {
  for (const z of [-1.7, -0.55]) for (const x of [-0.28, 0.28]) {
    const seat = new THREE.Group(); seat.position.set(x, 0.95, z); cockpitGroup.add(seat);
    const cushion = box(0.42, 0.12, 0.48, upholstery); seat.add(cushion);
    const back = box(0.42, 0.7, 0.12, upholstery); back.position.set(0, 0.38, 0.2); seat.add(back);
    const headrest = box(0.3, 0.15, 0.12, upholstery); headrest.position.set(0, 0.76, 0.2); seat.add(headrest);
    seats.push(seat);
  }
  for (const x of [-0.28, 0.28]) {
    const yoke = new THREE.Group(); yoke.position.set(x, 1.48, -2.38); cockpitGroup.add(yoke);
    const shaft = box(0.035, 0.035, 0.26, metal); shaft.position.z = 0.13; yoke.add(shaft);
    const grip = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.019, 6, 18, Math.PI), dark);
    grip.rotation.z = Math.PI; grip.position.z = 0.28; yoke.add(grip); yokes.push(yoke);
    for (const dx of [-0.095, 0.095]) {
      const pedal = new THREE.Group(); pedal.position.set(x + dx, 0.45, -2.32); cockpitGroup.add(pedal);
      const pad = box(0.09, 0.17, 0.04, dark); pedal.add(pad); pedals.push(pedal);
    }
  }
  }
  const instruments = {}, cockpit = {};
  if (detail === 'near') {
  const dialNames = ['airspeed', 'attitude', 'altimeter', 'turn', 'heading', 'vsi',
    'tach', 'fuel', 'oilTemp', 'oilPressure', 'ammeter'];
  dialNames.forEach((name, i) => {
    const small = i >= 6, radius = small ? 0.045 : 0.071;
    const x = small ? -0.40 + (i - 6) * 0.17 : -0.39 + (i % 3) * 0.17;
    const y = small ? 1.29 : 1.58 - Math.floor(i / 3) * 0.18;
    const face = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.012, 18), gauge);
    face.name = `instrument-face-${name}`;
    face.rotation.x = Math.PI / 2; face.position.set(x, y, -2.442); cockpitGroup.add(face);
    const needle = new THREE.Group(); needle.name = `instrument-${name}`;
    needle.position.set(x, y, -2.432); cockpitGroup.add(needle);
    const hand = box(0.006, radius * 0.75, 0.006, instrument);
    hand.position.y = radius * 0.3; needle.add(hand); instruments[name] = needle;
  });
  cockpit.radio = new THREE.Group(); cockpit.radio.name = 'radio-stack';
  cockpit.radio.position.set(0.36, 1.46, -2.45); cockpitGroup.add(cockpit.radio);
  for (let i = 0; i < 3; i++) {
    const radio = box(0.22, 0.085, 0.02, gauge); radio.position.y = -i * 0.1; cockpit.radio.add(radio);
    const display = box(0.12, 0.025, 0.005, L(0x385e5a, { emissive: 0x173b32 }));
    display.position.set(0.02, -i * 0.1, 0.014); cockpit.radio.add(display);
  }
  cockpit.compass = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.08, 14), gauge);
  cockpit.compass.name = 'magnetic-compass'; cockpit.compass.position.set(0, 1.78, -2.53); cockpitGroup.add(cockpit.compass);
  for (const [name, x, color] of [['throttleLever', 0.16, 0x171b1e], ['mixtureLever', 0.29, 0xb8191e], ['carbHeat', 0.42, 0xc5c5c1]]) {
    const control = new THREE.Group(); control.name = name; control.position.set(x, 1.19, -2.31);
    const handle = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), L(color)); control.add(handle);
    cockpitGroup.add(control); cockpit[name] = control;
  }
  cockpit.fuelSelector = new THREE.Group(); cockpit.fuelSelector.name = 'fuel-selector';
  cockpit.fuelSelector.position.set(0, 0.93, -1.83); cockpit.fuelSelector.add(box(0.1, 0.03, 0.045, dark)); cockpitGroup.add(cockpit.fuelSelector);
  cockpit.trimWheel = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.014, 6, 16), dark);
  cockpit.trimWheel.name = 'trim-wheel'; cockpit.trimWheel.position.set(0.15, 1.00, -2.39); cockpitGroup.add(cockpit.trimWheel);
  cockpit.flapIndicator = new THREE.Group(); cockpit.flapIndicator.name = 'flap-indicator';
  cockpit.flapIndicator.position.set(0.38, 1.24, -2.46);
  const flapHand = box(0.008, 0.06, 0.008, instrument); flapHand.position.y = 0.03; cockpit.flapIndicator.add(flapHand);
  cockpitGroup.add(cockpit.flapIndicator);
  cockpit.flapSwitch = new THREE.Group(); cockpit.flapSwitch.name = 'flap-switch';
  cockpit.flapSwitch.position.set(0.36, 1.08, -2.36);
  cockpit.flapSwitch.add(box(0.04, 0.11, 0.025, dark)); cockpitGroup.add(cockpit.flapSwitch);
  cockpit.domeLight = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), L(0xffedb2, { emissive: 0x000000 }));
  cockpit.domeLight.name = 'dome-light'; cockpit.domeLight.position.set(0, 2.04, -1.65); cockpitGroup.add(cockpit.domeLight);
  cockpit.panelLight = new THREE.PointLight(0xffddaa, 0, 2.5);
  cockpit.panelLight.name = 'panel-light'; cockpit.panelLight.position.set(0, 1.73, -2.3); cockpitGroup.add(cockpit.panelLight);
  }
  const doorL = new THREE.Group(); doorL.position.set(-0.58, 1.42, -2.25); g.add(doorL);
  const lp = box(0.04, 0.45, 1.2, white); lp.position.set(0, -0.27, 0.62); doorL.add(lp);
  doors.push(doorL, doorR);
  return { group: g, prop, blade, disc, flaps, ailerons, elev, elevators, rud, rudder: rud, trimTab, doorR, doors,
    seats, yokes, pedals, noseWheel, cockpitGroup, cockpit, instruments, lampHousings };
}

// Callers place these groups at an airport apron; the seed gives the same lineup on every visit.
export function buildParkedTrainers({ seed = 'FRR', count = 4, spacing = 12, detail = 'far' } = {}) {
  const n = Math.max(0, Math.min(12, Math.floor(count)));
  return Array.from({ length: n }, (_, i) => {
    const livery = seededTrainerLivery(seed, i);
    const model = buildTrainer({ ...livery, detail });
    model.group.position.x = (i - (n - 1) / 2) * spacing;
    model.blade.visible = true; model.disc.visible = false;
    return { livery, model, group: model.group };
  });
}

// Minimal traffic hook; the airport system can attach a LightRig and call update(simSeconds).
// Position uses the world's easting/northing frame (x=east, z=-north).
export function makeTrainerTraffic({ seed = 'FRR-traffic', center = [0, 0], radius = 350,
  altitude = 300, speed = 38, detail = 'far' } = {}) {
  const model = buildTrainer({ ...seededTrainerLivery(seed, 0), detail });
  const update = t => {
    const theta = t * speed / radius;
    const e = center[0] + radius * Math.cos(theta), n = center[1] + radius * Math.sin(theta);
    model.group.position.set(e, altitude, -n);
    model.group.rotation.y = theta;
    model.group.rotation.z = -0.1;
    model.prop.rotation.z = t * 130;
    model.blade.visible = false; model.disc.visible = true;
    poseTrainerControls(model, { roll: 0.25, pitch: 0, yaw: 0.08 });
    return { e, n, altitude, heading: theta === 0 ? 0 : -theta, lights: { nav: true, beacon: true, strobe: true } };
  };
  return { model, group: model.group, update };
}
