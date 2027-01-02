// A race: grid, countdown ("Ready… set… SCRUB!"), laps and checkpoints, standings, finish and results.
// Pure sim (no DOM, no three.js). One serializable object; `stepRace` advances it one fixed tick.
import { makeKart, stepKart, applyZones, collideKarts, retired } from './kart.js';
import { makeDriver, driveAI } from './ai.js';
import { makeStreams, makeRng } from '../rng.js';
import { TEAMS, CLASSES } from '../data/teams.js';
import { MIN_FINISH_GAL } from './water.js';
import { stepItems, makeItemState } from './items.js';

export const DT = 1 / 60;
// How much of a class's rival pace (CLASSES.ai against Soak's) also scales the rivals' top speed (S3-01). Soak is exactly 1.
const AI_CAP_SHARE = 0.6;
// seconds: Ready (0..1.1) Set (1.1..2.2) SCRUB! at 3.2? see phaseLabel
export const COUNTDOWN = 3.2;
// Maximum head-start boost the judges may hand out on a whim in a semifinal (rule 18)
export const WHIM_BOOST_T = 0.55;
// Deterministic class-aware rival launch bands (W1-S3-07):
// u < falseStart -> stumble (swap 0.7 s), u >= 1 - boost -> start boost, middle -> clean launch.
export const AI_LAUNCH = {
  splash: { falseStart: 0.24, boost: 0.04 },
  soak:   { falseStart: 0.12, boost: 0.14 },
  scald:  { falseStart: 0.06, boost: 0.26 },
  boil:   { falseStart: 0.02, boost: 0.38 },
};

export function gridPoses(track, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / 2), col = i % 2;
    const s = track.wrapS(-8 - row * 7.5 - col * 2.5);
    const c = track.at(s);
    const half = Math.min(c.wl, c.wr);
    const d = (col === 0 ? -1 : 1) * Math.min(3.2, half - 1.6);
    const p = track.point(s, d);
    out.push({ x: p.x, z: p.z, y: p.y, yaw: Math.atan2(c.tx, c.tz), s });
  }
  return out;
}

// opts: { laps, classId, player: teamId | null, rivals: [teamId…], seed, mode, noItems, order: [teamId…] front to back, slot }
export function makeRace(track, opts = {}) {
  const seed = opts.seed ?? 1;
  const rng = makeStreams(seed);
  const classId = opts.classId || 'soak';
  const n = opts.count ?? 8;
  const ids = [];
  if (opts.player) ids.push(opts.player);
  const pool = (opts.rivals && opts.rivals.length ? opts.rivals : TEAMS.map((t) => t.id)).filter((id) => !ids.includes(id));
  while (ids.length < n && pool.length) ids.push(pool.splice(rng.race.int(pool.length), 1)[0]);
  // the player starts at the back of the grid and rivals in random order ahead, unless the caller seats the field
  // (S1-19: Grand Prix rounds after the first line up by the cup standings, leader on the front row)
  let order = ids.slice(opts.player ? 1 : 0);
  if (opts.player) order.push(opts.player);
  if (opts.order && opts.order.length) {
    const seated = opts.order.filter((id, i) => ids.includes(id) && opts.order.indexOf(id) === i);
    order = seated.concat(order.filter((id) => !seated.includes(id)));
  }
  // the balance tool seats its bot
  if (opts.player && opts.slot != null) { order = order.filter((id) => id !== opts.player); order.splice(Math.min(Math.max(0, opts.slot), order.length), 0, opts.player); }
  const poses = gridPoses(track, order.length);
  const karts = order.map((id, i) => makeKart(i, id, classId, poses[i], { human: id === opts.player }));
  const drivers = karts.map((k) => (k.human && !opts.autoplay ? null : makeDriver(k, classId, rng.ai, k.human ? 1.02 : 0.94 + rng.ai.next() * 0.1)));
  // Dedicated deterministic launch stream so rival starts are independent of countdown tick cadence and rng.ai
  const launchRng = makeRng((seed >>> 0) ^ 0x1a04c);
  const aiLaunch = karts.map(() => launchRng.next());
  return {
    v: 1, trackId: track.id, mode: opts.mode || 'race', classId, laps: opts.laps ?? 3, seed, time: -COUNTDOWN,
    phase: 'countdown', karts, drivers, rng, player: karts.findIndex((k) => k.human), finishOrder: [],
    items: makeItemState(track, opts), noItems: !!opts.noItems, unitCap: !!(opts.unitCap || (opts.mode === 'timetrial' && order.length === 1)),
    results: null, tick: 0, pushAtGo: {}, aiLaunch,
    events: [],
  };
}

