import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { makeKart, stepKart, fumble, G, CIRCLE_T, HOP_BUF_TICKS } from '../src/js/sim/kart.js';
import { makeHeat } from '../src/js/sim/rules-real.js';
import { makeRng } from '../src/js/rng.js';
import { hashRace } from '../src/js/hooks.js';

const tr = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url))));
const EXPECTED_HOP_VY = 3.4 - G * DT;

function freshKart(vf = 12, s = 30) {
  const c = tr.at(s), p = tr.point(s, 0);
  const k = makeKart(0, 'engine-six', 'soak', { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s }, { human: true });
  k.vf = vf;
  return k;
}

function runHopFixture({ pressTick, asked = true, releaseAfterPress = false, continuousHold = false, ticks = 24 }) {
  const k = freshKart(12, 30);
  const log = [];
  for (let tick = 1; tick <= ticks; tick++) {
    let steer = 0, hopHeld = false, hopP = false;
    if (continuousHold) {
      steer = tick >= 17 ? 1 : 0;
      hopHeld = true;
      hopP = tick === 1;
    } else if (tick === 1) {
      hopHeld = true;
      hopP = true;
    } else if (pressTick != null && tick >= pressTick) {
      steer = 1;
      hopP = tick === pressTick;
      hopHeld = releaseAfterPress ? false : true;
    }
    const hop = hopHeld || hopP;
    const inp = asked
      ? { steer, push: 1, brake: false, hop, hopHeld, hopP, asked: true }
      : { steer, push: 1, brake: false, hop };
    stepKart(k, inp, tr, DT);
    log.push({
      tick,
      air: k.air,
      vy: +k.vy.toFixed(4),
      vf: +k.vf.toFixed(4),
      drift: k.drift,
      hopBuf: k.hopBuf,
      drifts: k.stats_.drifts,
      events: k.events.map((e) => e.type),
    });
  }
  return { k, log };
}

