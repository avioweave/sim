// Faint synthesized sounds for the holiday giving events (no recordings, so nothing to license), through the shared
// event sound player (events/event-audio.js: silent until the first click or key, distance falloff, Events > "Event
// sounds" switch, ?eventsound=0):
//   - Camping for Hunger: a soft radio from the bus, like a station on the air heard through an open door: a quiet
//     hiss band and a slow, plain chord pad (our own notes, no tune), audible within about 35 m;
//   - holiday red kettles: a small hand bell rung in short bursts, audible within about 20 m of each kettle.
// Kept out of the event modules: this file wraps CampingForHunger.update and RedKettles.update, so removing its one
// import line in main.js removes the sound and nothing else.
import { eventAudio } from './event-audio.js';
import { CampingForHunger } from './camping-for-hunger.js';
import { RedKettles } from './red-kettles.js';
import { CFH_SITE } from './camping-for-hunger-site.js';

// soft radio: band-passed noise (hiss) + a triangle pad stepping through four chords every 2.4 s
export function radioPad(ctx, out) {
  const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 0.8;
  const hiss = ctx.createGain(); hiss.gain.value = 0.05;
  noise.connect(bp).connect(hiss).connect(out); noise.start();
  // a small speaker: everything through a band-limit
  const tone = ctx.createBiquadFilter(); tone.type = 'bandpass'; tone.frequency.value = 900; tone.Q.value = 0.6; tone.connect(out);
  const CHORDS = [[220, 277.2, 329.6], [196, 246.9, 293.7], [174.6, 220, 261.6], [196, 246.9, 329.6]];
  const voices = CHORDS[0].map((f) => {
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    const g = ctx.createGain(); g.gain.value = 0.12; o.connect(g).connect(tone); o.start();
    return o;
  });
  let k = 0;
  const step = () => { k = (k + 1) % CHORDS.length; const t = ctx.currentTime; voices.forEach((o, i) => o.frequency.setTargetAtTime(CHORDS[k][i], t, 0.08)); };
  const timer = setInterval(step, 2400);
  return () => { clearInterval(timer); noise.stop(); voices.forEach((o) => o.stop()); };
}

// hand bell: a few inharmonic partials with a fast decay, rung in bursts of 3-5 strokes, then a pause
export function handBellRing(ctx, out) {
  const strike = (t, v) => {
    for (const [ratio, amp, dec] of [[1, 1, 0.9], [2.76, 0.5, 0.5], [5.4, 0.25, 0.25], [8.93, 0.1, 0.12]]) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 1320 * ratio;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.25 * amp * v, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
      o.connect(g).connect(out); o.start(t); o.stop(t + dec + 0.05);
    }
  };
  let next = ctx.currentTime + 0.05 + Math.random() * 0.5;
  const schedule = () => {
    while (next < ctx.currentTime + 0.6) {
      const n = 3 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) strike(next + i * 0.42, i % 2 ? 0.75 : 1);
      next += n * 0.42 + 1.2 + Math.random() * 1.5;
    }
  };
  schedule();   // the first burst right away
  const timer = setInterval(schedule, 250);
  return () => clearInterval(timer);
}

// ---------------------------------------------------------------- hooks
const inScene = (o, scene) => { for (let p = o; p; p = p.parent) if (p === scene) return true; return false; };
const cfhUpdate = CampingForHunger.prototype.update;
CampingForHunger.prototype.update = function () {
  cfhUpdate.call(this);
  const a = eventAudio(), id = 'camping-for-hunger-radio';
  if (this.shown && this.bus) {
    const b = CFH_SITE.bus;
    a.play(id, radioPad, { pos: [b.e, this.bus.position.y + 1.6, b.n], range: 35, gain: 0.08 });
    a.update(this.app.camera.position);
  } else a.stop(id);
};

const rkUpdate = RedKettles.prototype.update;
RedKettles.prototype.update = function () {
  rkUpdate.call(this);
  const a = eventAudio(), want = new Set();
  const sets = [...Object.values(this.sets).filter((s) => s.group.parent), ...this.external.filter((s) => s.group.visible && inScene(s.group, this.app.scene))];
  for (const s of sets) for (const it of s.items) {
    const id = `red-kettle-bell:${it.e.toFixed(1)},${it.n.toFixed(1)}`;
    want.add(id);
    a.play(id, handBellRing, { pos: [it.e, it.obj.position.y + 1.3, it.n], range: 20, gain: 0.07 });
  }
  for (const id of [...a.sources.keys()]) if (id.startsWith('red-kettle-bell:') && !want.has(id)) a.stop(id);
  if (want.size) a.update(this.app.camera.position);
};
