// Time Trial medals (S3-04). The par time is the staff ghost's finish (assets/par-ghosts.js, loaded when Time Trial
// opens, from the game's own autoplay driver on Scald with the Stock reference tub at unit speed cap); gold is beating it,
// silver and bronze are a little slower. One line to move a medal.
import { DT } from './race.js';
// times the par time
export const MEDAL_SCALE = { gold: 1.0, silver: 1.04, bronze: 1.10 };
// the par ghosts are three-lap Stock runs on Scald
export const PAR_LAPS = 3;
export const PAR_TEAM = 'steam-rangers';
export const MEDAL_NAMES = ['', 'Bronze', 'Silver', 'Gold'];
const TIER_KEY = ['', 'bronze', 'silver', 'gold'];

// the par data is the global TR_PAR (absent until the script has loaded: then there are no medals)
export const parOf = (id) => { const p = (globalThis.TR_PAR || {})[id]; return p && Number.isFinite(p.total) ? p : null; };

// { gold, silver, bronze } in seconds, or null for a course with no par ghost
export function medalTimes(id) {
  const p = parOf(id);
  if (!p) return null;
  return { gold: p.total * MEDAL_SCALE.gold, silver: p.total * MEDAL_SCALE.silver, bronze: p.total * MEDAL_SCALE.bronze };
}

// 0 none, 1 bronze, 2 silver, 3 gold
export function medalFor(id, time) {
  const m = medalTimes(id);
  if (!m || !Number.isFinite(time)) return 0;
  return time <= m.gold + 1e-9 ? 3 : time <= m.silver + 1e-9 ? 2 : time <= m.bronze + 1e-9 ? 1 : 0;
}

// Last attainable qualifying fixed step (N * DT) for a medal rank using the same predicate as medalFor.
export function medalStepFor(id, rank, step = DT) {
  const m = medalTimes(id), k = TIER_KEY[rank];
  if (!m || !k || !Number.isFinite(step) || step <= 0) return null;
  const lim = m[k];
  let n = Math.max(0, Math.floor((lim + 1e-9) / step));
  while (medalFor(id, (n + 1) * step) >= rank) n++;
  while (n > 0 && medalFor(id, n * step) < rank) n--;
  return { step: n, time: n * step, limit: lim };
}

// Reachable fixed-step targets ({ gold, silver, bronze, steps, raw }) in seconds, or null.
export function medalTargets(id, step = DT) {
  const m = medalTimes(id);
  if (!m) return null;
  const g = medalStepFor(id, 3, step), s = medalStepFor(id, 2, step), b = medalStepFor(id, 1, step);
  return { gold: g.time, silver: s.time, bronze: b.time, steps: { gold: g.step, silver: s.step, bronze: b.step }, raw: m };
}

// Authoritative settlement outcome from raw finishT, keeping official medal and exact step shortfall.
export function medalOutcome(id, finishT, step = DT) {
  const p = parOf(id), targets = medalTargets(id, step);
  if (!p || !targets || !Number.isFinite(finishT)) return null;
  const medal = medalFor(id, finishT), nextMedal = medal < 3 ? medal + 1 : 0, k = TIER_KEY[nextMedal];
  const nextTarget = k ? targets[k] : null, nextLimit = k ? targets.raw[k] : null, nextStep = k ? targets.steps[k] : null;
  const rs = Math.round(finishT / step), onGrid = Math.abs(finishT - rs * step) < step * 0.25;
  return {
    medal, targets, times: targets.raw, staffTime: p.total, nextMedal, nextTarget, nextLimit, nextStep,
    runStep: onGrid ? rs : null, missSteps: k && onGrid ? Math.max(1, rs - nextStep) : null,
    overTarget: nextTarget != null ? Math.max(0, finishT - nextTarget) : 0,
    overLimit: nextLimit != null ? Math.max(0, finishT - nextLimit) : 0,
  };
}