export function phaseLabel(race) {
  if (race.phase !== 'countdown') return race.time < 1.0 && race.phase === 'race' ? 'SCRUB!' : '';
  const t = race.time + COUNTDOWN;
  return t < 1.1 ? 'READY' : t < 2.2 ? 'SET' : '…';
}

export function progressOf(track, k) {
  if (k.lap <= 0) return k.s - track.length;
  return (k.lap - 1) * track.length + k.s;
}

// Sustained wrong-way detection for closed circuit races (excludes Row, Water Fight, slides, rescues, countdown, finish).
export const WRONG_WAY = { dot: -0.7, clearDot: 0.25, speed: 5, hold: 0.75, clearFwd: 0.15 };
export function makeWrongWay() { return { active: false, t: 0, fwdT: 0, dot: 1, ds: 0 }; }
export function stepWrongWay(st, race, track, k, prevS, dt = DT) {
  if (!st) st = makeWrongWay();
  if (!race || !track || !k || race.row || race.battle || race.phase !== 'race' || k.finished || k.out) {
    st.active = false; st.t = 0; st.fwdT = 0; st.dot = 1; st.ds = 0;
    return st;
  }
  const c = track.at(k.s);
  const dot = Math.sin(k.yaw) * c.tx + Math.cos(k.yaw) * c.tz;
  const ds = prevS == null ? 0 : track.ds(prevS, k.s);
  st.dot = dot; st.ds = ds;
  if (st.active) {
    if (k.state === 'rescue' || k.state === 'circle' || dot >= WRONG_WAY.clearDot) {
      st.active = false; st.t = 0; st.fwdT = 0;
    } else if (ds > 0.02) {
      st.fwdT += dt;
      if (st.fwdT >= WRONG_WAY.clearFwd) { st.active = false; st.t = 0; st.fwdT = 0; }
    } else {
      st.fwdT = 0;
    }
  } else {
    st.fwdT = 0;
    if (k.state === 'run' && !k.drift && k.vf >= WRONG_WAY.speed && dot <= WRONG_WAY.dot && ds < -0.01) {
      st.t += dt;
      if (st.t >= WRONG_WAY.hold) st.active = true;
    } else {
      st.t = 0;
    }
  }
  return st;
}

