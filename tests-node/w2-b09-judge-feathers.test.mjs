import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, DT } from '../src/js/sim/race.js';
import { stepItems } from '../src/js/sim/items.js';
import { makeHeat } from '../src/js/sim/rules-real.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { stepKart } from '../src/js/sim/kart.js';
import { Geo } from '../src/js/gfx/geom.js';
import { buildProp } from '../src/js/gfx/props.js';
import { staticPropType } from '../src/js/gfx/trackmesh.js';
import { judgeTicketLane } from '../src/js/gfx/fx.js';

const loadRaw = (id) => JSON.parse(readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8'));
const loadTrack = (id) => new Track(loadRaw(id));
const PUBLIC = ['bathhouse-row', 'bridge-street', 'goat-rock-gulpha', 'hs-mountain', 'park-avenue', 'sunset-ridge', 'west-mountain', 'whittington-valley'];

function yRange(geo) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < geo.p.length; i += 3) {
    if (geo.p[i] < lo) lo = geo.p[i];
    if (geo.p[i] > hi) hi = geo.p[i];
  }
  return [lo, hi];
}

test('W2-S5-03 sight-exclusive-feather & w2s1_feathers: static flag guard remaps to pennant; zero baked static flags; distinct prop silhouettes & sightline clearance', () => {
  assert.equal(staticPropType('flag'), 'pennant', 'static track props remap flag -> pennant');
  assert.equal(staticPropType('lamp'), 'lamp', 'other static props pass through unchanged');

  const dir = new URL('../data/tracks/', import.meta.url);
  let flags = 0, bridgePennants = 0, whitPennants = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const j = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    flags += (j.props || []).filter((p) => p.type === 'flag').length;
    if (j.id === 'bridge-street') bridgePennants = (j.props || []).filter((p) => p.type === 'pennant').length;
    if (j.id === 'whittington-valley') whitPennants = (j.props || []).filter((p) => p.type === 'pennant').length;
  }
  assert.equal(flags, 0, 'zero baked static blue feather flags across all tracks');
  assert.equal(bridgePennants, 8, 'Bridge Street retains 8 decorative forked pennants');
  assert.equal(whitPennants, 17, 'Whittington Valley retains 17 decorative forked pennants');

  const gFlag = new Geo(), gPen = new Geo(), gSign = new Geo(), gPost = new Geo(), gJudge = new Geo();
  buildProp('flag', gFlag, [0, 0, 0], 0, 1);
  buildProp('pennant', gPen, [0, 0, 0], 0, 1);
  buildProp('ticketSign', gSign, [0, 0, 0], 0, 1);
  buildProp('ticketPost', gPost, [0, 0, 0], 0, 1);
  buildProp('judge', gJudge, [0, 0, 0], 0, 1);

  const [, flagTop] = yRange(gFlag);
  const [, penTop] = yRange(gPen);
  const [signBot, signTop] = yRange(gSign);
  const [postBot, postTop] = yRange(gPost);
  const [, judgeTop] = yRange(gJudge);

  assert.ok(flagTop >= 3.3, `blue feather flag stays tall (${flagTop.toFixed(2)} m)`);
  assert.ok(penTop < flagTop - 1.0, `forked pennant (${penTop.toFixed(2)} m) is clearly shorter than feather`);
  assert.ok(signBot >= -0.01 && signTop > 1.25 && signTop <= 1.56, `ticketSign (${signTop.toFixed(2)} m) clears street rail and stays below judge sightline`);
  assert.ok(postBot >= -0.01 && postTop >= 0.7 && postTop <= 0.85, `ticketPost (${postTop.toFixed(2)} m) stays low outside judge sightline`);
  assert.ok(judgeTop > signTop + 1.5, 'judge roof/flag rises cleanly above entrance ticket relief');
  assert.ok(gSign.count > 100 && gPost.count >= 18, 'ticketSign and ticketPost emit complete 3D geometry');
});

