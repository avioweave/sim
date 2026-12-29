// Track activity from the avioweave-terrain track graph (edge `usage`, carried into railnet.json as `activity`):
// 'active' | 'light' | 'disused' | 'unknown' (or absent = not assessed). Kept in one small module so the look can move
// to the railroad models library with the rest of the track rendering.
//
//  - trackLook(edge): tint for the ballast vertex colors and a rail color; null = the normal look.
//  - trafficAllowed(edge, opts): generated (non-player) traffic stays off disused and unverified (review) track unless
//    asked; the player can still drive every track.

const LOOKS = {
  // rusty rails, dark weathered ballast with a green cast (weeds); light use: slightly rusty, a little darker
  disused: { ballast: [0.66, 0.66, 0.52], rail: 0x7a4a2e, railTop: 0x86593c },
  light: { ballast: [0.88, 0.85, 0.79], rail: 0x857565, railTop: 0x9d8f80 },
};

export function trackLook(edge) {
  return (edge && LOOKS[edge.activity]) || null;
}

export function trafficAllowed(edge, opts = {}) {
  if (!edge) return false;
  if (edge.review && !opts.review) return false;
  if (edge.activity === 'disused' && !opts.disused) return false;
  return true;
}

export function activityLabel(edge) {
  return edge && (edge.activity === 'disused' || edge.activity === 'light') ? ` (${edge.activity === 'light' ? 'light use' : 'disused'})` : '';
}
