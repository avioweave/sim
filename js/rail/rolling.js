// Rolling stock for the network train: a generic modern North American 6-axle wide-cab road diesel and a mixed
// freight consist (open-top coal hoppers, covered hoppers, boxcars, tank cars, gondolas, centerbeams, intermodal well
// cars). Each unit: merged static geometry per material (few draw calls), trucks that pivot under the body, wheelsets
// that turn with distance, couplers, ladders / grab irons, brake wheel, generic reporting marks with weathering, and
// a far LOD (one box). Paint and marks are made up (WCVR = fictional "Warren County Valley Railway"); no real logos.
import * as THREE from 'three';
import { mergeGeometries } from '../../vendor/three/addons/utils/BufferGeometryUtils.js';

const L = (c, o = {}) => new THREE.MeshLambertMaterial({ color: c, ...o });
const MAT = {
  steel: L(0x2a2c2f), truck: L(0x1c1d1f), wheel: L(0x3b3530), rail: L(0x7d7f82), yellow: L(0xf2c12e), glass: L(0x1d2a36, { emissive: 0x05080c, transparent: true, opacity: 0.35, depthWrite: false }),
  grille: L(0x1a1b1d), white: L(0xe8e8e2), black: L(0x0e0e10), safety: L(0xe8e2d0), hose: L(0x111111),
};
const bodyMats = new Map();
function bodyMat(c) { if (!bodyMats.has(c)) bodyMats.set(c, L(c)); return bodyMats.get(c); }

// collects transformed primitive geometries per material key, then merges them into one mesh per material
class Parts {
  constructor() { this.by = new Map(); }
  add(key, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    const g = geo.clone().applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const gi = g.index ? g.toNonIndexed() : g;
    if (!this.by.has(key)) this.by.set(key, []);
    this.by.get(key).push(gi);
  }
  box(key, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) { this.add(key, new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz); }
  cyl(key, r1, r2, h, x, y, z, rx = 0, ry = 0, rz = 0, seg = 10) { this.add(key, new THREE.CylinderGeometry(r1, r2, h, seg), x, y, z, rx, ry, rz); }
  merged() { const out = {}; for (const [k, list] of this.by) out[k] = mergeGeometries(list, false); return out; }
}

const GEO_CACHE = new Map();
function cached(key, build) { if (!GEO_CACHE.has(key)) GEO_CACHE.set(key, build()); return GEO_CACHE.get(key); }

