import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { makeKart, stepKart, fumble, CIRCLE_T } from '../src/js/sim/kart.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { stepItems } from '../src/js/sim/items.js';
import { GAL_KG, REF_MASS } from '../src/js/data/teams.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loadTrack = (id) => new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', id + '.json'), 'utf8')));
const graybox = loadTrack('graybox');
const rowTrack = loadTrack('bathhouse-row');

// Unmodified grounded straight-road force law from src/js/sim/kart.js (flat grade = 0, road surface, unboosted).
function expectedVf(k, effectivePush, track, dt) {
  const sf = track.surface(k.x, k.z, k.s);
  const st = k.stats;
  const mass = st.tubKg + k.water.gal * GAL_KG;
  const mF = Math.pow(REF_MASS / mass, 0.55);
  const cap = st.vTop;
  let vf = k.vf;
  if (effectivePush > 0 && vf < cap) {
    const vRel = vf / cap;
    vf += 9.4 * st.push * mF * effectivePush * Math.max(0, 1 - Math.pow(Math.max(0, vRel), 2)) * dt;
  }
  if (vf > cap) vf = Math.max(cap, vf - 5 * dt);
  const drag = (0.45 + 0.0065 * vf * vf) * (effectivePush > 0 ? 0.4 : 1);
  if (vf > 0) vf = Math.max(0, vf - drag * dt);
  else if (vf < 0) vf = Math.min(0, vf + drag * dt);
  const fx = Math.sin(k.yaw), fz = Math.cos(k.yaw);
  const grade = track.grade[sf.c.i] * (fx * sf.c.tx + fz * sf.c.tz);
  vf -= 9.81 * grade * 0.75 * dt;
  return vf;
}

function flatKart(track, s, vf, opts = {}) {
  const c = track.at(s), p = track.point(s, 0);
  const k = makeKart(0, opts.team || 'engine-six', opts.classId || 'soak', {
    x: p.x, z: p.z, y: p.y, yaw: Math.atan2(c.tx, c.tz), s,
  }, { human: true });
  k.vf = vf;
  return k;
}

function cloneKart(k) {
  return {
    ...k,
    water: { ...k.water, gain: { ...(k.water.gain || {}) } },
    items: { ...k.items },
    events: [],
    stats_: { ...k.stats_ },
  };
}

