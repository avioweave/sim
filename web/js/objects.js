// 3D object PTiles from the public sources: street furniture (furn z15), distribution wires (wire z15) and tall
// things (tall z13: transmission towers + their spans, communication masts). Records are described in
// build/objects.py. Objects are instanced per tile, draped on the client terrain (re-draped when finer terrain
// arrives), and animated here: guessed signal cycle, rail crossing gates/flashers tied to the train, aviation lights.
import * as THREE from 'three';
import { RingLayer } from './features.js';
import { faceRotationY, sagPoints, conductorOffsets, signalState, gateDown, approach, dirOf, markerLayout } from './objmath.js';
import { waterTower } from './models/water-tower.js';
import { makeLabel } from './features.js';

export const CONF = ['mapped', 'authoritative', 'inferred'];
const TINT = new THREE.Color(1.0, 0.12, 0.85);
const WHITE = new THREE.Color(1, 1, 1);
const UPV = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------- shared kit (geometries, materials, textures)
let KIT = null;
function signTexture(kind, value) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = kind === 'spd' ? 160 : 128;
  const g = c.getContext('2d');
  if (kind === 'stop') {
    g.fillStyle = '#b3131b'; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#fff'; g.lineWidth = 6;
    g.beginPath();
    for (let i = 0; i < 8; i++) { const a = (Math.PI / 4) * i + Math.PI / 8; const x = 64 + Math.cos(a) * 58, y = 64 + Math.sin(a) * 58; i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.closePath(); g.stroke();
    g.fillStyle = '#fff'; g.font = 'bold 38px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('STOP', 64, 66);
  } else if (kind === 'yield') {
    g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#c4161c';
    g.beginPath(); g.moveTo(4, 10); g.lineTo(124, 10); g.lineTo(64, 122); g.closePath(); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(30, 26); g.lineTo(98, 26); g.lineTo(64, 92); g.closePath(); g.fill();
    g.fillStyle = '#c4161c'; g.font = 'bold 16px Arial'; g.textAlign = 'center'; g.fillText('YIELD', 64, 44);
  } else if (kind === 'spd') {
    g.fillStyle = '#f4f4f0'; g.fillRect(0, 0, 128, 160);
    g.strokeStyle = '#111'; g.lineWidth = 4; g.strokeRect(6, 6, 116, 148);
    g.fillStyle = '#111'; g.textAlign = 'center'; g.font = 'bold 22px Arial'; g.fillText('SPEED', 64, 38); g.fillText('LIMIT', 64, 62);
    g.font = 'bold 64px Arial'; g.fillText(String(value), 64, 128);
  } else if (kind === 'gate') {
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#c8171e' : '#f4f4f0'; g.fillRect(i * 16, 0, 16, 128); }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 2;
  return t;
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.25, 'rgba(255,255,255,0.55)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function kit() {
  if (KIT) return KIT;
  const base = (geo) => { geo.translate(0, 0.5, 0); return geo; };     // unit height, base at y = 0
  const faceN = (geo) => { geo.rotateY(Math.PI); return geo; };          // plane geometries face +z: turn to -z (north)
  const L = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...o });
  const oct = new THREE.CircleGeometry(0.38, 8); oct.rotateZ(Math.PI / 8);
  // octagon UVs from positions so the STOP texture fits
  const fixUV = (geo, r) => { const p = geo.attributes.position, uv = geo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / (2 * r), 0.5 + p.getY(i) / (2 * r)); return geo; };
  fixUV(oct, 0.4);
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.45, 0.39, 0, 0.45, 0.39, 0, 0, -0.39, 0], 3));
  tri.setAttribute('uv', new THREE.Float32BufferAttribute([0.03, 0.92, 0.97, 0.92, 0.5, 0.05], 2));
  tri.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  const flat = new THREE.PlaneGeometry(1, 1); flat.rotateX(-Math.PI / 2);
  const arrow = new THREE.BufferGeometry();
  KIT = {
    geo: {
      cyl: base(new THREE.CylinderGeometry(1, 1, 1, 7, 1)),
      taper: base(new THREE.CylinderGeometry(0.6, 1, 1, 8, 1)),
      box: new THREE.BoxGeometry(1, 1, 1),
      oct: faceN(oct), tri: faceN(tri), rect: faceN(new THREE.PlaneGeometry(1, 1)),
      disc: faceN(new THREE.CircleGeometry(0.13, 12)), backdisc: faceN(new THREE.CircleGeometry(0.2, 12)),
      flat, sphere: new THREE.SphereGeometry(0.5, 10, 6), arrow,
    },
    mat: {
      wood: L(0x6e5a44), galv: L(0x9ca1a6), dark: L(0x2b2d30), green: L(0x1f3a2c), black: L(0x18191b),
      head: L(0x23241f), white: L(0xf0f0ea),
      paint: new THREE.MeshStandardMaterial({ color: 0xf2f2ec, roughness: 0.8, metalness: 0, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -24 }),
      stop: L(0xffffff, { map: signTexture('stop') }), yield: L(0xffffff, { map: signTexture('yield') }),
      gate: L(0xffffff, { map: signTexture('gate') }),
      lamp: new THREE.MeshStandardMaterial({ color: 0xdedbd0, roughness: 0.6, metalness: 0, emissive: 0x000000 }),
      lens: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.1, roughness: 0.35, metalness: 0, toneMapped: false }),
      red: new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2a1a, emissiveIntensity: 1.1, roughness: 0.35, metalness: 0, toneMapped: false }),
      redOff: new THREE.MeshStandardMaterial({ color: 0x3a0d0a, roughness: 0.6, metalness: 0 }),
      pad: L(0x8c877d),
      fence: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.7, metalness: 0.2, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }),
      equip: L(0x7d848a),
      wire: new THREE.LineBasicMaterial({ vertexColors: true, fog: true }),
      lattice: new THREE.LineBasicMaterial({ color: 0x8b9095, fog: true }),
    },
    spd: new Map(),
    glowTex: glowTexture(),
  };
  KIT.mat.glow = new THREE.PointsMaterial({ size: 7, map: KIT.glowTex, vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false, fog: false });
  KIT.mat.marker = new THREE.PointsMaterial({ size: 6, vertexColors: true, sizeAttenuation: false, toneMapped: false, fog: false });
  KIT.mat.sigGlow = new THREE.PointsMaterial({ size: 2.2, map: KIT.glowTex, vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false, fog: false });
  KIT.mat.groundGlow = new THREE.MeshBasicMaterial({ map: KIT.glowTex, transparent: true, depthWrite: false, opacity: 0.55,
    blending: THREE.AdditiveBlending, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -40 });
  KIT.mat.avGlow = new THREE.PointsMaterial({ size: 26, map: KIT.glowTex, color: 0xff2a1a, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false, fog: false });
  return KIT;
}