// reporting marks + weathering streaks on a transparent decal (one per car side)
function decalTex(text, sub, w = 512, h = 128, opts = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  // grime streaks (weathering)
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * w, len = h * (0.3 + Math.random() * 0.7);
    g.fillStyle = `rgba(${60 + Math.random() * 40},${45 + Math.random() * 25},${30 + Math.random() * 20},${0.05 + Math.random() * 0.12})`;
    g.fillRect(x, h - len, 2 + Math.random() * 6, len);
  }
  const grd = g.createLinearGradient(0, h * 0.6, 0, h); grd.addColorStop(0, 'rgba(70,55,40,0)'); grd.addColorStop(1, 'rgba(70,55,40,0.35)');
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  g.fillStyle = opts.ink || 'rgba(240,240,232,0.92)';
  g.font = `bold ${Math.round(h * 0.22)}px sans-serif`; g.textBaseline = 'top';
  g.fillText(text, w * 0.05, h * 0.12);
  if (sub) { g.font = `${Math.round(h * 0.11)}px sans-serif`; g.fillText(sub, w * 0.05, h * 0.42); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function decals(group, len, height, y, halfW, text, sub, opts) {
  const mat = new THREE.MeshLambertMaterial({ map: decalTex(text, sub, 512, 128, opts), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const s of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(len, height), mat);
    p.position.set(s * (halfW + 0.012), y, 0); p.rotation.y = s * Math.PI / 2;
    group.add(p);
  }
}

// truck: frame + springs + brake cylinders as merged geometry; wheelsets separate so they can turn
function truck(axles, spacing, r, frameKey = 'truck') {
  const g = new THREE.Group();
  const geo = cached(`truck${axles}`, () => {
    const P = new Parts();
    const len = spacing * (axles - 1) + 1.4;
    for (const s of [-1, 1]) {
      P.box(frameKey, 0.22, 0.42, len, s * 1.05, r + 0.05, 0);
      for (let i = 0; i < axles; i++) {
        const z = -spacing * (axles - 1) / 2 + i * spacing;
        P.box('steel', 0.3, 0.22, 0.3, s * 1.05, r - 0.02, z);                         // journal box
        if (i < axles - 1 || axles === 2) P.cyl('steel', 0.09, 0.09, 0.32, s * 1.05, r + 0.42, z + (axles === 2 ? 0 : spacing / 2), 0, 0, 0, 8);   // springs
        P.cyl('steel', 0.11, 0.11, 0.24, s * 1.27, r + 0.12, z + 0.3, 0, 0, Math.PI / 2, 8);                     // brake cylinder
      }
    }
    P.box(frameKey, 2.0, 0.3, 0.5, 0, r + 0.2, 0);    // bolster
    return P.merged();
  });
  for (const [k, gg] of Object.entries(geo)) g.add(new THREE.Mesh(gg, MAT[k]));
  const wgeo = cached(`wheelset${r}`, () => {
    const P = new Parts();
    for (const s of [-1, 1]) P.cyl('wheel', r, r, 0.14, s * 0.75, 0, 0, 0, 0, Math.PI / 2, 14);
    P.cyl('steel', 0.08, 0.08, 1.6, 0, 0, 0, 0, 0, Math.PI / 2, 6);
    for (const s of [-1, 1]) P.box('steel', 0.03, r * 1.4, 0.08, s * 0.83, 0, 0);       // a spoke mark so turning shows
    return P.merged();
  });
  g.userData.wheels = [];
  for (let i = 0; i < axles; i++) {
    const w = new THREE.Group(); w.position.set(0, r, -spacing * (axles - 1) / 2 + i * spacing);
    for (const [k, gg] of Object.entries(wgeo)) w.add(new THREE.Mesh(gg, MAT[k]));
    g.add(w); g.userData.wheels.push(w);
  }
  g.userData.r = r;
  return g;
}

function farBox(len, w, h, color) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h - 0.9, len), bodyMat(color));
  m.position.y = 0.9 + (h - 0.9) / 2;
  return m;
}