test('W6-P-N03: wall grip change admits 35% of requested normal thrust before drag and returns ordinary control on expiry', () => {
  // Use a strictly flat (grade = 0, y = 0, bank = 0) copy of graybox so slope contributes exactly 0.
  const flatTrack = loadTrack('graybox');
  flatTrack.a.y.fill(0);
  flatTrack.a.bank.fill(0);
  flatTrack.grade.fill(0);
  const s0 = 40;
  assert.equal(flatTrack.grade[flatTrack.at(s0).i], 0, 'flat test straight has zero grade');

  for (const v0 of [0, 4, 9]) {
    const k0 = flatKart(flatTrack, s0, v0);
    const kHalf = flatKart(flatTrack, s0, v0);
    const kFull = flatKart(flatTrack, s0, v0);
    const kRunHalf = flatKart(flatTrack, s0, v0);
    const kRunFull = flatKart(flatTrack, s0, v0);
    const kRunOrd = flatKart(flatTrack, s0, v0);

    for (const k of [k0, kHalf, kFull]) { k.state = 'swap'; k.stateT = 0.55; k.falseStart = false; }

    let swapTicks = 0;
    let returnedAt = -1;
    for (let tick = 1; tick <= 40; tick++) {
      const exp0 = expectedVf(k0, 0, flatTrack, DT);
      const expHalf = expectedVf(kHalf, 0.35 * 0.5, flatTrack, DT);
      const expFull = expectedVf(kFull, 0.35 * 1.0, flatTrack, DT);
      const stillSwap = kFull.stateT - DT > 0;

      stepKart(k0, { steer: 0, push: 0, brake: false, hop: false }, flatTrack, DT);
      stepKart(kHalf, { steer: 0, push: 0.5, brake: false, hop: false }, flatTrack, DT);
      stepKart(kFull, { steer: 0, push: 1.0, brake: false, hop: false }, flatTrack, DT);
      stepKart(kRunHalf, { steer: 0, push: stillSwap ? 0.35 * 0.5 : 0.5, brake: false, hop: false }, flatTrack, DT);
      stepKart(kRunFull, { steer: 0, push: stillSwap ? 0.35 * 1.0 : 1.0, brake: false, hop: false }, flatTrack, DT);
      stepKart(kRunOrd, { steer: 0, push: 1.0, brake: false, hop: false }, flatTrack, DT);

      if (stillSwap) {
        swapTicks++;
        assert.equal(k0.state, 'swap', `v0=${v0} tick ${tick}: stays in swap`);
        assert.equal(kHalf.state, 'swap', `v0=${v0} tick ${tick}: half push stays in swap`);
        assert.equal(kFull.state, 'swap', `v0=${v0} tick ${tick}: full push stays in swap`);
        assert.ok(Math.abs(k0.vf - exp0) < 1e-12, `v0=${v0} tick ${tick}: push=0 matches unmodified force law`);
        assert.ok(Math.abs(kHalf.vf - expHalf) < 1e-12, `v0=${v0} tick ${tick}: push=0.5 matches 35% force law`);
        assert.ok(Math.abs(kFull.vf - expFull) < 1e-12, `v0=${v0} tick ${tick}: push=1.0 matches 35% force law`);
        assert.ok(Math.abs(kHalf.vf - kRunHalf.vf) < 1e-12, `v0=${v0} tick ${tick}: wall swap push=0.5 equals run push=0.175`);
        assert.ok(Math.abs(kFull.vf - kRunFull.vf) < 1e-12, `v0=${v0} tick ${tick}: wall swap push=1.0 equals run push=0.35`);
        assert.ok(k0.vf < kHalf.vf && kHalf.vf < kFull.vf && kFull.vf < kRunOrd.vf,
          `v0=${v0} tick ${tick}: ordered speeds 0 (${k0.vf.toFixed(4)}) < 0.5 (${kHalf.vf.toFixed(4)}) < 1.0 (${kFull.vf.toFixed(4)}) < run (${kRunOrd.vf.toFixed(4)})`);
      } else if (returnedAt < 0) {
        returnedAt = tick;
        assert.equal(k0.state, 'run', 'push=0 returns to run on expiry');
        assert.equal(kHalf.state, 'run', 'push=0.5 returns to run on expiry');
        assert.equal(kFull.state, 'run', 'push=1.0 returns to run on expiry');
        assert.ok(Math.abs(kHalf.vf - kRunHalf.vf) < 1e-12, 'ordinary 50% thrust resumes immediately on expiry tick');
        assert.ok(Math.abs(kFull.vf - kRunFull.vf) < 1e-12, 'ordinary 100% thrust resumes immediately on expiry tick');
      }
    }
    assert.ok(swapTicks === 33 && returnedAt === 34, `0.55 s timer runs 33 swap ticks and returns on tick 34 (got ${swapTicks}, ${returnedAt})`);
  }

  // Clamp check (<0 and >1) and finished guard during wall swap.
  const kNeg = flatKart(flatTrack, s0, 4), kZero = flatKart(flatTrack, s0, 4);
  const kOver = flatKart(flatTrack, s0, 4), kOne = flatKart(flatTrack, s0, 4);
  const kFin = flatKart(flatTrack, s0, 4);
  for (const k of [kNeg, kZero, kOver, kOne, kFin]) { k.state = 'swap'; k.stateT = 0.55; }
  kFin.finished = true;
  stepKart(kNeg, { steer: 0, push: -0.5 }, flatTrack, DT);
  stepKart(kZero, { steer: 0, push: 0 }, flatTrack, DT);
  stepKart(kOver, { steer: 0, push: 2.5 }, flatTrack, DT);
  stepKart(kOne, { steer: 0, push: 1 }, flatTrack, DT);
  stepKart(kFin, { steer: 0, push: 1 }, flatTrack, DT);
  assert.equal(kNeg.vf, kZero.vf, 'negative Push clamps to 0 during wall swap');
  assert.equal(kOver.vf, kOne.vf, 'Push > 1 clamps to 1 before 0.35 factor');
  assert.equal(kFin.vf, kZero.vf, 'finished kart admits zero Push during wall swap');
});

