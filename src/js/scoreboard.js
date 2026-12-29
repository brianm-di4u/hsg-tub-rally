// Hosted portal score bridge (hsg-scores-v1). Zero network calls and zero public
// persistence in game code: the same-origin parent owns confirmation, initials,
// ranking, removal and network writes. Local records and standalone play stay unchanged.
import { TEAM_BY_ID, CLASSES } from './data/teams.js';
import { CUP_BY_ID } from './data/cups.js';
import { TRACKS } from './data/tracks.js';
import { BADGE_TEAMS } from './sim/rules-real.js';
import { dailyPlan, validKey, addDays } from './daily.js';

const CHANNEL = 'hsg-scores-v1', GAME = 'tub-rally';
const COURSES = TRACKS.filter((t) => !t.arena).map((t) => t.id);
const DIVS = new Set(['traditional', 'modified', 'stock']);
const ID_RE = /^[a-z0-9-]{3,200}$/;
const DIRECT_PATHS = ['/g/tub-rally', '/g/tub-rally/', '/g/tub-rally/index.html'];
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function makeScore(board, dimensions, value, lo, hi) {
  if (!Number.isInteger(value) || value < lo || value > hi) return null;
  const dims = {};
  for (const [k, v] of Object.entries(dimensions)) {
    if (typeof v !== 'string' || !v) return null;
    dims[k] = v;
  }
  return Object.freeze({ board, dimensions: Object.freeze(dims), value });
}

function humanFinish(r, o = {}) {
  if (!r || r.phase !== 'done' || o.autoplay || o.localOnly || o.unranked) return null;
  if (!Array.isArray(r.karts) || !Array.isArray(r.drivers) || !Array.isArray(r.results)) return null;
  if (r.player < 0 || r.player >= r.karts.length || r.drivers[r.player] !== null) return null;
  const me = r.karts[r.player], h = r.results.find((x) => x.human);
  if (!me?.human || !h || h.kart !== me.id || h.team !== me.team || h.estimated || h.dq || h.eligible === false) return null;
  return h;
}

export function raceScore(r, o = {}) {
  const h = humanFinish(r, o);
  if (!h || !own(TEAM_BY_ID, h.team)) return null;
  const { trackId: track, classId: cls, laps, karts, noItems } = r;
  if (!own(CLASSES, cls)) return null;
  const c = { class: cls }, n = karts.length;
  if (r.mode === 'battle') {
    // Last tub standing and time-up leaders resolve without a circuit lap crossing.
    if (track === 'hill-wheatley' && r.battle && n === 8 && r.results.length === 8 &&
        (r.time >= r.battle.secs || (r.battle.out?.length ?? 0) >= 7) &&
        Number.isInteger(h.place) && h.place >= 1 && h.place <= 8 && h.points === 9 - h.place)
      return makeScore('water-fight', c, h.points, 1, 8);
    return null;
  }
  const me = karts[r.player];
  if (!COURSES.includes(track) || !me.finished || !Number.isFinite(h.time) || h.time !== me.finishT ||
      !Array.isArray(r.finishOrder) || !r.finishOrder.includes(me.id)) return null;
  const ms = Math.round(h.time * 1000);
  if (r.mode === 'row') {
    if (track !== 'bathhouse-row' || !r.row || !me.rowStarted || !(me.rowDist >= r.row.len)) return null;
    const div = TEAM_BY_ID[h.team].div;
    if (r.row.stopsOn && !o.exhibition && n === 2 && DIVS.has(div) &&
        r.row.stops?.length === 3 && r.row.stops.every((_, j) => me.stopDone?.[j]) &&
        karts.every((k) => TEAM_BY_ID[k.team]?.div === div))
      return makeScore('row', { division: div, ...c }, ms, 3000, 120100);
    if (!r.row.stopsOn && o.exhibition && n === 3 && (!r.row.stops || r.row.stops.length === 0) &&
        BADGE_TEAMS.every((t) => karts.some((k) => k.team === t)))
      return makeScore('badge', c, ms, 3000, 120100);
    return null;
  }
  if (!Array.isArray(me.lapTimes) || me.lapTimes.length !== laps || ms < 10000 * laps) return null;
  if (r.mode === 'timetrial') {
    return n === 1 && cls === 'scald' && laps === 3 && noItems
      ? makeScore('time-trial', { track }, ms, 30000, 810000) : null;
  }
  if (r.mode === 'quick' && o.daily != null) {
    const date = o.daily;
    if (!validKey(date) || addDays(date, 0) !== date || o.mirror) return null;
    const plan = dailyPlan(date, COURSES);
    if (n === 8 && !noItems && laps === plan.laps && cls === plan.classId &&
        track === plan.track && h.team === plan.team && r.seed === plan.seed)
      return makeScore('daily', { date }, ms, 20000, 540000);
    return null;
  }
  if (r.mode === 'quick' && [1, 3, 5].includes(laps) && [4, 8].includes(n))
    return makeScore('quick-race', { track, ...c, laps: String(laps), items: noItems ? 'off' : 'on', rivals: String(n - 1) }, ms, 10000, 1400000);
  return null;
}

