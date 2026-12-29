// Santa mode sound, self-contained (own AudioContext, started on the first user gesture; no network beyond the
// sim's own voice clips). Everything is synthesized in the browser or public domain:
//  - sleigh bells: Web Audio synthesis (inharmonic partials), looping while moving, faster with speed;
//  - music: public-domain COMPOSITIONS ("Jingle Bells" 1857, "We Wish You a Merry Christmas", "Deck the Halls",
//    "O Christmas Tree", "God Rest Ye Merry Gentlemen") written as note lists below and played by an in-house
//    celesta + soft bass synth, looping as a playlist (no recordings);
//  - voice: "Ho ho ho!", "Merry Christmas!" and a takeoff call: real CC0 recordings from Freesound
//    (see web/audio/santa/CREDITS.md) in web/audio/santa/*.mp3; falls back to the
//    device's speechSynthesis if a clip can't play.
// Keys (in Santa mode): M music, V voice, B bells; volume slider in the Santa panel. Settings are remembered.

const BASE = new URL('.', location.href).pathname.replace(/\/$/, '') + '/';
const NOTE = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
const midi = (s) => { const m = s.match(/^([A-G][#b]?)(\d)$/); return 12 * (+m[2] + 1) + NOTE[m[1]]; };
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// tunes: [title, seconds per beat, key root (pitch class), "NOTE:beats ..." ("R" = rest)]
export const TUNES = [
  ['Jingle Bells', 0.3, 0,
    'G4:1 E5:1 D5:1 C5:1 G4:3 G4:.5 G4:.5 G4:1 E5:1 D5:1 C5:1 A4:4 A4:1 F5:1 E5:1 D5:1 B4:4 G5:1 G5:1 F5:1 D5:1 E5:4 ' +
    'G4:1 E5:1 D5:1 C5:1 G4:4 G4:1 E5:1 D5:1 C5:1 A4:4 A4:1 F5:1 E5:1 D5:1 G5:1 G5:1 G5:1 G5:1 A5:1 G5:1 F5:1 D5:1 C5:2 G5:2 ' +
    'E5:1 E5:1 E5:2 E5:1 E5:1 E5:2 E5:1 G5:1 C5:1.5 D5:.5 E5:4 F5:1 F5:1 F5:1.5 F5:.5 F5:1 E5:1 E5:1 E5:.5 E5:.5 E5:1 D5:1 D5:1 E5:1 D5:2 G5:2 ' +
    'E5:1 E5:1 E5:2 E5:1 E5:1 E5:2 E5:1 G5:1 C5:1.5 D5:.5 E5:4 F5:1 F5:1 F5:1 F5:1 F5:1 E5:1 E5:1 E5:.5 E5:.5 G5:1 G5:1 F5:1 D5:1 C5:4 R:2'],
  ['We Wish You a Merry Christmas', 0.36, 7,
    'D4:1 G4:1 G4:.5 A4:.5 G4:.5 F#4:.5 E4:1 C4:1 E4:1 A4:1 A4:.5 B4:.5 A4:.5 G4:.5 F#4:1 D4:1 D4:1 B4:1 B4:.5 C5:.5 B4:.5 A4:.5 G4:1 E4:1 D4:.5 D4:.5 E4:1 A4:1 F#4:1 G4:2 ' +
    'D4:1 G4:1 G4:1 G4:1 F#4:2 F#4:1 G4:1 F#4:1 E4:1 D4:2 A4:1 B4:1 A4:1 G4:1 D5:1 D4:1 D4:.5 D4:.5 E4:1 A4:1 F#4:1 G4:3 R:1'],
  ['Deck the Halls', 0.3, 7,
    'D5:1.5 C5:.5 B4:1 A4:1 G4:1 A4:1 B4:1 G4:1 A4:.5 B4:.5 C5:.5 A4:.5 B4:1.5 A4:.5 G4:1 F#4:1 G4:2 ' +
    'D5:1.5 C5:.5 B4:1 A4:1 G4:1 A4:1 B4:1 G4:1 A4:.5 B4:.5 C5:.5 A4:.5 B4:1.5 A4:.5 G4:1 F#4:1 G4:2 ' +
    'A4:1.5 B4:.5 C5:1 A4:1 B4:1.5 C5:.5 D5:1 A4:1 B4:.5 C#5:.5 D5:1 E5:.5 F#5:.5 G5:1 F#5:1 E5:1 D5:2 ' +
    'D5:1.5 C5:.5 B4:1 A4:1 G4:1 A4:1 B4:1 G4:1 E5:.5 E5:.5 E5:.5 E5:.5 D5:1.5 C5:.5 B4:1 A4:1 G4:2 R:2'],
  ['O Christmas Tree', 0.42, 7,
    'D4:1 G4:.75 G4:.25 G4:1.5 A4:.5 B4:.75 B4:.25 B4:1.5 B4:.5 A4:.5 B4:.5 C5:1 F#4:1 A4:1 G4:2 ' +
    'D4:1 G4:.75 G4:.25 G4:1.5 A4:.5 B4:.75 B4:.25 B4:1.5 B4:.5 A4:.5 B4:.5 C5:1 F#4:1 A4:1 G4:2 ' +
    'D5:.5 D5:.5 B4:.5 E5:1.5 D5:.5 D5:.5 C5:.5 C5:1.5 C5:.5 C5:.5 A4:.5 D5:1.5 C5:.5 C5:.5 B4:.5 B4:2 ' +
    'D4:1 G4:.75 G4:.25 G4:1.5 A4:.5 B4:.75 B4:.25 B4:1.5 B4:.5 A4:.5 B4:.5 C5:1 F#4:1 A4:1 G4:2 R:2'],
  ['God Rest Ye Merry Gentlemen', 0.32, 4,
    'E4:1 E4:1 B4:1 B4:1 A4:1 G4:1 F#4:1 E4:1 D4:1 E4:1 F#4:1 G4:1 A4:1 B4:3 ' +
    'E4:1 E4:1 B4:1 B4:1 A4:1 G4:1 F#4:1 E4:1 D4:1 E4:1 F#4:1 G4:1 A4:1 B4:3 ' +
    'B4:1 C5:1 A4:1 B4:1 C5:1 D5:1 E5:1 B4:1 A4:1 G4:1 E4:1 F#4:1 G4:1 A4:2 G4:1 A4:1 ' +
    'B4:2 C5:1 B4:1 B4:1 A4:1 G4:1 F#4:1 E4:2 G4:1 F#4:1 E4:1 A4:2 G4:1 A4:1 B4:1 C5:1 D5:1 E5:1 B4:1 A4:1 G4:1 F#4:1 E4:3 R:2'],
];

function parse(seq) { return seq.trim().split(/\s+/).map((t) => { const [n, b] = t.split(':'); return { m: n === 'R' ? null : midi(n), b: +b }; }); }

export class SantaAudio {
  constructor() {
    const saved = JSON.parse(localStorage.getItem('county-sim-santa-audio') || '{}');
    this.vol = saved.vol ?? 0.7; this.music = saved.music ?? true; this.voice = saved.voice ?? true; this.bellsOn = saved.bells ?? true;
    this.ctx = null; this.active = false; this.acc = 0;
    this.tune = 0; this.noteI = 0; this.nextT = 0; this.tunes = TUNES.map(([title, spb, key, seq]) => ({ title, spb, key, notes: parse(seq) }));
    this.clips = {}; this.speaking = 0;
    const start = () => this.unlock();
    for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, start, { passive: true });
  }

  save() { localStorage.setItem('county-sim-santa-audio', JSON.stringify({ vol: this.vol, music: this.music, voice: this.voice, bells: this.bellsOn })); }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { this.ctx = new AC(); } catch (e) { return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = this.vol; this.master.connect(c.destination);
    this.musicBus = c.createGain(); this.musicBus.gain.value = this.music ? 0.32 : 0; this.musicBus.connect(this.master);
    this.bellBus = c.createGain(); this.bellBus.gain.value = this.bellsOn ? 0.35 : 0; this.bellBus.connect(this.master);
    this.voiceBus = c.createGain(); this.voiceBus.gain.value = 1; this.voiceBus.connect(this.master);
    this.nextT = c.currentTime + 0.3;
    this.timer = setInterval(() => this.schedule(), 120);
    for (const k of ['hohoho', 'merry', 'poem', 'delivered']) {
      fetch(BASE + `audio/santa/${k}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then((b) => c.decodeAudioData(b)).then((buf) => { this.clips[k] = buf; }).catch(() => {});
    }
  }

  setActive(on) {
    this.active = on;
    if (this.ctx && !on) this.musicBus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3);
    if (this.ctx && on && this.music) this.musicBus.gain.setTargetAtTime(0.32, this.ctx.currentTime, 0.3);
    if (!on) window.speechSynthesis?.cancel?.();
  }

  setVolume(v) { this.vol = v; if (this.master) this.master.gain.value = v; this.save(); }
  toggleMusic() { this.music = !this.music; if (this.musicBus) this.musicBus.gain.setTargetAtTime(this.music && this.active ? 0.32 : 0, this.ctx.currentTime, 0.2); this.save(); return this.music; }
  toggleVoice() { this.voice = !this.voice; this.save(); if (!this.voice) window.speechSynthesis?.cancel?.(); return this.voice; }
  toggleBells() { this.bellsOn = !this.bellsOn; if (this.bellBus) this.bellBus.gain.value = this.bellsOn ? 0.35 : 0; this.save(); return this.bellsOn; }
  get title() { return this.tunes[this.tune].title; }

  // ---- music: look-ahead scheduler (notes queued ~0.4 s ahead on the audio clock)
  schedule() {
    const c = this.ctx;
    if (!c || !this.active || c.state !== 'running') { if (c) this.nextT = Math.max(this.nextT, c.currentTime + 0.1); return; }
    if (this.nextT < c.currentTime - 0.5) this.nextT = c.currentTime + 0.05;
    while (this.nextT < c.currentTime + 0.45) {
      const T = this.tunes[this.tune];
      const nt = T.notes[this.noteI];
      const dur = nt.b * T.spb;
      if (nt.m !== null) {
        this.celesta(hz(nt.m), this.nextT, Math.min(1.4, dur * 2.2));
        if (this.beatPos === undefined || this.beatPos <= 0.001) this.bass(T, nt.m, this.nextT, T.spb * 1.9);
      }
      this.beatPos = ((this.beatPos || 0) + nt.b) % 2;
      this.nextT += dur;
      if (++this.noteI >= T.notes.length) { this.noteI = 0; this.beatPos = 0; this.tune = (this.tune + 1) % this.tunes.length; this.nextT += 1.2; }
    }
  }

  celesta(f, t, len) {
    const c = this.ctx;
    for (const [r, g, d] of [[1, 0.5, len], [2, 0.18, len * 0.5], [4.02, 0.06, len * 0.25]]) {
      const o = c.createOscillator(), a = c.createGain();
      o.type = 'sine'; o.frequency.value = f * r;
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(g, t + 0.006); a.gain.exponentialRampToValueAtTime(0.0005, t + d);
      o.connect(a); a.connect(this.musicBus); o.start(t); o.stop(t + d + 0.05);
    }
  }

  // soft bass on the chord root (I, IV or V of the key) whose triad contains the melody note
  bass(T, m, t, len) {
    const pc = ((m % 12) - T.key + 12) % 12;
    const root = [0, 4, 7].includes(pc) ? 0 : [5, 9, 0].includes(pc) ? 5 : 7;
    const f = hz(36 + ((T.key + root) % 12) + 12);
    const c = this.ctx, o = c.createOscillator(), a = c.createGain();
    o.type = 'triangle'; o.frequency.value = f;
    a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(0.28, t + 0.02); a.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(a); a.connect(this.musicBus); o.start(t); o.stop(t + len + 0.05);
  }

  // ---- sleigh bells
  bell(freq, gain, when = 0) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime + when;
    for (const [ratio, g, dec] of [[1, 1, 0.35], [2.76, 0.5, 0.2], [5.4, 0.25, 0.12], [8.93, 0.12, 0.08]]) {
      const o = c.createOscillator(), a = c.createGain();
      o.type = 'sine'; o.frequency.value = freq * ratio;
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(gain * g, t + 0.004); a.gain.exponentialRampToValueAtTime(0.0001, t + dec * 1.6);
      o.connect(a); a.connect(this.bellBus); o.start(t); o.stop(t + dec * 1.7);
    }
  }

  ding() { this.bell(1320, 0.5); this.bell(1760, 0.3, 0.08); }

  updateBells(dt, speed, onGround) {
    if (!this.ctx || !this.active || speed < 1) return;
    const rate = onGround ? Math.min(5, 1 + speed * 0.12) : Math.min(7, 2.4 + speed * 0.05);
    this.acc += rate * dt;
    if (this.acc >= 1) {
      this.acc = 0;
      const n = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) this.bell(1900 + Math.random() * 1400, 0.1 + 0.15 * Math.random(), i * (0.015 + Math.random() * 0.03));
    }
  }

  // ---- voice lines
  say(key) {
    if (!this.voice || !this.active) return false;
    const now = performance.now();
    if (now < this.speaking) return false;
    const text = { hohoho: 'Ho ho ho!', merry: 'Merry Christmas!', poem: 'Merry Christmas! Ho ho ho!', delivered: 'Ho ho ho! Merry Christmas!' }[key];
    const buf = this.clips[key];
    if (this.ctx && this.ctx.state === 'running' && buf) {
      const s = this.ctx.createBufferSource(); s.buffer = buf; s.connect(this.voiceBus); s.start();
      this.duck(buf.duration);
      this.speaking = now + buf.duration * 1000 + 300;
      return true;
    }
    // fallback: the device's own speech synthesis, low and slow
    if (window.speechSynthesis && text) {
      const u = new SpeechSynthesisUtterance(text); u.pitch = 0.3; u.rate = 0.85; u.volume = this.vol;
      speechSynthesis.speak(u);
      this.speaking = now + text.length * 90;
      return true;
    }
    return false;
  }

  duck(sec) {
    if (!this.musicBus || !this.music) return;
    const t = this.ctx.currentTime, g = this.musicBus.gain;
    g.cancelScheduledValues(t); g.setTargetAtTime(0.1, t, 0.08); g.setTargetAtTime(0.32, t + sec, 0.4);
  }
}
