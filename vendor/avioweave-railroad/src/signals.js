// Wayside signals: color-light (one lamp per color), searchlight (one lamp per head that changes color) and dwarf
// signals, on a mast, a cantilever over the track or a signal bridge over several tracks. Aspect names follow the
// common North American rulebooks (GCOR / NORAC style); the lamps are emissive meshes with a soft glow card.
// Placement: the track runs along z at x = 0, y = 0 is the top of rail, the mast stands on the field side (+x), and
// the heads face +z (trains running toward -z see them).
import * as THREE from 'three';
import { Parts, lambert } from './kit.js';
import { cachedTexture, glowImage } from './texture.js';

export const SIGNAL_COLORS = { red: 0xff2a1a, yellow: 0xffc21a, green: 0x26e05a, lunar: 0xdfe6ff, white: 0xf5f5f0 };

/** Aspects: head colors from the top head down ("flash-" = flashing). Lower heads default to red. */
export const SIGNAL_ASPECTS = {
  clear: { name: 'Clear', heads: ['green', 'red', 'red'] },
  'advance-approach': { name: 'Advance Approach', heads: ['flash-yellow', 'red', 'red'] },
  approach: { name: 'Approach', heads: ['yellow', 'red', 'red'] },
  'approach-medium': { name: 'Approach Medium', heads: ['yellow', 'green', 'red'] },
  'medium-clear': { name: 'Medium Clear', heads: ['red', 'green', 'red'] },
  'diverging-clear': { name: 'Diverging Clear', heads: ['red', 'green', 'red'] },
  'diverging-approach': { name: 'Diverging Approach', heads: ['red', 'yellow', 'red'] },
  restricting: { name: 'Restricting', heads: ['red', 'lunar', 'red'], single: 'flash-red' },
  stop: { name: 'Stop', heads: ['red', 'red', 'red'] },
  dark: { name: 'Dark', heads: ['dark', 'dark', 'dark'] },
};

const LENS = 8.375 * 0.0254;      // 8 3/8 in signal lens (typical)
let GEO = null;
function geo() {
  if (GEO) return GEO;
  const lens = new THREE.CircleGeometry(LENS / 2, 18);
  const hood = new THREE.CylinderGeometry(LENS / 2 + 0.03, LENS / 2 + 0.03, 0.22, 16, 1, true, -Math.PI * 0.85, Math.PI * 1.7);
  hood.rotateX(Math.PI / 2); hood.translate(0, 0, 0.11);
  const glow = new THREE.PlaneGeometry(1, 1);
  GEO = { lens, hood, glow };
  return GEO;
}
const LIT = new Map();
function lensMat(color, on) {
  const key = color + (on ? ':on' : ':off');
  if (!LIT.has(key)) {
    const c = new THREE.Color(SIGNAL_COLORS[color] ?? 0x333333);
    LIT.set(key, new THREE.MeshBasicMaterial({ color: on ? c : c.clone().multiplyScalar(0.12).addScalar(0.02), toneMapped: !on }));
  }
  return LIT.get(key);
}
function glowMat(color) {
  const key = 'glow:' + color;
  if (!LIT.has(key)) LIT.set(key, new THREE.MeshBasicMaterial({ map: cachedTexture('glow', () => glowImage(64)), color: SIGNAL_COLORS[color] ?? 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide }));
  return LIT.get(key);
}

/** Colors for an aspect on n heads (array of names; unknown aspects throw). */
export function aspectColors(aspect, n) {
  if (Array.isArray(aspect)) return Array.from({ length: n }, (_, i) => aspect[i] || 'red');
  const A = SIGNAL_ASPECTS[aspect];
  if (!A) throw new Error(`unknown aspect "${aspect}" (one of ${Object.keys(SIGNAL_ASPECTS).join(', ')})`);
  if (n === 1 && A.single) return [A.single];
  return A.heads.slice(0, n);
}

