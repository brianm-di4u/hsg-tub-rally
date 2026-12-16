import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import * as sim from '../src/js/sim/race.js';
import { makeBattle } from '../src/js/sim/battle.js';
const track = id => new Track(JSON.parse(readFileSync(new URL('../data/tracks/' + id + '.json', import.meta.url))));
const tr = track('bathhouse-row'), plaza = track('hill-wheatley');
tr.zones = [];
const options = { player: 'engine-six', seed: 7, mode: 'gp', classId: 'soak', laps: 1 };
function atLine(gal, missing) {
  const r = sim.makeRace(tr, options), k = r.karts[r.player], p = tr.point(.1, 0);
  r.phase = 'race'; r.time = 60;
  Object.assign(k, { x: p.x, y: p.y, z: p.z, s: tr.length - .02, lap: 1, lapMax: 1,
    cpNext: tr.cps.length, tickets: 7, state: missing ? 'circle' : 'run', stateT: .2, dropped: missing ? 'mat' : null });
  k.items.mat = !missing; k.water.gal = gal; k.water.refilled = 2.73;
  sim.stepRace(r, tr, r.karts.map(() => ({ push: 0, steer: 0 })));
  assert.ok(k.finished);
  return { r, k };
}
test('line freezes exact volume, refill, mask, time and ticket tie even if the view later changes', () => {
  for (const [gal, missing] of [[10.01, true], [9.99, false], [10, false]]) {
    const { r, k } = atLine(gal, missing), at = k.finishT;
    const load = k.finishLoad;
    assert.ok(Object.isFrozen(load) && Object.isFrozen(load.gear));
    assert.equal(load.rawGal, gal);
    assert.equal(load.gear.mat, !missing);
    k.items.mat = true; k.water.gal = 32; k.tickets = 0; k.water.refilled = 20;
    sim.finishRace(r, tr);
    const row = r.results.find(x => x.human);
    assert.equal(row.time, at); assert.equal(row.rawRefilled, 2.73);
    assert.equal(row.clean, !missing && gal >= 10); assert.equal(row.tickets, 7);
    assert.equal(row.points, 10 + Number(row.clean));
    assert.deepEqual(row.lost, missing ? ['mat'] : []);
    console.log('line', row);
  }
});
test('watch and skip share the same ticks, retired tubs cannot pick up or collide, done is final', () => {
  const paths = [0, 121, 710].map(skip => {
    const { r, k } = atLine(10.01, true);
    const tickets = k.tickets, x = k.x;
    r.items.tickets.push({ on: true, x: k.x, z: k.z });
    const peer = r.karts[0];
    peer.x = k.x + .1; peer.z = k.z;
    while (r.phase !== 'done') {
      if (skip && r.tick >= skip) sim.advanceFinish(r, tr);
      else sim.stepRace(r, tr, []);
    }
    assert.equal(k.tickets, tickets); assert.equal(k.x, x);
    const after = JSON.stringify(r);
    sim.stepRace(r, tr, []); sim.finishRace(r, tr);
    assert.equal(JSON.stringify(r) === after, true, 'frozen after classification');
    assert.ok(r.results.some(x => x.estimated));
    assert.ok(r.results.every(x => !x.estimated || !x.clean));
    console.log('skip', skip, r.tick, r.results.map(x => [x.team, x.estimated, x.points, x.tickets]));
    return r.results;
  });
  assert.deepEqual(paths[0], paths[1]); assert.deepEqual(paths[2], paths[0]);
});
test('estimated solo cannot earn Clean, win or time', () => {
  const r = sim.makeRace(tr, { ...options, mode: 'timetrial', count: 1, classId: 'scald' });
  r.phase = 'race'; r.time = tr.length / 4;
  sim.stepRace(r, tr, []);
  assert.ok(r.results[0].estimated && !r.results[0].clean);
  assert.equal(sim.humanWin(r), false);
  assert.equal(r.results[0].eligible, false);
});
test('arena OUT ranks last, survivor wins and ties are stable without post-result ticks', () => {
  for (const ending of ['out', 'survivor', 'tie']) {
    const r = makeBattle(plaza, { seed: 7, human: 'engine-six' }), k = r.karts[r.player];
    r.time = 30; r.phase = 'race'; r.drivers.fill(null);
    if (ending === 'out') k.water.gal = 0;
    else if (ending === 'survivor') { for (const rival of r.karts) if (rival !== k) rival.water.gal = 0; }
    else for (const kart of r.karts) kart.water.gal = 25;
    sim.stepRace(r, plaza, []);
    if (ending === 'out') assert.equal(k.place, 8);
    if (r.phase !== 'done') { r.time = 150; sim.stepRace(r, plaza, []); }
    const row = r.results.find(x => x.human);
    assert.equal(row.place, k.place);
    if (ending === 'out') assert.equal(row.points, 1);
    if (ending === 'survivor') { assert.equal(row.points, 8); assert.equal(k.finished, false); }
    assert.equal(sim.humanWin(r), !row.out && row.place === 1);
    console.log(ending, row.place, row.points, r.tick);
    const snapshot = JSON.stringify(r);
    for (let n = 0; n < 5; n++) sim.stepRace(r, plaza, []);
    assert.equal(JSON.stringify(r) === snapshot, true);
  }
});
