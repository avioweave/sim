// Highway-rail grade crossing gear (MUTCD 11th edition, Part 8): a crossbuck (R15-1, two 48 x 9 in blades at 90
// degrees) with a number-of-tracks plaque, a pair of 12 in flashing lights 30 in apart, back to back, at 8-9 ft, a
// bell, and a gate arm with vertical red and white stripes at 16 in, three red lights (tip steady, the others flashing
// with the flashers) and a counterweight, on the right-hand side of each road approach.
// Placement: the track runs along z at x = 0 (y = 0 = top of rail, the road crown); the road crosses along x.
import * as THREE from 'three';
import { CROSSING, TRACK, FT, IN } from './constants.js';
import { Parts, lambert, basic } from './kit.js';
import { blankImage, fillRect, drawText, makeTexture, cachedTexture, glowImage } from './texture.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function crossbuckTexture(tracks) {
  return cachedTexture('crossbuck:' + tracks, () => {
    const img = blankImage(256, 64, [244, 244, 238, 255]);
    fillRect(img, 0, 0, 256, 4, [20, 20, 20, 255]); fillRect(img, 0, 60, 256, 4, [20, 20, 20, 255]);
    drawText(img, 'RAILROAD', 10, 18, 3, [20, 20, 20, 255]);
    drawText(img, 'CROSSING', 136, 18, 3, [20, 20, 20, 255]);
    return img;
  });
}
function plaqueTexture(tracks) {
  return cachedTexture('tracks:' + tracks, () => {
    const img = blankImage(128, 48, [244, 244, 238, 255]);
    drawText(img, `${tracks} TRACKS`, 8, 14, 2, [20, 20, 20, 255]);
    return img;
  });
}
function gateTexture() {
  return cachedTexture('gatearm', () => {
    // one texture repeat = 2 x 16 in stripes
    const img = blankImage(64, 8, [244, 244, 238, 255]);
    fillRect(img, 32, 0, 32, 8, [200, 24, 30, 255]);
    return img;
  });
}

/**
 * @param opts.gates true (default) | false; opts.lights true | false; opts.tracks number of tracks (plaque when > 1)
 * @param opts.roadWidth curb to curb (default 7.3 m, two 12 ft lanes); opts.angle road skew (radians)
 * @param opts.clearance distance from the track centerline to the devices (default 4.6 m = 15 ft)
 * @param opts.trackSpacing spacing of multiple tracks toward -z... (devices sit outside all tracks)
 */
