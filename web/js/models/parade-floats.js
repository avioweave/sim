// Christmas parade set (events/merry-market.js; Blueprint Hold rows county-parade-float, county-fire-engine-parade,
// county-classic-car): generic holiday floats on a decorated flatbed pulled by a pickup, a fire engine with a flashing
// light bar, and a 1950s-style classic sedan. Side profiles are extruded with bevels (kit.js profileGeo), parts are
// merged per material (Kit), bulbs are one instanced mesh plus a glow sprite cloud per unit. No names, logos or
// lettering anywhere: floats carry themes only (winter, gifts, gingerbread, tree, candy, Santa's sleigh).
// Units: metres, +y up, front -z, origin on the ground at the unit's centre.
import * as THREE from 'three';
import { Kit, V, lam, phong, xf, profileGeo, rodGeo, taperTube, tint } from './kit.js';

export const FLOAT_THEMES = ['winter', 'gifts', 'gingerbread', 'tree', 'candy', 'santa'];
export const BULB_COLORS = [0xff3b30, 0x34c759, 0xffd60a, 0x0a84ff, 0xff9f0a, 0xffffff];

let M = null;
function mats() {
  if (M) return M;
  M = {
    tire: lam(0x1b1b1d), rim: phong(0xc9ccd0, { shininess: 80 }), chrome: phong(0xdfe3e8, { shininess: 120, specular: 0x888888 }),
    glass: phong(0x1c2733, { shininess: 90, specular: 0x666666 }), deck: lam(0x6b5a45), white: lam(0xf4f4f0), snow: lam(0xf6f8fb),
    black: lam(0x18181a), carrot: lam(0xe8771e), green: lam(0x1f6b34), darkGreen: lam(0x174d27), brown: lam(0x8a5a2b),
    icing: lam(0xfbf6ee), red: lam(0xb3141b), gold: phong(0xd9a520, { shininess: 70, specular: 0x886622 }), skin: lam(0xf0c4a2),
    fireRed: phong(0xb5121b, { shininess: 60 }), steel: lam(0x9aa0a6), vc: lam(0xffffff, { vertexColors: true }),
    lampW: new THREE.MeshBasicMaterial({ color: 0xfff6d8 }), lampR: new THREE.MeshBasicMaterial({ color: 0xff2a1a }),
  };
  M.bulb = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  return M;
}

const PC = new Map();
const pc = (hex) => { if (!PC.has(hex)) PC.set(hex, phong(hex)); return PC.get(hex); };

function wheel(kit, x, z, r = 0.4, w = 0.24, whitewall = false) {
  const m = mats();
  kit.add(m.tire, xf(new THREE.CylinderGeometry(r, r, w, 18), x, r, z, 0, 0, Math.PI / 2));
  kit.add(whitewall ? m.white : m.rim, xf(new THREE.CylinderGeometry(r * (whitewall ? 0.78 : 0.55), r * (whitewall ? 0.78 : 0.55), w + 0.02, 14), x, r, z, 0, 0, Math.PI / 2));
  if (whitewall) kit.add(m.rim, xf(new THREE.CylinderGeometry(r * 0.5, r * 0.5, w + 0.04, 14), x, r, z, 0, 0, Math.PI / 2));
}

// soft round glow texture shared by every bulb cloud
let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

// bulbs: list of [x, y, z, colorHex]; one instanced sphere mesh + one additive glow cloud
export function bulbString(bulbs, { r = 0.045, glow = 0.55, name = 'bulbs' } = {}) {
  const g = new THREE.Group(); g.name = name;
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(r, 6, 4), mats().bulb, bulbs.length);
  const pos = new Float32Array(bulbs.length * 3), col = new Float32Array(bulbs.length * 3);
  const m = new THREE.Matrix4(), c = new THREE.Color();
  bulbs.forEach(([x, y, z, hex], i) => {
    mesh.setMatrixAt(i, m.makeTranslation(x, y, z));
    mesh.setColorAt(i, c.setHex(hex));
    pos.set([x, y, z], i * 3); col.set([c.r, c.g, c.b], i * 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: glow, map: glowTexture(), vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  pts.name = name + '-glow';
  g.add(mesh, pts);
  return g;
}
// bulbs every `step` metres along a polyline of Vector3s, cycling colours
export function bulbsAlong(points, step, colors = BULB_COLORS, out = []) {
  let k = out.length;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1], L = a.distanceTo(b);
    for (let s = 0; s < L; s += step) { const p = a.clone().lerp(b, s / L); out.push([p.x, p.y, p.z, colors[k++ % colors.length]]); }
  }
  return out;
}

