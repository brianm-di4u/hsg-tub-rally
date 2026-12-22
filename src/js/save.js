// v1 saves. Only explicit local actions are merged into a fresh storage read.
// Pending earned changes survive failed reads/writes; a cached save is never write authority.
import { validKey, creditDay, betterDaily, DAILY_KEEP } from './daily.js';
import { TEAM_BY_ID, CLASSES } from './data/teams.js';
import { CUP_BY_ID } from './data/cups.js';
import { POINTS } from './sim/race.js';

const KEY = 'hsg-tub-rally-v1';
// Both profile and checkpoint mutations use this same short critical section.
// In insecure contexts or with a denied lock API, keep the guarded fresh-read
// path. Never retry a callback that has itself failed.
export async function withSaveLock(action, locks) {
  let entered = false;
  try {
    if (locks === undefined) locks = globalThis.navigator?.locks;
    if (locks) return await locks.request(KEY, () => { entered = true; return action(); });
  } catch (error) { if (entered) throw error; }
  return action();
}
const copy = (v) => JSON.parse(JSON.stringify(v));
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (v, k) => Object.prototype.hasOwnProperty.call(v, k);

// S1-03: a touch device with no save starts with auto-push on
const touchDevice = () => { try { return !!window.matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } };

export const DEFAULT_SAVE = () => ({
  v: 1,
  // seenIntro: first-run tips shown (S2-01); older saves count as seen; seenTips tracks individual seen lessons
  settings: { sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1, res: 'native', quality: 'auto', autoPush: touchDevice(), steerAssist: false, reducedMotion: null, hudScale: 1, keys: null, mirror: false, lefty: false, seenIntro: false, seenTips: [], raceLaps: 3, raceItems: true, raceRivals: 7, vibration: touchDevice() },
  // rec: the unlock record's version. A save that has none was written before wave 2 and keeps everything it could use (see projection)
  unlocked: { teams: [], cups: ['bathhouse'], classes: ['splash', 'soak'], mirror: false, rec: 2 },
  // trackId → the complete winning race record, including its lap
  best: {},
  // trackId → class → the best race time set in that class (C4-05). `best` above holds the times saved before records
  // were kept per class: they are left where they are and read under the class each one names (bestFor, bestEntries)
  bests: {},
  // trackId → Time Trial best { race, lap, medal 0..3 } (S3-04): Time Trial runs are on Scald only, so these are comparable
  trial: {},
  // trackId → last eligible recorded Time Trial
  ghosts: {},
  cups: {},
  cupReceipts: {},
  // 'yyyy-mm-dd' → the best Daily Race of that day { track, team, place, time } (the latest DAILY_KEEP days)
  daily: {},
  // consecutive days with a Daily Race, and the last day played
  dailyStreak: { n: 0, last: '' },
  stats: { races: 0, wins: 0, gallonsSpilled: 0, bestStreak: 0 },
  lastTeam: 'engine-six', lastClass: 'soak',
});

// Time Trial bests: an entry that is not a real time is dropped, never an error (it is derived data).
function cleanTrial(t) {
  const out = {};
  if (!object(t)) return out;
  for (const [id, v] of Object.entries(t)) {
    if (!object(v) || !Number.isFinite(v.race) || v.race <= 0) continue;
    out[id] = { race: v.race, lap: Number.isFinite(v.lap) && v.lap > 0 ? v.lap : null, medal: Number.isInteger(v.medal) && v.medal >= 0 && v.medal <= 3 ? v.medal : 0 };
  }
  return out;
}

// Per-class bests: an entry that is not a real time is dropped, never an error (a class's own time is a course record,
// but a bad entry must not stop the save from loading).
function cleanBests(b) {
  const out = {};
  if (!object(b)) return out;
  for (const [track, byClass] of Object.entries(b)) {
    if (!object(byClass)) continue;
    for (const [cls, v] of Object.entries(byClass)) {
      if (!cls || !object(v) || !Number.isFinite(v.race) || v.race <= 0) continue;
      (out[track] = out[track] || {})[cls] = { race: v.race, lap: Number.isFinite(v.lap) && v.lap > 0 ? v.lap : null, team: typeof v.team === 'string' ? v.team : '', cls };
    }
  }
  return out;
}

