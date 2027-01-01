// v2 car (Blueprint Hold model v2): a generic four-door sedan, 4.45 m x 1.84 m x 1.45 m, same frame as the sim's
// Car (forward -z, wheels on y = 0, axles at z -1.4 / +1.35). Shaped body with wheel arches, glass greenhouse with
// pillars, tires with five-spoke rims, head/tail/turn/reverse lamps, grille, bumpers, mirrors, door handles, panel
// seams and plain plates. No badges or brand styling.
//   buildCarV2({lod, color}) -> { group, lampMats: { head, tail } }   (headlights.js drives lampMats like v1's)
import * as THREE from 'three';
import { V, lam, phong, xf, rodGeo, loft, profileGeo, Kit, withLOD, textTexture, decal } from './kit.js';
// Realism audit (2027-01-01): real vehicle-paint PBR from the shared library instead of a hand-rolled Phong
// highlight -- 'paint-gloss' is a clearcoat MeshPhysicalMaterial (see avioweave/materials docs/ADOPTION.md, which
// already names sim's gold-toilet/water/lights as adoption targets; body paint was the next obvious one since the
// car is the worst-scoring mesh in the org-wide audit).
import { createMaterial } from '../../vendor/avioweave-materials/src/index.js';

const SEG = [1, 0.6, 0.35];
const sg = (n, lod, min = 3) => Math.max(min, Math.round(n * SEG[lod]));

