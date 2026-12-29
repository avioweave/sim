// Procedural track textures (made here, no external assets): crushed-stone ballast (angular granite stones in grays
// and browns, tiling) with a normal map derived from it, and weathered wood tie grain.
import * as THREE from 'three';

let BALLAST = null, TIE = null;

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function ballastTextures() {
  if (BALLAST) return BALLAST;
  const N = 256, R = rng(7);
  const c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d');
  g.fillStyle = '#5d5750'; g.fillRect(0, 0, N, N);
  const h = document.createElement('canvas'); h.width = h.height = N;     // height field for the normal map
  const hg = h.getContext('2d'); hg.fillStyle = '#000'; hg.fillRect(0, 0, N, N);
  for (let i = 0; i < 1400; i++) {
    const x = R() * N, y = R() * N, r = 2.5 + R() * 5.5, k = 4 + Math.floor(R() * 4), rot = R() * 6.3;
    const tone = R();
    // granite / trap rock: mostly neutral grays, some warm brown-gray, a few dark stones (low saturation)
    const v = tone < 0.6 ? 112 + R() * 46 : tone < 0.85 ? 92 + R() * 30 : 62 + R() * 26;
    const warm = tone >= 0.6 && tone < 0.85 ? 8 + R() * 8 : R() * 4;
    const base = [v + warm, v + warm * 0.4, v - warm * 0.3];
    for (const [ox, oy] of [[0, 0], [N, 0], [-N, 0], [0, N], [0, -N]]) {      // wrap so it tiles
      g.beginPath(); hg.beginPath();
      for (let j = 0; j < k; j++) {
        const a = rot + (j / k) * 6.283, rr = r * (0.7 + R() * 0.5);
        const px = x + ox + Math.cos(a) * rr, py = y + oy + Math.sin(a) * rr;
        j ? (g.lineTo(px, py), hg.lineTo(px, py)) : (g.moveTo(px, py), hg.moveTo(px, py));
      }
      g.closePath(); hg.closePath();
      g.fillStyle = `rgb(${base[0] | 0},${base[1] | 0},${base[2] | 0})`; g.fill();
      g.strokeStyle = 'rgba(30,28,26,0.55)'; g.lineWidth = 0.8; g.stroke();
      const lum = 120 + R() * 135; hg.fillStyle = `rgb(${lum | 0},${lum | 0},${lum | 0})`; hg.fill();
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  // normal map from the height field (Sobel)
  const hd = hg.getImageData(0, 0, N, N).data;
  const nc = document.createElement('canvas'); nc.width = nc.height = N;
  const ng = nc.getContext('2d'); const out = ng.createImageData(N, N);
  const H = (x, y) => hd[(((y + N) % N) * N + ((x + N) % N)) * 4] / 255;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * 2.5, dy = (H(x, y + 1) - H(x, y - 1)) * 2.5;
    const L = Math.hypot(dx, dy, 1);
    const o = (y * N + x) * 4;
    out.data[o] = ((-dx / L) * 0.5 + 0.5) * 255; out.data[o + 1] = ((dy / L) * 0.5 + 0.5) * 255; out.data[o + 2] = (1 / L) * 0.5 * 255 + 127; out.data[o + 3] = 255;
  }
  ng.putImageData(out, 0, 0);
  const normal = new THREE.CanvasTexture(nc); normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  BALLAST = { map, normal };
  return BALLAST;
}

export function tieTexture() {
  if (TIE) return TIE;
  const W = 64, Hh = 256, R = rng(11);
  const c = document.createElement('canvas'); c.width = W; c.height = Hh;
  const g = c.getContext('2d');
  g.fillStyle = '#5a4634'; g.fillRect(0, 0, W, Hh);
  for (let i = 0; i < 90; i++) {         // grain lines along the tie
    const x = R() * W, w = 0.6 + R() * 1.8;
    g.fillStyle = `rgba(${30 + R() * 30},${22 + R() * 20},${15 + R() * 15},${0.25 + R() * 0.35})`;
    g.fillRect(x, 0, w, Hh);
  }
  for (let i = 0; i < 10; i++) { g.fillStyle = `rgba(20,16,12,${0.3 + R() * 0.3})`; g.fillRect(R() * W, R() * Hh, 1 + R() * 2, 10 + R() * 40); }   // checks / splits
  for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(120,110,95,${0.08 + R() * 0.1})`; g.fillRect(0, R() * Hh, W, 4 + R() * 20); }   // sun-bleached patches
  TIE = new THREE.CanvasTexture(c); TIE.colorSpace = THREE.SRGBColorSpace; TIE.wrapS = TIE.wrapT = THREE.RepeatWrapping;
  return TIE;
}
