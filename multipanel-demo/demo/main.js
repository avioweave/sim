// main.js - the demo page: a tiny pretend autopilot driven by one or more multi panels.
//
//   index.html            real panels (Chrome / Edge): click Connect panel, pick the panel
//   index.html?mock=1     two pretend panels (add &panels=4 for four): click Connect panel once per panel, then
//                         click the pictures to work their switches
// Without any panel the page shows a pretend panel ("preview") you can click, so it works everywhere.
import { MultiPanels, createMockMultiPanels } from '../src/index.js';
import { createAutopilot, turnKnob, pressButton, setAutoThrottle, moveFlaps, turnTrim, displayFor, step } from './autopilot.js';
import { drawPicture, hitTest, PICTURE_W, PICTURE_H } from './picture.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const mockCount = params.has('mock') ? Math.max(1, Math.min(8, Number(params.get('panels')) || 2)) : 0;
const bus = mockCount ? createMockMultiPanels(mockCount) : null;
const panels = new MultiPanels(bus ? { hid: bus.hid } : {});
const ap = createAutopilot();
const canUseHid = !!bus || (MultiPanels.support().hid && MultiPanels.support().secure);

// ---------------------------------------------------------------- what the panel controls do
function wire(panel, label) {
  panel.userData.trimTurns = 0;
  panel.addEventListener('mode', (e) => log(`${label}: selector → ${e.detail.mode}`));
  panel.addEventListener('knob', (e) => { turnKnob(ap, panel.mode, e.detail.delta); log(`${label}: knob ${e.detail.delta > 0 ? '+1 (clockwise)' : '-1'}${panel.mode ? '' : ' (turn the selector once first)'}`); });
  panel.addEventListener('button', (e) => { if (e.detail.pressed) { pressButton(ap, e.detail.control); } log(`${label}: ${e.detail.control} ${e.detail.pressed ? 'pressed' : 'released'}`); });
  panel.addEventListener('autothrottle', (e) => { setAutoThrottle(ap, e.detail.armed); log(`${label}: auto throttle ${e.detail.armed ? 'ARM' : 'OFF'}`); });
  panel.addEventListener('flaps', (e) => { moveFlaps(ap, e.detail.position); log(`${label}: flaps lever ${e.detail.position}`); });
  panel.addEventListener('trim', (e) => { turnTrim(ap, e.detail.delta); panel.userData.trimTurns += e.detail.delta; log(`${label}: trim ${e.detail.delta > 0 ? 'nose up' : 'nose down'}`); });
  panel.addEventListener('error', (e) => log(`${label}: ⚠ ${e.detail.message}`));
}

// Mouse on a picture -> the pretend panel's switches (only pretend panels can be clicked; a real one is mirrored)
function clickable(canvas, mock) {
  let held = null;
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * PICTURE_W / r.width, (e.clientY - r.top) * PICTURE_H / r.height]; };
  canvas.addEventListener('pointerdown', (e) => {
    const hit = hitTest(...pos(e));
    if (!hit) return;
    if (hit.kind === 'mode') mock.setMode(hit.mode);
    if (hit.kind === 'knob') mock.turn(hit.delta);
    if (hit.kind === 'trim') mock.trim(hit.delta);
    if (hit.kind === 'autothrottle') mock.autoThrottle(!(mock.bytes[1] & 0x80));
    if (hit.kind === 'button') { mock.press(hit.name); held = () => mock.release(hit.name); }
    if (hit.kind === 'flaps') { mock.flaps(hit.position); held = () => mock.flaps('center'); }   // spring-loaded
  });
  const letGo = () => { if (held) { held(); held = null; } };
  canvas.addEventListener('pointerup', letGo);
  canvas.addEventListener('pointerleave', letGo);
}