function speedMat(v) {
  const k = kit();
  let m = k.spd.get(v);
  if (!m) { m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0, map: signTexture('spd', v) }); k.spd.set(v, m); }
  return m;
}

// night: lamp heads glow
export function setObjectsNight(night) {
  const k = kit();
  k.mat.lamp.emissive.setHex(night ? 0xffd27a : 0x000000);
  k.mat.lamp.color.setHex(night ? 0xfff0c0 : 0xdedbd0);
}

// ---------------------------------------------------------------- instancing helper
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();

class Batch {
  constructor() { this.items = new Map(); }
  // place a part: world origin (x, y, z), yaw rotation, local offset (lx, ly, lz), local euler (rx, ry, rz), scale
  add(geoKey, mat, x, y, z, yaw, lx, ly, lz, sx, sy, sz, rx = 0, rz = 0, color = WHITE, ref = null) {
    const k = geoKey + '|' + mat.uuid;
    let it = this.items.get(k);
    if (!it) { it = { geo: kit().geo[geoKey], mat, mats: [], cols: [], refs: [] }; this.items.set(k, it); }
    _q.setFromAxisAngle(UPV, yaw);
    _p.set(lx, ly, lz).applyQuaternion(_q).add(_s.set(x, y, z));
    _e.set(rx, yaw, rz, 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(_p, _q, _s.set(sx, sy, sz));
    it.mats.push(_m.clone());
    it.cols.push(color);
    if (ref) ref.push([it, it.mats.length - 1]);
    return it;
  }
  // a part between two world points (legs, slanted members): unit-height base geometry
  between(geoKey, mat, a, b, w, color = WHITE, ref = null) {
    const k = geoKey + '|' + mat.uuid;
    let it = this.items.get(k);
    if (!it) { it = { geo: kit().geo[geoKey], mat, mats: [], cols: [], refs: [] }; this.items.set(k, it); }
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = d.length();
    _q.setFromUnitVectors(UPV, d.normalize());
    _m.compose(_p.set(a[0], a[1], a[2]), _q, _s.set(w, len, w));
    it.mats.push(_m.clone());
    it.cols.push(color);
    if (ref) ref.push([it, it.mats.length - 1]);
    return it;
  }
  build(group) {
    for (const it of this.items.values()) {
      const im = new THREE.InstancedMesh(it.geo, it.mat, it.mats.length);
      it.mats.forEach((m, i) => { im.setMatrixAt(i, m); im.setColorAt(i, it.cols[i]); });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.castShadow = true; im.receiveShadow = true;
      it.mesh = im;
      group.add(im);
    }
  }
}

function groundY(ctx, e, n, gz) {
  const T = ctx.terrain;
  const h = T.heightRaw(e, n);
  const raw = h === null ? gz / 10 : h;
  return T.href + (raw - T.href) * T.exag;
}

// ---------------------------------------------------------------- base layer with re-draping
class ObjLayer extends RingLayer {
  constructor(name, manifest, opts, app) {
    super(name, manifest, opts);
    this.app = app;
    this.tick = 0;
  }

  settingsKey() {
    const s = this.app.settings;
    return `${s.tint ? 1 : 0}${s.inferredStops ? 1 : 0}${s.inferredWires ? 1 : 0}${s.objects === false ? 0 : 1}`;
  }

  // rebuild everything (settings changed)
  reset() { for (const t of this.tiles.values()) { this.dispose(t); t.built = false; } }

  update(e, n, radius, ctx) {
    const sk = this.settingsKey();
    if (this.sk !== undefined && sk !== this.sk) this.reset();
    this.sk = sk;
    if (this.app.settings.objects === false) radius = -1;
    super.update(e, n, radius, ctx);
    // re-drape a couple of tiles per few frames when finer terrain has arrived under them
    if ((this.tick = (this.tick + 1) % 10) !== 0) return;
    let n2 = 0;
    for (const t of this.tiles.values()) {
      if (!t.obj || t.dz === undefined) continue;
      const dz = ctx.terrain.dataZAt(t.cx, t.cy);
      if (dz > t.dz) { this.redrape(t, ctx); t.dz = dz; if (++n2 >= 2) break; }
    }
  }

  tileCentre(t) {
    const box = this.boxOf(t);
    t.cx = (box[0] + box[2]) / 2; t.cy = (box[1] + box[3]) / 2;
  }

