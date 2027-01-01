// Santa mode (Christmas 2026): Santa's sleigh pulled by nine reindeer (red-nosed lead), taking off from runway 10 at
// Front Royal-Warren County Airport (FRR) and flying over Front Royal at night. Procedural low-poly model, gentle
// "magic" flight model (no stall, no crash), stardust trail, presents on parachutes (P), synthesized sleigh bells
// (santa-audio.js), a delivery GPS to the next "Nice house" (santa-gps.js) and a demo autopilot for recording
// (takeoff in the fog, climb out, downtown, three deliveries, a low pass along Main Street, then a climb to the stars).
// The steered body is the red-nosed lead reindeer (Rudolph, in code comments only: on screen he is always the
// "red-nosed lead reindeer"); the pairs and the towed sleigh follow him (santachain.js).
// Traditional public-domain Santa and reindeer only; no named characters.
// Frame: compass headings (0 = north, clockwise); local E/N; world z = -N. Model forward is -z, up +y, right +x.
import * as THREE from 'three';
import { Team, N_PAIRS, SLEIGH_BACK } from './santachain.js';
import { DeliveryGPS, housesFromItems, presentStep, presentHome, presentTarget, HIT_M, CARRY } from './santa-gps.js';
import { COUNTY_OUTLINE } from './santa-county.js';
import { SantaAudio } from './santa-audio.js';
import { buildSleighV2, buildReindeerV2 } from './models/santa-v2.js';

// Which team models to draw: 'v1' (the original low-poly ones below) or 'v2' (models/santa-v2.js: faces, jointed
// legs, antlers, harness; same API and pivots). ?models=v1|v2 overrides for one page load.
export const SANTA_MODELS_DEFAULT = 'v2';   // v2 measured no slower (fewer draw calls): tests/browser/santa-models.js
function santaModels() {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('models') : null;
  return q === 'v1' || q === 'v2' ? q : SANTA_MODELS_DEFAULT;
}

const G = 9.81;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const lam = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...o });

function pose(obj, e, y, n, heading, pitch = 0, roll = 0) {
  obj.position.set(e, y, -n);
  obj.rotation.order = 'YXZ';
  obj.rotation.set(pitch, -heading, -roll);
}

function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,240,200,0.8)'); r.addColorStop(1, 'rgba(255,220,150,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// ---------------------------------------------------------------- materials (shared)
const M = {
  red: lam(0xc0141c, { emissive: 0x2a0204 }),
  gold: new THREE.MeshPhongMaterial({ color: 0xd9a632, emissive: 0x3a2a05, shininess: 80, specular: 0xffe7a0 }),
  white: lam(0xf4f4f0, { emissive: 0x202020 }),
  skin: lam(0xf0c2a0, { emissive: 0x201008 }),
  black: lam(0x1a1a1a),
  sack: lam(0x8a5a2b, { emissive: 0x100800 }),
  fur: lam(0x7a5230, { emissive: 0x0c0804 }),
  belly: lam(0xc9a57a, { emissive: 0x100c06 }),
  hoof: lam(0x2a2018),
  antler: lam(0xd8c9a8, { emissive: 0x141008 }),
  harness: lam(0x9b1b1b, { emissive: 0x1a0303 }),
  nose: new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2a1a, emissiveIntensity: 1.1, roughness: 0.35, metalness: 0 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xffd890, emissive: 0xffd890, emissiveIntensity: 1.1, roughness: 0.35, metalness: 0 }),
};
const gifts = [0x2e8b57, 0x1f5fbf, 0xd23b3b, 0xe0b020, 0x8a3fbf].map((c) => lam(c, { emissive: 0x101010 }));

