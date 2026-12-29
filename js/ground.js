// Which ground the terrain shows, and the glue that loads a map package for it (material.js does the work).
//   aerial    photo textures from the live server (owner's sim only; never in the static demo)
//   material  ground classes from an AvioWeave map package (grass, forest, fields, asphalt, water, ...)
//   shaded    height/slope colours (sitemode.js groundColor), the old static look
// Picked from ?ground=, then the saved setting, then: aerial if the server has it, else material if a maps base is
// configured, else shaded. The maps base URL (root of an avioweave-maps collection) comes from ?maps=<url> or the
// tile manifest's `maps.base` (relative to the site base). Cell URLs are computed from coordinates (material.js).
// Pure functions first (node-tested in tests/js/material.test.mjs).
import { MaterialMap, MaterialGround } from './material.js';

export const GROUND_MODES = ['aerial', 'material', 'shaded'];

export function mapsBase(manifest, search = '') {
  const q = new URLSearchParams(search).get('maps');
  if (q === '0') return null;
  return q || manifest?.maps?.base || null;
}

export function groundMode({ hasAerial, hasMaterials, search = '', saved = '' }) {
  const ok = (m) => (m === 'aerial' && hasAerial) || (m === 'material' && hasMaterials) || m === 'shaded';
  const q = new URLSearchParams(search).get('ground');
  if (q && ok(q)) return q;
  if (saved && ok(saved)) return saved;
  return hasAerial ? 'aerial' : hasMaterials ? 'material' : 'shaded';
}

// Load the package (if any), hook it into the terrain, add its credit, wire the Settings select. Never throws: a
// missing or broken package leaves the height/slope shading.
export async function loadGround(app, manifest, base) {
  const rel = mapsBase(manifest, globalThis.location?.search || '');
  let ground = null;
  if (rel) {
    try {
      const url = new URL(rel, new URL(base, globalThis.location.href)).href;
      const map = await MaterialMap.load(url);
      ground = new MaterialGround(map);
      ground.enabled = app.groundMode === 'material';
      app.terrain.ground = ground;
      app.credits?.push({
        layer: 'Ground materials (AvioWeave maps cells)',
        source: 'Ground classes (grass, forest, fields, pavement, water, ...) detected from USDA NAIP aerial imagery with '
          + 'OpenStreetMap and NLCD 2021 by avioweave-terrain; no photos are shipped, only the classes',
        license: 'ODbL 1.0 (derived from OpenStreetMap); NAIP and NLCD are public domain',
        credit: '© OpenStreetMap contributors; USDA FSA NAIP; MRLC NLCD',
        link: 'https://www.openstreetmap.org/copyright',
      });
    } catch (e) {
      console.warn('maps not loaded, ground stays height/slope shaded:', e.message || e);
    }
  }
  bindSetting(app, ground);
  return ground;
}

function bindSetting(app, ground) {
  const sel = globalThis.document?.querySelector('#settingsForm [name=ground]');
  if (!sel) return;
  for (const o of sel.options) o.hidden = (o.value === 'aerial' && !app.hasAerial) || (o.value === 'material' && !ground);
  sel.value = app.groundMode;
  sel.addEventListener('change', () => {
    const v = sel.value, was = app.groundMode;
    app.settings.ground = v;
    try { localStorage.setItem('county-sim-settings', JSON.stringify(app.settings)); } catch { /* private mode */ }
    if (v === 'aerial' || was === 'aerial') { globalThis.location.reload(); return; }   // photo textures load per tile: reload
    app.groundMode = v;
    if (ground) ground.enabled = v === 'material';
  });
}