  boxOf(t) {
    if (!t.box) {
      const z = t.z, x = t.x, y = t.y;
      const lat = (yy) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * yy) / 2 ** z))) * 180) / Math.PI;
      const lng = (xx) => (xx / 2 ** z) * 360 - 180;
      const K = (Math.PI / 180) * 6371008.8, C = Math.cos((38.9176 * Math.PI) / 180);
      t.box = [(lng(x) + 78.1905) * K * C, (lat(y + 1) - 38.9176) * K, (lng(x + 1) + 78.1905) * K * C, (lat(y) - 38.9176) * K];
    }
    return t.box;
  }

  redrape(t, ctx) {
    // default: rebuild the tile
    this.dispose(t);
    t.built = false;
    this.tryBuild(t, ctx);
  }

  dispose(t) {
    if (t.obj) {
      this.group.remove(t.obj);
      t.obj.traverse((o) => {
        if (o.isInstancedMesh) o.dispose();
        else if ((o.isLineSegments || o.isPoints || o.isMesh) && o.geometry && !o.userData.sharedGeo) o.geometry.dispose();
      });
      t.obj = null;
    }
  }

  // spans (wires): one LineSegments per tile
  buildSpans(spans, ctx, g, conductors) {
    const s = this.app.settings;
    const pos = [], col = [];
    const dark = new THREE.Color(0x2e2e2c);
    let n = 0;
    for (const sp of spans) {
      const [e0, n0, h0, e1, n1, h1, nc, sag, kind, conf, , a0, a1, spread] = sp;
      if (conf === 2 && !s.inferredWires) continue;
      const g0 = groundY(ctx, e0, n0, 0), g1 = groundY(ctx, e1, n1, 0);
      const c = conf === 2 && s.tint ? TINT : dark;
      const d0 = dirOf(a0), d1 = dirOf(a1);
      const offs = conductorOffsets(kind === 'c' ? 1 : nc, kind === 'c' ? 0 : spread);
      const wires = offs.map(([ox, oy]) => [[e0 + d0[0] * ox, n0 + d0[1] * ox, g0 + h0 + oy], [e1 + d1[0] * ox, n1 + d1[1] * ox, g1 + h1 + oy]]);
      if (kind === 't') wires.push([[e0, n0, g0 + h0 / 0.78], [e1, n1, g1 + h1 / 0.78]]);   // shield wire at the peak
      const L = Math.hypot(e1 - e0, n1 - n0);
      const segs = Math.max(4, Math.min(16, Math.round(L / 12)));
      for (const [a, b] of wires) {
        const pts = sagPoints(a, b, sag, segs);
        for (let i = 0; i < pts.length - 1; i++) {
          pos.push(pts[i][0], pts[i][2], -pts[i][1], pts[i + 1][0], pts[i + 1][2], -pts[i + 1][1]);
          col.push(c.r, c.g, c.b, c.r, c.g, c.b);
        }
      }
      n++;
    }
    if (!pos.length) return 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    const ls = new THREE.LineSegments(geo, kit().mat.wire);
    ls.name = 'wires';
    g.add(ls);
    return n;
  }
}

// ---------------------------------------------------------------- street furniture
export class FurnLayer extends ObjLayer {
  constructor(manifest, opts, app) {
    super('furn', manifest, { radius: 1200, cap: 30, ...opts }, app);
    this.far = this.z < 15;     // z13: one marker per signal intersection / rail crossing, substations
    this.signals = new Set();     // tiles with signal heads
    this.crossings = new Set();
  }