// ---------------------------------------------------------------- pickup that pulls a float (front at z = 0)
function pickup(kit, color, len = 5.3, w = 2.0) {
  const m = mats(), body = pc(color);
  const prof = [[0, 0.45], [0, 0.9], [0.12, 1.02], [1.45, 1.13], [1.95, 1.22], [2.35, 1.86], [3.35, 1.9], [3.5, 1.3], [5.25, 1.24], [len, 1.1], [len, 0.45]];
  kit.add(body, profileGeo(prof, w, 0.05));
  kit.add(m.glass, profileGeo([[1.99, 1.27], [2.35, 1.8], [3.3, 1.84], [3.42, 1.32]], w + 0.02, 0));
  kit.add(m.chrome, xf(new THREE.BoxGeometry(w + 0.06, 0.18, 0.12), 0, 0.55, -0.02));
  kit.add(m.chrome, xf(new THREE.BoxGeometry(w + 0.06, 0.16, 0.1), 0, 0.55, len + 0.02));
  for (const sx of [-1, 1]) {
    kit.add(m.lampW, xf(new THREE.CylinderGeometry(0.1, 0.1, 0.04, 10), sx * (w / 2 - 0.28), 0.86, -0.01, Math.PI / 2));
    kit.add(m.lampR, xf(new THREE.BoxGeometry(0.12, 0.25, 0.04), sx * (w / 2 - 0.1), 0.92, len + 0.01));
    wheel(kit, sx * (w / 2 - 0.1), 1.0); wheel(kit, sx * (w / 2 - 0.1), 4.25);
  }
}

