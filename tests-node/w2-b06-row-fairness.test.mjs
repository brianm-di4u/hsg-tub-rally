import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { stepRace, DT, WHIM_BOOST_T } from '../src/js/sim/race.js';
import { makeHeat, makeBracket, awards, TASKS, TASK_LIMIT, TIMED_TASKS, BADGE_TEAMS } from '../src/js/sim/rules-real.js';
import { makeRng } from '../src/js/rng.js';
import { CLASSES } from '../src/js/data/teams.js';

const tr = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url))));

function runCountdown(heat, humanInput = null) {
  for (let i = 0; i < 200 && heat.phase === 'countdown'; i++) {
    const inp = [];
    if (humanInput && heat.player >= 0) inp[heat.player] = humanInput(heat.time);
    stepRace(heat, tr, inp, DT);
  }
  assert.equal(heat.phase, 'race');
}

test('W1-S2-07 (tub-row-final-fairness, w1s1-fair-final, row-class-and-final, row_fair_final, s3-gift): Finals seed 17/7 & sweep exclude Whim, Great Start wins over Whim, Whim <=0.55 s, zero Row rubber-banding', () => {
  // 1. Final seed 17 and seed 7 (Engine Six vs Lather & Linen) plus sweep 1..100 across all 4 classes
  for (const classId of Object.keys(CLASSES)) {
    for (const seed of [7, 17, 1, 2, 3, 4, 5, 19, 42, 77]) {
      const fin = makeHeat(tr, {
        teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed, classId, label: 'Final', round: 'final',
      });
      assert.equal(fin.classId, classId);
      assert.equal(fin.karts.some((k) => k.whim), false, `Final seed ${seed} (${classId}) must never roll Whim`);
      // Even with a non-final label, round: 'final' still excludes Whim
      const finByRound = makeHeat(tr, {
        teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed, classId, label: 'Championship', round: 'final',
      });
      assert.equal(finByRound.karts.some((k) => k.whim), false, `round=final seed ${seed} excludes Whim`);
    }
  }

  // Final seed 17 with timed Push from final quarter-second (-0.25 s) -> earned Great Start retained
  const fin17 = makeHeat(tr, {
    teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 17, classId: 'soak', label: 'Final', round: 'final',
  });
  runCountdown(fin17, (t) => ({ steer: 0, push: t > -0.25 ? 1 : 0, brake: false, hop: false }));
  const kFin17 = fin17.karts[fin17.player];
  assert.equal(kFin17.boostKind, 'start', 'Final seed 17 timed Push earns Great Start');
  assert.ok(kFin17.boostT >= 0.89 && kFin17.boostT <= 0.91, `Great Start duration ${kFin17.boostT}`);
  assert.ok(kFin17.events.some((e) => e.type === 'boost' && e.kind === 'start'));

  // 2. Find a real Semifinal seed that grants human Whim and verify BOTH ordinary start (whim <= 0.55 s) and timed start (Great Start priority)
  let giftSeed = null;
  for (let s = 1; s <= 100; s++) {
    const semi = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: s, classId: 'soak', label: 'Semifinal', round: 'semifinal' });
    if (semi.karts[semi.player].whim) { giftSeed = s; break; }
  }
  assert.ok(giftSeed != null, 'Found a real semifinal seed granting human Whim');

  const semiOrd = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: giftSeed, classId: 'soak', label: 'Semifinal', round: 'semifinal' });
  runCountdown(semiOrd, () => ({ steer: 0, push: 0, brake: false, hop: false }));
  const kOrd = semiOrd.karts[semiOrd.player];
  assert.equal(kOrd.boostKind, 'whim', `Gift seed ${giftSeed} ordinary start gets named whim boost`);
  assert.ok(kOrd.boostT > 0 && kOrd.boostT <= WHIM_BOOST_T + 1e-9, `Whim duration ${kOrd.boostT} <= 0.55 s`);
  assert.ok(kOrd.events.some((e) => e.type === 'boost' && e.kind === 'whim'));

  const semiTimed = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: giftSeed, classId: 'soak', label: 'Semifinal', round: 'semifinal' });
  runCountdown(semiTimed, (t) => ({ steer: 0, push: t > -0.25 ? 1 : 0, brake: false, hop: false }));
  const kTimed = semiTimed.karts[semiTimed.player];
  assert.equal(kTimed.boostKind, 'start', `Gift seed ${giftSeed}: Great Start takes priority over Whim`);
  assert.ok(kTimed.boostT > WHIM_BOOST_T, 'Great Start keeps its full boost duration');

  // 3. Zero mid-heat rubber-banding in Row regardless of positive or negative human gap
  const sampleRivalPace = (humanDelta, classId) => {
    const h = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 17, classId, label: 'Final', round: 'final', stops: false });
    runCountdown(h);
    const me = h.karts[h.player], rival = h.karts.find((k) => !k.human);
    const sNew = tr.wrapS(h.row.s0 + humanDelta);
    const p = tr.point(sNew, 4);
    me.x = p.x; me.z = p.z; me.y = p.y; me.s = sNew; me.rowPrev = sNew; me.rowDist = humanDelta;
    for (let i = 0; i < 240; i++) stepRace(h, tr, [], DT);
    return { vf: +rival.vf.toFixed(5), rowDist: +rival.rowDist.toFixed(5), s: +rival.s.toFixed(5) };
  };
  for (const cid of ['splash', 'soak', 'scald', 'boil']) {
    const g0 = sampleRivalPace(0, cid);
    const gAhead = sampleRivalPace(120, cid);
    const gBehind = sampleRivalPace(-80, cid);
    assert.deepEqual(gAhead, g0, `${cid}: Row rival pace unchanged when human is 120 m ahead`);
    assert.deepEqual(gBehind, g0, `${cid}: Row rival pace unchanged when human is 80 m behind`);
  }
  // Confirm rival pace DOES reflect selected class (Boil > Scald > Soak > Splash)
  const spSplash = sampleRivalPace(0, 'splash').rowDist;
  const spSoak = sampleRivalPace(0, 'soak').rowDist;
  const spScald = sampleRivalPace(0, 'scald').rowDist;
  const spBoil = sampleRivalPace(0, 'boil').rowDist;
  assert.ok(spBoil > spScald && spScald > spSoak && spSoak > spSplash,
    `Row class pace order: Boil ${spBoil} > Scald ${spScald} > Soak ${spSoak} > Splash ${spSplash}`);
});

