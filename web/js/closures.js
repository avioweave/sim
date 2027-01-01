// Closures at the ends of paper streets (build/planned_roads.py): a Type III "ROAD CLOSED" barricade with two drums
// where a planned / under-construction street meets a real road, three drums across a dead end. Positions come from
// the vec tiles' `cl` list: [e, n, heading into the closed street (rad, 0 = north), 'barricade'|'cones', 'uc'|'pl'].
// Placement is by rule (inferred), not mapped. Only near the camera (ground modes), owned and updated by Roads.
import * as THREE from 'three';

const NEAR = 600, FAR = 800;
const ORANGE = 0xe8661c, WHITE = 0xf2f2ee;

// world-from-local for a closure: local x across the closed street, local +z facing back toward the open road
export function closureFrame(e, n, heading) {
  const de = Math.sin(heading), dn = Math.cos(heading);        // unit vector into the closed street (east, north)
  return {
    at: (along, across) => [e + de * along + dn * across, n + dn * along - de * across],
    rotY: -heading,
  };
}

// item layout for one closure: [kind, along (m into the street), across (m)]
export function closureLayout(kind) {
  if (kind === 'barricade') return [['barricade', 6, 0], ['drum', 6, -3.2], ['drum', 6, 3.2]];
  return [['drum', 2, -2.6], ['drum', 2, 0], ['drum', 2, 2.6]];
}

let shared = null;
function parts() {
  if (shared) return shared;
  const lam = (c, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0, ...extra });
  const orange = lam(ORANGE), white = lam(WHITE), post = lam(0x9a9a96), black = lam(0x222222);
  let stripes = orange, sign = white;
  if (typeof document !== 'undefined' && document.createElement) {
    // rail boards: diagonal orange/white stripes; the sign: black "ROAD CLOSED" on white (MUTCD R11-2)
    const c = document.createElement('canvas'); c.width = 256; c.height = 32;
    const g = c.getContext('2d');
    if (g) {
      g.fillStyle = '#f2f2ee'; g.fillRect(0, 0, 256, 32);
      g.fillStyle = '#e8661c';
      for (let x = -32; x < 288; x += 32) { g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 16, 32); g.lineTo(x + 48, 0); g.lineTo(x + 32, 0); g.fill(); }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      stripes = lam(0xffffff, { map: t });
    }
    const s = document.createElement('canvas'); s.width = 256; s.height = 128;
    const h = s.getContext('2d');
    if (h) {
      h.fillStyle = '#f4f4f0'; h.fillRect(0, 0, 256, 128);
      h.strokeStyle = '#111'; h.lineWidth = 6; h.strokeRect(6, 6, 244, 116);
      h.fillStyle = '#111'; h.font = 'bold 44px sans-serif'; h.textAlign = 'center'; h.textBaseline = 'middle';
      h.fillText('ROAD', 128, 42); h.fillText('CLOSED', 128, 90);
      const t = new THREE.CanvasTexture(s); t.colorSpace = THREE.SRGBColorSpace;
      sign = lam(0xffffff, { map: t });
    }
  }
  shared = {
    orange, white, post, black, stripes, sign,
    band: new THREE.CylinderGeometry(0.29, 0.29, 0.18, 14),
    base: new THREE.CylinderGeometry(0.36, 0.36, 0.08, 14),
    rail: new THREE.BoxGeometry(2.6, 0.22, 0.04),
    postG: new THREE.BoxGeometry(0.08, 1.75, 0.08),
    signG: new THREE.BoxGeometry(1.2, 0.6, 0.03),
  };
  return shared;
}

// channelizer drum: five 18 cm bands, orange / white, on a black ballast ring
export function makeDrum() {
  const P = parts();
  const g = new THREE.Group();
  const base = new THREE.Mesh(P.base, P.black); base.position.y = 0.04; g.add(base);
  for (let i = 0; i < 5; i++) {
    const m = new THREE.Mesh(P.band, i % 2 ? P.white : P.orange);
    m.position.y = 0.08 + 0.09 + i * 0.18; g.add(m);
  }
  g.name = 'drum';
  return g;
}

// Type III barricade: three striped rails on two posts, ROAD CLOSED sign on top, facing local +z
export function makeBarricade() {
  const P = parts();
  const g = new THREE.Group();
  for (const x of [-1.1, 1.1]) { const p = new THREE.Mesh(P.postG, P.post); p.position.set(x, 0.875, 0); g.add(p); }
  for (const y of [0.55, 0.95, 1.35]) { const r = new THREE.Mesh(P.rail, P.stripes); r.position.set(0, y, 0.05); g.add(r); }
  const s = new THREE.Mesh(P.signG, [P.white, P.white, P.white, P.white, P.sign, P.white]);
  s.position.set(0, 1.95, 0.06); g.add(s);
  g.name = 'barricade';
  return g;
}

export class Closures {
  constructor(vec, terrain) {
    this.vec = vec;
    this.terrain = terrain;
    this.group = new THREE.Group();
    this.group.name = 'closures';
    this.items = new Map();
  }

  ground(e, n) {
    const T = this.terrain;
    const t = T.drawnTileAt ? T.drawnTileAt(e, n) : null;
    if (!t) return null;
    return T.drawnHeight(e, n, t);
  }

  update(e, n) {
    const want = new Set();
    const dv = this.terrain.drawVersion || 0;
    const redrape = dv !== this.lastDv;
    this.lastDv = dv;
    for (const t of this.vec.tiles.values()) {
      if (t.state !== 'loaded' || !t.data.cl) continue;
      t.data.cl.forEach((c, i) => {
        const d = Math.hypot(c[0] - e, c[1] - n);
        const k = `${t.k}:${i}`;
        if (d > FAR || (d > NEAR && !this.items.has(k))) return;
        want.add(k);
        let obj = this.items.get(k);
        if (!obj) {
          obj = this.build(c);
          this.items.set(k, obj); this.group.add(obj);
        }
        if (redrape || !obj.userData.placed) this.place(obj);
      });
    }
    for (const [k, obj] of this.items) if (!want.has(k)) { this.group.remove(obj); this.items.delete(k); }
  }

  build(c) {
    const [e, n, heading, kind, st] = c;
    const f = closureFrame(e, n, heading);
    const g = new THREE.Group();
    g.userData = { kind, st, placed: false, parts: [] };
    for (const [what, along, across] of closureLayout(kind)) {
      const m = what === 'barricade' ? makeBarricade() : makeDrum();
      const [x, y] = f.at(along, across);
      m.rotation.y = f.rotY;
      m.userData.en = [x, y];
      g.add(m); g.userData.parts.push(m);
    }
    g.name = `closure:${kind}`;
    return g;
  }

  place(g) {
    let ok = true;
    for (const m of g.userData.parts) {
      const [x, y] = m.userData.en;
      let h = this.ground(x, y);
      if (h == null) { ok = false; h = this.terrain.height(x, y, 0); }
      m.position.set(x, h, -y);
    }
    g.userData.placed = ok;
  }

  clear() {
    for (const obj of this.items.values()) this.group.remove(obj);
    this.items.clear();
  }
}