// ---------------------------------------------------------------- theme props on the deck (deck top at y0, length L)
function themeProps(kit, theme, y0, L, w, bulbs) {
  const m = mats();
  const z0 = 0;   // deck front
  if (theme === 'winter') {
    kit.add(m.snow, xf(new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0, y0, z0 + L * 0.55, 0, 0, 0, w * 0.45, 0.5, L * 0.42));
    for (const [x, z, s] of [[-0.55, L * 0.35, 1], [0.6, L * 0.68, 0.85]]) {
      let y = y0 + 0.35;
      for (const r of [0.55, 0.4, 0.28].map((v) => v * s)) { kit.add(m.snow, xf(new THREE.SphereGeometry(r, 14, 10), x, y + r * 0.8, z)); y += r * 1.55; }
      const hy = y + 0.05;
      kit.add(m.black, xf(new THREE.CylinderGeometry(0.22 * s, 0.22 * s, 0.03, 14), x, hy - 0.1, z));
      kit.add(m.black, xf(new THREE.CylinderGeometry(0.15 * s, 0.15 * s, 0.3 * s, 14), x, hy + 0.05 * s, z));
      kit.add(m.carrot, xf(new THREE.ConeGeometry(0.04 * s, 0.25 * s, 8), x, hy - 0.42 * s, z - 0.3 * s, -Math.PI / 2));
      kit.add(m.red, xf(new THREE.TorusGeometry(0.27 * s, 0.05, 6, 14), x, hy - 0.62 * s, z, Math.PI / 2));
    }
    for (let i = 0; i < 4; i++) {   // flake stars on poles
      const x = (i % 2 ? 1 : -1) * (w / 2 - 0.25), z = z0 + 1.2 + i * (L - 2.4) / 3, top = y0 + 2.2 + (i % 2) * 0.4;
      kit.add(m.steel, rodGeo(V(x, y0, z), V(x, top, z), 0.025));
      for (let a = 0; a < 3; a++) kit.add(m.white, xf(new THREE.BoxGeometry(0.7, 0.06, 0.04), x, top + 0.3, z, 0, 0, a * Math.PI / 3));
      bulbs.push([x, top + 0.3, z, 0xffffff]);
    }
  } else if (theme === 'gifts') {
    const cols = [0xc81d25, 0x1f7a3a, 0x2357a6, 0xe0b52a, 0x8e2c8f, 0xf2f2ee];
    const boxes = [[-0.6, 1.4, 1.1, 0.9], [0.55, 1.2, 0.8, 1.2], [0, 3.0, 1.3, 1.4], [-0.7, 4.6, 0.9, 0.7], [0.6, 4.9, 1.0, 1.0], [0, 6.4, 1.2, 1.1], [0.1, 3.0, 0.7, 0.7]];
    boxes.forEach(([x, z, s, h], i) => {
      const y = i === 6 ? y0 + 1.4 : y0;
      const c = pc(cols[i % cols.length]), rib = i % cols.length === 3 ? m.red : m.gold;
      kit.add(c, xf(new THREE.BoxGeometry(s, h, s), x, y + h / 2, z, 0, i * 0.4));
      kit.add(rib, xf(new THREE.BoxGeometry(s + 0.02, h + 0.02, 0.12), x, y + h / 2, z, 0, i * 0.4));
      kit.add(rib, xf(new THREE.BoxGeometry(0.12, h + 0.02, s + 0.02), x, y + h / 2, z, 0, i * 0.4));
      kit.add(rib, xf(new THREE.TorusGeometry(0.13, 0.04, 6, 10), x - 0.1, y + h + 0.1, z, 0, i * 0.4));
      kit.add(rib, xf(new THREE.TorusGeometry(0.13, 0.04, 6, 10), x + 0.1, y + h + 0.1, z, 0, i * 0.4 + 0.5));
    });
  } else if (theme === 'gingerbread') {
    const hx = 1.0, hz = 1.6, hh = 1.5, zc = z0 + L * 0.5;
    kit.add(m.brown, xf(new THREE.BoxGeometry(hx * 2, hh, hz * 2), 0, y0 + hh / 2, zc));
    const roofGeo = new THREE.BufferGeometry();
    const H = 1.1, ox = hx + 0.25, oz = hz + 0.25, y1 = y0 + hh;
    const P = [[-ox, y1, zc - oz], [ox, y1, zc - oz], [0, y1 + H, zc - oz], [-ox, y1, zc + oz], [ox, y1, zc + oz], [0, y1 + H, zc + oz]];
    const T = [[0, 2, 1], [3, 4, 5], [0, 3, 5], [0, 5, 2], [1, 2, 5], [1, 5, 4]];
    const pos = []; for (const t of T) for (const i of t) pos.push(...P[i]);
    roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); roofGeo.computeVertexNormals();
    kit.add(m.icing, roofGeo);
    kit.add(m.icing, xf(new THREE.BoxGeometry(0.5, 0.9, 0.04), 0, y0 + 0.45, zc - hz - 0.01));
    for (let i = 0; i < 10; i++) {
      const c = [m.red, m.green, m.gold][i % 3];
      kit.add(c, xf(new THREE.SphereGeometry(0.08, 8, 6), (i % 2 ? 1 : -1) * (hx + 0.02), y0 + 0.35 + (i % 4) * 0.3, zc - hz + 0.3 + Math.floor(i / 2) * 0.6));
    }
    for (const sx of [-1, 1]) {   // candy-cane posts at the corners
      const cane = taperTube([V(0, 0, 0), V(0, 1.4, 0), V(0, 1.7, 0.12), V(0, 1.6, 0.32)], 0.07, 0.07, 18, 6);
      tint(cane, (x, y, z) => ((Math.floor((y + z) * 6) % 2) ? [0.75, 0.05, 0.08] : [1, 1, 1]));
      kit.add(m.vc, xf(cane, sx * (w / 2 - 0.2), y0, z0 + 0.6));
    }
    for (let i = 0; i < 9; i++) { const t = i / 8; bulbs.push([-ox + 2 * ox * t, y1 + 0.03 + H * (1 - Math.abs(2 * t - 1)), zc - oz - 0.02, BULB_COLORS[i % 6]]); }
  } else if (theme === 'tree') {
    const zc = z0 + L * 0.5;
    kit.add(m.brown, xf(new THREE.CylinderGeometry(0.15, 0.2, 0.6, 10), 0, y0 + 0.3, zc));
    [[1.3, 1.6, 0.5], [1.0, 1.4, 1.5], [0.65, 1.2, 2.4]].forEach(([r, h, y]) => kit.add(m.green, xf(new THREE.ConeGeometry(r, h, 16), 0, y0 + y + h / 2 - 0.1, zc)));
    const star = new THREE.Shape(); for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.12 : 0.3; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
    kit.add(m.gold, xf(new THREE.ExtrudeGeometry(star, { depth: 0.06, bevelEnabled: false }), 0, y0 + 3.85, zc - 0.03));
    for (let i = 0; i < 34; i++) {   // spiral of bulbs up the tree
      const t = i / 34, a = t * Math.PI * 7, y = 0.5 + t * 3.0, r = 1.25 * (1 - t * 0.85);
      bulbs.push([Math.cos(a) * r, y0 + y, zc + Math.sin(a) * r, BULB_COLORS[i % 6]]);
    }
    for (let i = 0; i < 14; i++) { const a = i * 2.4, y = 0.7 + (i % 7) * 0.4, r = 1.15 * (1 - (y - 0.5) / 3.6); kit.add([m.red, m.gold, m.white][i % 3], xf(new THREE.SphereGeometry(0.09, 8, 6), Math.cos(a) * r, y0 + y, zc + Math.sin(a) * r)); }
  } else if (theme === 'candy') {
    for (let i = 0; i < 5; i++) {
      const x = (i % 2 ? 0.7 : -0.7), z = z0 + 1.0 + i * (L - 2) / 4, s = 0.9 + (i % 3) * 0.25;
      const cane = taperTube([V(0, 0, 0), V(0, 2.0 * s, 0), V(0, 2.4 * s, 0.25 * s), V(0, 2.25 * s, 0.6 * s)], 0.1 * s, 0.1 * s, 24, 8);
      tint(cane, (x2, y, z2) => ((Math.floor((y + z2 * 0.7) * 4 / s) % 2) ? [0.78, 0.04, 0.08] : [1, 1, 1]));
      kit.add(m.vc, xf(cane, x, y0, z, 0, x > 0 ? Math.PI : 0));
    }
    for (const [x, z, c] of [[0, L * 0.3, 0xff5fa2], [0, L * 0.7, 0x5ad1ff]]) {
      kit.add(m.white, rodGeo(V(x, y0, z0 + z), V(x, y0 + 1.6, z0 + z), 0.04));
      const disc = new THREE.CylinderGeometry(0.55, 0.55, 0.12, 24); disc.rotateX(Math.PI / 2);
      tint(disc, (x2, y) => { const a = Math.atan2(y, x2); return (Math.floor((a + Math.hypot(x2, y) * 8) / (Math.PI / 4)) % 2) ? new THREE.Color(c).toArray() : [1, 1, 1]; });
      kit.add(m.vc, xf(disc, x, y0 + 2.1, z0 + z));
    }
  } else if (theme === 'santa') {
    santaSleigh(kit, y0, z0 + L * 0.55, bulbs);
  }
}

