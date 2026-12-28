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
const RK = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);
const DR = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
const isRd = (el) => !!el && (el.dataset?.readRegion != null || el.getAttribute?.('role') === 'region');
const scr = () => globalThis.document?.body?.dataset?.screen || '';
const zPad = () => ({ steer: 0, push: false, pushV: 0, brake: false, hop: false, back: false, item: false });
const dk = () => JSON.parse(JSON.stringify(DEFAULT_KEYS));
export const I = {
  steer: 0, push: 0, pushP: false, brake: false, hop: false, hopP: false, back: false, item: false, itemP: false, pauseP: false,
  menu: { up: false, down: false, left: false, right: false, ok: false, cancel: false },
  autoPush: false, steerAssist: false, padPress: false, last: 'keyboard', touch: { steer: 0, id: null, push: false, brake: false, hop: false, item: false },
};
let binds = dk(), en = true, mView = null, pView = null, pTr = false;
const keys = new Set(), kLk = new Set();
const c2a = () => { const m = {}; for (const [a, cs] of Object.entries(binds)) for (const c of cs) m[c] = a; return m; };
let map = c2a();
export function setBindings(b) { binds = { ...dk(), ...(b || {}) }; map = c2a(); }
export function getBindings() { return binds; }
export const keyNames = (cs) => [...new Set((cs || []).map(keyName).filter(Boolean))];
export const formatKeys = (cs, sep = ' or ') => keyNames(cs).join(sep);
export function isCodeBound(c, b = binds) { return Object.values(b || binds).some((cs) => Array.isArray(cs) && cs.includes(c)); }
export function canSkipTipCode(c, b = binds) { return c === TIP_SKIP_CODE && !isCodeBound(c, b); }
export const tipSkipHint = (dev, b = binds) => (dev === 'keyboard' && canSkipTipCode(TIP_SKIP_CODE, b) ? 'Skip tips (T)' : 'Skip tips');
export function setEnabled(on) { en = on; if (!on) { keys.clear(); clearDriveEdges(); rec(); } }
const has = (a) => binds[a].some((c) => keys.has(c));

function rec() {
  const t = I.touch;
  I.steer = t.id != null ? t.steer : (has('right') ? 1 : 0) - (has('left') ? 1 : 0);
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
    const m = I.menu, s = scr(), c = e.code, d = DR[c];
    if (s) {
      if (kLk.has(c) && e.repeat) { e.preventDefault(); return; }
      kLk.delete(c);
      // Ignore held cancel before latching so holding Esc/Backspace never pops more than one panel.
      if (c === 'Escape' || c === 'Backspace') {
        e.preventDefault();
        if (!e.repeat) { m.cancel = true; mView = s; }
        return;
      }
      // P-N03 / W5-S5-02: with a menu open, never run race bindings; keep Space and Tab native.
      if (c === 'Space' || c === 'Tab') return;
      const ae = globalThis.document?.activeElement, rd = READING_SCREENS.has(s) || isRd(ae);
      if (rd && RK.has(c)) return;
      if (d && (d === 'up' || d === 'down' ? !rd : !isRd(ae))) { m[d] = true; mView = s; e.preventDefault(); return; }
      if (s === 'pause' && map[c] === 'pause' && en) { e.preventDefault(); if (!e.repeat) { I.pauseP = true; pView = s; } }
      return;
    }
    const a = map[c];
    if (!a || !en) return;
    e.preventDefault();
    if (e.repeat) return;
    kLk.delete(c);
    keys.add(c);
    if (a === 'pause') { I.pauseP = true; pView = ''; }
    else if (a === 'push' || a === 'item' || a === 'hop') I[a + 'P'] = true;
    rec();
  });
  window.addEventListener('keyup', (e) => { kLk.delete(e.code); keys.delete(e.code); rec(); });
  window.addEventListener('blur', () => { releaseAllInputs(); });
}

