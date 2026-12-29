// Steamboat sounds, all synthesized here with Web Audio (no recordings, so no license gate): the engine-order telegraph
// gong and the engine room's answer, the ship's bell, the steam whistle, the engine's exhaust beat and the paddles
// slapping the water, and the safety valve lifting. The approach (struck bells as a few inharmonic partials with long
// decays, a whistle as a held chord of pipes plus a breath of noise) follows Kognabo's Calliope Run audio notes; the code
// is ours. The calliope has its own voice (calliope-audio.js).
//
// No AudioContext until the player has pressed a key (the first call after a user gesture creates it). Every method is
// a no-op without Web Audio (node tests, old browsers).

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Partials of a small brass gong (telegraph) and of a cast bronze ship's bell: [ratio to the strike note, level, decay s].
// Bell ratios after the usual minor-third bell profile (hum, prime, tierce, quint, nominal); values are rounded and ours.
const GONG = [[1, 1, 1.6], [2.32, 0.45, 0.9], [4.25, 0.22, 0.45], [6.63, 0.1, 0.25]];
const SHIP_BELL = [[0.5, 0.35, 4.5], [1, 1, 3.6], [1.19, 0.45, 2.6], [1.5, 0.3, 2.0], [2, 0.5, 1.6], [2.66, 0.18, 0.9], [3.0, 0.12, 0.7]];
// A three-chime packet whistle: three pipes in a minor triad, deep (Ohio River boats were known for low chime whistles).
const WHISTLE = [[196, 1], [233.1, 0.8], [293.7, 0.65]];

export class SteamboatSound {
  constructor() { this.ctx = null; this.dist = 40; this.lastExhaust = 0; this.lastBlade = 0; }

