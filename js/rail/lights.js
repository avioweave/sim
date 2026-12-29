// Light sprites for the rail network train (headlight, ditch lights, end-of-train marker). Copied from the activity
// scenes kit (feature/reel-activities web/js/activities/kit.js LightRig) so the rail network does not depend on it.
import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const DEG = Math.PI / 180;

let _glow = null;
export function glowTexture() {
  if (_glow) return _glow;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.18, 'rgba(255,255,255,0.95)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.28)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  _glow = new THREE.CanvasTexture(c);
  _glow.colorSpace = THREE.SRGBColorSpace;
  return _glow;
}

// Flash patterns (seconds). Aviation: anti-collision strobes 40-100 flashes/min (14 CFR 23.2530 / AC 20-30B); a
// common LED unit fires a double flash about once per second. Beacons rotate/pulse ~45 per minute. Rail ditch lights
// alternate about once per second when flashing. Crossing flashers alternate 35-65 per minute (MUTCD 8C.02).
export const PATTERN = {
  steady: () => 1,
  off: () => 0,
  strobe2: (t, ph = 0) => { const x = ((t + ph) % 1.1 + 1.1) % 1.1; return x < 0.05 || (x > 0.14 && x < 0.19) ? 1 : 0; },
  strobe1: (t, ph = 0) => { const x = ((t + ph) % 1.2 + 1.2) % 1.2; return x < 0.06 ? 1 : 0; },
  beacon: (t, ph = 0) => Math.pow(Math.max(0, Math.cos(2 * Math.PI * 0.75 * (t + ph))), 6),
  alt1: (t, ph = 0) => (Math.floor((t + ph) * 2) % 2 === 0 ? 1 : 0),
  alt2: (t, ph = 0) => (Math.floor((t + ph) * 2) % 2 === 1 ? 1 : 0),
};

// A set of light sprites attached to an object. Each light: local position, colour, core size (m), pattern, optional
// horizontal sector (degrees from the nose, + to the right) where it is visible, and a minimum on-screen size in
// pixels so it stays visible far away (as real lights do).
export class LightRig {
  constructor(parent) {
    this.parent = parent;
    this.lights = [];
    this.enabled = true;
  }
  add(name, o) {
    const m = new THREE.SpriteMaterial({ map: glowTexture(), color: new THREE.Color(o.color ?? 0xffffff), blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false, fog: false, toneMapped: false });
    const s = new THREE.Sprite(m);
    s.position.set(...o.pos);
    s.renderOrder = 5;
    this.parent.add(s);
    const L = { name, sprite: s, size: o.size ?? 0.35, minPx: o.minPx ?? 4, pattern: o.pattern || 'steady', phase: o.phase || 0,
      sector: o.sector || null, on: o.on !== false, gain: o.gain ?? 1, flashSize: o.flashSize ?? 1, cone: o.cone || null };
    this.lights.push(L);
    return L;
  }
  get(name) { return this.lights.find((l) => l.name === name); }
  set(name, on) { for (const l of this.lights) if (l.name === name || l.name.startsWith(name + ':')) l.on = on; }
  update(t, camera, viewH = innerHeight) {
    const cam = camera.position;
    const pxAngle = (camera.fov * DEG) / Math.max(200, viewH);
    const wp = new THREE.Vector3(), lp = new THREE.Vector3();
    this.parent.updateMatrixWorld();
    const inv = new THREE.Matrix4().copy(this.parent.matrixWorld).invert();
    const camLocal = cam.clone().applyMatrix4(inv);
    for (const L of this.lights) {
      const s = L.sprite;
      let k = this.enabled && L.on ? (typeof L.pattern === 'function' ? L.pattern(t) : PATTERN[L.pattern](t, L.phase)) : 0;
      if (k > 0 && L.sector) {
        lp.copy(camLocal).sub(s.position);
        const az = Math.atan2(lp.x, -lp.z) / DEG;
        const [a0, a1] = L.sector;
        const inside = a0 <= a1 ? az >= a0 && az <= a1 : az >= a0 || az <= a1;
        if (!inside) {
          const d = Math.min(Math.abs(wrap((az - a0) * DEG)), Math.abs(wrap((az - a1) * DEG))) / DEG;
          k *= clamp(1 - d / 4, 0, 1);    // ~4 degree cut-off blend
        }
      }
      if (k > 0 && L.cone) {      // forward-facing lamps (headlights, landing lights): brightest on axis
        lp.copy(camLocal).sub(s.position).normalize();
        const ax = new THREE.Vector3(...L.cone.dir).normalize();
        const c = lp.dot(ax);
        k *= clamp((c - Math.cos(L.cone.deg * DEG)) / (1 - Math.cos(L.cone.deg * DEG)), 0.08, 1);
      }
      s.visible = k > 0.01;
      if (!s.visible) continue;
      s.getWorldPosition(wp);
      const dist = wp.distanceTo(cam);
      const size = Math.max(L.size * (k > 0.99 ? L.flashSize : 1), L.minPx * pxAngle * dist * (0.5 + 0.5 * k));
      s.scale.setScalar(size);
      s.material.opacity = clamp(k * L.gain, 0, 1);
    }
  }
  dispose() { for (const L of this.lights) { L.sprite.material.dispose(); this.parent.remove(L.sprite); } this.lights = []; }
}