// one head: color-light (G/Y/R lamps stacked) or searchlight (one lamp), on a black target
function buildHead(type, P) {
  const lamps = [];
  if (type === 'searchlight' || type === 'dwarf-searchlight') {
    P.cyl('target', 0.32, 0.32, 0.04, 0, 0, -0.02, Math.PI / 2, 0, 0, 20);
    P.box('case', 0.34, 0.34, 0.4, 0, 0, -0.24);
    lamps.push({ y: 0, colors: null });
  } else {
    const n = type === 'dwarf' ? 2 : 3;
    const pitch = 0.32;
    P.box('target', 0.62, pitch * n + 0.18, 0.04, 0, 0, -0.02);
    P.box('case', 0.36, pitch * n + 0.02, 0.32, 0, 0, -0.2);
    const cols = n === 3 ? ['green', 'yellow', 'red'] : ['yellow', 'red'];
    for (let i = 0; i < n; i++) lamps.push({ y: (n - 1) / 2 * pitch - i * pitch, colors: [cols[i]] });
  }
  return lamps;
}

/**
 * @param opts.type 'color-light' | 'searchlight' | 'dwarf'
 * @param opts.heads 1-3
 * @param opts.mount 'mast' | 'cantilever' | 'bridge'
 * @param opts.tracks tracks under a signal bridge (default 2, spaced opts.spacing = 4.27 m toward -x)
 * @param opts.offset mast distance from the track centerline (default 3.0 m)
 * @param opts.aspect name or color array
 */
