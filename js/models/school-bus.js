// A generic full-size school bus (conventional "Type C": hood in front of the windshield), built in code so it can
// serve any scene: the Camping for Hunger food drive (events/camping-for-hunger.js) now, ordinary school buses later.
// Standard school-bus yellow with black rub rails and bumpers, 'SCHOOL BUS' on the front and rear header panels and
// nothing else: no district name, fleet number, maker badge or logo. Sizes are typical published figures for a
// 72-77 passenger conventional bus (about 11.6 m long, 2.44 m wide body, 3.1 m to the roof), not any one model.
// Frame: metres, +y up, forward -z, wheels on y = 0, door on the right (+x) side.
//
//   schoolBus({ lod, length, color, lettering, stopArm, flashers, interior }) -> THREE.Object3D (LOD when lod 'auto')
//   obj.userData.setInterior(k 0..1)  warm cabin glow through the windows (night use)
//   obj.userData.setFlashers('off' | 'amber' | 'red')  the eight-way warning lamps
//   obj.userData.setStopArm(out)  folded flat against the left side, or swung out
import * as THREE from 'three';
import { lam, phong, xf, Kit, profileGeo, loft, textTexture, decal } from './kit.js';

export const SCHOOL_BUS_YELLOW = 0xf5b400;   // the familiar "National School Bus Yellow" look (sRGB)
export const SCHOOL_BUS_LEVELS = ['near', 'mid', 'far'];
export const SCHOOL_BUS_DEFAULTS = { length: 11.6, color: SCHOOL_BUS_YELLOW, lettering: true, stopArm: 'folded', flashers: 'off', interior: 0 };

const W = 2.44, ROOF = 3.08, BODY_Y0 = 1.0, SKIRT_Y0 = 0.6, WR = 0.5;

// dimensions along the bus for a given overall length (bumper to bumper)
export function busLayout(length = 11.6) {
  const L = Math.max(8, Math.min(12.8, length));
  const zF = -L / 2;                    // front bumper face
  const zC = zF + 0.24 + 1.6;           // cowl / windshield (the hood is 1.6 m)
  const zR = L / 2 - 0.2;               // rear wall (rear bumper behind it)
  const zA1 = zC - 0.42;                // front axle under the back of the hood
  const zA2 = Math.min(zR - 2.1, zA1 + 0.555 * L);   // rear axle (wheelbase ~ 55 % of length)
  // side window bays from behind the door to the rear wall, about 0.8 m apart
  const w0 = zC + 0.95, w1 = zR - 0.45;
  const nWin = Math.max(4, Math.round((w1 - w0) / 0.8));
  return { L, zF, zC, zR, zA1, zA2, w0, w1, nWin, pitch: (w1 - w0) / nWin };
}

