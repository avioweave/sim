// screens/input-test.js - a setup and debugging screen: a simple picture of the panel's controls that lights up
// the moment you press a button or turn a knob.
//
//   const test = createInputTest(panel);          // listens to the panel's buttons and knobs
//   test.onChange = () => redraw();                // called on every press / turn, so the page can redraw at once
//   test.draw(ctx);                                // paint it on any 320x240 canvas (page mirror or panel screen)
//
// Show the same canvas on the page and on the panel: even if the panel's screen stays dark, the page mirror tells
// you whether the buttons and knobs reach the browser. Each button press also switches that button's own light on or
// off, which tests the LEDs (set test.toggleLeds = false to turn that off).
//
// The layout follows the hardware (checked on a real panel): S1-S6 run down the left edge of the screen (each with
// an LED); below the screen sit the left knob (bottom left), the UP/DOWN page buttons stacked in the middle
// (LEDs 7 and 8) and the right knob (bottom right). Each knob is a single ring: the panel reports one pair of bits
// per knob (clockwise / counter-clockwise), with no separate inner and outer ring.

const BUTTON_ORDER = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];

// Where everything is drawn on the 320x240 screen (exported so tests can check the layout).
// The knobs and the arrows share one row at the bottom; the text lines sit above them, centered on the area right
// of the S buttons; the knob labels end well above the exit hint at the bottom edge.
export const LAYOUT = {
  soft: { x: 6, y: 8, w: 44, h: 26, step: 38 },        // S1-S6, one below the other
  textX: 188,                                          // center of the free area right of the S buttons
  leftKnob: { x: 100, y: 160, r: 32 },
  rightKnob: { x: 276, y: 160, r: 32 },
  up: { x: 162, y: 131, w: 52, h: 26 },                // UP above DOWN, centered between the knobs
  down: { x: 162, y: 163, w: 52, h: 26 },
  exitHintY: 228,
};
const NICE = { LEFT: 'Left knob', RIGHT: 'Right knob', UP: 'Up button', DOWN: 'Down button' };