// ------------------------------------------------------------------ locomotive (local -z forward, y = 0 at rail top)
export function makeLoco(number = 4417, colors = { body: 0x2d3f57, stripe: 0xf2a623 }) {
  const len = 22.3;
  const unit = new THREE.Group();
  const lod = new THREE.LOD();
  const near = new THREE.Group();
  const geo = cached('loco', () => {
    const P = new Parts();
    P.box('steel', 3.1, 0.38, 21.2, 0, 1.6, 0);                                   // underframe / deck
    P.box('steel', 2.6, 1.05, 6.2, 0, 0.95, 0.2);                                 // fuel tank
    P.box('body', 3.1, 1.35, 1.7, 0, 2.47, -9.9);                                 // wide-cab nose
    P.box('body', 3.1, 0.25, 1.4, 0, 3.25, -9.75, -0.35);                         // sloped nose top
    P.box('body', 3.1, 2.75, 3.3, 0, 3.15, -7.4);                                 // cab
    P.box('steel', 3.2, 0.12, 3.4, 0, 4.56, -7.4);                                // cab roof
    P.box('body', 2.45, 2.55, 11.2, 0, 3.05, -0.2);                               // long hood
    P.box('body', 2.95, 2.75, 4.2, 0, 3.15, 7.9);                                  // radiator section (wider)
    P.box('grille', 2.97, 1.4, 3.6, 0, 3.3, 7.9);                                  // radiator grilles
    P.box('steel', 2.2, 0.35, 3.6, 0, 4.42, -2.2);                                 // dynamic-brake grid blister
    P.box('grille', 2.25, 0.2, 3.2, 0, 4.62, -2.2);
    for (const x of [-0.7, 0.7]) P.cyl('grille', 0.55, 0.55, 0.12, x, 4.58, 8.7, 0, 0, 0, 14);   // radiator fans
    P.cyl('steel', 0.22, 0.26, 0.5, 0, 4.5, 1.6, 0, 0, 0, 10);                    // exhaust stack
    for (const z of [-0.18, 0, 0.18]) P.cyl('steel', 0.05, 0.08, 0.4, 0.35 + z, 4.8, -7.9, Math.PI / 2, 0, 0, 8);   // horn trumpets on the cab roof
    P.cyl('steel', 0.13, 0.17, 0.2, 0, 3.0, -10.85, 0, 0, 0, 10);                 // bell on the nose
    P.box('glass', 3.12, 0.85, 1.3, 0, 3.9, -8.05);                                // side windows (both sides through the cab)
    P.box('glass', 2.7, 0.8, 0.06, 0, 3.95, -9.06);                                // windshield
    for (const z of [-11.15, 11.15]) {
      P.box('steel', 3.0, 0.9, 0.25, 0, 0.75, z);                                  // pilot / end sill
      P.box('steel', 0.3, 0.3, 0.7, 0, 1.0, z + Math.sign(z) * 0.4);              // coupler
      for (const x of [-0.9, 0.9]) P.cyl('hose', 0.04, 0.04, 0.6, x, 1.0, z + Math.sign(z) * 0.1, 0.5 * Math.sign(z), 0, 0, 6);   // MU / air hoses
    }
    P.box('steel', 3.0, 0.5, 0.4, 0, 0.45, -11.3, 0.6);                            // snowplow
    // handrails (both sides) with stanchions, steps at the corners
    for (const s of [-1, 1]) {
      P.box('safety', 0.05, 0.05, 15.8, s * 1.48, 2.85, 2.6);
      for (let z = -5.2; z <= 10.6; z += 1.6) P.box('safety', 0.04, 1.05, 0.04, s * 1.48, 2.33, z);
      for (const z of [-10.6, 10.6]) for (let k = 0; k < 3; k++) P.box('yellow', 0.5, 0.05, 0.25, s * 1.3, 0.55 + k * 0.38, z);
    }
    for (const x of [-1.0, 1.0]) P.box('black', 0.6, 0.18, 0.03, x * 0.75, 4.25, -9.08);   // number boards
    return P.merged();
  });
  const mats = { ...MAT, body: bodyMat(colors.body) };
  for (const [k, g] of Object.entries(geo)) near.add(new THREE.Mesh(g, mats[k]));
  // nose and side stripes (generic scheme)
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.14, 0.32, 21.0), bodyMat(colors.stripe)); stripe.position.y = 2.05; near.add(stripe);
  const chev = new THREE.Mesh(new THREE.BoxGeometry(3.12, 0.3, 0.05), bodyMat(colors.stripe)); chev.position.set(0, 2.6, -10.76); near.add(chev);
  decals(near, 3.0, 1.0, 3.35, 1.55, `WCVR ${number}`, '', { ink: 'rgba(245,240,220,0.95)' });
  const ft = truck(3, 2.0, 0.53), rt = truck(3, 2.0, 0.53);
  ft.position.z = -6.9; rt.position.z = 6.9;
  near.add(ft, rt);
  lod.addLevel(near, 0);
  lod.addLevel(farBox(len, 3.1, 4.6, colors.body), 350);
  unit.add(lod);
  unit.userData = { len, truckC: 6.9, trucks: [ft, rt], kind: 'loco' };
  return unit;
}

// ------------------------------------------------------------------ freight cars
const CAR_TYPES = {
  hopper: { len: 16.3, h: 3.9, colors: [0x2b2b2b, 0x4a3426, 0x3a3f44, 0x5a2a20] },
  covered: { len: 18.0, h: 4.6, colors: [0x9ea3a6, 0xb8b2a2, 0x5b6770, 0x7a7262] },
  box: { len: 17.7, h: 4.7, colors: [0x6b3b2a, 0x31523e, 0x7a4a24, 0x2f4a6b, 0x8a2f22] },
  tank: { len: 17.9, h: 4.5, colors: [0x15171a, 0x15171a, 0x8a8f94] },
  gondola: { len: 16.5, h: 2.7, colors: [0x3b2f28, 0x2d3236, 0x4b3a2c] },
  centerbeam: { len: 22.0, h: 4.9, colors: [0x6b5a45, 0x4a4f55] },
  intermodal: { len: 21.0, h: 5.6, colors: [0x2d3236, 0x4a4f55] },
};
const CONTAINER = [0xb03a2e, 0x2e5fa0, 0x7d8a2e, 0xd2a12f, 0x5e5e60, 0xe1e1dc];

