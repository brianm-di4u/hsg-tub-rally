import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, makeWrongWay, stepWrongWay, progressOf, DT } from '../src/js/sim/race.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { makeHeat, BADGE_TEAMS } from '../src/js/sim/rules-real.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const loadTrack = (id) => new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', `${id}.json`), 'utf8')));

function skipCountdown(race, track) {
  while (race.phase === 'countdown') stepRace(race, track, [], DT);
}

test('W2-P-N03: Bathhouse Row solo Scald seed 42 sustained U-turn triggers wrong-way, avoids phantom laps, and clears on forward recovery', () => {
  const track = loadTrack('bathhouse-row');
  const race = makeRace(track, { laps: 3, classId: 'scald', player: 'engine-six', seed: 42, mode: 'timetrial', noItems: true, count: 1 });
  skipCountdown(race, track);
  const me = race.karts[race.player];
  const ww = makeWrongWay();
  const lapEvents = [];
  let firstActiveTick = -1, activeTicks = 0, minDot = 1, negProgTicks = 0;

  for (let tick = 1; tick <= 600; tick++) {
    const prevS = me.s;
    const inp = tick <= 115
      ? { steer: 1, push: 1, brake: false, hop: false, back: false, item: false }
      : { steer: 0, push: 1, brake: false, hop: false, back: false, item: false };
    stepRace(race, track, [inp], DT);
    stepWrongWay(ww, race, track, me, prevS, DT);
    for (const e of race.events) if (e.type === 'lap' && e.kart === me.id) lapEvents.push({ tick, lap: e.lap });
    if (ww.dot < minDot) minDot = ww.dot;
    if (ww.ds < 0) negProgTicks++;
    if (ww.active) {
      if (firstActiveTick < 0) firstActiveTick = tick;
      activeTicks++;
    }
  }

  assert.ok(firstActiveTick > 100 && firstActiveTick < 260, `wrong-way activates promptly during sustained reversal (got tick ${firstActiveTick})`);
  assert.ok(activeTicks >= 250, `wrong-way stays active across sustained reversed run (got ${activeTicks} ticks)`);
  assert.ok(minDot < -0.9, `reversed heading dot reached ${minDot.toFixed(3)}`);
  assert.ok(negProgTicks > 250, `signed local progress was negative for ${negProgTicks} ticks`);
  assert.equal(lapEvents.length, 0, `no phantom lap events during reversed run: ${JSON.stringify(lapEvents)}`);
  assert.equal(me.finished, false, 'no phantom finish during reversed run');
  assert.ok(progressOf(track, me) < 0, `progress remained negative (${progressOf(track, me).toFixed(1)} m)`);

  // Recover forward: steer right toward open road until aligned with track tangent, then push straight
  let clearedTick = -1;
  for (let t = 1; t <= 240; t++) {
    const prevS = me.s;
    const c = track.at(me.s);
    const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw);
    const dot = fx * c.tx + fz * c.tz;
    const steer = dot < 0.85 ? 1 : 0;
    stepRace(race, track, [{ steer, push: 1, brake: false, hop: false, back: false, item: false }], DT);
    stepWrongWay(ww, race, track, me, prevS, DT);
    if (!ww.active && clearedTick < 0) clearedTick = t;
    if (clearedTick > 0 && t > clearedTick + 30) break;
  }
  assert.ok(clearedTick > 0, 'wrong-way clears promptly on forward recovery');
  assert.equal(ww.active, false, 'wrong-way remains clear while driving forward');
  assert.ok(ww.dot > 0.7, `recovered heading dot is forward (${ww.dot.toFixed(3)})`);
});