function cyl(rt, rb, h, m, seg = 8) { const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m); mesh.castShadow = true; mesh.receiveShadow = true; return mesh; }
function sph(r, m, w = 10, h = 8) { const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, w, h), m); mesh.castShadow = true; mesh.receiveShadow = true; return mesh; }
function bx(w, h, d, m) { const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mesh.castShadow = true; mesh.receiveShadow = true; return mesh; }
// a cylinder from a to b (Vector3s)
function rod(a, b, r, m, seg = 6) {
  const d = new THREE.Vector3().subVectors(b, a);
  const c = cyl(r, r, d.length(), m, seg);
  c.position.copy(a).addScaledVector(d, 0.5);
  c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return c;
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------- sleigh + Santa
export function buildSleigh() {
  const g = new THREE.Group();
  // side profile (u = model z, forward is -u; v = height), extruded across the width
  const s = new THREE.Shape();
  s.moveTo(1.35, 0.45);
  s.lineTo(1.5, 1.35);
  s.quadraticCurveTo(1.55, 1.75, 1.2, 1.7);
  s.quadraticCurveTo(0.95, 1.6, 0.85, 1.12);
  s.lineTo(-1.0, 1.0);
  s.quadraticCurveTo(-1.55, 1.0, -1.85, 1.45);
  s.quadraticCurveTo(-2.0, 1.85, -1.7, 1.85);
  s.quadraticCurveTo(-1.5, 1.82, -1.6, 1.6);
  s.quadraticCurveTo(-1.75, 1.1, -1.45, 0.75);
  s.quadraticCurveTo(-1.25, 0.45, -0.9, 0.45);
  s.lineTo(1.35, 0.45);
  const W = 1.5;
  const geo = new THREE.ExtrudeGeometry(s, { depth: W, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2, curveSegments: 10 });
  geo.rotateY(-Math.PI / 2); geo.translate(W / 2, 0, 0);
  g.add(new THREE.Mesh(geo, M.red));
  // gold trim along the top edge, both sides
  const top = [V(0, 1.4, 1.5), V(0, 1.72, 1.35), V(0, 1.55, 0.95), V(0, 1.12, 0.8), V(0, 1.0, -0.2), V(0, 1.02, -1.1), V(0, 1.4, -1.8), V(0, 1.84, -1.85), V(0, 1.72, -1.55)];
  for (const x of [-W / 2 - 0.06, W / 2 + 0.06]) {
    const pts = top.map((p) => p.clone().setX(x));
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.05, 6), M.gold));
    // swirl decoration on the side panel
    const sw = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.03, 6, 20, Math.PI * 1.6), M.gold);
    sw.position.set(x, 0.75, -0.2); sw.rotation.y = Math.PI / 2; g.add(sw);
    const sw2 = sw.clone(); sw2.position.z = 0.6; sw2.scale.setScalar(0.7); g.add(sw2);
  }
  // runners with curled fronts, on struts
  const run = [V(0, 0.08, 1.75), V(0, 0.05, 0.6), V(0, 0.05, -1.2), V(0, 0.2, -2.05), V(0, 0.6, -2.35), V(0, 0.95, -2.15), V(0, 0.85, -1.9), V(0, 0.65, -2.0)];
  for (const x of [-0.8, 0.8]) {
    const pts = run.map((p) => p.clone().setX(x));
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.06, 6), M.gold));
    for (const z of [1.1, 0.0, -1.0]) g.add(rod(V(x, 0.06, z), V(x * 0.9, 0.5, z), 0.035, M.gold));
  }
  // seat cushion
  const seat = bx(1.4, 0.16, 0.7, lam(0x2f5d32, { emissive: 0x061006 })); seat.position.set(0, 1.18, 0.5); g.add(seat);
  // lantern on the dash
  const lampPost = rod(V(0.6, 1.0, -1.0), V(0.6, 1.55, -1.1), 0.02, M.gold); g.add(lampPost);
  const lamp = sph(0.09, M.lamp); lamp.position.set(0.6, 1.62, -1.12); g.add(lamp);
  const lampLight = new THREE.PointLight(0xffc878, 18, 14, 1.6); lampLight.position.set(0.3, 2.2, 0.2); g.add(lampLight);

  // ---- sack of presents behind Santa
  const sack = sph(0.55, M.sack, 12, 10); sack.scale.set(1.15, 1.0, 0.95); sack.position.set(0, 1.55, 1.12); g.add(sack);
  const neck = cyl(0.18, 0.3, 0.3, M.sack); neck.position.set(0, 2.1, 1.12); g.add(neck);
  const tie = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.03, 6, 14), M.gold); tie.rotation.x = Math.PI / 2; tie.position.set(0, 2.05, 1.12); g.add(tie);
  [[-0.12, 2.32, 1.1, 0.26, 0], [0.16, 2.28, 1.18, 0.22, 1], [0.0, 2.38, 0.98, 0.18, 2]].forEach(([x, y, z, sz, i]) => {
    const b = bx(sz, sz, sz, gifts[i]); b.position.set(x, y, z); b.rotation.set(0.2 * i, 0.5 * i, 0.1); g.add(b);
    const r1 = bx(sz + 0.01, sz + 0.01, sz * 0.18, M.gold); b.add(r1);
    const r2 = bx(sz * 0.18, sz + 0.01, sz + 0.01, M.gold); b.add(r2);
  });
  [[0.5, 1.25, 1.25, 0.3, 3], [-0.55, 1.25, 1.3, 0.28, 4]].forEach(([x, y, z, sz, i]) => {
    const b = bx(sz, sz, sz, gifts[i]); b.position.set(x, y, z); b.rotation.y = 0.4; g.add(b);
    b.add(bx(sz + 0.01, sz + 0.01, sz * 0.18, M.gold));
  });

  // ---- Santa (seated, facing forward)
  const santa = new THREE.Group(); santa.position.set(0, 0, 0.45); g.add(santa);
  const torso = cyl(0.32, 0.4, 0.75, M.red, 12); torso.position.set(0, 1.62, 0); santa.add(torso);
  const belly = sph(0.36, M.red, 12, 10); belly.scale.set(1, 0.9, 0.9); belly.position.set(0, 1.5, -0.08); santa.add(belly);
  const belt = cyl(0.41, 0.41, 0.09, M.black, 14); belt.position.set(0, 1.47, -0.02); belt.scale.z = 0.95; santa.add(belt);
  const buckle = bx(0.13, 0.11, 0.04, M.gold); buckle.position.set(0, 1.47, -0.42); santa.add(buckle);
  const furFront = bx(0.1, 0.62, 0.05, M.white); furFront.position.set(0, 1.68, -0.37); furFront.rotation.x = 0.12; santa.add(furFront);
  const furHem = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.05, 6, 16), M.white); furHem.rotation.x = Math.PI / 2; furHem.position.set(0, 1.28, 0); santa.add(furHem);
  // legs forward, boots
  for (const x of [-0.17, 0.17]) {
    santa.add(rod(V(x, 1.3, 0), V(x, 1.28, -0.5), 0.13, M.red));
    santa.add(rod(V(x, 1.28, -0.5), V(x, 0.98, -0.6), 0.12, M.red));
    const boot = bx(0.18, 0.2, 0.34, M.black); boot.position.set(x, 0.94, -0.7); santa.add(boot);
  }
  // arms holding the reins
  for (const sx of [-1, 1]) {
    santa.add(rod(V(sx * 0.36, 1.9, 0), V(sx * 0.33, 1.6, -0.35), 0.1, M.red));
    santa.add(rod(V(sx * 0.33, 1.6, -0.35), V(sx * 0.18, 1.62, -0.62), 0.09, M.red));
    const cuff = cyl(0.1, 0.1, 0.07, M.white); cuff.position.set(sx * 0.2, 1.62, -0.58); cuff.rotation.x = Math.PI / 2; santa.add(cuff);
    const mitt = sph(0.085, M.black); mitt.position.set(sx * 0.16, 1.62, -0.67); santa.add(mitt);
  }
  const shoulders = sph(0.33, M.red, 12, 8); shoulders.scale.set(1.15, 0.6, 0.9); shoulders.position.set(0, 1.95, 0); santa.add(shoulders);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.06, 6, 14), M.white); collar.rotation.x = Math.PI / 2; collar.position.set(0, 2.06, 0); santa.add(collar);
  const head = sph(0.2, M.skin, 14, 10); head.position.set(0, 2.28, 0); santa.add(head);
  const nose = sph(0.045, lam(0xe89a88)); nose.position.set(0, 2.28, -0.2); santa.add(nose);
  for (const x of [-0.07, 0.07]) { const e = sph(0.022, M.black, 6, 4); e.position.set(x, 2.34, -0.18); santa.add(e); }
  const brow = bx(0.24, 0.04, 0.05, M.white); brow.position.set(0, 2.39, -0.18); santa.add(brow);
  const beard = sph(0.24, M.white, 12, 10); beard.scale.set(1, 1.15, 0.7); beard.position.set(0, 2.08, -0.12); santa.add(beard);
  const beardTip = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.3, 10), M.white); beardTip.rotation.x = Math.PI; beardTip.position.set(0, 1.86, -0.18); santa.add(beardTip);
  const mous = sph(0.1, M.white, 8, 6); mous.scale.set(1.6, 0.45, 0.6); mous.position.set(0, 2.22, -0.19); santa.add(mous);
  const hat = new THREE.Group(); hat.position.set(0, 2.42, 0.02); hat.rotation.x = 0.35; santa.add(hat);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.5, 12), M.red); cone.position.y = 0.25; cone.rotation.z = -0.25; hat.add(cone);
  const brim = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.06, 6, 16), M.white); brim.rotation.x = Math.PI / 2; hat.add(brim);
  const pom = sph(0.08, M.white); pom.position.set(0.12, 0.47, 0.05); hat.add(pom);

  // sleigh bells along the dash rail
  for (let i = 0; i < 5; i++) { const b = sph(0.06, M.gold, 8, 6); b.position.set(-0.6 + i * 0.3, 0.96, -1.18); g.add(b); }
  return { group: g, hands: V(0, 1.62, 0.45 - 0.67), santa };
}

