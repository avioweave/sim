// The holiday star over Front Royal: a lit five-point star on a guyed wooden pole at the
// south end of town, built in the 1960s by a steelworker from tubing scraps and lights after his crew finished the
// Front Royal Plaza, and lit every Christmas season (Northern Virginia Daily, "Star over Front Royal will continue
// shining", Dec 17, 2018). Shape from the owner's description of reference photos (not copied): a single dark round
// wooden pole like a utility pole with a hoist line (halyard) down its back and a hanger bar near the top; a flat star
// OUTLINE of thin dark rod, 60 bulbs on the outline (one on every tip and inner corner, 5 between), a 12-bulb centre
// circle, inner frame rods and wires; two ground guy wires from the star's foot tips (the pole itself has none). The
// pole ends just above the hanger bar, a third of the way up the top point (Dec 27). No dimensions are published: sizes are estimates from the photos.
//   near: tapered round pole, halyard, hanger, star frame, guy wires + stakes, every bulb
//   far:  pole, outline and spokes (same silhouette), every other bulb a little bigger, no guy wires
// lit(obj, on): bulbs and glow on/off. Units metres, +y up; the pole foot is at the origin; the star lies in the
// x-y plane (faces +-z).
import * as THREE from 'three';

// non-indexed position/normal merge (Blueprint Hold serves web/js one level deeper than the sim, so this module
// must not import from web/vendor by a relative path)
function mergeGeometries(geos) {
  geos = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const n = geos.reduce((a, g) => a + g.attributes.position.count, 0);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of geos) {
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; g.dispose();
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  m.computeBoundingSphere();
  return m;
}

// centreH: star centre above ground; starR: outer radius (star height = 1.81 R); poleTop: pole tip above the centre;
// guys: number of ground guy wires (0-2, one from each foot tip of the star); guyR: each anchor's distance out to the
// side from the pole foot, in the star's plane; perSide: bulbs per outline side counting both
// corner bulbs (each corner bulb is shared by two sides: 10 x (7 - 1) = 60 on the outline); ring: bulbs in the centre
// circle (radius ringR). Lewis: "60 for the outline ... about 12 bulbs make up the center circle."
// inner: inner-corner radius / outer radius. Lewis, Dec 27: "the points have a thinner base and the circle connects
// them all ... The inner ring looks like it should be bigger." Our reading (interpretation, docs/THE-STAR.md): slimmer
// points (inner 0.4 -> 0.32, a regular five-point star is 0.38) and a centre circle that runs through all five inner
// corners. ringR 0 = auto (starR x inner, the circle meets the corners; 0.486 m at the defaults); any other value
// is the circle radius in metres. ringInset: the 12 circle bulbs sit this far inside the circle rod, so none lands on
// an inner-corner bulb (12 around cannot line up with 5 corners); at 0.11 m they are spaced 0.20 m apart, like the
// outline bulbs (0.19 m).
// hangerAt: where the hanger crossbar sits, as a fraction of the way up the top point from its base (the line
// between its two inner corners) to its tip. Lewis, Dec 27: "The horizontal support should be a third up into the
// top point." hangerW: crossbar width in m, 0 = auto (the top point's width at that height, so the bar spans the
// point from rod to rod; r0 used a fixed 0.65 m bar just above a smaller circle). poleTop: pole tip above the star
// centre, 0 = auto (0.12 m above the hanger, so the hanger and the halyard pulley sit on the pole).
export const STAR_DEFAULTS = { centreH: 8.5, starR: 1.52, inner: 0.32, poleTop: 0, poleBase: 0.32, poleTip: 0.2,
  guys: 2, guyR: 3.5, perSide: 7, ring: 12, ringR: 0, ringInset: 0.11, hangerAt: 1 / 3, hangerW: 0 };
// the centre circle's rod radius for a full option set (auto = through the inner corners)
export function ringRadius(o) { return o.ringR > 0 ? o.ringR : o.starR * o.inner; }
// the hanger crossbar for a full option set: { y (above the star centre), w (width) }
export function hangerSpot(o) {
  const ri = o.starR * o.inner, base = ri * Math.cos(Math.PI / 5), f = Math.max(0, Math.min(1, o.hangerAt));
  return { y: base + (o.starR - base) * f, w: o.hangerW > 0 ? o.hangerW : 2 * ri * Math.sin(Math.PI / 5) * (1 - f) };
}
// pole tip above the star centre
export function poleTopOf(o) { return o.poleTop > 0 ? o.poleTop : hangerSpot(o).y + 0.12; }
export const STAR_LOD_DIST = [0, 250];