  build(t, ctx) {
    const k = kit();
    const s = this.app.settings;
    const d = t.data;
    const objs = d.o || [];
    if (!objs.length) return false;
    this.tileCentre(t);
    const g = new THREE.Group();
    g.name = 'furn:' + t.k;
    const B = new Batch();
    const lensR = [], lensY = [], lensG = [];
    const heads = [];
    const glows = [];
    const sigGlow = [];
    const anim = [];
    const counts = {};
    const placed = [];
    const markers = [], markerCol = [];
    for (const o of objs) {
      const [typ, e, n, gz, hdg, hdm, conf, , ex] = o;
      if (typ === 'stop' && conf === 2 && !s.inferredStops) continue;
      const tint = conf === 2 && s.tint ? TINT : WHITE;
      const y = groundY(ctx, e, n, gz);
      const x = e, z = -n;
      const h = hdm / 10;
      const yaw = faceRotationY(hdg);
      const ref = [];
      counts[typ] = (counts[typ] || 0) + 1;
      if (typ === 'pole') {
        B.add('cyl', k.mat.wood, x, y - 0.3, z, yaw, 0, 0, 0, 0.13, h + 0.3, 0.13, 0, 0, tint, ref);
        const a = ex.a;
        if (a === '3' || a === '2') B.add('box', k.mat.wood, x, y, z, yaw, 0, h - 0.6, 0, 0.1, 0.1, 2.5, 0, 0, tint, ref);
        else if (a === '1' || a === 's') B.add('box', k.mat.wood, x, y, z, yaw, 0, h - 0.6, 0, 0.09, 0.09, 1.2, 0, 0, tint, ref);
        else if (a === 'c') B.add('box', k.mat.dark, x, y, z, yaw, 0, h - 2.5, 0, 0.12, 0.12, 0.3, 0, 0, tint, ref);
        if (ex.tf) B.add('cyl', k.mat.galv, x, y, z, yaw, 0.38, h - 2.4, 0, 0.26, 0.8, 0.26, 0, 0, tint, ref);
      } else if (typ === 'lamp') {
        if (ex.k === 'deco') {
          B.add('cyl', k.mat.green, x, y - 0.2, z, yaw, 0, 0, 0, 0.09, h - 0.3, 0.09, 0, 0, tint, ref);
          B.add('box', k.mat.lamp, x, y, z, yaw, 0, h - 0.25, 0, 0.36, 0.55, 0.36, 0, 0, tint, ref);
          B.add('box', k.mat.green, x, y, z, yaw, 0, h + 0.08, 0, 0.46, 0.1, 0.46, 0, 0, tint, ref);
          glows.push([x, y + h - 0.25, z, 0]);
        } else {
          B.add('cyl', k.mat.galv, x, y - 0.2, z, yaw, 0, 0, 0, 0.1, h + 0.2, 0.1, 0, 0, tint, ref);
          B.add('box', k.mat.galv, x, y, z, yaw, 0, h, -1.0, 0.08, 0.08, 2.0, 0, 0, tint, ref);
          B.add('box', k.mat.lamp, x, y, z, yaw, 0, h - 0.1, -2.0, 0.32, 0.14, 0.7, 0, 0, tint, ref);
          glows.push([x - 2.0 * Math.sin(yaw), y + h - 0.2, z - 2.0 * Math.cos(yaw), 0]);
        }
      } else if (typ === 'stop' || typ === 'yield' || typ === 'spd') {
        const ph = typ === 'spd' ? 2.0 : 2.15;
        B.add('cyl', k.mat.galv, x, y - 0.3, z, yaw, 0, 0, 0.03, 0.035, ph + 0.7, 0.035, 0, 0, tint, ref);
        if (typ === 'stop') {
          B.add('oct', k.mat.stop, x, y, z, yaw, 0, ph + 0.15, -0.02, 1, 1, 1, 0, 0, tint, ref);
          B.add('oct', k.mat.galv, x, y, z, yaw + Math.PI, 0, ph + 0.15, 0, 1, 1, 1, 0, 0, tint, ref);
        } else if (typ === 'yield') {
          B.add('tri', k.mat.yield, x, y, z, yaw, 0, ph + 0.15, -0.02, 1, 1, 1, 0, 0, tint, ref);
          B.add('tri', k.mat.galv, x, y, z, yaw + Math.PI, 0, ph + 0.15, 0, 1, 1, 1, 0, 0, tint, ref);
        } else {
          B.add('rect', speedMat(ex.v), x, y, z, yaw, 0, ph + 0.3, -0.02, 0.6, 0.75, 1, 0, 0, tint, ref);
          B.add('rect', k.mat.galv, x, y, z, yaw + Math.PI, 0, ph + 0.3, 0, 0.6, 0.75, 1, 0, 0, tint, ref);
        }
      } else if (typ === 'sig') {
        const arm = ex.arm;
        B.add('taper', k.mat.galv, x, y - 0.3, z, yaw, 0, 0, 0, 0.17, 6.9, 0.17, 0, 0, tint, ref);
        B.add('box', k.mat.galv, x, y, z, yaw, arm / 2, 6.1, 0, arm, 0.16, 0.16, 0, 0, tint, ref);
        const xs = ex.nh > 1 ? [arm * 0.5, arm * 0.9] : [arm * 0.75];
        for (const hx of xs) {
          B.add('box', k.mat.head, x, y, z, yaw, hx, 5.45, 0, 0.36, 1.05, 0.26, 0, 0, tint, ref);
          B.add('box', k.mat.head, x, y, z, yaw, hx, 6.0, 0, 0.05, 0.12, 0.05, 0, 0, tint, ref);
          const r = B.add('disc', k.mat.lens, x, y, z, yaw, hx, 5.79, -0.135, 1, 1, 1, 0, 0, WHITE, ref);
          const yy = B.add('disc', k.mat.lens, x, y, z, yaw, hx, 5.45, -0.135, 1, 1, 1, 0, 0, WHITE, ref);
          const gg = B.add('disc', k.mat.lens, x, y, z, yaw, hx, 5.11, -0.135, 1, 1, 1, 0, 0, WHITE, ref);
          const c = Math.cos(yaw), sn = Math.sin(yaw), lz = -0.25;
          const gi = sigGlow.length / 3;
          for (const ly of [5.79, 5.45, 5.11]) sigGlow.push(x + hx * c + lz * sn, y + ly, z - hx * sn + lz * c);
          heads.push({ g: ex.g, o: ex.o, r: [r, r.mats.length - 1], y: [yy, yy.mats.length - 1], gr: [gg, gg.mats.length - 1], gi });
        }
      } else if (typ === 'xw') {
        const w = Math.max(5, ex.w);
        for (let off = -w / 2 + 0.6; off <= w / 2 - 0.5; off += 1.2) {
          B.add('flat', k.mat.paint, x, y + 0.24, z, yaw, off, 0, 0, 0.6, 1, 3.0, 0, 0, tint, ref);
        }
      } else if (typ === 'rx') {
        const grp = new THREE.Group();
        grp.position.set(x, y, z);
        grp.rotation.y = yaw;
        const mk = (geo, mat, px, py, pz, sx, sy, sz, rz = 0) => { const m = new THREE.Mesh(k.geo[geo], mat); m.userData.sharedGeo = true; m.position.set(px, py, pz); m.scale.set(sx, sy, sz); m.rotation.z = rz; grp.add(m); return m; };
        mk('cyl', k.mat.galv, 0, -0.3, 0, 0.06, 4.1, 0.06);
        mk('box', k.mat.white, 0, 3.35, -0.08, 1.25, 0.22, 0.03, Math.PI / 4);
        mk('box', k.mat.white, 0, 3.35, -0.08, 1.25, 0.22, 0.03, -Math.PI / 4);
        const lights = [];
        if (ex.fl) {
          mk('box', k.mat.dark, 0, 2.6, -0.05, 1.5, 0.12, 0.08);
          for (const lx of [-0.6, 0.6]) {
            mk('backdisc', k.mat.black, lx, 2.6, -0.1, 1, 1, 1);
            lights.push(mk('disc', k.mat.redOff, lx, 2.6, -0.12, 1.1, 1.1, 1));
          }
        }
        if (ex.st) { const st = new THREE.Mesh(k.geo.oct, k.mat.stop); st.userData.sharedGeo = true; st.position.set(0, 2.1, -0.06); st.scale.setScalar(0.8); grp.add(st); }
        let gate = null;
        if (ex.gate) {
          gate = new THREE.Group();
          gate.position.set(0.25, 1.1, -0.25);
          const L = Math.max(3, ex.w / 2 + 0.6);
          const arm = new THREE.Mesh(k.geo.box, k.mat.gate); arm.userData.sharedGeo = true;
          arm.position.set(L / 2, 0, 0); arm.scale.set(L, 0.12, 0.08);
          gate.add(arm);
          gate.rotation.z = Math.PI / 2 - 0.05;   // up
          grp.add(gate);
          mk('box', k.mat.dark, 0.25, 0.6, -0.25, 0.35, 1.2, 0.35);
        }
        g.add(grp);
        ref.push([grp]);
        const near = this.app.routes?.rail?.nearest(ex.ce, ex.cn);
        anim.push({ gate, lights, s: near && near.d < 40 ? near.s : null, ce: ex.ce, cn: ex.cn, angle: Math.PI / 2 - 0.05, id: ex.id });
      } else if (typ === 'sigx') {
        // far view: one mast with a head at the intersection centre plus an amber marker dot
        B.add('taper', k.mat.galv, x, y - 0.3, z, yaw, 0, 0, 0, 0.17, 6.9, 0.17, 0, 0, tint, ref);
        B.add('box', k.mat.galv, x, y, z, yaw, 3, 6.1, 0, 6, 0.16, 0.16, 0, 0, tint, ref);
        B.add('box', k.mat.head, x, y, z, yaw, 5, 5.45, 0, 0.36, 1.05, 0.26, 0, 0, tint, ref);
        markers.push(x, y + 9, z); markerCol.push(1.0, 0.7, 0.1);
      } else if (typ === 'rxx') {
        B.add('cyl', k.mat.galv, x, y - 0.3, z, yaw, 0, 0, 0, 0.06, 4.1, 0.06, 0, 0, tint, ref);
        B.add('box', k.mat.white, x, y, z, yaw, 0, 3.35, 0, 1.25, 0.22, 0.03, 0, Math.PI / 4, tint, ref);
        B.add('box', k.mat.white, x, y, z, yaw, 0, 3.35, 0, 1.25, 0.22, 0.03, 0, -Math.PI / 4, tint, ref);
        markers.push(x, y + 6, z); markerCol.push(0.95, 0.95, 0.95);
      } else if (typ === 'sub') {
        const w = ex.w, l = ex.l;
        B.add('box', k.mat.pad, x, y - 0.3, z, yaw, 0, 0.2, 0, l, 0.5, w, 0, 0, tint, ref);
        for (const [lx, lz, sx, sz] of [[0, -w / 2, l, 0.05], [0, w / 2, l, 0.05], [-l / 2, 0, 0.05, w], [l / 2, 0, 0.05, w]]) {
          B.add('box', k.mat.fence, x, y, z, yaw, lx, 1.2, lz, sx, 2.2, sz, 0, 0, tint, ref);
        }
        const nx = Math.max(1, Math.min(4, Math.floor(l / 14))), nz = Math.max(1, Math.min(3, Math.floor(w / 14)));
        for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
          const lx = -l / 2 + (l * (i + 0.5)) / nx, lz = -w / 2 + (w * (j + 0.5)) / nz;
          B.add('box', k.mat.equip, x, y, z, yaw, lx, 1.6, lz, 3.2, 2.8, 2.4, 0, 0, tint, ref);
          B.add('box', k.mat.galv, x, y, z, yaw, lx, 4.5, lz, 0.25, 6, 0.25, 0, 0, tint, ref);
        }
      }
      placed.push({ typ, e, n, gz, y, ref, conf });
    }
    B.build(g);
    if (markers.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(markers, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(markerCol, 3));
      const pts = new THREE.Points(geo, k.mat.marker);
      pts.name = 'markers';
      g.add(pts);
    }
    if (glows.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(glows.flatMap((p) => [p[0], p[1], p[2]]), 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(glows.flatMap(() => [1.0, 0.78, 0.42]), 3));
      const pts = new THREE.Points(geo, k.mat.glow);
      pts.name = 'glow';
      pts.visible = !!this.app.night;
      g.add(pts);
      t.glow = pts;
      t.glowSrc = glows;
    } else t.glow = null;
    if (sigGlow.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(sigGlow, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(sigGlow.length), 3));
      const pts = new THREE.Points(geo, k.mat.sigGlow);
      pts.name = 'signal-glow';
      pts.visible = !!this.app.night;
      g.add(pts);
      t.sigGlow = pts;
    } else t.sigGlow = null;
    t.placed = placed;
    t.heads = heads;
    t.anim = anim;
    t.counts = counts;
    t.dz = ctx.terrain.dataZAt(t.cx, t.cy);
    if (heads.length) this.signals.add(t); else this.signals.delete(t);
    if (anim.length) this.crossings.add(t); else this.crossings.delete(t);
    g.userData.counts = counts;
    return g;
  }

  redrape(t, ctx) {
    // move every object to the new ground height (instance matrices + individual groups) instead of rebuilding
    const touched = new Set();
    for (const p of t.placed || []) {
      const y = groundY(ctx, p.e, p.n, p.gz);
      const dy = y - p.y;
      if (Math.abs(dy) < 0.02) continue;
      p.y = y;
      for (const r of p.ref) {
        if (r.length === 1) { r[0].position.y += dy; continue; }
        const [it, i] = r;
        it.mesh.getMatrixAt(i, _m2);
        _m2.elements[13] += dy;
        it.mesh.setMatrixAt(i, _m2);
        touched.add(it.mesh);
      }
    }
    for (const im of touched) { im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); }
    if (t.glow) {
      // rebuild glow positions from objects (cheap)
      this.dispose(t); t.built = false; this.tryBuild(t, ctx);
    }
  }

  dispose(t) {
    super.dispose(t);
    this.signals.delete(t);
    this.crossings.delete(t);
  }

  // per frame: guessed signal cycle, crossing gates/flashers, night glows
  animate(clock, dt, train) {
    const on = { r: new THREE.Color(1.0, 0.12, 0.08), y: new THREE.Color(1.0, 0.72, 0.1), g: new THREE.Color(0.15, 1.0, 0.55) };
    const off = { r: new THREE.Color(0.18, 0.04, 0.03), y: new THREE.Color(0.18, 0.13, 0.03), g: new THREE.Color(0.03, 0.16, 0.08) };
    for (const t of this.signals) {
      const meshes = new Set();
      for (const h of t.heads) {
        const st = signalState(clock, h.g, h.o);
        h.r[0].mesh.setColorAt(h.r[1], st === 'r' ? on.r : off.r);
        h.y[0].mesh.setColorAt(h.y[1], st === 'y' ? on.y : off.y);
        h.gr[0].mesh.setColorAt(h.gr[1], st === 'g' ? on.g : off.g);
        meshes.add(h.r[0].mesh); meshes.add(h.y[0].mesh); meshes.add(h.gr[0].mesh);
        if (t.sigGlow) {
          const ca = t.sigGlow.geometry.attributes.color;
          const set = (i, col, lit) => ca.setXYZ(h.gi + i, lit ? col.r : 0, lit ? col.g : 0, lit ? col.b : 0);
          set(0, on.r, st === 'r'); set(1, on.y, st === 'y'); set(2, on.g, st === 'g');
          ca.needsUpdate = true;
        }
      }
      for (const m of meshes) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    const k = kit();
    let anyDown = 0;
    for (const t of this.crossings) {
      for (const a of t.anim) {
        // the network train measures the crossing along its own path (sAt); the old route train uses the route's s
        const down = train ? gateDown(train.sAt ? train.sAt(a) : a.s, train.s, train.dir, Math.abs(train.speed), train.length || 90) : false;
        a.down = down;
        if (down) anyDown++;
        if (a.gate) {
          a.angle = approach(a.angle, down ? 0 : Math.PI / 2 - 0.05, 0.16, dt);    // ~10 s to lower
          a.gate.rotation.z = a.angle;
        }
        const blink = Math.floor(clock * 2) % 2;
        a.lights.forEach((m, i) => { m.material = down && (i % 2 === blink) ? k.mat.red : k.mat.redOff; });
      }
    }
    this.gatesDown = anyDown;
  }

  setNight(night) {
    for (const t of this.tiles.values()) { if (t.glow) t.glow.visible = night; if (t.sigGlow) t.sigGlow.visible = night; }
  }
}