test('W2-S5-03 ticket-lane-read: judgeTicketLane matches exact sim rectangle on all 8 circuits; Bathhouse 457.6-471.6 d 1.5-5.5; spending, miss, 2-ticket & mode exclusions', () => {
  for (const id of PUBLIC) {
    const tr = loadTrack(id);
    const race = makeRace(tr, { player: 'engine-six', count: 1, classId: 'soak', seed: 42, mode: 'quick', noItems: false });
    assert.equal(race.items.judges.length, 1, `${id} has one live circuit judge`);
    const j = race.items.judges[0];
    const lane = judgeTicketLane(tr, j);
    assert.ok(Math.abs(lane.len - 14) < 1e-6, `${id} lane length 14 m`);
    assert.ok(Math.abs((lane.d1 - lane.d0) - 4) < 1e-6, `${id} lane width 4 m`);
    assert.ok(Math.abs(tr.ds(lane.s0, j.s) - 7) < 1e-6 && Math.abs(tr.ds(j.s, lane.s1) - 7) < 1e-6, `${id} endpoints match j.s ± 7 m`);
    assert.equal(lane.d0, j.d0);
    assert.equal(lane.d1, j.d1);
    assert.ok(tr.ds(lane.reliefS0, lane.s0) > 2.0 && tr.ds(lane.reliefS1, lane.s0) > 0.5, `${id} three-ticket relief precedes lane entry`);
    if (id === 'bathhouse-row') {
      assert.ok(Math.abs(lane.s0 - 457.6) < 0.05 && Math.abs(lane.s1 - 471.6) < 0.05, `Bathhouse span ${lane.s0.toFixed(2)}-${lane.s1.toFixed(2)}`);
      assert.ok(Math.abs(lane.d0 - 1.5) < 0.05 && Math.abs(lane.d1 - 5.5) < 0.05, `Bathhouse lateral ${lane.d0}-${lane.d1}`);
    }
  }

  // Live spending vs miss vs 2-ticket vs decorative pennant zones on Bathhouse, Bridge, Whittington
  for (const [id, decorS] of [['bathhouse-row', null], ['bridge-street', 85], ['whittington-valley', 660]]) {
    const tr = loadTrack(id);
    const race = makeRace(tr, { player: 'engine-six', count: 1, classId: 'soak', seed: 42, mode: 'quick', noItems: false });
    race.phase = 'race';
    const k = race.karts[0];
    const j = race.items.judges[0];
    const lane = judgeTicketLane(tr, j);

    // Passing parade pennants with 3 tickets spends nothing
    if (decorS != null) {
      k.tickets = 3; k.bribes = 0; k.boostT = 0; k.boostKind = null; k.s = decorS; k.d = 4;
      stepItems(race, tr, [{}], DT);
      assert.equal(k.tickets, 3, `${id} parade pennants spend 0 tickets`);
      assert.equal(k.bribes, 0);
    }

    // Passing outside lateral bound d = d0 - 0.4 spends nothing
    k.tickets = 3; k.bribes = 0; k.boostT = 0; k.boostKind = null; k.s = j.s; k.d = lane.d0 - 0.4; k._judge = null;
    stepItems(race, tr, [{}], DT);
    assert.equal(k.tickets, 3, `${id} missing lateral edge spends 0`);
    assert.equal(k.bribes, 0);

    // Entering with only 2 tickets spends nothing
    k.tickets = 2; k.bribes = 0; k.boostT = 0; k.boostKind = null; k.s = lane.s0 + 1; k.d = (lane.d0 + lane.d1) / 2; k._judge = null;
    stepItems(race, tr, [{}], DT);
    assert.equal(k.tickets, 2, `${id} 2 tickets spend 0`);
    assert.equal(k.bribes, 0);

    // Exiting and re-entering with 3 tickets spends exactly 3 ONCE across multiple ticks in lane
    k.s = tr.wrapS(lane.s0 - 3); k._judge = null;
    stepItems(race, tr, [{}], DT);
    k.tickets = 4; k.bribes = 0; k.boostT = 0; k.boostKind = null;
    for (let step = 0; step < 6; step++) {
      k.s = tr.wrapS(lane.s0 + 0.5 + step * 2);
      k.d = (lane.d0 + lane.d1) / 2;
      stepItems(race, tr, [{}], DT);
    }
    assert.equal(k.tickets, 1, `${id} qualifying crossing spends exactly 3 once`);
    assert.equal(k.bribes, 1);
    assert.equal(k.boostKind, 'headstart');
    assert.ok(k.boostT >= 1.49);
  }

  // Non-ticket modes emit zero circuit judges
  const bh = loadTrack('bathhouse-row');
  const hw = loadTrack('hill-wheatley');
  assert.equal(makeRace(bh, { player: 'engine-six', count: 1, mode: 'quick', noItems: true }).items.judges.length, 0, 'items-off has 0 circuit judges');
  assert.equal(makeRace(bh, { player: 'engine-six', count: 1, mode: 'timetrial', noItems: true }).items.judges.length, 0, 'Time Trial has 0 circuit judges');
  const rowRace = makeHeat(bh, { human: 'engine-six', teams: ['engine-six', 'lather-linen'], seed: 1 });
  assert.equal(rowRace.items.judges.length, 0, 'Rules of the Row has 0 circuit ticket judges');
  assert.equal(rowRace.row.stops.length, 3, 'Rules of the Row retains 3 feather stops');
  const badgeRace = makeHeat(bh, { human: 'engine-six', teams: ['engine-six', 'bubble-patrol'], seed: 1, stops: false, exhibition: true });
  assert.equal(badgeRace.items.judges.length, 0, 'Badge has 0 circuit ticket judges');
  assert.equal(badgeRace.row.stops.length, 0, 'Badge has 0 stops');
  const batRace = makeBattle(hw, { human: 'engine-six', seed: 1 });
  assert.equal(batRace.items.judges.length, 0, 'Water Fight plaza has 0 circuit ticket judges');
});

test('W2-S5-03 refill-lane-read: Display Spring at s=534, d=-4 yields 7 gal in 60 resting ticks while d=+4 yields 0 refill', () => {
  const tr = loadTrack('bathhouse-row');
  const runAt = (d) => {
    const race = makeRace(tr, { player: 'engine-six', count: 1, classId: 'soak', seed: 42, mode: 'quick', noItems: true });
    race.phase = 'race';
    const k = race.karts[0];
    k.water.gal = 8;
    k.water.bySource = { refill: 0, crowd: 0, ford: 0, item: 0 };
    const c = tr.at(534), p = tr.point(534, d);
    for (let i = 0; i < 60; i++) {
      Object.assign(k, { x: p.x, y: p.y, z: p.z, s: 534, d, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0, air: false });
      stepKart(k, { push: 0, brake: 0, steer: 0 }, tr, DT, { race });
    }
    return k.water.bySource.refill;
  };
  const left = runAt(-4);
  const right = runAt(4);
  assert.ok(Math.abs(left - 7) < 0.05, `Display Spring d=-4 yielded ${left.toFixed(3)} gal (expected 7.0)`);
  assert.equal(right, 0, `Display Spring dry side d=+4 yielded ${right} gal (expected 0)`);
});
