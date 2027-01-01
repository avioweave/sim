// Which way the river is going, shown the way a pilot reads it: things floating on the water. Foam lines laid out along
// the flow, small clots of foam, fallen leaves and the odd stick, all carried by the current where they are - quicker
// mid-channel, slow by the banks - so the shape of the stream shows without arrows. (Calliope Run's scene/drift.ts did
// the same with foam streaks; this is our own code for the county river routes.)
//
// Flow direction: down the river route, the end with the lower water surface (routes are NHD centrelines with DEM
// heights; the Shenandoah's South Fork route runs north to Front Royal). Speed across the channel: a parabola, full in
// the middle, ~25 % at the edge of the water.
//
// Cheap: one InstancedMesh (one draw call, ~200 quads), only within ~120 m of the boat, nearest-point lookups staggered
// (each floater refreshes its flow every 0.3 s), a 32x32 generated alpha texture (no image file).
import * as THREE from 'three';

const N = 240;
const RADIUS = 120;                  // m of river around the boat that carries floaters
const REFRESH = 0.3;                 // s between flow lookups per floater
// kind: share, colours, width (m), length (m, base; foam lines stretch with the current), life (s)
// Foam is tinted toward the river colour (sunlit scum, not paint-white) so it reads as something on the water.
const KINDS = [
  { share: 0.4, colors: [0x7fa3ae, 0x8aacb4, 0x759aa6], w: 0.28, l: 4, stretch: 6, life: [14, 26], spin: 0, lanes: true },     // foam line
  { share: 0.35, colors: [0x9fb9bd, 0xa9c0c0, 0x93b0b6], w: 0.45, l: 0.6, stretch: 0.3, life: [10, 20], spin: 0.05, lanes: true }, // foam fleck
  { share: 0.2, colors: [0x8a5a2b, 0xb07a2a, 0x9c3d1f, 0x75702f, 0xa8892f], w: 0.32, l: 0.45, stretch: 0, life: [20, 40], spin: 0.35 }, // leaf
  { share: 0.05, colors: [0x4f3d2a, 0x5e4a33], w: 0.09, l: 1.4, stretch: 0, life: [25, 45], spin: 0.08 },           // stick
];
// Foam collects in lines where the surface water converges (behind snags, along the seams of the main current), so
// most foam floats in a few lanes across the channel (fractions of the half width) rather than evenly.
const LANES = [-0.62, -0.28, 0.08, 0.41, 0.7];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// soft-edged ellipse alpha, white
function blobTexture() {
  const S = 32, d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = (x + 0.5) / S * 2 - 1, v = (y + 0.5) / S * 2 - 1;
    const r = Math.hypot(u, v);
    const a = clamp((1 - r) / 0.45, 0, 1);
    const k = (y * S + x) * 4;
    d[k] = d[k + 1] = d[k + 2] = 255; d[k + 3] = Math.round(255 * a * a * (3 - 2 * a));
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

// +1 if the river runs the way the route is drawn (first point higher), -1 if against it
export function flowSign(route) {
  if (!route?.n) return 1;
  return route.h[0] >= route.h[route.n - 1] ? 1 : -1;
}
// current speed at a lateral offset d (m) from the centreline of a river half-width hw: full mid-channel, ~25 % at the edge
export function currentAt(base, d, hw) {
  const x = clamp(Math.abs(d) / Math.max(1, hw), 0, 1);
  return base * (1 - 0.75 * x * x);
}

export class RiverDrift {
  constructor() {
    this.geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);   // flat, its length along z
    this.tex = blobTexture();
    this.mat = new THREE.MeshStandardMaterial({   // lit, so it dims at night with the water
      map: this.tex, roughness: 0.9, metalness: 0, transparent: true, opacity: 0.7, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -24 });
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, N);
    this.mesh.name = 'river-drift';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false; this.mesh.receiveShadow = true;   // floating debris: flat on the water, no meaningful cast
    this.mesh.renderOrder = 3;                   // after the water ribbon and the river polygons
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.f = Array.from({ length: N }, () => ({ live: false }));
    const col = new THREE.Color();
    this.kindOf = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      let r = ((i * 0.6180339887) % 1), k = 0;
      while (k < KINDS.length - 1 && r > KINDS[k].share) { r -= KINDS[k].share; k++; }
      this.kindOf[i] = k;
      const cs = KINDS[k].colors;
      this.mesh.setColorAt(i, col.setHex(cs[i % cs.length]));
    }
    this.mesh.instanceColor.needsUpdate = true;
    this.m = new THREE.Matrix4(); this.sv = new THREE.Vector3();
    this.t = 0; this.route = null; this.sign = 1;
  }

  get object() { return this.mesh; }

  // place floater i somewhere on the river within RADIUS of (e, n), the boat's route position s0
  seed(i, route, s0, around) {
    const f = this.f[i], k = KINDS[this.kindOf[i]];
    const s = s0 + (Math.random() * 2 - 1) * RADIUS * (around ? 1 : 0.95);
    const a = route.at(s);
    if (!a.hw) { f.live = false; return; }
    const room = Math.max(0, a.hw - 2.5);
    let lat = (Math.random() * 2 - 1) * room;
    if (k.lanes && Math.random() < 0.7) {
      const g = (Math.random() + Math.random() + Math.random() - 1.5) * 2.2;   // ~gaussian, a couple of metres
      lat = clamp(LANES[i % LANES.length] * a.hw + g, -room, room);
    }
    f.e = a.e - a.ty * lat; f.n = a.n + a.tx * lat;
    f.hint = a.i; f.refresh = Math.random() * REFRESH;
    f.age = around ? Math.random() * k.life[0] : 0;
    f.life = k.life[0] + Math.random() * (k.life[1] - k.life[0]);
    f.rot = Math.random() * Math.PI * 2; f.spin = (Math.random() * 2 - 1) * k.spin;
    f.phase = Math.random() * 6.28;
    f.live = true;
    this.look(f, route);
  }

  // flow and water height where floater f is now; false if it has reached the bank
  look(f, route) {
    const q = route.nearest(f.e, f.n, f.hint, 25);
    if (q.d === Infinity) return false;
    f.hint = q.i;
    const a = route.at(q.s);
    const sp = currentAt(this.base, q.d, a.hw) * this.sign;
    f.ve = a.tx * sp; f.vn = a.ty * sp; f.speed = Math.abs(sp);
    f.h = q.h; f.s = q.s;
    return q.d < Math.max(1, a.hw - 1.2);
  }

  // boat: { route, e, n, mile (route s), current (m/s mid-channel), lift (m the drawn water stands over the ribbon) }
  update(dt, boat, visible = true) {
    this.mesh.visible = visible && !!boat.route?.n;
    if (!this.mesh.visible) return;
    const route = boat.route;
    if (route !== this.route) { this.route = route; this.sign = flowSign(route); for (const f of this.f) f.live = false; }
    this.base = boat.current;
    this.t += dt;
    const s0 = boat.mile ?? route.nearest(boat.e, boat.n).s;
    const lift = boat.lift || 0;
    const m = this.m, sv = this.sv;
    for (let i = 0; i < N; i++) {
      const f = this.f[i], k = KINDS[this.kindOf[i]];
      if (!f.live) this.seed(i, route, s0, true);
      if (!f.live) { m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, m); continue; }
      f.age += dt;
      f.e += f.ve * dt; f.n += f.vn * dt;
      f.rot += f.spin * dt;
      f.refresh -= dt;
      let ok = true;
      if (f.refresh <= 0) { f.refresh = REFRESH; ok = this.look(f, route); }
      const far = Math.hypot(f.e - boat.e, f.n - boat.n) > RADIUS * 1.25;
      if (!ok || far || f.age > f.life) { this.seed(i, route, s0, false); }
      // grow in and fade out by size, so nothing pops
      const g = clamp(Math.min(f.age / 2, (f.life - f.age) / 3), 0, 1);
      const L = (k.l + k.stretch * f.speed) * g, W = k.w * g;
      const heading = Math.atan2(f.ve, -f.vn) + (k.spin ? f.rot : 0);
      const y = f.h + 0.35 + lift + 0.04 + Math.sin(this.t * 1.3 + f.phase) * 0.02;
      m.makeRotationY(heading);
      m.scale(sv.set(W, 1, L));
      m.setPosition(f.e, y, -f.n);
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); this.tex.dispose(); }
}
