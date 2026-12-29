// Player car headlights (low / high beam), tail and brake lights.
// - One SpotLight (no shadows) paints the road ahead at night: low beam wide and short, high beam narrow and long.
//   It is added once and only switched visible, so the light count (and every lit shader) changes only when the
//   lights first come on. Lamps come on by themselves at night and in fog or snow; the beam is drawn only at night.
// - U toggles high / low beam; a blue high-beam tell-tale (green low beam) shows in the speed box.
// - Taillights glow brighter at night and the brake lights light up when braking (FMVSS 108).
// - `lamp` (world position + car axes), `beamOn` and `high` are read by retro.js (reflective signs).
import * as THREE from 'three';
import { SPOT, BEAMS } from './beam.js';
import { LIGHTS as PLANE_LIGHTS } from './models/plane-v2.js';

export const HEADLIGHT_KEY = 'KeyU';

// SAE J2402 high-beam symbol (lamp with horizontal rays); low beam has the rays tipped down
function icon(high) {
  const rays = high ? 'M2 5h6M2 9h6M2 13h6M2 17h6' : 'M2 6l6 2M2 10l6 2M2 14l6 2M2 18l6 2';
  return `<svg viewBox="0 0 24 22" width="26" height="22" aria-hidden="true"><path d="${rays}" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M12 3c6 0 10 3.5 10 8s-4 8-10 8c-1.2 0-1.8-3.6-1.8-8S10.8 3 12 3z" fill="currentColor"/></svg>`;
}

const _lamp = new THREE.Vector3(0, 0.72, -2.3);   // between the two headlamps (car front is -z)
const _pl = new THREE.Vector3(), _pf = new THREE.Vector3();

export class Headlights {
  constructor(app) {
    this.app = app;
    this.high = localStorage.getItem('county-sim-highbeam') === '1';
    this.enabled = true;         // tests: false = beam off (frame-time "before")
    this.lampsOn = false; this.beamOn = false;
    this.spot = new THREE.SpotLight(0xfff1dc, 0, 80, 0.5, 0.6, 1);
    this.spot.name = 'car-headlights';
    this.spot.castShadow = false;
    this.spot.visible = false;
    app.scene.add(this.spot, this.spot.target);
    this.lamp = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };
    const box = document.getElementById('hudBL');
    this.ind = document.createElement('div');
    this.ind.id = 'beamInd';
    this.ind.style.cssText = 'display:none;position:absolute;right:10px;top:8px;line-height:0';
    box?.appendChild(this.ind);
    this.indState = '';
  }

  toggleHigh() {
    this.high = !this.high;
    localStorage.setItem('county-sim-highbeam', this.high ? '1' : '0');
    return this.high;
  }

  // per simulation step, after the camera and vehicle poses are set
  update() {
    const app = this.app, v = app.vehicle;
    const car = v && v.kind === 'car' && app.mode !== 'free' ? v : null;
    if (car && app.input.pressed(HEADLIGHT_KEY)) {
      this.toggleHigh();
      car.message = this.high ? 'High beams' : 'Low beams'; car.msgT = 1.5;
    }
    const w = app.weather;
    this.lampsOn = !!car && (!!app.night || (w?.fog || 0) > 0 || (w?.state || 0) > 0);
    this.beamOn = !!car && !!app.night && this.enabled;
    if (car?.lampMats) {
      const { head, tail } = car.lampMats;
      head.emissive.setHex(this.lampsOn ? 0xfff0c8 : 0x665a30);
      tail.emissive.setHex(car.braking ? 0xff2414 : this.lampsOn ? (app.night ? 0xa00000 : 0x700000) : 0x400000);
    }
    this.spot.visible = this.beamOn;
    if (this.beamOn) {
      const s = SPOT[this.high ? 'high' : 'low'];
      car.obj.updateMatrixWorld();
      const mw = car.obj.matrixWorld;
      const L = this.lamp;
      const pos = L.pos.copy(_lamp).applyMatrix4(mw);
      const fwd = L.fwd.set(0, 0, -1).transformDirection(mw);
      L.right.set(1, 0, 0).transformDirection(mw);
      const up = L.up.set(0, 1, 0).transformDirection(mw);
      Object.assign(this.spot, { intensity: s.intensity, distance: s.distance, angle: s.angle, penumbra: s.penumbra, decay: s.decay });
      this.spot.position.copy(pos);
      this.spot.target.position.copy(pos).addScaledVector(fwd, 50).addScaledVector(up, -50 * Math.tan(s.aimDown));
      this.spot.target.updateMatrixWorld();
    }
    // airplane (v2 model): the landing light in the left wing leading edge paints the runway at night with the same
    // spot (no extra light), aimed along the fuselage a little down; off above ~150 m (it would light nothing)
    const plane = v && v.kind === 'plane' && v.model && app.mode === 'drive' && !!app.night && this.enabled ? v : null;
    this.planeBeam = !!plane && (plane.agl?.() ?? 0) < 150;
    if (this.planeBeam) {
      plane.obj.updateMatrixWorld();
      const mw = plane.obj.matrixWorld;
      const pos = _pl.set(...PLANE_LIGHTS.landing).applyMatrix4(mw);
      const fwd = _pf.set(0, -0.07, -1).normalize().transformDirection(mw);
      Object.assign(this.spot, { intensity: 26000, distance: 320, angle: 0.3, penumbra: 0.8, decay: 2 });
      this.spot.position.copy(pos);
      this.spot.target.position.copy(pos).addScaledVector(fwd, 60);
      this.spot.target.updateMatrixWorld();
      this.spot.visible = true;
    }
    const st = !this.lampsOn ? '' : this.high ? 'high' : 'low';
    if (st !== this.indState) {
      this.indState = st;
      this.ind.style.display = st ? 'block' : 'none';
      this.ind.style.color = st === 'high' ? '#2f7bff' : '#35d06a';
      this.ind.title = st === 'high' ? 'High beams on (U)' : 'Low beams on (U for high beams)';
      if (st) this.ind.innerHTML = icon(st === 'high');
    }
  }

  // test/debug summary
  status() {
    return { lampsOn: this.lampsOn, beamOn: this.beamOn, high: this.high, beam: BEAMS[this.high ? 'high' : 'low'].label,
      spot: { visible: this.spot.visible, intensity: this.spot.intensity, distance: this.spot.distance }, indicator: this.indState, planeBeam: !!this.planeBeam };
  }
}