export function cupLegOk(g, r, o = {}) {
  const h = humanFinish(r, o);
  if (!h || !g || !Array.isArray(g.tracks)) return false;
  const k = r.karts[r.player];
  return !!(k.finished && Array.isArray(k.lapTimes) && k.lapTimes.length === 3 &&
    Array.isArray(r.finishOrder) && r.finishOrder.includes(k.id) &&
    r.mode === 'gp' && r.karts.length === 8 && r.results.length === 8 && !r.noItems && r.laps === 3 &&
    h.team === o.team && r.classId === o.classId && r.trackId === g.tracks[g.round]);
}

function checkpointKey(g, o = {}) {
  if (!g || !g.table || !Array.isArray(g.tracks) || g.tracks.length !== 4) return null;
  const rows = Object.values(g.table), n = g.round + 1;
  if (!Number.isInteger(g.round) || g.round < 0 || g.round > 3) return null;
  if (rows.length !== 8 || rows.filter((x) => x.human).length !== 1 ||
      !g.table[o.team]?.human || !own(CLASSES, o.classId) ||
      !own(CUP_BY_ID, g.cup) || !CUP_BY_ID[g.cup].tracks.every((id, i) => g.tracks[i] === id)) return null;
  if (!rows.every((x) => x === g.table[x.team] && own(TEAM_BY_ID, x.team) &&
      Number.isInteger(x.points) && Number.isInteger(x.clean) &&
      x.clean >= 0 && x.clean <= n && x.points - x.clean >= n && x.points - x.clean <= 10 * n)) return null;
  if (rows.reduce((s, x) => s + x.points - x.clean, 0) !== 39 * n) return null;
  return JSON.stringify([g.id || '', g.cup, g.round, o.team, o.classId, o.seed, g.table]);
}