// ---------------------------------------------------------------- reindeer
export function buildReindeer(lead) {
  const r = new THREE.Group();
  const body = new THREE.Group(); r.add(body);
  const torso = sph(0.42, M.fur, 12, 10); torso.scale.set(0.95, 0.95, 1.9); torso.position.set(0, 1.12, 0); body.add(torso);
  const bel = sph(0.36, M.belly, 10, 8); bel.scale.set(0.9, 0.7, 1.7); bel.position.set(0, 0.98, 0); body.add(bel);
  const rump = sph(0.12, M.white, 8, 6); rump.position.set(0, 1.25, 0.8); body.add(rump);
  // neck + head
  body.add(rod(V(0, 1.25, -0.6), V(0, 1.75, -0.95), 0.17, M.fur));
  const ruff = sph(0.2, M.belly, 8, 6); ruff.scale.set(0.9, 1.2, 0.8); ruff.position.set(0, 1.35, -0.8); body.add(ruff);
  const head = new THREE.Group(); head.position.set(0, 1.8, -1.0); body.add(head);
  const skull = sph(0.17, M.fur, 10, 8); skull.scale.set(0.85, 0.9, 1.1); head.add(skull);
  const muzzle = sph(0.12, M.fur, 10, 8); muzzle.scale.set(0.8, 0.75, 1.4); muzzle.position.set(0, -0.06, -0.2); head.add(muzzle);
  const noseM = lead ? M.nose : M.black;
  const nose = sph(lead ? 0.07 : 0.045, noseM, 10, 8); nose.position.set(0, -0.05, -0.36); head.add(nose);
  for (const x of [-0.08, 0.08]) { const e = sph(0.025, M.black, 6, 4); e.position.set(x, 0.05, -0.13); head.add(e); }
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.18, 6), M.fur); ear.position.set(sx * 0.15, 0.08, 0.05); ear.rotation.z = -sx * 1.1; head.add(ear);
    // antlers: main beam up and back, out to the side, with tines
    const a0 = V(sx * 0.07, 0.12, 0.02), a1 = V(sx * 0.22, 0.45, 0.12), a2 = V(sx * 0.32, 0.75, 0.02), a3 = V(sx * 0.3, 0.98, -0.12);
    head.add(rod(a0, a1, 0.025, M.antler)); head.add(rod(a1, a2, 0.022, M.antler)); head.add(rod(a2, a3, 0.018, M.antler));
    head.add(rod(a1, V(sx * 0.12, 0.6, -0.12), 0.016, M.antler));
    head.add(rod(a2, V(sx * 0.18, 0.92, -0.08), 0.015, M.antler));
    head.add(rod(a2, V(sx * 0.48, 0.88, 0.05), 0.015, M.antler));
    head.add(rod(a0.clone().lerp(a1, 0.3), V(sx * 0.1, 0.3, -0.2), 0.014, M.antler));
  }
  // harness: collar with bells, girth strap
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.045, 6, 14), M.harness); collar.position.set(0, 1.42, -0.78); collar.rotation.x = 1.0; body.add(collar);
  for (let i = 0; i < 3; i++) { const b = sph(0.04, M.gold, 6, 4); b.position.set((i - 1) * 0.12, 1.28, -0.95); body.add(b); }
  const girth = new THREE.Mesh(new THREE.TorusGeometry(0.41, 0.04, 6, 16), M.harness); girth.position.set(0, 1.12, -0.35); body.add(girth);
  const tail = sph(0.08, M.white, 6, 4); tail.position.set(0, 1.35, 0.92); body.add(tail);
  // legs: hip pivot -> upper -> knee pivot -> lower + hoof
  const legs = [];
  for (const [x, z, front] of [[-0.2, -0.5, true], [0.2, -0.5, true], [-0.2, 0.55, false], [0.2, 0.55, false]]) {
    const hip = new THREE.Group(); hip.position.set(x, 1.05, z); body.add(hip);
    const up = cyl(0.08, 0.06, 0.5, M.fur, 6); up.position.y = -0.25; hip.add(up);
    const knee = new THREE.Group(); knee.position.y = -0.5; hip.add(knee);
    const lo = cyl(0.05, 0.04, 0.45, M.fur, 6); lo.position.y = -0.22; knee.add(lo);
    const hoof = bx(0.1, 0.07, 0.13, M.hoof); hoof.position.set(0, -0.46, -0.02); knee.add(hoof);
    legs.push({ hip, knee, front, side: x < 0 ? 0 : 1 });
  }
  return { group: r, body, head, legs, collarLocal: V(0, 1.42, -0.85), chestLocal: V(0, 1.2, -0.7), rumpLocal: V(0, 1.15, 0.85), nosePos: V(0, 1.75, -1.36) };
}

