// Keyboard and mouse as first-class devices (class 'keyboard' / 'mouse'), one each.

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => 'Key' + c);
const DIGITS = '0123456789'.split('').map((c) => 'Digit' + c);
const NUMPAD = [...'0123456789'.split('').map((c) => 'Numpad' + c), 'NumpadAdd', 'NumpadSubtract', 'NumpadMultiply',
  'NumpadDivide', 'NumpadDecimal', 'NumpadEnter'];
const FKEYS = Array.from({ length: 12 }, (_, i) => 'F' + (i + 1));
export const KEY_CODES = [...LETTERS, ...DIGITS, ...NUMPAD, ...FKEYS, 'Space', 'Enter', 'Tab', 'Escape', 'Backspace',
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete',
  'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Backquote', 'Comma',
  'Period', 'Slash', 'CapsLock', 'Pause', 'ScrollLock', 'PrintScreen', 'ContextMenu'];

const isTyping = (t) => !!t && (t.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName));

/**
 * Keyboard adapter. Options: target (default window), shouldPrevent(code, event) -> true to preventDefault
 * (the app prevents keys while capturing; the sim prevents the keys it uses), ignoreTyping (default true).
 */
export function keyboardAdapter({ target = globalThis, shouldPrevent = null, ignoreTyping = true } = {}) {
  const down = new Set();
  const seen = new Set(KEY_CODES);
  let rec = null, hub = null;
  const onDown = (e) => {
    if (ignoreTyping && isTyping(e.target)) return;
    if (!e.code) return;
    if (!seen.has(e.code)) { seen.add(e.code); rec && (rec._controls = null); }
    down.add(e.code);
    if (rec && !e.repeat) hub?.tap(rec, 'key:' + e.code);
    if (shouldPrevent?.(e.code, e)) e.preventDefault();
  };
  const onUp = (e) => { down.delete(e.code); };
  const onBlur = () => down.clear();
  return {
    family: 'keyboard', label: 'Keyboard', builtin: true,
    down,
    start(h) {
      hub = h;
      target.addEventListener?.('keydown', onDown);
      target.addEventListener?.('keyup', onUp);
      target.addEventListener?.('blur', onBlur);
      rec = hub.add({
        class: 'keyboard', family: 'keyboard', name: 'Keyboard', source: 'keyboard', vendorId: 0, productId: 0,
        fixedId: 'keyboard/0000:0000/1', handle: this,
        get controls() { return (this._controls ||= [...seen].map((c) => ({ id: 'key:' + c, kind: 'key', label: c }))); },
        read() { const f = {}; for (const c of down) f['key:' + c] = 1; return f; },
      });
    },
    stop() {
      target.removeEventListener?.('keydown', onDown);
      target.removeEventListener?.('keyup', onUp);
      target.removeEventListener?.('blur', onBlur);
    },
    /** tests: press / release without real events */
    press(code) { down.add(code); seen.add(code); }, release(code) { down.delete(code); },
  };
}

/**
 * Mouse adapter: movement as axes (axis:x / axis:y, about -1..1 per frame at `sensitivity`), buttons 0-4, and the
 * wheel as one-poll presses wheel:up / wheel:down. Listens on `element` (default window). Movement only counts while
 * a button is held unless pointer lock is on, so moving to a menu doesn't turn the camera.
 */
export function mouseAdapter({ element = globalThis, sensitivity = 0.02, needButton = true } = {}) {
  const buttons = new Set();
  let dx = 0, dy = 0, wheelUp = 0, wheelDown = 0;
  const locked = () => !!globalThis.document?.pointerLockElement;
  const onMove = (e) => { if (!needButton || buttons.size || locked()) { dx += e.movementX || 0; dy += e.movementY || 0; } };
  let rec = null, hub = null;
  const onDown = (e) => { buttons.add(e.button); if (rec) hub.tap(rec, `button:${e.button}`); };
  const onUp = (e) => buttons.delete(e.button);
  const onWheel = (e) => { if (e.deltaY < 0) wheelUp++; else if (e.deltaY > 0) wheelDown++; };
  const onBlur = () => buttons.clear();
  const CONTROLS = [
    { id: 'axis:x', kind: 'axis', range: 'centered', label: 'Move left/right' },
    { id: 'axis:y', kind: 'axis', range: 'centered', label: 'Move up/down' },
    ...[0, 1, 2, 3, 4].map((b) => ({ id: `button:${b}`, kind: 'button', label: ['Left', 'Middle', 'Right', 'Back', 'Forward'][b] + ' button' })),
    { id: 'wheel:up', kind: 'wheel', label: 'Wheel up' }, { id: 'wheel:down', kind: 'wheel', label: 'Wheel down' },
  ];
  return {
    family: 'mouse', label: 'Mouse', builtin: true,
    start(h) {
      hub = h;
      element.addEventListener?.('mousemove', onMove);
      element.addEventListener?.('mousedown', onDown);
      element.addEventListener?.('mouseup', onUp);
      element.addEventListener?.('wheel', onWheel, { passive: true });
      globalThis.addEventListener?.('blur', onBlur);
      rec = hub.add({
        class: 'mouse', family: 'mouse', name: 'Mouse', source: 'mouse', vendorId: 0, productId: 0, fixedId: 'mouse/0000:0000/1',
        handle: this, controls: CONTROLS,
        read() {
          const f = { 'axis:x': Math.max(-1, Math.min(1, dx * sensitivity)), 'axis:y': Math.max(-1, Math.min(1, dy * sensitivity)) };
          for (const b of buttons) f[`button:${b}`] = 1;
          if (wheelUp) f['wheel:up'] = 1;
          if (wheelDown) f['wheel:down'] = 1;
          dx = dy = 0; wheelUp = wheelDown = 0;
          return f;
        },
      });
    },
    stop() {
      element.removeEventListener?.('mousemove', onMove);
      element.removeEventListener?.('mousedown', onDown);
      element.removeEventListener?.('mouseup', onUp);
      element.removeEventListener?.('wheel', onWheel);
      globalThis.removeEventListener?.('blur', onBlur);
    },
    press(b) { buttons.add(b); }, release(b) { buttons.delete(b); }, move(x, y) { dx += x; dy += y; },
  };
}
