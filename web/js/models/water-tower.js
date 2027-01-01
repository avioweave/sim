// Elevated steel water tank of the 1920s Chicago Bridge and Iron Works type, as a parameterised procedural model:
// battered legs on concrete piers, horizontal struts at each panel point, X rods in every panel face, a riser pipe,
// a cylindrical shell on a suspended ellipsoidal bottom, a balcony with railing at the shell base, a conical roof with
// a finial, a ladder up one leg and over the shell. The Old Silk Mill tower in Front Royal (1922) is the default
// (sizes from USGS 3DEP lidar, docs/SILK-MILL-WATER-TOWER.md); the same builder draws the generic county water
// towers (any leg count, a single-column pedestal tank with `pedestal: true`, or a ground standpipe with `legs: 0`).
//   hero:     everything: railing posts, ladder rungs, rods as round bars, roof vent, seam weathering (within 150 m)
//   mid:      legs, struts, rods, balcony and top rail, smooth tank (150 m - 700 m)
//   far:      legs, struts, tank, balcony band; rods dropped (700 m - 3 km)
//   impostor: a few dozen triangles with the same silhouette (beyond 3 km)
// Generic weathered paint, no lettering or logos. Units metres, +y up, x east, -z north; the axis foot is the origin.
import * as THREE from 'three';

export const WATER_TOWER_LOD_DIST = [0, 150, 700, 3000];
export const WATER_TOWER_LEVELS = ['hero', 'mid', 'far', 'impostor'];

// Old Silk Mill water tower (lidar-measured values; see docs for which are estimates)
export const SILK_MILL_TOWER = {
  legs: 4,              // lidar: four leg clusters
  legAz: 45,            // deg (math angle from east): legs on the diagonals (lidar, within ~2 deg)
  footR: 5.5,           // m, leg foot distance from the axis (lidar 5.2-5.4 on the two well-sampled legs)
  baseH: 24.6,          // m, balcony / shell base (lidar flat ring)
  shellR: 2.8,          // m (lidar eave circle 2.78-2.91)
  shellH: 5.0,          // m (eave at 29.6 m, lidar)
  roofRise: 2.2,        // m, eave to apex (lidar cone fit; top return 31.6 m)
  bottomD: 1.5,         // m, suspended bottom depth (estimate: hidden from the air)
  panels: [8.2, 16.4],  // m, strut levels (lidar flat rings)
  riserR: 0.23,         // m (estimate)
  balconyW: 0.75,       // m (estimate)
  railH: 1.1,           // m (estimate)
  finialH: 0.5,         // m (estimate)
  paint: 0x7b4f3a,      // weathered rust-brown (2022 aerial: roof colour)
  steel: 0x5d4a3f,
  seed: 1922,
};

const elevated = (p) => p.legs > 0 || !!p.pedestal;
export function towerHeight(p) {
  return (elevated(p) ? p.baseH : 0) + p.shellH + p.roofRise + p.finialH;
}

// ---------------------------------------------------------------- geometry helpers (non-indexed, position/normal/color)
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function prep(g, col) {
  const n = g.toNonIndexed(); g.dispose();
  n.deleteAttribute('uv');
  const c = new Float32Array(n.attributes.position.count * 3);
  for (let i = 0; i < c.length; i += 3) { c[i] = col.r; c[i + 1] = col.g; c[i + 2] = col.b; }
  n.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return n;
}

function merge(geos) {
  const n = geos.reduce((a, g) => a + g.attributes.position.count, 0);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count; g.dispose();
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  m.setAttribute('color', new THREE.BufferAttribute(col, 3));
  m.computeBoundingSphere();
  return m;
}

const _up = new THREE.Vector3(0, 1, 0);
// round (or square, seg = 4) bar from a to b
function bar(a, b, r, seg, col) {
  const d = new THREE.Vector3().subVectors(b, a), L = d.length();
  const g = new THREE.CylinderGeometry(r, r, L, seg, 1, seg <= 4);
  if (seg === 4) g.rotateY(Math.PI / 4);
  g.translate(0, L / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, d.normalize()));
  g.translate(a.x, a.y, a.z);
  return prep(g, col);
}

