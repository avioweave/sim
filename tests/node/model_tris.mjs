// Triangle counts for every Blueprint Hold model (web/js/models), per model version and LOD level:
//   node tests/node/model_tris.mjs [--json out.json]
// No browser: canvas textures get a no-op 2D context. Counts InstancedMesh triangles x instance count.
import { registerHooks } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const noop = () => {};
const ctx2d = new Proxy({}, { get: (_, k) => (/^create(Radial|Linear)Gradient$|^createPattern$/.test(k) ? () => ({ addColorStop: noop }) : k === 'measureText' ? () => ({ width: 10 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : noop), set: () => true });
globalThis.location = { href: 'http://localhost/', search: '' };
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }), getElementById: () => null };

const { BUILDERS, V2_BUILDERS } = await import(new URL('web/js/models/index.js', ROOT).href);
const catalog = JSON.parse(readFileSync(fileURLToPath(new URL('web/js/models/county-catalog.json', ROOT)), 'utf8'));

function tris(obj) {
  let n = 0, meshes = 0;
  obj.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    let p = o.parent, skip = false;
    while (p) { if (p.isLOD && p.levels[0] && p.levels[0].object !== o && !isUnder(o, p.levels[0].object)) skip = true; p = p.parent; }
    if (skip) return;
    const g = o.geometry;
    n += (g.index ? g.index.count / 3 : g.attributes.position.count / 3) * (o.isInstancedMesh ? o.count : 1);
    meshes++;
  });
  return { tris: Math.round(n), meshes };
}
function isUnder(o, root) { for (let p = o; p; p = p.parent) if (p === root) return true; return false; }

const rows = [];
const want = process.argv.includes('--trees') ? (id) => true : (id) => !id.startsWith('county-tree-') || /white-oak|white-pine|dogwood/.test(id);
for (const o of catalog.objects) {
  if (!want(o.id)) continue;
  const props = o.param_schema.properties;
  const hasV2 = V2_BUILDERS[o.id] || (o.id.startsWith('county-tree-') && V2_BUILDERS['county-native-tree']);
  const models = hasV2 ? ['v1', 'v2'] : ['v1'];
  for (const model of models) {
    const lods = model === 'v2' || o.id.includes('tree') ? ['near', 'mid', 'far'] : ['near'];
    for (const lod of lods) {
      const obj = await BUILDERS[o.id]({ model, lod, track: false });   // train: without the display track
      rows.push({ id: o.id, model, lod, ...tris(obj) });
    }
  }
}
for (const r of rows) console.log(`${r.id.padEnd(34)} ${r.model} ${r.lod.padEnd(5)} ${String(r.tris).padStart(7)} tris ${String(r.meshes).padStart(4)} meshes`);
const j = process.argv.indexOf('--json');
if (j > 0) writeFileSync(process.argv[j + 1], JSON.stringify(rows, null, 1));
