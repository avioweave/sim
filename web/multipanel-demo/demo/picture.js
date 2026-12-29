// picture.js - a simple 2D picture of the multi panel (not to scale) that mirrors what the library reports and
// what the panel was last sent: selector, ARM switch, flaps lever, pressed buttons, both 5-digit rows, button lights.
// hitTest() turns a click on the picture into a control, so the demo can drive pretend panels with the mouse.
export const PICTURE_W = 900, PICTURE_H = 320;

const RED = '#ff4a2f', RED_OFF = '#331410', GREEN = '#6dff86', GREEN_OFF = '#1e3323';
const SELECTOR = { x: 95, y: 135, r: 34, labelR: 66 };
const MODE_ANGLES = { ALT: 195, VS: 232, IAS: 270, HDG: 308, CRS: 345 };   // degrees, screen coordinates
const DISPLAY = { x: 185, y: 40, w: 320, h: 165 };
const KNOB = { x: 585, y: 125, r: 46 };
const BUTTON_NAMES = ['AP', 'HDG', 'NAV', 'IAS', 'ALT', 'VS', 'APR', 'REV'];
const BUTTON = { x: 40, y: 238, w: 56, h: 52, gap: 70 };
const ARM = { x: 690, y: 50, w: 70, h: 100 };
const FLAPS = { x: 690, y: 180, w: 70, h: 115 };
const TRIM = { x: 800, y: 50, w: 60, h: 245 };

const at = (deg, r) => [SELECTOR.x + Math.cos(deg * Math.PI / 180) * r, SELECTOR.y + Math.sin(deg * Math.PI / 180) * r];
const inBox = (b, x, y) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
const buttonBox = (i) => ({ x: BUTTON.x + i * BUTTON.gap, y: BUTTON.y, w: BUTTON.w, h: BUTTON.h });

/**
 * Draw the panel.
 * view: { state: panel.state ({ mode, buttons, autoThrottle, flaps }), shown: { top, bottom, leds } | null,
 *         trimTurns: number (moves the wheel's ridges), title }
 */
export function drawPicture(ctx, view) {
  const st = view.state || { mode: null, buttons: {}, autoThrottle: false, flaps: 'center' };
  const shown = view.shown || { top: '     ', bottom: '     ', leds: {} };
  ctx.save();
  ctx.fillStyle = '#16191d'; roundRect(ctx, 0, 0, PICTURE_W, PICTURE_H, 18); ctx.fill();
  ctx.strokeStyle = '#3a4048'; ctx.lineWidth = 2; ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

  // mode selector: five labels in an arc, the pointer aims at the reported position
  for (const [mode, deg] of Object.entries(MODE_ANGLES)) {
    const [x, y] = at(deg, SELECTOR.labelR);
    ctx.fillStyle = st.mode === mode ? '#ffd166' : '#8b949e';
    ctx.font = `${st.mode === mode ? 700 : 500} 14px system-ui, sans-serif`;
    ctx.fillText(mode, x, y);
  }
  disc(ctx, SELECTOR.x, SELECTOR.y, SELECTOR.r, '#2b3036');
  if (st.mode) {
    const [px, py] = at(MODE_ANGLES[st.mode], SELECTOR.r - 6);
    ctx.strokeStyle = '#f0f0f0'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(SELECTOR.x, SELECTOR.y); ctx.lineTo(px, py); ctx.stroke();
  } else { ctx.fillStyle = '#8b949e'; ctx.font = '12px system-ui'; ctx.fillText('?', SELECTOR.x, SELECTOR.y); }

  // display window: the label the panel lights by itself for the selector, then five digits per row
  ctx.fillStyle = '#050505'; roundRect(ctx, DISPLAY.x, DISPLAY.y, DISPLAY.w, DISPLAY.h, 8); ctx.fill();
  const lit = shown.top.trim() || shown.bottom.trim();        // per fpanels an all-blank report also darkens the labels
  const topLabel = st.mode === 'VS' ? 'ALT' : st.mode || '';
  const bottomLabel = st.mode === 'ALT' || st.mode === 'VS' ? 'VS' : '';
  ctx.font = '700 15px system-ui, sans-serif'; ctx.fillStyle = lit ? RED : RED_OFF;
  ctx.fillText(lit ? topLabel : '', DISPLAY.x + 32, DISPLAY.y + 45);
  ctx.fillText(lit ? bottomLabel : '', DISPLAY.x + 32, DISPLAY.y + 120);
  row(ctx, shown.top, DISPLAY.x + 70, DISPLAY.y + 15);
  row(ctx, shown.bottom, DISPLAY.x + 70, DISPLAY.y + 90);

  // tuning knob
  disc(ctx, KNOB.x, KNOB.y, KNOB.r, '#2b3036');
  disc(ctx, KNOB.x, KNOB.y, KNOB.r - 12, '#3a4048');
  ctx.fillStyle = '#c9d1d9'; ctx.font = '600 22px system-ui';
  ctx.fillText('↺', KNOB.x - 24, KNOB.y); ctx.fillText('↻', KNOB.x + 24, KNOB.y);

  // eight buttons, each with its light along the top edge
  BUTTON_NAMES.forEach((name, i) => {
    const b = buttonBox(i);
    ctx.fillStyle = st.buttons?.[name] ? '#59616b' : '#2b3036'; roundRect(ctx, b.x, b.y, b.w, b.h, 6); ctx.fill();
    ctx.fillStyle = shown.leds?.[name] ? GREEN : GREEN_OFF; roundRect(ctx, b.x + 8, b.y + 6, b.w - 16, 8, 3); ctx.fill();
    ctx.fillStyle = '#e6edf3'; ctx.font = '700 14px system-ui'; ctx.fillText(name, b.x + b.w / 2, b.y + 33);
  });

  // auto throttle ARM / OFF switch and flaps lever
  lever(ctx, ARM, 'AUTO THROTTLE', 'ARM', 'OFF', st.autoThrottle ? -1 : 1);
  lever(ctx, FLAPS, 'FLAPS', 'UP', 'DN', st.flaps === 'up' ? -1 : st.flaps === 'down' ? 1 : 0);

  // pitch trim wheel: ridges move one step per click
  ctx.fillStyle = '#2b3036'; roundRect(ctx, TRIM.x, TRIM.y + 22, TRIM.w, TRIM.h - 40, 10); ctx.fill();
  ctx.strokeStyle = '#59616b'; ctx.lineWidth = 3;
  const shift = (((view.trimTurns || 0) % 4) + 4) % 4 * 5;
  for (let y = TRIM.y + 32 + shift; y < TRIM.y + TRIM.h - 22; y += 20) { ctx.beginPath(); ctx.moveTo(TRIM.x + 8, y); ctx.lineTo(TRIM.x + TRIM.w - 8, y); ctx.stroke(); }
  ctx.fillStyle = '#8b949e'; ctx.font = '600 11px system-ui';
  ctx.fillText('PITCH TRIM', TRIM.x + TRIM.w / 2, TRIM.y - 6);
  ctx.fillText('DN ▲', TRIM.x + TRIM.w / 2, TRIM.y + 10);
  ctx.fillText('UP ▼', TRIM.x + TRIM.w / 2, TRIM.y + TRIM.h - 6);
  ctx.restore();
}