// Every race time a save holds for a course, each with the class it was set in: [{ cls, rec }]. A time from before
// records were kept per class sits in `best` and counts for the class it names; one that names none (an older
// save) is listed with cls null. Where both hold a time for the same class, the faster is listed (a tie goes to the newer key).
export function bestEntries(save, track) {
  const out = new Map();
  const add = (cls, rec) => { if (rec && Number.isFinite(rec.race) && (!out.has(cls) || rec.race <= out.get(cls).race)) out.set(cls, rec); };
  const old = save && object(save.best) ? save.best[track] : null;
  if (old) add(typeof old.cls === 'string' && old.cls ? old.cls : null, old);
  const mine = save && object(save.bests) ? save.bests[track] : null;
  if (object(mine)) for (const [cls, rec] of Object.entries(mine)) add(cls, rec);
  return [...out].map(([cls, rec]) => ({ cls, rec }));
}
// The time to beat in one class: its own best, or a time with no class stored. Null when there is none.
export function bestFor(save, track, cls) {
  let best = null;
  for (const e of bestEntries(save, track)) if ((e.cls === cls || e.cls === null) && (!best || e.rec.race < best.race)) best = e.rec;
  return best;
}

// Daily results and the streak are derived data too: bad entries are dropped, never an error.
function cleanDaily(t) {
  const out = {};
  if (!object(t)) return out;
  const keys = Object.keys(t).filter((k) => validKey(k) && object(t[k]) && Number.isInteger(t[k].place) && t[k].place >= 1 && Number.isFinite(t[k].time) && t[k].time > 0).sort().slice(-DAILY_KEEP);
  for (const k of keys) out[k] = { track: String(t[k].track || ''), team: String(t[k].team || ''), place: t[k].place, time: t[k].time };
  return out;
}
function cleanStreak(v) {
  return object(v) && Number.isInteger(v.n) && v.n > 0 && validKey(v.last) ? { n: v.n, last: v.last } : { n: 0, last: '' };
}

// remapped keys (S2-06): bad entries are dropped
const KEY_ACTIONS = ['left', 'right', 'push', 'brake', 'hop', 'item', 'back', 'pause'];
function cleanKeys(k) {
  if (!object(k)) return null;
  const out = {};
  for (const a of KEY_ACTIONS) if (Array.isArray(k[a]) && k[a].length && k[a].every((c) => typeof c === 'string' && c)) out[a] = k[a].slice(0, 4);
  return Object.keys(out).length ? out : null;
}

// Ordinary crew selection follows this profile's unlocks. Fixed entrants (Daily,
// a continued field, or an opponent) are independent of the last menu choice.
export function availableTeam(save, id) {
  const team = typeof id === 'string' && own(TEAM_BY_ID, id) && TEAM_BY_ID[id];
  return team && (team.unlocked || save.unlocked.teams.includes(id)) ? id : 'engine-six';
}