// ---------------------------------------------------------------- distribution wires
export class WireLayer extends ObjLayer {
  constructor(manifest, opts, app) {
    super('wire', manifest, { radius: 900, cap: 24, ...opts }, app);
  }

  build(t, ctx) {
    const spans = t.data.s || [];
    if (!spans.length) return false;
    this.tileCentre(t);
    const g = new THREE.Group();
    g.name = 'wire:' + t.k;
    t.nSpans = this.buildSpans(spans, ctx, g);
    t.dz = ctx.terrain.dataZAt(t.cx, t.cy);
    return g;
  }
}

// ---------------------------------------------------------------- tall: transmission towers + spans, masts
export class TallLayer extends ObjLayer {
  constructor(manifest, opts, app) {
    super('tall', manifest, { radius: 8000, cap: 30, maxActive: 3, ...opts }, app);
    this.far = this.z < 13;     // z11: transmission lines as simple lines, masts, coarser night glow
  }

  build(t, ctx) {
    const k = kit();
    const s = this.app.settings;
    const objs = t.data.o || [];
    const spans = t.data.s || [];
    const glowRecs = t.data.g || [];
    if (!objs.length && !spans.length && !glowRecs.length) return false;
    this.tileCentre(t);
    const g = new THREE.Group();
    g.name = 'tall:' + t.k;
    if (glowRecs.length) {
      // VIIRS 2025 night radiance as warm additive glow patches on the ground (one per ~460 m cell), night only
      const im = new THREE.InstancedMesh(k.geo.flat, k.mat.groundGlow, glowRecs.length);
      const col = new THREE.Color();
      glowRecs.forEach(([e, n, r10], i) => {
        const y = groundY(ctx, e, n, 2000) + 6;
        const sz = t.z <= 11 ? 1300 : 700;
        _m.compose(_p.set(e, y, -n), _q.identity(), _s.set(sz, 1, sz));
        im.setMatrixAt(i, _m);
        const a = Math.min(1, Math.log10(1 + r10 / 10) / 1.7);
        im.setColorAt(i, col.setRGB(1.0 * a, 0.62 * a, 0.25 * a));
      });
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.name = 'viirs-glow';
      im.visible = false;
      im.renderOrder = 3;
      g.add(im);
      t.groundGlow = im;
    } else t.groundGlow = null;
    const B = new Batch();
    const lines = [];
    const av = [];
    const counts = {};
    const wts = [];
    for (const o of objs) {
      const [typ, e, n, gz, hdg, hdm, conf, , ex] = o;
      const tint = conf === 2 && s.tint ? TINT : WHITE;
      const y = groundY(ctx, e, n, gz) - 0.3;
      const x = e, z = -n;
      const h = hdm / 10 + 0.3;
      const yaw = faceRotationY(hdg);
      counts[typ] = (counts[typ] || 0) + 1;
      const local = (lx, ly, lz) => { const c = Math.cos(yaw), sn = Math.sin(yaw); return [x + lx * c + lz * sn, y + ly, z - lx * sn + lz * c]; };
      if (typ === 'twr') {
        const spread = ex.kv >= 345 ? 9 : 5;
        if (ex.d === 'h-frame' || ex.d === 'portal') {
          for (const sgn of [-1, 1]) B.add('cyl', k.mat.wood, x, y, z, yaw, 0, 0, sgn * spread * 0.55, 0.22, h, 0.22, 0, 0, tint);
          B.add('box', k.mat.wood, x, y, z, yaw, 0, h * 0.82, 0, 0.3, 0.3, spread * 2 + 1, 0, 0, tint);
        } else if (ex.d === 'pole' || ex.d === 'monopolar') {
          B.add('taper', k.mat.galv, x, y, z, yaw, 0, 0, 0, 0.45, h, 0.45, 0, 0, tint);
          B.add('box', k.mat.galv, x, y, z, yaw, 0, h * 0.78, 0, 0.25, 0.25, spread * 2 + 0.5, 0, 0, tint);
        } else {
          // lattice: 4 legs, waist, crossarm, peak; bracing as lines
          const b = Math.max(2.5, Math.min(5.5, h * 0.11)), tw = Math.max(0.9, b * 0.28);
          const legs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
          const ya = h * 0.78;
          for (const [sx, sz] of legs) {
            const a = local(sx * b, 0, sz * b), c = local(sx * tw, ya, sz * tw);
            B.between('cyl', k.mat.galv, a, c, 0.16, tint);
            const pk = local(sx * tw * 0.5, h, sz * tw * 0.5);
            B.between('cyl', k.mat.galv, c, pk, 0.12, tint);
          }
          B.add('box', k.mat.galv, x, y, z, yaw, 0, ya, 0, 0.5, 0.7, spread * 2 + 1.2, 0, 0, tint);
          if (ex.kv >= 345) B.add('box', k.mat.galv, x, y, z, yaw, 0, h * 0.93, 0, 0.35, 0.4, spread * 1.2, 0, 0, tint);
          // bracing: X on each face, 6 panels
          const P = 6;
          for (let i = 0; i < P; i++) {
            const y0 = (ya * i) / P, y1 = (ya * (i + 1)) / P;
            const w0 = b + (tw - b) * (i / P), w1 = b + (tw - b) * ((i + 1) / P);
            for (let f = 0; f < 4; f++) {
              const [ax, az] = legs[f], [bx, bz] = legs[(f + 1) % 4];
              lines.push(local(ax * w0, y0, az * w0), local(bx * w1, y1, bz * w1), local(bx * w0, y0, bz * w0), local(ax * w1, y1, az * w1));
            }
          }
        }
      } else if (typ === 'wt') {
        wts.push({ e, n, y: groundY(ctx, e, n, gz) - 0.2, h: hdm / 10, ex, tint });
      } else if (typ === 'mast') {
        if (ex.k === 'monopole') {
          B.add('taper', k.mat.galv, x, y, z, 0, 0, 0, 0, 0.6, h, 0.6, 0, 0, tint);
          B.add('cyl', k.mat.galv, x, y, z, 0, 0, h - 3, 0, 1.4, 0.15, 1.4, 0, 0, tint);
        } else {
          const b = ex.k === 'guyed' ? 0.8 : Math.max(1.2, Math.min(4, h * 0.06)), tw = ex.k === 'guyed' ? 0.8 : 0.8;
          const legs = [[0, 1], [0.866, -0.5], [-0.866, -0.5]];
          for (const [sx, sz] of legs) B.between('cyl', k.mat.galv, local(sx * b, 0, sz * b), local(sx * tw, h, sz * tw), 0.12, tint);
          const P = Math.max(4, Math.round(h / 8));
          for (let i = 0; i < P; i++) {
            const y0 = (h * i) / P, y1 = (h * (i + 1)) / P;
            const w0 = b + (tw - b) * (i / P), w1 = b + (tw - b) * ((i + 1) / P);
            for (let f = 0; f < 3; f++) {
              const [ax, az] = legs[f], [bx, bz] = legs[(f + 1) % 3];
              lines.push(local(ax * w0, y0, az * w0), local(bx * w1, y1, bz * w1));
            }
          }
          if (ex.k === 'guyed') {
            for (const [sx, sz] of legs) for (const f of [0.45, 0.85]) lines.push(local(0, h * f, 0), local(sx * h * 0.5, 0, sz * h * 0.5));
          }
        }
        if (ex.lit) {
          B.add('sphere', k.mat.red, x, y, z, 0, 0, h + 0.3, 0, 0.9, 0.9, 0.9);
          av.push(x, y + h + 0.3, z);
          if (h > 107) { B.add('sphere', k.mat.red, x, y, z, 0, 0, h / 2, 0, 0.7, 0.7, 0.7); av.push(x, y + h / 2, z); }
        }
      }
    }
    B.build(g);
    if (wts.length) g.add(waterTanks(wts, this.far, t.k));
    if (lines.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(lines.flat(), 3));
      geo.computeBoundingSphere();
      const ls = new THREE.LineSegments(geo, k.mat.lattice);
      ls.name = 'lattice';
      g.add(ls);
    }
    if (av.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(av, 3));
      const pts = new THREE.Points(geo, k.mat.avGlow);
      pts.name = 'aviation';
      pts.visible = false;
      g.add(pts);
      t.av = pts;
    } else t.av = null;
    t.nSpans = this.buildSpans(spans, ctx, g);
    if (!this.far) this.buildMarkers(spans, ctx, g, t, counts);
    t.counts = counts;
    t.dz = ctx.terrain.dataZAt(t.cx, t.cy);
    return g;
  }

  // aviation marker balls on marked transmission spans (span field 14: FAA DOF entry, or inferred from the AC);
  // lighted markers (steady red at night) on the inferred crossings
  buildMarkers(spans, ctx, g, t, counts) {
    const COL = { orange: 0xff6a00, white: 0xf4f4f0, yellow: 0xffd200 };
    const balls = [], lights = [];
    for (const sp of spans) {
      const m = sp[14];
      if (!m || sp[8] !== 't') continue;
      const [e0, n0, h0, e1, n1, h1, , sag] = sp;
      const g0 = groundY(ctx, e0, n0, 0), g1 = groundY(ctx, e1, n1, 0);
      for (const { p, c } of markerLayout([e0, n0, g0 + h0 / 0.78], [e1, n1, g1 + h1 / 0.78], sag, m.n)) {
        balls.push([p, COL[c], (m.in * 0.0254) / 2]);
        if (m.lit) lights.push(p[0], p[2], -p[1]);
      }
      const k = m.src === 'inferred' ? 'markers (inferred from FAA guidance)' : 'markers (FAA DOF)';
      counts[k] = (counts[k] || 0) + m.n;
    }
    t.markLights = null;
    if (!balls.length) return;
    const im = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 10), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0 }), balls.length);
    im.castShadow = true; im.receiveShadow = true;
    const col = new THREE.Color();
    balls.forEach(([p, c, r], i) => {
      _m.compose(_p.set(p[0], p[2] - r, -p[1]), _q.identity(), _s.set(r, r, r));
      im.setMatrixAt(i, _m); im.setColorAt(i, col.setHex(c));
    });
    im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; im.computeBoundingSphere();
    im.name = 'aviation-markers';
    g.add(im);
    if (lights.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(lights, 3));
      const pts = new THREE.Points(geo, kit().mat.avGlow);
      pts.name = 'marker-lights'; pts.visible = false;
      g.add(pts);
      t.markLights = pts;
    }
  }

  animate(clock, night) {
    const on = night && Math.floor(clock * 1.0) % 2 === 0 ? true : false;    // red beacons flash at night
    for (const t of this.tiles.values()) {
      if (t.av) t.av.visible = on;
      if (t.markLights) t.markLights.visible = !!night;                   // lighted markers burn steady red
      // one glow level at a time: the far (z11) glow wins while its ring is on
      const glowOK = this.far || !(this.app.tallFar && this.app.tallFar.ringOn);
      if (t.groundGlow) t.groundGlow.visible = glowOK && !!night && this.app.settings.viirs === true && (this.app.camAgl ?? 0) > 120;
    }
  }
}

