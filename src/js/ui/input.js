// Input: keyboard (remappable), gamepads (Gamepad API, polled once per frame) and touch controls folded into
// one intent read by the fixed step. Edges (item, hop, pause, menu) latch until consumed so quick taps are never lost.
// Keyboard/touch structure after games/basketball/src/js/input.js (Hot Springs Games, MIT).

export const DEFAULT_KEYS = {
  left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'], push: ['ArrowUp', 'KeyW'], brake: ['ArrowDown', 'KeyS'],
  hop: ['ShiftLeft', 'ShiftRight', 'Space'], item: ['KeyX', 'KeyJ'], back: ['KeyC', 'KeyK'], pause: ['Escape', 'KeyP'],
};
export const KEY_NAMES = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl',
  AltLeft: 'Alt', AltRight: 'Alt', Space: 'Space', Enter: 'Enter', Backspace: 'Backspace', Tab: 'Tab', Escape: 'Esc',
};
export const keyName = (c) => KEY_NAMES[c] || String(c || '').replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ');
export const TIP_SKIP_CODE = 'KeyT';
export const READING_SCREENS = new Set(['credits', 'records', 'help']);
const READ_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);
const isReadingEl = (el) => !!el && (el.dataset?.readRegion != null || el.getAttribute?.('role') === 'region');
export const I = {
  steer: 0, push: 0, pushP: false, brake: false, hop: false, hopP: false, back: false, item: false, itemP: false, pauseP: false,
  menu: { up: false, down: false, left: false, right: false, ok: false, cancel: false },
  autoPush: false, steerAssist: false, padPress: false, last: 'keyboard', touch: { steer: 0, id: null, push: false, brake: false, hop: false, item: false },
};
let binds = JSON.parse(JSON.stringify(DEFAULT_KEYS));
const keys = new Set();
let enabled = true;
const codeToAction = () => { const m = {}; for (const [a, codes] of Object.entries(binds)) for (const c of codes) m[c] = a; return m; };
let map = codeToAction();
export function setBindings(b) { binds = { ...JSON.parse(JSON.stringify(DEFAULT_KEYS)), ...(b || {}) }; map = codeToAction(); }
export function getBindings() { return binds; }
export function isCodeBound(code, b = binds) {
  return Object.values(b || binds).some((codes) => Array.isArray(codes) && codes.includes(code));
}
export function canSkipTipCode(code, b = binds) {
  return code === TIP_SKIP_CODE && !isCodeBound(code, b);
}
export function setEnabled(on) { enabled = on; if (!on) { keys.clear(); clearDriveEdges(); recompute(); } }
const has = (a) => binds[a].some((c) => keys.has(c));

function recompute() {
  const t = I.touch;
  let s = 0;
  if (has('left')) s -= 1;
  if (has('right')) s += 1;
  if (t.id != null) s = t.steer;
  I.steer = s;
  I.push = has('push') || t.push ? 1 : 0;
  I.brake = has('brake') || t.brake;
  I.hop = has('hop') || t.hop;
  I.back = has('back');
  I.item = has('item') || t.item;
}

export function initInput(onKey) {
  window.addEventListener('keydown', (e) => {
    I.last = 'keyboard';
    if (onKey && onKey(e) === true) { e.preventDefault(); return; }
    const m = I.menu;
    const screen = globalThis.document?.body?.dataset?.screen || '';
    // Ignore held cancel before latching so holding Esc/Backspace never pops more than one panel.
    if (e.code === 'Escape' || e.code === 'Backspace') {
      if (e.repeat) { if (screen) e.preventDefault(); return; }
      if (screen) { m.cancel = true; e.preventDefault(); return; }
      m.cancel = true;
    }
    if (screen) {
      // P-N03 / W5-S5-02: with a menu open, never run race bindings; keep Space and Tab native.
      if (e.code === 'Space' || e.code === 'Tab') return;
      const ae = globalThis.document?.activeElement;
      const reading = READING_SCREENS.has(screen) || isReadingEl(ae);
      if (reading && READ_KEYS.has(e.code)) return;
      if (!reading && (e.code === 'ArrowUp' || e.code === 'KeyW')) { m.up = true; e.preventDefault(); return; }
      if (!reading && (e.code === 'ArrowDown' || e.code === 'KeyS')) { m.down = true; e.preventDefault(); return; }
      if (!isReadingEl(ae) && (e.code === 'ArrowLeft' || e.code === 'KeyA')) { m.left = true; e.preventDefault(); return; }
      if (!isReadingEl(ae) && (e.code === 'ArrowRight' || e.code === 'KeyD')) { m.right = true; e.preventDefault(); return; }
      if (screen === 'pause' && map[e.code] === 'pause' && enabled) { e.preventDefault(); if (!e.repeat) I.pauseP = true; }
      return;
    }
    if (e.code === 'ArrowUp' || e.code === 'KeyW') m.up = true;
    if (e.code === 'ArrowDown' || e.code === 'KeyS') m.down = true;
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') m.left = true;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') m.right = true;
    const a = map[e.code];
    if (!a || !enabled) return;
    e.preventDefault();
    if (e.repeat) return;
    keys.add(e.code);
    if (a === 'push') I.pushP = true;
    if (a === 'item') I.itemP = true;
    if (a === 'hop') I.hopP = true;
    if (a === 'pause') I.pauseP = true;
    recompute();
  });
  window.addEventListener('keyup', (e) => { keys.delete(e.code); recompute(); });
  window.addEventListener('blur', () => { releaseAllInputs(); });
}