// Gamepads: standard mapping. A or RT push (RT is analog: a half pull is half the thrust), B or LT brake (C4-16: LT was an item button), RB hop, LB/X item, Y look back,
// Start pause. The stick has a dead zone (PAD_DEAD, was 0.18 with a jump to 0.18 at its edge) that its output starts from, so the
// first nudge past it is a small turn, and a mild curve (PAD_EXPO, was 1 = straight) for fine steering near the middle.
export const PAD_DEAD = 0.18, PAD_EXPO = 1.4, PAD_TRIGGER_DEAD = 0.08;
export const stickCurve = (a) => { const m = Math.abs(a); return m <= PAD_DEAD ? 0 : Math.sign(a) * Math.pow(Math.min(1, (m - PAD_DEAD) / (1 - PAD_DEAD)), PAD_EXPO); };
// Keep unconsumed controller edges separate. Losing permission or a connection
// must not eat a key or a tap sampled before the next physics step.
const ps = new Map();
let pErr = false, den = false, pClr = false;
const pm = (n) => (n ? (n.ax ? 1 : 0) | (n.a || n.rt || n.rtV > 0 ? 2 : 0) | (n.b || n.lt ? 4 : 0) | (n.rb ? 8 : 0) | (n.y ? 16 : 0) | (n.lb || n.x ? 32 : 0) : 0);
const mm = (n) => (n ? (n.a ? 1 : 0) | (n.b ? 2 : 0) | (n.up ? 4 : 0) | (n.down ? 8 : 0) | (n.left ? 16 : 0) | (n.right ? 32 : 0) | (n.start ? 64 : 0) : 0);
export function pollGamepads() {
  I.padPress = false;
  const view = scr(), drain = pTr; pTr = false;
  let pads;
  try {
    const g = navigator.getGamepads;
    if (g && globalThis.document?.featurePolicy?.allowsFeature('gamepad') !== false) pads = g.call(navigator);
  } catch (err) {
    if (err?.name !== 'SecurityError' && !pErr) { console.error(err); pErr = true; }
  }
  if (!pads) den = true;
  if (pClr && pads) { for (const p of pads) if (p?.connected && !ps.has(p.index)) ps.set(p.index, null); pClr = false; }
  for (const d of ps.values()) if (d) d.seen = false;
  let any = false;
  const pad = zPad();
  for (const p of pads || []) {
    if (!p?.connected) continue;
    const b = (i) => !!(p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.5));
    const ax = stickCurve(p.axes[0]) || (b(14) ? -1 : b(15) ? 1 : 0);
    const bt = p.buttons[7], rtV = bt && bt.value > PAD_TRIGGER_DEAD ? Math.min(1, bt.value) : bt?.pressed ? 1 : 0;
    const d = ps.get(p.index), pv = d?.prev || {};
    const nw = { a: b(0), b: b(1), x: b(2), y: b(3), lb: b(4), rb: b(5), lt: b(6), rt: b(7), start: b(9), up: b(12) || p.axes[1] < -0.6, down: b(13) || p.axes[1] > 0.6, left: b(14) || p.axes[0] < -0.6, right: b(15) || p.axes[0] > 0.6 };
    const used = ax !== 0 || Object.values(nw).some(Boolean);
    if (!d && (den || d === null) && (used || rtV)) continue;
    const ed = d || { menu: {}, lk: 0, mlk: 0 };
    nw.rtV = rtV; nw.ax = ax;
    const lk = (ed.lk = (ed.lk || 0) & pm(nw));
    const mlk = (ed.mlk = (ed.mlk || 0) & mm(nw));
    if (used) { any = true; I.last = 'gamepad'; }
    // S5-29: a button or a hard stick push is a gesture that can start the sound
    if (Object.values(nw).some(Boolean)) I.padPress = true;
    if (drain) {
      ed.lk |= pm(nw); ed.mlk |= mm(nw);
      ed.menu = {}; ed.mView = ed.pView = null; ed.pauseP = ed.skipP = ed.pushP = ed.hopP = ed.itemP = false;
      ed.seen = true; ed.prev = nw; ps.set(p.index, ed); continue;
    }
    if ((!view || view === 'pause') && nw.start && !pv.start && !(mlk & 64)) {
      ed.pauseP = true; ed.pView = view;
      ed.lk |= pm(nw); ed.mlk |= mm(nw);
      ed.menu = {}; ed.mView = null; ed.skipP = ed.pushP = ed.hopP = ed.itemP = false;
      ed.seen = true; ed.prev = nw; ps.set(p.index, ed); continue;
    }
    if (!view) {
      if (!(lk & 1)) pad.steer = ax || pad.steer;
      if (!(lk & 2)) { pad.push ||= nw.a || nw.rt; pad.pushV = Math.max(pad.pushV, nw.a ? 1 : rtV); if ((nw.a && !pv.a) || (rtV > .5 && !(pv.rtV > .5))) ed.pushP = true; if (nw.a && !pv.a) ed.skipP = true; }
      if (!(lk & 4)) pad.brake ||= nw.b || nw.lt;
      if (!(lk & 8)) { pad.hop ||= nw.rb; if (nw.rb && !pv.rb) ed.hopP = true; }
      if (!(lk & 16)) pad.back ||= nw.y;
      if (!(lk & 32)) { pad.item ||= nw.lb || nw.x; if ((nw.lb || nw.x) && !(pv.lb || pv.x)) ed.itemP = true; }
      ed.menu = {}; ed.mView = null;
    } else {
      if (ed.mView !== view) { ed.menu = {}; ed.mView = view; }
      const m = ed.menu;
      if (nw.up && !pv.up && !(mlk & 4)) m.up = true;
      if (nw.down && !pv.down && !(mlk & 8)) m.down = true;
      if (nw.left && !pv.left && !(mlk & 16)) m.left = true;
      if (nw.right && !pv.right && !(mlk & 32)) m.right = true;
      if (nw.a && !pv.a && !(mlk & 1)) m.ok = true;
      if (nw.b && !pv.b && !(mlk & 2)) m.cancel = true;
    }
    ed.seen = true; ed.prev = nw; ps.set(p.index, ed);
  }
  for (const [i, d] of ps) if (d && !d.seen) ps.set(i, null);
  I.pad = pad;
  return any;
}

