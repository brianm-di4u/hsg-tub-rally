// W4-B09 (W6-S2-05 / s2-charge-rate): Node verification that Flamingo Flock's
// Quick charge signature accurately describes its 1.2x (+20% faster) charge rate
// rather than promising Warm and Hot 20% sooner, while preserving all stats,
// WARM_T/HOT_T thresholds, unlock roster, and sibling team signatures.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TEAMS, TEAM_BY_ID, CLASSES, DIVISIONS, kartStats, teamCardBars } from '../src/js/data/teams.js';
import { makeKart, stepKart, WARM_T, HOT_T } from '../src/js/sim/kart.js';
import { Track, LIMIT } from '../src/js/sim/track.js';
import { DT } from '../src/js/sim/race.js';

const ROW_DATA = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));

function flatTrack(halfWidth = 200) {
  const step = 4, n = 120, length = n * step;
  const samples = [];
  for (let i = 0; i < n; i++) {
    const z = i * step;
    samples.push({
      i, s: z, x: 0, z, y: 0, tx: 0, tz: 1, nx: 1, nz: 0,
      hwL: halfWidth, hwR: halfWidth,
      limL: halfWidth, limR: halfWidth,
      ltL: LIMIT.WALL, ltR: LIMIT.WALL,
      surf: 'road',
    });
  }
  return {
    id: 'flat-slide',
    length,
    grade: new Float32Array(n),
    wrapS(s) { return ((s % length) + length) % length; },
    surface(x, z) {
      const s = ((z % length) + length) % length;
      const c = samples[Math.floor(s / step) % n];
      return { s, d: x, ad: Math.abs(x), h: 0, type: 'road', lim: halfWidth, limType: LIMIT.WALL, c };
    },
    legalCenterLim() { return halfWidth; },
    zonesAt() { return []; },
    at(s) { return samples[Math.floor((((s % length) + length) % length) / step) % n]; },
    point(s, d) { return { x: d, y: 0, z: ((s % length) + length) % length }; },
  };
}

function parseFasterRate(sig) {
  const m = sig.match(/(\d+(?:\.\d+)?)%\s*faster/i);
  return m ? 1 + Number(m[1]) / 100 : null;
}

// Measure grounded slide charge growth over a fixed number of eligible ticks
// under identical steer input, starting from an identical speed and pose.
function measureFixedSlide(teamId, track, startPose, { steer, ticks, classId = 'soak', speed = 14 }) {
  const k = makeKart(0, teamId, classId, startPose, { human: true });
  k.vf = speed;
  // Build identical initial steering and trigger a rightward slide (dir = +1)
  for (let i = 0; i < 10; i++) {
    k.vf = Math.max(k.vf, speed);
    stepKart(k, { asked: true, steer: 0.8, rawSteer: 0.8, push: 1, brake: false, hop: false, hopHeld: false, hopP: false }, track, DT);
  }
  k.vf = Math.max(k.vf, speed);
  stepKart(k, { asked: true, steer: 0.8, rawSteer: 0.8, push: 1, brake: false, hop: true, hopHeld: true, hopP: true }, track, DT);
  assert.equal(k.drift, 1, `${teamId}: entered rightward slide`);

  // Step through hop airtime until grounded (k.air === false) before counting post-landing eligible ticks
  const hopLaunchCharge = k.charge;
  let airTicks = 0;
  while (k.air && airTicks < 60) {
    k.vf = Math.max(k.vf, speed);
    stepKart(k, { asked: true, steer, rawSteer: steer, push: 1, brake: false, hop: true, hopHeld: true, hopP: false }, track, DT);
    airTicks++;
  }
  assert.equal(k.air, false, `${teamId}: landed from hop`);
  assert.equal(k.drift, 1, `${teamId}: kept slide on landing`);
  assert.equal(k.charge, hopLaunchCharge, `${teamId}: airborne ticks add zero slide charge`);

  const startCharge = k.charge;
  const deltas = [];
  const steers = [];
  let eligible = 0;
  let warmTick = null, warmCharge = null, warmPrev = null;
  let hotTick = null, hotCharge = null, hotPrev = null;
  const chargeEvents = [];

  for (let i = 1; i <= ticks; i++) {
    const prevCharge = k.charge;
    const prevStage = k.stage;
    k.vf = Math.max(k.vf, speed);
    stepKart(k, { asked: true, steer, rawSteer: steer, push: 1, brake: false, hop: true, hopHeld: true, hopP: false }, track, DT);
    assert.equal(k.state, 'run', `${teamId} tick ${i}: stayed in run state`);
    assert.equal(k.air, false, `${teamId} tick ${i}: stayed grounded`);
    assert.equal(k.drift, 1, `${teamId} tick ${i}: stayed in slide`);
    eligible++;
    deltas.push(k.charge - prevCharge);
    steers.push(k.steer);
    for (const ev of k.events) {
      if (ev.type === 'charge') chargeEvents.push({ tick: i, stage: ev.stage, charge: k.charge });
    }
    if (prevStage < 1 && k.stage >= 1) { warmTick = i; warmPrev = prevCharge; warmCharge = k.charge; }
    if (prevStage < 2 && k.stage >= 2) { hotTick = i; hotPrev = prevCharge; hotCharge = k.charge; }
  }

  return {
    teamId, eligible, hopLaunchCharge, startCharge,
    chargeDelta: k.charge - startCharge, totalCharge: k.charge, deltas, steers,
    warmTick, warmPrev, warmCharge, hotTick, hotPrev, hotCharge, chargeEvents,
    stage: k.stage,
  };
}