/** What a click at picture coordinates (x, y) would operate, or null. */
export function hitTest(x, y) {
  for (const [mode, deg] of Object.entries(MODE_ANGLES)) {
    const [lx, ly] = at(deg, SELECTOR.labelR);
    if (Math.hypot(x - lx, y - ly) < 20) return { kind: 'mode', mode };
  }
  if (Math.hypot(x - KNOB.x, y - KNOB.y) <= KNOB.r) return { kind: 'knob', delta: x < KNOB.x ? -1 : 1 };
  for (let i = 0; i < BUTTON_NAMES.length; i++) if (inBox(buttonBox(i), x, y)) return { kind: 'button', name: BUTTON_NAMES[i] };
  if (inBox(ARM, x, y)) return { kind: 'autothrottle' };
  if (inBox(FLAPS, x, y)) return { kind: 'flaps', position: y < FLAPS.y + FLAPS.h / 2 + 8 ? 'up' : 'down' };
  if (inBox(TRIM, x, y)) return { kind: 'trim', delta: y < TRIM.y + TRIM.h / 2 ? -1 : 1 };
  return null;
}

// Where each control's middle is, for tests that click the picture.
export function controlPoint(kind, name) {
  if (kind === 'mode') return at(MODE_ANGLES[name], SELECTOR.labelR);
  if (kind === 'knob') return [KNOB.x + (name < 0 ? -20 : 20), KNOB.y];
  if (kind === 'button') { const b = buttonBox(BUTTON_NAMES.indexOf(name)); return [b.x + b.w / 2, b.y + b.h / 2]; }
  if (kind === 'autothrottle') return [ARM.x + ARM.w / 2, ARM.y + ARM.h / 2];
  if (kind === 'flaps') return [FLAPS.x + FLAPS.w / 2, name === 'up' ? FLAPS.y + 35 : FLAPS.y + FLAPS.h - 15];
  if (kind === 'trim') return [TRIM.x + TRIM.w / 2, name < 0 ? TRIM.y + 60 : TRIM.y + TRIM.h - 60];
  return null;
}

// ---------------------------------------------------------------- drawing helpers
// Segments a-g of a 7-segment digit, the usual way: a top, b top right, c bottom right, d bottom, e bottom left,
// f top left, g middle.
const SEGMENTS = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g', ' ': '' };

function row(ctx, text, x, y) { for (let i = 0; i < 5; i++) digit(ctx, text[i] ?? ' ', x + i * 46, y); }

function digit(ctx, ch, x, y) {
  const on = SEGMENTS[ch] ?? '';
  const w = 30, h = 60, t = 6;
  const seg = { a: [x + t, y, w - 2 * t, t], d: [x + t, y + h - t, w - 2 * t, t], g: [x + t, y + h / 2 - t / 2, w - 2 * t, t],
    f: [x, y + t, t, h / 2 - t], b: [x + w - t, y + t, t, h / 2 - t], e: [x, y + h / 2, t, h / 2 - t], c: [x + w - t, y + h / 2, t, h / 2 - t] };
  for (const [name, [sx, sy, sw, sh]] of Object.entries(seg)) { ctx.fillStyle = on.includes(name) ? RED : RED_OFF; ctx.fillRect(sx, sy, sw, sh); }
}

function lever(ctx, box, title, upLabel, downLabel, pos) {
  ctx.fillStyle = '#8b949e'; ctx.font = '600 11px system-ui';
  ctx.fillText(title, box.x + box.w / 2, box.y - 8 + 6);
  ctx.fillText(upLabel, box.x + box.w / 2, box.y + 18);
  ctx.fillText(downLabel, box.x + box.w / 2, box.y + box.h - 6);
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2 + 6;
  ctx.fillStyle = '#2b3036'; ctx.fillRect(cx - 4, box.y + 28, 8, box.h - 46);
  disc(ctx, cx, cy + pos * (box.h / 2 - 30), 11, '#d0d7de');
}

function disc(ctx, x, y, r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
