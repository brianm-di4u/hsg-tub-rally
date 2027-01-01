// W4-B03 (W4-S5-08 / sonic-spill-cadence, tr_motion_spill_cadence, tr_audio_spill):
// Node verification of elapsed-time spill cadence, 0.52 s hit impact cooldown (isolated from
// centered rival hits), pause/resume zero-backlog hold & recovery reset, 4-attendant planted-phase
// clustered footstep taps (including fumble circle at v -> 0 and Rules of the Row Ring Around the
// Tub orbit), suppression in air / non-ring judge / holds / rescue / out / finished, bounded
// long-frame taps, 3x rapid Triple Jet fade, and simulation/RNG determinism across 30/60/120 Hz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { fumble } from '../src/js/sim/kart.js';
import { jolt } from '../src/js/sim/water.js';

const TRACK = new Track(JSON.parse(readFileSync(new URL('../data/tracks/park-avenue.json', import.meta.url))));
const PLANT_OFF = Math.PI / 2 + Math.asin(0.3);
const pIdx = (rp, i) => Math.floor((rp * 2 + i * 1.7 - PLANT_OFF) / Math.PI);

function makeAudioSpyEnv() {
  const activeTimers = new Map();
  let nextTimerId = 1;
  const origSetInt = globalThis.setInterval;
  const origClrInt = globalThis.clearInterval;
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');

  let curTime = 1.0;
  const nodes = { osc: [], src: [], gain: [], filter: [], panner: [], convolver: [] };
  const doc = { hidden: false };
  const mkParam = (v = 0) => ({
    value: v,
    events: [],
    setValueAtTime(x, t) { this.value = x; this.events.push(['set', x, t]); },
    linearRampToValueAtTime(x, t) { this.value = x; this.events.push(['lin', x, t]); },
    exponentialRampToValueAtTime(x, t) { this.value = x; this.events.push(['exp', x, t]); },
    setTargetAtTime(x, t, tc) { this.value = x; this.events.push(['tgt', x, t, tc]); },
    cancelScheduledValues(t) { this.events.push(['cancel', t]); },
  });
  const mkNode = (kind, extra = {}) => {
    const n = {
      kind,
      ...extra,
      connected: [],
      connect(dst) { this.connected.push(dst); return dst; },
      disconnect() {},
      start(t = 0) { this.startedAt = t; },
      stop(t = 0) { this.stoppedAt = t; },
    };
    if (nodes[kind]) nodes[kind].push(n);
    return n;
  };

  class FakeAudioContext {
    constructor() { this.sampleRate = 22050; this.state = 'running'; this.destination = { kind: 'dest' }; }
    get currentTime() { return curTime; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createGain() { return mkNode('gain', { gain: mkParam(1) }); }
    createBiquadFilter() { return mkNode('filter', { type: 'lowpass', frequency: mkParam(1000), Q: mkParam(1) }); }
    createOscillator() { return mkNode('osc', { type: 'sine', frequency: mkParam(440), detune: mkParam(0) }); }
    createBuffer(ch, len) { const chs = Array.from({ length: ch }, () => new Float32Array(len)); return { getChannelData: (i) => chs[i] }; }
    createBufferSource() { return mkNode('src', { buffer: null, loop: false }); }
    createConvolver() { return mkNode('convolver', { buffer: null }); }
    createDynamicsCompressor() { return mkNode('comp', { threshold: mkParam(-14), ratio: mkParam(4), knee: mkParam(8), attack: mkParam(0.004), release: mkParam(0.25) }); }
    createWaveShaper() { return mkNode('shaper', { curve: null, oversample: 'none' }); }
    createStereoPanner() { return mkNode('panner', { pan: mkParam(0) }); }
    createDelay() { return mkNode('delay', { delayTime: mkParam(0.2) }); }
  }

  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: FakeAudioContext, addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  globalThis.setInterval = (fn, ms) => { const id = nextTimerId++; activeTimers.set(id, { fn, ms }); return id; };
  globalThis.clearInterval = (id) => { activeTimers.delete(id); };

  return {
    nodes,
    doc,
    get now() { return curTime; },
    advance(dt) { curTime += dt; },
    restore() {
      globalThis.setInterval = origSetInt;
      globalThis.clearInterval = origClrInt;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    },
  };
}

test('W4-S5-08 (sonic-spill-cadence): seeded corner, long spill, hit, stopped circle, mid-circle pause, long frame, and air hold match across 30/60/120 Hz without changing sim RNG', async () => {
  const runScenario = async ({ fps, longFrameAt = -1, sound = true }) => {
    const env = makeAudioSpyEnv();
    try {
      const audio = await import(`../src/js/ui/audio.js?w4s508a=${fps}_${longFrameAt}_${sound}_${Date.now()}_${Math.random()}`);
      audio.initAudio({ sound, music: false, ambience: false, volume: 0.6 });
      audio.wakeAudio();

      const r = makeRace(TRACK, { mode: 'quick', classId: 'soak', seed: 19, player: 'gator-gang' });
      r.phase = 'race';
      r.time = 0;
      const me = r.karts[r.player];
      // Prime audio loop cleanly at t = 0 before sim starts
      audio.tubLoop(me, 0, false);

      const splashTimes = [];
      const hitTimes = [];
      let circleSlowFeet = 0;
      let pauseFeet = 0;
      let pauseSpills = 0;
      let resumeBacklogFeet = 0;
      let resumeBacklogSpills = 0;
      let airFeet = 0;
      let airSpills = 0;
      let longFrameFeet = 0;
      let maxFeetPerCall = 0;
      let maxStaggerObserved = 0;
      let simT = 0;
      let hitAtSimT = -1;

      const callAudio = (dt, active, tag = '') => {
        const prevFeet = audio.audioState().tub.feet;
        const prevSpills = audio.audioState().tub.spills;
        const prevSrcN = env.nodes.src.length;
        env.advance(dt);
        audio.tubLoop(me, dt, active);
        const st = audio.audioState().tub;
        const df = st.feet - prevFeet;
        const ds = st.spills - prevSpills;
        if (df > maxFeetPerCall) maxFeetPerCall = df;
        if (df === 2) {
          // Foot taps are 1 buffer source each; if a splash also fired, take the first 2 srcs created by foot taps
          const newSrcs = env.nodes.src.slice(prevSrcN);
          const tapStarts = newSrcs.slice(0, 2).map((s) => s.startedAt);
          if (tapStarts.length === 2) maxStaggerObserved = Math.max(maxStaggerObserved, +(tapStarts[1] - tapStarts[0]).toFixed(4));
        }
        if (ds > 0) for (let j = 0; j < ds; j++) splashTimes.push(+simT.toFixed(4));
        if (tag === 'pause') { pauseFeet += df; pauseSpills += ds; }
        if (tag === 'resume0') { resumeBacklogFeet += df; resumeBacklogSpills += ds; }
        if (tag === 'long') longFrameFeet = df;
        if (active && me.state === 'circle' && Math.abs(me.vf) < 0.8) circleSlowFeet += df;
        if (active && me.air) { airFeet += df; airSpills += ds; }
        return { df, ds };
      };

      const stepOne = (tick) => {
        const inputs = [];
        // Phase A/B (0..107): accelerate + hard cornering weave with sustained slosh/spill
        let inp = { push: 1, steer: 0, brake: false, hop: false, item: false };
        if (tick >= 18 && tick < 108) {
          inp.steer = (Math.floor((tick - 18) / 18) % 2 === 0) ? 1 : -1;
        }
        inputs[r.player] = inp;
        // Inject deterministic corner slosh during the sustained spill window (ticks 24..107)
        if (tick >= 24 && tick < 108 && tick % 6 === 0) jolt(me.water, 0.35, 0.35, 0.8);
        stepRace(r, TRACK, inputs, DT);
        simT += DT;

        // Phase C (tick 108 = 1.80 s): real fumble hit -> sfx('hit') + circle state (v decays -> 0 while runPhase += 9*dt)
        if (tick === 108) {
          const ok = fumble(me, r.rng.items, 3);
          assert.equal(ok, true, 'fumble succeeds at tick 108');
          audio.sfx('hit');
          hitAtSimT = +simT.toFixed(4);
          hitTimes.push(hitAtSimT);
        }
        // Keep spillFx elevated right after hit (ticks 108..140) to prove 0.52 s hit cooldown suppresses immediate duplicate splash
        if (tick >= 108 && tick < 140) me.water.spillFx = 0.85;

        // Phase E (tick 204 = 3.40 s): clean airborne hop interval (lasts ~24 ticks = 0.40 s at G=22, vy=4.4)
        if (tick === 204) {
          me.air = true;
          me.vy = 4.4;
          me.y += 0.08;
        }
      };

      const TOTAL = 300; // 5.00 s of fixed 60 Hz sim
      let tick = 0;
      let pausedOnce = false;
      while (tick < TOTAL) {
        // Mid-circle pause at tick 144 (2.40 s, while me.state === 'circle' and me.vf ~ 0)
        if (!pausedOnce && tick === 144) {
          pausedOnce = true;
          assert.equal(me.state, 'circle', 'kart is in circle at mid-circle pause');
          assert.ok(Math.abs(me.vf) < 0.8, `kart slowed below 0.8 m/s in circle (vf=${me.vf.toFixed(3)})`);
          audio.setMuffle(true);
          for (let p = 0; p < 12; p++) callAudio(0.1, false, 'pause');
          audio.setMuffle(false);
          // First active frame on resume (0 sim delta, like main.js A.last = 0)
          callAudio(0, true, 'resume0');
        }

        if (longFrameAt >= 0 && tick === longFrameAt) {
          // One 0.20 s long frame (12 sim ticks before 1 render update)
          for (let j = 0; j < 12; j++) { stepOne(tick); tick++; }
          callAudio(12 * DT, true, 'long');
        } else if (fps === 30) {
          for (let j = 0; j < 2 && tick < TOTAL; j++) { stepOne(tick); tick++; }
          callAudio(2 * DT, true);
        } else if (fps === 60) {
          stepOne(tick); tick++;
          callAudio(DT, true);
        } else if (fps === 120) {
          // Half-frame before tick, half-frame after tick (matches main.js fixed 60 Hz accumulator at 120 Hz)
          callAudio(DT / 2, true);
          stepOne(tick); tick++;
          callAudio(DT / 2, true);
        }
      }

      const st = audio.audioState();
      return {
        sim: {
          x: +me.x.toFixed(6),
          z: +me.z.toFixed(6),
          vf: +me.vf.toFixed(6),
          gal: +me.water.gal.toFixed(6),
          runPhase: +me.runPhase.toFixed(6),
          state: me.state,
          rngItems: r.rng.items.next(),
          rngRace: r.rng.race.next(),
        },
        feet: st.tub.feet,
        spills: st.tub.spills,
        splashTimes,
        hitTimes,
        hitAtSimT,
        circleSlowFeet,
        pauseFeet,
        pauseSpills,
        resumeBacklogFeet,
        resumeBacklogSpills,
        airFeet,
        airSpills,
        longFrameFeet,
        maxFeetPerCall,
        maxStaggerObserved,
      };
    } finally {
      env.restore();
    }
  };

  const r30 = await runScenario({ fps: 30 });
  const r60 = await runScenario({ fps: 60 });
  const r120 = await runScenario({ fps: 120 });
  const rLong = await runScenario({ fps: 60, longFrameAt: 48 }); // 0.20 s long frame right inside the sustained spill + fast run!
  const rSilent = await runScenario({ fps: 60, sound: false });

  // 1. Simulation and RNG outcomes are bit-identical across 30/60/120 Hz, long frame, and Sound Off
  assert.deepEqual(r30.sim, r60.sim, '30 Hz sim & RNG identical to 60 Hz');
  assert.deepEqual(r120.sim, r60.sim, '120 Hz sim & RNG identical to 60 Hz');
  assert.deepEqual(rLong.sim, r60.sim, 'long-frame sim & RNG identical to 60 Hz');
  assert.deepEqual(rSilent.sim, r60.sim, 'Sound Off sim & RNG identical to Sound On');

  // 2. Incidental spill splash count matches across 30, 60, 120 Hz AND with the 0.20 s long frame
  assert.ok(r60.spills >= 3 && r60.spills <= 6, `sustained spill episode emits bounded splashes (${r60.spills})`);
  assert.equal(r30.spills, r60.spills, `30 Hz (${r30.spills}) == 60 Hz (${r60.spills}) spills`);
  assert.equal(r120.spills, r60.spills, `120 Hz (${r120.spills}) == 60 Hz (${r60.spills}) spills`);
  assert.equal(rLong.spills, r60.spills, `0.20 s long frame (${rLong.spills}) == 60 Hz (${r60.spills}) spills`);
  for (let i = 0; i < r60.splashTimes.length; i++) {
    assert.ok(Math.abs(r30.splashTimes[i] - r60.splashTimes[i]) <= 0.04, `splash #${i} 30Hz vs 60Hz aligned (${r30.splashTimes[i]} vs ${r60.splashTimes[i]})`);
    assert.ok(Math.abs(r120.splashTimes[i] - r60.splashTimes[i]) <= 0.03, `splash #${i} 120Hz vs 60Hz aligned (${r120.splashTimes[i]} vs ${r60.splashTimes[i]})`);
    if (r60.splashTimes[i] >= 1.0) {
      assert.ok(Math.abs(rLong.splashTimes[i] - r60.splashTimes[i]) <= 0.04, `splash #${i} post-long-frame aligned with 60Hz (${rLong.splashTimes[i]} vs ${r60.splashTimes[i]})`);
    }
  }

  // 3. No immediate duplicate incidental splash follows hit() during its 0.52 s envelope
  for (const [label, res] of [['30Hz', r30], ['60Hz', r60], ['120Hz', r120], ['long', rLong]]) {
    assert.equal(res.hitTimes.length, 1, `${label}: real hit logged distinctly`);
    const dupAfterHit = res.splashTimes.filter((t) => t >= res.hitAtSimT && t < res.hitAtSimT + 0.50);
    assert.equal(dupAfterHit.length, 0, `${label}: zero duplicate incidental splash inside 0.50 s after hit (got ${dupAfterHit})`);
    // And after 0.52 s while spillFx is still > 0.25 (at t = 1.80 + 0.52 = 2.32 s), spill resumes cleanly
    const postCd = res.splashTimes.filter((t) => t >= res.hitAtSimT + 0.50 && t <= 2.45);
    assert.equal(postCd.length, 1, `${label}: exactly 1 post-cooldown spill splash before mid-circle pause (got ${postCd})`);
  }

  // 4. Footsteps match 4-attendant planted phases across 30/60/120 Hz, continue in stopped circle, halt in air & pause, and bound long frames
  assert.ok(r60.feet >= 25, `grounded run + circle emits multi-attendant planted taps (${r60.feet})`);
  assert.ok(Math.abs(r30.feet - r60.feet) <= 1, `30 Hz (${r30.feet}) matches 60 Hz (${r60.feet}) footstep count`);
  assert.ok(Math.abs(r120.feet - r60.feet) <= 1, `120 Hz (${r120.feet}) matches 60 Hz (${r60.feet}) footstep count`);
  assert.ok(r30.circleSlowFeet >= 6 && r60.circleSlowFeet >= 6 && r120.circleSlowFeet >= 6,
    `attendants keep stepping while circling at v < 0.8 (30=${r30.circleSlowFeet}, 60=${r60.circleSlowFeet}, 120=${r120.circleSlowFeet})`);
  for (const [label, res] of [['30Hz', r30], ['60Hz', r60], ['120Hz', r120], ['long', rLong]]) {
    assert.equal(res.pauseFeet, 0, `${label}: zero footsteps during mid-circle pause`);
    assert.equal(res.pauseSpills, 0, `${label}: zero spills during mid-circle pause`);
    assert.equal(res.resumeBacklogFeet, 0, `${label}: zero replayed footsteps on resume`);
    assert.equal(res.resumeBacklogSpills, 0, `${label}: zero catch-up spills on resume`);
    assert.equal(res.airFeet, 0, `${label}: zero footsteps while airborne`);
    assert.equal(res.airSpills, 0, `${label}: zero spills while airborne`);
    assert.ok(res.maxFeetPerCall <= 2, `${label}: bounded <= 2 clustered taps per update (got ${res.maxFeetPerCall})`);
  }
  assert.ok(rLong.longFrameFeet >= 1 && rLong.longFrameFeet <= 2, `0.20 s long frame caps foot taps at <= 2 instead of replaying missed strides (${rLong.longFrameFeet})`);
  assert.ok(rLong.feet < r60.feet, `0.20 s long frame drops skipped strides rather than replaying them (${rLong.feet} < ${r60.feet})`);
  assert.ok(r30.maxStaggerObserved >= 0.014 && r30.maxStaggerObserved <= 0.016, `clustered second tap staggered by 15 ms (${r30.maxStaggerObserved})`);
});

test('W4-S5-08 (tr_motion_spill_cadence & tr_audio_spill): mid-spill pause has zero resume backlog, recovery resets onset, rival hit does not mask player spill, and 3x rapid Jet stay distinct', async () => {
  const runSplitSpill = async (fps) => {
    const env = makeAudioSpyEnv();
    try {
      const audio = await import(`../src/js/ui/audio.js?w4s508b=${fps}_${Date.now()}_${Math.random()}`);
      audio.initAudio({ sound: true, music: false, ambience: false, volume: 0.6 });
      audio.wakeAudio();
      audio.setListener(1, 0);

      const me = { id: 0, x: 0, z: 0, yaw: 0, vf: 14, state: 'run', air: false, drift: 0, charge: 0, boostT: 0, hoseT: 0, runPhase: 0, water: { gal: 32, cap: 42, spillFx: 0.7 } };
      audio.tubLoop(me, 0, false);

      const dt = 1 / fps;
      let activeT = 0;
      const splashes = [];
      const stepActive = (secs, spillFx) => {
        me.water.spillFx = spillFx;
        const n = Math.round(secs * fps);
        for (let i = 0; i < n; i++) {
          const prev = audio.audioState().tub.spills;
          env.advance(dt);
          activeT += dt;
          me.runPhase += dt * (2.2 + me.vf * 0.45);
          audio.tubLoop(me, dt, true);
          const ds = audio.audioState().tub.spills - prev;
          for (let j = 0; j < ds; j++) splashes.push(+activeT.toFixed(4));
        }
      };

      // Spill episode 1 part A: 0.50 s active -> splashes at ~0.02 s and ~0.44 s (next due ~0.86 s)
      stepActive(0.50, 0.7);
      const beforePause = splashes.length;

      // Mid-spill Pause for 2.00 s (real clock advances 2.0 s, active sim frozen)
      audio.setMuffle(true);
      for (let i = 0; i < 20; i++) { env.advance(0.1); audio.tubLoop(me, 0, false); }
      assert.equal(audio.audioState().tub.spills, beforePause, `${fps}Hz: zero spills while paused`);

      // Resume while spillFx is still 0.7 -> MUST NOT fire catch-up splash on resume!
      audio.setMuffle(false);
      env.advance(dt);
      activeT += dt;
      me.runPhase += dt * (2.2 + me.vf * 0.45);
      audio.tubLoop(me, dt, true);
      assert.equal(audio.audioState().tub.spills, beforePause, `${fps}Hz: zero catch-up splash on resume (spillT preserved across pause)`);

      // Spill episode 1 part B: remaining 0.50 s active
      stepActive(0.50, 0.7);
      const ep1Count = splashes.length;

      // Recovery window: 0.60 s with spillFx <= 0.25 (resets spillT cleanly to 0)
      stepActive(0.60, 0.05);
      assert.equal(splashes.length, ep1Count, `${fps}Hz: zero splashes during recovery`);

      // Centered rival fumble hit (pan = 0, dist = 6 m) MUST NOT set player's hitCd
      const rival = { id: 2, x: 0, z: 6, yaw: 0, vf: 12 };
      audio.rivalEvent(me, rival, { type: 'fumble' }, activeT);

      // Separate spill episode 2: 0.90 s active -> immediate clean onset on first tick despite centered rival hit!
      const ep2StartT = activeT;
      stepActive(0.90, 0.75);
      const ep2Splashes = splashes.slice(ep1Count).map((t) => +(t - ep2StartT).toFixed(4));

      // Three rapid Triple Jet uses (50 ms apart) stay distinct and fade overlapping tails smoothly
      const cuesBeforeJet = audio.audioState().cueN;
      audio.sfx('steam');
      const g1 = env.nodes.gain.slice();
      env.advance(0.05);
      audio.sfx('steam');
      const faded1 = g1.some((g) => g.gain.events.some((e) => e[0] === 'cancel') && g.gain.events.some((e) => e[0] === 'tgt' && e[1] === 1e-4));
      const g2 = env.nodes.gain.slice();
      env.advance(0.05);
      audio.sfx('steam');
      const faded2 = g2.some((g) => g.gain.events.some((e) => e[0] === 'cancel') && g.gain.events.some((e) => e[0] === 'tgt' && e[1] === 1e-4));
      const jetCues = audio.audioState().cueN - cuesBeforeJet;
      const last3 = audio.audioState().cues.slice(-3);

      return { ep1Count, ep2Splashes, splashes, faded1, faded2, jetCues, last3 };
    } finally {
      env.restore();
    }
  };

  const s30 = await runSplitSpill(30);
  const s60 = await runSplitSpill(60);
  const s120 = await runSplitSpill(120);

  assert.equal(s30.ep1Count, s60.ep1Count, `episode 1 split by pause: 30Hz (${s30.ep1Count}) == 60Hz (${s60.ep1Count})`);
  assert.equal(s120.ep1Count, s60.ep1Count, `episode 1 split by pause: 120Hz (${s120.ep1Count}) == 60Hz (${s60.ep1Count})`);
  assert.equal(s30.ep2Splashes.length, s60.ep2Splashes.length, `episode 2 after recovery: 30Hz == 60Hz`);
  assert.equal(s120.ep2Splashes.length, s60.ep2Splashes.length, `episode 2 after recovery: 120Hz == 60Hz`);
  assert.ok(s60.ep2Splashes[0] <= 0.04, `episode 2 gets clean onset after recovery despite centered rival hit (first at +${s60.ep2Splashes[0]}s)`);
  for (const [label, r] of [['30Hz', s30], ['60Hz', s60], ['120Hz', s120]]) {
    assert.equal(r.jetCues, 3, `${label}: all 3 rapid Jet uses logged distinctly`);
    assert.deepEqual(r.last3, ['steam', 'steam', 'steam'], `${label}: last 3 cues are steam`);
    assert.equal(r.faded1, true, `${label}: 2nd Jet smoothly fades 1st tail`);
    assert.equal(r.faded2, true, `${label}: 3rd Jet smoothly fades 2nd tail`);
  }
});

test('W4-S5-08: 4-attendant planted phases match karts3d.js (including Ring Around the Tub orbit) and suppress in non-ring judge, stopped run, rescue, out, finished, and holds', async () => {
  // 1. Exact planted-phase alignment check for grounded run & Rules of the Row 'ring' orbit across 30/60/120 Hz
  const runRingAt = async (fps) => {
    const env = makeAudioSpyEnv();
    try {
      const audio = await import(`../src/js/ui/audio.js?w4s508c=${fps}_${Date.now()}_${Math.random()}`);
      audio.initAudio({ sound: true, music: false, ambience: false, volume: 0.6 });
      audio.wakeAudio();
      const k = { id: 0, vf: 10, state: 'run', air: false, drift: 0, charge: 0, boostT: 0, hoseT: 0, runPhase: 1.0, water: { gal: 30, cap: 42, spillFx: 0 }, task: null };
      // Active run frame primes fPh before entering Ring Around the Tub
      audio.tubLoop(k, 1 / fps, true);
      const startFeet = audio.audioState().tub.feet;

      // Transition into Ring Around the Tub (vf drops -> 0, task.t advances 0 -> 1.6 s, rp = task.t * 9)
      k.state = 'judge';
      k.vf = 0;
      k.task = { id: 'ring', t: 0 };
      const dt = 1 / fps;
      const steps = Math.round(1.6 * fps);
      let expectedCrossings = 0;
      let prevIdx = [0, 1, 2, 3].map((i) => pIdx(0, i));
      for (let s = 0; s < steps; s++) {
        k.task.t += dt;
        const rp = k.task.t * 9;
        let frameHits = 0;
        for (let i = 0; i < 4; i++) {
          const p = pIdx(rp, i);
          if (p > prevIdx[i]) { prevIdx[i] = p; if (frameHits < 2) expectedCrossings++; frameHits++; }
        }
        env.advance(dt);
        audio.tubLoop(k, dt, true);
      }
      const ringFeet = audio.audioState().tub.feet - startFeet;
      return { ringFeet, expectedCrossings };
    } finally {
      env.restore();
    }
  };

  const rg30 = await runRingAt(30);
  const rg60 = await runRingAt(60);
  const rg120 = await runRingAt(120);
  assert.equal(rg30.ringFeet, rg30.expectedCrossings, `30 Hz Ring taps (${rg30.ringFeet}) match exact 4-attendant |cos(rp*2+i*1.7)|>0.30 crossings (${rg30.expectedCrossings})`);
  assert.equal(rg60.ringFeet, rg60.expectedCrossings, `60 Hz Ring taps (${rg60.ringFeet}) match exact 4-attendant crossings (${rg60.expectedCrossings})`);
  assert.equal(rg120.ringFeet, rg120.expectedCrossings, `120 Hz Ring taps (${rg120.ringFeet}) match exact 4-attendant crossings (${rg120.expectedCrossings})`);
  assert.equal(rg30.ringFeet, rg60.ringFeet, `Ring taps identical at 30 Hz (${rg30.ringFeet}) and 60 Hz (${rg60.ringFeet})`);
  assert.equal(rg60.ringFeet, rg120.ringFeet, `Ring taps identical at 60 Hz (${rg60.ringFeet}) and 120 Hz (${rg120.ringFeet})`);

  // 2. Suppression gates: non-ring judge, stopped run, rescue, out, finished, glLost, hostHold, hidden
  const env = makeAudioSpyEnv();
  try {
    const audio = await import(`../src/js/ui/audio.js?w4s508d=${Date.now()}`);
    audio.initAudio({ sound: true, music: false, ambience: false, volume: 0.6 });
    audio.wakeAudio();

    const checkSilent = (label, setup, teardown = () => {}) => {
      const k = { id: 0, vf: 15, state: 'run', air: false, out: false, finished: false, drift: 0, charge: 0, boostT: 0, hoseT: 0, runPhase: 0, water: { gal: 30, cap: 42, spillFx: 0.8 }, task: null };
      audio.tubLoop(k, DT, false);
      setup(k);
      const before = audio.audioState().tub;
      for (let i = 0; i < 40; i++) {
        k.runPhase += 0.25;
        if (k.task) k.task.t = (k.task.t || 0) + DT;
        env.advance(DT);
        audio.tubLoop(k, DT, true);
      }
      const after = audio.audioState().tub;
      teardown();
      assert.equal(after.feet - before.feet, 0, `${label}: zero footstep taps`);
      assert.equal(after.spills - before.spills, 0, `${label}: zero spill splashes`);
    };

    checkSilent('judge jacks', (k) => { k.state = 'judge'; k.task = { id: 'jacks', t: 0 }; });
    checkSilent('judge pushups', (k) => { k.state = 'judge'; k.task = { id: 'pushups', t: 0 }; });
    checkSilent('judge yodel', (k) => { k.state = 'judge'; k.task = { id: 'yodel', t: 0 }; });
    checkSilent('judge toss', (k) => { k.state = 'judge'; k.task = { id: 'toss', t: 0 }; });
    checkSilent('rescue state', (k) => { k.state = 'rescue'; });
    checkSilent('out (battle)', (k) => { k.out = true; });
    checkSilent('finished kart', (k) => { k.finished = true; });
    checkSilent('glLost hold', () => { audio.setAudioHold('gl', true); }, () => { audio.setAudioHold('gl', false); });
    checkSilent('hostHold', () => { audio.setAudioHold('host', true); }, () => { audio.setAudioHold('host', false); });
    checkSilent('hidden tab', () => { env.doc.hidden = true; audio.suspendAudio(); }, () => { env.doc.hidden = false; audio.resumeAudio(); });

    // Stopped run (vf = 0.4 <= 0.5) has zero footsteps
    const kSlow = { id: 0, vf: 0.4, state: 'run', air: false, out: false, finished: false, drift: 0, charge: 0, boostT: 0, hoseT: 0, runPhase: 0, water: { gal: 30, cap: 42, spillFx: 0 }, task: null };
    audio.tubLoop(kSlow, DT, false);
    const f0 = audio.audioState().tub.feet;
    for (let i = 0; i < 40; i++) { kSlow.runPhase += 0.25; env.advance(DT); audio.tubLoop(kSlow, DT, true); }
    assert.equal(audio.audioState().tub.feet - f0, 0, 'stopped/slow run (vf=0.4 <= 0.5): zero footstep taps');
  } finally {
    env.restore();
  }
});