test('W2-P-N03: controls (brief braking, look-back forward, power slide, rescue, countdown, finish) never false-trigger wrong-way', () => {
  const track = loadTrack('bathhouse-row');

  // 1) Countdown never triggers
  const r0 = makeRace(track, { laps: 3, classId: 'scald', player: 'engine-six', seed: 42, mode: 'timetrial', noItems: true, count: 1 });
  const ww0 = makeWrongWay();
  for (let i = 0; i < 60; i++) {
    const prevS = r0.karts[0].s;
    stepRace(r0, track, [{ steer: 0, push: 0, brake: true }], DT);
    stepWrongWay(ww0, r0, track, r0.karts[0], prevS, DT);
    assert.equal(ww0.active, false, 'never active during countdown');
  }

  // 2) Brief braking and look-back while driving forward
  skipCountdown(r0, track);
  const me = r0.karts[0];
  for (let i = 0; i < 120; i++) {
    const prevS = me.s;
    stepRace(r0, track, [{ steer: 0, push: 1, brake: false, back: true }], DT);
    stepWrongWay(ww0, r0, track, me, prevS, DT);
    assert.equal(ww0.active, false, 'look-back while driving forward never triggers wrong-way');
  }
  for (let i = 0; i < 120; i++) {
    const prevS = me.s;
    stepRace(r0, track, [{ steer: 0, push: 0, brake: true, back: false }], DT);
    stepWrongWay(ww0, r0, track, me, prevS, DT);
    assert.equal(ww0.active, false, 'braking/reversing while facing forward never triggers wrong-way');
  }

  // 3) Power slide transient excluded
  me.vf = 14;
  me.drift = 1;
  const c = track.at(me.s);
  me.yaw = Math.atan2(-c.tx, -c.tz);
  for (let i = 0; i < 90; i++) {
    stepWrongWay(ww0, r0, track, me, track.wrapS(me.s + 0.3), DT);
    assert.equal(ww0.active, false, 'slide transient (drift !== 0) never triggers wrong-way');
  }

  // 4) Rescue clears an active wrong-way immediately and never re-triggers
  me.drift = 0;
  for (let i = 0; i < 60; i++) stepWrongWay(ww0, r0, track, me, track.wrapS(me.s + 0.3), DT);
  assert.equal(ww0.active, true, 'precondition: reversed non-drift run activates wrong-way');
  me.state = 'rescue';
  stepWrongWay(ww0, r0, track, me, track.wrapS(me.s + 0.3), DT);
  assert.equal(ww0.active, false, 'rescue clears wrong-way immediately');

  // 5) Finish clears wrong-way
  me.state = 'run';
  for (let i = 0; i < 60; i++) stepWrongWay(ww0, r0, track, me, track.wrapS(me.s + 0.3), DT);
  assert.equal(ww0.active, true);
  me.finished = true;
  stepWrongWay(ww0, r0, track, me, track.wrapS(me.s + 0.3), DT);
  assert.equal(ww0.active, false, 'finish clears wrong-way immediately');
});

test('W2-P-N03 / CD-WF2-04: Water Fight (both arena orbits) and Rules of the Row (heat & Badge) exclude wrong-way entirely', () => {
  // Water Fight: Hill Wheatley Plaza both directions
  const plaza = loadTrack('hill-wheatley');
  const battle = makeBattle(plaza, { human: 'engine-six', seed: 42, classId: 'soak' });
  skipCountdown(battle, plaza);
  const bme = battle.karts[battle.player];
  const bww = makeWrongWay();
  for (const dir of [1, -1]) {
    const c = plaza.at(bme.s);
    bme.yaw = Math.atan2(dir * c.tx, dir * c.tz);
    bme.vf = 14;
    for (let i = 0; i < 120; i++) {
      const prevS = bme.s;
      stepRace(battle, plaza, battle.karts.map((_, idx) => idx === battle.player ? { steer: 0, push: 1, brake: false, hop: false } : null), DT);
      stepWrongWay(bww, battle, plaza, bme, prevS, DT);
      assert.equal(bww.active, false, `Water Fight dir=${dir} never triggers wrong-way`);
    }
  }

  // Rules of the Row: Division Heat and Battle of the Badge
  const rowTrack = loadTrack('bathhouse-row');
  for (const cfg of [
    { label: 'Semifinal', teams: ['engine-six', 'lather-linen'], human: 'engine-six', stops: true, exhibition: false },
    { label: 'Battle of the Badge', teams: BADGE_TEAMS, human: 'engine-six', stops: false, exhibition: true },
  ]) {
    const heat = makeHeat(rowTrack, { ...cfg, seed: 42, classId: 'soak' });
    skipCountdown(heat, rowTrack);
    const rme = heat.karts[heat.player];
    const rww = makeWrongWay();
    const c = rowTrack.at(rme.s);
    rme.yaw = Math.atan2(-c.tx, -c.tz);
    rme.vf = 14;
    for (let i = 0; i < 120; i++) {
      const prevS = rme.s;
      stepWrongWay(rww, heat, rowTrack, rme, trackPrev(rowTrack, prevS, 0.3), DT);
      assert.equal(rww.active, false, `${cfg.label} excludes wrong-way entirely`);
    }
  }
});

function trackPrev(track, s, backM) {
  return track.wrapS(s + backM);
}