// Gamepads: standard mapping. A or RT push (RT is analog: a half pull is half the thrust), B or LT brake (C4-16: LT was an item button), RB hop, LB/X item, Y look back,
// Start pause. The stick has a dead zone (PAD_DEAD, was 0.18 with a jump to 0.18 at its edge) that its output starts from, so the
// first nudge past it is a small turn, and a mild curve (PAD_EXPO, was 1 = straight) for fine steering near the middle.
export const PAD_DEAD = 0.18, PAD_EXPO = 1.4, PAD_TRIGGER_DEAD = 0.08;
export const stickCurve = (a) => { const m = Math.abs(a); return m <= PAD_DEAD ? 0 : Math.sign(a) * Math.pow(Math.min(1, (m - PAD_DEAD) / (1 - PAD_DEAD)), PAD_EXPO); };
// Keep unconsumed controller edges separate. Losing permission or a connection
// must not eat a key or a tap sampled before the next physics step.
const padsSeen = new Map();
let padError = false, denied = false, padClear = false;
export function pollGamepads() {
  I.padPress = false;
  let pads;
  try {
    const get = navigator.getGamepads;
    if (get && globalThis.document?.featurePolicy?.allowsFeature('gamepad') !== false) pads = get.call(navigator);
  } catch (error) {
    if (error?.name !== 'SecurityError' && !padError) { console.error(error); padError = true; }
  }
  if (!pads) denied = true;
  if (padClear && pads) {
    for (const p of pads) if (p && p.connected && !padsSeen.has(p.index)) padsSeen.set(p.index, null);
    padClear = false;
  }
  for (const device of padsSeen.values()) if (device) device.seen = false;
  let any = false;
  const pad = { steer: 0, push: false, pushV: 0, brake: false, hop: false, back: false, item: false };
  for (const p of pads || []) {
    if (!p || !p.connected) continue;
    const b = (i) => !!(p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.5));
    const ax = stickCurve(p.axes[0]) || (b(14) ? -1 : b(15) ? 1 : 0);
    const rtV = p.buttons[7] && p.buttons[7].value > PAD_TRIGGER_DEAD ? Math.min(1, p.buttons[7].value) : p.buttons[7] && p.buttons[7].pressed ? 1 : 0;
    const device = padsSeen.get(p.index);
    const prev = device?.prev || {};
    const now = { a: b(0), b: b(1), x: b(2), y: b(3), lb: b(4), rb: b(5), lt: b(6), rt: b(7), start: b(9), up: b(12) || p.axes[1] < -0.6, down: b(13) || p.axes[1] > 0.6, left: b(14) || p.axes[0] < -0.6, right: b(15) || p.axes[0] > 0.6 };
    const used = ax !== 0 || Object.values(now).some(Boolean);
    if (!device && (denied || device === null) && (used || rtV)) continue;
    const edges = device || { menu: {} };
    if (used) { any = true; I.last = 'gamepad'; }
    // S5-29: a button or a hard stick push is a gesture that can start the sound
    if (Object.values(now).some(Boolean)) I.padPress = true;
    const screenOpen = !!globalThis.document?.body?.dataset?.screen;
    if (!screenOpen) {
      pad.steer = ax || pad.steer; pad.push = pad.push || now.a || now.rt; pad.pushV = Math.max(pad.pushV, now.a ? 1 : rtV); pad.brake = pad.brake || now.b || now.lt;
      pad.hop = pad.hop || now.rb; pad.back = pad.back || now.y; pad.item = pad.item || now.lb || now.x;
      if ((now.lb || now.x) && !(prev.lb || prev.x)) edges.itemP = true;
      if (now.rb && !prev.rb) edges.hopP = true;
      if ((now.a && !prev.a) || (rtV > .5 && !(prev.rtV > .5))) edges.pushP = true;
    }
    now.rtV = rtV;
    if (now.start && !prev.start) edges.pauseP = true;
    const m = edges.menu;
    if (now.up && !prev.up) m.up = true; if (now.down && !prev.down) m.down = true;
    if (now.left && !prev.left) m.left = true; if (now.right && !prev.right) m.right = true;
    if (now.a && !prev.a) m.ok = true; if (now.b && !prev.b) m.cancel = true;
    edges.seen = true;
    edges.prev = now;
    padsSeen.set(p.index, edges);
  }
  for (const [index, device] of padsSeen) if (device && !device.seen) padsSeen.set(index, null);
  I.pad = pad;
  return any;
}

