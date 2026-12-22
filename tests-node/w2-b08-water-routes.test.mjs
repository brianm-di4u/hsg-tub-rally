import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track, FORD_MARGIN } from '../src/js/sim/track.js';
import { makeRace, stepRace, advanceFinish, finishRace, DT } from '../src/js/sim/race.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { stepKart } from '../src/js/sim/kart.js';
import { driveAI } from '../src/js/sim/ai.js';

const loadRaw = (id) => JSON.parse(readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8'));
const loadTrack = (id) => new Track(loadRaw(id));

const bridge = loadTrack('bridge-street');
const goat = loadTrack('goat-rock-gulpha');
const plaza = loadTrack('hill-wheatley');
const row = loadTrack('bathhouse-row');

function placeAt(track, k, s, d, vf = 0, dir = 1) {
  const sw = track.wrapS(s);
  const c = track.at(sw);
  const p = track.point(sw, d);
  Object.assign(k, {
    x: p.x, y: p.y, z: p.z, s: sw, d,
    yaw: Math.atan2(c.tx * dir, c.tz * dir),
    vf, vl: 0, yawRate: 0, vy: 0, air: false,
  });
}

test('W2-P-N02 ford_dry_banks: Goat Rock fords pay strictly inside [-wl-1.5, wr+1.5], zero on dry grass, crowd independent, near-ten finish truthful', () => {
  const centers = [421.053, 473.553];
  for (const sMid of centers) {
    const c = goat.at(sMid);
    const fd = goat.zones.find((z) => z.type === 'ford' && goat.zoneContainsS(z, sMid));
    assert.ok(fd, `ford exists at s=${sMid}`);
    const [dL, dR] = goat.zoneLateral(fd, sMid);
    assert.ok(Math.abs(dL - -(c.wl + FORD_MARGIN)) < 1e-6);
    assert.ok(Math.abs(dR - (c.wr + FORD_MARGIN)) < 1e-6);

    // 0.1 m inside and outside each visible wet edge
    for (const [d, inside] of [
      [dL + 0.1, true], [dL - 0.1, false],
      [dR - 0.1, true], [dR + 0.1, false],
      [0, true], [-(c.wl + 4), false], [c.wr + 4, false],
    ]) {
      const hasFord = goat.zonesAt(sMid, d).some((z) => z.type === 'ford');
      assert.equal(hasFord, inside, `s=${sMid} d=${d.toFixed(2)} ford membership=${inside}`);
    }

    // Hold center and grass 4 m beyond each road edge for 60 ticks from 5 gal
    for (const [d, expFord, expSurf] of [
      [0, 9, 'road'],
      [-(c.wl + 4), 0, 'grass'],
      [c.wr + 4, 0, 'grass'],
    ]) {
      const r = makeRace(goat, { player: 'engine-six', count: 1, classId: 'soak', seed: 42, noItems: true });
      const k = r.karts[0];
      k.water.gal = 5;
      for (let i = 0; i < 60; i++) {
        placeAt(goat, k, sMid, d, 0);
        stepKart(k, { steer: 0, push: 0, brake: false, hop: false }, goat, DT);
      }
      assert.equal(k.surfType, expSurf, `s=${sMid} d=${d.toFixed(2)} surface=${expSurf}`);
      assert.ok(Math.abs(k.water.bySource.ford - expFord) < 1e-5, `s=${sMid} d=${d.toFixed(2)} 60-tick hold ford=${expFord}, got ${k.water.bySource.ford}`);
      assert.ok(Math.abs(k.water.gal - (5 + expFord + k.water.bySource.crowd)) < 1e-4);
    }

    // Drive moving through the crossing along center vs 4 m beyond each road edge
    for (const [d, expectGain] of [[0, true], [-(c.wl + 4), false], [c.wr + 4, false]]) {
      const r = makeRace(goat, { player: 'engine-six', count: 1, classId: 'soak', seed: 42, noItems: true });
      const k = r.karts[0];
      k.water.gal = 5;
      for (let i = 0; i < 45; i++) {
        placeAt(goat, k, fd.s0 + 1 + i * 0.25, d, 12);
        stepKart(k, { steer: 0, push: 1, brake: false, hop: false }, goat, DT);
      }
      if (expectGain) assert.ok(k.water.bySource.ford > 5, `moving center across s=${sMid} gains ford water (${k.water.bySource.ford})`);
      else assert.equal(k.water.bySource.ford, 0, `moving grass at d=${d.toFixed(1)} across s=${sMid} gains 0 ford water`);
    }
  }

  // Independent crowd overlap near second ford entrance (s = 466 lies in crowd 430.5..467.25 AND ford 465.15..481.95)
  const c466 = goat.at(466);
  for (const [d, expFord, expCrowd] of [[0, 9, 0.4], [c466.wr + 3, 0, 0.4]]) {
    const r = makeRace(goat, { player: 'engine-six', count: 1, classId: 'soak', seed: 7, noItems: true });
    const k = r.karts[0];
    k.water.gal = 5;
    for (let i = 0; i < 60; i++) {
      placeAt(goat, k, 466, d, 0);
      stepKart(k, { steer: 0, push: 0, brake: false, hop: false }, goat, DT);
    }
    assert.ok(Math.abs(k.water.bySource.ford - expFord) < 1e-4, `s=466 d=${d.toFixed(1)} ford=${expFord}`);
    assert.ok(Math.abs(k.water.bySource.crowd - expCrowd) < 1e-4, `s=466 d=${d.toFixed(1)} crowd=${expCrowd}`);
  }

  // Near-ten finish reflects actual ford gains only (center crosses >= 10 Clean; dry bank stays < 10 Dry)
  for (const [d, expectClean] of [[0, true], [goat.at(421.053).wr + 4, false]]) {
    const r = makeRace(goat, { player: 'engine-six', count: 1, classId: 'soak', seed: 42, laps: 1, noItems: true });
    r.phase = 'race'; r.time = 40;
    const k = r.karts[0];
    k.water.gal = 9.2;
    for (let i = 0; i < 20; i++) {
      placeAt(goat, k, 421.053, d, 0);
      stepKart(k, { steer: 0, push: 0, brake: false, hop: false }, goat, DT);
    }
    k.lap = 1; k.lapMax = 1; k.cpNext = goat.cps.length;
    placeAt(goat, k, goat.length - 1, 0, 14);
    for (let i = 0; i < 15 && !k.finished; i++) stepRace(r, goat, [{ steer: 0, push: 1, brake: false, hop: false }], DT);
    assert.equal(k.finished, true);
    assert.equal(k.clean, expectClean, `near-ten Goat Rock finish from d=${d.toFixed(1)} clean=${expectClean} (gal=${k.finishLoad.rawGal.toFixed(2)})`);
  }
});

test('W2-S4-09 wf2s4-wrap-fountain, w2s1_wrap, w2s2-bridge-seam, bridge-jug-wrap, sight-bridge-seam: Bridge Street seam & GP finish fixture', () => {
  const jug = bridge.zones.find((z) => z.type === 'refill' && z.anchor === 'hill-wheatley-plaza');
  assert.ok(jug && jug.s0 > jug.s1, 'Bridge Street fountain normalized to wrapped [1003.635, 19.635]');
  const spans = bridge.zoneSpans(jug);
  assert.equal(spans.length, 2);
  assert.ok(Math.abs(spans[0][0] - (bridge.length - 16.365173261)) < 1e-4 && spans[0][1] === bridge.length);
  assert.ok(spans[1][0] === 0 && Math.abs(spans[1][1] - 19.634826739) < 1e-4);

  // w2s2-bridge-seam: signed offsets -17, -10, +1, +19, +21 at d = -6 and d = 0
  const m6 = [-17, -10, 1, 19, 21].map((off) => bridge.zonesAt(bridge.wrapS(off), -6).some((z) => z === jug));
  assert.deepEqual(m6, [false, true, true, true, false]);
  for (const off of [-17, -15, -10, -1, 0, 1, 15, 19, 20, 21]) {
    assert.equal(bridge.zonesAt(bridge.wrapS(off), 0).some((z) => z === jug), false, `center d=0 never in jug at off=${off}`);
  }
  // sight-bridge-seam: -17, -15, -10, -1, +1, +15, +20 at d = -7 -> 5 inner positions only
  const m7 = [-17, -15, -10, -1, 1, 15, 20].map((off) => bridge.zonesAt(bridge.wrapS(off), -7).some((z) => z === jug));
  assert.deepEqual(m7, [false, true, true, true, true, true, false]);

  // bridge-jug-wrap: 60 idle ticks from 5 gal at d=-6 for L-20, L-10, 0, +10, +20
  for (const [off, expRefill, expTotal] of [[-20, 0, 0.3], [-10, 9, 9.3], [0, 9, 9.3], [10, 9, 9.3], [20, 0, 0.3]]) {
    const r = makeRace(bridge, { player: 'engine-six', count: 1, classId: 'soak', seed: 42, noItems: true });
    const k = r.karts[0];
    k.water.gal = 5;
    for (let i = 0; i < 60; i++) {
      placeAt(bridge, k, bridge.wrapS(off), -6, 0);
      stepKart(k, { steer: 0, push: 0, brake: false, hop: false }, bridge, DT);
    }
    assert.ok(Math.abs(k.water.bySource.refill - expRefill) < 1e-4, `off=${off} refill=${expRefill}, got ${k.water.bySource.refill}`);
    assert.ok(Math.abs(k.water.refilled - expTotal) < 1e-4, `off=${off} total=${expTotal}, got ${k.water.refilled}`);
  }

  // Exact seat-4.md Bridge Street GP finish fixture: 9 gal, complete kit, s=1000, vf=12, hold Push, d=-6 vs d=0
  for (const [d, expectClean, minFountainTicks] of [[-6, true, 50], [0, false, 0]]) {
    const r = makeRace(bridge, { player: 'engine-six', count: 1, classId: 'soak', seed: 42, mode: 'gp', laps: 3, noItems: true });
    r.phase = 'race'; r.time = 180;
    const k = r.karts[0];
    k.lap = 3; k.lapMax = 3; k.cpNext = bridge.cps.length; k.lapStart = 120;
    k.water.gal = 9;
    placeAt(bridge, k, 1000, d, 12);
    let fountainTicks = 0;
    for (let i = 0; i < 150 && !k.finished; i++) {
      const before = k.water.bySource.refill;
      stepRace(r, bridge, [{ steer: 0, push: 1, brake: false, hop: false }], DT);
      if (k.water.bySource.refill > before + 1e-6) fountainTicks++;
    }
    assert.equal(k.finished, true);
    assert.equal(k.clean, expectClean, `seat-4 fixture d=${d} clean=${expectClean} (rawGal=${k.finishLoad.rawGal.toFixed(2)})`);
    if (expectClean) {
      assert.ok(fountainTicks >= minFountainTicks, `d=-6 received ${fountainTicks} fountain ticks before crossing`);
      assert.ok(k.finishLoad.rawGal >= 17, `d=-6 crossed with ${k.finishLoad.rawGal.toFixed(2)} gal`);
    } else {
      assert.equal(fountainTicks, 0);
      assert.ok(k.finishLoad.rawGal < 10, `center missed Clean at ${k.finishLoad.rawGal.toFixed(2)} gal`);
    }
    const frozenGal = k.finishLoad.rawGal;
    const frozenRefill = k.water.bySource.refill;
    // Extra ticks after finish cannot change water or frozen finishLoad
    for (let i = 0; i < 60; i++) stepRace(r, bridge, [{ steer: 0, push: 1, brake: false, hop: false }], DT);
    assert.equal(k.finishLoad.rawGal, frozenGal);
    assert.equal(k.water.bySource.refill, frozenRefill);
  }
});

test('W2-S4-09 wf2-full-loop-crowd & edge sentinels: Hill Wheatley 125.43363m loop crowd, already-wrapped, zero-end & open-track controls', () => {
  const crowd = plaza.zones.find((z) => z.type === 'crowd');
  assert.equal(crowd.full, true);
  assert.deepEqual(plaza.zoneSpans(crowd), [[0, plaza.length]]);

  // Sample every station around the loop at d=+11 (including s=0) for 60 ticks each -> exact 0.08 gal/s, no seam spike
  for (let i = 0; i < plaza.n; i++) {
    const s = i * plaza.step;
    const zs = plaza.zonesAt(s, 11);
    assert.equal(zs.filter((z) => z.type === 'crowd').length, 1, `station ${i} (s=${s.toFixed(2)}) has exactly 1 crowd zone`);
    assert.equal(zs.filter((z) => z.type === 'refill').length, 0, `outer d=+11 never hits inner jug`);
  }
  for (const s of [0, 30, 62.7, plaza.length - 0.01]) {
    const r = makeBattle(plaza, { human: 'engine-six', classId: 'soak', seed: 1 });
    r.drivers.fill(null); r.phase = 'race'; r.time = 10;
    const k = r.karts[r.player];
    k.water.gal = 10;
    for (let t = 0; t < 60; t++) {
      placeAt(plaza, k, s, 11, 0);
      stepKart(k, { steer: 0, push: 0, brake: false, hop: false }, plaza, DT);
    }
    assert.ok(Math.abs(k.water.bySource.crowd - 0.08) < 1e-6, `s=${s} outer crowd 60 ticks = 0.08`);
    assert.equal(k.water.bySource.refill, 0);
  }

  // Controls: partial wrapped, already-wrapped, negative-to-zero, exact-end sentinel [s0, L], and open track
  const raw = loadRaw('bridge-street');
  const L = bridge.length;
  const tr = new Track({
    ...raw,
    zones: [
      { type: 'refill', s0: 1003.635, s1: 19.635, d0: -10, d1: -4, rate: 9, label: 'already-wrapped' },
      { type: 'refill', s0: -20, s1: 0, d0: 1, d1: 6, rate: 7, label: 'neg-to-zero' },
      { type: 'refill', s0: L - 15, s1: L, d0: -5, d1: 5, rate: 6, label: 'exact-end' },
      { type: 'crowd', s0: 0, s1: L + 0.0002, d0: -14, d1: 14, rate: 0.1, label: 'full-loop' },
    ],
  });
  assert.equal(tr.zoneSpans(tr.zones[0]).length, 2, 'already-wrapped splits cleanly');
  assert.deepEqual(tr.zoneSpans(tr.zones[1]), [[L - 20, L]], 'neg-to-zero emits single non-empty span');
  assert.deepEqual(tr.zoneSpans(tr.zones[2]), [[L - 15, L]], 'exact-end sentinel preserved');
  assert.equal(tr.zones[3].full, true, 'full-loop recognized');

  const openTr = new Track({
    ...raw,
    closed: false,
    zones: [{ type: 'refill', s0: -10, s1: 20, d0: -6, d1: -1, rate: 8, label: 'open' }],
  });
  assert.equal(openTr.zones[0].s0, -10, 'open track does not wrap negative start');
  assert.equal(openTr.zones[0].s1, 20);
});

test('W2-S4-09 wf2-bridge-live-pack: full 8-tub GP field on Bridge Street settles Clean once at crossing for wait and skip', () => {
  const runPack = (d, skipToResults) => {
    const r = makeRace(bridge, { player: 'engine-six', count: 8, classId: 'soak', seed: 11, mode: 'gp', laps: 3, noItems: true });
    r.phase = 'race'; r.time = 155;
    // Place rivals well ahead/behind so the controlled player approach is collision-free while full 8-tub field runs
    r.karts.forEach((k, idx) => {
      k.lap = 3; k.lapMax = 3; k.cpNext = bridge.cps.length; k.lapStart = 105;
      if (k.human) {
        k.water.gal = 9;
        placeAt(bridge, k, 1000, d, 12);
      } else {
        k.water.gal = 24;
        placeAt(bridge, k, 920 - idx * 14, idx % 2 ? 2.5 : -2.5, 11);
      }
    });
    const me = r.karts[r.player];
    const inputs = [];
    for (let i = 0; i < 160 && !me.finished; i++) {
      inputs[r.player] = { steer: 0, push: 1, brake: false, hop: false };
      stepRace(r, bridge, inputs, DT);
    }
    assert.equal(me.finished, true);
    const snapGal = me.finishLoad.rawGal;
    const snapClean = me.clean;
    if (skipToResults) {
      while (r.phase === 'race') advanceFinish(r, bridge);
    } else {
      for (let i = 0; i < 900 && r.phase === 'race'; i++) stepRace(r, bridge, [], DT);
      if (r.phase === 'race') finishRace(r, bridge);
    }
    assert.equal(r.phase, 'done');
    const rowRes = r.results.find((x) => x.human);
    return { snapGal, snapClean, resGal: rowRes.gal, resClean: rowRes.clean, pts: rowRes.points, place: rowRes.place };
  };

  const leftWait = runPack(-6, false);
  const leftSkip = runPack(-6, true);
  const midWait = runPack(0, false);
  const midSkip = runPack(0, true);

  assert.equal(leftWait.snapClean, true);
  assert.equal(midWait.snapClean, false);
  assert.deepEqual(leftWait, leftSkip, 'left lane GP wait vs skip produce identical settled result');
  assert.deepEqual(midWait, midSkip, 'center lane GP wait vs skip produce identical settled result');
  assert.equal(leftWait.pts - midWait.pts, 1, 'Clean finish earns the +1 GP point');
});