test('W6-P-N03: real hard wall contact triggers 0.55 s wall swap with ordered 35% Push response and ordinary recovery', () => {
  const s0 = 20, c = rowTrack.at(s0), yaw0 = Math.atan2(c.tx, c.tz) - 70 * Math.PI / 180;
  const ref = rowTrack.point(s0, 1);
  const wallD = rowTrack.legalCenterLim(rowTrack.surface(ref.x, ref.z, s0), yaw0);
  const p = rowTrack.point(s0, wallD - 0.8);
  const k = makeKart(0, 'engine-six', 'soak', { x: p.x, z: p.z, y: p.y, yaw: yaw0, s: s0 }, { human: true });
  k.vf = 17;

  let hitTick = -1;
  for (let i = 1; i <= 20; i++) {
    stepKart(k, { steer: 0, push: 1, brake: false, hop: false }, rowTrack, DT);
    if (k.events.some((e) => e.type === 'swap')) { hitTick = i; break; }
  }
  assert.ok(hitTick > 0, 'hard angled wall hit triggered swap event');
  assert.equal(k.state, 'swap', 'hard wall contact enters swap');
  assert.ok(Math.abs(k.stateT - 0.55) < 1e-9, `wall swap duration is 0.55 s (got ${k.stateT})`);
  assert.equal(k.falseStart, false, 'hard wall contact is not marked as falseStart');

  // Re-align along road at a clean grounded post-impact speed so the 3 clones stay off the wall and compare Push cleanly.
  const cPost = rowTrack.at(k.s);
  k.yaw = Math.atan2(cPost.tx, cPost.tz);
  const pPost = rowTrack.point(k.s, 0);
  k.x = pPost.x; k.z = pPost.z; k.y = pPost.y; k.d = 0; k.vl = 0; k.vf = Math.max(2, k.vf);

  const c0 = cloneKart(k), cHalf = cloneKart(k), cFull = cloneKart(k);
  for (let t = 1; t <= 34; t++) {
    stepKart(c0, { steer: 0, push: 0, brake: false, hop: false }, rowTrack, DT);
    stepKart(cHalf, { steer: 0, push: 0.5, brake: false, hop: false }, rowTrack, DT);
    stepKart(cFull, { steer: 0, push: 1.0, brake: false, hop: false }, rowTrack, DT);
    if (t === 1 || t === 15 || t === 30 || t === 33) {
      assert.equal(cFull.state, 'swap', `post-wall tick ${t}: still in swap`);
      assert.ok(c0.vf < cHalf.vf && cHalf.vf < cFull.vf,
        `post-wall tick ${t}: ordered speeds 0 (${c0.vf.toFixed(4)}) < 0.5 (${cHalf.vf.toFixed(4)}) < 1 (${cFull.vf.toFixed(4)})`);
    }
  }
  assert.equal(cFull.state, 'run', 'real wall swap returns to run after 0.55 s');
  assert.ok(cFull.vf - c0.vf > 1.2, `full Push gains meaningful speed over no Push across wall swap (+${(cFull.vf - c0.vf).toFixed(3)} m/s)`);
});

