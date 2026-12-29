// v2 trees (Blueprint Hold model v2): the flora layer's generator (trees/generator.js, unchanged) with more crown
// points, one skeleton shared by the near and mid levels, and a richer mesh:
//   - bark: per-species bark patterns in free atlas cells (furrowed, plated, shaggy, smooth, blocky, lenticels,
//     patchy), more sides on the trunk and limbs, furrow ridges displaced into the trunk geometry
//   - root flare: buttress lobes where the trunk meets the ground
//   - leaf clusters: each generator cluster gains satellite cards (denser, rounder clusters; species leaf shapes
//     from the v1 atlas: lobed oaks, palmate maples, compound hickories/ash/walnut, needles, scales)
//   - LOD: near (full), mid (same skeleton, thin twigs culled, merged bigger cards), far (the generator's proxy)
// Same seasonal material and instance attributes as the sim's forest (render.js makeTreeMaterial), so phenology,
// fall color, leaf drop, bloom and snow all work unchanged.
import * as THREE from 'three';
import { FORMS, generateTree, hash32, mulberry32 } from '../trees/generator.js';
import { CELL, makeAtlas, makeTreeMaterial } from '../trees/render.js';

// atlas cells 9..15 are unused by v1 (4 x 4 grid); v2 draws bark patterns there
const GRID = 4;
export const BARK_CELL = { furrowed: 9, plated: 10, shaggy: 11, smooth: 12, blocky: 13, lenticel: 14, patchy: 15 };
const cellUV = (cell) => { const cx = cell % GRID, cy = Math.floor(cell / GRID); return [cx / GRID, 1 - (cy + 1) / GRID, (cx + 1) / GRID, 1 - cy / GRID]; };

// bark type per species (Virginia field-guide descriptions) and the ridge depth it gets in the geometry
export const BARK_TYPE = {
  white_oak: 'plated', chestnut_oak: 'furrowed', red_oak: 'furrowed', scarlet_oak: 'blocky', black_oak: 'blocky',
  red_maple: 'smooth', sugar_maple: 'plated', tulip_poplar: 'furrowed', mockernut: 'furrowed', pignut: 'furrowed',
  shagbark: 'shaggy', black_walnut: 'furrowed', sycamore: 'patchy', black_locust: 'furrowed', dogwood: 'blocky',
  redbud: 'smooth', black_cherry: 'plated', sassafras: 'furrowed', beech: 'smooth', white_ash: 'furrowed',
  blackgum: 'blocky', silver_maple: 'shaggy', boxelder: 'furrowed', sweet_birch: 'lenticel', white_pine: 'furrowed',
  virginia_pine: 'plated', pitch_pine: 'plated', hemlock: 'furrowed', red_cedar: 'shaggy', callery_pear: 'plated',
  crape_myrtle: 'patchy', norway_spruce: 'plated', leyland: 'shaggy',
};
const RIDGE = { furrowed: 0.13, plated: 0.08, shaggy: 0.1, smooth: 0.0, blocky: 0.07, lenticel: 0.0, patchy: 0.015 };

