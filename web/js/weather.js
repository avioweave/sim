// Weather (shared by every mode): snow. Three states: 0 off, 1 falling snow, 2 falling snow + snow cover.
//  - Falling snow: one fixed-size Points buffer in a box that follows the camera (never world-wide). Flakes are
//    world-space, so moving vehicles stream through them with their airspeed; a light wind drifts them; they fade
//    with distance. Density light/heavy only changes the draw range (no reallocation, so toggling never leaks).
//  - Snow cover: whitens up-facing surfaces (terrain, roofs, tree tops) with a slope-based tint injected into the
//    existing Lambert materials (one shared uniform); roads and water use other materials and stay dark ("plowed").
// Global flag for other layers (e.g. a winter trees season): window.weather.snowCover, plus a 'weather-change' event.
// Fog: 0 off, 1 light, 2 thick. Exponential HEIGHT fog (denser in the river valleys and low ground, thinning with
// altitude, so a climbing aircraft rises out of the layer and looks down on the town through a thin veil) plus a
// distant horizon haze. It replaces three.js's FOG_EXP2 shader chunk, so every built-in material gets it for free;
// switching the scene to FogExp2 turns it on, back to the linear Fog turns it off.
// Controls: K cycles off / snow / snow + ground, J cycles fog off / light / thick (also Snow and Fog buttons);
// URL ?snow=0|1|2&fog=0|1|2; remembered in localStorage ('county-sim-weather').
import * as THREE from 'three';

const MAX = 9000;
const DENSITY = { light: 3500, heavy: 9000 };
const BOX = 110;                       // half-size of the flake box around the camera (m)
export const snowU = { value: 0 };     // 0..1 snow cover amount, shared by all patched materials
export const FOG_FLOOR = 175;          // valley-floor altitude the fog layer is anchored to (m; South Fork ~150-170 m)
export const FOG_SCALE = 45;           // scale height (m): density falls by e every 45 m of altitude
const FOG_DENSITY = [0, 0.0035, 0.009];
const FOG_BANK_COLOR = new THREE.Color(0x6a7590);   // pale blue-gray glow of a fog bank lit by the airport and town

// height fog: integral of density d(y) = fogDensity * exp(-(y - FLOOR) / SCALE) along the view ray (closed form)
THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying float vFogDepth;\n varying vec3 vFogWorld;\n#endif';
THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // world position from the view-space one (rotation^T, camera offset): works for every material, sprites included
  vFogWorld = cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz;
#endif`;
THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorld;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif`;
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  #ifdef FOG_EXP2
    vec3 fRd = vFogWorld - cameraPosition;
    float fDist = length(fRd);
    float fB = 1.0 / ${FOG_SCALE.toFixed(1)};
    float fH0 = max(cameraPosition.y - ${FOG_FLOOR.toFixed(1)}, -40.0);
    float fH1 = max(vFogWorld.y - ${FOG_FLOOR.toFixed(1)}, -40.0);
    float fDy = fH1 - fH0;
    float fK = abs(fDy) < 0.05 ? fDist * exp(-fB * fH0) : fDist * (exp(-fB * fH0) - exp(-fB * fH1)) / (fB * fDy);
    float fogFactor = 1.0 - exp(-fogDensity * fK);
    fogFactor = max(fogFactor, 1.0 - exp(-fDist * fDist * 6e-10 * (1.0 + fogDensity * 300.0)));
  #else
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, clamp(fogFactor, 0.0, 1.0));
#endif`;

function flakeTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.5, 'rgba(255,255,255,0.6)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

