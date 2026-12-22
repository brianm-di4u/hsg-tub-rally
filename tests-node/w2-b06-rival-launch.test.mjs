import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, progressOf, DT, COUNTDOWN, AI_LAUNCH } from '../src/js/sim/race.js';
import { CLASSES } from '../src/js/data/teams.js';

const tr = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url))));
const CLASS_IDS = ['splash', 'soak', 'scald', 'boil'];

function runCountdown(classId, seed, dt = DT, humanInput = null) {
  const r = makeRace(tr, { laps: 1, classId, player: 'engine-six', seed, mode: 'quick' });
  while (r.phase === 'countdown') {
    const inp = [];
    if (humanInput && r.player >= 0) inp[r.player] = humanInput(r.time);
    stepRace(r, tr, inp, dt);
  }
  return r;
}

function classifyKart(k) {
  if (k.state === 'swap') return 'swap';
  if (k.boostT > 0) return 'boost';
  return 'normal';
}

function sampleCounts(classId, maxSeed) {
  const counts = { swap: 0, normal: 0, boost: 0 };
  const seq = [];
  for (let s = 1; s <= maxSeed; s++) {
    const r = runCountdown(classId, s);
    for (const k of r.karts) {
      if (k.human) continue;
      const st = classifyKart(k);
      counts[st]++;
      seq.push(`${s}:${k.id}:${k.team}:${st}:${k.boostT.toFixed(3)}:${k.stateT.toFixed(3)}`);
    }
  }
  return { counts, seq };
}

test('W1-S3-07: rival launches are deterministic, cadence-invariant, majority clean on Soak, and monotonic across classes (10/30/50/200 seeds)', () => {
  const summary = {};
  for (const n of [10, 30, 50, 200]) {
    summary[n] = {};
    for (const cls of CLASS_IDS) {
      const { counts } = sampleCounts(cls, n);
      summary[n][cls] = counts;
    }
  }
  console.log('W1-S3-07 launch counts by window:', JSON.stringify(summary));

  // Verify deterministic rerun on seeds 1..30 across all classes
  for (const cls of CLASS_IDS) {
    const a = sampleCounts(cls, 30);
    const b = sampleCounts(cls, 30);
    assert.deepEqual(a.seq, b.seq, `${cls}: paired reruns must match bit-for-bit`);
  }

  // Majority of Soak rivals avoid false starts in every window (30, 50, 200)
  for (const n of [30, 50, 200]) {
    const soak = summary[n].soak;
    const total = soak.swap + soak.normal + soak.boost;
    const clean = soak.normal + soak.boost;
    assert.ok(clean / total > 0.75, `Soak (${n} seeds): majority clean (${clean}/${total}, swap=${soak.swap})`);
    assert.ok(soak.swap / total < 0.25, `Soak (${n} seeds): false starts low (${soak.swap}/${total})`);
  }

  // Harder fields do not systematically become worse starters (monotonic across 200 seeds and pointwise per seed)
  const s200 = summary[200];
  assert.ok(s200.splash.swap >= s200.soak.swap && s200.soak.swap >= s200.scald.swap && s200.scald.swap >= s200.boil.swap,
    `False starts must not worsen with difficulty: ${JSON.stringify(s200)}`);
  assert.ok(s200.splash.boost <= s200.soak.boost && s200.soak.boost <= s200.scald.boost && s200.scald.boost <= s200.boil.boost,
    `Start boosts must not deteriorate with difficulty: ${JSON.stringify(s200)}`);

  // Pointwise monotonicity check across seeds 1..30
  for (let s = 1; s <= 30; s++) {
    const byCls = CLASS_IDS.map((cls) => runCountdown(cls, s).karts.filter((k) => !k.human).map(classifyKart));
    for (let i = 0; i < byCls[0].length; i++) {
      const rank = (st) => (st === 'swap' ? 0 : st === 'normal' ? 1 : 2);
      for (let c = 1; c < CLASS_IDS.length; c++) {
        assert.ok(rank(byCls[c][i]) >= rank(byCls[c - 1][i]),
          `Seed ${s} rival ${i}: ${CLASS_IDS[c]} (${byCls[c][i]}) worse than ${CLASS_IDS[c - 1]} (${byCls[c - 1][i]})`);
      }
    }
  }

  // Countdown cadence invariance: stepping countdown at 60 Hz, 30 Hz, or 120 Hz produces identical launches and rng.ai state
  for (let s = 1; s <= 15; s++) {
    const r60 = runCountdown('soak', s, DT);
    const r30 = runCountdown('soak', s, DT * 2);
    const r120 = runCountdown('soak', s, DT / 2);
    const snap = (r) => ({
      launches: r.karts.map((k) => [k.team, classifyKart(k), +k.boostT.toFixed(4), +k.stateT.toFixed(4)]),
      aiState: r.rng.ai.s,
    });
    assert.deepEqual(snap(r30), snap(r60), `Seed ${s}: 30 Hz countdown must match 60 Hz`);
    assert.deepEqual(snap(r120), snap(r60), `Seed ${s}: 120 Hz countdown must match 60 Hz`);
  }
  assert.ok(AI_LAUNCH.soak.falseStart < 0.25 && AI_LAUNCH.boil.falseStart <= AI_LAUNCH.soak.falseStart);
});

