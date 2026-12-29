// node --test tests/js/ : client gap fillers never grow back into a band the flora build cleared (airport runways).
// addFillers puts one filler at the midpoint of a tree and its nearest neighbour within 22 m, so trees on both sides
// of a 150 m runway zone (75 m each side, build/aeroway_clear.py) can't put a filler inside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const THREE_URL = new URL('../../web/vendor/three/three.module.js', import.meta.url).href;
registerHooks({
  resolve(spec, ctx, next) { return spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx); },
});
globalThis.location ??= { search: '' };
const { addFillers } = await import('../../web/js/trees/forest.js');

test('airport: gap fillers stay out of a cleared 150 m runway band', () => {
  // dense woods north and south of a runway along n = 0; nothing within 75 m of the centreline
  const pts = [];
  for (let e = -600; e <= 600; e += 7) for (let n = 75; n <= 200; n += 7) { pts.push([e + (n % 3), n]); pts.push([e, -n - (e % 5 === 0 ? 1 : 0)]); }
  const N = pts.length;
  const T = { n: N, e: new Float32Array(N), nn: new Float32Array(N), g: new Float32Array(N), h: new Float32Array(N).fill(20),
    cr: new Float32Array(N).fill(4), sp: new Uint8Array(N), fl: new Uint8Array(N), prop: new Uint32Array(N), id: new Uint32Array(N) };
  pts.forEach(([e, n], i) => { T.e[i] = e; T.nn[i] = n; T.id[i] = i * 2654435761 >>> 0; });
  const U = addFillers(T);
  assert.ok(U.fillers > 100, 'fillers were added in the woods');
  let inBand = 0, deepest = 0;
  for (let i = T.n; i < U.n; i++) {
    const d = Math.abs(U.nn[i]);
    if (d < 75) inBand++;
    deepest = Math.max(deepest, 75 - d);
  }
  assert.equal(inBand, 0, `fillers inside the runway band (deepest ${deepest.toFixed(1)} m)`);
});