// add the snow-cover tint to a Lambert material (keeps any existing onBeforeCompile, e.g. lit windows on buildings)
export function patchSnowMaterial(mat) {
  if (!mat || mat.userData.snowPatched || !(mat.isMeshLambertMaterial || mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return;
  mat.userData.snowPatched = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r);
    sh.uniforms.uSnow = snowU;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSnow;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (uSnow > 0.0) {
          vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float sAmt = smoothstep(0.55, 0.88, dot(normalize(normal), upV)) * uSnow;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.98), sAmt * 0.85);
        }`);
  };
  const key = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => 'snow1|' + (key ? key() : '');
  mat.needsUpdate = true;
}

export class Weather {
  // onFogOff: called when fog turns off so the app can restore its own sky/fog colours
  constructor(scene, { onFogOff, isNight } = {}) {
    this.scene = scene;
    this.onFogOff = onFogOff; this.isNight = isNight || (() => false);
    const saved = this.saved = JSON.parse(localStorage.getItem('county-sim-weather') || '{}');
    this.state = saved.state ?? 0;
    this.fog = saved.fog ?? 0;
    this.density = saved.density || 'light';
    this.boost = 1;     // a mode can thicken the fog for a while (Santa: a fog bank over the airport at the start)
    const q = (location.search + location.hash).match(/[?&#]snow=([012])/);
    if (q) this.state = +q[1];
    const qf = (location.search + location.hash).match(/[?&#]fog=([012])/);
    if (qf) this.fog = +qf[1];
    this.urlSnow = !!q; this.urlFog = !!qf;
    this.fogExp = new THREE.FogExp2(0x232c44, 0);
    this.wind = new THREE.Vector3(1.2, 0, 0.5);
    const p = new Float32Array(MAX * 3);
    for (let i = 0; i < MAX; i++) { p[i * 3] = (Math.random() - 0.5) * 2 * BOX; p[i * 3 + 1] = (Math.random() - 0.5) * BOX; p[i * 3 + 2] = (Math.random() - 0.5) * 2 * BOX; }
    this.seed = new Float32Array(MAX); for (let i = 0; i < MAX; i++) this.seed[i] = Math.random() * 100;
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.mat = new THREE.PointsMaterial({ size: 0.32, map: flakeTexture(), color: 0xf2f6ff, transparent: true, depthWrite: false, fog: false, sizeAttenuation: true });
    this.mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vFade;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvFade = 1.0 - smoothstep(35.0, 105.0, -mvPosition.z);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade;')
        .replace('#include <premultiplied_alpha_fragment>', '#include <premultiplied_alpha_fragment>\ngl_FragColor.a *= vFade;');
    };
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    this.t = 0;
    this.patchT = 0;
    window.weather = this.api();
    this.apply(false);
  }

  api() {
    const w = this;
    return {
      get state() { return w.state; }, get snowing() { return w.state >= 1; }, get snowCover() { return w.state >= 2; },
      get density() { return w.density; }, get flakes() { return w.state >= 1 ? DENSITY[w.density] : 0; },
      get fog() { return w.fog; },
      set: (s) => w.set(s), setBoost: (b) => w.setBoost(b), get boost() { return w.boost; }, cycle: () => w.cycle(), setDensity: (d) => w.setDensity(d), setFog: (f) => w.setFog(f), cycleFog: () => w.setFog(w.fog + 1),
    };
  }

  set(s, save = true) { this.state = ((s % 3) + 3) % 3; this.apply(save); return this.state; }
  cycle() { return this.set(this.state + 1); }
  setFog(f, save = true) { this.fog = ((f % 3) + 3) % 3; this.apply(save); return this.fog; }
  // a mode's own defaults (Santa: snow + light fog) without overwriting the user's remembered choice
  modeDefaults(snow, fog) { if (!this.urlSnow) this.state = snow; if (!this.urlFog) this.fog = fog; this.apply(false); }
  restoreSaved() { const s = this.saved; if (!this.urlSnow) this.state = s.state ?? 0; if (!this.urlFog) this.fog = s.fog ?? 0; this.apply(false); }

  // the boosted fog bank is also paler (town light scattering in it), so it reads as fog at night, not as black
  setBoost(b) {
    this.boost = Math.max(0, b);
    if (this.scene.fog === this.fogExp) this.fogExp.density = FOG_DENSITY[this.fog] * this.boost;
  }

  setDensity(d) { if (DENSITY[d]) { this.density = d; this.apply(true); } return this.density; }

  apply(save) {
    this.points.visible = this.state >= 1;
    this.geo.setDrawRange(0, DENSITY[this.density]);
    snowU.value = this.state >= 2 ? 1 : 0;
    if (save) { this.saved = { state: this.state, fog: this.fog, density: this.density }; localStorage.setItem('county-sim-weather', JSON.stringify(this.saved)); }
    const b = document.getElementById('bSnow');
    if (b) { b.textContent = ['Snow: off', 'Snow', 'Snow + ground'][this.state]; b.classList.toggle('on', this.state > 0); }
    const bf = document.getElementById('bFog');
    if (bf) { bf.textContent = ['Fog: off', 'Fog', 'Thick fog'][this.fog]; bf.classList.toggle('on', this.fog > 0); }
    // fog: swap the scene fog object (keeps the linear Fog to restore)
    const sc = this.scene;
    if (this.fog > 0) {
      if (sc.fog && !sc.fog.isFogExp2) this.linearFog = sc.fog;
      this.fogExp.density = FOG_DENSITY[this.fog] * this.boost;
      sc.fog = this.fogExp;
    } else if (sc.fog === this.fogExp && this.linearFog) { sc.fog = this.linearFog; this.onFogOff?.(); }
    dispatchEvent(new CustomEvent('weather-change', { detail: { state: this.state, snowCover: this.state >= 2, density: this.density, fog: this.fog } }));
  }

  // per frame: flakes fall, drift, and wrap in a box around the camera; snow-cover patches new tile materials
  step(dt, camera, roots = [], sky = null) {
    this.t += dt;
    if (this.fog > 0) {
      // a soft blue-grey at night (moonlit fog), pale grey by day; the sky horizon blends into it
      const col = this.isNight() ? 0x28324c : 0xc4ccd6;
      this.fogExp.color.setHex(col);
      if (this.boost > 1 && this.isNight()) this.fogExp.color.lerp(FOG_BANK_COLOR, Math.min(1, (this.boost - 1) / 3) * 0.85);
      if (sky) sky.uniforms.horizon.value.lerp(this.fogExp.color, 0.08);
    }
    if (this.state >= 2 && (this.patchT -= dt) <= 0) {
      this.patchT = 0.5;
      for (const r of roots) r?.traverse?.((o) => { if (o.isMesh && !o.isSprite) patchSnowMaterial(o.material); });
    }
    if (this.state < 1) return;
    const a = this.geo.attributes.position, p = a.array, c = camera.position, n = DENSITY[this.density];
    const wx = this.wind.x * dt, wz = this.wind.z * dt, fall = 1.4 * dt;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      const s = this.seed[i];
      p[k] += wx + Math.sin(this.t * 0.9 + s) * 0.35 * dt;
      p[k + 1] -= fall * (0.7 + (s % 1) * 0.6);
      p[k + 2] += wz + Math.cos(this.t * 0.7 + s) * 0.35 * dt;
      const dx = p[k] - c.x, dy = p[k + 1] - c.y, dz = p[k + 2] - c.z;
      if (dx > BOX) p[k] -= 2 * BOX; else if (dx < -BOX) p[k] += 2 * BOX;
      if (dz > BOX) p[k + 2] -= 2 * BOX; else if (dz < -BOX) p[k + 2] += 2 * BOX;
      if (dy < -BOX / 2) p[k + 1] += BOX; else if (dy > BOX / 2) p[k + 1] -= BOX;
    }
    a.needsUpdate = true;
  }
}
