// Propeller blur for the airplane models (plane-v2.js): a running propeller is not seen as two solid blades but as a
// faint, nearly transparent disc with a lighter arc where the painted tips pass. Below `solidBelow` rpm the solid
// blades show; above `discAbove` only the disc (and the spinner, which always stays solid); in between they
// cross-fade. Numbers are for the trainer's fixed-pitch prop: idle about 700 rpm, full throttle static about 2,400.
//
//   propBlend(rpm) -> { blades: 1..0 (solid blade opacity), disc: 0..1 (disc material opacity) }
//   buildPropDisc(detail) -> Mesh (disc in the x-y plane, spins about z) with userData.mat
//   applyPropBlend(rig, rpm, angle)  rig.propBlades / rig.propDisc as built by plane-v2.js
import * as THREE from 'three';

export const PROP_RPM = { idle: 700, max: 2400, solidBelow: 250, discAbove: 550 };
// alpha painted into the disc vertices (multiplied by propBlend().disc): the blade-swept body and the tip arc
export const DISC_ALPHA = { body: 0.05, tip: 0.12 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

export function propBlend(rpm) {
  const r = Math.max(0, +rpm || 0);
  const t = smooth((r - PROP_RPM.solidBelow) / (PROP_RPM.discAbove - PROP_RPM.solidBelow));
  // the faster it turns the more even (and fainter) the blur: 100 % at idle down to 75 % at full throttle
  const k = 1 - 0.25 * clamp((r - PROP_RPM.idle) / (PROP_RPM.max - PROP_RPM.idle), 0, 1);
  return { blades: 1 - t, disc: t * k };
}

// rings [radius fraction, alpha, colour]: fades in off the spinner, even body, a narrow tip arc, fades out at the tip
const BODY = 0x1c1e20, TIP = 0xd8c020;
const RINGS = [[0.18, 0, BODY], [0.23, 1, BODY], [0.6, 1, BODY], [0.88, 0.9, BODY], [0.915, 1, TIP], [0.955, 1, TIP], [1.0, 0, TIP]];

export function propDiscGeometry(radius = 0.95, detail = 1) {
  const nA = [64, 48, 32, 20][detail] ?? 48;
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();
  for (let i = 0; i < RINGS.length; i++) {
    const [f, a, hex] = RINGS[i];
    const tip = hex === TIP;
    c.setHex(hex);
    for (let j = 0; j < nA; j++) {
      const ang = (j / nA) * Math.PI * 2;
      // faint radial streaks: an uneven angular pattern (whole-number frequencies so the seam closes)
      const streak = 1 + 0.3 * Math.sin(3 * ang + 1) + 0.18 * Math.sin(7 * ang + 2) + 0.1 * Math.sin(13 * ang + 0.5);
      pos.push(Math.cos(ang) * f * radius, Math.sin(ang) * f * radius, 0);
      col.push(c.r, c.g, c.b, a * (tip ? DISC_ALPHA.tip : DISC_ALPHA.body * streak));
    }
  }
  for (let i = 0; i < RINGS.length - 1; i++) for (let j = 0; j < nA; j++) {
    const a = i * nA + j, b = i * nA + ((j + 1) % nA), cc = a + nA, d = b + nA;
    idx.push(a, b, cc, b, d, cc);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildPropDisc(detail = 1, radius = 0.95) {
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const m = new THREE.Mesh(propDiscGeometry(radius, detail), mat);
  m.name = 'prop-disc';
  m.visible = false;
  m.renderOrder = -1;   // behind the windshield glass from the pilot's seat: draw it before the other see-through parts
  m.userData.mat = mat;
  return m;
}

export function applyPropBlend(rig, rpm, angle = 0) {
  const b = propBlend(rpm);
  if (rig.propBlades) {
    for (const m of rig.propBlades.userData.mats) m.opacity = b.blades;
    rig.propBlades.visible = b.blades > 0.005;
  }
  if (rig.propDisc) {
    rig.propDisc.userData.mat.opacity = b.disc;
    rig.propDisc.visible = b.disc > 0.005;
    rig.propDisc.rotation.z = angle * 0.011;   // the streaks drift slowly instead of strobing with the blades
  }
  return b;
}
