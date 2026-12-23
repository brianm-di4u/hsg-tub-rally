// W2-B15 (W1-S1-02): Mode-specific stakes & water-source honesty across Quick, GP, Trial, Daily, Row, Badge, and Water Fight.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Track } from '../src/js/sim/track.js';
import { makeBattle, finishBattle } from '../src/js/sim/battle.js';
import { stepRace, finishLoad, DT } from '../src/js/sim/race.js';
import { ITEMS, useItem } from '../src/js/sim/items.js';
import { makeHeat, BADGE_TEAMS } from '../src/js/sim/rules-real.js';
import { betterDaily, dailyPlan, DAILY_LAPS, DAILY_CLASS } from '../src/js/daily.js';
import { createSaveWriter } from '../src/js/save.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const loadTrack = (id) => new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', `${id}.json`), 'utf8')));

test('W1-S1-02 / plaza-water-language: Water Fight excludes tickets/judges and matches exact jug, 0.08 gal/s crowd, capped Hose, and 35% Blaster transfer', () => {
  const track = loadTrack('hill-wheatley');
  const race = makeBattle(track, { human: 'engine-six', classId: 'soak', seed: 7 });
  assert.equal(race.items.tickets.length, 0, 'arena has zero circuit tickets');
  assert.equal(race.items.judges.length, 0, 'arena has zero circuit judge lanes');
  assert.ok(race.items.bubbles.length > 0, 'arena keeps item bubbles');

  race.drivers.fill(null);
  race.phase = 'race';
  race.time = 10;
  const me = race.karts[race.player];
  const target = race.karts.find((k) => k !== me);

  // 1) Outer crowd passive 0.08 gal/s trickle without paid-passage feedback
  me.water.gal = 20;
  me.water.bySource.crowd = 0;
  me.water.refillFx = 0;
  let jugEvents = 0;
  for (let i = 0; i < 60; i++) {
    const c = track.at(45), p = track.point(45, 11);
    Object.assign(me, { x: p.x, y: p.y, z: p.z, s: 45, d: 11, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0 });
    stepRace(race, track, [], DT);
    if (me.events.some((e) => e.type === 'jug')) jugEvents++;
  }
  assert.ok(Math.abs(me.water.bySource.crowd - 0.08) < 1e-4, `outer crowd yields 0.08 gal/s (got ${me.water.bySource.crowd})`);
  assert.equal(jugEvents, 0, 'passive crowd gain never triggers paid-passage jug event');
  assert.equal(me.water.refillFx, 0, 'passive crowd gain never triggers refillFx');

  // 2) Moving jug passage pays +2.5 gal with jug event
  const z1 = track.zones.find((z) => z.type === 'refill');
  me.water.gal = 20;
  me.water.bySource.refill = 0;
  let jugGain = 0;
  for (let i = 0; i < 60; i++) {
    const s = track.wrapS(z1.s0 + 1 + i * 0.12), c = track.at(s), p = track.point(s, -11);
    Object.assign(me, { x: p.x, y: p.y, z: p.z, s, d: -11, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0 });
    stepRace(race, track, [], DT);
    for (const e of me.events) if (e.type === 'jug') jugGain += e.gain;
  }
  assert.ok(Math.abs(me.water.bySource.refill - 2.5) < 1e-4 && Math.abs(jugGain - 2.5) < 1e-4, `moving jug pass yields +2.5 gal (refill=${me.water.bySource.refill}, event=${jugGain})`);

  // 3) Fire Hose adds +12 gal at 14 gal and caps cleanly at tub capacity
  me.water.gal = 14;
  me.held = 'hose'; me.heldN = 1;
  useItem(race, track, me, false);
  assert.ok(Math.abs(me.water.gal - 26) < 1e-4, `Fire Hose adds 12 gal from 14 -> 26 (got ${me.water.gal})`);
  me.water.gal = me.water.cap - 4;
  me.held = 'hose'; me.heldN = 1;
  useItem(race, track, me, false);
  assert.ok(Math.abs(me.water.gal - me.water.cap) < 1e-4, 'Fire Hose gain is capped at tub capacity');
  assert.match(ITEMS.hose.tip, /up to 12 gal/i, 'ITEMS.hose.tip matches capped 12 gal gain');

  // 4) Water Blaster transfers 35% of sprayed water from target ahead
  me.hoseT = 0; me.boostT = 0;
  const s0 = 60, c0 = track.at(s0), pMe = track.point(s0, 0), pTgt = track.point(s0 + 5, 0);
  const pAway = track.point(track.wrapS(s0 + 80), 0);
  for (const k of race.karts) if (k !== me && k !== target) Object.assign(k, { x: pAway.x, y: pAway.y, z: pAway.z, s: track.wrapS(s0 + 80), d: 0, vf: 0, vl: 0 });
  Object.assign(me, { x: pMe.x, y: pMe.y, z: pMe.z, s: s0, d: 0, yaw: Math.atan2(c0.tx, c0.tz), vf: 0, vl: 0 });
  Object.assign(target, { x: pTgt.x, y: pTgt.y, z: pTgt.z, s: s0 + 5, d: 0, yaw: Math.atan2(c0.tx, c0.tz), vf: 0, vl: 0, bubbleT: 0 });
  me.water.gal = 20; target.water.gal = 20;
  me.water.bySource.item = 0;
  me.held = 'blaster'; me.heldN = 1;
  useItem(race, track, me, false);
  const tgtBefore = target.water.gal;
  for (let i = 0; i < 30; i++) {
    Object.assign(me, { x: pMe.x, y: pMe.y, z: pMe.z, s: s0, d: 0, yaw: Math.atan2(c0.tx, c0.tz), vf: 0, vl: 0 });
    Object.assign(target, { x: pTgt.x, y: pTgt.y, z: pTgt.z, s: s0 + 5, d: 0, yaw: Math.atan2(c0.tx, c0.tz), vf: 0, vl: 0 });
    stepRace(race, track, [], DT);
  }
  const taken = tgtBefore - target.water.gal;
  const gained = me.water.bySource.item;
  assert.ok(taken > 2 && Math.abs(gained / taken - 0.35) < 0.02, `Blaster transfers 35% (taken=${taken.toFixed(2)}, gained=${gained.toFixed(2)}, ratio=${(gained / taken).toFixed(3)})`);
  assert.match(ITEMS.blaster.tip, /35%/, 'ITEMS.blaster.tip states 35% transfer');

  // 5) Eliminated human still earns 8..1 placement points on resolution with clean=false, out=true
  me.water.gal = 0.1;
  stepRace(race, track, [], DT);
  assert.equal(me.out, true, 'human retires at <= 0.2 gal');
  race.time = race.battle.secs;
  finishBattle(race);
  const hRow = race.results.find((r) => r.human);
  assert.equal(hRow.out, true);
  assert.equal(hRow.clean, false);
  assert.ok(hRow.points >= 1 && hRow.points <= 8, `OUT human still receives 1..8 placement points (got ${hRow.points})`);
});