describe('W4-B09 (W6-S2-05 / s2-charge-rate): accurate Flamingo Flock charge-rate signature and unchanged thresholds', () => {
  it('states a 20% faster charge rate (never 20% sooner), matches kartStats.charge across all classes, and preserves stats & protected lines', () => {
    const flam = TEAM_BY_ID['flamingo-flock'];
    assert.ok(flam, 'flamingo-flock team exists');
    assert.equal(flam.sig, 'Quick charge: power slides charge to Warm and Hot 20% faster.');
    assert.doesNotMatch(flam.sig, /\bsooner\b/i, 'must not promise 20% sooner');
    assert.match(flam.sig, /20%\s+faster/i, 'must state 20% faster');
    assert.match(flam.sig, /charge/i, 'must describe charge rate');
    assert.match(flam.sig, /Warm/i, 'keeps Warm stage reference');
    assert.match(flam.sig, /Hot/i, 'keeps Hot stage reference');

    const displayedMul = parseFasterRate(flam.sig);
    assert.equal(displayedMul, 1.2, 'displayed rate wording parses to 1.2x multiplier');

    // Threshold constants stay untouched
    assert.equal(WARM_T, 0.85, 'WARM_T stays 0.85');
    assert.equal(HOT_T, 1.9, 'HOT_T stays 1.9');

    // Stats across all four speed classes stay intact and match displayed multiplier
    for (const cid of Object.keys(CLASSES)) {
      const fSt = kartStats('flamingo-flock', cid);
      assert.equal(fSt.charge, 1.2, `${cid}: flamingo-flock charge multiplier stays 1.2`);
      assert.equal(fSt.charge, displayedMul, `${cid}: kartStats.charge matches displayed signature rate`);
      assert.equal(fSt.turn, DIVISIONS.stock.turn * 1.03, `${cid}: flamingo-flock turn perk intact`);
      for (const t of TEAMS) {
        if (t.id !== 'flamingo-flock') {
          assert.equal(kartStats(t.id, cid).charge, 1, `${cid}: ${t.id} keeps normal 1.0 charge multiplier`);
        }
      }
      const flamBars = teamCardBars('flamingo-flock', cid);
      const rangerBars = teamCardBars('steam-rangers', cid);
      assert.ok(flamBars.handling > rangerBars.handling, `${cid}: Flamingo Flock handling bar reflects turn perk`);
    }

    // Unlock roster & sibling signatures stay intact
    assert.deepEqual(TEAMS.filter((t) => !t.unlocked).map((t) => t.id), ['gator-gang', 'silks-stirrups', 'flamingo-flock', 'tub-ninjas']);
    assert.equal(TEAM_BY_ID['gator-gang'].sig, 'Thick hide: wall hits cost 40% less speed.');
    assert.equal(TEAM_BY_ID['silks-stirrups'].sig, 'Out of the gate: the start boost lasts 50% longer.');
    assert.equal(TEAM_BY_ID['tub-ninjas'].sig, 'Silent bumps: bumping another tub spills no water.');

    // Built index.html matches src/js/data/teams.js
    const built = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    assert.ok(built.includes('Quick charge: power slides charge to Warm and Hot 20% faster.'), 'built index.html carries updated signature');
    assert.ok(!built.includes('Warm and Hot 20% sooner'), 'built index.html has zero stale "20% sooner" string');
  });

  it('matches exact 1.2x charge growth over fixed eligible ticks under equivalent slide conditions and keeps 0.85/1.9 thresholds unchanged', () => {
    const displayedMul = parseFasterRate(TEAM_BY_ID['flamingo-flock'].sig);
    assert.equal(displayedMul, 1.2);

    const flat = flatTrack(300);
    const flatPose = { x: 0, y: 0, z: 0, yaw: 0, s: 0, d: 0 };

    // Compare across neutral (s=0), moderate (s=0.6), and full-tight (s=1.0) equivalent slide conditions
    for (const { label, steer, ticks } of [
      { label: 'neutral (s=0)', steer: 0, ticks: 180 },
      { label: 'moderate (s=0.6)', steer: 0.6, ticks: 150 },
      { label: 'full-tight (s=1.0)', steer: 1.0, ticks: 120 },
    ]) {
      for (const baselineId of ['steam-rangers', 'engine-six']) {
        const base = measureFixedSlide(baselineId, flat, flatPose, { steer, ticks });
        const flam = measureFixedSlide('flamingo-flock', flat, flatPose, { steer, ticks });

        assert.equal(flam.eligible, ticks);
        assert.equal(base.eligible, ticks);
        // Steering state evolves identically every tick
        for (let i = 0; i < ticks; i++) {
          assert.ok(Math.abs(flam.steers[i] - base.steers[i]) < 1e-12, `${label} vs ${baselineId} tick ${i}: identical steer`);
          const tickRatio = flam.deltas[i] / base.deltas[i];
          assert.ok(Math.abs(tickRatio - displayedMul) < 1e-12, `${label} vs ${baselineId} tick ${i}: tick charge ratio ${tickRatio} === ${displayedMul}`);
        }
        const totalRatio = flam.totalCharge / base.totalCharge;
        assert.ok(Math.abs(totalRatio - displayedMul) < 1e-12, `${label} vs ${baselineId}: total charge ratio ${totalRatio} === ${displayedMul}`);

        // Verify exact Warm (0.85) and Hot (1.9) crossing thresholds & events for both teams
        assert.ok(base.warmTick && flam.warmTick && base.hotTick && flam.hotTick, `${label} vs ${baselineId}: both reached Warm and Hot`);
        assert.ok(base.warmPrev < WARM_T && base.warmCharge >= WARM_T, `${label} ${baselineId}: Warm crosses 0.85`);
        assert.ok(flam.warmPrev < WARM_T && flam.warmCharge >= WARM_T, `${label} flamingo: Warm crosses 0.85`);
        assert.ok(base.hotPrev < HOT_T && base.hotCharge >= HOT_T, `${label} ${baselineId}: Hot crosses 1.9`);
        assert.ok(flam.hotPrev < HOT_T && flam.hotCharge >= HOT_T, `${label} flamingo: Hot crosses 1.9`);
        assert.deepEqual(flam.chargeEvents.map((e) => e.stage), [1, 2], `${label}: flamingo emits Warm then Hot charge events`);
        assert.deepEqual(base.chargeEvents.map((e) => e.stage), [1, 2], `${label}: ${baselineId} emits Warm then Hot charge events`);

        // Confirm continuous time reduction is ~16.7% (1 - 1/1.2), NOT 20%
        const warmTimeDrop = 1 - flam.warmTick / base.warmTick;
        const hotTimeDrop = 1 - flam.hotTick / base.hotTick;
        assert.ok(warmTimeDrop > 0.14 && warmTimeDrop < 0.19, `${label}: Warm tick drop ${(warmTimeDrop * 100).toFixed(2)}% (~16.7%, not 20%)`);
        assert.ok(hotTimeDrop > 0.14 && hotTimeDrop < 0.19, `${label}: Hot tick drop ${(hotTimeDrop * 100).toFixed(2)}% (~16.7%, not 20%)`);
      }
    }

    // Also verify on the real baked Bathhouse Row track over a fixed 30-tick eligible grounded slide
    const row = new Track(ROW_DATA);
    const p = row.point(60, -2.5), c = row.at(60);
    const rowPose = { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s: 60, d: -2.5 };
    const rowBase = measureFixedSlide('steam-rangers', row, rowPose, { steer: 0.5, ticks: 24 });
    const rowFlam = measureFixedSlide('flamingo-flock', row, rowPose, { steer: 0.5, ticks: 24 });
    const rowRatio = rowFlam.totalCharge / rowBase.totalCharge;
    assert.ok(Math.abs(rowRatio - displayedMul) < 1e-12, `bathhouse-row: 24-tick charge ratio ${rowRatio} === ${displayedMul}`);
  });
});