test('W4-S2-03 tr_motion_landing_edge: 12 m/s hop fixture buffers fresh human edges at ticks 17–19, expires at 16, never auto-repeats or alters unasked', () => {
  assert.equal(HOP_BUF_TICKS, 3, 'buffer cap is 3 active ticks including origin');

  // Baseline: hop on tick 1, release on tick 2, no second press -> lands on tick 18 (soft, no land cue), grounded on tick 19
  const base = runHopFixture({ pressTick: null, asked: true, ticks: 24 });
  assert.equal(base.log[0].air, true, 'tick 1 launches');
  assert.equal(base.log[16].air, true, 'tick 17 still airborne');
  assert.equal(base.log[17].air, false, 'tick 18 lands in vertical pass');
  assert.equal(base.log[17].events.includes('land'), false, 'normal hop landing emits no heavy land event');
  assert.equal(base.log[18].air, false, 'tick 19 stays grounded without second press');

  // Tick 16 press (active 16, 17, 18 -> expires before tick 19)
  const t16 = runHopFixture({ pressTick: 16, asked: true, ticks: 24 });
  assert.equal(t16.log[15].hopBuf, 2, 'tick 16 buffers and decrements once on its origin tick');
  assert.equal(t16.log[16].hopBuf, 1, 'tick 17 decrements to 1');
  assert.equal(t16.log[17].hopBuf, 0, 'tick 18 decrements to 0 (expired before tick 19)');
  assert.equal(t16.log[18].air, false, 'tick 16 press expired before landing tick 19');
  assert.equal(t16.log[18].drift, 0, 'expired edge produces no drift');

  // Ticks 17, 18, 19: each triggers ONCE on tick 19 with identical hop launch and right drift
  for (const pressTick of [17, 18, 19]) {
    const res = runHopFixture({ pressTick, asked: true, ticks: 40 });
    if (pressTick < 19) {
      // No double jump or early thrust while airborne
      assert.equal(res.log[16].air, true, `press ${pressTick}: tick 17 airborne`);
      assert.equal(res.log[16].vy, base.log[16].vy, `press ${pressTick}: no mid-air jump impulse on tick 17`);
      assert.equal(res.log[16].vf, base.log[16].vf, `press ${pressTick}: no early forward thrust on tick 17`);
      assert.equal(res.log[17].air, false, `press ${pressTick}: tick 18 lands normally`);
      assert.equal(res.log[17].vf, base.log[17].vf, `press ${pressTick}: no early forward thrust on tick 18`);
      assert.equal(res.log[17].events.includes('land'), false, `press ${pressTick}: no extra heavy-landing cue on tick 18`);
    }
    const at19 = res.log[18];
    assert.equal(at19.air, true, `press ${pressTick}: launches on first grounded tick 19`);
    assert.ok(Math.abs(at19.vy - EXPECTED_HOP_VY) < 1e-3, `press ${pressTick}: exact HOP_V launch on tick 19 (${at19.vy})`);
    assert.equal(at19.drift, 1, `press ${pressTick}: commits right drift on tick 19`);
    assert.equal(at19.hopBuf, 0, `press ${pressTick}: buffer spent on tick 19`);
    assert.equal(at19.drifts, 1, `press ${pressTick}: exactly one drift commit`);
    assert.equal(res.log.slice(18).some((e) => e.events.includes('land')), false, `press ${pressTick}: no heavy land events`);

    // Holding continuously through the second landing (~tick 36 -> grounded tick 37) never auto-repeats
    assert.equal(res.log[35].air, false, `press ${pressTick}: second hop lands on tick 36`);
    assert.equal(res.log[36].air, false, `press ${pressTick}: holding through second landing does not auto-repeat on tick 37`);
    assert.equal(res.log[39].air, false, `press ${pressTick}: stays grounded while held through tick 40`);
  }

  // Tap-and-release at tick 18: executes plain hop on tick 19 without phantom drift
  const tap18 = runHopFixture({ pressTick: 18, asked: true, releaseAfterPress: true, ticks: 24 });
  assert.equal(tap18.log[18].air, true, 'tap-and-release at tick 18 still hops on tick 19');
  assert.ok(Math.abs(tap18.log[18].vy - EXPECTED_HOP_VY) < 1e-3, 'tap-and-release hops with normal vertical speed');
  assert.equal(tap18.log[18].drift, 0, 'released tap at tick 18 commits no phantom drift on tick 19');
  assert.equal(tap18.log[18].drifts, 0, 'drifts counter unchanged for plain tap hop');

  // Continuous hold from tick 1 through tick 24 never auto-repeats
  const cont = runHopFixture({ continuousHold: true, asked: true, ticks: 24 });
  assert.equal(cont.log[0].air, true, 'continuous hold launches tick 1');
  assert.equal(cont.log[17].air, false, 'continuous hold lands tick 18');
  for (let i = 18; i < 24; i++) {
    assert.equal(cont.log[i].air, false, `continuous hold stays grounded on tick ${i + 1}`);
    assert.equal(cont.log[i].drift, 0, `continuous hold never starts drift on tick ${i + 1}`);
  }

  // Unasked baseline (asked omitted/false) at ticks 17 and 18 NEVER buffers
  for (const pressTick of [17, 18]) {
    const unasked = runHopFixture({ pressTick, asked: false, ticks: 24 });
    assert.equal(unasked.log[18].air, false, `unasked press at ${pressTick} does NOT buffer onto tick 19`);
    assert.equal(unasked.log[18].drift, 0, `unasked press at ${pressTick} does NOT drift on tick 19`);
    assert.equal(unasked.log[18].hopBuf, 0, `unasked press at ${pressTick} leaves hopBuf = 0`);
  }
});

