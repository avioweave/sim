// The steamboat's calliope: synthesized in code (Web Audio), no recordings. The voice follows the recipe in Kognabo's
// Calliope Run README ("two detuned saws with a pitch that scoops up into each note, which is what a pipe does when
// steam is let into it, and a puff of noise as the valve opens"); the code is ours. The tune is "Daisy Bell"
// (Harry Dacre, 1892; public domain), melody only, doubled an octave down on the strong beats.
// No AudioContext until the player turns the calliope on (a key press = user gesture).

// [MIDI note, beats] in 3/4. 0 = rest.
export const TUNE = [
  [79, 3], [76, 3], [72, 3], [67, 3], [69, 1], [71, 1], [72, 1], [69, 2], [72, 1], [67, 6],
  [74, 3], [79, 3], [76, 3], [72, 3], [69, 1], [71, 1], [72, 1], [74, 2], [76, 1], [74, 6],
  [76, 1], [77, 1], [76, 1], [74, 2], [79, 1], [76, 1], [74, 1], [72, 4],
  [74, 1], [76, 2], [72, 1], [69, 2], [72, 1], [69, 1], [67, 4],
  [67, 1], [72, 2], [76, 1], [74, 2], [67, 1], [72, 2], [76, 1], [74, 1], [76, 1], [77, 1], [79, 1], [76, 1], [72, 1], [74, 2], [67, 1], [72, 5],
  [0, 3],
];
export const BEAT = 0.36;                     // s per quarter (~167 bpm, a brisk waltz)
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const LOWEST_DEGREE = -7, PIPES = 31;         // calliope-boat/tune.js: CALLIOPE_PIPES = 31, lowest degree -7

// timeline: [start beat, beats, midi]
const TIMELINE = [];
let _b = 0;
for (const [m, d] of TUNE) { TIMELINE.push([_b, d, m]); _b += d; }
export const TUNE_BEATS = _b;

// which pipe of the rank a note comes out of (degree of C major from C5 = 0, same layout as the source rank)
export function pipeFor(midi) {
  const rel = midi - 72;
  const oct = Math.floor(rel / 12), pc = ((rel % 12) + 12) % 12;
  let idx = MAJOR.indexOf(pc);
  if (idx < 0) idx = MAJOR.findIndex((x) => x > pc) - 1;
  return Math.max(0, Math.min(PIPES - 1, oct * 7 + idx - LOWEST_DEGREE));
}

// the note sounding at time t (s) from the start of the tune
export function noteAt(t) {
  const beat = ((t / BEAT) % TUNE_BEATS + TUNE_BEATS) % TUNE_BEATS;
  for (const n of TIMELINE) if (beat >= n[0] && beat < n[0] + n[1]) return { start: n[0], beats: n[1], midi: n[2], strong: n[0] % 3 === 0 };
  return null;
}

export class CalliopeVoice {
  constructor() { this.ctx = null; this.on = false; this.next = 0; this.t0 = 0; this.gain = null; }

  start() {
    this.on = true;
    try {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      if (!this.ctx) {
        this.ctx = new AC();
        this.gain = this.ctx.createGain(); this.gain.gain.value = 0;
        this.gain.connect(this.ctx.destination);
        const len = Math.floor(this.ctx.sampleRate * 0.06);
        this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const ch = this.noise.getChannelData(0);
        let s = 12345;
        for (let i = 0; i < len; i++) { s = (s * 1103515245 + 12345) >>> 0; ch[i] = (s / 2 ** 31 - 1) * (1 - i / len); }
      }
      this.ctx.resume?.();
      this.t0 = this.ctx.currentTime + 0.1; this.next = 0;
    } catch { this.ctx = null; }
  }

  stop() { this.on = false; if (this.gain && this.ctx) this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); }

  // pipes sounding now: from the audio clock when it runs (steam and sound agree), else from the sim clock
  sounding(simT) {
    const t = this.ctx && this.ctx.state === 'running' && this.ctx.currentTime >= this.t0 ? this.ctx.currentTime - this.t0 : simT;
    const n = noteAt(t);
    if (!n || !n.midi) return [];
    return n.strong ? [pipeFor(n.midi), pipeFor(n.midi - 12)] : [pipeFor(n.midi)];
  }

  // schedule ~0.3 s ahead; loudness falls off with the camera's distance from the boat
  update(on, dist) {
    const c = this.ctx;
    if (!c || !this.on || !on || c.state !== 'running') return;
    const vol = 0.22 * Math.max(0, Math.min(1, 1 - (dist - 60) / 1400));
    this.gain.gain.setTargetAtTime(vol, c.currentTime, 0.1);
    const horizon = c.currentTime - this.t0 + 0.3;
    while (this.next * BEAT < horizon) {
      const beatInLoop = this.next % TUNE_BEATS;
      const n = TIMELINE.find((x) => x[0] === beatInLoop);
      if (n && n[2]) {
        const at = this.t0 + this.next * BEAT;
        this.note(n[2], at, n[1] * BEAT, 1);
        if (n[0] % 3 === 0) this.note(n[2] - 12, at, n[1] * BEAT, 0.55);
      }
      this.next++;
    }
  }

  note(midi, at, dur, level) {
    const c = this.ctx;
    if (at < c.currentTime) return;
    const f = 440 * 2 ** ((midi - 69) / 12);
    const env = c.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime(0.32 * level, at + 0.018);
    env.gain.setValueAtTime(0.28 * level, at + Math.max(0.03, dur - 0.07));
    env.gain.linearRampToValueAtTime(0.0001, at + dur);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200; lp.Q.value = 0.7;
    env.connect(lp); lp.connect(this.gain);
    for (const det of [0.994, 1.006]) {
      const o = c.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * det * 0.94, at);
      o.frequency.exponentialRampToValueAtTime(f * det, at + 0.05);   // steam scooping up into the pitch
      o.connect(env); o.start(at); o.stop(at + dur + 0.02);
    }
    const nz = c.createBufferSource(); nz.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = Math.min(6000, f * 3); bp.Q.value = 1.2;
    const ng = c.createGain(); ng.gain.value = 0.18 * level;
    nz.connect(bp); bp.connect(ng); ng.connect(this.gain); nz.start(at);
  }
}
