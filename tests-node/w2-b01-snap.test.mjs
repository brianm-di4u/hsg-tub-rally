// W1-S3-08 (snap-before-contact, snap_last_tick): Canceled projectiles must not step into contact; preserve parry reach, far threats, and 4 wall bounces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';

const TRACK_DATA = JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url)));

function makeFixture() {
  const track = new Track(TRACK_DATA);
  track.zones = [];
  const race = makeRace(track, { count: 2, laps: 1, classId: 'soak', player: 'engine-six', rivals: ['lather-linen'], seed: 42 });
  race.phase = 'race';
  race.time = 5;
  race.items.bubbles.length = 0;
  race.items.tickets.length = 0;
  race.items.judges.length = 0;
  race.items.live.length = 0;
  race.drivers = race.karts.map(() => null);
  const me = race.karts[race.player];
  const rival = race.karts.find((k) => k !== me);
  const p0 = track.point(120, 0), c0 = track.at(120);
  const yaw0 = Math.atan2(c0.tx, c0.tz);
  Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: 120, d: 0, yaw: yaw0, vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0, hitImmune: 0, bubbleT: 0, shield: 0, held: 'towel', heldN: 1 });
  me.water.gal = me.water.cap;
  const pR = track.point(260, 0), cR = track.at(260);
  Object.assign(rival, { x: pR.x, y: pR.y, z: pR.z, s: 260, d: 0, yaw: Math.atan2(cR.tx, cR.tz), vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0 });
  return { track, race, me, rival };
}

function addDuck(f, behindM, speed = 30, id = 101) {
  const s = f.track.wrapS(f.me.s - behindM);
  const p = f.track.point(s, 0);
  const o = { id, type: 'duck', owner: f.rival.id, target: f.me.id, s, d: 0, x: p.x, y: p.y + 0.4, z: p.z, v: speed, t: 1, ttl: 10 };
  f.race.items.live.push(o);
  return o;
}

function addSoap(f, behindM, speed = 28, id = 201) {
  const fx = Math.sin(f.me.yaw), fz = Math.cos(f.me.yaw);
  const o = { id, type: 'soap', owner: f.rival.id, x: f.me.x - fx * behindM, z: f.me.z - fz * behindM, y: f.me.y + 0.25, vx: fx * speed, vz: fz * speed, s: f.track.wrapS(f.me.s - behindM), bounces: 0, t: 1, ttl: 7 };
  f.race.items.live.push(o);
  return o;
}

function stepOne(f, useItem) {
  const inputs = f.race.karts.map((k) => ({ steer: 0, push: 0, brake: false, hop: false, item: k === f.me && useItem }));
  stepRace(f.race, f.track, inputs, DT);
}

test('W1-S3-08 snap-before-contact: last-tick Towel Snap cancels duck 2.1 m behind at 30 m/s with one confirmation and zero hit', () => {
  const parried = makeFixture();
  addDuck(parried, 2.1, 30, 101);
  const galBefore = parried.me.water.gal;
  stepOne(parried, true);
  assert.equal(parried.me.held, null, 'towel consumed');
  assert.equal(parried.race.items.live.length, 0, 'parried duck removed');
  assert.equal(parried.me.state, 'run', 'no fumble circle');
  assert.equal(parried.me.water.gal, galBefore, 'no water spill');
  assert.ok(Object.values(parried.me.items).every(Boolean), 'no dropped attendant gear');
  assert.equal(parried.me.events.filter((e) => e.type === 'hit' || e.type === 'fumble').length, 0, 'zero hit/fumble events');
  assert.equal(parried.rival.events.filter((e) => e.type === 'scored').length, 0, 'zero scored events');
  const parryEvs = parried.me.events.filter((e) => e.type === 'parry');
  assert.equal(parryEvs.length, 1, 'exactly one parry confirmation');
  assert.equal(parryEvs[0].count, 1);
  assert.equal(parried.me.events.find((e) => e.type === 'use')?.parried, 1);

  // Control run without snap: same duck hits on this exact tick
  const control = makeFixture();
  addDuck(control, 2.1, 30, 101);
  stepOne(control, false);
  assert.equal(control.me.state, 'circle', 'control duck hits on this tick');
  assert.ok(control.me.events.some((e) => e.type === 'hit' && !e.blocked));
  assert.ok(control.me.events.some((e) => e.type === 'fumble'));
  assert.equal(control.rival.events.filter((e) => e.type === 'scored').length, 1);
  assert.equal(Object.values(control.me.items).filter(Boolean).length, 3);
});