// Frame parts from Lewis's closer look (each one a toggle so he can correct them one by one; no bulbs on any):
// "there are guide wires from the stars arms down to its feet, and the center has a circle for each inner corner, and
// a triangle that keeps the circle together as well. There appears to be a short horizontal rod above the circle as
// well, maybe to keep it hung."  Our reading (an interpretation, see docs/THE-STAR.md):
//   armWires    a wire inside the star from each side-arm tip down to the foot tip on the same side (2)
//   innerRods   a rod from the centre circle out to each of the 5 inner corners (off since Dec 27: the circle now
//               meets the corners itself; it only draws when ringR is set smaller than the corners)
//   tipSpokes   rods from the centre to the 5 tips (the first reading; off now that the inner-corner rods are in)
//   ringTriangle a rod triangle inscribed in the centre circle, holding the ring rigid
//   hanger      a horizontal crossbar fixed to the pole, a third of the way up the top point and as wide as the point
//               there (hangerAt, hangerW): the hang point
//   halyard     a hoist line like a flagpole rope: pulley at the pole top, straight down the back of the pole a few
//               cm off it, to a cleat 1.2 m up. Lewis: "or no... that back wire - i think its to life the star like a
//               flag pole. it looks vertical." (the hoist purpose is his interpretation; drawn static)
export const FRAME_DEFAULTS = { armWires: true, innerRods: false, tipSpokes: false, ringTriangle: true, hanger: true, halyard: true };
export const FRAME_SIZES = { cleatH: 1.2 };   // hanger size and height: STAR_DEFAULTS hangerAt / hangerW

// a round rod from a to b (radius r, s sides)
function rod(a, b, r, s = 4) {
  const d = new THREE.Vector3().subVectors(b, a), L = d.length();
  const g = new THREE.CylinderGeometry(r, r, L, s, 1, true);
  g.translate(0, L / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

// the star's outline (10 points, outer/inner radius), in the x-y plane, centred at the origin, first point up
export function starOutline(R, inner = 0.4) {
  const pts = [];
  for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? R * inner : R; pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0)); }
  return pts;
}

// bulb positions: { outline, ring }. The outline has one bulb on each of the 10 corners (5 tips, 5 inner corners;
// shared by the two sides that meet there) and perSide - 2 evenly spaced between each pair of corners; the centre
// circle has `ring` evenly spaced bulbs. Pass the full option set (STAR_DEFAULTS merged).
export function bulbPositions(p) {
  const o = { ...STAR_DEFAULTS, ...p };
  const pts = starOutline(o.starR, o.inner), outline = [], ring = [], seg = o.perSide - 1;
  for (let i = 0; i < 10; i++) {
    const a = pts[i], b = pts[(i + 1) % 10];
    for (let k = 0; k < seg; k++) outline.push(new THREE.Vector3().lerpVectors(a, b, k / seg));
  }
  const rb = Math.max(0.02, ringRadius(o) - (o.ringInset || 0));
  for (let k = 0; k < o.ring; k++) { const t = Math.PI / 2 + (k * 2 * Math.PI) / o.ring; ring.push(new THREE.Vector3(Math.cos(t) * rb, Math.sin(t) * rb, 0)); }
  return { outline, ring };
}

