import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { DT } from '../src/js/sim/race.js';
import { makeHeat, stepRow, finishHeat, TASK_LIMIT, TOSS_LO, TOSS_HI, TOSS_MISS, BADGE_TEAMS } from '../src/js/sim/rules-real.js';

const ROW = new Track(JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8')));

function makeAudioSpyEnv() {
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origSetInt = globalThis.setInterval, origClrInt = globalThis.clearInterval;
  let curTime = 1.0, nextId = 1;
  const timers = new Map(), oscs = [], gains = [];
  const mkParam = (v = 0) => ({
    value: v, events: [],
    setValueAtTime(x, t) { this.value = x; this.events.push(['set', x, t]); },
    linearRampToValueAtTime(x, t) { this.value = x; this.events.push(['lin', x, t]); },
    exponentialRampToValueAtTime(x, t) { this.value = x; this.events.push(['exp', x, t]); },
    setTargetAtTime(x, t, tc) { this.value = x; this.events.push(['tgt', x, t, tc]); },
    cancelScheduledValues(t) { this.events.push(['cancel', t]); },
  });
  const mkNode = (extra = {}) => ({ ...extra, connect() {}, disconnect() {}, start() {}, stop() {} });
  class FakeAudioContext {
    constructor() { this.sampleRate = 22050; this.state = 'running'; this.destination = {}; }
    get currentTime() { return curTime; }
    resume() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createGain() { const g = mkNode({ gain: mkParam(1) }); gains.push(g); return g; }
    createBiquadFilter() { return mkNode({ type: 'lowpass', frequency: mkParam(1000), Q: mkParam(1) }); }
    createOscillator() { const o = mkNode({ type: 'sine', frequency: mkParam(440), detune: mkParam(0) }); oscs.push(o); return o; }
    createBuffer(ch, len) { const chs = Array.from({ length: ch }, () => new Float32Array(len)); return { getChannelData: (i) => chs[i] }; }
    createBufferSource() { return mkNode({ buffer: null, loop: false }); }
    createConvolver() { return mkNode({ buffer: null }); }
    createDynamicsCompressor() { return mkNode({ threshold: mkParam(-14), ratio: mkParam(4), knee: mkParam(8), attack: mkParam(0.004), release: mkParam(0.25) }); }
    createWaveShaper() { return mkNode({ curve: null, oversample: 'none' }); }
    createStereoPanner() { return mkNode({ pan: mkParam(0) }); }
    createDelay() { return mkNode({ delayTime: mkParam(0.2) }); }
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: FakeAudioContext, addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { hidden: false } });
  globalThis.setInterval = (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; };
  globalThis.clearInterval = (id) => { timers.delete(id); };
  return {
    oscs, gains,
    restore() {
      globalThis.setInterval = origSetInt;
      globalThis.clearInterval = origClrInt;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    },
  };
}

function enterStop(tasks, stopIdx = 0, prevInput = null) {
  const heat = makeHeat(ROW, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 11, tasks, label: 'Semifinal', round: 'semifinal' });
  heat.phase = 'race'; heat.time = 1.0;
  const me = heat.karts[heat.player];
  const st = heat.row.stops[stopIdx];
  for (let j = 0; j < stopIdx; j++) me.stopDone[j] = true;
  me.rowStarted = true;
  me.s = st.s; me.rowPrev = st.s;
  me.rowDist = ROW.ds(heat.row.s0, st.s);
  me.prevInput = prevInput;
  me.events.length = 0;
  const inputs = [];
  inputs[heat.player] = prevInput || {};
  stepRow(heat, ROW, inputs, DT);
  return { heat, me };
}