// wheel arch: a half circle (u = z, v = y) over the axle, from back to front
function arch(cz, cy, r, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = Math.PI * (i / n); pts.push([cz + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return pts;
}

export function buildCarV2({ lod = 0, color = 0xb3202a } = {}) {
  const body = createMaterial('paint-gloss', { color });
  const dark = lam(0x1d1f22), trim = phong(0x222428, { shininess: 30 });
  const glass = phong(0x1f3142, { shininess: 100, specular: 0xaaaaaa });
  const chrome = phong(0xd8dadc, { shininess: 120, specular: 0xffffff });
  const tire = lam(0x18191b);
  const light = lam(0xfff3c4, { emissive: 0x665a30 });          // v1 head lamp material (headlights.js brightens it)
  const tail = lam(0x900000, { emissive: 0x400000 });            // v1 tail/brake material
  const amber = lam(0xd88a1a, { emissive: 0x3a2000 }), reverse = lam(0xe8e8e8, { emissive: 0x202020 });
  const g = new THREE.Group();
  const k = new Kit();
  const W = 1.84, ZF = -2.22, ZR = 2.22, AF = -1.4, AR = 1.35, WR = 0.34;
  // lower body: side profile with both wheel arches cut out, extruded across, beveled
  const n = sg(10, lod, 4);
  const prof = [];
  prof.push([ZF + 0.03, 0.28], [ZF - 0.03, 0.5], [ZF + 0.02, 0.74], [ZF + 0.25, 0.86], [-1.0, 0.93], [-0.78, 0.96], [1.3, 0.99], [1.42, 0.99],
    [2.05, 0.97], [ZR, 0.88], [ZR + 0.03, 0.55], [ZR - 0.02, 0.3]);
  for (const [u, v] of arch(AR, WR, 0.43, n)) prof.push([u, v]);      // rear arch, back -> front (u from AR+.43 to AR-.43)
  for (const [u, v] of arch(AF, WR, 0.43, n)) prof.push([u, v]);      // front arch
  prof.push([ZF + 0.25, 0.27]);
  k.add(body, profileGeo(prof, W, lod < 2 ? 0.07 : 0, 4));
  // greenhouse: glass block narrower than the body (tumblehome), roof panel and pillars in body color
  const gh = [[-0.8, 0.95], [-0.24, 1.4], [0.78, 1.42], [1.36, 0.99]];
  k.add(glass, profileGeo(gh, 1.5, lod < 2 ? 0.04 : 0));
  k.add(body, profileGeo([[-0.27, 1.38], [-0.2, 1.44], [0.8, 1.45], [0.86, 1.38]], 1.54, lod < 2 ? 0.03 : 0));
  if (lod < 2) {
    for (const sx of [-1, 1]) {
      const x = sx * 0.745;
      k.add(body, rodGeo(V(x, 0.97, -0.8), V(sx * 0.72, 1.41, -0.25), 0.045, 0.04, 6));     // A pillar
      k.add(body, xf(new THREE.BoxGeometry(0.06, 0.46, 0.12), sx * 0.74, 1.19, 0.28, 0, 0, sx * 0.08));   // B pillar
      k.add(body, rodGeo(V(x, 0.99, 1.36), V(sx * 0.72, 1.42, 0.8), 0.05, 0.045, 6));      // C pillar
      k.add(trim, xf(new THREE.BoxGeometry(0.02, 0.03, 2.1), sx * 0.765, 0.985, 0.28));     // belt trim
    }
  }
  // bumpers (darker lower fascia), grille, plates
  k.add(trim, loft([{ p: [0, 0.4, ZF - 0.06], rx: 0.93, ry: 0.12, sq: 6 }, { p: [0, 0.4, ZF + 0.2], rx: 0.93, ry: 0.12, sq: 6 }], sg(16, lod, 8)));
  k.add(trim, loft([{ p: [0, 0.42, ZR - 0.2], rx: 0.93, ry: 0.13, sq: 6 }, { p: [0, 0.42, ZR + 0.06], rx: 0.93, ry: 0.13, sq: 6 }], sg(16, lod, 8)));
  k.add(dark, xf(new THREE.BoxGeometry(0.9, 0.2, 0.05), 0, 0.63, ZF - 0.02));
  if (lod < 2) {
    k.add(chrome, xf(new THREE.BoxGeometry(0.96, 0.025, 0.06), 0, 0.74, ZF - 0.02));
    for (let i = 0; i < (lod === 0 ? 4 : 2); i++) k.add(chrome, xf(new THREE.BoxGeometry(0.86, 0.012, 0.055), 0, 0.57 + i * 0.04, ZF - 0.03));
    const plate = lam(0xf2f2ee);
    k.add(plate, xf(new THREE.BoxGeometry(0.31, 0.155, 0.015), 0, 0.42, ZF - 0.075));
    k.add(plate, xf(new THREE.BoxGeometry(0.31, 0.155, 0.015), 0, 0.7, ZR + 0.035));
  }
  // lamps: headlights (v1 material), amber turn signals, tail/brake (v1 material), reverse, third brake light
  for (const sx of [-1, 1]) {
    k.add(light, xf(loft([{ p: [sx * 0.64, 0.74, ZF + 0.02], rx: 0.2, ry: 0.065, sq: 4 }, { p: [sx * 0.64, 0.74, ZF + 0.12], rx: 0.2, ry: 0.07, sq: 4 }], sg(10, lod, 6)), 0, 0, 0));
    k.add(amber, xf(new THREE.BoxGeometry(0.1, 0.05, 0.04), sx * 0.86, 0.72, ZF + 0.1));
    k.add(tail, loft([{ p: [sx * 0.66, 0.8, ZR - 0.08], rx: 0.22, ry: 0.07, sq: 4 }, { p: [sx * 0.66, 0.8, ZR + 0.015], rx: 0.22, ry: 0.07, sq: 4 }], sg(10, lod, 6)));
    if (lod < 2) {
      k.add(reverse, xf(new THREE.BoxGeometry(0.1, 0.05, 0.03), sx * 0.42, 0.8, ZR + 0.02));
      k.add(amber, xf(new THREE.BoxGeometry(0.06, 0.05, 0.03), sx * 0.88, 0.8, ZR + 0.0));
    }
  }
  if (lod < 2) k.add(tail, xf(new THREE.BoxGeometry(0.3, 0.03, 0.02), 0, 1.38, 0.86));
  // mirrors, door handles, panel seams
  if (lod < 2) {
    for (const sx of [-1, 1]) {
      k.add(trim, rodGeo(V(sx * 0.8, 1.0, -0.72), V(sx * 1.0, 1.04, -0.7), 0.025, 0.02, 5));
      k.add(body, loft([{ p: [sx * 1.0, 1.06, -0.66], rx: 0.1, ry: 0.07, sq: 3 }, { p: [sx * 1.0, 1.06, -0.76], rx: 0.1, ry: 0.07, sq: 3 }], 8));
      k.add(glass, xf(new THREE.BoxGeometry(0.17, 0.11, 0.01), sx * 1.0, 1.06, -0.65));
      if (lod === 0) {
        for (const z of [-0.12, 0.85]) k.add(chrome, xf(new THREE.BoxGeometry(0.03, 0.035, 0.17), sx * 0.935, 0.86, z));
        // seams: front door leading edge, between doors, rear door trailing edge, hood and trunk shut lines
        for (const [z, y0, y1] of [[-0.72, 0.32, 0.96], [0.3, 0.32, 0.98], [1.22, 0.36, 0.99]]) k.add(dark, xf(new THREE.BoxGeometry(0.012, y1 - y0, 0.012), sx * 0.925, (y0 + y1) / 2, z));
        k.add(dark, xf(new THREE.BoxGeometry(0.012, 0.012, 1.94), sx * 0.925, 0.33, 0.25));
      }
    }
    if (lod === 0) {
      k.add(dark, xf(new THREE.BoxGeometry(1.5, 0.01, 0.012), 0, 0.93, -0.83));
      k.add(dark, xf(new THREE.BoxGeometry(1.55, 0.012, 0.012), 0, 0.965, 1.48));
      k.add(trim, rodGeo(V(0.3, 1.45, 0.7), V(0.3, 1.52, 0.86), 0.008, 0.004, 4));          // roof antenna
      k.add(dark, xf(new THREE.BoxGeometry(0.06, 0.06, 0.25), 0.55, 0.24, ZR - 0.1));       // exhaust
      k.add(chrome, xf(new THREE.CylinderGeometry(0.035, 0.035, 0.08, 8), 0.55, 0.24, ZR + 0.02, Math.PI / 2, 0, 0));
    }
    k.add(dark, xf(new THREE.BoxGeometry(1.66, 0.12, 3.0), 0, 0.22, 0));                     // underbody
  }
  // wheels: tire (lathe profile), five-spoke rim, hub cap
  const tireProf = [[0.22, -0.12], [0.3, -0.125], [0.333, -0.1], [WR, 0], [0.333, 0.1], [0.3, 0.125], [0.22, 0.12]].map(([r, y]) => new THREE.Vector2(r, y));
  for (const [x, z] of [[-0.8, AF], [0.8, AF], [-0.8, AR], [0.8, AR]]) {
    const sx = Math.sign(x);
    k.add(tire, xf(new THREE.LatheGeometry(tireProf, sg(22, lod, 8)), x, WR, z, 0, 0, Math.PI / 2));
    k.add(tire, xf(new THREE.CylinderGeometry(0.22, 0.22, 0.2, sg(16, lod, 6)), x, WR, z, 0, 0, Math.PI / 2));
    if (lod === 2) continue;
    k.add(chrome, xf(new THREE.TorusGeometry(0.215, 0.018, 4, sg(18, lod, 8)), x + sx * 0.105, WR, z, 0, Math.PI / 2, 0));
    k.add(chrome, xf(new THREE.CylinderGeometry(0.06, 0.07, 0.04, 10), x + sx * 0.11, WR, z, 0, 0, Math.PI / 2));
    for (let i = 0; i < (lod === 0 ? 5 : 0); i++) {
      const a = (i / 5) * Math.PI * 2;
      k.add(chrome, xf(new THREE.BoxGeometry(0.03, 0.17, 0.045), x + sx * 0.1, WR + Math.cos(a) * 0.12, z + Math.sin(a) * 0.12, a, 0, 0));
    }
    if (lod === 1) k.add(chrome, xf(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 12), x + sx * 0.1, WR, z, 0, 0, Math.PI / 2));
    if (lod === 0) k.add(dark, xf(new THREE.CylinderGeometry(0.19, 0.19, 0.02, 14), x + sx * 0.085, WR, z, 0, 0, Math.PI / 2));   // dark behind spokes
  }
  k.build(g);
  g.name = 'car-v2';
  return { group: g, lampMats: { head: light, tail } };
}

export const carV2 = (p = {}) => withLOD((lod) => buildCarV2({ lod, color: p.color ? new THREE.Color(p.color).getHex() : undefined }).group, p.lod, [0, 60, 220]);