function arch(cz, cy, r, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = Math.PI * (i / n); pts.push([cz + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return pts;
}
const boxG = (w, h, d, x, y, z) => xf(new THREE.BoxGeometry(w, h, d), x, y, z);

function materials(o) {
  return {
    body: phong(o.color, { shininess: 60, specular: 0x555555 }),
    black: phong(0x151618, { shininess: 25 }),
    glass: phong(0x1c2630, { shininess: 100, specular: 0x999999, emissive: 0x000000 }),
    tire: lam(0x17181a),
    hub: phong(0x8d9094, { shininess: 80 }),
    chrome: phong(0xcfd2d6, { shininess: 120, specular: 0xffffff }),
    head: lam(0xf4efd8, { emissive: 0x222018 }),
    tail: lam(0x7a0d0d, { emissive: 0x200000 }),
    amberLamp: lam(0x8a5a12, { emissive: 0x000000 }),   // warning lamps (off by default)
    redLamp: lam(0x5c0f0f, { emissive: 0x000000 }),
    stop: lam(0xb3141b),
    white: lam(0xf2f2f2),
    roofHatch: lam(0xe0dccd),
  };
}

function wheel(k, M, x, z, lod, dual = false) {
  const seg = [18, 12, 8][lod];
  const tw = 0.27;
  const prof = [];
  const ri = 0.29;
  // tire cross-section (radius, axial) as a rounded rectangle, lathed around the axle
  for (const [r, a] of [[ri, -tw / 2], [WR - 0.05, -tw / 2], [WR, -tw / 2 + 0.05], [WR, tw / 2 - 0.05], [WR - 0.05, tw / 2], [ri, tw / 2]]) prof.push(new THREE.Vector2(r, a));
  const tire = new THREE.LatheGeometry(prof, seg);   // lathe axis = y
  tire.rotateZ(Math.PI / 2);
  const side = Math.sign(x);
  const xs = dual ? [x - side * 0.14, x + side * 0.14] : [x];
  for (const xx of xs) k.add(M.tire, xf(tire.clone(), xx, WR, z));
  const hub = new THREE.CylinderGeometry(ri + 0.01, ri + 0.01, 0.04, seg);
  hub.rotateZ(Math.PI / 2);
  k.add(M.hub, xf(hub, xs[xs.length - 1] + side * (tw / 2 - 0.03), WR, z));
  if (lod < 2) {
    const nut = new THREE.CylinderGeometry(0.08, 0.1, 0.08, 8); nut.rotateZ(Math.PI / 2);
    k.add(M.hub, xf(nut, xs[xs.length - 1] + side * (tw / 2 + 0.01), WR, z));
  }
}

function buildLevel(lod, o, M, parts) {
  const k = new Kit();
  const g = new THREE.Group();
  const B = busLayout(o.length);
  const { zF, zC, zR, zA1, zA2 } = B;
  const n = [10, 6, 4][lod];
  // ---- lower body skirt: side profile with the rear wheel arch cut out, across the full width
  const skirt = [[zC, BODY_Y0 + 0.08], [zR, BODY_Y0 + 0.08], [zR, SKIRT_Y0 + 0.08], [zR - 0.08, SKIRT_Y0]];
  for (const p of arch(zA2, WR, 0.64, n)) skirt.push(p);
  skirt.push([zC + 0.05, SKIRT_Y0], [zC, SKIRT_Y0 + 0.05]);
  k.add(M.body, profileGeo(skirt, W - 0.04, lod < 2 ? 0.03 : 0, 2));
  // ---- passenger body: one loft of rounded-rectangle sections (crowned roof, soft corners), cowl to rear wall
  const yc = (BODY_Y0 + ROOF) / 2, ry = (ROOF - BODY_Y0) / 2, rx = W / 2;
  // every section keeps one centre height: a centre that steps between close sections tilts the end caps
  const S = (z, f = 1, fy = 1, dy = 0) => ({ p: [0, yc + dy, z], rx: rx * f, ry: ry * fy, sq: 7 });
  const secs = lod < 2
    ? [S(zC, 0.965, 0.975), S(zC + 0.06, 0.99, 0.993), S(zC + 0.16, 1, 1), S((zC + zR) / 2, 1, 1), S(zR - 0.16, 1, 1), S(zR - 0.06, 0.99, 0.993), S(zR, 0.965, 0.975)]
    : [S(zC, 0.97, 0.97), S(zC + 0.1, 1, 1), S(zR - 0.1, 1, 1), S(zR, 0.97, 0.97)];
  k.add(M.body, loft(secs, [28, 20, 12][lod]));
  // ---- front end: fenders + lower hood as one profile with the front wheel arch, the hood top as a loft
  const fz0 = zF + 0.24;
  const fender = [[fz0 + 0.1, 1.12], [zC, 1.22], [zC, SKIRT_Y0 + 0.05]];
  for (const p of arch(zA1, WR, 0.6, n)) fender.push(p);
  fender.push([fz0, SKIRT_Y0 + 0.1], [fz0 - 0.02, 0.95]);
  k.add(M.body, profileGeo(fender, 2.3, lod < 2 ? 0.05 : 0, 2));
  const H = (z, top, f) => ({ p: [0, (1.0 + top) / 2, z], rx: 0.9 * f, ry: (top - 1.0) / 2, sq: 4.5 });
  k.add(M.body, loft([H(fz0 + 0.02, 1.58, 0.93), H(fz0 + 0.15, 1.64, 0.98), H(zC - 0.6, 1.74, 1), H(zC + 0.02, 1.8, 1.02)], [20, 14, 10][lod]));
  // grille (black, slotted on near), headlamps either side on the fender fronts
  k.add(M.black, boxG(1.15, 0.5, 0.05, 0, 1.22, fz0 - 0.005));
  if (lod === 0) for (let i = 0; i < 5; i++) k.add(M.chrome, boxG(1.05, 0.025, 0.02, 0, 1.04 + i * 0.09, fz0 - 0.035));
  for (const sx of [-1, 1]) {
    const lamp = new THREE.CylinderGeometry(0.12, 0.12, 0.06, [14, 10, 6][lod]); lamp.rotateX(Math.PI / 2);
    k.add(M.head, xf(lamp, sx * 0.82, 1.0, fz0 - 0.02));
    if (lod < 2) k.add(M.amberLamp, boxG(0.16, 0.08, 0.04, sx * 0.82, 0.82, fz0 - 0.01));
  }
  // ---- bumpers (black), with the round tow eyes left out
  k.add(M.black, profileGeo([[zF, 0.44], [zF + 0.26, 0.44], [zF + 0.26, 0.78], [zF, 0.78]], 2.5, lod < 2 ? 0.04 : 0, 2));
  k.add(M.black, profileGeo([[zR - 0.02, 0.42], [zR + 0.2, 0.42], [zR + 0.2, 0.74], [zR - 0.02, 0.74]], 2.46, lod < 2 ? 0.04 : 0, 2));
  // ---- black rub rails along both sides (skirt top, floor line, seat line) and round the rear
  const len = zR - zC;
  for (const y of [BODY_Y0 + 0.06, 1.33, 1.6]) for (const sx of [-1, 1]) k.add(M.black, boxG(0.03, 0.07, len - 0.2, sx * (W / 2 + 0.008), y, (zC + zR) / 2 + 0.05));
  for (const y of [1.33, 1.6]) k.add(M.black, boxG(W - 0.2, 0.07, 0.03, 0, y, zR + 0.01));
  // ---- windows: side bays (black frames round dark glass), driver window, entrance door, windshield, rear
  const wy0 = 1.82, wy1 = 2.56, wyc = (wy0 + wy1) / 2, wh = wy1 - wy0;
  for (const sx of [-1, 1]) {
    const x = sx * (W / 2 + 0.006);
    if (lod < 2) {
      for (let i = 0; i < B.nWin; i++) {
        const zc = B.w0 + (i + 0.5) * B.pitch;
        k.add(M.black, boxG(0.012, wh + 0.07, B.pitch - 0.07, x, wyc, zc));
        k.add(M.glass, boxG(0.02, wh, B.pitch - 0.13, x + sx * 0.002, wyc, zc));
        if (lod === 0) k.add(M.black, boxG(0.026, 0.035, B.pitch - 0.13, x + sx * 0.004, wyc + 0.08, zc));   // split sash
      }
    } else k.add(M.glass, boxG(0.02, wh, B.w1 - B.w0, x, wyc, (B.w0 + B.w1) / 2));
  }
  // driver's window (left) and the two-leaf glass entrance door (right), both just behind the cowl
  k.add(M.glass, boxG(0.02, 0.8, 0.78, -(W / 2 + 0.006), 2.1, zC + 0.5));
  k.add(M.black, boxG(0.014, 1.66, 0.86, W / 2 + 0.004, 1.86, zC + 0.5));
  for (const dz of [-0.2, 0.2]) {
    k.add(M.glass, boxG(0.02, 0.62, 0.36, W / 2 + 0.01, 2.22, zC + 0.5 + dz));
    if (lod < 2) k.add(M.glass, boxG(0.02, 0.5, 0.36, W / 2 + 0.01, 1.45, zC + 0.5 + dz));
  }
  // windshield: two panes with a centre bar, a little proud of the front wall
  for (const sx of [-1, 1]) k.add(M.glass, boxG(1.06, 0.82, 0.03, sx * 0.56, 2.2, zC - 0.01));
  k.add(M.black, boxG(2.24, 0.96, 0.02, 0, 2.2, zC + 0.002));
  // rear: emergency door with two windows in the middle, a window either side
  k.add(M.black, boxG(0.95, 1.8, 0.02, 0, 1.86, zR + 0.006));
  k.add(M.glass, boxG(0.72, 0.62, 0.03, 0, 2.24, zR + 0.012));
  if (lod < 2) k.add(M.glass, boxG(0.72, 0.5, 0.03, 0, 1.52, zR + 0.012));
  for (const sx of [-1, 1]) k.add(M.glass, boxG(0.52, 0.62, 0.03, sx * 0.8, 2.24, zR + 0.012));
  // ---- eight-way warning lamps on the front and rear header panels (amber inboard, red outboard), black hoods
  for (const [z, s] of [[zC - 0.015, -1], [zR + 0.015, 1]]) {
    for (const sx of [-1, 1]) {
      for (const [xx, m] of [[0.98, M.redLamp], [0.68, M.amberLamp]]) {
        const lamp = new THREE.CylinderGeometry(0.095, 0.095, 0.05, [14, 10, 6][lod]); lamp.rotateX(Math.PI / 2);
        k.add(m, xf(lamp, sx * xx, 2.83, z + s * 0.02));
        if (lod < 2) k.add(M.black, boxG(0.25, 0.05, 0.1, sx * xx, 2.95, z + s * 0.05));
      }
    }
  }
  // tail / brake lamps and amber turn lamps low on the rear wall, marker lamps along the roof edge
  for (const sx of [-1, 1]) {
    const tl = () => new THREE.CylinderGeometry(0.1, 0.1, 0.05, [12, 8, 6][lod]).rotateX(Math.PI / 2);
    k.add(M.tail, xf(tl(), sx * 0.95, 1.18, zR + 0.03));
    k.add(M.amberLamp, xf(tl(), sx * 0.95, 0.92, zR + 0.03));
  }
  // ---- roof: two escape hatches
  if (lod < 2) for (const z of [zC + len * 0.3, zC + len * 0.72]) k.add(M.roofHatch, boxG(0.7, 0.06, 0.7, 0, ROOF + 0.02, z));
  // ---- mirrors: crossview mirrors on the front fenders, flat mirrors on arms at the cowl
  if (lod < 2) {
    for (const sx of [-1, 1]) {
      k.add(M.black, boxG(0.03, 0.55, 0.03, sx * 1.08, 1.45, fz0 + 0.2));
      k.add(M.black, xf(new THREE.SphereGeometry(0.12, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), sx * 1.08, 1.75, fz0 + 0.12, -Math.PI / 2 - 0.3, 0, 0));
      k.add(M.black, boxG(0.32, 0.03, 0.03, sx * (W / 2 + 0.16), 2.0, zC + 0.12));
      k.add(M.black, boxG(0.04, 0.38, 0.2, sx * (W / 2 + 0.32), 2.0, zC + 0.12));
    }
  }
  // ---- wheels: singles in front, duals at the back
  for (const sx of [-1, 1]) { wheel(k, M, sx * 1.02, zA1, lod); wheel(k, M, sx * 0.94, zA2, lod, true); }
  k.build(g);
  // ---- lettering on the header panels (black on the yellow body): 'SCHOOL BUS' only
  if (o.lettering && lod < 2 && parts.letterTex) {
    const f = decal(parts.letterTex, 1.0, 0.2); f.rotation.y = Math.PI; f.position.set(0, 2.83, zC - 0.03); f.name = 'lettering-front';
    const r = decal(parts.letterTex, 1.0, 0.2); r.position.set(0, 2.83, zR + 0.03); r.name = 'lettering-rear';
    g.add(f, r);
  }
  // ---- the stop arm: a red octagon with a white border on a hinge on the left side behind the driver
  if (lod < 2) {
    const arm = new THREE.Group(); arm.name = 'stop-arm';
    arm.position.set(-(W / 2 + 0.03), 1.86, zC + 1.0);
    const plate = new THREE.Mesh(new THREE.CircleGeometry(0.24, 8).rotateZ(Math.PI / 8), M.stop);
    const rim = new THREE.Mesh(new THREE.CircleGeometry(0.265, 8).rotateZ(Math.PI / 8), M.white);
    // folded: the plate lies flat against the side, facing out (-x), reaching back from the hinge
    for (const [m, dx] of [[rim, 0], [plate, -0.004]]) { m.rotation.y = -Math.PI / 2; m.position.set(dx - 0.01, 0, 0.32); arm.add(m); }
    if (lod === 0) {
      const glyph = parts.stopTex ? decal(parts.stopTex, 0.36, 0.12) : null;
      if (glyph) { glyph.rotation.y = -Math.PI / 2; glyph.position.set(-0.02, 0, 0.32); arm.add(glyph); }
    }
    arm.rotation.y = o.stopArm === 'out' ? -Math.PI / 2 : 0;
    g.add(arm);
  }
  return g;
}

export function schoolBus(p = {}) {
  const o = { ...SCHOOL_BUS_DEFAULTS, ...p };
  if (typeof o.color === 'string') o.color = parseInt(o.color.replace('#', ''), 16) || SCHOOL_BUS_YELLOW;
  const M = materials(o);
  const parts = {};
  if (o.lettering && typeof document !== 'undefined') {
    parts.letterTex = textTexture('SCHOOL BUS', { w: 512, h: 96, fg: '#0d0d0d', font: 'bold 78px sans-serif' });
    parts.stopTex = textTexture('STOP', { w: 256, h: 96, fg: '#ffffff', font: 'bold 80px sans-serif' });
  }
  const pin = { near: 0, hero: 0, mid: 1, far: 2 }[o.lod];
  let obj;
  if (pin !== undefined) obj = buildLevel(pin, o, M, parts);
  else {
    obj = new THREE.LOD();
    [0, 45, 160].forEach((d, i) => obj.addLevel(buildLevel(i, o, M, parts), d));
  }
  obj.name = 'school-bus';
  const set = {
    setInterior(kv) {
      const v = Math.max(0, Math.min(1, +kv || 0));
      M.glass.emissive.setRGB(0.95 * v, 0.78 * v, 0.45 * v);
      M.glass.color.setHex(v > 0 ? 0x403a2c : 0x1c2630);
      obj.userData.interior = v;
    },
    setFlashers(mode) {
      M.amberLamp.emissive.setHex(mode === 'amber' ? 0xffa000 : 0x000000);
      M.redLamp.emissive.setHex(mode === 'red' ? 0xff1010 : 0x000000);
      obj.userData.flashers = mode === 'amber' || mode === 'red' ? mode : 'off';
    },
    setStopArm(out) {
      obj.traverse((c) => { if (c.name === 'stop-arm') c.rotation.y = out ? -Math.PI / 2 : 0; });
      obj.userData.stopArm = out ? 'out' : 'folded';
    },
  };
  Object.assign(obj.userData, set, { materials: M, layout: busLayout(o.length) });
  set.setInterior(o.interior); set.setFlashers(o.flashers); set.setStopArm(o.stopArm === 'out');
  return obj;
}