function newId(crypto) {
  try {
    if (crypto?.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    return Array.from(b, (v, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + v.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

function withRunId(base, runId) {
  if (!base || typeof runId !== 'string' || !ID_RE.test(runId)) return null;
  return Object.freeze({ board: base.board, dimensions: base.dimensions, value: base.value, runId });
}

export function connectScores(win, screens, hooks = {}) {
  if (screens.scores) return screens.scores;
  const loc = win.location || {}, origin = loc.origin || '', protocol = loc.protocol || '', pathname = loc.pathname || '';
  let parent = win;
  try { parent = win.parent || win; } catch { parent = win; }
  const framed = parent !== win && (protocol === 'https:' || protocol === 'http:') && !!origin && origin !== 'null';
  const direct = parent === win && origin === 'https://www.hsargames.com' && DIRECT_PATHS.includes(pathname);
  const finished = new WeakSet();
  let ready = false, trigger = null, result = null, saved = null, active = null;
  const uuid = () => newId(win.crypto);
  const post = (type, data) => parent.postMessage(data
    ? { channel: CHANNEL, game: GAME, type, board: data.board, dimensions: { ...data.dimensions }, value: data.value, runId: data.runId }
    : { channel: CHANNEL, game: GAME, type }, origin);

  function close() {
    if (!trigger) return;
    const b = trigger;
    trigger = null;
    screens.root.inert = false;
    screens.root.removeAttribute?.('inert');
    if (hooks.hold) hooks.hold(false);
    else if (b.isConnected !== false) b.focus?.({ preventScroll: true });
  }

  const api = screens.scores = {
    get busy() { return !!trigger; },
    get ready() { return ready; },
    get current() { return result; },
    clear() { result = null; },
    finish(r, o = {}, g = null) {
      if (!framed || !r || finished.has(r)) return;
      finished.add(r);
      result = null;
      if (r.mode === 'gp' && g) {
        const key = checkpointKey(g, o);
        const legacy = String(g.id || '').startsWith('legacy-');
        const valid = !!(key && !legacy && g.eligible !== false && (g.round === 0 || (active === g && saved?.valid)) && cupLegOk(g, r, o));
        if (valid && g.round === 3 && g.recorded === 3) {
          const base = makeScore('grand-prix', { cup: g.cup, class: o.classId }, g.table[o.team].points, 4, 44);
          result = withRunId(base, typeof g.runId === 'string' && ID_RE.test(g.runId) ? g.runId : uuid());
        }
        saved = { key, valid, result };
        active = g;
      } else {
        result = withRunId(raceScore(r, o), uuid());
      }
    },
    resume(g, o = {}) {
      if (!framed || !g) return;
      const key = checkpointKey(g, o);
      const legacy = String(g.id || '').startsWith('legacy-');
      active = g;
      if (!key || saved?.key !== key) saved = { key, valid: !!(key && !legacy && g.eligible !== false && g.round < 3), result: null };
      result = saved.result;
    },
    show() {
      const { root, cur } = screens, open = cur === 'records';
      if (!root || (!ready && !(direct && open))) return;
      const cup = result?.board === 'grand-prix';
      if (!open && !(result?.runId && (cup ? ['standings', 'trophy'] : ['results', 'rowResult']).includes(cur))) return;
      const nav = root.querySelector('.menu.row');
      if (!nav || root.querySelector('[data-score]')) return;
      const b = win.document.createElement(direct ? 'a' : 'button');
      b.className = 'mbtn ui-util';
      b.dataset.score = open ? 'open' : 'share';
      b.textContent = open ? 'High Scores' : 'Share Score';
      if (direct) {
        b.href = '/scores/?game=tub-rally';
        b.target = '_blank';
        b.rel = 'noopener';
        b.addEventListener('click', () => screens.intent?.('accept', b));
      } else {
        b.type = 'button';
        b.addEventListener('click', (e) => { if (e.isTrusted) api.activate(b); });
      }
      if (!open) {
        const unit = win.document.createElement('small');
        unit.className = 'cls-how';
        unit.textContent = cup || result.board === 'water-fight'
          ? result.value + (result.value === 1 ? ' point' : ' points')
          : (result.value / 1000).toFixed(3) + ' s';
        b.append(' ', unit);
      }
      nav.append(b);
    },
    activate(b) {
      if (!ready || trigger || hooks.isBlocked?.() || !screens.root.contains(b)) return;
      const type = b.dataset.score;
      if (type !== 'open' && (type !== 'share' || !result?.runId)) return;
      screens.intent?.('accept', b);
      trigger = b;
      screens.root.inert = true;
      screens.root.setAttribute?.('inert', '');
      hooks.hold?.(true, b);
      try { post(type, type === 'share' ? result : null); } catch { close(); }
    },
  };

  if (framed) {
    win.addEventListener('message', (e) => {
      const d = e.data;
      if (e.source !== parent || e.origin !== origin || !d || typeof d !== 'object' ||
          d.channel !== CHANNEL || d.game !== GAME) return;
      if (d.type === 'ready' && !ready) { ready = true; api.show(); }
      else if (d.type === 'closed') close();
    });
    try { post('hello'); } catch { /* standalone fallback */ }
  }
  return api;
}