// ---------------------------------------------------------------- the vehicle
export class Santa {
  constructor(ctx, runway) {
    this.ctx = ctx;
    this.kind = 'santa';
    this.title = "Santa's sleigh";
    this.runway = runway;
    this.obj = new THREE.Group();
    this.e = 0; this.n = 0; this.y = 0; this.heading = 0; this.pitch = 0; this.roll = 0; this.speed = 0;
    this.message = '';
    this.camDist = 30; this.camHeight = 8; this.cockpit = new THREE.Vector3(0, 2.75, 1.25);   // camera follows the sleigh
    this.throttle = 0; this.vs = 0; this.onGround = true; this.turnRate = 0; this.t = 0;
    this.autopilot = false; this.apIdx = 0; this.apT = 0;
    this.models = santaModels();
    const v2 = this.models === 'v2';
    const sl = v2 ? buildSleighV2({ lod: 0 }) : buildSleigh();
    this.sleigh = sl.group; this.hands = sl.hands;
    this.obj.add(this.sleigh);
    // the team: the red-nosed lead (members[0], the steered body) then four pairs; every animal is its own object
    // positioned from the follow-the-leader trail (santachain.js), and the sleigh is towed last
    this.chain = new Team();
    this.deer = [];
    for (let i = 0; i < 1 + N_PAIRS * 2; i++) {
      const lead = i === 0;
      const d = v2 ? buildReindeerV2(lead, { lod: lead ? 0 : 1 }) : buildReindeer(lead);   // pairs at mid detail
      d.row = lead ? 0 : 1 + ((i - 1) >> 1); d.side = lead ? 0 : (i - 1) % 2 ? 1 : -1;
      d.phase = ((i * 0.37) % 1) * 0.5 + d.row * 0.13; d.bobF = 1.2 + (i % 3) * 0.13;
      this.obj.add(d.group);
      this.deer.push(d);
      if (lead) {
        this.noseLight = new THREE.PointLight(0xff2010, 30, 22, 1.6);
        this.noseLight.position.copy(d.nosePos); d.body.add(this.noseLight);
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTexture(), color: 0xff3020, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
        glow.scale.setScalar(1.1); glow.position.copy(d.nosePos); d.body.add(glow);
        this.leadDeer = d;
      }
    }
    // harness traces and reins, drawn live as sagging polylines between the animals and the sleigh
    this.SEG = 6;
    this.lineN = 16 * this.SEG;
    this.lineGeo = new THREE.BufferGeometry();
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.lineN * 2 * 3), 3));
    this.lines = new THREE.LineSegments(this.lineGeo, new THREE.LineBasicMaterial({ color: 0xe0b040 }));
    this.lines.frustumCulled = false;
    this.obj.add(this.lines);
    this.rest = null;

    // world-space effects
    this.fx = new THREE.Group();
    this.dot = dotTexture();
    this.makeTrail();
    this.makeStars();
    this.makeBeacon();
    this.makeNoseCone();
    this.presents = [];
    this.audio = new SantaAudio();
    this.gps = new DeliveryGPS(COUNTY_OUTLINE);
    this.houseCache = new Map(); this.houses = []; this.houseT = 0;
    this.app = null;                  // set by the app (building tiles for the GPS, DOM HUD)
    this.makeHud();
  }

  extraObjects() { return [this.fx]; }
  forward() { return [Math.sin(this.heading), Math.cos(this.heading)]; }
  ground(e, n) { return this.ctx.terrain.height(e, n, this.y); }
  agl() { return this.y - this.ground(this.e, this.n); }
  update() {}
  dispose() {}

  // ---- effects
  makeTrail() {
    const N = this.trailN = 900;
    const g = new THREE.BufferGeometry();
    this.tPos = new Float32Array(N * 3); this.tCol = new Float32Array(N * 3);
    this.tVel = new Float32Array(N * 3); this.tLife = new Float32Array(N); this.tHue = new Float32Array(N);
    g.setAttribute('position', new THREE.BufferAttribute(this.tPos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.tCol, 3));
    this.trail = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.9, map: this.dot, vertexColors: true, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, sizeAttenuation: true }));
    this.trail.frustumCulled = false;
    this.tNext = 0;
    this.fx.add(this.trail);
  }

  makeStars() {
    const N = 1800, R = 30000;
    const p = new Float32Array(N * 3), c = new Float32Array(N * 3);
    let seed = 12345; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < N; i++) {
      const u = rnd(), v = 0.04 + rnd() * 0.96;
      const th = u * Math.PI * 2, el = Math.asin(v);
      p[i * 3] = Math.cos(el) * Math.sin(th) * R; p[i * 3 + 1] = Math.sin(el) * R; p[i * 3 + 2] = Math.cos(el) * Math.cos(th) * R;
      const b = 0.35 + rnd() * 0.65, warm = rnd() < 0.2;
      c[i * 3] = b; c[i * 3 + 1] = b * (warm ? 0.9 : 0.97); c[i * 3 + 2] = b * (warm ? 0.75 : 1.0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.stars = new THREE.Points(g, new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, map: this.dot, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    this.stars.frustumCulled = false; this.stars.renderOrder = -9;
    this.fx.add(this.stars);
  }

  // called once per frame by the app with the camera: stars follow it, GPS HUD and edge arrow
  frame(camera, dt) {
    this.stars.position.copy(camera.position);
    this.stars.visible = !!this.night;
    this.updateHud(camera);
  }

  // ---- delivery beacon: a soft gold light column and a star that stay visible through fog and terrain
  makeBeacon() {
    const g = this.beacon = new THREE.Group();
    const col = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 3.5, 160, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffc94a, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    col.position.y = 80; g.add(col);
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d');
    const gr = x.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, 'rgba(255,230,140,0.9)'); gr.addColorStop(1, 'rgba(255,200,60,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    x.fillStyle = '#ffe680'; x.beginPath();
    for (let i = 0; i < 10; i++) { const r = i % 2 ? 16 : 40, a = (i / 10) * Math.PI * 2 - Math.PI / 2; x.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
    x.closePath(); x.fill();
    this.star = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, depthWrite: false, transparent: true, fog: false, sizeAttenuation: false }));
    this.star.scale.setScalar(0.06); this.star.position.y = 40; this.star.renderOrder = 20; g.add(this.star);
    g.visible = false;
    this.fx.add(g);
  }

  // the red nose: a short soft light cone ahead of the lead that reads in fog
  makeNoseCone() {
    const d = this.leadDeer;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.6, 7, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xff3020, transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    cone.rotation.x = -Math.PI / 2; cone.position.copy(d.nosePos).add(V(0, -0.2, -3.6));
    d.body.add(cone);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color: 0xff4030, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    halo.scale.setScalar(3.2); halo.position.copy(d.nosePos); d.body.add(halo);
  }

  // ---- HUD (DOM, inside #hud so H hides it): festive GPS compass, distance, cue, counters, audio controls
  makeHud() {
    const hud = document.getElementById('hud');
    if (!hud || document.getElementById('santaGps')) return;
    const el = document.createElement('div'); el.id = 'santaGps'; el.className = 'glass';
    el.innerHTML = '<div class="sg-row"><span id="sgArrow" class="sg-arrow">▲</span><div><div id="sgTarget">Finding a Nice house…</div><div id="sgDist" class="sub"></div></div></div>' +
      '<div id="sgCue"></div><div id="sgCount" class="sub">Presents delivered: 0</div>';
    hud.append(el);
    const ar = document.createElement('div'); ar.id = 'santaArrow'; ar.textContent = '➤'; ar.hidden = true; hud.append(ar);
    const big = document.createElement('div'); big.id = 'santaBig'; big.hidden = true; hud.append(big);
    this.bindSoundSettings();
  }

  // sound controls live in Settings (Santa mode sound): music, voice, bells, volume. The keys still work and the
  // boxes follow them. The tune being played is not shown.
  bindSoundSettings() {
    const $ = (id) => document.getElementById(id);
    const A = this.audio, m = $('ssMusic'), v = $('ssVoice'), b = $('ssBells'), vol = $('ssVol');
    if (!m || m.dataset.bound) return;
    m.dataset.bound = '1';
    m.addEventListener('change', () => { if (A.music !== m.checked) A.toggleMusic(); });
    v.addEventListener('change', () => { if (A.voice !== v.checked) A.toggleVoice(); });
    b.addEventListener('change', () => { if (A.bellsOn !== b.checked) A.toggleBells(); });
    vol.addEventListener('input', () => A.setVolume(+vol.value));
    this.syncSoundSettings();
  }

  syncSoundSettings() {
    const $ = (id) => document.getElementById(id), A = this.audio;
    if (!$('ssMusic')) return;
    $('ssMusic').checked = A.music; $('ssVoice').checked = A.voice; $('ssBells').checked = A.bellsOn;
    if (document.activeElement !== $('ssVol')) $('ssVol').value = A.vol;
  }

  updateHud(camera) {
    const st = this.gpsStatus;
    const $ = (id) => document.getElementById(id);
    if (!st || !$('santaGps')) return;
    const ft = st.dist * 3.28084;
    $('sgTarget').textContent = st.target ? st.target.label : 'No Nice house nearby: fly toward town';
    $('sgDist').textContent = (ft < 5280 ? `${Math.round(ft / 10) * 10} ft` : `${(ft / 5280).toFixed(1)} mi`) + (st.target ? '' : ' to downtown');
    $('sgArrow').style.transform = `rotate(${st.off}rad)`;
    $('sgCount').textContent = `Presents delivered: ${st.delivered}` + (st.misses ? ` · Missed: ${st.misses}` : '');
    this.syncSoundSettings();
    // cue: Get ready... / DROP NOW! / event flashes (Delivered! / Missed...)
    let cue = '', big = '';
    const c = st.cue;
    if (st.event) big = st.event;
    else if (c && c.state === 'drop') big = 'DROP NOW! (P)';
    else if (c && c.state === 'ready') cue = Math.abs(c.cross) > HIT_M ? `Get ready… steer ${c.cross > 0 ? 'right' : 'left'}` : 'Get ready…';
    $('sgCue').textContent = cue;
    $('santaBig').textContent = big; $('santaBig').hidden = !big;
    $('santaBig').className = big.startsWith('DROP') ? 'drop' : big.startsWith('Delivered') ? 'hit' : big ? 'miss' : '';
    // edge-of-screen arrow when the house is off screen
    const ar = $('santaArrow');
    if (st.target && this.beacon.visible) {
      const p = this.beacon.position.clone(); p.y += 30;
      p.project(camera);
      const behind = p.z > 1;
      const on = !behind && Math.abs(p.x) < 0.95 && Math.abs(p.y) < 0.9;
      ar.hidden = on;
      if (!on) {
        let x = behind ? -p.x : p.x, y = behind ? -p.y : p.y;
        if (behind && Math.abs(y) < 0.2) y = -1;
        const k = 0.9 / Math.max(Math.abs(x), Math.abs(y), 1e-3);
        x *= k; y *= k;
        ar.style.left = `${(x * 0.5 + 0.5) * 100}%`; ar.style.top = `${(-y * 0.5 + 0.5) * 100}%`;
        ar.style.transform = `translate(-50%, -50%) rotate(${Math.atan2(-y, x)}rad)`;
      }
    } else ar.hidden = true;
  }

  // houses from the building tiles already loaded around the camera (cached per tile)
  refreshHouses() {
    const L = this.app?.bld;
    if (!L) return;
    const keep = new Set();
    for (const [k, t] of L.tiles) {
      if (!t.data?.b) continue;
      keep.add(k);
      if (!this.houseCache.has(k)) this.houseCache.set(k, housesFromItems(t.data.b));
    }
    for (const k of [...this.houseCache.keys()]) if (!keep.has(k)) this.houseCache.delete(k);
    this.houses = [].concat(...this.houseCache.values());
  }

  stepGps(dt) {
    if ((this.houseT -= dt) <= 0) { this.houseT = 1; this.refreshHouses(); }
    const S = this.chain.sleigh;
    const before = this.gps.target;
    // a present is on its way to the current house: don't call it a miss while it is still falling
    this.gps.hold = !!before && this.presents.some((p) => !p.landed && p.target && this.gps.key(p.target) === this.gps.key(before));
    this.gpsStatus = this.gps.update(dt, { e: this.e, n: this.n, heading: this.heading, speed: Math.max(this.speed, 20) },
      { e: S.e, n: S.n, y: S.y, heading: S.heading, speed: this.speed, vs: this.vs }, this.onGround ? [] : this.houses,
      (e, n) => this.ctx.terrain.height(e, n, null));
    const T = this.gps.target;
    if (T) {
      const gy = this.ctx.terrain.height(T.e, T.n, T.base);
      this.beacon.position.set(T.e, gy + T.height, -T.n);
      this.beacon.visible = true;
      this.star.material.rotation = this.t * 0.5;
      this.star.scale.setScalar(0.05 + Math.sin(this.t * 3) * 0.008);
    } else this.beacon.visible = false;
    if (T !== before && T) this.targetT = this.t;
  }

  // ---- spawn on runway 10, lined up for takeoff
  spawn(end = '10') {
    const r = this.runway;
    let [we, wn] = r.west_end, [ee, en] = r.east_end;
    if (end === '28') [we, wn, ee, en] = [ee, en, we, wn];
    this.end = end;
    const L = Math.hypot(ee - we, en - wn);
    const ux = (ee - we) / L, uy = (en - wn) / L;
    // the lead stands SLEIGH_BACK m ahead of the sleigh: put the sleigh 40 m in from the threshold
    this.e = we + ux * (40 + SLEIGH_BACK); this.n = wn + uy * (40 + SLEIGH_BACK);
    this.heading = Math.atan2(ux, uy);
    this.speed = 0; this.throttle = 0; this.pitch = 0; this.roll = 0; this.vs = 0; this.turnRate = 0;
    this.y = this.ground(this.e, this.n);
    this.onGround = true; this.message = ''; this.apIdx = 0; this.apT = 0; this.phase = 'path'; this.phaseT = 0; this.gps.paused = this.autopilot;
    for (let i = 0; i < this.trailN; i++) this.tLife[i] = 0;
    this.chain.reset(this.e, this.n, this.y, this.heading, this.groundFn());
    this.chain.step(0, this, 0, 0, this.groundFn());
    this.animateTeam(0);
    this.spawnAt = { e: this.e, n: this.n };
    this.stepFogBank();
  }

  // a fog bank sits on the airport: thick at the runway, thinning as Santa climbs out and flies away (gone by about
  // 250 m above ground or 2.5 km out). Only active while the fog setting is on.
  stepFogBank() {
    const w = window.weather; if (!w || !w.setBoost || !this.spawnAt) return;
    const d = Math.hypot(this.e - this.spawnAt.e, this.n - this.spawnAt.n), a = this.onGround ? 0 : Math.max(0, this.agl());
    const k = Math.min(1, Math.max(d / 2500, a / 250));
    const boost = 4 - 3 * k * k * (3 - 2 * k);    // smoothstep: 4x at the runway to 1x
    if (Math.abs(boost - (this.fogBoost ?? 0)) > 0.01) { this.fogBoost = boost; w.setBoost(boost); }
  }

  groundFn() { return (e, n) => this.ctx.terrain.height(e, n, null); }

  setAutopilot(on) {
    this.autopilot = !!on;
    this.gps.paused = !!on;     // the demo turns the GPS on once over town
    if (on) { this.spawn('10'); this.message = 'Demo flight: takeoff from FRR, presents for three Nice houses over Front Royal (G stops)'; this.msgT = 5; }
    else { this.message = ''; }
  }

  // ---- flight model: gentle and magical (no stall, no crash)
  step(dt, inp) {
    this.t += dt;
    if (this.msgT > 0) { this.msgT -= dt; if (this.msgT <= 0) this.message = ''; }
    const prevH = this.heading;
    if (this.autopilot) this.autoStep(dt);
    else this.manualStep(dt, inp);
    this.turnRate += (wrap(this.heading - prevH) / Math.max(dt, 1e-4) - this.turnRate) * Math.min(1, 4 * dt);
    // input moves the lead; the pairs follow his trail and the sleigh is towed last
    this.chain.step(dt, this, this.speed, this.turnRate, this.groundFn());
    this.animateTeam(dt);
    this.stepTrail(dt);
    this.stepPresents(dt);
    this.stepGps(dt);
    this.stepFogBank();
    this.audio.updateBells(dt, this.speed, this.onGround);
    // voice: "Ho ho ho!" and the team call on takeoff, the team call again when Santa speeds up
    if (this.wasGround && !this.onGround) { this.audio.say('hohoho'); this.poemAt = this.t + 1.8; }
    this.wasGround = this.onGround;
    if (this.poemAt && this.t >= this.poemAt && this.audio.say('poem')) { this.poemAt = 0; this.lastPoem = this.t; }
    if (!this.autopilot && inp.throttleDelta > 0.5 && !this.onGround && this.speed > 30 && this.t - (this.lastPoem || -99) > 40) { this.poemAt = this.t; this.lastPoem = this.t; }
  }

  // sleigh pose for the chase camera and the blob shadow
  chaseTarget() {
    const S = this.chain.sleigh;
    return { e: S.e, n: S.n, y: S.y, heading: S.heading, speed: this.speed, camDist: this.camDist, camHeight: this.camHeight, kind: 'santa', ahead: 9 };
  }

  // non-chase cameras: 'cockpit' = Santa's seat, 'side' = cinematic side cam, 'lead' = behind the lead's antlers
  placeCamera(mode, cam, dt) {
    if (mode === 'cockpit' || mode === 'lead') {
      const obj = mode === 'lead' ? this.leadDeer.group : this.sleigh;
      const p = (mode === 'lead' ? new THREE.Vector3(0, 2.9, 3.2) : this.cockpit.clone());
      obj.updateMatrixWorld();
      const q = obj.getWorldQuaternion(new THREE.Quaternion());
      p.applyMatrix4(obj.matrixWorld);
      cam.position.copy(p);
      cam.up.set(0, 1, 0).applyQuaternion(q);
      cam.lookAt(p.clone().add(new THREE.Vector3(0, mode === 'lead' ? -0.12 : -0.08, -1).applyQuaternion(q)));
      return true;
    }
    if (mode === 'side') {
      const S = this.chain.sleigh, mid = this.chain.members[3];
      const h = S.heading, rx = Math.cos(h), ry = -Math.sin(h);
      // to the right of the team, a little ahead of the sleigh, slightly below for a heroic silhouette on the sky
      const want = new THREE.Vector3(S.e + rx * 26 + Math.sin(h) * 6, S.y + 3, -(S.n + ry * 26 + Math.cos(h) * 6));
      const vpos = new THREE.Vector3(S.e, S.y, -S.n);
      const off = want.sub(vpos);
      if (!this.sideOff) this.sideOff = off.clone();
      this.sideOff.lerp(off, 1 - Math.exp(-3 * dt));
      cam.position.copy(vpos).add(this.sideOff);
      const g = this.ctx.terrain.height(cam.position.x, -cam.position.z, cam.position.y - 10);
      if (cam.position.y < g + 2) cam.position.y = g + 2;
      cam.up.set(0, 1, 0);
      cam.lookAt((S.e + mid.e) / 2, (S.y + mid.y) / 2 + 1.2, -(S.n + mid.n) / 2);
      return true;
    }
    this.sideOff = null;
    return false;
  }

  manualStep(dt, inp) {
    this.throttle = clamp(this.throttle + inp.throttleDelta * dt * 0.5, 0, 1);
    if (inp.throttleSet !== undefined && inp.throttleSet !== null) this.throttle = inp.throttleSet;
    // touch / keyboard W also nudges the team forward on the ground for a simple start
    const v = this.speed;
    const thrust = this.throttle * 5.0;
    const drag = 0.0007 * v * v + (this.onGround ? 0.25 + (inp.brake ? 5 : 0) : 0);
    this.speed = clamp(v + (thrust - drag - G * Math.sin(this.pitch) * 0.35) * dt, 0, 85);
    // delivery slowdown: near the house (or while a present is falling) the team eases to a gentle 20 m/s so you can
    // watch the parachutes come down; full speed comes back once you're past
    if (!this.onGround) { const want = this.deliverySpeed(); if (want < this.speed) this.speed += (want - this.speed) * Math.min(1, 0.5 * dt); }
    if (this.onGround) {
      this.roll += -this.roll * Math.min(1, 5 * dt);
      this.heading = wrap(this.heading + (inp.yaw + inp.steer) * clamp(this.speed / 8, 0, 1) * 0.3 * dt);
      const want = this.speed > 20 ? clamp(inp.pitch, 0, 1) * 0.18 : 0;
      this.pitch += (want - this.pitch) * Math.min(1, 2 * dt);
      // reindeer leap into the air on their own once fast enough (or earlier with back-pressure)
      if ((this.speed > 22 && this.pitch > 0.04) || this.speed > 30) { this.onGround = false; this.pitch = Math.max(this.pitch, 0.12); }
    } else {
      this.roll = clamp(this.roll + inp.roll * 0.9 * dt, -0.7, 0.7);
      if (Math.abs(inp.roll) < 0.05) this.roll += -this.roll * Math.min(1, 0.8 * dt);
      this.pitch = clamp(this.pitch + inp.pitch * 0.45 * dt, -0.35, 0.35);
      if (Math.abs(inp.pitch) < 0.05) this.pitch += -this.pitch * Math.min(1, 0.3 * dt);
      this.speed = Math.max(this.speed, 18);       // magic: no stall
      this.heading = wrap(this.heading + (G * Math.tan(this.roll) / Math.max(this.speed, 15) + inp.yaw * 0.25) * dt);
    }
    this.integrate(dt, 1500);
  }

  integrate(dt, ceilAgl) {
    const [fx, fy] = this.forward();
    const cp = Math.cos(this.pitch);
    this.e += fx * this.speed * cp * dt; this.n += fy * this.speed * cp * dt;
    this.vs = this.onGround ? 0 : this.speed * Math.sin(this.pitch);
    this.y += this.vs * dt;
    const gnd = this.ground(this.e, this.n);
    if (this.onGround) { this.y = gnd; return; }
    if (this.y > gnd + ceilAgl) { this.y = gnd + ceilAgl; this.pitch = Math.min(this.pitch, 0); }
    if (this.y < gnd + 0.05) {
      // gentle magic landing: slow sleighs settle on the snow, fast ones skim and bounce up
      this.y = gnd + 0.05;
      if (this.speed < 30 && Math.abs(this.roll) < 0.4) { this.onGround = true; this.pitch = 0; this.message = 'Landed. Ho ho ho!'; this.msgT = 2.5; }
      else this.pitch = Math.max(this.pitch, 0.1);
    }
  }

  // ---- demo autopilot (E/N metres from the sim origin; agl metres; speed m/s)
  static path() {
    return [
      [-4700, 20, 45, 40],      // climb out over the end of runway 10
      [-3300, 15, 170, 85],     // dash east toward town
      [-1700, 20, 170, 85],
      [-800, 35, 130, 55],
      [-61, 33, 110, 42],       // downtown Front Royal: Main Street / Village Commons gazebo
      [450, 120, 120, 42],
      [700, 500, 130, 42],      // the lap, counter-clockwise around downtown
      [350, 850, 130, 42],
      [-350, 850, 130, 42],
      [-800, 450, 120, 42],
      [-800, 0, 100, 40],
      [-450, 25, 75, 38],       // the descent: a low pass back along Main Street
      [-61, 33, 70, 38],
      [500, 60, 80, 45],
      [1400, 250, 260, 60],     // and up toward the stars
      [2600, 900, 450, 60],
    ];
  }

  autoStep(dt) {
    const P = Santa.path();
    this.apT += dt;
    if (this.onGround) {
      // full gallop down runway 10, leap at 27 m/s
      this.speed = Math.min(this.speed + 2.4 * dt, 40);
      this.pitch += ((this.speed > 22 ? 0.14 : 0) - this.pitch) * Math.min(1, 2 * dt);
      if (this.speed > 27) { this.onGround = false; this.pitch = 0.14; }
      this.integrate(dt, 2000);
      return;
    }
    // phases: 'path' to downtown (waypoints 0-4), 'deliver' (fly at Nice houses and drop on the cue, three times),
    // then the rest of the path from the low pass along Main Street (waypoint 11) and the climb to the stars
    this.phaseT += dt;
    // (the GPS stays quiet on the way to town so the recording doesn't count fly-past misses)
    this.gps.paused = this.phase !== 'deliver';
    if (this.phase === 'path' && this.apIdx >= 5) { this.phase = 'deliver'; this.phaseT = 0; this.apDelivered0 = this.gps.delivered; this.gps.paused = false; }
    if (this.phase === 'deliver' && (this.gps.delivered - this.apDelivered0 >= 3 || this.phaseT > 150)) { this.phase = 'final'; this.apIdx = 14; this.gps.paused = true; }
    let i = Math.min(this.apIdx, P.length - 1);
    let [we, wn, agl, spd] = P[i];
    let done = this.apIdx >= P.length;
    if (this.phase === 'deliver') {
      const T = this.gps.target;
      if (T) { we = T.e; wn = T.n; agl = 90; spd = 38; }
      else { const a = this.phaseT * 0.06; we = -61 + Math.sin(a) * 900; wn = 33 + Math.cos(a) * 900; agl = 110; spd = 38; }
      const c = this.gps.cue;
      if (T && c && c.state === 'drop' && c.along <= 3 && this.t - (this.lastDropT || -9) > 2) this.dropPresent();
      done = true;     // skip the waypoint bookkeeping below
    }
    if (done && this.phase !== 'deliver') {
      // hold: a slow wide circle high over town (keeps flying for as long as the recording runs)
      const a = this.apT * 0.035;
      we = -61 + Math.sin(a) * 2200; wn = 33 + Math.cos(a) * 2200; agl = 450; spd = 60;
    }
    const de = we - this.e, dn = wn - this.n, dist = Math.hypot(de, dn);
    if (!done) {
      const nxt = P[i + 1];
      const passed = nxt && ((this.e - we) * (nxt[0] - we) + (this.n - wn) * (nxt[1] - wn)) > 0 && dist < 400;
      if (dist < 90 || passed) this.apIdx++;
    }
    // heading: coordinated turn toward the waypoint, bank limited
    const want = Math.atan2(de, dn);
    const err = wrap(want - this.heading);
    const wMax = G * Math.tan(0.6) / Math.max(this.speed, 15);
    const w = clamp(err * 0.6, -wMax, wMax);
    const rollT = Math.atan(w * this.speed / G);
    this.roll += (rollT - this.roll) * Math.min(1, 1.5 * dt);
    this.heading = wrap(this.heading + (G * Math.tan(this.roll) / Math.max(this.speed, 15)) * dt);
    // speed
    this.speed += clamp(spd - this.speed, -3 * dt, 3 * dt);
    // height: above the highest ground below and ahead
    const [fx, fy] = this.forward();
    let g = this.ground(this.e, this.n);
    for (const d of [150, 350, 600]) g = Math.max(g, this.ctx.terrain.height(this.e + fx * d, this.n + fy * d, g));
    const ty = g + agl;
    const vs = clamp((ty - this.y) * 0.3, -7, 10);
    this.pitch += (Math.atan2(vs, Math.max(this.speed, 10)) - this.pitch) * Math.min(1, 1.5 * dt);
    this.integrate(dt, 2000);
  }

  // ---- team animation: gallop cycle, team arcs ahead in turns, harness follows
  animateTeam(dt) {
    const air = !this.onGround;
    const M = this.chain.members, S = this.chain.sleigh;
    const freq = air ? 1.35 : this.speed < 0.5 ? 0 : clamp(0.9 + this.speed * 0.06, 0.9, 2.6);
    this.gallop = (this.gallop || 0) + freq * dt;
    this.deer.forEach((d, i) => {
      const m = M[i];
      const g = this.ctx.terrain.height(m.e, m.n, m.y);
      const up = m.y - g > 0.3;                     // this animal is airborne (the lead leaves first)
      // each animal: its own heading, bank into the turn, pitch with the climb, its own bob
      pose(d.group, m.e, m.y + (up ? Math.sin(this.t * d.bobF + i) * 0.12 : 0), m.n, m.heading, (up ? m.pitch * 0.7 : 0), m.roll * (up ? 0.8 : 0.1));
      const p = (this.gallop + d.phase) * Math.PI * 2;
      const amp = freq === 0 ? 0 : up ? 0.75 : clamp(0.35 + this.speed * 0.03, 0.35, 0.85);
      d.body.position.y = Math.abs(Math.sin(p)) * 0.12 * (amp > 0 ? 1 : 0);
      d.body.rotation.x = Math.sin(p) * 0.06 * amp;
      d.head.rotation.x = -Math.sin(p + 0.6) * 0.12 * amp;
      for (const L of d.legs) {
        // rotary gallop: hind pair then front pair, left/right slightly apart; tucked "flying gallop" in the air
        const a = p - ((L.front ? 0.45 : 0) + L.side * 0.1) * Math.PI * 2;
        const sn = Math.sin(a);
        L.hip.rotation.x = up ? (L.front ? -0.9 + sn * 0.35 : 0.7 + sn * 0.3) : sn * amp;
        L.knee.rotation.x = L.front ? Math.max(0, -Math.cos(a)) * amp * 1.2 + (up ? 0.9 : 0) : -Math.max(0, Math.cos(a)) * amp - (up ? 0.5 : 0);
      }
    });
    pose(this.sleigh, S.e, S.y, S.n, S.heading, S.pitch * 0.8, S.roll);
    this.sleigh.updateMatrixWorld();
    if (this.noseLight) this.noseLight.intensity = 26 + Math.sin(this.t * 5) * 6;
    this.updateHarness();
  }

  // traces chest -> collar of the animal behind (same side), wheel pair -> sleigh hooks, reins from Santa's hands;
  // each drawn with a sag that grows when the line is slack (shorter than its rest length) and vanishes when taut
  updateHarness() {
    const D = this.deer;
    for (const d of D) d.group.updateMatrixWorld();
    const W = (obj, x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(obj.matrixWorld);
    const chest = (d) => W(d.group, 0, 1.2 + d.body.position.y, -0.72);
    const collar = (d) => W(d.group, 0, 1.4 + d.body.position.y, -0.8);
    const head = (d) => W(d.group, 0, 1.72 + d.body.position.y, -1.05);
    const byRow = (r) => D.filter((d) => d.row === r);
    const pairs = [];
    for (const d of byRow(1)) pairs.push([collar(d), chest(D[0])]);          // lead -> first pair
    for (let r = 2; r <= N_PAIRS; r++) for (const d of byRow(r)) { const f = byRow(r - 1).find((x) => x.side === d.side); pairs.push([collar(d), chest(f)]); }
    for (const d of byRow(N_PAIRS)) pairs.push([W(this.sleigh, d.side * 0.35, 1.0, -1.9), chest(d)]);   // to the sleigh
    const hands = this.hands;
    for (const d of byRow(N_PAIRS)) pairs.push([W(this.sleigh, hands.x + d.side * 0.15, hands.y, hands.z), head(d)]);
    pairs.push([W(this.sleigh, hands.x, hands.y + 0.02, hands.z), head(D[0])]);   // long rein to the lead
    if (!this.rest) this.rest = pairs.map(([a, b]) => a.distanceTo(b) * 1.04);
    const arr = this.lineGeo.attributes.position.array;
    let o = 0;
    const SEG = this.SEG;
    this.slack = [];
    pairs.forEach(([a, b], k) => {
      const d = a.distanceTo(b), rest = this.rest[k] || d;
      const sag = Math.sqrt(Math.max(0, rest * rest - d * d)) * 0.5 + 0.02;     // a rope of length rest hanging between a and b
      this.slack.push(+(rest - d).toFixed(2));
      let prev = a;
      for (let i = 1; i <= SEG; i++) {
        const t = i / SEG;
        const q = a.clone().lerp(b, t); q.y -= sag * 4 * t * (1 - t);
        arr[o++] = prev.x; arr[o++] = prev.y; arr[o++] = prev.z; arr[o++] = q.x; arr[o++] = q.y; arr[o++] = q.z;
        prev = q;
      }
    });
    while (o < arr.length) arr[o++] = 0;
    this.lineGeo.attributes.position.needsUpdate = true;
  }

  // ---- stardust trail
  stepTrail(dt) {
    const N = this.trailN;
    const moving = this.speed > 4;
    if (moving) {
      const rate = this.onGround ? 80 : 240;
      this.tNext += rate * dt;
      const back = V(0, 0.4, 1.7).applyMatrix4(this.sleigh.matrixWorld);
      const nose = this.leadDeer ? this.leadDeer.nosePos.clone().applyMatrix4(this.leadDeer.body.matrixWorld) : null;
      while (this.tNext >= 1) {
        this.tNext -= 1;
        const i = this.tI = ((this.tI || 0) + 1) % N;
        const src = (!this.onGround && nose && Math.random() < 0.15) ? nose : back;
        this.tPos[i * 3] = src.x + (Math.random() - 0.5) * 1.6; this.tPos[i * 3 + 1] = src.y + (Math.random() - 0.5) * 0.8; this.tPos[i * 3 + 2] = src.z + (Math.random() - 0.5) * 1.6;
        this.tVel[i * 3] = (Math.random() - 0.5) * 1.2; this.tVel[i * 3 + 1] = -0.6 - Math.random() * 0.8; this.tVel[i * 3 + 2] = (Math.random() - 0.5) * 1.2;
        this.tLife[i] = 2.2 + Math.random() * 1.6; this.tHue[i] = Math.random();
      }
    }
    for (let i = 0; i < N; i++) {
      let l = this.tLife[i];
      if (l <= 0) { this.tCol[i * 3] = this.tCol[i * 3 + 1] = this.tCol[i * 3 + 2] = 0; continue; }
      l -= dt; this.tLife[i] = l;
      this.tPos[i * 3] += this.tVel[i * 3] * dt; this.tPos[i * 3 + 1] += this.tVel[i * 3 + 1] * dt; this.tPos[i * 3 + 2] += this.tVel[i * 3 + 2] * dt;
      const f = clamp(l / 2.5, 0, 1) * (0.7 + 0.3 * Math.sin(this.t * 20 + i));
      const h = this.tHue[i];
      // gold, white and a few icy blue sparkles
      const [r, g, b] = h < 0.6 ? [1, 0.82, 0.4] : h < 0.85 ? [1, 1, 1] : [0.6, 0.8, 1];
      this.tCol[i * 3] = r * f; this.tCol[i * 3 + 1] = g * f; this.tCol[i * 3 + 2] = b * f;
    }
    const ga = this.trail.geometry.attributes;
    ga.position.needsUpdate = true; ga.color.needsUpdate = true;
  }

  // gentle slowdown only in the last ~200 m before the house (to 30 m/s at the house), and while a present falls;
  // returns the speed cap (Infinity = no cap)
  deliverySpeed() {
    let cap = Infinity;
    if (this.presents.some((p) => !p.landed)) cap = 32;
    const T = this.gps.target;
    if (T) {
      const d = Math.hypot(T.e - this.e, T.n - this.n);
      if (d < 200) cap = Math.min(cap, 30 + (d / 200) * 30);
    }
    return cap;
  }

  // ---- presents on little parachutes (P)
  dropPresent() {
    if (this.presents.length >= 14) { const old = this.presents.shift(); this.fx.remove(old.g); }
    const g = new THREE.Group();
    const m = gifts[Math.floor(Math.random() * gifts.length)];
    const b = bx(0.8, 0.8, 0.8, m); g.add(b);
    b.add(bx(0.82, 0.82, 0.16, M.gold)); b.add(bx(0.16, 0.82, 0.82, M.gold));
    const chute = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), lam(Math.random() < 0.5 ? 0xf4f4f0 : 0xd02020, { side: THREE.DoubleSide, emissive: 0x202020 }));
    chute.position.y = 3.2; g.add(chute);
    const lg = new THREE.BufferGeometry().setFromPoints([V(0, 0.4, 0), V(1.5, 3.2, 0), V(0, 0.4, 0), V(-1.5, 3.2, 0), V(0, 0.4, 0), V(0, 3.2, 1.5), V(0, 0.4, 0), V(0, 3.2, -1.5)]);
    g.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffffff })));
    chute.visible = false; g.userData.chute = chute;
    // easy to spot from the sleigh: a warm glow that shows through fog and night, and everything 2.5x size
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color: 0xffd070, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    glow.scale.setScalar(4); g.add(glow);
    g.scale.setScalar(2.5);
    const S = this.chain.sleigh, fx = Math.sin(S.heading), fy = Math.cos(S.heading);
    g.position.set(S.e, S.y, -S.n);
    this.fx.add(g);
    // same physics as the DROP cue prediction (santa-gps.js presentStep), starting at the sleigh with its velocity
    this.presents.push({ g, ph: { e: S.e, n: S.n, y: S.y, ve: fx * this.speed * CARRY, vn: fy * this.speed * CARRY, vy: this.vs || 0, t: 0 }, landed: false, life: 25, spin: Math.random() * 2 - 1,
      target: presentTarget({ e: S.e, n: S.n }, this.gps.target, this.houses, (h) => this.gps.done.has(this.gps.key(h))) });
    this.lastDropT = this.t;
    this.audio.ding();
    if (this.t - (this.lastHoT ?? -99) > 8) { this.lastHoT = this.t; this.audio.say('hohoho'); }
  }

  stepPresents(dt) {
    for (let k = this.presents.length - 1; k >= 0; k--) {
      const p = this.presents[k];
      if (!p.landed) {
        if (p.target && p.gyT == null) p.gyT = this.ctx.terrain.height(p.target.e, p.target.n, p.ph.y - 100);
        presentHome(p.ph, p.target, dt, p.gyT);
        const chute = presentStep(p.ph, dt);
        p.g.userData.chute.visible = chute;
        p.g.position.set(p.ph.e, p.ph.y, -p.ph.n);
        p.g.rotation.y += p.spin * dt; p.g.rotation.z = chute ? Math.sin(p.ph.t * 1.7) * 0.12 : 0;
        const gy = this.ctx.terrain.height(p.ph.e, p.ph.n, p.ph.y - 100);
        if (p.ph.y <= gy + 1.0) {
          p.ph.y = gy + 1.0; p.g.position.y = gy + 1.0; p.landed = true; p.g.userData.chute.visible = false; p.g.rotation.z = 0;
          p.result = p.target && !this.gps.done.has(this.gps.key(p.target)) ? this.gps.landed(p.ph.e, p.ph.n, p.target) : 'none';
          p.landedAt = { e: p.ph.e, n: p.ph.n, d: p.target ? Math.hypot(p.ph.e - p.target.e, p.ph.n - p.target.n) : null };
          this.lastLanding = { ...p.landedAt, result: p.result };
          if (p.result === 'hit') {
            const T = this.gps.lastHit, gyT = this.ctx.terrain.height(T.e, T.n, T.base);
            this.burst(V(T.e, gyT + T.height + 1, -T.n));
            this.audio.say(Math.random() < 0.35 ? 'merry' : 'delivered');
          }
        }
      } else if ((p.life -= dt) <= 0) { this.fx.remove(p.g); this.presents.splice(k, 1); }
    }
  }

  // chimney sparkle: a burst of trail particles fountaining up from the roof
  burst(pos) {
    const N = this.trailN;
    for (let k = 0; k < 220; k++) {
      const i = this.tI = ((this.tI || 0) + 1) % N;
      this.tPos[i * 3] = pos.x; this.tPos[i * 3 + 1] = pos.y; this.tPos[i * 3 + 2] = pos.z;
      const a = Math.random() * Math.PI * 2, r = Math.random() * 4;
      this.tVel[i * 3] = Math.cos(a) * r; this.tVel[i * 3 + 1] = 4 + Math.random() * 8; this.tVel[i * 3 + 2] = Math.sin(a) * r;
      this.tLife[i] = 2 + Math.random() * 2; this.tHue[i] = Math.random();
    }
  }

  hud() {
    const a = this.agl();
    const alt = this.onGround ? 'on the runway' : `${Math.round(a * 3.28084).toLocaleString('en-US')} ft above ground`;
    return `${this.autopilot ? 'Demo flight · ' : `Reins ${Math.round(this.throttle * 100)}% · `}${alt} · P present · C camera · G demo · H hide HUD · K snow · J fog · M music · V voice · B bells`;
  }
}