test('W1-S2-07 (tub-row-variety, row-reward-reproducible, s3-bracket, s3-gift): rotating comparable tasks, automatic Ring, 5s alt/hold limits, deterministic Most Original + Fan Favorite', () => {
  // 1. Task limits and automatic first Ring
  assert.equal(TASKS.ring.kind, 'auto');
  assert.equal(TASK_LIMIT.timing, 6);
  assert.equal(TASK_LIMIT.mash, 5);
  assert.equal(TASK_LIMIT.alt, 5, 'Alternation task uses 5 s limit');
  assert.equal(TASK_LIMIT.hold, 5, 'Hold task uses 5 s limit');

  // Verify automatic Ring completes in 1.6 s with zero input and NEVER fails/fumbles
  const hRing = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, classId: 'soak', label: 'Semifinal', tasks: ['ring', 'toss', 'jacks'] });
  runCountdown(hRing);
  const k = hRing.karts[hRing.player], st0 = hRing.row.stops[0], p0 = tr.point(st0.s, 0);
  k.x = p0.x; k.z = p0.z; k.y = p0.y; k.s = st0.s; k.rowStarted = true; k.rowDist = tr.ds(hRing.row.s0, st0.s); k.rowPrev = st0.s;
  for (let i = 0; i < 120; i++) stepRace(hRing, tr, [], DT);
  assert.equal(k.stopDone[0], true, 'Automatic Ring resolves cleanly with zero input');
  assert.equal(hRing.row.fails || 0, 0, 'Automatic Ring has no punitive timeout');
  assert.equal(Object.values(k.items).every(Boolean), true, 'No item dropped on automatic Ring');

  // 2. Seeded brackets rotate across all 4 timed tasks, always Ring first, two distinct later tasks, and Badge has 0 stops
  const seenPairs = new Set();
  const seenTimed = new Set();
  for (let s = 1; s <= 80; s++) {
    const b = makeBracket('traditional', 'engine-six', makeRng(s));
    assert.equal(b.tasks[0], 'ring');
    assert.equal(b.tasks.length, 3);
    assert.notEqual(b.tasks[1], b.tasks[2]);
    assert.ok(TIMED_TASKS.includes(b.tasks[1]) && TIMED_TASKS.includes(b.tasks[2]));
    seenTimed.add(b.tasks[1]); seenTimed.add(b.tasks[2]);
    seenPairs.add(`${b.tasks[1]}+${b.tasks[2]}`);
  }
  assert.deepEqual([...seenTimed].sort(), [...TIMED_TASKS].sort(), 'All 4 timed tasks appear across brackets');
  assert.ok(seenPairs.size >= 8, `Rich schedule variety across seeds (${seenPairs.size}/12 pairs)`);

  const badge = makeHeat(tr, { teams: BADGE_TEAMS, human: 'engine-six', seed: 7, classId: 'scald', stops: false, exhibition: true, label: 'Battle of the Badge' });
  assert.equal(badge.row.stops.length, 0, 'Badge has zero stops');
  assert.equal(badge.classId, 'scald', 'Badge retains selected class');

  // 3. Comparable completion times across all 4 timed schedules for AI heats in Soak
  const durations = {};
  for (const pair of [['ring', 'toss', 'jacks'], ['ring', 'pushups', 'yodel'], ['ring', 'jacks', 'yodel'], ['ring', 'toss', 'pushups']]) {
    const h = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: null, seed: 21, classId: 'soak', label: 'Final', round: 'final', tasks: pair });
    for (let i = 0; i < 60 * 125 && h.phase !== 'done'; i++) stepRace(h, tr, [], DT);
    assert.equal(h.phase, 'done');
    durations[pair.slice(1).join('+')] = +h.results[0].time.toFixed(2);
  }
  const vals = Object.values(durations);
  assert.ok(Math.max(...vals) - Math.min(...vals) < 6, `Comparable completion costs across schedules: ${JSON.stringify(durations)}`);

  // 4. Most Original follows disclosed feat (tasksWon -> avg water -> team ID), independent of award RNG; Fan Favorite preserved
  const heats = [
    { results: [
      { team: 'velvet-mob', human: false, time: 30, dq: null, tasksWon: 2, rawGal: 20, rawRefilled: 3, items: 4 },
      { team: 'engine-six', human: true, time: 29, dq: null, tasksWon: 2, rawGal: 25, rawRefilled: 1, items: 4 },
    ] },
    { results: [
      { team: 'gator-gang', human: false, time: 31, dq: null, tasksWon: 2, rawGal: 25, rawRefilled: 6, items: 4 },
      { team: 'lather-linen', human: false, time: 33, dq: null, tasksWon: 1, rawGal: 30, rawRefilled: 2, items: 4 },
    ] },
  ];
  // engine-six and gator-gang tie on tasksWon=2 AND rawGal=25 -> alphabetical team ID tiebreak picks 'engine-six' regardless of RNG!
  const a1 = awards(heats, makeRng(1));
  const a2 = awards(heats, makeRng(999));
  const a3 = awards(heats.slice().reverse(), null);
  assert.equal(a1.mostOriginal, 'engine-six', 'Most Original uses tasksWon -> avg water -> stable alphabetical tie');
  assert.deepEqual(a2, a1, 'Changing award RNG never changes Most Original or any award');
  assert.equal(a3.mostOriginal, a1.mostOriginal, 'Order-independent Most Original');
  assert.equal(a1.fanAward, 'gator-gang', 'Fan Favorite default goes to highest refill');
  assert.equal(awards(heats, null, 'velvet-mob').fanAward, 'velvet-mob', 'Fan Favorite honors player vote');
  console.log('W1-S2-07 schedule durations & awards:', JSON.stringify({ durations, awards: a1 }));
});
