import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, advanceFinish, finishRace, DT } from '../src/js/sim/race.js';

const tr = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url))));

function stageGpFinish(seed = 19) {
  const rivals = ['velvet-mob', 'trail-shredders', 'suds-posse', 'lather-linen', 'bubble-patrol', 'steam-rangers', 'out-of-towners'];
  const r = makeRace(tr, {
    laps: 3, classId: 'soak', player: 'engine-six', rivals, seed, mode: 'gp',
    order: ['velvet-mob', 'trail-shredders', 'lather-linen', 'bubble-patrol', 'steam-rangers', 'out-of-towners', 'suds-posse', 'engine-six'],
  });
  r.phase = 'race';
  r.time = 158;
  const L = tr.length;
  const place = (k, s, lap, vf) => {
    const sw = tr.wrapS(s), c = tr.at(sw), p = tr.point(sw, 0);
    Object.assign(k, {
      x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s: sw, safeS: sw,
      lap, lapMax: lap, cpNext: tr.cps.length, vf, vl: 0, state: 'run', stateT: 0, boostT: 0,
    });
  };
  const byTeam = Object.fromEntries(r.karts.map((k) => [k.team, k]));
  // Human crosses Clean on the very next tick with 3 tickets
  const me = byTeam['engine-six'];
  place(me, 0.2, 3, 18);
  me.s = L - 0.05;
  me.water.gal = 24;
  me.tickets = 3;
  me.held = 'duck'; me.heldN = 1;

  // Velvet Mob circling 6 m short of the line with dropped mat (will regrip after 1.1 s and finish Clean)
  const vm = byTeam['velvet-mob'];
  place(vm, L - 6, 3, 0);
  vm.state = 'circle'; vm.stateT = 1.1; vm.dropped = 'mat'; vm.items.mat = false;
  vm.water.gal = 18; vm.tickets = 5;

  // Trail Shredders approaching at speed 26 m short of the line (races past circling Velvet Mob!)
  const ts = byTeam['trail-shredders'];
  place(ts, L - 26, 3, 18.5);
  ts.water.gal = 19; ts.tickets = 2;

  // Mid-pack finishers within the 12 s cutoff
  place(byTeam['lather-linen'], L - 55, 3, 16);
  place(byTeam['bubble-patrol'], L - 80, 3, 16);
  place(byTeam['steam-rangers'], L - 110, 3, 15.5);
  place(byTeam['out-of-towners'], L - 140, 3, 15.5);

  // Unresolved straggler far back on Lap 2 (cannot finish within 12 s cutoff -> estimated)
  const sp = byTeam['suds-posse'];
  place(sp, 180, 2, 12);
  sp.cpNext = 2;

  // Step 1 tick so human crosses the line
  stepRace(r, tr, [], DT);
  assert.equal(me.finished, true, 'human crossed line');
  assert.equal(me.clean, true, 'human finished Clean');
  return r;
}

test('W1-P-N02: GP wait vs skip settles identical order, Clean, points, tickets, estimates, and next grid (while naive early finishRace diverges)', () => {
  // 1. Wait branch: step tick-by-tick even while human hammers noisy inputs after crossing
  const rWait = stageGpFinish(19);
  const humanIdx = rWait.player;
  let waitSteps = 0;
  while (rWait.phase !== 'done') {
    const inp = [];
    inp[humanIdx] = { steer: 1, push: 1, brake: true, hop: true, item: true };
    stepRace(rWait, tr, inp, DT);
    waitSteps++;
  }

  // 2. Skip branch: wait 2.0 s grace (120 ticks), then fast-forward in bounded 90-tick chunks via advanceFinish
  const rSkip = stageGpFinish(19);
  for (let i = 0; i < 120 && rSkip.phase === 'race'; i++) stepRace(rSkip, tr, [], DT);
  assert.equal(rSkip.phase, 'race', 'still waiting at 2.0 s skip grace');
  let skipChunks = 0;
  while (rSkip.phase !== 'done') {
    advanceFinish(rSkip, tr);
    skipChunks++;
    assert.ok(skipChunks <= 12, 'bounded fast-forward finishes quickly');
  }

  // 3. Naive early finishRace at 0.3 s after human crossing would misclassify circling Velvet Mob (proving scenario sensitivity)
  const rNaive = stageGpFinish(19);
  for (let i = 0; i < 18 && rNaive.phase === 'race'; i++) stepRace(rNaive, tr, [], DT);
  finishRace(rNaive, tr);
  const naiveVm = rNaive.results.find((x) => x.team === 'velvet-mob');
  const waitVm = rWait.results.find((x) => x.team === 'velvet-mob');
  assert.equal(naiveVm.estimated, true, 'naive immediate finishRace estimates circling rival');
  assert.equal(naiveVm.clean, false, 'naive immediate finishRace strips circling rival Clean bonus');
  assert.equal(waitVm.estimated, false, 'real resolution lets circling rival recover and cross');
  assert.equal(waitVm.clean, true, 'real resolution awards circling rival Clean bonus');
  assert.notEqual(naiveVm.points, waitVm.points, 'scenario produces a real points swing under naive skip');

  // 4. Wait vs Skip exact parity
  assert.equal(rSkip.tick, rWait.tick, 'Wait and Skip settle at the exact same simulation tick');
  assert.deepEqual(rSkip.results, rWait.results, 'Wait and Skip produce identical results (order, Clean, points, tickets, estimates)');
  assert.ok(skipChunks < waitSteps / 20, `Skip resolves in ${skipChunks} chunks vs ${waitSteps} live ticks`);

  // Verify unresolved straggler is marked estimated on both paths
  const stragWait = rWait.results.find((x) => x.team === 'suds-posse');
  const stragSkip = rSkip.results.find((x) => x.team === 'suds-posse');
  assert.equal(stragWait.estimated, true);
  assert.equal(stragWait.clean, false);
  assert.equal(stragWait.eligible, false);
  assert.deepEqual(stragSkip, stragWait);

  // Verify human did not fire held item or move after crossing on Wait branch
  const meWait = rWait.karts[humanIdx], meSkip = rSkip.karts[rSkip.player];
  assert.equal(meWait.held, 'duck', 'finished human cannot fire held items while watching');
  assert.equal(meWait.x, meSkip.x);
  assert.equal(meWait.tickets, meSkip.tickets);

  // Verify GP standings table + ticket tiebreaker + next grid order match identically
  const buildTable = (results) => {
    const table = {};
    for (const res of results) {
      const row = table[res.team] || (table[res.team] = { team: res.team, points: 0, clean: 0, human: res.human, bribes: 0 });
      row.points += res.points; row.clean += res.clean ? 1 : 0; row.bribes += res.tickets || 0;
    }
    return Object.values(table).sort((a, b) => b.points - a.points || b.bribes - a.bribes);
  };
  const gridWait = buildTable(rWait.results);
  const gridSkip = buildTable(rSkip.results);
  assert.deepEqual(gridSkip, gridWait, 'Cup standings and next-race pole grid match identically');
  console.log('W1-P-N02 paired results:', JSON.stringify({
    waitSteps, skipChunks,
    vmNaive: { pts: naiveVm.points, clean: naiveVm.clean, est: naiveVm.estimated },
    vmSettled: { pts: waitVm.points, clean: waitVm.clean, est: waitVm.estimated },
    order: rWait.results.map((x) => `${x.team}:${x.points}pt${x.clean ? 'C' : ''}${x.estimated ? '(est)' : ''}`),
  }));
});