function starGroup(p, near) {
  const g = new THREE.Group();
  const RR = ringRadius(p);
  const pts = starOutline(p.starR, p.inner);
  const rodMat = new THREE.MeshLambertMaterial({ color: 0x3a3c40 });   // thin dark metal rod
  const parts = [];
  const rr = near ? 0.012 : 0.035;
  for (let i = 0; i < 10; i++) parts.push(rod(pts[i], pts[(i + 1) % 10], rr, near ? 4 : 3));
  const c = new THREE.Vector3(), sides = near ? 4 : 3;
  if (p.tipSpokes) for (let i = 0; i < 10; i += 2) parts.push(rod(c, pts[i], rr, sides));   // spokes to the five tips
  if (p.innerRods) for (let i = 1; i < 10; i += 2) {   // centre circle -> each inner corner
    const d = pts[i].clone().normalize().multiplyScalar(RR);
    if (d.distanceTo(pts[i]) > 0.01) parts.push(rod(d, pts[i], rr, sides));   // none when the circle meets the corner
  }
  if (p.armWires) { parts.push(rod(pts[2], pts[4], near ? 0.006 : 0.025, 3)); parts.push(rod(pts[8], pts[6], near ? 0.006 : 0.025, 3)); }
  if (p.ringTriangle && near) for (let k = 0; k < 3; k++) {
    const a0 = Math.PI / 2 + (k * 2 * Math.PI) / 3, a1 = Math.PI / 2 + ((k + 1) * 2 * Math.PI) / 3;
    parts.push(rod(new THREE.Vector3(Math.cos(a0) * RR, Math.sin(a0) * RR, 0), new THREE.Vector3(Math.cos(a1) * RR, Math.sin(a1) * RR, 0), 0.01, 3));
  }
  if (near) {   // the centre ring's rod
    // 20 segments starting at an inner corner (54 deg), so the polygonal ring passes exactly through all five
    for (let k = 0; k < 20; k++) {
      const a0 = (0.3 + k / 10) * Math.PI, a1 = (0.3 + (k + 1) / 10) * Math.PI;
      parts.push(rod(new THREE.Vector3(Math.cos(a0) * RR, Math.sin(a0) * RR, 0), new THREE.Vector3(Math.cos(a1) * RR, Math.sin(a1) * RR, 0), 0.01, 3));
    }
  } else {   // far: the circle as a coarse 10-gon through the corners (it now reads as part of the shape)
    for (let k = 0; k < 10; k++) {
      const a0 = (0.3 + k / 5) * Math.PI, a1 = (0.3 + (k + 1) / 5) * Math.PI;
      parts.push(rod(new THREE.Vector3(Math.cos(a0) * RR, Math.sin(a0) * RR, 0), new THREE.Vector3(Math.cos(a1) * RR, Math.sin(a1) * RR, 0), rr, 3));
    }
  }
  const frame = new THREE.Mesh(mergeGeometries(parts), rodMat);
  frame.name = 'star-frame';
  g.add(frame);
  // bulbs: unlit they are clear glass, lit they are warm white (lit() swaps the colour)
  const bb = bulbPositions(p);
  let bp = [...bb.outline, ...bb.ring];
  if (!near) bp = bb.outline.filter((_, i) => i % 2 === 0).concat(bb.ring.filter((_, i) => i % 3 === 0));
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0x8a8a80, toneMapped: false });
  const bulbs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(near ? 0.045 : 0.1, near ? 1 : 0), bulbMat, bp.length);
  const m = new THREE.Matrix4();
  bp.forEach((q, i) => { m.makeTranslation(q.x, q.y, q.z); bulbs.setMatrixAt(i, m); });
  bulbs.computeBoundingSphere();
  bulbs.name = 'star-bulbs';
  g.add(bulbs);
  g.userData.bulbMat = bulbMat;
  return g;
}

// tapered round wooden pole (dark, weathered); it ends poleTop above the star centre (auto: just above the hanger)
function pole(p, near) {
  const H = p.centreH + poleTopOf(p);
  const geo = new THREE.CylinderGeometry(p.poleTip / 2, p.poleBase / 2, H, near ? 12 : 6, 1);
  geo.translate(0, H / 2, 0);
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x3b2f26 }));
  m.name = 'star-pole';
  return m;
}