test('W4-S2-03 tr_motion_landing_edge: four-gallon fumble recovery buffers fresh human Hop 1–2 ticks before circle exit with zero early thrust', () => {
  const runRecovery = ({ pressTick, asked = true, continuousHold = false, ticks = 92 }) => {
    const k = freshKart(12, 30);
    const rng = makeRng(42);
    assert.equal(fumble(k, rng, 4), true, 'fumble enters circle state');
    assert.equal(k.state, 'circle');
    assert.equal(k.stateT, CIRCLE_T);
    const log = [];
    for (let tick = 1; tick <= ticks; tick++) {
      let hopHeld = false, hopP = false;
      if (continuousHold) {
        hopHeld = true;
        hopP = tick === 1;
      } else if (pressTick != null && tick >= pressTick) {
        hopHeld = true;
        hopP = tick === pressTick;
      }
      const inp = asked
        ? { steer: 0, push: 1, brake: false, hop: hopHeld || hopP, hopHeld, hopP, asked: true }
        : { steer: 0, push: 1, brake: false, hop: hopHeld || hopP };
      stepKart(k, inp, tr, DT);
      log.push({
        tick,
        state: k.state,
        air: k.air,
        vy: +k.vy.toFixed(4),
        vf: +k.vf.toFixed(4),
        hopBuf: k.hopBuf,
        events: k.events.map((e) => e.type),
      });
    }
    return { k, log };
  };

  const base = runRecovery({ pressTick: null, asked: true });
  // CIRCLE_T = 1.4 s = 84 ticks at DT = 1/60
  assert.equal(base.log[82].state, 'circle', 'tick 83 is last circle tick');
  assert.equal(base.log[83].state, 'run', 'tick 84 exits circle to run');
  assert.equal(base.log[83].events.includes('regrip'), true, 'tick 84 emits regrip event');
  assert.equal(base.log[83].air, false, 'baseline stays grounded on tick 84');

  // Press 1 tick (tick 83) and 2 ticks (tick 82) before recovery ends
  for (const pressTick of [82, 83]) {
    const res = runRecovery({ pressTick, asked: true });
    // No early hop or thrust during circle ticks
    assert.equal(res.log[81].state, 'circle', `press ${pressTick}: tick 82 still in circle`);
    assert.equal(res.log[81].air, false, `press ${pressTick}: no hop during circle tick 82`);
    assert.equal(res.log[81].vf, base.log[81].vf, `press ${pressTick}: zero early thrust on circle tick 82`);
    assert.equal(res.log[82].state, 'circle', `press ${pressTick}: tick 83 still in circle`);
    assert.equal(res.log[82].air, false, `press ${pressTick}: no hop during circle tick 83`);
    assert.equal(res.log[82].vf, base.log[82].vf, `press ${pressTick}: zero early thrust on circle tick 83`);

    // Exact tick 84: regrip + single buffered hop
    assert.equal(res.log[83].state, 'run', `press ${pressTick}: tick 84 exits circle`);
    assert.equal(res.log[83].events.includes('regrip'), true, `press ${pressTick}: tick 84 emits regrip`);
    assert.equal(res.log[83].air, true, `press ${pressTick}: buffered Hop fires on tick 84`);
    assert.ok(Math.abs(res.log[83].vy - EXPECTED_HOP_VY) < 1e-3, `press ${pressTick}: exact HOP_V on tick 84`);
    assert.equal(res.log[83].hopBuf, 0, `press ${pressTick}: buffer spent on tick 84`);
  }

  // Press 4 ticks early (tick 80 -> active 80, 81, 82 -> expired before 84)
  const early = runRecovery({ pressTick: 80, asked: true });
  assert.equal(early.log[83].air, false, 'tick 80 press expires before tick 84');

  // Continuous hold from tick 1 through tick 84 never triggers on exit
  const cont = runRecovery({ continuousHold: true, asked: true });
  assert.equal(cont.log[83].air, false, 'continuous hold from start of circle never fires on tick 84');

  // Unasked driver pressing at tick 83 never buffers
  const unasked = runRecovery({ pressTick: 83, asked: false });
  assert.equal(unasked.log[83].air, false, 'unasked press at tick 83 does NOT buffer onto tick 84');
});

