// W1-S3-09 (loofah-count-exact, tub-shield-budget, loofah_shared_charges, s2-guard, rally-loofah):
// Keep Loofah Shield charges synchronized across deploy, block, fling, and depletion while keeping carried gear and Triple Jet independent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { fumble } from '../src/js/sim/kart.js';
import { ITEMS } from '../src/js/sim/items.js';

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
  Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: 120, d: 0, yaw: Math.atan2(c0.tx, c0.tz), vf: 10, vl: 0, yawRate: 0, state: 'run', stateT: 0, hitImmune: 0, bubbleT: 0, shield: 0, held: 'loofah', heldN: 1 });
  me.water.gal = me.water.cap;
  const pR = track.point(260, 0), cR = track.at(260);
  Object.assign(rival, { x: pR.x, y: pR.y, z: pR.z, s: 260, d: 0, yaw: Math.atan2(cR.tx, cR.tz), vf: 0, vl: 0, state: 'run', stateT: 0 });
  return { track, race, me, rival };
}

function stepItem(f, use) {
  const inputs = f.race.karts.map((k) => ({ steer: 0, push: 0, brake: false, hop: false, item: k === f.me && use }));
  stepRace(f.race, f.track, inputs, DT);
}

test('W1-S3-09 loofah-count-exact & tub-shield-budget: deploy -> block -> fling -> block -> unprotected hit keeps shield and heldN identical', () => {
  const f = makeFixture();
  // Deploy Loofah Shield -> 3
  stepItem(f, true);
  assert.equal(f.me.shield, 3);
  assert.equal(f.me.held, 'loofah');
  assert.equal(f.me.heldN, 3);
  assert.ok(Object.values(f.me.items).every(Boolean));

  // Block hit #1 -> 2
  const gal0 = f.me.water.gal;
  const did1 = fumble(f.me, f.race.rng.items, 4);
  assert.equal(did1, false, 'first hit blocked');
  assert.equal(f.me.shield, 2);
  assert.equal(f.me.held, 'loofah');
  assert.equal(f.me.heldN, 2, 'heldN matches shield after block');
  assert.equal(f.me.water.gal, gal0, 'blocked hit spills zero water');
  assert.ok(Object.values(f.me.items).every(Boolean), 'blocked hit never drops crew gear');
  assert.ok(f.me.events.some((e) => e.type === 'blocked'));

  // Fling layer #2 -> 1
  stepItem(f, true);
  assert.equal(f.me.shield, 1);
  assert.equal(f.me.held, 'loofah');
  assert.equal(f.me.heldN, 1, 'heldN matches shield after fling');
  assert.ok(f.race.items.live.some((o) => o.loofah), 'flung loofah projectile spawned');

  // Block hit #3 -> 0 (empty)
  const did3 = fumble(f.me, f.race.rng.items, 4);
  assert.equal(did3, false, 'final layer blocks hit');
  assert.equal(f.me.shield, 0);
  assert.equal(f.me.held, null, 'slot clears at zero');
  assert.equal(f.me.heldN, 0, 'heldN clears at zero');
  assert.ok(Object.values(f.me.items).every(Boolean), 'crew gear still intact');

  // Hit #4 (unprotected) -> spills water, drops 1 crew item, enters circle
  const galBefore4 = f.me.water.gal;
  const did4 = fumble(f.me, f.race.rng.items, 4);
  assert.equal(did4, true, 'fourth hit lands on crew');
  assert.equal(f.me.state, 'circle');
  assert.equal(Object.values(f.me.items).filter(Boolean).length, 3, 'one attendant item dropped');
  stepItem(f, false);
  assert.ok(f.me.water.gal < galBefore4, 'unprotected hit costs water');
});

test('W1-S3-09 loofah_shared_charges: reverse order (fling -> block -> fling) and independent Triple Jet count', () => {
  const f = makeFixture();
  stepItem(f, true); // deploy -> 3
  assert.deepEqual([f.me.shield, f.me.heldN, f.me.held], [3, 3, 'loofah']);
  stepItem(f, true); // fling -> 2
  assert.deepEqual([f.me.shield, f.me.heldN, f.me.held], [2, 2, 'loofah']);
  assert.equal(fumble(f.me, f.race.rng.items, 3.5), false); // block -> 1
  assert.deepEqual([f.me.shield, f.me.heldN, f.me.held], [1, 1, 'loofah']);
  stepItem(f, true); // fling last -> 0
  assert.deepEqual([f.me.shield, f.me.heldN, f.me.held], [0, 0, null]);

  // Triple Thermal Jet still counts down 3 -> 2 -> 1 -> 0 independently
  f.me.held = 'jet3'; f.me.heldN = 3;
  for (const want of [2, 1, 0]) {
    stepItem(f, true);
    assert.equal(f.me.heldN, want, 'jet3 heldN=' + want);
    assert.equal(f.me.held, want ? 'jet3' : null);
    assert.equal(f.me.shield, 0);
  }
  assert.match(ITEMS.loofah.tip, /separate from crew gear/i, 'Help tip distinguishes Loofah Shield from crew gear');
});