// Touch: the left half of the screen is a steering pad (drag left/right from where the thumb lands); the right
// side has hold buttons. Acts on pointer events (touch and pen), never on synthesized clicks.
let tEl = null, stRb = false;
const ct = new Map(), EV = ['pointerup', 'pointercancel', 'lostpointercapture'];
const spanOf = (z) => Math.max(1, Math.min(z.clientWidth * 0.42, Math.max(60, z.clientWidth * 0.22)));
export function initTouch(z, btns) {
  const t = I.touch;
  let x0 = 0;
  ct.clear();
  t.id = null; t.steer = 0; stRb = false; t.push = t.brake = t.hop = t.item = false;
  tEl = { z, btns };
  z.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || t.id != null || scr()) return;
    e.preventDefault(); t.id = e.pointerId; x0 = e.clientX; t.steer = 0; stRb = false;
    try { z.setPointerCapture(e.pointerId); } catch {}
    I.last = 'touch'; rec();
  });
  z.addEventListener('pointermove', (e) => {
    if (e.pointerId !== t.id) return;
    const sp = spanOf(z);
    if (stRb) { x0 = e.clientX - t.steer * sp; stRb = false; return; }
    t.steer = Math.max(-1, Math.min(1, (e.clientX - x0) / sp));
    if (Math.abs(t.steer) < 0.08) t.steer = 0;
    z.style?.setProperty?.('--steer', t.steer.toFixed(2));
    rec();
  });
  const end = (e) => { if (e.pointerId !== t.id) return; t.id = null; t.steer = 0; stRb = false; z.style?.setProperty?.('--steer', '0'); rec(); };
  for (const ev of EV) z.addEventListener(ev, end);
  const hold = (el, key, edge) => {
    if (!el) return;
    const ids = new Set();
    ct.set(el, { key, edge, ids });
    el.addEventListener('pointerdown', (e) => {
      if (el.disabled || scr() || ids.has(e.pointerId)) return;
      const had = ids.size > 0;
      ids.add(e.pointerId);
      e.preventDefault(); el.classList?.add?.('on'); try { el.setPointerCapture(e.pointerId); } catch {}
      t[key] = true; if (edge && (!had || edge === 'pushP')) I[edge] = true; I.last = 'touch'; rec();
    });
    const off = (ev) => (e) => {
      if (!ids.delete(e.pointerId) || ids.size > 0) return;
      if (ev !== 'pointerup' && edge) I[edge] = false;
      el.classList?.remove?.('on'); t[key] = false; rec();
    };
    for (const ev of EV) el.addEventListener(ev, off(ev));
  };
  hold(btns.push, 'push', 'pushP'); hold(btns.brake, 'brake'); hold(btns.hop, 'hop', 'hopP'); hold(btns.item, 'item', 'itemP');
}