export function createSignal(opts = {}) {
  const type = ['searchlight', 'dwarf'].includes(opts.type) ? opts.type : 'color-light';
  const mount = type === 'dwarf' ? 'mast' : ['cantilever', 'bridge'].includes(opts.mount) ? opts.mount : 'mast';
  const nHeads = type === 'dwarf' ? 1 : Math.max(1, Math.min(3, opts.heads || 1));
  const tracks = mount === 'bridge' ? Math.max(1, opts.tracks || 2) : 1;
  const spacing = opts.spacing || 4.27;
  const offset = opts.offset ?? (type === 'dwarf' ? 1.9 : 3.0);
  const G = geo();
  const group = new THREE.Group();
  group.name = `signal:${type}:${mount}`;
  const P = new Parts();
  const heads = [];       // { lenses: [{ mesh, glow, color }], searchlight }
  const headSpots = [];   // [x, y] of each head center (per track, all heads)
  const pitch = type === 'searchlight' ? 0.85 : 1.25;
  if (type === 'dwarf') {
    P.box('conc', 0.5, 0.5, 0.5, offset, -0.45, 0);
    P.box('case', 0.3, 0.3, 0.3, offset, 0.0, 0.05);
    headSpots.push([offset, 0.45]);
  } else if (mount === 'mast') {
    const top = 4.6 + (nHeads - 1) * pitch;
    P.box('conc', 0.8, 0.8, 0.8, offset, -0.7, 0);
    P.cyl('mast', 0.06, 0.06, top + 0.9, offset, (top - 0.9) / 2 + 0.1, 0, 0, 0, 0, 10);
    P.cyl('mast', 0.09, 0.09, 0.12, offset, top + 0.55, 0, 0, 0, 0, 10);           // finial
    for (let y = -0.2; y < top - 0.6; y += 0.3) P.box('mast', 0.4, 0.03, 0.03, offset, y, -0.18);   // ladder rungs
    for (const s of [-1, 1]) P.box('mast', 0.03, top - 0.4, 0.03, offset + s * 0.2, (top - 0.4) / 2 - 0.2, -0.18);
    P.box('mast', 0.9, 0.04, 0.6, offset, top - (nHeads - 1) * pitch - 0.7, -0.05);   // platform
    for (let i = 0; i < nHeads; i++) headSpots.push([offset - 0.05, top - i * pitch]);
  } else {
    // cantilever: one mast, arm over the track; bridge: masts both sides, truss over every track
    const armY = 6.4;
    const x0 = mount === 'bridge' ? -(tracks - 1) * spacing - offset : -0.4;
    const x1 = offset;
    for (const x of mount === 'bridge' ? [x0, x1] : [x1]) {
      P.box('conc', 1.0, 1.0, 1.0, x, -0.7, 0);
      P.cyl('mast', 0.12, 0.14, armY + 0.8, x, armY / 2, 0, 0, 0, 0, 10);
    }
    P.box('mast', x1 - x0, 0.08, 0.08, (x0 + x1) / 2, armY + 0.35, 0.25);              // chords
    P.box('mast', x1 - x0, 0.08, 0.08, (x0 + x1) / 2, armY - 0.35, 0.25);
    P.box('mast', x1 - x0, 0.08, 0.08, (x0 + x1) / 2, armY + 0.35, -0.25);
    P.box('mast', x1 - x0, 0.08, 0.08, (x0 + x1) / 2, armY - 0.35, -0.25);
    for (let x = x0; x <= x1 + 1e-6; x += 0.7) for (const z of [0.25, -0.25]) P.box('mast', 0.05, 0.7, 0.05, x, armY, z);   // verticals
    P.box('mast', x1 - x0, 0.03, 0.55, (x0 + x1) / 2, armY + 0.38, 0);                // walkway
    for (let t = 0; t < tracks; t++) for (let i = 0; i < nHeads; i++) headSpots.push([-t * spacing, armY - 0.9 - i * pitch, t]);
  }
  // heads
  const headParts = new Parts();
  for (const [hx, hy] of headSpots) {
    const lp = buildHead(type, new Parts());
    const lenses = [];
    for (const l of lp) {
      const lens = new THREE.Mesh(G.lens, lensMat('red', false));
      lens.position.set(hx, hy + l.y, 0.01);
      const hood = new THREE.Mesh(G.hood, lambert(0x121314));
      hood.position.set(hx, hy + l.y, 0);
      const glow = new THREE.Mesh(G.glow, glowMat('red'));
      glow.position.set(hx, hy + l.y, 0.05); glow.scale.setScalar(0.9); glow.visible = false; glow.renderOrder = 5;
      group.add(lens, hood, glow);
      lenses.push({ mesh: lens, glow, fixed: l.colors ? l.colors[0] : null });
    }
    // target and case for this head
    const hp = new Parts();
    buildHead(type, hp);
    for (const [k, gl] of Object.entries(hp.merged())) { gl.translate(hx, hy, 0); headParts.addMatrix(k, gl, new THREE.Matrix4()); }
    heads.push({ lenses, searchlight: type === 'searchlight' });
  }
  const mats = { conc: lambert(0x9f9b92), mast: lambert(0x9ca1a6), target: lambert(0x0d0e0f), case: lambert(0x2a2c2e) };
  group.add(P.meshes(mats, 'structure'));
  group.add(headParts.meshes(mats, 'heads'));
  const sig = {
    group, heads, type, mount, aspect: null, colors: [], tracks,
    /** set an aspect (name or color array); for a signal bridge, opts.track picks one track's heads (default all) */
    setAspect(aspect, track = null) {
      const per = nHeads;
      const cols = aspectColors(aspect, per);
      for (let t = 0; t < tracks; t++) {
        if (track != null && t !== track) continue;
        for (let i = 0; i < per; i++) applyHead(heads[t * per + i], cols[i], this._on);
      }
      this.aspect = aspect; this.colors = cols;
      return this;
    },
    _on: true,
    /** flashing aspects blink about once a second */
    update(t) {
      const on = Math.floor(t * 2) % 2 === 0;
      if (on === this._on) return;
      this._on = on;
      for (const h of heads) if (h.flashing) applyHead(h, h.color, on);
    },
  };
  sig.setAspect(opts.aspect ?? 'stop');
  return sig;
}

function applyHead(h, color, phaseOn) {
  const flash = color.startsWith('flash-');
  const base = flash ? color.slice(6) : color;
  h.color = color; h.flashing = flash;
  const lit = base !== 'dark' && (!flash || phaseOn);
  for (const l of h.lenses) {
    const show = h.searchlight ? base : l.fixed;
    const on = lit && (h.searchlight || l.fixed === base || (base === 'lunar' && l.fixed === 'yellow'));
    const col = h.searchlight ? (base === 'dark' ? 'red' : base) : l.fixed === 'yellow' && base === 'lunar' ? 'lunar' : show;
    l.mesh.material = lensMat(col, on);
    l.glow.visible = on;
    if (on) l.glow.material = glowMat(col);
  }
}