// ground guy wires on the star itself: Lewis, "the guy wires are on the star feet itself, not the pole." One from each
// of the two foot tips down and out to a ground anchor guyR to the side, in the star's plane: they steady the star.
// The pole has no guy wires (its only rigging is the halyard). Returns { wires (go up and down with the star),
// stakes (small anchor stakes that stay in the grass) }. z: the star plane's offset in front of the pole axis.
function guyWires(p, z) {
  const pts = starOutline(p.starR, p.inner), parts = [], guards = [], stakes = [], guys = [];
  for (const i of [4, 6].slice(0, p.guys)) {   // 4 = left foot tip, 6 = right foot tip
    const top = new THREE.Vector3(pts[i].x, p.centreH + pts[i].y, z);
    const foot = new THREE.Vector3(Math.sign(pts[i].x) * p.guyR, 0.12, z);
    guys.push({ top: top.toArray(), anchor: foot.toArray() });
    parts.push(rod(top, foot, 0.008, 3));
    guards.push(rod(foot, new THREE.Vector3().lerpVectors(foot, top, 2 / top.distanceTo(foot)), 0.025, 6));
    stakes.push(rod(new THREE.Vector3(foot.x, -0.3, foot.z), new THREE.Vector3(foot.x, 0.14, foot.z), 0.02, 5));
  }
  const g = new THREE.Group();
  if (guys.length) {
    const wires = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ color: 0x6e7176 }));
    wires.name = 'star-guys';
    const gd = new THREE.Mesh(mergeGeometries(guards), new THREE.MeshLambertMaterial({ color: 0xc9a227 }));
    gd.name = 'star-guy-guards';
    g.add(wires, gd);
  }
  g.name = 'star-ground-guys';
  g.userData.guys = guys;   // { top, anchor } per ground guy wire, in this level's coordinates
  const st = guys.length ? new THREE.Mesh(mergeGeometries(stakes), new THREE.MeshLambertMaterial({ color: 0x55585c })) : new THREE.Group();
  st.name = 'star-guy-stakes';
  return { wires: g, stakes: st };
}

// the hang point: a horizontal crossbar a third of the way up the top point, spanning the point from rod to rod, on a
// stub out from the pole's face
function hangerBar(p, z, near) {
  const hs = hangerSpot(p), y = p.centreH + hs.y, w = hs.w / 2, r = near ? 0.018 : 0.04;
  const parts = [rod(new THREE.Vector3(-w, y, z), new THREE.Vector3(w, y, z), r, near ? 6 : 3), rod(new THREE.Vector3(0, y, 0), new THREE.Vector3(0, y, z), r, 4)];
  const m = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ color: 0x3a3c40 }));
  m.name = 'star-hanger';
  return m;
}

// the hoist line on the back of the pole (-z): a small pulley at the top, the line straight down a few cm off the
// pole to a cleat 1.2 m above the ground. Static.
function halyard(p) {
  const H = p.centreH + poleTopOf(p), zt = -(p.poleTip / 2 + 0.05), zb = -(p.poleBase / 2 + 0.03);
  const g = new THREE.Group();
  g.name = 'star-halyard';
  const line = new THREE.Mesh(rod(new THREE.Vector3(0, H - 0.08, zt), new THREE.Vector3(0, FRAME_SIZES.cleatH, zb), 0.006, 3), new THREE.MeshLambertMaterial({ color: 0xd8d4c8 }));
  line.name = 'star-halyard-line';
  const metal = new THREE.MeshLambertMaterial({ color: 0x55585c });
  const pulley = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.025, 10), metal);
  pulley.rotation.z = Math.PI / 2; pulley.position.set(0, H - 0.05, zt + 0.0);
  pulley.name = 'star-halyard-pulley';
  const cleat = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.04), metal);
  cleat.position.set(0, FRAME_SIZES.cleatH, -(p.poleBase / 2 + 0.01));
  cleat.name = 'star-halyard-cleat';
  g.add(line, pulley, cleat);
  return g;
}

let _glowTex = null;
function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  r.addColorStop(0, 'rgba(255,244,215,0.9)'); r.addColorStop(0.2, 'rgba(255,232,180,0.35)'); r.addColorStop(1, 'rgba(255,220,150,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  // Only a soft round glow. r0 also drew a white five-point outline into this texture; a sprite always faces the
  // camera, so that white star stayed still while the real star of bulbs turned (Lewis, Dec 27: "Their is a white
  // star that is not rotating with the lights"). The bulbs and frame already draw the star's shape.
  _glowTex = new THREE.CanvasTexture(c);
  _glowTex.colorSpace = THREE.SRGBColorSpace;
  return _glowTex;
}

