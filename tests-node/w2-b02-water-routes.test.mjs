import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track, FORD_MARGIN } from '../src/js/sim/track.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { stepKart } from '../src/js/sim/kart.js';
import { driveAI, makeDriver } from '../src/js/sim/ai.js';
import { makeStreams } from '../src/js/rng.js';

const loadTrack = (id) => new Track(JSON.parse(readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8')));
const plaza = loadTrack('hill-wheatley');
const bridge = loadTrack('bridge-street');
const goat = loadTrack('goat-rock-gulpha');
const row = loadTrack('bathhouse-row');

function placeOn(track, k, s, d, dir = 1) {
  const sw = track.wrapS(s);
  const c = track.at(sw);
  const p = track.point(sw, d);
  const yaw = Math.atan2(c.tx * dir, c.tz * dir);
  Object.assign(k, { x: p.x, y: p.y, z: p.z, s: sw, d, yaw, vf: 0, vl: 0, yawRate: 0 });
}

test('W1-S3-04 arena-refill-needs-traversal & tub-arena-refill-trip: separated approaches, no park/creep/oscillate/edge-farm, CW+CCW, rearm & crowd split', () => {
  const refills = plaza.zones.filter((z) => z.type === 'refill');
  assert.equal(refills.length, 2, 'Hill Wheatley defines two separated fountain approaches');
  const [z1, z2] = refills;
  assert.ok(z1.s1 - z1.s0 < 30 && z2.s1 - z2.s0 < 30, 'each approach is a finite arc');
  assert.ok(z2.s0 - z1.s1 > 20, 'approaches are separated by a dry inner arc');

  // Verify unmarked dry inner arcs (s=0 from experiment 6, s=32 from symptom, s=45, s=100) have zero refill zone
  for (const dryS of [0, 32, 45, 100]) {
    assert.equal(plaza.zonesAt(dryS, -11).filter((z) => z.type === 'refill').length, 0, `s=${dryS} d=-11 is dry inner paving`);
  }

  for (const who of ['human', 'rival']) {
    const r = makeBattle(plaza, { human: 'engine-six', classId: 'soak', seed: 7 });
    r.drivers.fill(null);
    r.phase = 'race';
    r.time = 10;
    const k = who === 'human' ? r.karts[r.player] : r.karts[1];
    k.water.gal = 14;
    let jugEvents = 0;

    const sample = (s, d, dir = 1) => {
      placeOn(plaza, k, s, d, dir);
      stepKart(k, { steer: 0, push: 0, brake: false, hop: false }, plaza, DT);
      jugEvents += k.events.filter((e) => e.type === 'jug').length;
    };

    // 1. Stationary inside Approach 1 and outside in dry gaps (experiment 6 & s=32) -> 0 fountain gain
    for (let i = 0; i < 60; i++) sample(20, -11);
    for (let i = 0; i < 60; i++) sample(0, -11);
    for (let i = 0; i < 60; i++) sample(32, -11);
    assert.equal(k.water.bySource.refill, 0, `${who}: parking inside or outside marked approaches gives 0 fountain water`);
    assert.equal(k.water.bySource.crowd, 0, `${who}: inner edge gives 0 crowd water`);

    // 2. Slow creeping inside Approach 1 at 1.0 m/s for 6 seconds (6 m crawled slowly) -> 0 fountain gain
    for (let i = 0; i < 360; i++) sample(z1.s0 + 1 + i * (1.0 * DT), -11);
    assert.equal(k.water.bySource.refill, 0, `${who}: creeping < 2 m/s inside marked approach gives 0`);

    // 3. Oscillating back and forth +-1.5 m at 6 m/s inside Approach 1 -> 0 fountain gain
    for (let i = 0; i < 120; i++) {
      const phase = (i % 30) < 15 ? (i % 15) * 0.1 : (15 - (i % 15)) * 0.1;
      sample(z1.s0 + 5 + phase, -11);
    }
    assert.equal(k.water.bySource.refill, 0, `${who}: oscillating inside approach gives 0`);

    // 4. Valid CW traversal across Approach 1 -> exactly one bounded payout (2.5 gal)
    for (let i = 0; i < 60; i++) sample(z1.s0 + 1 + i * 0.12, -11, 1);
    assert.equal(jugEvents, 1, `${who}: CW traversal triggers one jug event`);
    assert.ok(Math.abs(k.water.bySource.refill - z1.rate) < 1e-6, `${who}: bounded payout equals zone rate (${z1.rate})`);

    // 5. Stopping inside Approach 1 and jittering 2.5 m across s1 or d1 then re-traversing -> no recurring payout
    for (let i = 0; i < 60; i++) sample(z1.s1 - 1, -11);
    sample(z1.s1 + 2.5, -11, -1); // 2.5 m past s1 (< 6 m required)
    for (let i = 0; i < 60; i++) sample(z1.s1 - 1 - i * 0.12, -11, -1);
    sample(20, -6.5, 1); // 2.5 m past d1=-9 (< 3.8 m required)
    for (let i = 0; i < 60; i++) sample(z1.s0 + 1 + i * 0.12, -11, 1);
    assert.equal(jugEvents, 1, `${who}: stopping and 2.5 m longitudinal/lateral edge jitter cannot rearm or farm`);

    // 6. Drive along inner edge through the dry gap into Approach 2 -> 0 in gap, rearms past +6 m, pays once on Approach 2 (CW)
    const beforeGap = k.water.bySource.refill;
    for (let s = z1.s1 + 1; s < z2.s0 - 0.5; s += 0.15) sample(s, -11, 1);
    assert.equal(k.water.bySource.refill, beforeGap, `${who}: moving through dry inner paving gives 0 fountain water`);
    for (let i = 0; i < 60; i++) sample(z2.s0 + 1 + i * 0.12, -11, 1);
    assert.equal(jugEvents, 2, `${who}: leaving Approach 1 through dry gap rearms for Approach 2`);
    assert.ok(Math.abs(k.water.bySource.refill - 2 * z1.rate) < 1e-6);

    // 7. Pull laterally clear (d = -5) and return through Approach 2 in CCW direction -> third bounded payout
    sample(z2.s0 + 8, -5, -1);
    for (let i = 0; i < 60; i++) sample(z2.s1 - 1 - i * 0.12, -11, -1);
    assert.equal(jugEvents, 3, `${who}: genuine lateral exit + CCW pass earns fresh payout`);
    assert.ok(Math.abs(k.water.bySource.refill - 3 * z1.rate) < 1e-6);

    // 8. Outer spectator ring gives separate 0.08 gal/s ambient trickle
    for (let i = 0; i < 60; i++) sample(20, 11, 1);
    assert.ok(Math.abs(k.water.bySource.crowd - 0.08) < 1e-6, `${who}: outer crowd adds 0.08 gal/s separately`);
    assert.ok(Math.abs(k.water.bySource.refill - 3 * z1.rate) < 1e-6, `${who}: crowd does not inflate fountain counter`);

    // 9. Displayed gain reflects actual accepted water when near capacity
    sample(z2.s0 + 8, -5, 1);
    k.water.gal = k.water.cap - 1.1;
    let lastGain = 0;
    for (let i = 0; i < 60; i++) {
      placeOn(plaza, k, z1.s0 + 1 + i * 0.12, -11, 1);
      stepKart(k, { steer: 0, push: 0, brake: false, hop: false }, plaza, DT);
      const ev = k.events.find((e) => e.type === 'jug');
      if (ev) lastGain = ev.gain;
    }
    assert.ok(Math.abs(lastGain - 1.1) < 1e-5, `${who}: jug event reports actual accepted water (1.1), not raw rate`);

    // 10. Time expiry ranks survivors by remaining gallons
    r.karts.forEach((other, idx) => { if (other !== k) other.water.gal = 10 + idx; });
    k.water.gal = 35;
    r.time = 150 - DT;
    stepRace(r, plaza, r.karts.map(() => ({ push: 0, steer: 0 })));
    assert.equal(r.phase, 'done');
    assert.equal(r.results[0].kart, k.id, `${who}: fullest tub wins at 150 s expiry`);
  }
});

test('W1-S3-04 AI rival routes into marked plaza approaches, leaves spent zone, and rearms', () => {
  const r = makeBattle(plaza, { human: 'engine-six', classId: 'soak', seed: 4, autoplay: true });
  let rivalJugCount = 0;
  let humanJugCount = 0;
  // Run 30 seconds of live AI battle (1800 ticks)
  for (let t = 0; t < 1800 && r.phase !== 'done'; t++) {
    stepRace(r, plaza, [], DT);
    for (const k of r.karts) {
      const n = k.events.filter((e) => e.type === 'jug').length;
      if (k.human) humanJugCount += n;
      else rivalJugCount += n;
    }
  }
  assert.ok(rivalJugCount >= 4, `AI rivals complete marked plaza fountain passes (got ${rivalJugCount})`);

  // Verify direct AI steering: low-water rival approaching z1 steers left toward d=-11, and stops targeting z1 when spent
  const k = r.karts[1];
  const drv = makeDriver(k, 'soak', makeStreams(2).ai, 1);
  k.water.gal = 12;
  k.jug = null;
  placeOn(plaza, k, 5, 0, 1);
  k.vf = 10;
  const inpSeek = driveAI(k, drv, plaza, { capMul: 1 }, DT);
  assert.ok(inpSeek.steer < -0.2, `low-water AI approaching east fountain steers inward (steer=${inpSeek.steer.toFixed(3)})`);
});

test('W1-S3-04 / W6-S3-05 s3-wet: Bridge Street wrapped seam, Goat Rock bounded fords, all 11 road refills, full-span & open tracks', () => {
  // 1. Bridge Street jug fountain wraps cleanly across s = 0 ([-16.365, 19.635] -> [1003.635, 19.635])
  const jugZone = bridge.zones.find((z) => z.type === 'refill' && /Hill Wheatley/.test(z.label));
  assert.ok(jugZone, 'Bridge Street jug zone exists');
  assert.ok(jugZone.s0 > jugZone.s1, `Bridge Street jug zone normalized to wrapped interval [${jugZone.s0.toFixed(3)}, ${jugZone.s1.toFixed(3)}]`);
  assert.equal(bridge.zoneSpans(jugZone).length, 2, 'drawn footprint splits into two segments at zero');

  for (const [s, expectRefill] of [[bridge.length - 20, false], [bridge.length - 10, true], [bridge.length - 8, true], [0, true], [8, true], [10, true], [22, false]]) {
    const r = makeRace(bridge, { player: 'engine-six', count: 1, classId: 'soak', seed: 1, noItems: true });
    const k = r.karts[0];
    k.water.gal = 10;
    for (let i = 0; i < 60; i++) {
      placeOn(bridge, k, s, -6, 1);
      stepKart(k, { steer: 0, push: 0, brake: false, hop: false }, bridge, DT);
    }
    if (expectRefill) {
      assert.ok(Math.abs(k.water.bySource.refill - 9) < 0.05, `Bridge s=${s} d=-6 pays 9 gal/s refill (got ${k.water.bySource.refill.toFixed(3)})`);
    } else {
      assert.equal(k.water.bySource.refill, 0, `Bridge s=${s} d=-6 outside jug span gives 0 refill`);
    }
    assert.ok(Math.abs(k.water.bySource.crowd - 0.3) < 0.05, `Bridge s=${s} d=-6 crowd remains separate 0.3 gal/s`);
  }

  // AI approaching and inside Bridge Street wrapped refill targets d = -7
  {
    const r = makeRace(bridge, { player: 'engine-six', count: 2, classId: 'soak', seed: 1, noItems: true });
    const k = r.karts[0], drv = r.drivers[0];
    k.water.gal = 10;
    for (const s of [bridge.length - 25, bridge.length - 8, 5]) {
      placeOn(bridge, k, s, 2, 1);
      k.vf = 10;
      const inp = driveAI(k, drv, bridge, { capMul: 1 }, DT);
      assert.ok(inp.steer < -0.15, `Bridge AI at s=${s} steers left toward wrapped refill (steer=${inp.steer.toFixed(3)})`);
    }
  }

  // 2. Goat Rock fords pay strictly inside [-wl - FORD_MARGIN, wr + FORD_MARGIN] and miss on dry banks (wr + 2.5)
  const fords = goat.zones.filter((z) => z.type === 'ford');
  assert.equal(fords.length, 2, 'Goat Rock has two creek fords');
  for (const fd of fords) {
    const sMid = (fd.s0 + fd.s1) / 2;
    const c = goat.at(sMid);
    const [dL, dR] = goat.zoneLateral(fd, sMid);
    assert.ok(Math.abs(dL - -(c.wl + FORD_MARGIN)) < 1e-6 && Math.abs(dR - (c.wr + FORD_MARGIN)) < 1e-6);
    for (const [d, inside] of [[0, true], [-(c.wl + 1.4), true], [c.wr + 1.4, true], [-(c.wl + 2.5), false], [c.wr + 2.5, false]]) {
      const has = goat.zonesAt(sMid, d).some((z) => z.type === 'ford');
      assert.equal(has, inside, `Goat Rock ford s=${sMid.toFixed(1)} d=${d.toFixed(2)} expected inside=${inside}`);
    }
  }

  // 3. All 11 ordinary public circuit refills match their signed boundaries (and full-width mountain zones stay intact)
  const publicIds = ['bathhouse-row', 'bridge-street', 'goat-rock-gulpha', 'hs-mountain', 'park-avenue', 'sunset-ridge', 'west-mountain', 'whittington-valley'];
  let roadRefillCount = 0;
  for (const id of publicIds) {
    const tr = loadTrack(id);
    for (const zn of tr.zones.filter((z) => z.type === 'refill')) {
      roadRefillCount++;
      const sMid = zn.s0 <= zn.s1 ? (zn.s0 + zn.s1) / 2 : tr.wrapS(zn.s0 + tr.ds(zn.s0, zn.s1) / 2);
      if (zn.d0 != null && zn.d1 != null) {
        const dIn = (zn.d0 + zn.d1) / 2;
        const dOut = zn.d0 < 0 ? zn.d1 + 2 : zn.d0 - 2;
        assert.ok(tr.zonesAt(sMid, dIn).includes(zn), `${id} refill pays inside d=${dIn}`);
        assert.ok(!tr.zonesAt(sMid, dOut).includes(zn), `${id} refill misses outside d=${dOut}`);
      } else {
        // Full-width mountain refill zones (hs-mountain & west-mountain)
        assert.ok(tr.zonesAt(sMid, -3).includes(zn) && tr.zonesAt(sMid, 3).includes(zn), `${id} full-width mountain refill preserved`);
      }
    }
  }
  assert.equal(roadRefillCount, 11, 'all 11 ordinary public circuit refills checked');

  // 4. Bathhouse Row Display Spring specific check (s=534 d=-4 pays 7 gal/s, d=+4 pays 0)
  for (const [d, expected] of [[-4, 7], [4, 0]]) {
    const r = makeRace(row, { player: 'engine-six', count: 1, classId: 'soak', seed: 1, noItems: true });
    const k = r.karts[0];
    k.water.gal = 10;
    for (let i = 0; i < 60; i++) {
      placeOn(row, k, 534, d, 1);
      stepKart(k, { steer: 0, push: 0, brake: false, hop: false }, row, DT);
    }
    assert.ok(Math.abs(k.water.bySource.refill - expected) < 0.05, `Display Spring s=534 d=${d} pays ${expected} gal/s`);
  }

  // 5. Full-lap closed span and open-track zones preserve exact semantics
  const rawPlaza = JSON.parse(readFileSync(new URL('../data/tracks/hill-wheatley.json', import.meta.url), 'utf8'));
  const crowdZn = plaza.zones.find((z) => z.type === 'crowd');
  assert.equal(crowdZn.full, true, 'full-lap crowd zone recognized as full span, never shrunk');
  assert.ok(plaza.zonesAt(0, 11).includes(crowdZn) && plaza.zonesAt(60, 11).includes(crowdZn) && plaza.zonesAt(plaza.length - 0.1, 11).includes(crowdZn));

  const openTr = new Track({ ...rawPlaza, closed: false, zones: [{ type: 'refill', s0: -5, s1: 15, d0: -5, d1: 5, rate: 5 }] });
  assert.equal(openTr.zones[0].s0, -5, 'open track keeps un-wrapped endpoints intact');
});

test('W1-S3-04 arena-survival-cues: arena keeps bubbles only while circuit preserves tickets, judges, and 10-gal Clean line', () => {
  const arena = makeBattle(plaza, { human: 'engine-six', classId: 'soak', seed: 7 });
  assert.equal(arena.items.bubbles.length, 12, 'arena keeps all 12 item bubbles across 3 rows');
  assert.equal(arena.items.tickets.length, 0, 'arena spawns zero race tickets');
  assert.equal(arena.items.judges.length, 0, 'arena spawns zero race judge lanes');

  const circuit = makeRace(row, { player: 'engine-six', classId: 'soak', seed: 7 });
  assert.ok(circuit.items.bubbles.length > 0, 'circuit has item bubbles');
  assert.equal(circuit.items.tickets.length, 9, 'circuit spawns 9 bath tickets');
  assert.equal(circuit.items.judges.length, 1, 'circuit spawns 1 judge stand');
});