// lathe a profile [[r, y], ...] about the y axis; `shade(r, y, angle)` darkens/lightens per vertex (weathering)
function lathe(profile, seg, col, shade) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
  const n = prep(g, col);
  if (shade) {
    const p = n.attributes.position.array, c = n.attributes.color.array;
    for (let i = 0; i < p.length; i += 3) {
      const k = shade(Math.hypot(p[i], p[i + 2]), p[i + 1], Math.atan2(-p[i + 2], p[i]));
      c[i] *= k; c[i + 1] *= k; c[i + 2] *= k;
    }
  }
  return n;
}

// ---------------------------------------------------------------- the tower
const LEVEL_SEG = [{ tank: 48, bar: 8, rod: 4 }, { tank: 28, bar: 6, rod: 3 }, { tank: 16, bar: 4, rod: 0 }, { tank: 8, bar: 3, rod: 0 }];

function legPoint(p, i, y) {
  const a = ((p.legAz + (360 / p.legs) * i) * Math.PI) / 180;
  const r = p.footR + (p.shellR - p.footR) * (y / p.baseH);
  return new THREE.Vector3(Math.cos(a) * r, y, -Math.sin(a) * r);
}

function tankProfile(p, y0, level) {
  const R = p.shellR, D = p.bottomD, prof = [];
  const nb = level === 0 ? 10 : level === 1 ? 6 : level === 2 ? 3 : 1;
  if (!elevated(p)) prof.push([0.001, y0], [R, y0]);             // flat-bottomed ground tank
  else for (let i = 0; i <= nb; i++) { const t = (i / nb) * (Math.PI / 2); prof.push([Math.max(0.001, R * Math.sin(t)), y0 - D * Math.cos(t)]); }
  const eave = y0 + p.shellH, lip = 0.08;
  prof.push([R, eave], [R + lip, eave], [R + lip, eave + 0.06]);  // roof edge angle
  const nr = level === 0 ? 4 : 1;
  for (let i = 1; i <= nr; i++) { const f = i / nr; prof.push([Math.max(0.001, (R + lip) * (1 - f) + 0.12 * f), eave + 0.06 + (p.roofRise - 0.06) * f]); }
  return prof;
}