let _atlas = null;
export function atlasV2() {
  if (_atlas) return _atlas;
  const tex = makeAtlas();
  const cv = tex.image, g = cv.getContext('2d');
  const S = cv.width / GRID;
  const R = mulberry32(2027);
  const at = (cell, fn) => { g.save(); g.translate((cell % GRID) * S, Math.floor(cell / GRID) * S); g.beginPath(); g.rect(0, 0, S, S); g.clip(); fn(); g.restore(); };
  const grey = (v) => `rgb(${v},${v},${v})`;
  at(BARK_CELL.furrowed, () => {   // light ridges between dark interlacing furrows
    g.fillStyle = grey(215); g.fillRect(0, 0, S, S);
    for (let i = 0; i < 26; i++) {
      g.strokeStyle = grey(70 + Math.floor(R() * 50)); g.lineWidth = 3 + R() * 6;
      let x = R() * S; g.beginPath(); g.moveTo(x, 0);
      for (let y = 0; y <= S; y += 16) { x += (R() - 0.5) * 18; g.lineTo(x, y); }
      g.stroke();
    }
    for (let i = 0; i < 140; i++) { g.fillStyle = grey(180 + Math.floor(R() * 60)); g.fillRect(R() * S, R() * S, 2 + R() * 4, 6 + R() * 18); }
  });
  at(BARK_CELL.plated, () => {     // irregular plates with dark gaps
    g.fillStyle = grey(60); g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 18 + R() * 16) for (let x = -10; x < S; x += 24 + R() * 22) {
      g.fillStyle = grey(170 + Math.floor(R() * 70)); g.fillRect(x + 2, y + 2, 20 + R() * 20, 14 + R() * 18);
    }
  });
  at(BARK_CELL.shaggy, () => {     // long loose vertical strips
    g.fillStyle = grey(70); g.fillRect(0, 0, S, S);
    for (let i = 0; i < 40; i++) {
      const x = R() * S, w = 5 + R() * 10, y0 = R() * S * 0.6, h = S * (0.3 + R() * 0.7);
      g.fillStyle = grey(150 + Math.floor(R() * 90)); g.fillRect(x, y0, w, h);
      g.fillStyle = grey(235); g.fillRect(x, y0, 1.5, h);
    }
  });
  at(BARK_CELL.smooth, () => {     // smooth gray with faint horizontal marks
    g.fillStyle = grey(225); g.fillRect(0, 0, S, S);
    for (let i = 0; i < 60; i++) { g.fillStyle = grey(190 + Math.floor(R() * 30)); g.fillRect(R() * S, R() * S, 10 + R() * 30, 1.5 + R() * 2); }
  });
  at(BARK_CELL.blocky, () => {     // alligator blocks
    g.fillStyle = grey(55); g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 20) for (let x = (y / 20) % 2 ? -8 : 0; x < S; x += 20) { g.fillStyle = grey(150 + Math.floor(R() * 80)); g.fillRect(x + 2, y + 2, 15 + R() * 3, 15 + R() * 3); }
  });
  at(BARK_CELL.lenticel, () => {   // smooth dark birch/cherry bark with horizontal lenticels
    g.fillStyle = grey(200); g.fillRect(0, 0, S, S);
    for (let i = 0; i < 120; i++) { g.fillStyle = grey(70 + Math.floor(R() * 40)); g.fillRect(R() * S, R() * S, 8 + R() * 22, 2 + R() * 2); }
  });
  at(BARK_CELL.patchy, () => {     // sycamore / crape myrtle: mottled light and mid patches
    g.fillStyle = grey(235); g.fillRect(0, 0, S, S);
    for (let i = 0; i < 50; i++) { g.fillStyle = grey(130 + Math.floor(R() * 70)); g.beginPath(); g.ellipse(R() * S, R() * S, 10 + R() * 30, 8 + R() * 22, R() * 3, 0, Math.PI * 2); g.fill(); }
  });
  tex.needsUpdate = true;
  _atlas = tex;
  return tex;
}

// denser crowns: a v2 copy of each form with more crown points (FORMS gets extra '<form>@v2' keys; the sim's own
// forms are untouched). Conifers keep their whorl rules; their density comes from the satellite cards below.
function v2Species(sp) {
  if (FORMS[sp.form].kind === 'con') return sp;     // conifer() branches on sp.form names: keep them
  const key = sp.form + '@v2';
  if (!FORMS[key]) {
    const F = FORMS[sp.form];
    FORMS[key] = F.pts ? { ...F, pts: Math.round(F.pts * 1.9) } : { ...F };
  }
  return { ...sp, form: key };
}

const BARK_SIDES = [[10, 6, 4], [6, 4, 3], [5, 3, 3]];   // [lod][trunk, limb, twig]