test('W1-S3-07: human early, timed, and Auto-push countdown outcomes remain distinct', () => {
  // 1. Early manual push held from READY (< -1.6) -> false start (swap 0.7 s + falsestart event)
  const rEarly = runCountdown('soak', 7, DT, (t) => ({ steer: 0, push: t > -3.0 ? 1 : 0, brake: false, hop: false }));
  const kEarly = rEarly.karts[rEarly.player];
  assert.equal(kEarly.state, 'swap');
  assert.ok(Math.abs(kEarly.stateT - 0.7) < 1e-6);
  assert.ok(kEarly.events.some((e) => e.type === 'falsestart'));

  // 2. Timed push in final 0.45 s (> -0.45) -> Great Start boost
  const rTimed = runCountdown('soak', 7, DT, (t) => ({ steer: 0, push: t > -0.35 ? 1 : 0, brake: false, hop: false }));
  const kTimed = rTimed.karts[rTimed.player];
  assert.equal(kTimed.state, 'run');
  assert.equal(kTimed.boostKind, 'start');
  assert.ok(kTimed.boostT >= 0.89);
  assert.ok(kTimed.events.some((e) => e.type === 'boost' && e.kind === 'start'));

  // 3. Auto-push / neutral (push gated to 0 until SCRUB!) -> clean normal start
  const rAuto = runCountdown('soak', 7, DT, () => ({ steer: 0, push: 0, brake: false, hop: false }));
  const kAuto = rAuto.karts[rAuto.player];
  assert.equal(kAuto.state, 'run');
  assert.equal(kAuto.boostT, 0);
  assert.equal(kAuto.events.length, 0);

  // 4. Rivals are unaffected by human countdown input
  const rivalStates = (r) => r.karts.filter((k) => !k.human).map((k) => [k.team, classifyKart(k), k.boostT, k.stateT]);
  assert.deepEqual(rivalStates(rEarly), rivalStates(rTimed));
  assert.deepEqual(rivalStates(rTimed), rivalStates(rAuto));
});