// ---------------------------------------------------------------- one card per connected panel
panels.addEventListener('connect', (e) => {
  const panel = e.detail.panel;
  const mock = bus?.panels.find((m) => m.hidDevice === panel.hidDevice);
  const card = document.createElement('div');
  card.className = 'card';
  card.innerHTML = `<h3></h3> <button type="button" class="identify" title="Shows this panel's number on its own display for 3 seconds">Identify</button>
    <button type="button" class="forget" title="Disconnect this panel and make the browser forget it">Disconnect &amp; forget</button>
    <p class="hint"></p><canvas width="${PICTURE_W}" height="${PICTURE_H}"></canvas>`;
  card.querySelector('h3').textContent = `Multi panel “${panel.id}”${mock ? ' (pretend)' : ''}`;
  card.querySelector('.identify').onclick = () => panel.identify();
  card.querySelector('.forget').onclick = () => panels.forget(panel).catch((err) => log('⚠ ' + err.message));
  panel.userData.card = card;
  panel.userData.ctx = card.querySelector('canvas').getContext('2d');
  if (mock) clickable(card.querySelector('canvas'), mock);
  wire(panel, panel.id);
  $('panelList').append(card);
  $('previewBox').hidden = true;                 // real (or pretend) panels replace the preview
  log(`${panel.id} connected`);
});
panels.addEventListener('disconnect', (e) => {
  e.detail.panel.userData.card?.remove();
  $('previewBox').hidden = panels.panels.length > 0;
  log(`${e.detail.panel.id} disconnected`);
});
panels.addEventListener('error', (e) => log('⚠ ' + e.detail.message));

// ---------------------------------------------------------------- the preview: a pretend panel for everyone
const previewBus = createMockMultiPanels(1);
const previewPanels = new MultiPanels({ hid: previewBus.hid });
const preview = await previewPanels.connect();
wire(preview, 'preview');
preview.userData.ctx = $('preview').getContext('2d');
clickable($('preview'), previewBus.panels[0]);
previewBus.panels[0].setMode('ALT');

// ---------------------------------------------------------------- buttons on the page
$('connectBox').hidden = !canUseHid;
$('noHid').hidden = canUseHid;
$('connect').onclick = async () => {
  try { await panels.connect(); } catch (err) { if (err.name !== 'NotFoundError') log('⚠ ' + err.message); }
};
$('forgetAll').onclick = () => panels.forgetAll().then(() => log('All panels disconnected and forgotten.')).catch((err) => log('⚠ ' + err.message));
if (canUseHid) panels.reconnect();               // panels allowed on an earlier visit come back with no click

// ---------------------------------------------------------------- 10 times a second: fly, show, draw
function tick() {
  step(ap, 0.1);
  const all = [...panels.panels, ...($('previewBox').hidden ? [] : [preview])];
  for (const p of all) {
    const d = displayFor(ap, p.mode);
    p.setDisplay(d.top, d.bottom);               // unchanged values are not sent again, so this is cheap
    p.setLeds(ap.lights);
    drawPicture(p.userData.ctx, { state: p.state, shown: p.shown, trimTurns: p.userData.trimTurns });
    const hint = p.userData.card?.querySelector('.hint');
    if (hint) hint.textContent = p.mode ? `Selector on ${p.mode}.` : 'Turn the mode selector once so the page knows where it points (the panel only reports changes).';
  }
  const pl = ap.plane, s = ap.selected;
  $('readout').textContent = `Airplane: ${Math.round(pl.alt).toLocaleString('en-US')} ft · ${Math.round(pl.vs)} ft/min · ${Math.round(pl.ias)} kt · heading ${String(Math.round(pl.hdg)).padStart(3, '0')}°` +
    `  |  Selected: ALT ${s.ALT} · VS ${s.VS} · IAS ${s.IAS} · HDG ${String(s.HDG).padStart(3, '0')} · CRS ${String(s.CRS).padStart(3, '0')}` +
    `  |  Auto throttle ${ap.autoThrottle ? 'ARM' : 'OFF'} · flaps ${ap.flaps} · trim ${ap.trim > 0 ? '+' : ''}${ap.trim}`;
}
setInterval(tick, 100);
tick();

function log(text) {
  const logList = $('log');
  const li = document.createElement('li'); li.textContent = text;
  logList.prepend(li);
  while (logList.children.length > 14) logList.lastChild.remove();
}

// for tests and the browser console
window.demo = { ap, panels, bus, preview, previewBus, tick };
