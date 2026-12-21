// W1-P-N03 (slick-block-holds-line): Protected and eliminated tubs must not spin or consume rival slicks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';

const TRACK_DATA = JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url)));

function makeFixture({ slick = true, setupKart = null, secondKart = false } = {}) {
  const track = new Track(TRACK_DATA);
  track.zones = []; // isolate from passive refills
  const race = makeRace(track, { count: secondKart ? 3 : 2, laps: 1, classId: 'soak', player: 'engine-six', rivals: ['lather-linen', 'bellhop-brigade'], seed: 42 });
  race.phase = 'race';
  race.time = 5;
  race.items.bubbles.length = 0;
  race.items.tickets.length = 0;
  race.items.judges.length = 0;
  race.items.live.length = 0;
  // Disable AI drivers so karts stay stationary under explicit zero inputs
  race.drivers = race.karts.map(() => null);
  const me = race.karts[race.player];
  const rival = race.karts.find((k) => k !== me);
  const p0 = track.point(120, 0), c0 = track.at(120);
  const yaw0 = Math.atan2(c0.tx, c0.tz);
  Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: 120, d: 0, yaw: yaw0, vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0, hitImmune: 0, bubbleT: 0, shield: 0, held: null, heldN: 0 });
  me.water.gal = me.water.cap;
  const pR = track.point(260, 0), cR = track.at(260);
  Object.assign(rival, { x: pR.x, y: pR.y, z: pR.z, s: 260, d: 0, yaw: Math.atan2(cR.tx, cR.tz), vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0 });
  if (secondKart) {
    const other = race.karts.find((k) => k !== me && k !== rival);
    const p2 = track.point(120, 0.2);
    Object.assign(other, { x: p2.x, y: p2.y, z: p2.z, s: 120, d: 0.2, yaw: yaw0, vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0, hitImmune: 0, bubbleT: 0, shield: 0 });
    other.water.gal = other.water.cap;
  }
  if (setupKart) setupKart(me, race);
  if (slick) {
    race.items.live.push({ id: 9001, type: 'slick', owner: rival.id, x: me.x, y: me.y, z: me.z, s: me.s, t: 0, ttl: 22, arm: 0 });
  }
  return { track, race, me, rival };
}

function stepN(race, track, n) {
  const inputs = race.karts.map(() => ({ steer: 0, push: 0, brake: false, hop: false, item: false }));
  const log = [];
  for (let i = 0; i < n; i++) {
    stepRace(race, track, inputs, DT);
    const me = race.karts[race.player];
    const rival = race.karts.find((k) => k !== me);
    log.push({
      tick: i + 1,
      yaw: me.yaw,
      yawRate: me.yawRate,
      gal: me.water.gal,
      state: me.state,
      shield: me.shield,
      items: { ...me.items },
      events: me.events.map((e) => ({ ...e })),
      rivalScored: rival.events.filter((e) => e.type === 'scored').length,
      slicks: race.items.live.filter((o) => o.type === 'slick').length,
    });
  }
  return log;
}