test('W4-S2-03: hopBuf flushes on fumble, judge task entry, rescue, finish; heavy landings still emit land cue; AI trace stays deterministic', () => {
  // 1. Fumble flushes pending hopBuf
  const kF = freshKart(12, 30);
  stepKart(kF, { steer: 0, push: 1, brake: false, hop: true, hopHeld: true, hopP: true, asked: true }, tr, DT);
  stepKart(kF, { steer: 0, push: 1, brake: false, hop: false, hopHeld: false, hopP: false, asked: true }, tr, DT);
  stepKart(kF, { steer: 0, push: 1, brake: false, hop: true, hopHeld: true, hopP: true, asked: true }, tr, DT);
  assert.equal(kF.hopBuf, 2, 'mid-air fresh edge armed hopBuf');
  assert.equal(fumble(kF, makeRng(1), 3), true, 'fumble accepted');
  assert.equal(kF.hopBuf, 0, 'fumble entry flushes hopBuf');

  // 2. Rescue state flushes hopBuf
  const kR = freshKart(12, 30);
  kR.hopBuf = 2;
  kR.state = 'rescue';
  kR.stateT = 0.5;
  stepKart(kR, { steer: 0, push: 0, brake: false, hop: true, hopHeld: true, hopP: true, asked: true }, tr, DT);
  assert.equal(kR.hopBuf, 0, 'rescue flushes hopBuf');

  // 3. Finished kart flushes hopBuf
  const kFin = freshKart(12, 30);
  kFin.hopBuf = 2;
  kFin.finished = true;
  stepKart(kFin, { steer: 0, push: 0, brake: false, hop: true, hopHeld: true, hopP: true, asked: true }, tr, DT);
  assert.equal(kFin.hopBuf, 0, 'finished kart flushes hopBuf');

  // 4. Judge task entry flushes hopBuf even when a fresh airborne Hop edge arrives on the entry tick
  const heat = makeHeat(tr, { teams: ['engine-six', 'bathhouse-belles'], human: 'engine-six', seed: 42, classId: 'soak' });
  heat.phase = 'race';
  heat.time = 0;
  const kp = heat.karts[heat.player];
  const stop0 = heat.row.stops[0];
  const pStop = tr.point(stop0.s, 0);
  const cStop = tr.at(stop0.s);
  Object.assign(kp, {
    x: pStop.x, y: pStop.y + 0.5, z: pStop.z, yaw: Math.atan2(cStop.tx, cStop.tz),
    s: stop0.s, safeS: stop0.s, vf: 8, air: true, airT: 0.1, vy: -1, hopBuf: 0,
    rowStarted: true, rowPrev: stop0.s, rowDist: tr.ds(heat.row.s0, stop0.s),
  });
  const inps = [];
  inps[heat.player] = { steer: 0, push: 0, brake: false, hop: true, hopHeld: true, hopP: true, asked: true };
  stepRace(heat, tr, inps, DT);
  assert.equal(kp.state, 'judge', 'entered judge task');
  assert.equal(kp.hopBuf, 0, 'judge task entry flushes hopBuf armed on the entry tick');

  // 5. Genuine heavy landing (impact > 5.5 m/s) still emits land event
  const kHeavy = freshKart(12, 30);
  kHeavy.air = true;
  kHeavy.y += 0.05;
  kHeavy.vy = -7.0;
  stepKart(kHeavy, { steer: 0, push: 1, brake: false, hop: false, hopHeld: false, hopP: false, asked: true }, tr, DT);
  assert.equal(kHeavy.air, false, 'heavy fall landed');
  assert.equal(kHeavy.events.some((e) => e.type === 'land' && e.v > 5.5), true, 'heavy landing (> 5.5 m/s) still emits land cue');

  // 6. Unasked deterministic AI race remains stable
  const runAI = () => {
    const r = makeRace(tr, { seed: 42, classId: 'soak', player: 'engine-six', laps: 1, autoplay: true });
    for (let i = 0; i < 600; i++) stepRace(r, tr, [], DT);
    return hashRace(r);
  };
  assert.equal(runAI(), runAI(), 'unasked AI trace stays bit-identical');
});