function level(p, L) {
  const S = LEVEL_SEG[L], R = p.shellR, y0 = elevated(p) ? p.baseH : 0, eave = y0 + p.shellH;
  const paint = new THREE.Color(p.paint), steel = new THREE.Color(p.steel), concrete = new THREE.Color(0x9a958c);
  const r = rng(p.seed + L);
  // weathering: rust streaks under the eave and seams, the shadowed north side darker, sun-faded roof (hero/mid)
  const streaks = Array.from({ length: 23 }, () => [r() * Math.PI * 2, 0.06 + r() * 0.1, 0.55 + r() * 0.4]);
  const shade = L > 1 ? null : (rad, y, ang) => {
    let k = 0.94 + 0.06 * Math.sin(ang * 3 + 1.3);
    if (y > eave + 0.05) {                                        // roof: radial seams every 15 deg
      if (L === 0) { const sAng = ((ang * 180) / Math.PI + 360) % 15; if (sAng < 0.9) k *= 0.82; }
      return k * 1.06;
    }
    for (const [a, w, len] of streaks) {
      const d = Math.abs(((ang - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      if (d < w && y > eave - p.shellH * len) k *= 0.86 + 0.14 * (d / w);
    }
    if (L === 0 && Math.abs(y - (y0 + p.shellH / 2)) < 0.03) k *= 0.85;   // girth seam
    return k;
  };
  const tank = [lathe(tankProfile(p, y0, L), S.tank, paint, shade)];
  const iron = [];
  const piers = [];
  // finial: knob on a short spike
  const apex = eave + p.roofRise;
  if (L <= 1) {
    iron.push(bar(new THREE.Vector3(0, apex - 0.05, 0), new THREE.Vector3(0, apex + p.finialH - 0.15, 0), 0.04, S.bar, steel));
    const k = new THREE.SphereGeometry(0.11, L === 0 ? 10 : 6, L === 0 ? 6 : 4); k.translate(0, apex + p.finialH - 0.11, 0); iron.push(prep(k, steel));
  } else iron.push(bar(new THREE.Vector3(0, apex - 0.05, 0), new THREE.Vector3(0, apex + p.finialH, 0), L === 3 ? 0.12 : 0.06, 3, steel));
  if (p.legs > 0) {
    const N = p.legs, levels = [0, ...p.panels, p.baseH];
    const legR = L === 3 ? 0.3 : 0.2;
    for (let i = 0; i < N; i++) {
      const foot = legPoint(p, i, 0), top = legPoint(p, i, p.baseH);
      iron.push(bar(foot, top, legR, L === 0 ? 8 : S.bar, steel));
      if (L <= 2) {   // concrete pier
        const b = new THREE.BoxGeometry(1.0, 1.2, 1.0); b.translate(foot.x, -0.5, foot.z); piers.push(prep(b, concrete));
      }
    }
    // horizontal struts at the panel points and a ring girder under the balcony
    if (L <= 2) for (const y of levels.slice(1)) for (let i = 0; i < N; i++) iron.push(bar(legPoint(p, i, y), legPoint(p, (i + 1) % N, y), L === 0 ? 0.11 : 0.13, S.rod || 4, steel));
    else for (let i = 0; i < N; i++) iron.push(bar(legPoint(p, i, p.panels[0] ?? p.baseH / 2), legPoint(p, (i + 1) % N, p.panels[0] ?? p.baseH / 2), 0.2, 3, steel));
    // X rods in each panel face
    if (S.rod) for (let k = 0; k < levels.length - 1; k++) for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, a = levels[k] + 0.25, b = levels[k + 1] - 0.25;
      iron.push(bar(legPoint(p, i, a), legPoint(p, j, b), 0.035, S.rod, steel), bar(legPoint(p, j, a), legPoint(p, i, b), 0.035, S.rod, steel));
    }
    // riser pipe from the ground to the bottom of the tank
    if (L <= 2) iron.push(bar(new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0, y0 - p.bottomD + 0.05, 0), p.riserR, S.bar + 2, steel));
    // balcony deck + railing
    const bw = p.balconyW;
    if (L <= 2) {
      tank.push(lathe([[R, y0 - 0.1], [R + bw, y0 - 0.1], [R + bw, y0 + 0.04], [R, y0 + 0.04]], S.tank, steel));
    }
    if (L <= 1) {
      const rr = R + bw - 0.04;
      for (const h of L === 0 ? [p.railH, p.railH * 0.5] : [p.railH]) {
        const t = new THREE.TorusGeometry(rr, L === 0 ? 0.03 : 0.05, 4, S.tank); t.rotateX(Math.PI / 2); t.translate(0, y0 + h, 0); iron.push(prep(t, steel));
      }
      if (L === 0) {
        const np = Math.round((2 * Math.PI * rr) / 1.25);
        for (let i = 0; i < np; i++) { const a = (i / np) * Math.PI * 2; iron.push(bar(new THREE.Vector3(Math.cos(a) * rr, y0, Math.sin(a) * rr), new THREE.Vector3(Math.cos(a) * rr, y0 + p.railH, Math.sin(a) * rr), 0.025, 4, steel)); }
      }
    }
    // ladder: up the inside face of leg 0 to the balcony, then up the shell and over the eave to the roof
    if (L === 0) {
      const ladder = (a, b, off) => {
        const d = new THREE.Vector3().subVectors(b, a), Ls = d.length();
        const side = new THREE.Vector3().crossVectors(d, _up).normalize().multiplyScalar(0.22);
        if (side.lengthSq() < 1e-6) side.copy(off ?? new THREE.Vector3(0.22, 0, 0));
        iron.push(bar(a.clone().add(side), b.clone().add(side), 0.025, 4, steel), bar(a.clone().sub(side), b.clone().sub(side), 0.025, 4, steel));
        for (let s = 0.3; s < Ls; s += 0.3) { const q = a.clone().addScaledVector(d, s / Ls); iron.push(bar(q.clone().add(side), q.clone().sub(side), 0.012, 3, steel)); }
      };
      const f = legPoint(p, 0, 0.3), t = legPoint(p, 0, p.baseH - 0.1);
      const inward = new THREE.Vector3(-f.x, 0, -f.z).normalize().multiplyScalar(0.35);
      ladder(f.clone().add(inward), t.clone().add(inward));
      const a0 = (p.legAz * Math.PI) / 180, ux = Math.cos(a0), uz = -Math.sin(a0);
      const sideV = new THREE.Vector3(-uz, 0, ux).multiplyScalar(0.22);
      ladder(new THREE.Vector3(ux * (R + 0.18), y0 + 0.05, uz * (R + 0.18)), new THREE.Vector3(ux * (R + 0.18), eave + 0.3, uz * (R + 0.18)), sideV);
      ladder(new THREE.Vector3(ux * (R + 0.18), eave + 0.3, uz * (R + 0.18)), new THREE.Vector3(ux * 0.9, apex - 0.9 * (p.roofRise / R) + 0.12, uz * 0.9), sideV);
      // roof vent / hatch near the top of the ladder
      const v = new THREE.CylinderGeometry(0.22, 0.28, 0.35, 8); v.translate(-ux * 1.0, apex - (p.roofRise / R) * 1.0 + 0.12, -uz * 1.0); iron.push(prep(v, steel));
    }
  } else if (p.pedestal) {
    // single steel column flaring at the foot and into a cone under the bowl, on a round footing
    const cr = p.colR ?? Math.max(1.5, R * 0.25), top = y0 - p.bottomD * 0.55;
    const n = L === 0 ? 12 : 4, prof = [[cr * 1.6, 0], [cr * 1.15, 1.5]];
    for (let i = 1; i <= n; i++) prof.push([cr, (top - 2) * (i / n) + 1.5 * (1 - i / n)]);
    prof.push([R * 0.62, top + p.bottomD * 0.35]);
    tank.push(lathe(prof.map(([a, b]) => [a, b]), S.tank, paint, shade));
    const f = new THREE.CylinderGeometry(cr * 1.9, cr * 1.9, 0.6, S.tank); f.translate(0, 0, 0); piers.push(prep(f, concrete));
  } else {
    // ground standpipe / reservoir: concrete ring footing and a ladder line
    const f = new THREE.CylinderGeometry(R + 0.3, R + 0.3, 0.5, S.tank); f.translate(0, 0.0, 0); piers.push(prep(f, concrete));
  }
  const g = new THREE.Group();
  g.name = `water-tower:${WATER_TOWER_LEVELS[L]}`;
  const mk = (geos, mat, name) => { if (!geos.length) return; const m = new THREE.Mesh(merge(geos), mat); m.name = name; m.castShadow = true; m.receiveShadow = true; g.add(m); };
  const mats = materials();
  mk(tank, mats.paint, 'tank');
  mk(iron, mats.paint, 'steel');
  mk(piers, mats.paint, 'piers');
  let tris = 0; g.traverse((o) => { if (o.isMesh) tris += o.geometry.attributes.position.count / 3; });
  g.userData.tris = tris;
  return g;
}

let _mats = null;
function materials() {
  // one vertex-coloured material for everything (paint, bare steel and concrete are vertex colours): 1 draw call per level
  return (_mats ||= { paint: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.1 }) });
}

// waterTower({ lod: 'auto'|'hero'|'mid'|'far'|'impostor', ...SILK_MILL_TOWER overrides })
export function waterTower(opts = {}) {
  const p = { ...SILK_MILL_TOWER };
  for (const [k, v] of Object.entries(opts)) if (k !== 'lod' && v !== undefined && v !== null) p[k] = v;
  if (typeof p.paint === 'string') p.paint = parseInt(p.paint.replace('#', ''), 16);
  const i = WATER_TOWER_LEVELS.indexOf(opts.lod);
  let obj;
  if (i >= 0) obj = level(p, i);
  else { obj = new THREE.LOD(); for (let k = 0; k < 4; k++) obj.addLevel(level(p, k), WATER_TOWER_LOD_DIST[k]); }
  obj.name = obj.isLOD ? 'water-tower' : obj.name;
  obj.userData.height = towerHeight(p);
  obj.userData.opts = p;
  return obj;
}