// Santa on a sleigh (our own design): curled red sleigh body with gold trim and runners, Santa seated and waving
function santaSleigh(kit, y0, zc, bulbs) {
  const m = mats(), red = m.red;
  const sw = 1.7, sl = 3.2;
  const prof = [[0, 0.5], [0.1, 1.2], [-0.15, 1.6], [-0.05, 1.85], [0.25, 1.7], [0.6, 1.05], [2.2, 1.0], [2.6, 1.6], [3.1, 1.75], [3.2, 0.5]];
  const body = profileGeo(prof, sw, 0.06);
  kit.add(red, xf(body, 0, y0, zc - sl / 2));
  for (const sx of [-1, 1]) {   // runners under the sleigh, curling up at the front (-z)
    const run = taperTube([V(0, 0.05, sl + 0.1), V(0, 0.05, 1.6), V(0, 0.05, 0.3), V(0, 0.22, -0.3), V(0, 0.55, -0.25)], 0.05, 0.05, 24, 6);
    kit.add(m.gold, xf(run, sx * (sw / 2 - 0.1), y0, zc - sl / 2));
    kit.add(m.gold, xf(new THREE.BoxGeometry(0.05, 0.06, sl * 0.8), sx * (sw / 2 + 0.01), y0 + 1.0, zc));
  }
  // Santa: seated torso, belt, head, beard, hat with pompom, one arm up waving (animated by name)
  const sz = zc + 0.55, sy = y0 + 1.0;
  kit.add(red, xf(new THREE.LatheGeometry([[0, 0], [0.42, 0], [0.48, 0.25], [0.45, 0.55], [0.36, 0.78], [0.2, 0.86], [0, 0.88]].map(([r, y]) => new THREE.Vector2(r, y)), 14), 0, sy, sz));
  kit.add(m.black, xf(new THREE.CylinderGeometry(0.47, 0.47, 0.1, 14), 0, sy + 0.3, sz));
  kit.add(m.gold, xf(new THREE.BoxGeometry(0.16, 0.12, 0.04), 0, sy + 0.3, sz - 0.47));
  kit.add(m.skin, xf(new THREE.SphereGeometry(0.17, 12, 10), 0, sy + 1.04, sz));
  kit.add(m.white, xf(new THREE.SphereGeometry(0.19, 12, 10, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55), 0, sy + 1.0, sz - 0.04, 0, 0, 0, 1, 1.25, 1));
  kit.add(red, xf(new THREE.ConeGeometry(0.17, 0.4, 12), 0, sy + 1.33, sz + 0.05, 0.35));
  kit.add(m.white, xf(new THREE.TorusGeometry(0.16, 0.05, 6, 14), 0, sy + 1.17, sz, Math.PI / 2));
  kit.add(m.white, xf(new THREE.SphereGeometry(0.07, 8, 6), 0, sy + 1.45, sz + 0.24));
  kit.add(red, rodGeo(V(-0.4, sy + 0.72, sz), V(-0.5, sy + 0.25, sz - 0.25), 0.09));   // left arm resting
  // presents sack behind him
  kit.add(m.brown, xf(new THREE.SphereGeometry(0.55, 12, 10), 0.2, y0 + 1.5, zc + 1.25, 0, 0, 0.3, 0.9, 1.2, 0.9));
  for (let i = 0; i <= 20; i++) { const t = i / 20; bulbs.push([-(sw / 2 + 0.03), y0 + 1.05, zc - sl / 2 + t * sl, BULB_COLORS[i % 6]], [sw / 2 + 0.03, y0 + 1.05, zc - sl / 2 + t * sl, BULB_COLORS[(i + 3) % 6]]); }
  return { sz, sy };
}