export function stepRace(race, track, inputs, dt = DT) {
  if (race.phase === 'done') return;
  race.tick++;
  race.events.length = 0;
  const L = track.length;
  if (race.phase === 'countdown') {
    race.time += dt;
    // a push held from READY is a false start; a press in the last moment before SCRUB! is a start boost
    race.karts.forEach((k, i) => {
      if (!k.human) return;
      const inp = inputs[i] || {};
      const pushing = inp.push > 0.5;
      const t = race.time;
      if (pushing && race.pushAtGo[i] == null) race.pushAtGo[i] = t;
      if (!pushing) race.pushAtGo[i] = null;
    });
    if (race.time >= 0) {
      race.phase = 'race';
      race.time = 0;
      race.karts.forEach((k, i) => {
        const t0 = race.pushAtGo[i];
        if (k.human) {
          if (t0 != null && t0 > -0.45) { k.boostT = 0.9 * (k.stats.startBoost ?? 1); k.boostKind = 'start'; k.events.push({ type: 'boost', kind: 'start' }); }
          // S2-04: pushing from READY costs 0.7 s of slow going, and the player is told
          else if (t0 != null && t0 < -1.6) { k.state = 'swap'; k.stateT = 0.7; k.falseStart = true; k.events.push({ type: 'falsestart' }); }
          else if (k.whim) { k.boostT = WHIM_BOOST_T; k.boostKind = 'whim'; k.events.push({ type: 'boost', kind: 'whim' }); }
          return;
        }
        const drv = race.drivers[i];
        if (!drv) {
          if (k.whim) { k.boostT = WHIM_BOOST_T; k.boostKind = 'whim'; k.events.push({ type: 'boost', kind: 'whim' }); }
          return;
        }
        const band = AI_LAUNCH[drv.cls?.id] || AI_LAUNCH.soak;
        const u = race.aiLaunch ? race.aiLaunch[i] : 0.5;
        if (u < band.falseStart) { k.state = 'swap'; k.stateT = 0.7; k.falseStart = true; }
        else if (u >= 1 - band.boost) { k.boostT = 0.7 * (k.stats.startBoost ?? 1); k.boostKind = 'start'; k.events.push({ type: 'boost', kind: 'start' }); }
        else if (k.whim) { k.boostT = WHIM_BOOST_T; k.boostKind = 'whim'; k.events.push({ type: 'boost', kind: 'whim' }); }
      });
    }
    return;
  }
  race.time += dt;

  const leaderProg = Math.max(...race.karts.map((k) => progressOf(track, k)));
  const human = race.player >= 0 && !race.karts[race.player].out ? race.karts[race.player] : null;
  const raceFrac = Math.min(1, Math.max(0, leaderProg / (race.laps * L)));
  const prevS = race.karts.map((k) => k.s);
  const stepped = new Uint8Array(race.karts.length);
  race.karts.forEach((k, i) => {
    if (retired(k)) { k.events.length = 0; return; }
    let inp = inputs[i];
    let capMul = 1;
    const drv = race.drivers[i];
    if (drv) {
      if (!race.unitCap) {
        if (!race.row) {
          // rubber band toward the human (or the leader when there is none), fading out late in the race
          const ref = human ? progressOf(track, human) : leaderProg;
          const gap = ref - progressOf(track, k);
          const fade = raceFrac > 0.7 ? Math.max(0, 1 - (raceFrac - 0.7) / 0.3) : 1;
          capMul = 1 + Math.max(-1, Math.min(1, gap / 70)) * drv.cls.rubber * fade;
        }
        // rivals in a harder class also get a faster top end, not only a faster line
        capMul *= 1 + AI_CAP_SHARE * (drv.cls.ai / CLASSES.soak.ai - 1);
      }
      inp = driveAI(k, drv, track, { capMul, race }, dt);
    }
    inp = inp || { steer: 0, push: 0, brake: false, hop: false };
    stepKart(k, inp, track, dt, { capMul: drv ? capMul : 1, deferZones: true });
    k.prevInput = k.lastInput || null;
    k.lastInput = inp;
    stepped[i] = 1;
  });
  collideKarts(race.karts, dt, track);
  race.karts.forEach((k, i) => {
    if (!stepped[i] || retired(k) || k.state === 'rescue') return;
    applyZones(k, track, dt);
    if (!race.stepExtra) updateLaps(race, track, k, prevS[i]);
  });
  if (race.battle) race.rankArena(race); // roll and target by live water before applying item effects
  if (!race.noItems) stepItems(race, track, inputs, dt);
  if (race.stepExtra) {
    // modes with their own rules (Rules of the Row): standings by distance, the mode decides when it ends
    race.stepExtra(race, track, inputs, dt);
    if (race.battle) return;
    race.karts.slice().sort((a, b) => (b.finished ? 1e6 - b.finishT : b.rowDist || 0) - (a.finished ? 1e6 - a.finishT : a.rowDist || 0)).forEach((k, p) => { k.place = p + 1; });
    return;
  }
  // standings
  const ranked = race.karts.slice().sort((a, b) => {
    if (a.finished && b.finished) return a.finishT - b.finishT;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return progressOf(track, b) - progressOf(track, a);
  });
  ranked.forEach((k, p) => { k.place = p + 1; });
  // end: when the human finishes, give the others up to 12 s, then estimate the rest
  if (race.phase === 'race') {
    const allDone = race.karts.every((k) => k.finished);
    const firstT = race.finishOrder.length ? race.karts[race.finishOrder[0]].finishT : Infinity;
    const timeout = human ? (human.finished && race.time - human.finishT > 12) : race.time - firstT > 20;
    if (allDone || timeout || race.time > race.laps * track.length / 4) finishRace(race, track);
  }
}