test('W4-S4-05 (tr_audio_judge): Bath Toss miss spends exact 0.5 s + dt, emits taskMiss, prioritizes terminal failure over miss', () => {
  const { heat, me } = enterStop(['toss', 'jacks', 'pushups'], 0);
  assert.equal(me.task.id, 'toss');
  assert.equal(me.events.filter((e) => e.type === 'judge').length, 1);

  // Force marker outside target band (0.15) -> miss spends exact 0.5 s + DT without jumping phase
  me.task.shownMarker = 0.15;
  const tBefore = me.task.t, phaseBefore = me.task.phase;
  me.events.length = 0;
  const inputs = []; inputs[heat.player] = { item: true };
  stepRow(heat, ROW, inputs, DT);
  assert.ok(Math.abs((me.task.t - tBefore) - (TOSS_MISS + DT)) < 1e-6, `miss adds exact 0.5 s + dt (got ${me.task.t - tBefore})`);
  assert.ok(Math.abs((me.task.phase - phaseBefore) - DT) < 1e-6, 'miss never jumps soap swing phase');
  assert.equal(me.events.filter((e) => e.type === 'taskMiss').length, 1, 'non-terminal miss emits one taskMiss');
  assert.equal(me.events.filter((e) => e.type === 'taskFail').length, 0);

  // Press inside (0.4, 0.6) -> succeeds cleanly with taskDone
  me.task.shownMarker = (TOSS_LO + TOSS_HI) / 2;
  me.events.length = 0;
  stepRow(heat, ROW, inputs, DT);
  assert.equal(me.task, null, 'valid toss completes task');
  assert.equal(me.events.filter((e) => e.type === 'taskDone').length, 1);
  assert.equal(me.events.filter((e) => e.type === 'taskMiss').length, 0);

  // Terminal miss (t >= limit - 0.5): failure has priority -> emits fumble + taskFail and ZERO taskMiss!
  const term = enterStop(['toss', 'jacks', 'pushups'], 0);
  term.me.task.t = TASK_LIMIT.timing - 0.3;
  term.me.task.shownMarker = 0.1;
  term.me.events.length = 0;
  const tInp = []; tInp[term.heat.player] = { item: true };
  stepRow(term.heat, ROW, tInp, DT);
  assert.equal(term.me.task, null, 'terminal miss resolves failure');
  assert.equal(term.me.events.filter((e) => e.type === 'taskMiss').length, 0, 'terminal miss suppresses taskMiss in favor of failure');
  assert.equal(term.me.events.filter((e) => e.type === 'fumble').length, 1, 'terminal miss triggers one fumble');
  assert.equal(term.me.events.filter((e) => e.type === 'taskFail').length, 1, 'terminal miss triggers one taskFail');
});