export function createInputTest(panel = null) {
  const test = {
    held: new Set(),                     // buttons held down right now
    knobs: { left: 0, right: 0 },        // clicks counted since connect (+ = clockwise)
    lastTurn: { left: 0, right: 0 },     // direction of the latest click, shown as an arrow
    flash: { left: 0, right: 0 },        // time of the latest click, so the knob glows briefly
    last: 'Press a button or turn a knob',
    lastMask: 0,
    reports: 0,
    leds: null,                          // Map of LED index -> on (taken from the panel)
    toggleLeds: true,                    // each press switches that button's light, so the LEDs can be tested
    onChange: null,
    panel: null,
    /** true while UP and DOWN are both held: apps use it as "leave the input test" */
    get wantsExit() { return this.held.has('UP') && this.held.has('DOWN'); },

    attach(p) {
      this.panel = p;
      this.leds = p.leds;
      p.addEventListener('input', (e) => { this.lastMask = e.detail.mask; this.reports++; this.onChange?.(); });
      p.addEventListener('button', (e) => {
        const { control, pressed } = e.detail;
        if (pressed) this.held.add(control); else this.held.delete(control);
        this.last = `${NICE[control] || control + ' button'}: ${pressed ? 'pressed' : 'released'}`;
        // LED test: each press switches that button's own light on or off (S1-S6 = LEDs 1-6, UP = 7, DOWN = 8)
        const led = control === 'UP' ? 7 : control === 'DOWN' ? 8 : BUTTON_ORDER.indexOf(control) + 1;
        if (pressed && led > 0 && this.toggleLeds && p.setLed) {
          const on = !p.leds?.get(led);
          p.setLed(led, on);
          this.last += `, light ${on ? 'on' : 'off'}`;
        }
        this.onChange?.();
      });
      p.addEventListener('knob', (e) => {
        const { knob, delta } = e.detail;
        this.knobs[knob] += delta;
        this.lastTurn[knob] = delta;
        this.flash[knob] = Date.now();
        this.last = `${NICE[knob.toUpperCase()]}: ${delta > 0 ? '+1 (clockwise)' : '-1 (counter-clockwise)'}`;
        this.onChange?.();
      });
      return this;
    },

    draw(ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#0b0f14';
      ctx.fillRect(0, 0, 320, 240);
      const led = (i) => !!this.leds?.get(i);

      const L = LAYOUT;
      // S1-S6 down the left edge, where the real buttons sit next to the screen
      BUTTON_ORDER.forEach((name, i) => {
        drawButton(ctx, L.soft.x, L.soft.y + i * L.soft.step, L.soft.w, L.soft.h, name, this.held.has(name), led(i + 1));
      });
      // bottom row, as on the panel: left knob, UP over DOWN in the middle, right knob
      const now = Date.now();
      drawKnob(ctx, L.leftKnob, 'LEFT', this.knobs.left, this.lastTurn.left, now - this.flash.left < 250);
      drawButton(ctx, L.up.x, L.up.y, L.up.w, L.up.h, '▲ UP', this.held.has('UP'), led(7));
      drawButton(ctx, L.down.x, L.down.y, L.down.w, L.down.h, '▼ DN', this.held.has('DOWN'), led(8));
      drawKnob(ctx, L.rightKnob, 'RIGHT', this.knobs.right, this.lastTurn.right, now - this.flash.right < 250);

      // title, last event, raw report and LED state above them
      const x = L.textX, maxW = 240;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#8b98a5'; ctx.font = '600 12px system-ui, sans-serif';
      ctx.fillText(`INPUT TEST${this.panel ? ' · ' + this.panel.id : ''}`, x, 14, maxW);
      ctx.fillStyle = '#ffd166'; ctx.font = '600 14px system-ui, sans-serif';
      ctx.fillText(this.last, x, 40, maxW);
      ctx.fillStyle = '#9fd2ff'; ctx.font = '500 11px ui-monospace, monospace';
      ctx.fillText(`raw 0x${this.lastMask.toString(16).padStart(4, '0')} · reports ${this.reports}`, x, 64, maxW);
      const ledText = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => (led(i) ? '●' : '○')).join(' ');
      ctx.fillText(`LEDs 1-8  ${ledText}`, x, 82, maxW);
      ctx.fillStyle = '#5d6b78'; ctx.font = '500 10px system-ui, sans-serif';
      ctx.fillText('hold UP + DOWN together to leave this screen', x, L.exitHintY, maxW);
      if (this.panel && !this.panel.buttonsConnected) {
        ctx.fillStyle = '#ff8c6a'; ctx.font = '600 11px system-ui, sans-serif';
        ctx.fillText('buttons not linked yet: click “allow knobs & buttons” on the page', x, 102, maxW);
      }
      ctx.restore();
    },
  };
  if (panel) test.attach(panel);
  return test;
}

function drawButton(ctx, x, y, w, h, label, down, ledOn) {
  ctx.fillStyle = down ? '#ffd166' : '#1f2a36';
  ctx.strokeStyle = down ? '#fff' : '#3a4756';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 5); ctx.fill(); ctx.stroke();
  ctx.fillStyle = down ? '#000' : '#e6edf3';
  ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2 + (ledOn !== undefined ? 4 : 0), y + h / 2);
  // the button's LED: a small dot on its left
  ctx.fillStyle = ledOn ? '#7dff6a' : '#24303c';
  ctx.beginPath(); ctx.arc(x + 8, y + h / 2, 3.5, 0, 2 * Math.PI); ctx.fill();
}

function drawKnob(ctx, { x: cx, y: cy, r }, name, count, lastDir, glowing) {
  ctx.fillStyle = glowing ? '#3b5d80' : '#1f2a36';
  ctx.strokeStyle = glowing ? '#ffd166' : '#3a4756';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
  // a pointer that moves one notch (15 degrees) per click, so you can watch it turn
  const a = -Math.PI / 2 + count * (Math.PI / 12);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r * 0.35, cy + Math.sin(a) * r * 0.35); ctx.lineTo(cx + Math.cos(a) * r * 0.85, cy + Math.sin(a) * r * 0.85); ctx.stroke();
  ctx.lineCap = 'butt';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e6edf3'; ctx.font = '700 15px system-ui, sans-serif';
  ctx.fillText(`${count > 0 ? '+' : ''}${count}`, cx, cy + 2);
  ctx.fillStyle = '#8b98a5'; ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillText(`${name} ${lastDir > 0 ? '↻' : lastDir < 0 ? '↺' : ''}`, cx, cy + r + 11);
}