test('W6-P-N03: manual early start held from READY keeps 0.7 s penalty with zero normal thrust, distinct from wall swap', () => {
  // Hold Push from READY through SCRUB! on Bathhouse Row.
  const race = makeRace(rowTrack, { seed: 7, classId: 'soak', player: 'engine-six', laps: 1, count: 1, noItems: true });
  const me = race.karts[race.player];
  let fsEvents = [];
  for (let i = 0; i < 400 && race.phase === 'countdown'; i++) {
    const inp = [];
    inp[race.player] = { steer: 0, push: 1, brake: false, hop: false };
    stepRace(race, rowTrack, inp, DT);
    if (race.phase === 'race') fsEvents = me.events.map((e) => e.type);
  }
  assert.equal(race.phase, 'race', 'countdown transitioned to race');
  assert.ok(fsEvents.includes('falsestart'), 'early hold from READY emits falsestart');
  assert.equal(me.state, 'swap', 'false start keeps swap state for compatibility');
  assert.ok(Math.abs(me.stateT - 0.7) < 1e-9, `false start timer is 0.7 s (got ${me.stateT})`);
  assert.equal(me.falseStart, true, 'false start marks falseStart=true');

  // Compare push=0 vs push=1 through every single tick of the 0.7 s false-start penalty.
  const fs0 = cloneKart(me), fs1 = cloneKart(me);
  let penaltyTicks = 0;
  let returnedTick = -1;
  for (let t = 1; t <= 45; t++) {
    const willStay = fs1.stateT - DT > 0;
    stepKart(fs0, { steer: 0, push: 0, brake: false, hop: false }, rowTrack, DT);
    stepKart(fs1, { steer: 0, push: 1, brake: false, hop: false }, rowTrack, DT);
    if (willStay) {
      penaltyTicks++;
      assert.equal(fs1.state, 'swap', `false-start tick ${t}: stays in swap`);
      assert.equal(fs1.falseStart, true, `false-start tick ${t}: falseStart stays true`);
      assert.equal(fs1.vf, fs0.vf, `false-start tick ${t}: zero normal thrust admitted (vf=${fs1.vf} vs ${fs0.vf})`);
    } else if (returnedTick < 0) {
      returnedTick = t;
      assert.equal(fs1.state, 'run', 'false start expires back to run');
      assert.equal(fs1.falseStart, false, 'falseStart clears on expiry');
      assert.ok(fs1.vf > fs0.vf + 0.08, `ordinary launch thrust resumes on expiry tick (${fs1.vf.toFixed(4)} vs ${fs0.vf.toFixed(4)})`);
    }
  }
  assert.equal(penaltyTicks, 41, `0.7 s penalty holds 41 active swap ticks before expiring at tick 42 = 0.700 s (got ${penaltyTicks})`);
  assert.equal(returnedTick, 42, `0.7 s false-start expires at exact 42*DT = 0.700 s (got ${returnedTick})`);

  // After recovering from a false start, a subsequent wall swap MUST admit 35% Push (no stale falseStart flag).
  fs1.state = 'swap'; fs1.stateT = 0.55;
  const after0 = cloneKart(fs1), after1 = cloneKart(fs1);
  stepKart(after0, { steer: 0, push: 0 }, rowTrack, DT);
  stepKart(after1, { steer: 0, push: 1 }, rowTrack, DT);
  assert.ok(after1.vf > after0.vf, 'wall swap after an earlier false start admits 35% Push cleanly');

  // Verify AI false start also keeps falseStart=true and 0% normal thrust during 0.7 s.
  let checkedAi = false;
  for (let seed = 1; seed <= 50 && !checkedAi; seed++) {
    const r = makeRace(rowTrack, { seed, classId: 'splash', player: null, laps: 1, count: 8, noItems: true });
    for (let i = 0; i < 400 && r.phase === 'countdown'; i++) stepRace(r, rowTrack, [], DT);
    const aiFs = r.karts.find((x) => x.state === 'swap');
    if (aiFs) {
      checkedAi = true;
      assert.equal(aiFs.falseStart, true, 'AI false start sets falseStart=true');
      assert.ok(Math.abs(aiFs.stateT - 0.7) < 1e-9, 'AI false start timer is 0.7 s');
      const a0 = cloneKart(aiFs), a1 = cloneKart(aiFs);
      stepKart(a0, { steer: 0, push: 0 }, rowTrack, DT);
      stepKart(a1, { steer: 0, push: 1 }, rowTrack, DT);
      assert.equal(a1.vf, a0.vf, 'AI false start admits zero normal Push');
    }
  }
  assert.ok(checkedAi, 'verified deterministic AI false-start fixture');
});

