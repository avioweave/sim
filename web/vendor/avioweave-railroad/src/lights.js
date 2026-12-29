// Lamp sprites that stay visible far away, as real lamps do (locomotive headlight and ditch lights, end-of-train
// marker, caboose markers). Ported from AvioWeave Sim's rail lights; the glow texture is drawn in pure JS.
import * as THREE from 'three';
import { cachedTexture, glowImage } from './texture.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const DEG = Math.PI / 180;

export function glowTexture() { return cachedTexture('glow', () => glowImage(64)); }

// Flash patterns (seconds). Rail ditch lights alternate about once per second when flashing (49 CFR 229.125);
// crossing flashers alternate 35-65 times a minute (MUTCD 8D.02); end-of-train markers blink about once a second.
export const LIGHT_PATTERNS = {
  steady: () => 1,
  off: () => 0,
  alt1: (t, ph = 0) => (Math.floor((t + ph) * 2) % 2 === 0 ? 1 : 0),
  alt2: (t, ph = 0) => (Math.floor((t + ph) * 2) % 2 === 1 ? 1 : 0),
  eot: (t, ph = 0) => ((((t + ph) % 1.5) + 1.5) % 1.5 < 0.2 ? 1 : 0),
  beacon: (t, ph = 0) => { const c = Math.max(0, Math.cos(2 * Math.PI * 0.75 * (t + ph))); const c2 = c * c; return c2 * c2 * c2; },
};

export class LightRig {
  constructor(parent) { this.parent = parent; this.lights = []; this.enabled = true; }
  /** o: pos [x, y, z], color, size (m), minPx, pattern (name or (t) => 0..1), phase, sector [deg0, deg1], cone { dir, deg } */
  add(name, o) {
    const m = new THREE.SpriteMaterial({ map: glowTexture(), color: new THREE.Color(o.color ?? 0xffffff), blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false, fog: false, toneMapped: false });
    const s = new THREE.Sprite(m);
    s.position.set(...o.pos);
    s.renderOrder = 5;
    s.name = 'lamp:' + name;
    this.parent.add(s);
    const L = { name, sprite: s, size: o.size ?? 0.35, minPx: o.minPx ?? 4, pattern: o.pattern || 'steady', phase: o.phase || 0,
      sector: o.sector || null, on: o.on !== false, gain: o.gain ?? 1, flashSize: o.flashSize ?? 1, cone: o.cone || null };
    this.lights.push(L);
    return L;
  }
  get(name) { return this.lights.find((l) => l.name === name); }
  set(name, on) { for (const l of this.lights) if (l.name === name || l.name.startsWith(name + ':')) l.on = on; }
  update(t, camera, viewH = globalThis.innerHeight || 800) {
    const cam = camera.position;
    const pxAngle = ((camera.fov || 60) * DEG) / Math.max(200, viewH);
    const wp = new THREE.Vector3(), lp = new THREE.Vector3();
    this.parent.updateMatrixWorld();
    const inv = new THREE.Matrix4().copy(this.parent.matrixWorld).invert();
    const camLocal = cam.clone().applyMatrix4(inv);
    for (const L of this.lights) {
      const s = L.sprite;
      let k = this.enabled && L.on ? (typeof L.pattern === 'function' ? L.pattern(t) : LIGHT_PATTERNS[L.pattern](t, L.phase)) : 0;
      if (k > 0 && L.sector) {
        lp.copy(camLocal).sub(s.position);
        const az = Math.atan2(lp.x, -lp.z) / DEG;
        const [a0, a1] = L.sector;
        const inside = a0 <= a1 ? az >= a0 && az <= a1 : az >= a0 || az <= a1;
        if (!inside) { const d = Math.min(Math.abs(wrap((az - a0) * DEG)), Math.abs(wrap((az - a1) * DEG))) / DEG; k *= clamp(1 - d / 4, 0, 1); }
      }
      if (k > 0 && L.cone) {
        lp.copy(camLocal).sub(s.position).normalize();
        const ax = new THREE.Vector3(...L.cone.dir).normalize();
        k *= clamp((lp.dot(ax) - Math.cos(L.cone.deg * DEG)) / (1 - Math.cos(L.cone.deg * DEG)), L.cone.min ?? 0.08, 1);
      }
      s.visible = k > 0.01;
      if (!s.visible) continue;
      s.getWorldPosition(wp);
      const dist = wp.distanceTo(cam);
      s.scale.setScalar(Math.max(L.size * (k > 0.99 ? L.flashSize : 1), L.minPx * pxAngle * dist * (0.5 + 0.5 * k)));
      s.material.opacity = clamp(k * L.gain, 0, 1);
    }
  }
  dispose() { for (const L of this.lights) { L.sprite.material.dispose(); this.parent.remove(L.sprite); } this.lights = []; }
}

/** Headlight + ditch lights on a locomotive built by createLocomotive (uses its userData.lamps). */
export function locomotiveLights(loco, opts = {}) {
  const rig = new LightRig(loco);
  const lp = loco.userData.lamps || {};
  if (lp.head) rig.add('head', { pos: lp.head, color: 0xfff4d6, size: 0.6, minPx: 7, cone: { dir: [0, 0, -1], deg: 18, min: 0.3 } });
  if (lp.ditchL) rig.add('ditch:l', { pos: lp.ditchL, color: 0xfff0c8, size: 0.45, minPx: 6, cone: { dir: [-0.12, 0, -1], deg: 22, min: 0.3 }, pattern: opts.ditch ? () => opts.ditch(0) : 'steady' });
  if (lp.ditchR) rig.add('ditch:r', { pos: lp.ditchR, color: 0xfff0c8, size: 0.45, minPx: 6, cone: { dir: [0.12, 0, -1], deg: 22, min: 0.3 }, pattern: opts.ditch ? () => opts.ditch(1) : 'steady' });
  return rig;
}

/** Flashing red end-of-train device on the last unit. */
export function endOfTrainLight(car) {
  const rig = new LightRig(car);
  rig.add('eot', { pos: [0.95, 1.9, (car.userData.len || 16) / 2 + 0.1], color: 0xff2010, size: 0.3, minPx: 5, pattern: 'eot' });
  return rig;
}