// Keep valid active touch contacts across rotation/resize and rebase steering anchor without a turn jump.
export function rebaseTouch() {
  if (scr()) { releaseTouch(); return; }
  const t = I.touch;
  if (tEl) {
    const z = tEl.z;
    if (t.id != null) { if (z.clientWidth > 0) stRb = true; else { t.id = null; t.steer = 0; stRb = false; z.style?.setProperty?.('--steer', '0'); } }
    for (const [el, m] of ct) if (el.disabled || (el.getClientRects && !el.getClientRects().length)) { m.ids.clear(); el.classList?.remove?.('on'); t[m.key] = false; }
  }
  rec();
}

// Let go of every touch control at once (the Android Back guard: the system took the swipe, so its pointer may never come up).
export function releaseTouch() {
  clearDriveEdges();
  const t = I.touch, sid = t.id, rel = [];
  t.id = null; t.steer = 0; stRb = false; t.push = t.brake = t.hop = t.item = false;
  for (const [el, m] of ct) { for (const id of m.ids) rel.push([el, id]); m.ids.clear(); el.classList?.remove?.('on'); }
  if (tEl) {
    tEl.z.style?.setProperty?.('--steer', '0');
    if (sid != null) rel.push([tEl.z, sid]);
    for (const el of Object.values(tEl.btns)) el?.classList?.remove?.('on');
  }
  for (const [el, id] of rel) { try { el.releasePointerCapture?.(id); } catch {} }
  rec();
}

// Flush stale menu/pause edges on view transitions and lock already-held controls until release.
export function onViewChange(drainNext = false) {
  for (const c of keys) kLk.add(c);
  for (const k in I.menu) I.menu[k] = false;
  I.pauseP = false; mView = pView = null;
  for (const d of ps.values()) if (d) {
    d.menu = {}; d.mView = d.pView = null; d.pauseP = d.skipP = false;
    if (d.prev) d.mlk = (d.mlk || 0) | mm(d.prev);
  }
  if (drainNext) pTr = true;
}

// Flush driving holds/edges and require neutral on currently held pad controls before accepting new driving input,
// while leaving menu/pause navigation functional.
export function neutralizeDrive() {
  for (const c of keys) kLk.add(c);
  keys.clear(); clearDriveEdges(); I.pad = zPad();
  for (const d of ps.values()) if (d?.prev) d.lk = (d.lk || 0) | pm(d.prev);
  releaseTouch();
}

export function releaseAllInputs() {
  kLk.clear(); keys.clear(); I.pauseP = false; mView = pView = null; pTr = false;
  for (const k in I.menu) I.menu[k] = false;
  I.pad = zPad(); I.padPress = false; pClr = true;
  for (const i of ps.keys()) ps.set(i, null);
  releaseTouch();
}

// Copy the intent for one fixed step. Edges are consumed.
export function readIntent() {
  const p = I.pad || {}, brake = I.brake || !!p.brake, rawPush = I.push ? 1 : p.pushV || 0;
  let hopP = !!I.hopP, itemP = !!I.itemP, pushP = !!I.pushP;
  for (const e of ps.values()) if (e) { itemP ||= !!e.itemP; pushP ||= !!e.pushP; hopP ||= !!e.hopP; }
  const hopHeld = I.hop || !!p.hop;
  const out = { steer: I.steer || p.steer || 0, push: I.autoPush ? (brake ? 0 : 1) : rawPush, rawPush, pushP, brake, hop: hopHeld || hopP, hopHeld, hopP, back: I.back || !!p.back, item: itemP, asked: true };
  clearDriveEdges();
  return out;
}
export function clearDriveEdges() {
  I.pushP = I.itemP = I.hopP = false;
  for (const e of ps.values()) if (e) e.pushP = e.itemP = e.hopP = false;
}
export function consumeMenu(view = scr()) {
  const m = { up: false, down: false, left: false, right: false, ok: false, cancel: false, skip: false };
  if (view && mView === view) for (const k in I.menu) if (I.menu[k]) m[k] = true;
  for (const k in I.menu) I.menu[k] = false;
  mView = null;
  for (const e of ps.values()) if (e) {
    if (view && e.mView === view) Object.assign(m, e.menu);
    if (!view && e.skipP) m.skip = true;
    e.menu = {}; e.mView = null; e.skipP = false;
  }
  return m;
}
export function consumePause(view = scr()) {
  let p = I.pauseP && (pView == null || pView === view);
  I.pauseP = false; pView = null;
  for (const e of ps.values()) if (e) {
    if (e.pauseP && (e.pView == null || e.pView === view)) p = true;
    e.pauseP = false; e.pView = null;
  }
  return p;
}