// Keep the same crossing facts while other tubs finish or the driver opens Results.
export function finishLoad(k) {
  const gear = Object.freeze({ ...k.items });
  const lost = Object.freeze(Object.keys(gear).filter(id => !gear[id]));
  const { gal, refilled, spilled, cap } = k.water;
  return Object.freeze({ rawGal: gal, rawRefilled: refilled, spilled, cap, gear,
    gal: Math.round(gal * 10) / 10, dry: gal < MIN_FINISH_GAL, lost,
    items: Object.keys(gear).length - lost.length, tickets: k.tickets,
    refilled: Math.round(refilled * 10) / 10, at: k.finished ? k.finishT : null });
}

export function humanWin(race) {
  const first = race.results?.[0];
  return !!(race.phase === 'done' && first?.human && !first.out && first.eligible);
}

// Stop at the same cutoff as watching. One bounded chunk per animation frame.
export function advanceFinish(race, track) {
  if (!race.karts[race.player]?.finished) return;
  for (let n = 0; n < 90 && race.phase === 'race'; n++) stepRace(race, track, []);
}

function updateLaps(race, track, k, prevS) {
  const L = track.length, s = k.s, cps = track.cps;
  if (k.finished) return;
  // forward crossing of the start line
  if (prevS > L - 80 && s < 80 && prevS > s) {
    // S6-11: lapMax is the highest lap already counted. Backing over the line and crossing again goes back to a lap that was
    // counted, and counts nothing a second time: no extra lap time, no second lap event or cue
    if (k.lap === 0) { k.lap = 1; k.cpNext = 0; if (k.lapMax < 1) { k.lapStart = race.time; k.lapMax = 1; } }
    else if (k.cpNext >= Math.ceil(cps.length * 0.85) && k.lap < k.lapMax) { k.lap++; k.cpNext = 0; }
    else if (k.cpNext >= Math.ceil(cps.length * 0.85)) {
      k.lapTimes.push(race.time - k.lapStart);
      k.lapStart = race.time;
      k.lap++; k.cpNext = 0; k.lapMax = k.lap;
      race.events.push({ type: 'lap', kart: k.id, lap: k.lap });
      if (k.lap > race.laps) {
        k.finished = true; k.finishT = race.time; race.finishOrder.push(k.id);
        k.finishLoad = finishLoad(k);
        k.clean = !k.finishLoad.dry && !k.finishLoad.lost.length;
        race.events.push({ type: 'finish', kart: k.id });
      }
    }
  } else if (prevS < 80 && s > L - 80 && prevS < s) {
    // backed over the line
    if (k.lap > 0) { k.lap--; k.cpNext = cps.length; }
  }
  // checkpoints in order
  while (k.lap > 0 && k.cpNext < cps.length) {
    const cs = cps[k.cpNext] * track.step;
    const ahead = track.ds(cs, s);
    if (ahead >= 0 && ahead < 60) k.cpNext++; else break;
  }
}

export const POINTS = [10, 8, 6, 5, 4, 3, 2, 1];

export function finishRace(race, track) {
  if (race.phase === 'done') return;
  race.phase = 'done';
  const L = track.length;
  // estimate unfinished times from remaining distance at their recent pace
  const est = race.karts.map((k) => {
    if (k.finished) return { k, t: k.finishLoad?.at ?? k.finishT };
    const remain = race.laps * L - progressOf(track, k);
    const pace = Math.max(8, Math.abs(k.vf) || 12);
    return { k, t: race.time + remain / pace };
  });
  est.sort((a, b) => a.t - b.t);
  race.results = est.map(({ k, t }, i) => ({
    place: i + 1, kart: k.id, team: k.team, human: k.human, time: t, estimated: !k.finished,
    ...(k.finishLoad || finishLoad(k)),
    eligible: k.finished, clean: k.finished && !!k.clean,
    points: POINTS[i] ?? 0, bestLap: k.lapTimes.length ? Math.min(...k.lapTimes) : null,
  }));
  race.results.forEach((r) => { if (r.clean) r.points += 1; });
}

export { CLASSES };