export function createCrossing(opts = {}) {
  const gates = opts.gates !== false, lights = opts.lights !== false || gates;
  const tracks = Math.max(1, opts.tracks || 1);
  const rw = opts.roadWidth || 24 * FT;
  const trackSpread = (tracks - 1) * (opts.trackSpacing || TRACK.trackCenters);
  const clearance = (opts.clearance || 15 * FT) + trackSpread / 2;
  const group = new THREE.Group();
  group.name = 'crossing';
  const C = CROSSING;
  const devices = [];
  const flashers = [];    // { mesh, glow, side: 0 | 1 }
  const gateArms = [];
  const glowTex = cachedTexture('glow', () => glowImage(64));
  const redOn = basic(0xff2a1a, { toneMapped: false }), redOff = basic(0x2c0b08);
  const glowM = new THREE.MeshBasicMaterial({ map: glowTex, color: 0xff3a1a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
  const lensG = new THREE.CircleGeometry(C.flasher.lens / 2, 18);
  const hoodG = new THREE.CylinderGeometry(C.flasher.lens / 2 + 0.03, C.flasher.lens / 2 + 0.03, 0.25, 16, 1, true, -Math.PI * 0.85, Math.PI * 1.7);
  hoodG.rotateX(Math.PI / 2); hoodG.translate(0, 0, 0.125);
  const glowG = new THREE.PlaneGeometry(1, 1);
  const armLen = Math.max(3, rw / 2 + 0.3);
  // one device per road approach: traffic from +x stops on the -z side (keeps right), from -x on the +z side
  for (const side of [1, -1]) {
    const dev = new THREE.Group();
    dev.name = 'crossing-device';
    const dx = side * clearance, dz = -side * (rw / 2 + 2 * FT);
    dev.position.set(dx, 0, dz);
    dev.rotation.y = side * Math.PI / 2;     // local +z faces the approaching traffic, local -x points into the road
    group.add(dev);
    const P = new Parts();
    P.box('conc', 0.9, 0.5, 0.9, 0, -0.2, 0);
    const mastH = 4.6;
    P.cyl('mast', 0.07, 0.07, mastH, 0, mastH / 2, 0, 0, 0, 0, 10);
    // crossbuck blades at +-45 degrees (90 between them), the plaque under them
    const cbY = mastH - 0.55;
    const cbm = lambert(0xffffff, { map: crossbuckTexture(tracks), side: THREE.DoubleSide });
    for (const a of [Math.PI / 4, -Math.PI / 4]) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(C.crossbuck.blade[0], C.crossbuck.blade[1]), cbm);
      b.position.set(0, cbY, 0.09 + (a > 0 ? 0.005 : 0)); b.rotation.z = a; dev.add(b);
    }
    if (tracks > 1) {
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(27 * IN, 9 * IN), lambert(0xffffff, { map: plaqueTexture(tracks), side: THREE.DoubleSide }));
      pl.position.set(0, cbY - 0.75, 0.09); dev.add(pl);
    }
    if (lights) {
      const fy = C.flasher.height;
      P.box('mast', C.flasher.spacing + 0.5, 0.08, 0.08, 0, fy, 0.02);                   // crossarm
      for (const face of [1, -1]) for (const [k, fx] of [[0, -C.flasher.spacing / 2], [1, C.flasher.spacing / 2]]) {
        P.cyl('back', 0.33, 0.33, 0.03, fx, fy, face * 0.08, Math.PI / 2, 0, 0, 20);     // black backgrounds
        const lens = new THREE.Mesh(lensG, redOff); lens.position.set(fx, fy, face * 0.1); lens.rotation.y = face > 0 ? 0 : Math.PI;
        const hood = new THREE.Mesh(hoodG, lambert(0x111213)); hood.position.copy(lens.position); hood.rotation.y = lens.rotation.y;
        const glow = new THREE.Mesh(glowG, glowM); glow.position.set(fx, fy, face * 0.16); glow.scale.setScalar(1.3); glow.visible = false; glow.renderOrder = 5;
        dev.add(lens, hood, glow);
        // the light seen from the approaching driver's left is "left" (k = 0) on the front face
        flashers.push({ mesh: lens, glow, side: face > 0 ? k : 1 - k });
      }
      if (opts.bell !== false) P.cyl('bell', 0.14, 0.18, 0.2, 0, mastH + 0.12, 0, 0, 0, 0, 12);
    }
    if (gates) {
      P.box('case', 0.4, 0.9, 0.35, -0.3, 0.75, 0.05);                                 // gate mechanism
      const pivot = new THREE.Group();
      pivot.position.set(-0.35, C.gate.height, 0.3);
      dev.add(pivot);
      // arm along local -x (into the road: device local x points... see rotation) built along +x then turned
      const arm = new THREE.Group();
      pivot.add(arm);
      const gt = gateTexture();
      const armTex = gt.clone(); armTex.needsUpdate = true; armTex.repeat.set(armLen / (2 * C.gate.stripe), 1);
      armTex.wrapS = THREE.RepeatWrapping;
      const armM = lambert(0xffffff, { map: armTex });
      const bar = new THREE.Mesh(new THREE.BoxGeometry(armLen, 0.1, 0.08), armM);
      bar.position.x = -armLen / 2 - 0.2; arm.add(bar);
      const cw = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.25, 0.12), lambert(0x2a2b2d)); cw.position.x = 0.6; arm.add(cw);
      for (const [i, f] of [[0, 0.98], [1, 0.62], [2, 0.3]]) {
        const lx = -0.2 - armLen * f;
        const lmp = new THREE.Mesh(new THREE.CircleGeometry(C.gate.lightDia / 2 + 0.02, 12), redOff); lmp.position.set(lx, 0.1, 0.05); arm.add(lmp);
        const back = lmp.clone(); back.rotation.y = Math.PI; back.position.z = -0.05; arm.add(back);
        const glow = new THREE.Mesh(glowG, glowM); glow.position.set(lx, 0.1, 0.1); glow.scale.setScalar(0.5); glow.visible = false; arm.add(glow);
        const lens = [lmp, back];
        flashers.push({ mesh: lmp, glow, side: i === 0 ? 'steady' : i - 1, extra: back });
        void lens;
      }
      gateArms.push({ pivot, arm });
    }
    const mats = { conc: lambert(0x9f9b92), mast: lambert(0xb8bcc0), back: lambert(0x0e0f10), bell: lambert(0x1c1d1f), case: lambert(0x9ca1a6) };
    dev.add(P.meshes(mats, 'device'));
    devices.push(dev);
  }
  const X = {
    group, devices, gates: gateArms, flashers,
    state: 'idle', gateAngle: 1, active: false, warning: 0,
    onGateDown: null, onGateUp: null,
    /** start (true) or stop (false) the warning: flashers, then gates after 3 s; gates rise when released */
    setActive(on) {
      on = !!on;
      if (on === this.active) return this;
      this.active = on;
      if (on) { this.state = 'warning'; this.warning = 0; }
      else if (this.state !== 'idle') this.state = gates ? 'rising' : 'idle';
      return this;
    },
    /** advance timers (dt seconds) and blink at clock t (seconds) */
    update(dt, t = 0) {
      if (this.state === 'warning') {
        this.warning += dt;
        if (gates && this.warning >= C.gate.delay) {
          this.gateAngle = clamp(this.gateAngle - dt / C.gate.lowerTime, 0, 1);
          if (this.gateAngle === 0) { this.state = 'down'; this.onGateDown?.(); }
        }
      } else if (this.state === 'rising') {
        this.gateAngle = clamp(this.gateAngle + dt / (C.gate.riseTime * 0.7), 0, 1);
        if (this.gateAngle === 1) { this.state = 'idle'; this.onGateUp?.(); }
      }
      // arms: up = vertical (pivot +90 degrees), down = horizontal across the approach lanes
      for (const g of gateArms) g.arm.rotation.z = -this.gateAngle * (Math.PI / 2 - 0.05);
      const lit = this.state !== 'idle';
      const period = 60 / C.flasher.flashesPerMinute;          // each lamp flashes 45 times a minute, alternating
      const phase = Math.floor((t % period) / (period / 2));
      for (const f of flashers) {
        const on = lit && (f.side === 'steady' || f.side === phase);
        f.mesh.material = on ? redOn : redOff;
        if (f.extra) f.extra.material = f.mesh.material;
        f.glow.visible = on;
      }
      return this;
    },
  };
  X.update(0, 0);
  return X;
}
