// Tiny CPU preview of a model builder (no WebGL, no render lock): flat Lambert + specular, z-buffer, PNG out.
// node tools/gold-toilet/preview.mjs out.png [opts-json]
import { registerHooks } from 'node:module';
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const THREE = await import(THREE_URL);
const { goldToilet } = await import(new URL('web/js/models/gold-toilet.js', ROOT).href);

const out = process.argv[2] || 'preview.png';
const views = [[-0.6, 0.35], [0.9, 0.25], [2.6, 0.3], [-1.6, 1.0]];   // yaw, pitch
const W = 360, H = 360;
const img = new Uint8Array(W * views.length * H * 3).fill(0);
const opts = JSON.parse(process.argv[3] || '{}');
const obj = goldToilet({ lod: 'near', ...opts });
obj.updateMatrixWorld(true);
const L = new THREE.Vector3(0.4, 0.8, -0.45).normalize();
views.forEach(([yaw, pitch], vi) => {
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  const r = 2.7;
  cam.position.set(Math.sin(yaw) * Math.cos(pitch) * r, 0.55 + Math.sin(pitch) * r, -Math.cos(yaw) * Math.cos(pitch) * r);
  cam.lookAt(0, 0.55, 0); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  const z = new Float32Array(W * H).fill(Infinity);
  for (let i = 0; i < W * H; i++) { const o = ((Math.floor(i / W)) * W * views.length + vi * W + (i % W)) * 3; img[o] = 120; img[o + 1] = 150; img[o + 2] = 110; }
  obj.traverse((m) => {
    if (!m.isMesh) return;
    const g = m.geometry, p = g.attributes.position, c = g.attributes.color, idx = g.index;
    const n = idx ? idx.count : p.count;
    const base = m.material.color ? (Array.isArray(m.material) ? new THREE.Color(0xeeeeee) : m.material.color) : new THREE.Color(1, 1, 1);
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    for (let t = 0; t < n; t += 3) {
      const ia = idx ? idx.getX(t) : t, ib = idx ? idx.getX(t + 1) : t + 1, ic = idx ? idx.getX(t + 2) : t + 2;
      A.fromBufferAttribute(p, ia).applyMatrix4(m.matrixWorld); B.fromBufferAttribute(p, ib).applyMatrix4(m.matrixWorld); C.fromBufferAttribute(p, ic).applyMatrix4(m.matrixWorld);
      const N = new THREE.Vector3().subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A)).normalize();
      const V = new THREE.Vector3().subVectors(cam.position, A).normalize();
      if (N.dot(V) < 0) { if (m.material.side === THREE.DoubleSide) N.negate(); else continue; }   // backface (double-sided cards: flip)
      const d = Math.max(0, N.dot(L));
      const Hh = new THREE.Vector3().addVectors(L, V).normalize();
      const spec = Math.pow(Math.max(0, N.dot(Hh)), 30) * 0.8;
      const col = c ? [c.getX(ia), c.getY(ia), c.getZ(ia)] : [base.r, base.g, base.b];
      const sh = col.map((v) => Math.min(1, v * (0.25 + 0.75 * d) + spec + (c ? 0.15 * Math.max(0, N.y) : 0)));
      const P = [A, B, C].map((q) => { const s = q.clone().project(cam); return [(s.x + 1) / 2 * W, (1 - s.y) / 2 * H, s.z]; });
      const minx = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))), maxx = Math.min(W - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])));
      const miny = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))), maxy = Math.min(H - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])));
      const area = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
      if (Math.abs(area) < 1e-9) continue;
      for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((P[1][0] - px) * (P[2][1] - py) - (P[2][0] - px) * (P[1][1] - py)) / area;
        const w1 = ((P[2][0] - px) * (P[0][1] - py) - (P[0][0] - px) * (P[2][1] - py)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const zz = w0 * P[0][2] + w1 * P[1][2] + w2 * P[2][2];
        if (zz >= z[y * W + x]) continue;
        z[y * W + x] = zz;
        const o = (y * W * views.length + vi * W + x) * 3;
        img[o] = sh[0] * 255; img[o + 1] = sh[1] * 255; img[o + 2] = sh[2] * 255;
      }
    }
  });
});
// PNG encode
const WW = W * views.length;
const raw = Buffer.alloc((WW * 3 + 1) * H);
for (let y = 0; y < H; y++) { raw[y * (WW * 3 + 1)] = 0; Buffer.from(img.buffer, y * WW * 3, WW * 3).copy(raw, y * (WW * 3 + 1) + 1); }
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const cc = Buffer.alloc(4); cc.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cc]); };
const ih = Buffer.alloc(13); ih.writeUInt32BE(WW, 0); ih.writeUInt32BE(H, 4); ih[8] = 8; ih[9] = 2;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log('wrote', out);