// ---------------------------------------------------------------- water towers / storage tanks (tall records 'wt')
// OSM man_made=water_tower / storage_tank, sized from the lidar where measured (build/objects.py build_water_tanks):
// k 'legs' (small elevated tank on 4 legs), 'multi' (large elevated tank on 6-8 legs), 'pedestal' (tank on one
// column), 'ground' (standpipe / reservoir). Drawn with the landmark tower's builder (models/water-tower.js) in generic light grey paint, no lettering;
// near tiles get its full LOD set, far tiles its far level (scaled 0.99 so a near copy of the same tank hides it).
export function waterTankParams(h, ex) {
  const r = Math.max(1.5, ex.r || 6);
  if (ex.k === 'ground') {
    const roofRise = Math.min(2.5, r * 0.12);
    return { legs: 0, shellR: r, shellH: Math.max(2, h - roofRise - 0.3), roofRise, finialH: 0.3, paint: 0xc4c7c0, steel: 0x8e918c, seed: Math.round(r * 100) };
  }
  if (ex.k === 'pedestal') {
    const baseH = Math.max(6, ex.b || h * 0.75), roofRise = r * 0.5, finialH = Math.max(0.4, Math.min(3, h - baseH - r * 0.55 - roofRise));
    return { legs: 0, pedestal: true, baseH, shellR: r, shellH: Math.max(1, h - baseH - roofRise - finialH), roofRise, bottomD: r * 0.75, colR: Math.max(1.5, r * 0.22),
      finialH, paint: 0xd3d6d2, steel: 0x9fa3a0, seed: Math.round(h * 10) };
  }
  const shellH = Math.max(4, Math.min(12, r * 1.1)), roofRise = r * 0.35, finialH = 0.4;
  const baseH = Math.max(4, ex.b || h - shellH - roofRise - finialH);
  const np = Math.max(1, Math.round(baseH / 8));
  const panels = Array.from({ length: np - 1 }, (_, i) => (baseH * (i + 1)) / np);
  return { legs: ex.k === 'multi' ? (r >= 8 ? 8 : 6) : 4, legAz: 45, baseH, shellR: r, shellH: Math.max(2, h - baseH - roofRise - finialH), roofRise, bottomD: r * 0.5,
    footR: r * (ex.k === 'multi' ? 1.05 : 1.7), panels, riserR: Math.max(0.3, r * 0.08), balconyW: 0.8, railH: 1.1, finialH, paint: 0xd3d6d2, steel: 0x9fa3a0, seed: Math.round(h * 10) };
}

function waterTanks(list, far, key) {
  const g = new THREE.Group();
  g.name = 'wtanks:' + key;
  g.userData.count = list.length;
  for (const w of list) {
    const obj = waterTower({ ...waterTankParams(w.h, w.ex), lod: far ? 'far' : undefined });
    obj.position.set(w.e, w.y, -w.n);
    if (far) obj.scale.setScalar(0.99);
    obj.traverse((o) => { o.userData.osm = w.ex.osm; });
    g.add(obj);
    if (w.ex.name && !far) {
      const lab = makeLabel(w.ex.name, 'poi');
      lab.position.set(w.e, w.y + w.h + 6, -w.n);
      g.add(lab);
    }
  }
  return g;
}
