// Retroreflective road signs: sign faces (stop, yield, speed limit, crossing gate and crossbuck) brighten in the
// player car's headlights like real sheeting, strongest on high beam. A term added via onBeforeCompile to the shared
// sign materials (so it works with the instanced sign meshes); math in retromath.js (unit-tested). Reads the lamp
// pose and beam from headlights.js; uniforms are refreshed right before each render. By day uHLOn = 0 and the term
// adds exactly 0.
import * as THREE from 'three';
import { kit } from './objects.js';
import { RETRO_GLSL_PARS, RETRO_GLSL_APPLY } from './retromath.js';

// shared by every patched sign material
export const HL_UNIFORMS = {
  uHLOn: { value: 0 }, uHLHigh: { value: 0 },
  uHLPos: { value: new THREE.Vector3() }, uHLFwd: { value: new THREE.Vector3(0, 0, -1) },
  uHLRight: { value: new THREE.Vector3(1, 0, 0) }, uHLUp: { value: new THREE.Vector3(0, 1, 0) },
};

export function makeRetroreflective(mat) {
  if (!mat || mat.userData.retro) return;
  mat.userData.retro = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    Object.assign(sh.uniforms, HL_UNIFORMS);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + RETRO_GLSL_PARS)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + RETRO_GLSL_APPLY);
  };
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => prevKey() + '|retro-signs';
  mat.needsUpdate = true;
}

export class RetroSigns {
  constructor(app) { this.app = app; this.nSpd = -1; this.enabled = true; }

  // patch the kit's sign materials (speed-limit materials are made lazily, one per value)
  patch() {
    const k = kit();
    if (k.spd.size === this.nSpd) return;
    this.nSpd = k.spd.size;
    for (const m of [k.mat.stop, k.mat.yield, k.mat.gate, k.mat.white, ...k.spd.values()]) makeRetroreflective(m);
  }

  // before each render
  update() {
    this.patch();
    const hl = this.app.headlights;
    const on = !!hl?.beamOn && this.enabled;
    HL_UNIFORMS.uHLOn.value = on ? 1 : 0;
    if (!on) return;
    HL_UNIFORMS.uHLHigh.value = hl.high ? 1 : 0;
    HL_UNIFORMS.uHLPos.value.copy(hl.lamp.pos);
    HL_UNIFORMS.uHLFwd.value.copy(hl.lamp.fwd);
    HL_UNIFORMS.uHLRight.value.copy(hl.lamp.right);
    HL_UNIFORMS.uHLUp.value.copy(hl.lamp.up);
  }
}
