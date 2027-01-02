// Water Fight: a battle in the Hill Wheatley Plaza arena (game mode). Eight tubs circle the plaza's thermal jug
// fountain; item hits throw out twice the usual water; a tub that runs dry is out. The last tub holding water
// wins, or the fullest tub when the clock runs out. Refills only at the fountain (and a trickle from the crowd).
import { retired } from './kart.js';
import { makeRace } from './race.js';

export const BATTLE_SECS = 150;

export function makeBattle(track, opts) {
  const race = makeRace(track, { laps: 99, classId: opts.classId || 'soak', player: opts.human, count: opts.count ?? 8, seed: opts.seed, mode: 'battle', noItems: false, autoplay: opts.autoplay, rivals: opts.rivals });
  // spread the tubs evenly around the ring
  const n = race.karts.length, L = track.length;
  race.karts.forEach((k, i) => {
    const s = (i / n) * L, c = track.at(s), p = track.point(s, 0);
    k.x = p.x; k.z = p.z; k.y = p.y; k.yaw = Math.atan2(c.tx, c.tz); k.s = s; k.safeS = s; k.lap = 1;
    // start a little below full so the fountain matters from the off
    k.arena = true;
    k.water.gal = k.water.cap * 0.9;
  });
  race.hitMul = 1.6;
  race.battle = { out: [], secs: BATTLE_SECS };
  race.stepExtra = stepBattle;
  race.rankArena = battleOrder;
  battleOrder(race);
  return race;
}

function stepBattle(race, track, inputs, dt) {
  const B = race.battle;
  for (const k of race.karts) {
    if (k.out) continue;
    if (retired(k) && race.phase === 'race') {
      k.out = true; k.finishT = race.time; k.state = 'run'; k.held = k.lastInput = null;
      k.shield = k.heldN = k.hoseT = k.sprayT = k.boostT = k.bubbleT = k.stage = k.drift = 0;
      k.water.spillFx = k.vf = k.vl = k.steer = k.yawRate = 0;
      for (const o of race.items.live) if (o.target === k.id) o.target = -1;
      // Race movement runs before elimination. A drain on the same tick cancels the catch.
      const catchAt = k.events.findIndex(e => e.type === 'regrip');
      if (catchAt >= 0) {
        k.dropped = k.events.splice(catchAt, 1)[0].item;
        k.items[k.dropped] = false;
      }
      k.hitImmune = 0;
      B.out.push(k.id);
      k.events.push({ type: 'drained' });
      race.events.push({ type: 'drained', kart: k.id });
    }
  }
  if (race.karts.length - B.out.length <= 1 || race.time >= B.secs) finishBattle(race);
  else battleOrder(race);
}

function battleOrder(race) {
  const alive = race.karts.filter(k => !retired(k)).sort((a, b) => b.water.gal - a.water.gal);
  const order = [...alive, ...race.battle.out.slice().reverse().map(id => race.karts[id])];
  order.forEach((k, i) => { k.place = i + 1; });
  return order;
}

export function finishBattle(race) {
  if (race.phase !== 'race' || (race.karts.length - race.battle.out.length > 1 && race.time < race.battle.secs)) return;
  race.phase = 'done';
  race.results = battleOrder(race).map((k, i) => ({
    eligible: true,
    place: i + 1, kart: k.id, team: k.team, human: k.human, time: k.out ? k.finishT : race.time, estimated: false,
    rawGal: k.water.gal, cap: k.water.cap, gear: Object.freeze({ ...k.items }), gal: Math.round(k.water.gal * 10) / 10, items: Object.values(k.items).filter(Boolean).length, clean: false,
    points: Math.max(0, 8 - i), tickets: k.tickets, out: !!k.out,
  }));
}
