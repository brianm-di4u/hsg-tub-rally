// Haptics (S5-19, W6-S5-05): short buzz on touch (navigator.vibrate) or dual-rumble on the single participating
// gamepad, behind Vibration and Reduced Motion. Cancels only the active device on suspension or opt-out; silent fallback.
import { I, getPads } from './input.js';

export const HAPTICS = {
  wall: { ms: 15, pad: [0.35, 0.25] },
  bump: { ms: 15, pad: [0.35, 0.25] },
  land: { ms: 20, pad: [0.5, 0.2] },
  boost: { ms: [20, 30, 20], pad: [0.4, 0.7] },
  fumble: { ms: 40, pad: [0.8, 0.5] },
  warm: { ms: 10, pad: [0.1, 0.4] },
  hot: { ms: 10, pad: [0.15, 0.7] },
};
const s = { o: false, r: false, c: 0, l: '', u: 0, a: '', m: null };
export function setHaptics(o, r) {
  s.o = !!o; s.r = !!r;
  // Stop a pattern already in flight as well as gating the next event.
  if (!o || r) stopHaptics();
}
export function stopHaptics() {
  if (s.u > performance.now()) {
    if (s.a === 'touch') { try { navigator.vibrate?.(0); } catch {} }
    else if (s.m) { try { s.m.reset?.()?.catch?.(() => {}); } catch {} }
  }
  s.u = 0; s.a = ''; s.m = null;
}
export const hapticInfo = () => ({ on: s.o, reduced: s.r, count: s.c, last: s.l, device: s.a });
const total = (m) => (Array.isArray(m) ? m.reduce((a, b) => a + b, 0) : m);
export function haptic(n) {
  const h = HAPTICS[n];
  if (!h || !s.o || s.r || globalThis.document?.hidden) return;
  const k = I.last, d = Math.max(40, total(h.ms));
  let m = null, ok = false;
  if (k === 'touch') {
    if (s.a && s.a !== k) stopHaptics();
    try { const v = navigator.vibrate; ok = !!(v && v.call(navigator, h.ms) !== false); } catch {}
  } else if (k === 'gamepad') {
    try {
      const p = I.padIndex == null ? null : [...(getPads() || [])].find((g, i) => g?.connected && (g.index ?? i) === I.padIndex);
      const a = p && (p.vibrationActuator || p.hapticActuators?.[0]);
      if (a?.playEffect) {
        if (s.a && (s.a !== k || s.m !== a)) stopHaptics();
        a.playEffect('dual-rumble', { duration: d, strongMagnitude: h.pad[0], weakMagnitude: h.pad[1] })?.catch?.(() => {});
        m = a; ok = true;
      } else if (s.a) stopHaptics();
    } catch {}
  } else if (s.a) stopHaptics();
  if (ok) { s.c++; s.l = n; s.a = k; s.m = m; s.u = performance.now() + d; }
}