  // the context, created on first use (after a key press); null without Web Audio
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume?.(); return this.ctx; }
    try {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return null;
      const c = this.ctx = new AC();
      this.master = c.createGain(); this.master.gain.value = 1; this.master.connect(c.destination);
      // distance from the camera to the boat; ramped so moving the camera never clicks
      this.near = c.createGain(); this.near.gain.value = 1; this.near.connect(this.master);
      const len = c.sampleRate;
      this.noise = c.createBuffer(1, len, c.sampleRate);
      const ch = this.noise.getChannelData(0);
      let s = 987654321;
      for (let i = 0; i < len; i++) { s = (s * 1664525 + 1013904223) >>> 0; ch[i] = s / 2 ** 31 - 1; }
      this.buildWhistle(); this.buildValve();
      c.resume?.();
      return c;
    } catch { this.ctx = null; return null; }
  }

  // ---------------------------------------------------------------- struck bells
  strike(partials, f0, level, at, out = this.near) {
    const c = this.ctx;
    const bus = c.createGain(); bus.gain.value = level; bus.connect(out);
    for (const [ratio, lv, decay] of partials) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f0 * ratio;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(lv, at + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
      o.connect(g); g.connect(bus); o.start(at); o.stop(at + decay + 0.05);
    }
    // the clapper's tick
    const nz = c.createBufferSource(); nz.buffer = this.noise;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
    const ng = c.createGain(); ng.gain.setValueAtTime(0.25, at); ng.gain.exponentialRampToValueAtTime(0.0001, at + 0.03);
    nz.connect(hp); hp.connect(ng); ng.connect(bus); nz.start(at, Math.random() * 0.5, 0.05);
  }

  // the pilot moves the telegraph: one ring on the pilot-house gong per notch (heard close: not distance-scaled)
  telegraph(notches = 1) {
    if (!this.ensure()) return;
    const t = this.ctx.currentTime + 0.01;
    for (let i = 0; i < Math.min(3, notches); i++) this.strike(GONG, 1180, 0.32, t + i * 0.16, this.master);
  }
  // the engine room answers on its own repeater gong, a little lower, rung twice
  answer() {
    if (!this.ensure()) return;
    const t = this.ctx.currentTime + 0.01;
    this.strike(GONG, 940, 0.22, t, this.master); this.strike(GONG, 940, 0.2, t + 0.22, this.master);
  }
  // the ship's bell on the roof (B): one stroke per press
  bell() {
    if (!this.ensure()) return;
    this.strike(SHIP_BELL, 520, 0.42, this.ctx.currentTime + 0.01);
  }

  // ---------------------------------------------------------------- whistle (held)
  buildWhistle() {
    const c = this.ctx;
    this.whistleGain = c.createGain(); this.whistleGain.gain.value = 0;
    const mouth = c.createBiquadFilter(); mouth.type = 'lowpass'; mouth.frequency.value = 1400; mouth.Q.value = 0.5;
    this.whistleGain.connect(mouth); mouth.connect(this.near);
    this.whistleOsc = [];
    for (const [f, lv] of WHISTLE) {
      for (const det of [0.997, 1.003]) {
        const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f * det;
        const g = c.createGain(); g.gain.value = 0.11 * lv;
        o.connect(g); g.connect(this.whistleGain); o.start();
        this.whistleOsc.push([o, f * det]);
      }
    }
    const br = c.createBufferSource(); br.buffer = this.noise; br.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.8;
    const bg = c.createGain(); bg.gain.value = 0.18;
    br.connect(bp); bp.connect(bg); bg.connect(this.whistleGain); br.start();
  }
  // called every frame: pulled = cord held; pressure 0..1 of working pressure (a weak boiler gives a flat, quiet whistle)
  whistle(pulled, pressure = 1) {
    if (!pulled && !this.whistleOn) return;
    if (!this.ensure()) return;
    const c = this.ctx, t = c.currentTime;
    if (pulled && !this.whistleOn) {
      // steam let in: the pitch scoops up from a little flat
      for (const [o, f] of this.whistleOsc) { o.frequency.cancelScheduledValues(t); o.frequency.setValueAtTime(f * 0.9, t); o.frequency.exponentialRampToValueAtTime(f * (0.96 + 0.04 * pressure), t + 0.25); }
    }
    this.whistleOn = pulled;
    this.whistleGain.gain.cancelScheduledValues(t);
    this.whistleGain.gain.setTargetAtTime(pulled ? 0.9 * clamp(pressure, 0.2, 1) : 0, t, pulled ? 0.06 : 0.12);
    // if frames stop (vehicle switched away) the whistle closes by itself
    if (pulled) this.whistleGain.gain.setTargetAtTime(0, t + 0.4, 0.12);
  }

  // ---------------------------------------------------------------- safety valve (lifts over working pressure)
  buildValve() {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
    this.valveGain = c.createGain(); this.valveGain.gain.value = 0;
    src.connect(hp); hp.connect(this.valveGain); this.valveGain.connect(this.near); src.start();
  }

  // ---------------------------------------------------------------- engine beat and paddles
  // a puff of exhaust steam up the 'scape pipe: low thump of filtered noise
  exhaust(level, at) {
    const c = this.ctx;
    const nz = c.createBufferSource(); nz.buffer = this.noise;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 1.1;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(level, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.42);
    nz.connect(lp); lp.connect(g); g.connect(this.near); nz.start(at, Math.random() * 0.5, 0.5);
  }
  splash(level, at) {
    const c = this.ctx;
    const nz = c.createBufferSource(); nz.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 650 + Math.random() * 300; bp.Q.value = 0.9;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(level, at + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
    nz.connect(bp); bp.connect(g); g.connect(this.near); nz.start(at, Math.random() * 0.5, 0.35);
  }

  // per frame from Steamboat.frame: camera distance, engine power (-1..1), wheel angle (rad), boiler state
  update({ dist, power, wheelAngle, valve }) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;   // nothing until the first key press made a context
    const t = c.currentTime;
    this.near.gain.setTargetAtTime(clamp(1 - (dist - 50) / 1200, 0, 1), t, 0.2);
    this.valveGain.gain.setTargetAtTime(valve ? 0.08 : 0, t, valve ? 0.15 : 0.4);
    if (valve) this.valveGain.gain.setTargetAtTime(0, t + 0.5, 0.4);
    const a = Math.abs(power);
    // two double-acting cylinders on the wheel shaft: four exhausts per turn of the wheel; eight buckets per turn
    const ex = Math.floor(wheelAngle / (Math.PI / 2)), bl = Math.floor(wheelAngle / (Math.PI / 4));
    if (ex !== this.lastExhaust && a > 0.02) this.exhaust(0.12 + 0.35 * a, t + 0.01);
    if (bl !== this.lastBlade && a > 0.02) this.splash(0.05 + 0.12 * a, t + 0.01);
    this.lastExhaust = ex; this.lastBlade = bl;
  }

  silence() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.whistleOn = false;
    this.whistleGain.gain.cancelScheduledValues(t); this.whistleGain.gain.setTargetAtTime(0, t, 0.05);
    this.valveGain.gain.setTargetAtTime(0, t, 0.05);
  }
}
