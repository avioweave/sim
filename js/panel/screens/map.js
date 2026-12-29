// Overhead map of the roads, railway and the vehicle, from the vector tiles the sim already has loaded around the
// camera (no extra downloads). Left knob zooms (150 m to 2.5 km across half the screen); pressing this screen's
// soft button again flips between north-up and track-up.
import { SCREEN_W, SCREEN_H, TAU, corner } from '../draw.js';

const ZOOMS = [150, 300, 600, 1200, 2500];      // metres from the vehicle to the edge of the map circle
const CX = 178, CY = 124, RPX = 112;            // map centre and radius on the screen (pixels)

function roadStyle(speed) {
  if (speed >= 55) return ['#ff9f3a', 3];       // highways
  if (speed >= 40) return ['#ffd166', 2.2];     // main roads
  return ['#c8d0d8', 1.2];                      // local streets
}

export default {
  id: 'map', title: 'Map', short: 'MAP', vehicles: ['plane', 'santa', 'car', 'train', 'canoe'],
  draw(ctx, s, p) {
    const zoom = ZOOMS[p.mapZoom ?? 2];
    const trackUp = !!p.trackUp;
    const k = RPX / zoom;                       // pixels per metre
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0b1a12'; ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
    ctx.beginPath(); ctx.arc(CX, CY, RPX, 0, TAU); ctx.clip();
    ctx.fillStyle = '#12261a'; ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
    ctx.translate(CX, CY);
    if (trackUp) ctx.rotate(-s.heading);
    // world (east, north) -> map pixels: north is up (screen y grows downward)
    const X = (e) => (e - s.e) * k, Y = (n) => -(n - s.n) * k;
    const reach = zoom * 1.5;
    const tiles = s.vec ? [...s.vec.tiles.values()].filter((t) => t.state === 'loaded' && t.data) : [];
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // railway: dashed brown
    ctx.strokeStyle = '#b08a5a'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
    for (const t of tiles) for (const c of t.data.rail || []) drawLine(ctx, c, X, Y, s, reach);
    ctx.setLineDash([]);
    // roads, local first so main roads draw on top
    for (const minSpeed of [0, 40, 55]) {
      for (const t of tiles) {
        for (const [, , speed, c] of t.data.roads || []) {
          const sp = speed || 25;
          if ((minSpeed === 0 && sp >= 40) || (minSpeed === 40 && (sp < 40 || sp >= 55)) || (minSpeed === 55 && sp < 55)) continue;
          if (zoom >= 2500 && sp < 40) continue;   // widest zoom: main roads only (local streets would be a blur)
          const [col, w] = roadStyle(sp);
          ctx.strokeStyle = col; ctx.lineWidth = w;
          drawLine(ctx, c, X, Y, s, reach);
        }
      }
    }
    ctx.restore();
    // the vehicle: an arrow in the centre pointing the way it goes
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.translate(CX, CY);
    ctx.rotate(trackUp ? 0 : s.heading);
    ctx.fillStyle = '#ff5a4a'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(8, 8); ctx.lineTo(0, 4); ctx.lineTo(-8, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    // rim with the north marker
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = '#3a4756'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(CX, CY, RPX, 0, TAU); ctx.stroke();
    const na = (trackUp ? -s.heading : 0) - Math.PI / 2;
    ctx.fillStyle = '#ffd166'; ctx.font = '700 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', CX + Math.cos(na) * (RPX - 10), CY + Math.sin(na) * (RPX - 10));
    ctx.restore();
    const scale = zoom >= 1000 ? `${(zoom / 1000).toFixed(zoom % 1000 ? 1 : 0)} km` : `${zoom} m`;
    corner(ctx, `${trackUp ? 'track up' : 'north up'} · radius ${scale}`, 'tr', '#9fd2ff');
    corner(ctx, tiles.length ? 'left knob: zoom' : 'map data loading…', 'br', '#8b98a5');
  },
  onKnob(delta, s, p) { p.mapZoom = Math.max(0, Math.min(ZOOMS.length - 1, (p.mapZoom ?? 2) - delta)); },  // clockwise = zoom in
  onButton(s, p) { p.trackUp = !p.trackUp; },
};

// one polyline from flat [e0, n0, e1, n1, ...]; skips segments far outside the map
function drawLine(ctx, c, X, Y, s, reach) {
  let pen = false;
  ctx.beginPath();
  for (let i = 0; i + 1 < c.length; i += 2) {
    const far = Math.abs(c[i] - s.e) > reach || Math.abs(c[i + 1] - s.n) > reach;
    if (far) { pen = false; continue; }
    if (pen) ctx.lineTo(X(c[i]), Y(c[i + 1])); else { ctx.moveTo(X(c[i]), Y(c[i + 1])); pen = true; }
  }
  ctx.stroke();
}