// ---------------------------------------------------------------- a whole float: pickup + decorated flatbed
// returns a Group; userData.length = overall length (pickup + gap + deck), userData.wave = Santa's waving arm (or null)
export function paradeFloat({ theme = 'winter', seed = 1, skirt = null, truck = null } = {}) {
  const m = mats();
  const k = new Kit();
  const bulbs = [];
  const PL = 5.3, GAP = 1.2, L = 8.0, w = 2.8, y0 = 1.0;
  const skirts = { winter: 0xdfe9f5, gifts: 0x1f7a3a, gingerbread: 0xc81d25, tree: 0xc81d25, candy: 0xf2f2ee, santa: 0x1f6b34 };
  const trucks = [0x2a4f7a, 0xf2f2ee, 0x7a1f1f, 0x2f4a33, 0x4b4b52, 0x111114];
  pickup(k, truck ?? trucks[seed % trucks.length], PL);
  const dz = PL + GAP;
  // tongue and deck
  k.add(m.steel, xf(new THREE.BoxGeometry(0.12, 0.12, GAP + 0.6), 0, 0.6, PL + GAP / 2));
  k.add(m.deck, xf(new THREE.BoxGeometry(w, 0.15, L), 0, y0 - 0.075, dz + L / 2));
  // skirt: a fringed sheet hanging from the deck edge to near the ground (vertex-coloured shimmer stripes)
  const sk = new THREE.Color(skirt ?? skirts[theme] ?? 0xc81d25);
  const skirtGeo = new THREE.BoxGeometry(w + 0.04, y0 - 0.12, L + 0.04, 1, 1, 24);
  tint(skirtGeo, (x, y, z) => { const f = 0.82 + 0.18 * Math.sin(z * 9 + x * 3); return [sk.r * f, sk.g * f, sk.b * f]; });
  k.add(m.vc, xf(skirtGeo, 0, (y0 - 0.12) / 2 + 0.1, dz + L / 2));
  // garland along the deck edge
  for (const sx of [-1, 1]) k.add(m.darkGreen, xf(new THREE.CylinderGeometry(0.08, 0.08, L, 8), sx * (w / 2 + 0.03), y0 - 0.05, dz + L / 2, Math.PI / 2));
  const edge = [V(-w / 2 - 0.05, y0 + 0.02, dz), V(-w / 2 - 0.05, y0 + 0.02, dz + L), V(w / 2 + 0.05, y0 + 0.02, dz + L), V(w / 2 + 0.05, y0 + 0.02, dz), V(-w / 2 - 0.05, y0 + 0.02, dz)];
  bulbsAlong(edge, 0.35, BULB_COLORS, bulbs);
  // theme props are built at z from 0 (deck front); shift them onto the deck
  const tk = new Kit();
  themeProps(tk, theme, y0, L, w, bulbs);
  const g = new THREE.Group();
  g.name = 'parade-float-' + theme;
  k.build(g);
  const props = tk.build(new THREE.Group()); props.position.z = dz; g.add(props);
  // bulbs from themeProps are in deck-local z: shift those added after the edge string
  const edgeCount = bulbsAlong(edge, 0.35, BULB_COLORS, []).length;
  for (let i = edgeCount; i < bulbs.length; i++) bulbs[i][2] += dz;
  g.add(bulbString(bulbs));
  let wave = null;
  if (theme === 'santa') {   // waving right arm (pivot at the shoulder)
    wave = new THREE.Group(); wave.name = 'santa-wave';
    const arm = new THREE.Mesh(rodGeo(V(0, 0, 0), V(0.1, 0.5, -0.05), 0.08), m.red);
    const mitt = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), m.black); mitt.position.set(0.11, 0.55, -0.05);
    wave.add(arm, mitt);
    wave.position.set(0.42, y0 + 1.0 + 0.74, dz + L * 0.55 + 0.55);
    g.add(wave);
  }
  // centre the unit on its length (front at -z)
  const total = dz + L;
  for (const c of g.children) c.position.z -= total / 2;
  g.userData = { length: total, wave, kind: 'float', theme };
  return g;
}