function projection(raw) {
  const s = raw === null ? { v: 1 } : JSON.parse(raw);
  // A save from a newer build is not ours to read or write: it stays exactly as stored (C4-01)
  if (object(s) && Number.isFinite(s.v) && s.v > 1) throw Object.assign(new Error('Save from a newer version'), { newer: true });
  if (!object(s) || s.v !== 1) throw new Error('Unsupported save');
  for (const k of ['settings', 'unlocked', 'best', 'ghosts', 'cups', 'stats']) {
    if (own(s, k) && !object(s[k])) throw new Error('Invalid save ' + k);
  }
  if (s.unlocked) for (const k of ['teams', 'cups', 'classes']) {
    if (own(s.unlocked, k) && (!Array.isArray(s.unlocked[k]) || s.unlocked[k].some((v) => typeof v !== 'string'))) throw new Error('Invalid unlocks');
  }
  if (s.stats) for (const k of ['races', 'wins', 'gallonsSpilled']) {
    if (own(s.stats, k) && (!Number.isFinite(s.stats[k]) || s.stats[k] < 0)) throw new Error('Invalid stats');
  }
  for (const b of Object.values(s.best || {})) {
    if (!object(b) || !Number.isFinite(b.race) || b.race <= 0) throw new Error('Invalid record');
  }
  for (const p of Object.values(s.cups || {})) {
    if (!Number.isFinite(p) || p < 1) throw new Error('Invalid cup');
  }
  const d = DEFAULT_SAVE();
  // new players only
  if (raw !== null) d.settings.autoPush = false;
  const grand = raw !== null && !(object(s.unlocked) && s.unlocked.rec === 2);
  const out = { ...d, ...s, settings: { ...d.settings, ...s.settings }, unlocked: { ...d.unlocked, ...s.unlocked }, stats: { ...d.stats, ...s.stats } };
  // Stored setting values that would break the game (a text volume throws inside the audio setup) fall back to defaults.
  const st = out.settings;
  // Grandfathering: a save from before wave 2 keeps both cups open. Mirror and Boil are new content and start locked.
  out.unlocked.rec = 2;
  if (grand) { if (!out.unlocked.cups.includes('ouachita')) out.unlocked.cups = [...out.unlocked.cups, 'ouachita']; out.unlocked.grandfathered = true; }
  else delete out.unlocked.grandfathered;
  out.unlocked.mirror = out.unlocked.mirror === true;
  out.lastTeam = availableTeam(out, out.lastTeam);
  out.bests = cleanBests(s.bests);
  out.trial = cleanTrial(s.trial);
  out.daily = cleanDaily(s.daily);
  out.dailyStreak = cleanStreak(s.dailyStreak);
  if (!object(out.cupReceipts)) out.cupReceipts = {};
  if (!Number.isFinite(out.stats.bestStreak) || out.stats.bestStreak < 0) out.stats.bestStreak = 0;
  st.mirror = st.mirror === true;
  st.lefty = st.lefty === true;
  // S5-19: on for a touch device unless the player turned it off
  st.vibration = typeof st.vibration === 'boolean' ? st.vibration : d.settings.vibration;
  if (typeof st.reducedMotion !== 'boolean') st.reducedMotion = null;
  st.steerAssist = st.steerAssist === true;
  st.hudScale = Number.isFinite(st.hudScale) && st.hudScale >= 0.7 && st.hudScale <= 1.4 ? st.hudScale : 1;
  st.keys = cleanKeys(st.keys);
  st.seenIntro = raw !== null && !(object(s.settings) && own(s.settings, 'seenIntro')) ? true : st.seenIntro === true;
  st.seenTips = Array.isArray(st.seenTips) ? [...new Set(st.seenTips.filter((x) => typeof x === 'string' && x))] : [];
  st.volume = Number.isFinite(st.volume) ? Math.min(1, Math.max(0, st.volume)) : d.settings.volume;
  // how loud the music sits under the effects; 1 is the shipped mix
  st.musicVol = Number.isFinite(st.musicVol) ? Math.min(1, Math.max(0.1, st.musicVol)) : d.settings.musicVol;
  // Quick Race setup (P-N06): laps 1, 3 or 5, items on or off, 3 or 7 rivals; anything else is today's race
  if (![1, 3, 5].includes(st.raceLaps)) st.raceLaps = d.settings.raceLaps;
  st.raceItems = st.raceItems !== false;
  if (![3, 7].includes(st.raceRivals)) st.raceRivals = d.settings.raceRivals;
  if (!['authentic', 'crisp', 'native'].includes(st.res)) st.res = d.settings.res;
  if (!['auto', 'low', 'medium', 'high'].includes(st.quality)) st.quality = d.settings.quality;
  // Apply the existing migration before this action's explicit resolution choice.
  if (!out.settings.brick) {
    if (out.settings.res === 'authentic') out.settings.res = 'native';
    out.settings.brick = true;
  }
  return out;
}

const LS = () => window.localStorage;
const isFuture = (raw) => { if (typeof raw !== 'string') return false; try { const v = JSON.parse(raw); return object(v) && Number.isFinite(v.v) && v.v > 1; } catch { return false; } };

