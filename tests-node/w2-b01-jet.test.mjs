// W1-S5-10 (w1s5_jet_spacing, s3-charges, hose-loss-and-fresh-restart, s2-jet-refresh):
// Triple Thermal Jet refresh vs spacing, tip clarity, and accepted-loss cancellation of both Jet and Hose thrust/contact.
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
  const p0 = track.point(120, 0), c0 = track.at(120), yaw0 = Math.atan2(c0.tx, c0.tz);
  Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: 120, d: 0, yaw: yaw0, vf: 10, vl: 0, yawRate: 0, state: 'run', stateT: 0, hitImmune: 0, bubbleT: 0, shield: 0, boostT: 0, boostKind: '', hoseT: 0 });
  me.water.gal = 28;
  const pR = track.point(120, 1.8);
  Object.assign(rival, { x: pR.x, y: pR.y, z: pR.z, s: 120, d: 1.8, yaw: yaw0, vf: 10, vl: 0, yawRate: 0, state: 'run', stateT: 0, hitImmune: 0, bubbleT: 0, shield: 0 });
  rival.water.gal = 35;
  return { track, race, me, rival };
}

function step(f, useItem = false, push = 1) {
  const inputs = f.race.karts.map((k) => ({ steer: 0, push: k === f.me ? push : 0, brake: false, hop: false, item: k === f.me && useItem }));
  stepRace(f.race, f.track, inputs, DT);
}

test('W1-S5-10 w1s5_jet_spacing & s2-jet-refresh: rapid 3-tick presses refresh to 1.5 s without stacking; spaced uses sustain ~3x coverage', () => {
  assert.match(ITEMS.jet3.tip, /refresh/i, 'jet3 tip explains refresh');
  assert.match(ITEMS.jet3.tip, /space/i, 'jet3 tip advises spacing');

  // Rapid taps: 3 ticks apart
  const rapid = makeFixture();
  rapid.me.held = 'jet3'; rapid.me.heldN = 3;
  const rapidTrace = [];
  for (let i = 0; i < 3; i++) {
    step(rapid, true, 1);
    rapidTrace.push({ held: rapid.me.held, heldN: rapid.me.heldN, boostT: +rapid.me.boostT.toFixed(4), boostKind: rapid.me.boostKind, seq: rapid.me.boostSeq });
    assert.ok(rapid.me.boostT > 1.48 && rapid.me.boostT <= 1.5, 'each press refreshes to 1.5 s without stacking');
    assert.equal(rapid.me.boostKind, 'jet');
    if (i < 2) { step(rapid, false, 1); step(rapid, false, 1); }
  }
  assert.deepEqual(rapidTrace.map((x) => x.heldN), [2, 1, 0], 'charges count 2, 1, 0');
  assert.equal(rapidTrace[2].held, null, 'slot clears on third use');
  assert.deepEqual(rapidTrace.map((x) => x.seq), [1, 2, 3], 'refresh sequence increments per press');

  // Count remaining active boost ticks after 3rd press
  let rapidTicks = 7; // 3 presses + 4 gap ticks
  while (rapid.me.boostT > 0 && rapidTicks < 400) { step(rapid, false, 1); rapidTicks++; }
  assert.equal(rapid.me.boostT, 0, 'rapid boost expires cleanly to 0');
  assert.equal(rapid.me.boostKind, '', 'boostKind clears at expiry');

  // Spaced taps: press right after each boost expires
  const spaced = makeFixture();
  spaced.me.held = 'jet3'; spaced.me.heldN = 3;
  let spacedBoostedTicks = 0;
  for (let i = 0; i < 3; i++) {
    step(spaced, true, 1);
    assert.equal(spaced.me.heldN, 2 - i);
    assert.ok(spaced.me.boostT > 1.48 && spaced.me.boostT <= 1.5);
    spacedBoostedTicks++;
    while (spaced.me.boostT > 0 && spacedBoostedTicks < 500) { step(spaced, false, 1); spacedBoostedTicks++; }
  }
  assert.equal(spaced.me.held, null);
  assert.ok(spacedBoostedTicks >= rapidTicks * 2.5, `spaced coverage (${spacedBoostedTicks} ticks) vastly exceeds rapid (${rapidTicks} ticks)`);
});