// generator output -> BufferGeometry with the v1 attribute set (aKind / aPivot / aRand / color)
export function buildGeometryV2(tree, sp, lod) {
  const pos = [], nrm = [], uv = [], col = [], kind = [], piv = [], rnd = [], idx = [];
  const bark = new THREE.Color(sp.bark), barkUp = sp.bark_upper ? new THREE.Color(sp.bark_upper) : null;
  const btype = BARK_TYPE[sp.key] || 'furrowed';
  const bu = cellUV(BARK_CELL[btype]);
  const ridge = RIDGE[btype];
  const minR = lod === 0 ? 0.00015 : 0.0011;
  const maxR = tree.segs.reduce((m, s) => Math.max(m, s.ra), 0);
  const R = mulberry32(hash32(sp.id, 77));
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), u1 = new THREE.Vector3(), u2 = new THREE.Vector3(), v = new THREE.Vector3();
  const ring = (c, r, n, u1, u2, vv, cc, phase, amp, flare = 0) => {
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * Math.PI * 2;
      v.copy(u1).multiplyScalar(Math.cos(t)).addScaledVector(u2, Math.sin(t));
      // furrows: ridges around the trunk; flare: buttress lobes at the root
      const k = 1 + amp * (Math.abs(Math.sin(t * 3.5 + phase)) - 0.5) + flare * (0.55 + 0.35 * Math.cos(t * 5 + phase));
      nrm.push(v.x, v.y, v.z);
      pos.push(c.x + v.x * r * k, c.y + v.y * r * k, c.z + v.z * r * k);
      uv.push(bu[0] + (bu[2] - bu[0]) * (0.03 + 0.94 * i / n), bu[1] + (bu[3] - bu[1]) * vv);
      col.push(cc.r, cc.g, cc.b); kind.push(0); piv.push(c.x, c.y, c.z); rnd.push(0);
    }
  };
  for (const s of tree.segs) {
    if (s.ra < minR && lod > 0) continue;
    a.fromArray(s.a); b.fromArray(s.b); d.subVectors(b, a);
    const L = d.length();
    if (L < 1e-5) continue;
    d.divideScalar(L);
    u1.set(0, 1, 0); if (Math.abs(d.y) > 0.9) u1.set(1, 0, 0);
    u1.cross(d).normalize(); u2.crossVectors(d, u1).normalize();
    const big = s.ra > maxR * 0.35, mid = s.ra > 0.004;
    const n = BARK_SIDES[lod][big ? 0 : mid ? 1 : 2];
    const amp = big ? ridge : mid ? ridge * 0.4 : 0;
    const phase = R() * 6.28;
    const cc = (y) => (barkUp && y > 0.35 && s.ra < 0.008 ? barkUp : bark);
    const isRoot = s.a[1] < -0.01 && s.ra > maxR * 0.6;
    const base = pos.length / 3;
    const rings = isRoot && lod < 2 ? [[0, 1.3], [0.15, 0.5], [0.4, 0.12], [1, 0]] : [[0, 0], [1, 0]];
    const thick = big ? 1.25 : 1;   // the generator's trunks read thin next to real 20-30 m trees
    for (const [t, fl] of rings) {
      const c = a.clone().lerp(b, t), r = (s.ra + (s.rb - s.ra) * t) * thick;
      ring(c, r, n, u1, u2, 0.05 + 0.9 * t, cc(c.y), phase, amp, fl);
    }
    for (let q = 0; q < rings.length - 1; q++) for (let i = 0; i < n; i++) {
      const i0 = base + q * (n + 1) + i, i1 = i0 + 1, j0 = i0 + n + 1, j1 = j0 + 1;
      idx.push(i0, j0, i1, i1, j0, j1);
    }
  }
  // leaf, blossom and twig cards; near adds satellite cards around each leaf card (rounder, denser clusters)
  const leafCell = CELL[sp.card] ?? CELL.broad;
  const n0 = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
  const quad = (p, nv, s, rot, kd, rr) => {
    const cell = kd === 1 ? (lod === 2 && sp.kind !== 'conifer' ? CELL.broad : leafCell) : kd === 2 ? CELL.blossom : CELL.twig;
    const uvr = cellUV(cell);
    n0.fromArray(nv).normalize();
    t1.set(0, 1, 0); if (Math.abs(n0.y) > 0.92) t1.set(1, 0, 0);
    t1.cross(n0).normalize(); t2.crossVectors(n0, t1).normalize();
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const ax = t1.clone().multiplyScalar(cr).addScaledVector(t2, sr), ay = t1.clone().multiplyScalar(-sr).addScaledVector(t2, cr);
    const h = s / 2, base = pos.length / 3;
    const bright = 0.82 + 0.3 * rr;
    const cc = kd === 3 ? [bark.r * 1.4, bark.g * 1.4, bark.b * 1.4] : [bright, bright, bright];
    for (const [sx, sy, uu, vv] of [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]]) {
      pos.push(p[0] + (ax.x * sx + ay.x * sy) * h, p[1] + (ax.y * sx + ay.y * sy) * h, p[2] + (ax.z * sx + ay.z * sy) * h);
      nrm.push(n0.x + (ax.x * sx + ay.x * sy) * 0.35, n0.y + (ax.y * sx + ay.y * sy) * 0.35 + 0.15, n0.z + (ax.z * sx + ay.z * sy) * 0.35);
      uv.push(uvr[0] + (uvr[2] - uvr[0]) * uu, uvr[1] + (uvr[3] - uvr[1]) * vv);
      col.push(cc[0], cc[1], cc[2]); kind.push(kd); piv.push(p[0], p[1], p[2]); rnd.push(rr);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const cards = tree.cards;
  for (let ci = 0; ci < cards.length; ci++) {
    const c = cards[ci];
    if (lod === 1) {   // mid: every other leaf card, 1.5x, twig cards every third
      if ((c.kind === 1 && ci % 2) || (c.kind === 3 && ci % 3)) continue;
      quad(c.p, c.n, c.s * (c.kind === 1 ? 1.5 : 1.3), c.rot, c.kind, c.r);
      continue;
    }
    quad(c.p, c.n, c.s, c.rot, c.kind, c.r);
    if (lod === 0 && c.kind === 1) {
      const sat = 2;   // broadleaf: rounder clusters; conifers: fuller sprays along the branches
      for (let k = 0; k < sat; k++) {
        const o = [(R() - 0.5) * c.s * 0.7, (R() - 0.3) * c.s * 0.5, (R() - 0.5) * c.s * 0.7];
        const nn = [c.n[0] + (R() - 0.5) * 0.8, c.n[1] + (R() - 0.3) * 0.6, c.n[2] + (R() - 0.5) * 0.8];
        quad([c.p[0] + o[0], c.p[1] + o[1], c.p[2] + o[2]], nn, c.s * (0.65 + 0.25 * R()), R() * 6.28, 1, (c.r + 0.37 * (k + 1)) % 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  g.setAttribute('aPivot', new THREE.Float32BufferAttribute(piv, 3));
  g.setAttribute('aRand', new THREE.Float32BufferAttribute(rnd, 1));
  g.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.userData.tris = idx.length / 3;
  return g;
}

// one tree: near and mid share the lod-0 skeleton of the same seed (so switching levels keeps the shape); far uses
// the generator's proxy. instance = { iLeaf, iSummer, iFlower, iState } arrays (index.js treeInstanceAttrs).
export function treeMeshV2(sp, seed, lod, instance, height) {
  const spv = v2Species(sp);
  const s = hash32(sp.id, 0, seed, 2027);
  const tree = generateTree(spv, s, lod === 2 ? 2 : 0);
  const geo = buildGeometryV2(tree, sp, lod);
  for (const [name, v] of Object.entries(instance)) geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(v), v.length));
  const im = new THREE.InstancedMesh(geo, makeTreeMaterial(atlasV2()), 1);
  im.setMatrixAt(0, new THREE.Matrix4().makeScale(height, height, height));
  im.computeBoundingSphere();
  im.name = `tree-v2:${sp.key}:${lod}`;
  return im;
}