export function makeCar(kind, i) {
  const T = CAR_TYPES[kind];
  const color = T.colors[i % T.colors.length];
  const len = T.len, tc = len / 2 - 2.3;
  const unit = new THREE.Group();
  const lod = new THREE.LOD();
  const near = new THREE.Group();
  const geo = cached('car:' + kind, () => {
    const P = new Parts();
    P.box('steel', 2.9, 0.3, len - 0.6, 0, 1.15, 0);                              // underframe / center sill
    for (const z of [-len / 2, len / 2]) { P.box('steel', 0.3, 0.3, 0.7, 0, 0.9, z + Math.sign(z) * 0.15); P.box('steel', 2.8, 0.35, 0.2, 0, 1.0, z - Math.sign(z) * 0.2); }
    if (kind === 'hopper') {
      P.box('body', 3.15, 2.5, len - 1.2, 0, 2.55, 0);
      for (const z of [-len / 4, 0, len / 4]) P.box('body', 2.4, 0.9, 2.2, 0, 1.0, z, 0, Math.PI / 4 * 0, 0);   // discharge bays
      P.box('load', 2.95, 0.35, len - 1.5, 0, 3.65, 0);                            // coal heaped in the top
      for (let z = -len / 2 + 1.4; z < len / 2 - 1; z += 1.3) for (const s of [-1, 1]) P.box('body', 0.08, 2.4, 0.12, s * 1.6, 2.55, z);   // side posts
    } else if (kind === 'covered') {
      P.box('body', 3.1, 3.0, len - 1.0, 0, 2.95, 0);
      P.add('body', new THREE.CylinderGeometry(1.55, 1.55, len - 1.0, 12, 1, false, -Math.PI / 2, Math.PI), 0, 4.45, 0, Math.PI / 2, 0, 0);
      for (const z of [-len / 3, 0, len / 3]) P.box('body', 2.0, 0.8, 1.8, 0, 1.1, z);
      P.box('steel', 0.7, 0.05, len - 2, 0, 6.0 - 0.95, 0);                         // roof walk / hatches line
    } else if (kind === 'box') {
      P.box('body', 3.2, 3.4, len - 0.9, 0, 3.05, 0);
      for (const s of [-1, 1]) { P.box('body', 0.06, 3.0, 3.0, s * 1.63, 2.95, 0); P.box('steel', 0.06, 0.08, 3.6, s * 1.64, 4.55, 0); P.box('steel', 0.07, 3.0, 0.08, s * 1.64, 2.95, 1.5); }   // sliding doors + track
      for (let z = -len / 2 + 1.0; z < len / 2 - 0.6; z += 0.9) for (const s of [-1, 1]) P.box('body', 0.05, 3.3, 0.08, s * 1.62, 3.05, z);  // ribs
    } else if (kind === 'tank') {
      P.cyl('body', 1.5, 1.5, len - 1.6, 0, 2.75, 0, Math.PI / 2, 0, 0, 16);
      for (const z of [-(len - 1.6) / 2, (len - 1.6) / 2]) P.add('body', new THREE.SphereGeometry(1.5, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0, 2.75, z, Math.sign(z) * Math.PI / 2, 0, 0);
      P.cyl('steel', 0.45, 0.45, 0.5, 0, 4.4, 0, 0, 0, 0, 12);                      // dome / valves
      P.box('steel', 1.6, 0.05, 2.2, 0, 4.3, 0);                                     // platform
    } else if (kind === 'gondola') {
      for (const s of [-1, 1]) P.box('body', 0.12, 1.4, len - 0.8, s * 1.5, 1.95, 0);
      for (const z of [-1, 1]) P.box('body', 3.1, 1.4, 0.12, 0, 1.95, z * (len / 2 - 0.4));
      P.box('steel', 2.9, 0.1, len - 0.8, 0, 1.3, 0);
      P.box('load', 2.6, 0.35, len - 1.6, 0, 1.6, 0);                               // scrap / steel load
    } else if (kind === 'centerbeam') {
      P.box('steel', 0.3, 3.6, len - 1.2, 0, 3.0, 0);                                // centre beam
      P.box('steel', 3.0, 0.2, 0.3, 0, 4.85, 0);
      for (const z of [-1, 1]) P.box('steel', 3.0, 3.8, 0.2, 0, 3.05, z * (len / 2 - 0.6));   // bulkheads
      for (const s of [-1, 1]) P.box('load', 1.25, 3.2, len - 1.8, s * 0.8, 2.9, 0);   // bundled lumber
    } else if (kind === 'intermodal') {
      P.box('steel', 0.3, 1.0, len - 1.0, -1.35, 1.0, 0); P.box('steel', 0.3, 1.0, len - 1.0, 1.35, 1.0, 0);   // well sides
    }
    // ladders and grab irons at the four corners, brake wheel on the B end
    for (const s of [-1, 1]) for (const z of [-1, 1]) for (let k = 0; k < 5; k++) P.box('safety', 0.42, 0.035, 0.035, s * 1.35, 1.4 + k * 0.4, z * (len / 2 - 0.35));
    P.add('steel', new THREE.TorusGeometry(0.3, 0.03, 6, 14), 0.6, 3.2, len / 2 - 0.22);
    return P.merged();
  });
  const mats = { ...MAT, body: bodyMat(color), load: bodyMat(kind === 'hopper' ? 0x111111 : kind === 'centerbeam' ? 0xc8a46a : 0x5a4a3c) };
  for (const [k, g] of Object.entries(geo)) near.add(new THREE.Mesh(g, mats[k]));
  if (kind === 'intermodal') {       // double-stacked containers in the well
    for (const [y, h, c] of [[1.4, 2.6, CONTAINER[i % 6]], [4.0, 2.9, CONTAINER[(i + 3) % 6]]]) {
      const ct = new THREE.Mesh(new THREE.BoxGeometry(2.45, h, len - 2.2 - (y > 2 ? 0 : 0)), bodyMat(c)); ct.position.y = y + h / 2; near.add(ct);
    }
  }
  if (kind !== 'centerbeam' && kind !== 'intermodal') {
    const marks = `WCVX ${100200 + i * 37}`;
    decals(near, Math.min(4.5, len * 0.3), kind === 'gondola' ? 1.0 : 1.2, kind === 'gondola' ? 2.1 : 2.6, kind === 'tank' ? 1.52 : kind === 'gondola' ? 1.57 : 1.61, marks, `CAPY ${kind === 'tank' ? '30000 GAL' : '263000'}  LD LMT`);
  }
  const ft = truck(2, 1.78, 0.46), rt = truck(2, 1.78, 0.46);
  ft.position.z = -tc; rt.position.z = tc;
  near.add(ft, rt);
  lod.addLevel(near, 0);
  lod.addLevel(farBox(len - 0.4, 3.1, T.h, color), 300);
  unit.add(lod);
  unit.userData = { len, truckC: tc, trucks: [ft, rt], kind };
  return unit;
}

// a mixed train typical of the line through Front Royal: coal and other bulk, merchandise and some intermodal
export function makeConsist(nCars = 16, nLocos = 2) {
  const order = ['hopper', 'hopper', 'box', 'covered', 'tank', 'hopper', 'gondola', 'box', 'centerbeam', 'covered', 'tank', 'intermodal', 'hopper', 'box', 'gondola', 'covered'];
  const cars = [];
  for (let i = 0; i < nLocos; i++) cars.push(makeLoco(4417 + i * 11));
  for (let i = 0; i < nCars; i++) cars.push(makeCar(order[i % order.length], i));
  return cars;
}