test('W1-S5-10 / W6-S3-11 hose-loss-and-fresh-restart: accepted loss cancels Hose & Jet thrust and Hose contact immediately; protected hit keeps boost; fresh in-circle Jet works', () => {
  // 1. Fire Hose active beside an unprotected rival, then take an accepted 4-gal hit (via rival soap on that tick)
  const hoseHit = makeFixture();
  hoseHit.me.held = 'hose'; hoseHit.me.heldN = 1;
  hoseHit.me.water.gal = 20;
  step(hoseHit, true, 1); // activates hose (+12 gal -> 32 gal, hoseT = 3.6)
  assert.ok(hoseHit.me.hoseT > 3.5, 'hose active');
  assert.ok(hoseHit.me.water.gal > 31, 'hose water gain recorded');
  const rivalGalAfter1 = hoseHit.rival.water.gal;
  assert.ok(rivalGalAfter1 < 35, 'active hose drains nearby rival');

  // Now stage an accepted 4-gal duck hit on the exact next tick while rival is still within 2.6 m
  hoseHit.rival.x = hoseHit.me.x + 1.8; hoseHit.rival.z = hoseHit.me.z; hoseHit.rival.vl = 0;
  const rivalGalBeforeHit = hoseHit.rival.water.gal;
  const myGalBeforeHit = hoseHit.me.water.gal;
  const did = fumble(hoseHit.me, hoseHit.race.rng.items, 4);
  assert.equal(did, true, 'unprotected hit accepted');
  assert.equal(hoseHit.me.hoseT, 0, 'accepted loss cancels hoseT on the exact loss tick');
  assert.equal(hoseHit.me.boostT, 0, 'accepted loss cancels boostT on the exact loss tick');
  assert.equal(hoseHit.me.boostKind, '', 'boostKind cleared');
  assert.equal(hoseHit.me.state, 'circle');
  // Step 30 ticks while beside rival: rival must receive zero Hose water drain and player decelerates in circle (no Hose push)
  const vfAtHit = hoseHit.me.vf;
  for (let i = 0; i < 30; i++) {
    hoseHit.rival.x = hoseHit.me.x + 1.9; hoseHit.rival.z = hoseHit.me.z; hoseHit.rival.vl = 0;
    step(hoseHit, false, 1);
  }
  assert.equal(hoseHit.me.hoseT, 0, 'hoseT stays 0');
  assert.equal(hoseHit.rival.water.gal, rivalGalBeforeHit, 'canceled hose deals zero further water drain to rival');
  assert.ok(hoseHit.me.vf < vfAtHit * 0.5, `circling tub decelerates without Hose thrust (${vfAtHit.toFixed(2)} -> ${hoseHit.me.vf.toFixed(2)})`);
  assert.ok(hoseHit.me.water.gal > 20 && hoseHit.me.water.gal < myGalBeforeHit, `retains Hose gain minus actual loss (${hoseHit.me.water.gal.toFixed(2)} gal)`);

  // Fresh legal Jet use during the circle still works!
  assert.equal(hoseHit.me.state, 'circle');
  hoseHit.me.held = 'jet3'; hoseHit.me.heldN = 3;
  step(hoseHit, true, 0);
  assert.equal(hoseHit.me.heldN, 2, 'fresh Jet consumed during circle');
  assert.equal(hoseHit.me.boostKind, 'jet');
  assert.ok(hoseHit.me.boostT > 1.48, 'fresh in-circle Jet starts 1.5 s boost');

  // 2. Protected contact (Loofah Shield) leaves active Hose and Jet running!
  const protHose = makeFixture();
  protHose.me.hoseT = 2.5; protHose.me.boostT = 1.2; protHose.me.boostKind = 'jet'; protHose.me.shield = 2;
  const blocked = fumble(protHose.me, protHose.race.rng.items, 4);
  assert.equal(blocked, false, 'Loofah blocks hit');
  assert.equal(protHose.me.hoseT, 2.5, 'protected hit preserves hoseT');
  assert.equal(protHose.me.boostT, 1.2, 'protected hit preserves boostT');
  assert.equal(protHose.me.boostKind, 'jet', 'protected hit preserves boostKind');
  assert.equal(protHose.me.state, 'run');
});