// ---------------------------------------------------------------- fire engine (generic markings, no lettering)
export function fireTruck({ ladder = true, color = 0xb5121b } = {}) {
  const m = mats(), k = new Kit();
  const len = 9.6, w = 2.5, body = color === 0xb5121b ? m.fireRed : phong(color);
  k.add(body, profileGeo([[0, 0.55], [0, 2.55], [0.1, 2.85], [0.35, 3.0], [2.3, 3.0], [2.35, 2.55], [len, 2.55], [len, 0.55]], w, 0.06));
  k.add(m.glass, profileGeo([[-0.01, 1.75], [-0.01, 2.6], [0.12, 2.85], [0.35, 2.94], [1.9, 2.94], [1.9, 1.75]], w + 0.02, 0));
  k.add(m.white, xf(new THREE.BoxGeometry(w + 0.03, 0.12, len - 0.1), 0, 1.45, len / 2));   // reflective band
  k.add(m.chrome, xf(new THREE.BoxGeometry(w + 0.1, 0.3, 0.2), 0, 0.65, -0.08));
  for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) k.add(m.steel, xf(new THREE.BoxGeometry(0.02, 1.4, 1.3), sx * (w / 2 + 0.005), 1.6, 2.9 + i * 1.6));   // compartment doors
  for (const sx of [-1, 1]) {
    k.add(m.lampW, xf(new THREE.BoxGeometry(0.3, 0.18, 0.04), sx * (w / 2 - 0.35), 1.0, -0.01));
    k.add(m.lampR, xf(new THREE.BoxGeometry(0.18, 0.3, 0.04), sx * (w / 2 - 0.15), 1.2, len + 0.01));
    wheel(k, sx * (w / 2 - 0.15), 1.4, 0.52, 0.32); wheel(k, sx * (w / 2 - 0.15), 6.9, 0.52, 0.32); wheel(k, sx * (w / 2 - 0.15), 8.1, 0.52, 0.32);
  }
  if (ladder) {
    for (const sx of [-1, 1]) k.add(m.steel, xf(new THREE.BoxGeometry(0.08, 0.12, 7.4), sx * 0.45, 2.85, 5.6));
    for (let i = 0; i < 18; i++) k.add(m.steel, xf(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 6), 0, 2.85, 2.1 + i * 0.41, 0, 0, Math.PI / 2));
  }
  const g = new THREE.Group(); g.name = 'parade-fire-engine';
  k.build(g);
  // light bar: alternating red / white heads, flashed by animateParadeUnit()
  const A = new THREE.MeshBasicMaterial({ color: 0xff1a1a, toneMapped: false }), B = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const bar = new THREE.Group(); bar.name = 'light-bar';
  for (let i = 0; i < 6; i++) { const h = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.26), i % 2 ? B : A); h.position.set(-0.85 + i * 0.34, 3.08, 0.5); bar.add(h); }
  g.add(bar);
  const bulbs = []; for (let i = 0; i < 6; i++) bulbs.push([-0.85 + i * 0.34, 3.08, 0.5, i % 2 ? 0xffffff : 0xff2020]);
  const glow = bulbString(bulbs, { r: 0.01, glow: 1.4, name: 'light-bar-glow' });
  g.add(glow);
  for (const c of g.children) c.position.z -= len / 2;
  g.userData = { length: len, kind: 'fire', flash: [A, B], flashGlow: glow.children[1] };
  return g;
}

