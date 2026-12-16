import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { stepRace, DT, humanWin } from '../src/js/sim/race.js';
import { makeHeat, stepRow, finishHeat, awards, BADGE_TEAMS } from '../src/js/sim/rules-real.js';
import { TEAMS } from '../src/js/data/teams.js';
import { makeDriver, driveAI } from '../src/js/sim/ai.js';
import { makeRng } from '../src/js/rng.js';
const tr = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url))));
const field = (badge, seed = 7, classId = 'soak', human = 'engine-six') => {
  const div = TEAMS.find(t => t.id === human).div;
  return makeHeat(tr, { teams: badge ? BADGE_TEAMS : [human, TEAMS.find(t => t.div === div && t.id !== human).id],
    human, classId, seed, stops: !badge, label: badge ? 'Battle of the Badge' : seed === 42 ? 'Semifinal' : 'Final' });
};
const humans = ['engine-six', 'bubble-patrol', 'suds-posse'];
test('actual inputs back past 55 m then recover, serve a miss and make one legal forward crossing', () => {
  for (const badge of [false, true]) {
    const r = field(badge), k = r.karts[r.player], inputs = [], trace = [];
    const guide = makeDriver(k, 'soak', makeRng(5), 1);
    let back = true, min = 0, seam = 0;
    while (r.phase !== 'done' && r.tick < 7600) {
      const before = k.s;
      if (k.rowDist < -55) back = false;
      const drive = back ? { brake: true, steer: badge ? -.05 : -.035, push: 0 } :
        driveAI(k, guide, tr, { capMul: 1, race: r }, DT);
      drive.pushP = !!k.task && k.task.id === 'jacks' && r.tick % 2 === 0;
      drive.item = false;
      inputs[r.player] = drive;
      stepRace(r, tr, inputs);
      min = Math.min(min, k.rowDist);
      if (before - k.s > tr.length / 2) seam++;
      for (const e of k.events) if (['judge', 'taskDone', 'taskFail', 'regrip'].includes(e.type)) trace.push([r.tick, e.type, e.task || e.item, +k.rowDist.toFixed(2)]);
    }
    const row = r.results.find(x => x.human);
    console.log('recovery', badge, min, seam, trace, row.time, row.dq, row.rawGal);
    assert.ok(min < -55 && seam > 0 && row.eligible && row.time > 3);
    assert.equal(trace.filter(x => x[1] === 'taskFail').length, badge ? 0 : 1);
    assert.equal(r.finishOrder.filter(id => id === k.id).length, 1);
  }
});
test('Brake through the seam never classifies a human time in Final, semifinal or Badge', () => {
  for (const badge of [false, true]) for (const team of humans) for (const seed of [7, 42]) {
    for (const steer of badge ? [-.05, -.03, -1] : [0]) {
      const r = field(badge, seed, 'soak', team), k = r.karts[r.player], inputs = [];
      let min = 0, max = 0, count = 0;
      while (r.phase !== 'done' && r.tick < 7600) {
        inputs[r.player] = { brake: true, push: 0, hop: false, steer: steer === -1 && (r.time < 0 || r.time >= 8/60) ? 0 : steer };
        const before = k.s, dist = k.rowDist;
        stepRace(r, tr, inputs);
        min = Math.min(min, k.rowDist); max = Math.max(max, k.rowDist);
        assert.ok(Math.abs(k.rowDist - dist - tr.ds(before, k.s)) < 1e-6, 'continuous signed travel');
        count += r.events.filter(e => e.kart === k.id && e.type === 'finish').length;
        assert.ok(!k.finished && !count);
      }
      const result = r.results.find(x => x.human);
      assert.ok(r.time >= 120 && r.time < 120.1 && !humanWin(r));
      assert.equal(result.time, null); assert.equal(result.eligible, false); assert.equal(result.dq, 'did not finish');
      console.log(team, seed, badge, steer, 'signed range', min.toFixed(2), max.toFixed(2), r.tick, result.dq);
    }
  }
});
function sweep(badge, team, gal, missing, bypass = false) {
  const r = field(badge, 7, 'soak', team), k = r.karts[r.player], trace = [];
  r.phase = 'race'; r.time = 0;
  const step = (d, input = {}) => {
    k.s = tr.wrapS(r.row.s0 + d); r.time += DT;
    const inputs = []; inputs[r.player] = input;
    stepRow(r, tr, inputs, DT);
  };
  assert.equal(k.rowDist, -2);
  for (let d = -3; d >= -56; d--) step(d);
  assert.ok(k.rowDist < -55 && !k.finished);
  for (const d of [-1, 1, -1, 0, 1]) step(d);
  if (bypass) {
    step(200); step(r.row.len + .1);
    assert.ok(!k.finished && !k.task);
    finishHeat(r);
    assert.equal(r.results.find(x => x.human).eligible, false);
    return;
  }
  for (let d = 2; d < r.row.len; d++) {
    step(d);
    if (k.task) {
      const j = k.task.j;
      trace.push([j, Number(k.rowDist.toFixed(2))]);
      for (let tick = 0; k.task && tick < 410; tick++) step(d, { push: 1, pushP: tick % 2 === 0 });
      assert.ok(k.stopDone[j]);
      if (k.dropped) { k.items[k.dropped] = true; k.dropped = null; k.state = 'run'; }
    }
  }
  assert.equal(trace.length, badge ? 0 : 3);
  if (!badge) assert.equal(r.row.fails, 1);
  assert.equal(k.finished, false);
  k.water.gal = gal; k.items.mat = !missing;
  step(r.row.len + .1);
  assert.ok(k.finished);
  step(r.row.len - .1); step(r.row.len + .1);
  assert.deepEqual(r.finishOrder, [k.id]);
  k.water.gal = 22; k.items.mat = true;
  finishHeat(r);
  const result = r.results.find(x => x.human);
  assert.equal(result.eligible, !missing && gal >= 10);
  assert.equal(result.rawGal, gal); assert.equal(result.gear.mat, !missing);
  assert.equal(humanWin(r), result.eligible);
  console.log(team, badge, 'stops', trace, 'time', result.time, result.dq || 'qualified');
}
test('legal reverse recovery, one served miss, qualification boundary, no bypass, all divisions', () => {
  for (const team of humans) for (const badge of [false, true]) {
    for (const [gal, lost] of [[10, false], [9.99, false], [11, true]]) sweep(badge, team, gal, lost);
    if (!badge) sweep(badge, team, 12, false, true);
  }
});
test('awards require a qualified time, choose a repeatable feat and honor the vote', () => {
  const results = humans.map((team,i) => ({ team, dq: 'under 10 gallons', time: 15 + i, gal: 9, items: 4, tasksWon: i }));
  const a = awards([{ results }], { int: () => 0 }, humans[1]);
  assert.equal(a.bestOverall, undefined);
  assert.equal(a.mostOriginal, humans[2]);
  assert.equal(a.fanAward, humans[1]);
  results[2].dq = null;
  assert.equal(awards([{ results }], { int: () => 1 }).bestOverall, humans[2]);
});