test('W1-S3-08 snap_last_tick: last-tick Towel Snap cancels soap 1.9 m behind at 28 m/s, handles soap+duck simultaneously, and leaves far threat live', () => {
  // 1. Soap 1.9 m behind at 28 m/s
  const soapParry = makeFixture();
  addSoap(soapParry, 1.9, 28, 201);
  const gal0 = soapParry.me.water.gal;
  stepOne(soapParry, true);
  assert.equal(soapParry.race.items.live.length, 0, 'soap parried and removed');
  assert.equal(soapParry.me.state, 'run');
  assert.equal(soapParry.me.water.gal, gal0);
  assert.equal(soapParry.me.events.filter((e) => e.type === 'parry').length, 1);
  assert.equal(soapParry.me.events.filter((e) => e.type === 'hit' || e.type === 'fumble').length, 0);

  const soapCtrl = makeFixture();
  addSoap(soapCtrl, 1.9, 28, 201);
  stepOne(soapCtrl, false);
  assert.equal(soapCtrl.me.state, 'circle', 'unparried soap hits on this tick');

  // 2. Simultaneous soap + duck inside snap radius AND a third duck outside snap radius (> sqrt(20) ~= 4.47 m)
  const multi = makeFixture();
  addDuck(multi, 2.1, 30, 301);
  addSoap(multi, 1.9, 28, 302);
  addDuck(multi, 6.0, 30, 303);
  stepOne(multi, true);
  assert.equal(multi.me.state, 'run', 'both close threats canceled before hit');
  assert.equal(multi.me.events.filter((e) => e.type === 'parry').length, 1, 'single parry confirmation for simultaneous intercept');
  assert.equal(multi.me.events.find((e) => e.type === 'parry').count, 2, 'count reflects both canceled shots');
  assert.deepEqual(multi.race.items.live.map((o) => o.id), [303], 'far threat outside snap radius survives');

  // Advance until far duck reaches target -> still hits!
  let hitTick = -1;
  for (let i = 0; i < 20; i++) {
    stepOne(multi, false);
    if (multi.me.state === 'circle') { hitTick = i + 1; break; }
  }
  assert.ok(hitTick > 0, 'far threat remains dangerous and hits after snap');
});

test('W1-S3-08: four valid wall rebounds remain possible on a banked Bar of Soap', () => {
  const f = makeFixture();
  const c = f.track.at(120);
  // Launch soap diagonally across the hard-walled Bathhouse Row straight
  const nx = -c.tz, nz = c.tx; // lateral vector
  const soap = {
    id: 401,
    type: 'soap',
    owner: f.rival.id,
    x: f.me.x,
    z: f.me.z,
    y: f.me.y + 0.25,
    vx: c.tx * 3 + nx * 28,
    vz: c.tz * 3 + nz * 28,
    s: 120,
    bounces: 0,
    t: 0,
    ttl: 12,
  };
  // Move player far away so soap bounces cleanly off the curbs/walls
  const far = f.track.point(400, 0);
  Object.assign(f.me, { x: far.x, y: far.y, z: far.z, s: 400 });
  f.race.items.live.push(soap);

  let maxBounces = 0;
  let survivedAt4 = false;
  for (let i = 0; i < 600; i++) {
    stepOne(f, false);
    const live = f.race.items.live.find((o) => o.id === 401);
    if (live) {
      maxBounces = Math.max(maxBounces, live.bounces);
      if (live.bounces === 4) survivedAt4 = true;
    } else break;
  }
  assert.equal(maxBounces, 4, 'soap completes 4 wall rebounds');
  assert.equal(survivedAt4, true, 'soap remains live after its 4th bounce until the 5th wall impact');
});