test('W1-P-N03 slick-block-holds-line: Bubble Bath, Loofah Shield, and recovery immunity add zero yaw, spill, fumble, or scored hits', () => {
  const ctrl = makeFixture({ slick: false });
  const ctrlLog = stepN(ctrl.race, ctrl.track, 12);
  const ctrlEnd = ctrlLog.at(-1);

  // 1. Active Bubble Bath: matches no-slick control, slick stays live, hits after Bubble expires
  const bub = makeFixture({ slick: true, setupKart: (k) => { k.bubbleT = 0.5; } });
  const bubLog = stepN(bub.race, bub.track, 12);
  for (let i = 0; i < 12; i++) {
    assert.equal(bubLog[i].yaw, ctrlLog[i].yaw, `bubble tick ${i + 1} yaw matches control`);
    assert.equal(bubLog[i].yawRate, ctrlLog[i].yawRate, `bubble tick ${i + 1} yawRate matches control`);
    assert.equal(bubLog[i].gal, ctrlLog[i].gal, `bubble tick ${i + 1} water matches control`);
    assert.equal(bubLog[i].state, 'run');
    assert.equal(bubLog[i].events.length, 0, `bubble tick ${i + 1} no hit/fumble events`);
    assert.equal(bubLog[i].rivalScored, 0);
    assert.equal(bubLog[i].slicks, 1, 'bubble passes without consuming slick');
  }
  // Expire Bubble Bath and cross the armed slick again -> normal hit once
  bub.me.bubbleT = 0;
  const bubAfter = stepN(bub.race, bub.track, 2);
  assert.equal(bubAfter[0].state, 'circle', 'hits once Bubble Bath expires');
  assert.ok(bubAfter[0].yawRate > 3.5, 'unprotected slick applies spin once');
  assert.equal(bubAfter[0].slicks, 0, 'slick consumed on accepted hit');
  assert.equal(bubAfter[0].rivalScored, 1, 'rival credited once');

  // 2. Two-charge Loofah Shield: spends 1 charge, consumes slick, zero yaw/spill/fumble/scored
  const loo = makeFixture({ slick: true, setupKart: (k) => { k.shield = 2; k.held = 'loofah'; k.heldN = 2; } });
  const looLog = stepN(loo.race, loo.track, 12);
  assert.equal(looLog[0].shield, 1, 'Loofah block spends one charge');
  assert.equal(looLog[0].slicks, 0, 'Loofah consumes the blocked slick');
  assert.ok(looLog[0].events.some((e) => e.type === 'blocked'), 'blocked event emitted');
  assert.ok(!looLog[0].events.some((e) => e.type === 'fumble'), 'no fumble on block');
  for (let i = 0; i < 12; i++) {
    assert.equal(looLog[i].yaw, ctrlLog[i].yaw, `loofah tick ${i + 1} yaw holds line`);
    assert.equal(looLog[i].yawRate, ctrlLog[i].yawRate, `loofah tick ${i + 1} yawRate zero`);
    assert.equal(looLog[i].gal, ctrlLog[i].gal, `loofah tick ${i + 1} no water spill`);
    assert.equal(looLog[i].state, 'run');
    assert.equal(looLog[i].rivalScored, 0);
    assert.ok(Object.values(looLog[i].items).every(Boolean), 'carried kit untouched');
  }

  // 3. Recovery immunity (hitImmune > 0): matches control, slick stays live, hits after immunity ends
  const imm = makeFixture({ slick: true, setupKart: (k) => { k.hitImmune = 0.5; } });
  const immLog = stepN(imm.race, imm.track, 12);
  for (let i = 0; i < 12; i++) {
    assert.equal(immLog[i].yaw, ctrlLog[i].yaw, `immune tick ${i + 1} yaw matches control`);
    assert.equal(immLog[i].yawRate, ctrlLog[i].yawRate, `immune tick ${i + 1} yawRate matches control`);
    assert.equal(immLog[i].gal, ctrlLog[i].gal, `immune tick ${i + 1} water matches control`);
    assert.equal(immLog[i].state, 'run');
    assert.equal(immLog[i].events.length, 0);
    assert.equal(immLog[i].rivalScored, 0);
    assert.equal(immLog[i].slicks, 1, 'recovery immunity passes without consuming slick');
  }
  imm.me.hitImmune = 0;
  const immAfter = stepN(imm.race, imm.track, 2);
  assert.equal(immAfter[0].state, 'circle', 'hits after recovery immunity ends');
  assert.ok(immAfter[0].yawRate > 3.5);
  assert.equal(immAfter[0].slicks, 0);

  // 4. Unprotected tub: spins once, spills normal 3.5 gal, drops 1 item, enters 1 recoverable circle
  const raw = makeFixture({ slick: true });
  const rawLog = stepN(raw.race, raw.track, 12);
  assert.equal(rawLog[0].state, 'circle');
  assert.ok(rawLog[0].yawRate >= 3.9 && rawLog[0].yawRate <= 4.1, `single spin impulse (${rawLog[0].yawRate})`);
  assert.equal(rawLog[0].slicks, 0);
  assert.equal(rawLog[0].rivalScored, 1);
  assert.ok(rawLog[0].events.some((e) => e.type === 'fumble'));
  assert.ok(rawLog[0].events.some((e) => e.type === 'hit' && e.blocked === false));
  assert.equal(Object.values(rawLog[0].items).filter(Boolean).length, 3, 'one attendant item dropped');
  assert.ok(ctrlEnd.gal - rawLog[11].gal > 2.5, 'unprotected hit spills water');
  // Yaw rate decays during circle rather than re-accumulating
  assert.ok(rawLog[11].yawRate < rawLog[0].yawRate * 0.25, 'no repeated spin accumulation');
});

test('W1-P-N03: Immune or eliminated tub over a slick does not block another overlapping driver from hitting it', () => {
  for (const mode of ['bubble', 'immune', 'out']) {
    const f = makeFixture({
      slick: true,
      secondKart: true,
      setupKart: (k) => {
        if (mode === 'bubble') k.bubbleT = 2;
        if (mode === 'immune') k.hitImmune = 1;
        if (mode === 'out') k.out = true;
      },
    });
    const other = f.race.karts.find((k) => k !== f.me && k !== f.rival);
    stepN(f.race, f.track, 1);
    assert.equal(f.me.yawRate, 0, `${mode}: protected/out kart gets zero yaw`);
    assert.equal(other.state, 'circle', `${mode}: overlapping unprotected driver still hits slick`);
    assert.ok(other.yawRate > 3.5, `${mode}: overlapping driver gets slick spin`);
    assert.equal(f.race.items.live.length, 0, `${mode}: slick consumed by overlapping driver`);
  }
});