function level(p, near) {
  const g = new THREE.Group();
  g.add(pole(p, near));
  const s = starGroup(p, near);
  const z = p.poleTip / 2 + (near ? 0.03 : 0.05);   // the star rides on the pole's face
  const starParts = [s];   // what goes up and down with the star (hoisted())
  if (near) { const gw = guyWires(p, z); g.add(gw.wires, gw.stakes); starParts.push(gw.wires); }
  s.position.set(0, p.centreH, z);
  g.add(s);
  if (near) {   // a few short brace bars from the pole to the centre ring
    const br = [];
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2;
      const R0 = ringRadius(p);
      br.push(rod(new THREE.Vector3(Math.cos(a) * 0.07, p.centreH + Math.sin(a) * 0.07, 0), new THREE.Vector3(Math.cos(a) * R0, p.centreH + Math.sin(a) * R0, z), 0.015, 4));
    }
    const b = new THREE.Mesh(mergeGeometries(br), new THREE.MeshLambertMaterial({ color: 0x3a3c40 }));
    b.name = 'star-braces';
    g.add(b);
    starParts.push(b);
  }
  if (p.hanger) g.add(hangerBar(p, z, near));
  if (p.halyard && near) g.add(halyard(p));
  g.userData.bulbMats = [s.userData.bulbMat];
  g.userData.starParts = starParts;
  g.name = near ? 'holiday-star:near' : 'holiday-star:far';
  return g;
}

// holidayStar({ lod: 'auto'|'near'|'far', lit, centreH, starR, guys, perSide, ring, ... })
export function holidayStar(p = {}) {
  const o = { ...STAR_DEFAULTS };
  for (const k of Object.keys(STAR_DEFAULTS)) if (Number.isFinite(p[k])) o[k] = p[k];
  for (const k of Object.keys(FRAME_DEFAULTS)) o[k] = typeof p[k] === 'boolean' ? p[k] : FRAME_DEFAULTS[k];
  o.guys = Math.max(0, Math.min(2, Math.round(o.guys)));
  o.perSide = Math.max(2, Math.round(o.perSide)); o.ring = Math.max(0, Math.round(o.ring));
  const root = new THREE.Group();
  root.name = 'holiday-star';
  let body;
  if (p.lod === 'near' || p.lod === 'far') body = level(o, p.lod === 'near');
  else { body = new THREE.LOD(); body.addLevel(level(o, true), STAR_LOD_DIST[0]); body.addLevel(level(o, false), STAR_LOD_DIST[1]); }
  root.add(body);
  // glow: a camera-facing additive card at the star centre (round, no shape drawn in it), sized in metres here; the
  // sim keeps it a few pixels wide
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, toneMapped: false }));
  glow.position.set(0, o.centreH, o.poleTip / 2 + 0.1);
  glow.scale.setScalar(o.starR * 2.6);
  glow.name = 'star-glow';
  glow.renderOrder = 11;
  root.add(glow);
  root.userData = { glow, opts: o, bulbMats: [], starParts: [] };
  root.traverse((x) => {
    if (x.userData?.bulbMats) root.userData.bulbMats.push(...x.userData.bulbMats);
    if (x.userData?.starParts) root.userData.starParts.push(...x.userData.starParts);
  });
  hoisted(root, p.hoisted ?? true);
  lit(root, p.lit ?? true);
  return root;
}

// Lewis: "yea - that all makes sense now. the pole can be used for anything, and they just hoist up the star."
// hoisted(root, false): the star, its braces and its ground guy wires come down (and the glow goes off); the pole,
// halyard, hanger bar and anchor stakes stay up all year.
export function hoisted(root, on) {
  for (const x of root.userData.starParts) x.visible = !!on;
  root.userData.hoisted = !!on;
  if (!on) root.userData.glow.visible = false;
  else root.userData.glow.visible = !!root.userData.lit;
}

export function lit(root, on) {
  for (const m of root.userData.bulbMats) m.color.setHex(on ? 0xfff1c8 : 0x8a8a80);
  root.userData.glow.visible = !!on && root.userData.hoisted !== false;
  root.userData.lit = !!on;
}