// ---------------------------------------------------------------- classic car (1950s-style sedan with tail fins)
export const CLASSIC_COLORS = [0x6fb7b4, 0xd93a3a, 0xf1e3b5, 0x2b3f7a, 0xe8a1b6, 0x1d1d22, 0x8fc46b];
export function classicCar({ color = 0x6fb7b4, roof = 0xf4f4f0 } = {}) {
  const m = mats(), k = new Kit();
  const len = 5.4, w = 2.0, body = pc(color);
  k.add(body, profileGeo([[0, 0.38], [0, 0.78], [0.18, 0.88], [1.5, 0.96], [2.0, 1.0], [5.0, 0.98], [5.3, 1.14], [5.4, 0.98], [5.4, 0.38]], w, 0.08, 8));
  k.add(roof === null ? body : pc(roof), profileGeo([[2.05, 0.98], [2.4, 1.44], [3.45, 1.48], [3.95, 0.98]], w - 0.2, 0.06, 6));
  k.add(m.glass, profileGeo([[2.12, 1.02], [2.42, 1.4], [3.42, 1.43], [3.86, 1.02]], w - 0.17, 0));
  k.add(m.chrome, xf(new THREE.BoxGeometry(w + 0.08, 0.16, 0.16), 0, 0.5, -0.04));
  k.add(m.chrome, xf(new THREE.BoxGeometry(w + 0.08, 0.16, 0.16), 0, 0.5, len + 0.04));
  k.add(m.chrome, xf(new THREE.BoxGeometry(w + 0.02, 0.04, 4.6), 0, 0.72, 2.7));   // side spear
  for (const sx of [-1, 1]) {
    k.add(m.lampW, xf(new THREE.CylinderGeometry(0.12, 0.12, 0.05, 12), sx * (w / 2 - 0.25), 0.78, -0.02, Math.PI / 2));
    k.add(m.lampR, xf(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 10), sx * (w / 2 - 0.12), 1.02, len + 0.02, Math.PI / 2));
    wheel(k, sx * (w / 2 - 0.12), 1.05, 0.36, 0.22, true); wheel(k, sx * (w / 2 - 0.12), 4.15, 0.36, 0.22, true);
  }
  const g = new THREE.Group(); g.name = 'parade-classic-car';
  k.build(g);
  // a wreath on the grille (holiday decoration)
  const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.07, 6, 16), m.darkGreen); wreath.position.set(0, 0.72, -0.12);
  g.add(wreath);
  for (const c of g.children) c.position.z -= len / 2;
  g.userData = { length: len, kind: 'car' };
  return g;
}

// per-frame animation of one unit (t = seconds): fire-engine light bar flash, Santa's wave
export function animateParadeUnit(g, t) {
  const u = g.userData;
  if (u.flash) {
    const on = Math.floor(t * 3) % 2 === 0;
    u.flash[0].color.setHex(on ? 0xff1a1a : 0x3a0505);
    u.flash[1].color.setHex(on ? 0x404040 : 0xffffff);
    if (u.flashGlow) u.flashGlow.material.opacity = 0.55 + 0.45 * Math.abs(Math.sin(t * 9.4));
  }
  if (u.wave) u.wave.rotation.z = -0.5 + 0.45 * Math.sin(t * 5);
}