test('W1-S1-02 / s3-stakes: Clean reflects raw 9.99 vs 10.00 gal and possession; Row has 3 stops, Badge 0; Daily stays separate from standard class records', () => {
  // Raw water threshold at identical tilt
  const k999 = { water: { gal: 9.99, tf: 0.12, tr: 0, spilled: 10 }, items: { towel: true, mat: true, soap: true, loofah: true } };
  const k100 = { water: { gal: 10.0, tf: 0.12, tr: 0, spilled: 10 }, items: { towel: true, mat: true, soap: true, loofah: true } };
  const kMiss = { water: { gal: 22.0, tf: 0.12, tr: 0, spilled: 2 }, items: { towel: true, mat: false, soap: true, loofah: true } };
  const l999 = finishLoad(k999), l100 = finishLoad(k100), lMiss = finishLoad(kMiss);
  assert.equal(l999.dry, true, '9.99 gal is dry (under 10)');
  assert.equal(!l999.dry && l999.lost.length === 0, false, '9.99 gal is not Clean');
  assert.equal(l100.dry, false, '10.00 gal is not dry');
  assert.equal(!l100.dry && l100.lost.length === 0, true, '10.00 gal with all 4 items is Clean');
  assert.equal(!lMiss.dry && lMiss.lost.length === 0, false, 'missing mat is not Clean');
  assert.deepEqual(lMiss.lost, ['mat']);

  // Row vs Badge stop counts
  const rowTrack = loadTrack('bathhouse-row');
  const divHeat = makeHeat(rowTrack, { teams: ['engine-six', 'velvet-mob'], human: 'engine-six', seed: 7, classId: 'soak', label: 'Semifinal', round: 'semifinal' });
  const badgeHeat = makeHeat(rowTrack, { teams: BADGE_TEAMS, human: 'engine-six', seed: 7, classId: 'soak', stops: false, label: 'Battle of the Badge', exhibition: true });
  assert.equal(divHeat.row.stops.length, 3, 'division heat has 3 ordered stops');
  assert.equal(divHeat.row.stops[0].task, 'ring', 'first stop is Ring Around the Tub');
  assert.equal(badgeHeat.row.stops.length, 0, 'Badge exhibition has 0 stops');

  // Daily plan and place-then-time local best separate from standard bests
  const plan = dailyPlan('2026-12-22', ['bathhouse-row', 'park-avenue']);
  assert.equal(plan.laps, DAILY_LAPS);
  assert.equal(plan.classId, DAILY_CLASS);
  const fasterLowerPlace = { place: 2, time: 58.0 };
  const slowerHigherPlace = { place: 1, time: 62.0 };
  assert.equal(betterDaily(fasterLowerPlace, slowerHigherPlace), slowerHigherPlace, 'Daily local best prefers higher place over faster time');

  let raw = null;
  const w = createSaveWriter({ read: () => raw, write: (v) => { raw = v; }, cupRead: null });
  const sv = w.load();
  w.commit(sv, { race: { token: {}, won: true, daily: { date: plan.date, track: plan.track, team: plan.team, place: 1, time: 62.0 }, record: null, trial: null, spilled: 4 } });
  assert.ok(sv.daily[plan.date], 'Daily stored under dated daily key');
  assert.equal(Object.keys(sv.bests).length, 0, 'Daily does not write into standard class bests');
});