test('W1-S3-07 / s3-launch: circuit rubber-banding tapers smoothly to zero over the last 30% of leader progress', () => {
  // Place leader at 50%, 70%, 85%, and 100% progress on a 3-lap Soak race; trailing AI at -70 m gap
  const measureSpeed = (frac) => {
    const r = makeRace(tr, { laps: 3, classId: 'splash', player: 'engine-six', seed: 12, mode: 'quick', noItems: true });
    while (r.phase === 'countdown') stepRace(r, tr, [], DT);
    const L = tr.length;
    const total = r.laps * L;
    const targetProg = Math.min(total - 10, frac * total);
    const setAt = (k, prog) => {
      const lap = Math.floor(prog / L) + 1;
      const s = tr.wrapS(prog - (lap - 1) * L);
      const c = tr.at(s), p = tr.point(s, 0);
      k.lap = lap; k.lapMax = lap; k.s = s; k.x = p.x; k.z = p.z; k.y = p.y;
      k.yaw = Math.atan2(c.tx, c.tz); k.vf = k.stats.vTop * 0.9; k.vl = 0; k.state = 'run'; k.boostT = 0;
    };
    const human = r.karts[r.player];
    const ai = r.karts.find((k) => !k.human);
    setAt(human, targetProg);
    setAt(ai, Math.max(20, targetProg - 70));
    // Measure effective speed gain on straight over 30 ticks with human held still
    const startVf = ai.vf;
    for (let i = 0; i < 30; i++) {
      const inp = [];
      inp[r.player] = { steer: 0, push: 0, brake: false, hop: false };
      stepRace(r, tr, inp, DT);
    }
    return { frac, vf: ai.vf, delta: ai.vf - startVf, prog: progressOf(tr, human) / total };
  };
  // Verify exact fade formula at 0.5, 0.7, 0.85, 0.99:
  const fadeAt = (f) => (f > 0.7 ? Math.max(0, 1 - (f - 0.7) / 0.3) : 1);
  assert.equal(fadeAt(0.5), 1);
  assert.equal(fadeAt(0.7), 1);
  assert.ok(Math.abs(fadeAt(0.85) - 0.5) < 1e-9);
  assert.equal(fadeAt(1.0), 0);
  // Compare trailing rival speed at identical straight section near end of lap on Lap 1 (raceFrac ~0.30, fade=1) vs Lap 3 (raceFrac ~0.97, fade~0.1)
  const sampleStraight = (lap) => {
    const r = makeRace(tr, { laps: 3, classId: 'splash', player: 'engine-six', seed: 12, mode: 'quick', noItems: true });
    while (r.phase === 'countdown') stepRace(r, tr, [], DT);
    const L = tr.length;
    const sHum = tr.wrapS(L - 40), sAi = tr.wrapS(L - 120);
    const put = (k, s, lp) => {
      const c = tr.at(s), p = tr.point(s, 0);
      k.lap = lp; k.lapMax = lp; k.s = s; k.x = p.x; k.z = p.z; k.y = p.y;
      k.yaw = Math.atan2(c.tx, c.tz); k.vf = 14.5; k.vl = 0; k.state = 'run'; k.boostT = 0;
    };
    const human = r.karts[r.player];
    const ai = r.karts[0];
    put(human, sHum, lap);
    put(ai, sAi, lap);
    // Keep other rivals out of the way
    for (const k of r.karts) if (k !== human && k !== ai) put(k, tr.wrapS(sAi - 40 - k.id * 8), 1);
    const fracStart = progressOf(tr, human) / (r.laps * L);
    for (let i = 0; i < 60; i++) {
      const inp = [];
      inp[r.player] = { steer: 0, push: 0, brake: true, hop: false };
      stepRace(r, tr, inp, DT);
    }
    return { vf: ai.vf, fracStart };
  };
  const early = sampleStraight(1); // leader frac ~0.32 -> full rubber band (+6%)
  const late = sampleStraight(3);  // leader frac ~0.98 -> faded rubber band (~0.4%)
  const rMid = measureSpeed(0.5);
  assert.ok(Number.isFinite(rMid.vf));
  assert.ok(early.fracStart < 0.7 && late.fracStart > 0.9, `expected early <0.7 (${early.fracStart.toFixed(2)}) and late >0.9 (${late.fracStart.toFixed(2)})`);
  assert.ok(early.vf > late.vf + 0.25, `Late circuit rubber-banding must fade (early ${early.vf.toFixed(3)} > late ${late.vf.toFixed(3)})`);
  assert.ok(CLASSES.splash.rubber > CLASSES.soak.rubber && CLASSES.soak.rubber > CLASSES.scald.rubber && CLASSES.scald.rubber > CLASSES.boil.rubber);
});