// Touch: the left half of the screen is a steering pad (drag left/right from where the thumb lands); the right
// side has hold buttons. Acts on pointer events (touch and pen), never on synthesized clicks.
let touchEls = null;
const contacts = new Map();
export function initTouch(zone, btns) {
  const t = I.touch;
  let x0 = 0;
  touchEls = { zone, btns };
  zone.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || t.id != null || document.body.dataset.screen) return;
    e.preventDefault(); t.id = e.pointerId; x0 = e.clientX; t.steer = 0;
    try { zone.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    I.last = 'touch'; recompute();
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== t.id) return;
    const span = Math.min(zone.clientWidth * .42, Math.max(60, zone.clientWidth * .22));
    t.steer = Math.max(-1, Math.min(1, (e.clientX - x0) / span));
    if (Math.abs(t.steer) < 0.08) t.steer = 0;
    zone.style.setProperty('--steer', t.steer.toFixed(2));
    recompute();
  });
  const end = (e) => { if (e.pointerId !== t.id) return; t.id = null; t.steer = 0; zone.style.setProperty('--steer', '0'); recompute(); };
  zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end); zone.addEventListener('lostpointercapture', end);
  const hold = (el, key, edge) => {
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      if (contacts.has(el) || el.disabled || document.body.dataset.screen) return;
      contacts.set(el, e.pointerId);
      e.preventDefault(); el.classList.add('on'); try { el.setPointerCapture(e.pointerId); } catch (err) { /* ok */ } t[key] = true; if (edge) I[edge] = true; I.last = 'touch'; recompute(); });
    const off = e => {
      if (contacts.get(el) !== e.pointerId) return;
      contacts.delete(el);
      if (e.type === 'pointercancel' && edge) I[edge] = false;
      el.classList.remove('on'); t[key] = false; recompute();
    };
    el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('lostpointercapture', off);
  };
  hold(btns.push, 'push', 'pushP'); hold(btns.brake, 'brake'); hold(btns.hop, 'hop', 'hopP'); hold(btns.item, 'item', 'itemP');
}

// Let go of every touch control at once (the Android Back guard: the system took the swipe, so its pointer may never come up).
export function releaseTouch() {
  clearDriveEdges();
  const t = I.touch;
  t.id = null; t.steer = 0; t.push = false; t.brake = false; t.hop = false; t.item = false;
  contacts.clear();
  if (touchEls) {
    touchEls.zone.style.setProperty('--steer', '0');
    for (const el of Object.values(touchEls.btns)) if (el) el.classList.remove('on');
  }
  recompute();
}

export function releaseAllInputs() {
  keys.clear();
  I.pauseP = false;
  for (const k in I.menu) I.menu[k] = false;
  I.pad = { steer: 0, push: false, pushV: 0, brake: false, hop: false, back: false, item: false };
  I.padPress = false;
  padClear = true;
  for (const idx of padsSeen.keys()) padsSeen.set(idx, null);
  releaseTouch();
}

// Copy the intent for one fixed step. Edges are consumed.
export function readIntent() {
  const p = I.pad || {};
  const brake = I.brake || !!p.brake;
  const rawPush = I.push ? 1 : p.pushV || 0;
  let hopP = !!I.hopP, itemP = !!I.itemP, pushP = !!I.pushP;
  for (const e of padsSeen.values()) if (e) {
    itemP ||= !!e.itemP; pushP ||= !!e.pushP; hopP ||= !!e.hopP;
  }
  const out = { steer: I.steer || p.steer || 0, push: I.autoPush ? (brake ? 0 : 1) : rawPush, rawPush, pushP, brake, hop: I.hop || !!p.hop || hopP, hopP, back: I.back || !!p.back, item: itemP, asked: true };
  clearDriveEdges();
  return out;
}
export function clearDriveEdges() {
  I.pushP = I.itemP = I.hopP = false;
  for (const e of padsSeen.values()) if (e) e.pushP = e.itemP = e.hopP = false;
}
export function consumeMenu() {
  const m = { ...I.menu };
  for (const k in I.menu) I.menu[k] = false;
  for (const e of padsSeen.values()) if (e) { Object.assign(m, e.menu); e.menu = {}; }
  return m;
}
export function consumePause() {
  let p = I.pauseP; I.pauseP = false;
  for (const e of padsSeen.values()) if (e) { p ||= !!e.pauseP; e.pauseP = false; }
  return p;
}