// The injected accessors are also used by portable storage-failure regression fixtures.
export function createSaveWriter(opts = {}) {
  const read = opts.read ?? (() => LS().getItem(KEY));
  const write = opts.write ?? ((r) => LS().setItem(KEY, r));
  const backup = opts.backup ?? ((r) => { LS().setItem(KEY + '-corrupt', r); if (LS().getItem(KEY + '-corrupt') !== r) throw 0; });
  const cupRead = own(opts, 'cupRead') ? opts.cupRead : (own(opts, 'read') ? null : () => LS().getItem(CUP_KEY));
  let memory = null;
  let settings = {}, selection = {}, races = 0, wins = 0, runs = new Map(), cups = [], trials = [], dailies = [], spilled = 0;
  const raceSeen = new WeakMap(), cupSeen = new WeakMap();
  // the last read was a save from before the unlock record
  let grandfathered = false;
  // why the last read failed: 'blocked' (storage unavailable), 'damaged' (unreadable value) or 'newer' (written by a newer build)
  let problem = null, damaged = null;
  const bad = (p, raw = null, cupRaw = null) => { problem = p; damaged = p === 'damaged' ? raw : null; return { readable: false, save: null, raw, cupRaw }; };
  const current = () => {
    if (problem === 'newer') return { readable: false, save: null, raw: null, cupRaw: null };
    let raw, cupRaw = null;
    try { raw = read(); } catch { return bad('blocked'); }
    if (cupRead) { try { cupRaw = cupRead(); if (isFuture(cupRaw)) return bad('newer'); } catch {} }
    try {
      const save = projection(raw);
      problem = damaged = null; grandfathered = !!(save.unlocked && save.unlocked.grandfathered); delete save.unlocked.grandfathered;
      return { readable: true, save, raw, cupRaw };
    } catch (e) { return bad(e?.newer ? 'newer' : 'damaged', raw, cupRaw); }
  };
  const sync = (target, value) => {
    // Screens holds the outer save object: adopt fresh data without replacing that alias.
    for (const k of Object.keys(target)) delete target[k];
    Object.assign(target, copy(value));
  };
  const remember = (intent) => {
    let info = null;
    if (intent.settings) Object.assign(settings, copy(intent.settings));
    if (own(intent, 'lastTeam')) selection.lastTeam = intent.lastTeam;
    if (own(intent, 'lastClass')) selection.lastClass = intent.lastClass;
    if (intent.race) {
      const r = intent.race;
      if (!object(r.token)) throw new Error('Race save needs its actual race object');
      info = raceSeen.get(r.token);
      if (!info) {
        info = { recordAccepted: false, hadBest: false };
        raceSeen.set(r.token, info);
        races++; if (r.won) wins++;
        if (object(r.trial) && Number.isFinite(r.trial.race) && r.trial.race > 0) trials.push({ ...copy(r.trial), info });
        if (Number.isFinite(r.spilled) && r.spilled > 0) spilled += r.spilled;
        if (object(r.daily) && validKey(r.daily.date) && Number.isInteger(r.daily.place) && r.daily.place >= 1 && Number.isFinite(r.daily.time) && r.daily.time > 0) dailies.push({ ...copy(r.daily), info });
        if (r.record) {
          const c = { ...copy(r.record), info };
          if (!Number.isFinite(c.finishT) || c.finishT <= 0 || !object(c.value) || c.value.race !== +c.finishT.toFixed(3)) throw new Error('Invalid earned record');
          if (typeof c.value.cls !== 'string' || !c.value.cls) c.value.cls = 'soak';
          const key = c.track + '|' + c.value.cls;
          const chain = runs.get(key) || [];
          // Such a run cannot improve any fresh base: an earlier pending run either
          // wins first, or the fresh base is already faster than this new run.
          // Keep rounding-boundary transitions and their ordering, rather than
          // selecting a minimum recorded ghost independently of record eligibility.
          if (!chain.some((p) => c.finishT >= Math.max(p.finishT, p.value.race))) {
            chain.push(c); runs.set(key, chain);
          }
        }
      }
    }
    if (intent.cup) {
      const c = intent.cup;
      if (!object(c.token)) throw new Error('Cup save needs its actual GP object');
      info = cupSeen.get(c.token);
      if (!info) {
        info = { unlockedTeam: null, resolved: false };
        cupSeen.set(c.token, info);
        cups.push({ id: c.id, key: c.key, cup: String(c.key).split(':')[0], place: c.place, won: c.place === 1, soak: c.soak === true, scald: c.scald === true, teamOrder: [...c.teamOrder], info });
      }
    }
    return info;
  };
  const merge = (base, resolveAwards) => {
    const out = copy(base);
    Object.assign(out.settings, settings);
    Object.assign(out, selection);
    out.stats.races += races; out.stats.wins += wins;
    for (const chain of runs.values()) {
      for (const c of chain) {
        const track = c.track, cls = c.value.cls;
        c.info.recordAccepted = false; c.info.hadBest = false;
        // the time to beat is the best of this class: a faster class's time is not a record for a slower one (C4-05)
        const old = bestFor(out, track, cls);
        // Keep the original raw finishT < rounded stored best.race boundary.
        if (!old || c.finishT < old.race) {
          // the ghost follows the fastest time on the course in any class, never clobbering a faster saved trial ghost
          const fastest = Math.min(Infinity, ...bestEntries(out, track).map((e) => e.rec.race), out.trial[track]?.race ?? Infinity, out.ghosts[track]?.total ?? Infinity);
          c.info.recordAccepted = true; c.info.hadBest = !!old;
          (out.bests[track] = out.bests[track] || {})[cls] = copy(c.value);
          if (c.ghost && c.finishT < fastest) out.ghosts[track] = copy(c.ghost);
        }
      }
    }
    out.stats.gallonsSpilled = Math.round((out.stats.gallonsSpilled + spilled) * 10) / 10;
    // Daily Races apply in date order, so a late retry cannot undo a streak
    for (const c of dailies.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
      const old = out.daily[c.date], entry = { track: c.track, team: c.team, place: c.place, time: c.time };
      const best = betterDaily(old, entry);
      const longest = out.stats.bestStreak;
      c.info.dailyBest = best === entry && !!old; c.info.dailyFirst = creditDay(out, c.date);
      out.daily[c.date] = best;
      c.info.streak = out.dailyStreak.n; c.info.streakBest = out.stats.bestStreak > longest;
    }
    for (const k of Object.keys(out.daily).sort().slice(0, -DAILY_KEEP)) delete out.daily[k];
    for (const c of trials) {
      const old = out.trial[c.track];
      const medal = Number.isInteger(c.medal) ? Math.min(3, Math.max(0, c.medal)) : 0;
      c.info.trialBest = !old || c.race < old.race;
      // the ghost you race follows your Time Trial best, even when a Quick Race has set a faster time on the same course
      if (c.info.trialBest && object(c.ghost)) out.ghosts[c.track] = copy(c.ghost);
      c.info.lapBest = Number.isFinite(c.lap) && (!old || !old.lap || c.lap < old.lap);
      c.info.medal = medal; c.info.medalNew = !!old ? medal > old.medal : medal > 0;
      out.trial[c.track] = { race: old ? Math.min(old.race, c.race) : c.race, lap: Number.isFinite(c.lap) ? (old && old.lap ? Math.min(old.lap, c.lap) : c.lap) : (old ? old.lap : null), medal: old ? Math.max(old.medal, medal) : medal };
    }
    for (const c of cups) {
      if (c.id) {
        if (own(out.cupReceipts, c.id)) {
          Object.assign(c.info, { claimed: true, unlockedTeam: null, unlockedClass: null, unlockedCup: null, unlockedMirror: false });
          continue;
        }
        out.cupReceipts[c.id] = true;
      }
      if (!out.cups[c.key] || c.place < out.cups[c.key]) out.cups[c.key] = c.place;
      if (resolveAwards && !c.info.resolved) {
        c.info.unlockedTeam = c.won ? c.teamOrder.find((id) => !out.unlocked.teams.includes(id)) || null : null;
        c.info.scald = c.won && c.soak;
        // a cup won on Scald opens the new class above it
        c.info.boil = c.won && c.scald;
        // and the mirrored courses
        c.info.mirror = c.won && c.scald;
        // a podium in the Bathhouse Cup opens the Ouachita Cup
        c.info.ouachita = c.cup === 'bathhouse' && c.place <= 3;
        c.info.resolved = true;
      }
      // A blocked first read leaves the award intent unresolved, independently
      // of App.gp. A failed write retains these exact IDs, never "unlock next".
      if (c.info.resolved) {
        if (c.info.unlockedTeam && !out.unlocked.teams.includes(c.info.unlockedTeam)) out.unlocked.teams.push(c.info.unlockedTeam);
        // the trophy screen announces it
        if (c.info.scald && !out.unlocked.classes.includes('scald')) { out.unlocked.classes.push('scald'); c.info.unlockedClass = 'scald'; }
        if (c.info.boil && !out.unlocked.classes.includes('boil')) { out.unlocked.classes.push('boil'); c.info.unlockedClass = 'boil'; }
        if (c.info.mirror && !out.unlocked.mirror) { out.unlocked.mirror = true; c.info.unlockedMirror = true; }
        if (c.info.ouachita && !out.unlocked.cups.includes('ouachita')) { out.unlocked.cups.push('ouachita'); c.info.unlockedCup = 'ouachita'; }
      }
    }
    out.lastTeam = availableTeam(out, out.lastTeam);
    return out;
  };
  const clear = (v) => { memory = copy(v); for (const c of dailies) c.info.credited = true; for (const c of cups) c.info.consumed = true; settings = {}; selection = {}; races = wins = spilled = 0; runs = new Map(); cups = []; trials = []; dailies = []; };
  return {
    current,
    damage: () => damaged,
    newer: () => { problem = 'newer'; damaged = null; },
    load() { const f = current(); if (f.readable) memory = copy(f.save); if (!memory) memory = DEFAULT_SAVE(); return copy(memory); },
    commit(target, intent = {}) {
      const info = remember(intent), fresh = current();
      if (fresh.readable) memory = copy(fresh.save);
      const value = merge(memory || DEFAULT_SAVE(), fresh.readable);
      sync(target, value);
      let stored = false, wp = null;
      if (fresh.readable) {
        try {
          const raw = JSON.stringify(value);
          if (read() !== fresh.raw || (cupRead && cupRead() !== fresh.cupRaw)) { current(); wp = problem || 'changed'; }
          else { write(raw); stored = true; }
        } catch { wp = 'blocked'; }
      }
      const result = { stored, readable: fresh.readable, problem: stored ? null : (fresh.readable ? (wp || 'blocked') : problem), ...(info || {}) };
      if (info?.dailyFirst) result.dailyFirst = stored && !info.credited;
      if (info?.consumed) Object.assign(result, { claimed: true, unlockedTeam: null, unlockedClass: null, unlockedCup: null, unlockedMirror: false });
      if (stored) clear(value);
      return result;
    },
    // Player-chosen recovery: keep a copy of the unreadable value under KEY-corrupt, store a fresh save, then
    // merge this session's pending changes into it. Never runs on its own.
    reset(target, expected = damaged) {
      const no = (reason, p = problem, readable = false) => ({ stored: false, readable, problem: p, reason, damaged });
      const check = () => {
        const f = current();
        if (problem === 'newer' || problem === 'blocked') return no(problem);
        if (f.readable) { memory = copy(f.save); sync(target, merge(memory, false)); return no(f.raw === null ? 'removed' : 'repaired', null, true); }
        return problem === 'damaged' && typeof expected === 'string' && damaged === expected ? f : no('changed', problem || 'changed');
      };
      let f = check(); if ('stored' in f) return f;
      try { if (backup(expected) === false) throw 0; } catch { return no('backup', 'damaged'); }
      f = check(); if ('stored' in f) return f;
      const snap = cups.map((c) => ({ ...c.info })), val = merge(DEFAULT_SAVE(), true), raw = JSON.stringify(val);
      const rev = () => cups.forEach((c, i) => Object.assign(c.info, snap[i]));
      try {
        if (read() !== expected || (cupRead && cupRead() !== f.cupRaw)) { rev(); return check(); }
        write(raw);
      } catch { rev(); return no('write', 'damaged'); }
      problem = damaged = null; sync(target, val); clear(val);
      return { stored: true, readable: true, problem: null, reason: 'reset' };
    },
    problem: () => problem,
    grandfathered: () => grandfathered,
  };
}

