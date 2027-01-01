// patch.js - one safe way to teach a built-in three.js material new shader code.
//
// Nearly every AvioWeave repo hand-writes the same onBeforeCompile pattern: replace '#include <common>' to declare
// uniforms, replace another include to add code, set customProgramCacheKey. A few of them also chain the previous
// hook (sim weather.js / retro.js, hangar surface-detail.js) and the rest silently overwrite it. patchMaterial does
// the chaining, the cache key and the bookkeeping in one place, and records any include it could not find (a three.js
// update can rename a chunk), so tests can prove every patch still lands.

const DONE = Symbol.for('avioweave.materials.patches');

/**
 * Add shader code to a built-in material (MeshStandardMaterial, MeshLambertMaterial, MeshBasicMaterial ...).
 *
 *   key          unique name of this patch; it joins the program cache key, and a material patched twice with the
 *                same key is left alone (idempotent)
 *   uniforms     { name: { value } } objects, shared by reference (change .value later; no recompile)
 *   defines      extra #defines for this material (merged into material.defines)
 *   vertexPars   GLSL added after '#include <common>' of the vertex shader (attributes, varyings, functions)
 *   fragmentPars GLSL added after '#include <common>' of the fragment shader
 *   vertex       { '<chunk>': code | { before, after, replace } }   code alone means `after`
 *   fragment     same for the fragment shader
 *
 * Returns the material. Missing anchors are listed in material.userData.awPatchMissing (and warned once).
 */
export function patchMaterial(material, { key, uniforms = {}, defines = null, vertexPars = '', fragmentPars = '', vertex = {}, fragment = {} } = {}) {
  if (!material || !key) throw new TypeError('patchMaterial(material, { key, ... }) needs a material and a key');
  const done = material.userData[DONE] || (material.userData[DONE] = []);
  if (done.includes(key)) return material;
  done.push(key);
  if (defines) material.defines = { ...(material.defines || {}), ...defines };
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.onBeforeCompile = function (shader, renderer) {
    if (prev && prev !== Object.getPrototypeOf(material).onBeforeCompile) prev.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    const missing = [];
    shader.vertexShader = inject(shader.vertexShader, vertexPars, vertex, missing, 'vertex');
    shader.fragmentShader = inject(shader.fragmentShader, fragmentPars, fragment, missing, 'fragment');
    if (missing.length) {
      material.userData.awPatchMissing = [...new Set([...(material.userData.awPatchMissing || []), ...missing.map((m) => `${key}:${m}`)])];
      if (!material.userData.awPatchWarned) { material.userData.awPatchWarned = true; console.warn(`@avioweave/materials: ${key} could not find ${missing.join(', ')}`); }
    }
  };
  material.customProgramCacheKey = function () {
    const base = prevKey ? prevKey.call(this) : '';
    return (base ? base + '|' : '') + 'aw:' + key;
  };
  material.needsUpdate = true;
  return material;
}

/** The keys of every patch on a material, in the order they were added. */
export function patchesOf(material) { return [...(material?.userData?.[DONE] || [])]; }

function inject(src, pars, edits, missing, stage) {
  let out = src;
  if (pars) {
    if (out.includes('#include <common>')) out = out.replace('#include <common>', '#include <common>\n' + pars);
    else missing.push(`${stage}:<common>`);
  }
  for (const [chunk, edit] of Object.entries(edits)) {
    const anchor = chunk.startsWith('#') || chunk.startsWith('void main') ? chunk : `#include <${chunk}>`;
    if (!out.includes(anchor)) { missing.push(`${stage}:${anchor}`); continue; }
    const e = typeof edit === 'string' ? { after: edit } : edit;
    const body = e.replace != null ? e.replace : anchor;
    out = out.replace(anchor, `${e.before ? e.before + '\n' : ''}${body}${e.after ? '\n' + e.after : ''}`);
  }
  return out;
}

/**
 * Run a material's onBeforeCompile against three's own ShaderLib source, without a renderer: returns
 * { vertexShader, fragmentShader, uniforms, missing }. Used by the tests (and handy when debugging a patch).
 */
export function previewPatch(material, ShaderLib) {
  const lib = { MeshStandardMaterial: 'standard', MeshPhysicalMaterial: 'physical', MeshLambertMaterial: 'lambert', MeshPhongMaterial: 'phong', MeshBasicMaterial: 'basic', PointsMaterial: 'points', SpriteMaterial: 'sprite', MeshMatcapMaterial: 'matcap', MeshToonMaterial: 'toon' }[material.type];
  if (!lib) throw new Error(`previewPatch: no ShaderLib entry for ${material.type}`);
  const shader = { vertexShader: ShaderLib[lib].vertexShader, fragmentShader: ShaderLib[lib].fragmentShader, uniforms: {} };
  delete material.userData.awPatchMissing;
  const warn = console.warn; console.warn = () => {};
  try { material.onBeforeCompile(shader, null); } finally { console.warn = warn; }
  return { ...shader, missing: material.userData.awPatchMissing || [] };
}