test('W6-P-N03: circle, rescue, and judge admit no ordinary Push, while a fresh Jet after loss still accelerates', () => {
  const s0 = 40;
  // 1. Circle control (after real fumble)
  const kCirc0 = flatKart(graybox, s0, 6);
  assert.equal(fumble(kCirc0, null, 4), true, 'fumble enters circle');
  assert.equal(kCirc0.state, 'circle');
  assert.ok(Math.abs(kCirc0.stateT - CIRCLE_T) < 1e-9);
  const kCirc1 = cloneKart(kCirc0);
  for (let t = 1; t <= 40; t++) {
    stepKart(kCirc0, { steer: 0, push: 0 }, graybox, DT);
    stepKart(kCirc1, { steer: 0, push: 1 }, graybox, DT);
    assert.equal(kCirc1.vf, kCirc0.vf, `circle tick ${t}: ordinary Push has zero effect`);
  }

  // 2. Rescue control
  const kRes0 = flatKart(graybox, s0, 6), kRes1 = flatKart(graybox, s0, 6);
  kRes0.state = kRes1.state = 'rescue'; kRes0.stateT = kRes1.stateT = 2.2;
  for (let t = 1; t <= 30; t++) {
    stepKart(kRes0, { steer: 0, push: 0 }, graybox, DT);
    stepKart(kRes1, { steer: 0, push: 1 }, graybox, DT);
    assert.equal(kRes0.vf, 0, `rescue tick ${t}: push=0 stays at 0`);
    assert.equal(kRes1.vf, 0, `rescue tick ${t}: push=1 stays at 0`);
  }

  // 3. Judge control
  const kJ0 = flatKart(graybox, s0, 2), kJ1 = flatKart(graybox, s0, 2);
  kJ0.state = kJ1.state = 'judge'; kJ0.stateT = kJ1.stateT = 99;
  for (let t = 1; t <= 20; t++) {
    stepKart(kJ0, { steer: 0, push: 0 }, graybox, DT);
    stepKart(kJ1, { steer: 0, push: 1 }, graybox, DT);
    assert.equal(kJ1.vf, kJ0.vf, `judge tick ${t}: ordinary Push has zero effect`);
  }

  // 4. Fresh Jet used after a fumble loss still accelerates during circle
  const race = makeRace(graybox, { seed: 7, classId: 'soak', player: 'engine-six', laps: 1, count: 1, noItems: false });
  race.phase = 'race'; race.time = 5;
  const kJet = race.karts[0];
  const c = graybox.at(s0), p = graybox.point(s0, 0);
  Object.assign(kJet, { x: p.x, z: p.z, y: p.y, yaw: Math.atan2(c.tx, c.tz), s: s0, safeS: s0, vf: 4, vl: 0, state: 'run', stateT: 0 });
  kJet.boostT = 1.0; kJet.boostKind = 'jet';
  assert.equal(fumble(kJet, race.rng.items, 4), true, 'loss enters circle and cancels old boost');
  assert.equal(kJet.boostT, 0, 'prior boost canceled on loss');
  const kNoJet = cloneKart(kJet);
  // Equip and trigger a fresh Jet during circle
  kJet.held = 'jet'; kJet.heldN = 1;
  stepItems(race, graybox, [{ steer: 0, push: 1, brake: false, hop: false, item: true }], DT);
  assert.ok(kJet.boostT > 1.4 && kJet.boostKind === 'jet', `fresh Jet activated during circle (boostT=${kJet.boostT})`);
  for (let t = 1; t <= 30; t++) {
    stepKart(kJet, { steer: 0, push: 1 }, graybox, DT);
    stepKart(kNoJet, { steer: 0, push: 1 }, graybox, DT);
  }
  assert.equal(kJet.state, 'circle', 'still inside circle after 30 ticks');
  assert.ok(kJet.vf > 3.0 && kJet.vf > kNoJet.vf + 2.5, `fresh Jet sustains strong thrust during circle (${kJet.vf.toFixed(3)} vs ${kNoJet.vf.toFixed(3)})`);
});
