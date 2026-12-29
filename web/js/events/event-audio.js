// Faint event sounds, all synthesized here (no recordings, so nothing to license): an event asks for a looping
// source at a spot, and its volume follows the camera's distance to that spot (silent past `range` metres).
// No AudioContext until the first user gesture (browser rule). Off switch: Events > "Event sounds", remembered in
// localStorage ('county-sim-event-sound'); ?eventsound=0 also mutes.
const KEY = 'county-sim-event-sound';

export class EventAudio {
  constructor() {
    this.ctx = null;
    this.sources = new Map();   // id -> { pos, range, gain, node, stop }
    this.enabled = localStorage.getItem(KEY) !== '0' && !/[?&]eventsound=0\b/.test(location.search);
    const go = () => { if (!this.ctx && this.enabled && this.sources.size) this.init(); };
    for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, go, { passive: true });
  }
  init() {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.5; this.master.connect(this.ctx.destination);
    for (const [id, s] of this.sources) if (!s.node) this.attach(id, s);
  }
  attach(id, s) {
    const out = this.ctx.createGain(); out.gain.value = 0; out.connect(this.master);
    s.node = out;
    s.stop = s.make(this.ctx, out) || (() => {});
  }
  // make(ctx, out) builds the sound into `out` and returns a stop function
  play(id, make, { pos, range = 60, gain = 0.15 } = {}) {
    if (this.sources.has(id)) return;
    const s = { make, pos, range, gain, node: null, stop: null };
    this.sources.set(id, s);
    if (this.ctx && this.enabled) this.attach(id, s);
  }
  stop(id) {
    const s = this.sources.get(id);
    if (!s) return;
    try { s.stop?.(); s.node?.disconnect(); } catch { /* already gone */ }
    this.sources.delete(id);
  }
  setEnabled(on) {
    this.enabled = !!on;
    localStorage.setItem(KEY, on ? '1' : '0');
    if (this.ctx) this.master.gain.value = on ? 0.5 : 0;
  }
  // per frame: volume from the camera's distance (camera position in world coords; pos = [e, y, n])
  update(cam) {
    if (!this.ctx) return;
    for (const s of this.sources.values()) {
      if (!s.node) continue;
      const d = Math.hypot(cam.x - s.pos[0], cam.y - s.pos[1], -cam.z - s.pos[2]);
      const f = Math.max(0, 1 - d / s.range);
      s.node.gain.setTargetAtTime(s.gain * f * f, this.ctx.currentTime, 0.2);
    }
  }
}

let shared = null;
export const eventAudio = () => (shared ||= new EventAudio());