const writer = createSaveWriter();
export const loadSave = () => writer.load();
export const writeSave = (save, intent) => writer.commit(save, intent);
export const resetSave = (save, expected) => writer.reset(save, expected);
export const damagedSave = () => writer.damage();
export const saveProblem = () => writer.problem();
export const saveGrandfathered = () => writer.grandfathered();

// Every check and mutation below runs within the same lock as profile writes.
const CUP_KEY = 'hsg-tub-rally-cup-v1';
export function cupId() {
  return globalThis.crypto?.randomUUID?.() || 'gp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

// A valid table uses every place once per leg. For each team enumerate
// unordered ways to earn its base points. Match them against the available
// places across all legs, including the cases where several teams tie.
function attainable(points, legs) {
  if (points.reduce((n, p) => n + p, 0) !== legs * POINTS.reduce((n, p) => n + p, 0)) return false;
  const choices = points.map(total => {
    const rows = [];
    function collect(left, start, picked) {
      if (picked.length === legs) { if (!left) rows.push(picked); return; }
      for (let i = start; i < POINTS.length; i++) {
        if (POINTS[i] <= left) collect(left - POINTS[i], i, [...picked, i]);
      }
    }
    collect(total, 0, []);
    return rows;
  }).sort((a, b) => a.length - b.length);
  const counts = POINTS.map(() => legs), seen = new Set();
  function match(n) {
    if (n === choices.length) return true;
    const key = counts.join('');
    if (seen.has(key)) return false;
    seen.add(key);
    for (const row of choices[n]) {
      for (const i of row) counts[i]--;
      if (counts.every(v => v >= 0) && match(n + 1)) return true;
      for (const i of row) counts[i]++;
    }
    return false;
  }
  return match(0);
}

function checkpoint(c) {
  if (!object(c) || c.v !== 1 || !own(CUP_BY_ID, c.cup) || !own(CLASSES, c.classId) ||
      !Number.isSafeInteger(c.seed) || !Number.isInteger(c.round) || c.round < 0 || c.round > 3 ||
      !Array.isArray(c.tracks) || c.tracks.length !== 4 || c.tracks.some((t, i) => t !== CUP_BY_ID[c.cup].tracks[i]) ||
      !Array.isArray(c.rivals) || c.rivals.length !== 7 || !object(c.table) || Object.keys(c.table).length !== 8) return null;
  const teams = [c.team, ...c.rivals], legs = c.round + 1;
  if (new Set(teams).size !== 8) return null;
  for (const team of teams) {
    const r = c.table[team];
    if (typeof team !== 'string' || !own(TEAM_BY_ID, team) || !object(r) || r.team !== team ||
        r.human !== (team === c.team) || ![r.points, r.clean, r.bribes].every(Number.isInteger) ||
        r.clean < 0 || r.clean > legs || r.bribes < 0 || r.bribes > legs * 10) return null;
  }
  if (!attainable(Object.values(c.table).map(r => r.points - r.clean), legs)) return null;
  c.name = CUP_BY_ID[c.cup].name;
  if (!own(c, 'id') && !own(c, 'revision')) {
    // Deterministic until the next leg stores a revision. No public proof
    // for a pre-upgrade checkpoint, even if its local standings are valid.
    c.id = ['legacy', c.cup, c.classId, c.seed, ...teams].join('-');
    // Two older tabs can have played a different version of the very same
    // leg. The ordered point, Clean and ticket totals distinguish them.
    c.revision = ['legacy', c.round, ...Object.values(c.table).flatMap(r => [r.points, r.clean, r.bribes])].join('-');
    c.eligible = false;
  }
  const identifier = x => typeof x === 'string' && /^[a-z0-9-]{3,200}$/.test(x);
  if (![c.id, c.revision].every(identifier)) return null;
  c.eligible = c.eligible === true && identifier(c.runId) && !c.id.startsWith('legacy-');
  return c;
}

const sameRaw = (o) => LS().getItem(KEY) === o.p && LS().getItem(CUP_KEY) === o.raw;
function slot() {
  const p = writer.current();
  if (!p.readable) return null;
  let c;
  try { c = JSON.parse(p.cupRaw); } catch { return { raw: p.cupRaw, cup: null, p: p.raw }; }
  return { raw: p.cupRaw, cup: checkpoint(c), p: p.raw };
}
export const loadCup = () => { try { return slot()?.cup || null; } catch { return null; } };
export const sameCup = (a, b) => a === b || !!(a && b && a.id === b.id && a.round === b.round && a.revision === b.revision);
function changeCup(cup, expected) {
  try {
    const o = slot();
    if (!o || !sameCup(o.cup, expected)) return false;
    if (cup && (!checkpoint(copy(cup)) || (cup.id === expected?.id && cup.round <= expected.round))) return false;
    if (!sameRaw(o)) { slot(); return false; }
    cup ? LS().setItem(CUP_KEY, JSON.stringify(cup)) : LS().removeItem(CUP_KEY);
    return true;
  } catch { return false; }
}
export const storeCup = (cup, expected) => changeCup(cup, expected);
export const clearCup = expected => !!expected && changeCup(null, expected);

// A navigation can destroy the page before the Web Lock callback runs.
// Transfer only queued changes, never the tab's cached profile. Another
// launch claims the one-use key inside the same lock as normal writers.
const pending = new Set(), LEAVING = KEY + '-leaving-';
export function queueSave(intent, action) {
  pending.add(intent);
  return withSaveLock(() => { if (pending.delete(intent)) return action(); });
}
export function pendingSettings(settings) { for (const item of pending) if (item.settings) Object.assign(settings, item.settings); }
export function leaveSave() {
  if (!pending.size || writer.problem() === 'newer') return;
  try {
    const o = slot(), cur = o && writer.current();
    if (!cur?.readable || cur.raw !== o.p) return;
    const changes = [], settings = {}, before = {};
    for (const { race, leg } of pending) if (race) changes.push({ race: { ...race, token: {} }, leg });
    pendingSettings(settings);
    for (const k of Object.keys(settings)) before[k] = cur.save.settings[k];
    if (!sameRaw(o)) { slot(); return; }
    LS().setItem(LEAVING + cupId(), JSON.stringify({ v: 1, changes, settings, before, existing: cur.raw !== null }));
    pending.clear();
  } catch {}
}
export async function resumeSaves() {
  if (writer.problem() === 'newer') return;
  let keys;
  try { keys = Object.keys(LS()).filter(k => k.startsWith(LEAVING)); } catch { return; }
  if (!keys.length) return;
  await withSaveLock(() => {
    for (const key of keys) {
      if (writer.problem() === 'newer') break;
      try {
        const ls = LS(), raw = ls.getItem(key), o = slot();
        if (!raw || !o) continue;
        const packet = JSON.parse(raw), cur = writer.current();
        if (!cur.readable || cur.raw !== o.p || packet?.v !== 1 || !Array.isArray(packet.changes) || !object(packet.settings) || !object(packet.before)) continue;
        if (packet.existing && cur.raw === null) { if (sameRaw(o)) ls.removeItem(key); else slot(); continue; }
        // Ignore malformed/transplanted input. Replay only known preferences
        // that have not changed since the departing page handed them off.
        const settings = {};
        for (const k of Object.keys(DEFAULT_SAVE().settings)) {
          if (own(packet.settings, k) && JSON.stringify(packet.before[k]) === JSON.stringify(cur.save.settings[k])) settings[k] = packet.settings[k];
        }
        let working = cur.raw;
        const batch = createSaveWriter({ read: () => working, write: r => { working = r; } }), target = {};
        for (const { race } of packet.changes) {
          for (const row of [race.record, race.trial]) if (row && (typeof row.track !== 'string' || !/^[a-z0-9-]+$/.test(row.track) || own(Object.prototype, row.track))) throw Error();
          if (race.record && !own(CLASSES, race.record.value.cls)) throw Error();
          batch.commit(target, { race });
        }
        batch.commit(target, { settings });
        const value = JSON.stringify(projection(JSON.stringify(target)));
        if (ls.getItem(key) !== raw || !sameRaw(o)) { slot(); continue; }
        ls.removeItem(key);
        try { ls.setItem(KEY, value); } catch { ls.setItem(key, raw); continue; }
        for (const { leg } of packet.changes) if (leg?.next) storeCup(leg.next, leg.expected);
      } catch {}
    }
  });
}