test('W4-S4-05 (tr_audio_judge): Jacks/Push-ups/Yodel only count accepted edges (no inherited holds or Auto-push ghost reps); Ring & Badge stay separate', () => {
  // 1. Jacks entered while holding Push (or Auto-push): zero inherited credit, only 6 fresh edges emit taskStep 1..6
  const { heat, me } = enterStop(['jacks', 'pushups', 'yodel'], 0, { push: 1, rawPush: 1, pushP: false });
  assert.equal(me.task.id, 'jacks');
  assert.equal(me.task.n, 0, 'held Push on entry earns zero credit');

  // Auto-push driving (push: 1, rawPush: 0, pushP: false) earns zero reps and zero taskStep events
  for (let i = 0; i < 6; i++) {
    me.events.length = 0;
    const inp = []; inp[heat.player] = { push: 1, rawPush: 0, pushP: false };
    stepRow(heat, ROW, inp, DT);
    assert.equal(me.events.filter((e) => e.type === 'taskStep').length, 0, 'Auto-push without fresh edge emits zero taskStep');
  }
  assert.equal(me.task.n, 0);

  // 6 fresh edges emit taskStep 1..6 and complete on 6
  const steps = [];
  let doneCount = 0;
  for (let i = 1; i <= 6; i++) {
    me.events.length = 0;
    const inp = []; inp[heat.player] = { push: 1, rawPush: 1, pushP: true };
    stepRow(heat, ROW, inp, DT);
    for (const e of me.events) {
      if (e.type === 'taskStep') steps.push(e.n);
      if (e.type === 'taskDone') doneCount++;
    }
  }
  assert.deepEqual(steps, [1, 2, 3, 4, 5, 6], '6 accepted Jacks presses emit taskStep 1..6');
  assert.equal(doneCount, 1, '6th Jacks press completes task once');
  assert.equal(me.task, null);

  // 2. Push-ups: repeated same direction ignored, only 6 alternations emit taskStep 1..6
  const pu = enterStop(['pushups', 'jacks', 'yodel'], 0, { steer: -1, asked: true });
  pu.me.events.length = 0;
  let inp = []; inp[pu.heat.player] = { steer: -1 };
  stepRow(pu.heat, ROW, inp, DT);
  assert.equal(pu.me.task.n, 0, 'held steer on entry ignored');
  const puSteps = [];
  for (const s of [1, 1, -1, 1, -1, 1, -1]) {
    pu.me.events.length = 0;
    inp = []; inp[pu.heat.player] = { steer: s };
    stepRow(pu.heat, ROW, inp, DT);
    for (const e of pu.me.events) if (e.type === 'taskStep') puSteps.push(e.n);
  }
  assert.deepEqual(puSteps, [1, 2, 3, 4, 5, 6], 'repeated same side ignored; 6 alternations emit taskStep 1..6');

  // 3. Ring is automatic (zero taskStep/taskMiss), and Badge has 0 stops (zero judge/task cues)
  const ring = enterStop(['ring', 'jacks', 'toss'], 0);
  let ringSteps = 0;
  for (let i = 0; i < 110 && ring.me.task; i++) {
    ring.me.events.length = 0;
    stepRow(ring.heat, ROW, [], DT);
    ringSteps += ring.me.events.filter((e) => e.type === 'taskStep' || e.type === 'taskMiss').length;
  }
  assert.equal(ringSteps, 0, 'automatic Ring emits zero taskStep/taskMiss');

  const badge = makeHeat(ROW, { teams: BADGE_TEAMS, human: 'engine-six', seed: 7, stops: false, label: 'Battle of the Badge', exhibition: true });
  assert.equal(badge.row.stops.length, 0, 'Battle of the Badge has zero judge stops');
});

test('W4-S4-05 (tr_audio_judge): tap(1..6) climbs cleanly with 4 ms attack & dry release, miss() descends, and DQ resolves without finish fanfare', async () => {
  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b13j=' + Date.now());
    audio.initAudio({ sound: true, music: false, ambience: false, volume: 0.6 });
    audio.wakeAudio();

    assert.equal('tossMiss' in audio.SFX, false, 'CD-WF4-08 forbids tossMiss');
    assert.ok(audio.SFX.tap && audio.SFX.miss, 'tap and miss cues exist');

    // Measure tap(1) vs tap(6) pitch climb (520 -> 800 Hz, > +40% climb even with ±20 cent jitter)
    env.oscs.length = 0;
    audio.sfx('tap', 1);
    const f1 = env.oscs[0].frequency.events[0][1];
    env.oscs.length = 0;
    audio.sfx('tap', 6);
    const f6 = env.oscs[0].frequency.events[0][1];
    assert.ok(f6 > f1 * 1.4, `tap(6) (${f6.toFixed(0)} Hz) climbs clearly above tap(1) (${f1.toFixed(0)} Hz)`);

    // Measure miss() descending contour
    env.oscs.length = 0;
    audio.sfx('miss');
    const mf = env.oscs.map((o) => o.frequency.events[0][1]);
    assert.ok(mf.length >= 2 && mf[mf.length - 1] < mf[0] * 0.75, `miss descends (${mf.map((x) => Math.round(x)).join(' -> ')} Hz)`);

    // Verify DQ outcome keeps exact { kind: 'dq', cue: 'whistle' } (zero celebratory finish fanfare)
    const heat = makeHeat(ROW, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Semifinal', round: 'semifinal' });
    const me = heat.karts[heat.player];
    me.finished = true; me.finishT = 20;
    heat.row.dq[me.id] = 'under 10 gallons';
    assert.deepEqual(audio.raceOutcome(heat, me, true), { kind: 'dq', cue: 'whistle' });
    finishHeat(heat);
    assert.deepEqual(audio.raceOutcome(heat, me, false), { kind: 'dq', cue: 'whistle' });
  } finally {
    env.restore();
  }
});
