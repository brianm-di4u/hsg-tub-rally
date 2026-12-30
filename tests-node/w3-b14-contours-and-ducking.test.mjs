import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCORES } from '../src/js/ui/scores.js';
import { makeAudioKit } from '../src/js/ui/audiokit.js';

function makeAudioGraphSpy() {
  const activeTimers = new Map();
  let nextTimerId = 1;
  const origSetInt = globalThis.setInterval;
  const origClrInt = globalThis.clearInterval;
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');

  let curTime = 1.0;
  let seq = 0;
  const oscs = [];
  const noises = [];
  const filters = [];
  const gains = [];
  const panners = [];
  const convolvers = [];
  const doc = { hidden: false };

  const mkParam = (v = 0) => ({
    value: v,
    events: [],
    setValueAtTime(x, t) { this.value = x; this.events.push(['set', x, t]); },
    linearRampToValueAtTime(x, t) { this.value = x; this.events.push(['lin', x, t]); },
    exponentialRampToValueAtTime(x, t) { this.value = x; this.events.push(['exp', x, t]); },
    setTargetAtTime(x, t, tc) { this.value = x; this.events.push(['tgt', x, t, tc]); },
    cancelScheduledValues(t) {
      // Mirror WebAudio spec: discard future scheduled events >= t while recording the cancel call.
      this.events = this.events.filter((e) => e[0] === 'cancel' || (e[2] ?? -Infinity) < t - 1e-9);
      this.events.push(['cancel', t]);
    },
  });

  const mkNode = (kind, extra = {}) => ({
    kind,
    id: ++seq,
    ...extra,
    connected: [],
    connect(dst) { this.connected.push(dst); return dst; },
    disconnect() {},
    start(t = 0, off = 0) { this.startedAt = t; this.offset = off; },
    stop(t = 0) { this.stoppedAt = t; },
  });

  class FakeAudioContext {
    constructor() {
      this.sampleRate = 22050;
      this.state = 'running';
      this.destination = { kind: 'dest', id: 0, connected: [] };
    }
    get currentTime() { return curTime; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createGain() { const g = mkNode('gain', { gain: mkParam(1) }); gains.push(g); return g; }
    createBiquadFilter() { const f = mkNode('filter', { type: 'lowpass', frequency: mkParam(1000), Q: mkParam(1) }); filters.push(f); return f; }
    createOscillator() { const o = mkNode('osc', { type: 'sine', frequency: mkParam(440), detune: mkParam(0) }); oscs.push(o); return o; }
    createBuffer(ch, len) { const chs = Array.from({ length: ch }, () => new Float32Array(len)); return { getChannelData: (i) => chs[i] }; }
    createBufferSource() { const s = mkNode('buf', { buffer: null, loop: false }); noises.push(s); return s; }
    createConvolver() { const c = mkNode('conv', { buffer: null }); convolvers.push(c); return c; }
    createDynamicsCompressor() {
      return mkNode('comp', { threshold: mkParam(-14), ratio: mkParam(4), knee: mkParam(8), attack: mkParam(0.004), release: mkParam(0.25) });
    }
    createWaveShaper() { return mkNode('shaper', { curve: null, oversample: 'none' }); }
    createStereoPanner() { const p = mkNode('panner', { pan: mkParam(0) }); panners.push(p); return p; }
    createDelay() { return mkNode('delay', { delayTime: mkParam(0.2) }); }
  }

  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: FakeAudioContext, addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  globalThis.setInterval = (fn, ms) => { const id = nextTimerId++; activeTimers.set(id, { fn, ms }); return id; };
  globalThis.clearInterval = (id) => { activeTimers.delete(id); };

  function reaches(node, target, seen = new Set()) {
    if (!node || seen.has(node)) return false;
    if (node === target) return true;
    seen.add(node);
    return (node.connected || []).some((d) => reaches(d, target, seen));
  }

  return {
    oscs,
    noises,
    filters,
    gains,
    panners,
    convolvers,
    reaches,
    FakeAudioContext,
    now: () => curTime,
    setTime(t) { curTime = t; },
    advance(dt) { curTime = +(curTime + dt).toFixed(6); },
    clearLogs() { oscs.length = 0; noises.length = 0; filters.length = 0; gains.length = 0; panners.length = 0; },
    restore() {
      globalThis.setInterval = origSetInt;
      globalThis.clearInterval = origClrInt;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    },
  };
}

function captureCue(env, fn) {
  const o0 = env.oscs.length, n0 = env.noises.length, f0 = env.filters.length, g0 = env.gains.length, p0 = env.panners.length;
  fn();
  return {
    oscs: env.oscs.slice(o0),
    noises: env.noises.slice(n0),
    filters: env.filters.slice(f0),
    gains: env.gains.slice(g0),
    panners: env.panners.slice(p0),
  };
}

function firstFreq(osc) {
  const ev = osc.frequency.events.find((e) => e[0] === 'set');
  return ev ? ev[1] : osc.frequency.value;
}

function endFreq(osc) {
  const ev = osc.frequency.events.find((e) => e[0] === 'exp');
  return ev ? ev[1] : firstFreq(osc);
}

function envTiming(gainNode) {
  const sets = gainNode.gain.events.filter((e) => e[0] === 'set');
  const exps = gainNode.gain.events.filter((e) => e[0] === 'exp');
  if (!sets.length || exps.length < 2) return null;
  const t0 = sets[0][2], tAtk = exps[0][2], tEnd = exps[1][2];
  return { t0, atk: +(tAtk - t0).toFixed(4), dur: +(tEnd - t0).toFixed(4), peak: exps[0][1] };
}

test('W4-S4-06 / W4-S5-02 (tr_audio_contours & sonic-stud-controls): molded-stud UI family, refusal dead stop, rising accept vs falling Back, and urgent descending alert', async () => {
  const env = makeAudioGraphSpy();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b14a=' + Date.now());
    audio.initAudio({ sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1 });
    audio.wakeAudio();

    // CD-WF6-06: scores.js trims remain untouched
    assert.deepEqual(
      Object.fromEntries(Object.entries(SCORES).map(([k, v]) => [k, v.trim])),
      { rag: 0.62, grass: 0.6, swing: 0.5, march: 0.65, title: 0.62, results: 0.62 },
      'CD-WF6-06: scores.js music trims must remain unchanged',
    );
    // CD-WF4-08: zero forbidden cue names
    for (const bad of ['deny', 'bombPop', 'soapSlide', 'lowTen', 'tossMiss']) {
      assert.equal(audio.SFX[bad], undefined, `forbidden cue name ${bad} absent`);
    }

    const rev = env.convolvers[0];
    assert.ok(rev, 'convolver node created in audio bus');

    const uiSpecs = [
      ['menu', () => audio.sfx('menu')],
      ['tick', () => audio.sfx('tick')],
      ['refuse', () => audio.sfx('refuse')],
      ['confirm:accept', () => audio.sfx('confirm', false)],
      ['confirm:back', () => audio.sfx('confirm', true)],
    ];

    const captured = {};
    for (const [label, fire] of uiSpecs) {
      const cap = captureCue(env, fire);
      captured[label] = cap;
      assert.equal(cap.oscs.some((o) => o.type === 'square'), false, `${label} uses molded-stud bodies, never raw square waves`);
      assert.ok(cap.noises.length >= 1, `${label} includes filtered noise contact transient`);
      assert.ok(cap.oscs.some((o) => o.type === 'triangle'), `${label} includes damped triangle resonant body`);
      const bp = cap.filters.filter((f) => f.type === 'bandpass');
      assert.ok(bp.length >= 1, `${label} filters contact noise through bandpass`);
      // Every UI cue is dry (zero reverb send)
      for (const g of cap.gains) {
        assert.equal(env.reaches(g, rev), false, `${label} must stay dry (zero reverb send)`);
      }
      // Verify 3 ms noise click attack and 4 ms triangle body attack
      const noiseGain = cap.filters[0]?.connected[0];
      const nTiming = noiseGain ? envTiming(noiseGain) : null;
      assert.ok(nTiming && Math.abs(nTiming.atk - 0.003) < 0.0005, `${label} noise click attack is 3 ms (got ${JSON.stringify(nTiming)})`);
      const triOsc = cap.oscs.find((o) => o.type === 'triangle');
      const triHz = firstFreq(triOsc);
      assert.ok(triHz >= 400 && triHz <= 1400, `${label} triangle body sits in 400-1400 Hz (got ${triHz.toFixed(1)} Hz)`);
    }

    // Refusal vs navigation: shorter deadened stop, lower resonant body & lower muted click filter, plus 0.5x sub-thud
    const tickBody = captured.tick.oscs.find((o) => o.type === 'triangle');
    const refuseBody = captured.refuse.oscs.find((o) => o.type === 'triangle');
    const refuseSub = captured.refuse.oscs.find((o) => o.type === 'sine');
    const tickGain = captured.tick.filters.find((f) => f.type === 'lowpass').connected[0];
    const refuseGain = captured.refuse.filters.find((f) => f.type === 'lowpass').connected[0];
    const tickDur = envTiming(tickGain).dur;
    const refuseDur = envTiming(refuseGain).dur;
    assert.ok(refuseDur < tickDur, `refuse body (${refuseDur}s) is shorter dead stop than tick (${tickDur}s)`);
    assert.ok(firstFreq(refuseBody) < firstFreq(tickBody) * 0.55, `refuse body (${firstFreq(refuseBody).toFixed(1)} Hz) sits far below tick (${firstFreq(tickBody).toFixed(1)} Hz)`);
    assert.ok(endFreq(refuseBody) < firstFreq(refuseBody) * 0.75, 'refuse body damps downward quickly');
    assert.ok(refuseSub && Math.abs(firstFreq(refuseSub) / firstFreq(refuseBody) - 0.5) < 1e-6, 'refuse pairs an exact 0.5x sub-octave thud');
    const tickClickHz = captured.tick.filters.find((f) => f.type === 'bandpass').frequency.events[0][1];
    const refuseClickHz = captured.refuse.filters.find((f) => f.type === 'bandpass').frequency.events[0][1];
    assert.ok(refuseClickHz < tickClickHz * 0.5, `refuse click filter (${refuseClickHz} Hz) is muted vs tick (${tickClickHz} Hz)`);

    // Accept rises (560 -> 840 Hz), Back falls (740 -> 494 Hz), both two-step with 2x harmonic on second step
    const acceptTris = captured['confirm:accept'].oscs.filter((o) => o.type === 'triangle');
    const backTris = captured['confirm:back'].oscs.filter((o) => o.type === 'triangle');
    const accF0 = firstFreq(acceptTris[0]), accF1 = firstFreq(acceptTris[acceptTris.length - 1]);
    const bakF0 = firstFreq(backTris[0]), bakF1 = firstFreq(backTris[backTris.length - 1]);
    assert.ok(accF1 > accF0 * 1.45, `accept rises strongly (${accF0.toFixed(1)} -> ${accF1.toFixed(1)} Hz)`);
    assert.ok(bakF1 < bakF0 * 0.70, `Back falls strongly (${bakF0.toFixed(1)} -> ${bakF1.toFixed(1)} Hz)`);
    assert.ok(acceptTris[acceptTris.length - 1].startedAt - acceptTris[0].startedAt > 0.04, 'accept has two distinct steps');
    assert.ok(backTris[backTris.length - 1].startedAt - backTris[0].startedAt > 0.04, 'Back has two distinct steps');

    // Alert: urgent asymmetric descending pair clear of every UI pitch & rhythm family even across +/-20c jitter
    const alertCap = captureCue(env, () => audio.sfxPan('alert', -0.56));
    assert.ok(alertCap.panners.some((p) => Math.abs(p.pan.value - (-0.56)) < 1e-6), 'alert routes through stereo panner');
    for (const g of alertCap.gains) {
      assert.equal(env.reaches(g, rev), false, 'alert stays dry (zero reverb send)');
    }
    const alertSaws = alertCap.oscs.filter((o) => o.type === 'sawtooth');
    const alertStartTimes = [...new Set(alertSaws.map((o) => +o.startedAt.toFixed(4)))].sort((a, b) => a - b);
    assert.equal(alertStartTimes.length, 2, 'alert has two asymmetric hits');
    const aFirst = alertSaws.find((o) => +o.startedAt.toFixed(4) === alertStartTimes[0]);
    const aSecond = alertSaws.find((o) => +o.startedAt.toFixed(4) === alertStartTimes[1]);
    const aF1 = firstFreq(aFirst), aF2 = firstFreq(aSecond);
    assert.ok(aF1 > aF2 * 1.35, `alert descends (${aF1.toFixed(1)} -> ${aF2.toFixed(1)} Hz)`);
    const aLpGains = alertCap.filters.filter((f) => f.type === 'lowpass').map((f) => f.connected[0]);
    const aDur1 = envTiming(aLpGains[0]).dur, aDur2 = envTiming(aLpGains[1]).dur;
    assert.ok(aDur2 > aDur1 * 2.0, `alert rhythm is asymmetric (${aDur1}s short then ${aDur2}s held)`);

    // Across 40 jittered repeats, lowest alert fundamental stays strictly above highest UI fundamental
    let maxUiHz = 0, minAlertHz = Infinity;
    for (let i = 0; i < 40; i++) {
      for (const [, fire] of uiSpecs) {
        const c = captureCue(env, fire);
        for (const o of c.oscs.filter((x) => x.type === 'triangle')) maxUiHz = Math.max(maxUiHz, firstFreq(o));
      }
      const ac = captureCue(env, () => audio.sfxPan('alert', 0.4));
      for (const o of ac.oscs.filter((x) => x.type === 'sawtooth')) minAlertHz = Math.min(minAlertHz, firstFreq(o));
    }
    assert.ok(minAlertHz > maxUiHz * 1.12, `alert fundamental floor (${minAlertHz.toFixed(1)} Hz) stays clear above UI ceiling (${maxUiHz.toFixed(1)} Hz) across +/-20c jitter`);
  } finally {
    env.restore();
  }
});

test('W4-S4-06 (tr_audio_contours): paired harmonics preserve exact pitch ratios across 20 variable repeats while cue pitch, noise offset & level vary', async () => {
  const env = makeAudioGraphSpy();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b14b=' + Date.now());
    audio.initAudio({ sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1 });
    audio.wakeAudio();

    const checkCue = (label, fire, nominalBase, expectPairs) => {
      const bases = [];
      const offsets = [];
      const gains = [];
      for (let i = 0; i < 20; i++) {
        const cap = captureCue(env, fire);
        const freqs = cap.oscs.map((o) => firstFreq(o));
        const base = freqs[0];
        bases.push(base);
        const cents = 1200 * Math.log2(base / nominalBase);
        assert.ok(Math.abs(cents) <= 20.05, `${label} repeat ${i} pitch jitter ${cents.toFixed(2)}c within +/-20c`);
        for (const [idxA, idxB, wantRatio] of expectPairs) {
          const got = freqs[idxB] / freqs[idxA];
          assert.ok(Math.abs(got - wantRatio) < 1e-6, `${label} repeat ${i} harmonic ratio [${idxB}/${idxA}] = ${got} (want ${wantRatio})`);
        }
        for (const n of cap.noises) offsets.push(n.offset);
        for (const g of cap.gains) {
          const tm = envTiming(g);
          if (tm) gains.push(tm.peak);
        }
      }
      assert.ok(new Set(bases.map((x) => x.toFixed(3))).size >= 10, `${label} varies pitch across repeats`);
      assert.ok(new Set(gains.map((x) => x.toFixed(5))).size >= 10, `${label} varies level across repeats`);
      if (offsets.length) assert.ok(new Set(offsets.map((x) => x.toFixed(4))).size >= 10, `${label} varies noise offset across repeats`);
    };

    // confirm(false): 3 detuned tri @ 560, 3 detuned tri @ 840, 1 sine @ 1680 (ratio 840/560 = 1.5, 1680/840 = 2)
    checkCue('confirm:accept', () => audio.sfx('confirm', false), 560, [[0, 3, 840 / 560], [3, 6, 2]]);
    // confirm(true): 3 detuned tri @ 740, 3 detuned tri @ 494, 1 sine @ 988 (ratio 494/740, 988/494 = 2)
    checkCue('confirm:back', () => audio.sfx('confirm', true), 740, [[0, 3, 494 / 740], [3, 6, 2]]);
    // refuse: 3 detuned tri @ 420, 1 sine @ 210 (ratio 0.5)
    checkCue('refuse', () => audio.sfx('refuse'), 420, [[0, 3, 0.5]]);
    // alert: 3 detuned saw @ 1560, 1 sine @ 3120, 3 detuned saw @ 1120, 1 sine @ 2240
    checkCue('alert', () => audio.sfxPan('alert', 0.35), 1560, [[0, 3, 2], [0, 4, 1120 / 1560], [4, 7, 2]]);
    // ready(0): 3 detuned sq @ 392, 1 sine @ 784
    checkCue('ready', () => audio.sfx('ready', 0), 392, [[0, 3, 2]]);
    // charge(2): 3 detuned tri @ 1320, 1 sine @ 2640
    checkCue('charge:hot', () => audio.sfx('charge', 2), 1320, [[0, 3, 2]]);
  } finally {
    env.restore();
  }
});

test('W4-S4-06 / W4-S5-04 (tr_audio_duck & sonic-duck-duration): 300ms/570ms duck timing, panned alert priority, overlap protection, rival non-stealing, and mute/level/hold safety', async () => {
  const env = makeAudioGraphSpy();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b14c=' + Date.now());
    audio.initAudio({ sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1 });
    audio.playTheme('rag');
    audio.wakeAudio();

    // Locate bus nodes from the live audio graph:
    // mkBus creates master (gain = 0.6*0.8 = 0.48), sfx, amb, wet; newKit creates mBus (connected to mLP) and aBus (connected to aB).
    const mLP = env.filters.find((f) => f.type === 'lowpass' && f.frequency.value === 5200);
    const mBus = env.gains.find((g) => g.connected.includes(mLP));
    const mG = env.gains.find((g) => Math.abs(g.gain.value - 0.48) < 1e-6);
    assert.ok(mBus && mG, 'found music bus and master gain nodes');

    const DUCK_TARGET = 10 ** (-6 / 20);
    const tgtEvents = (node) => node.gain.events.filter((e) => e[0] === 'tgt');

    // 1. Short 300 ms duck cues: hit, boost, record, and panned local alert
    const shortCues = [
      ['hit', () => audio.sfx('hit')],
      ['boost', () => audio.sfx('boost', 'hot')],
      ['record', () => audio.sfx('record')],
      ['alert@pan', () => audio.sfxPan('alert', -0.56)],
    ];
    let t = 2.0;
    let expectDucks = 0;
    for (const [name, fire] of shortCues) {
      env.setTime(t);
      mBus.gain.events.length = 0;
      fire();
      expectDucks++;
      const st = audio.audioState();
      assert.equal(st.ducks, expectDucks, `${name} increments ducks once`);
      assert.ok(Math.abs(st.kit.duckLeft - 0.3) < 0.002, `${name} sets 300 ms duckLeft (got ${st.kit.duckLeft})`);
      const tgts = tgtEvents(mBus);
      assert.equal(tgts.length, 2, `${name} schedules dip + restore on music bus`);
      assert.ok(Math.abs(tgts[0][1] - DUCK_TARGET) < 0.001 && Math.abs(tgts[0][2] - t) < 1e-6, `${name} dips -6 dB at onset`);
      assert.ok(Math.abs(tgts[1][1] - 1) < 1e-6 && Math.abs(tgts[1][2] - (t + 0.3)) < 1e-6 && tgts[1][3] === 0.25, `${name} restores from t + 300 ms`);
      t += 1.0;
    }

    // 2. Long 570 ms duck cues: trophy and finish
    for (const [name, fire] of [['trophy', () => audio.sfx('trophy', 1)], ['finish', () => audio.sfx('finish', 1)]]) {
      env.setTime(t);
      mBus.gain.events.length = 0;
      fire();
      expectDucks++;
      const st = audio.audioState();
      assert.equal(st.ducks, expectDucks, `${name} increments ducks once`);
      assert.ok(Math.abs(st.kit.duckLeft - 0.57) < 0.002, `${name} sets 570 ms duckLeft (got ${st.kit.duckLeft})`);
      const tgts = tgtEvents(mBus);
      assert.equal(tgts.length, 2, `${name} schedules dip + restore`);
      assert.ok(Math.abs(tgts[0][1] - DUCK_TARGET) < 0.001 && Math.abs(tgts[0][2] - t) < 1e-6, `${name} dips -6 dB at onset`);
      assert.ok(Math.abs(tgts[1][1] - 1) < 1e-6 && Math.abs(tgts[1][2] - (t + 0.57)) < 1e-6, `${name} restores from t + 570 ms`);
      t += 1.0;
    }

    // 3. Short overlap (boost 100 ms after finish) MUST NOT shorten 570 ms deadline or double-count ducks
    env.setTime(10.0);
    mBus.gain.events.length = 0;
    audio.sfx('finish', 1);
    expectDucks++;
    env.setTime(10.1);
    audio.sfx('boost', 'hot');
    assert.equal(audio.audioState().ducks, expectDucks, 'weaker/shorter overlap does NOT double-count ducks');
    assert.ok(Math.abs(audio.audioState().kit.duckLeft - 0.47) < 0.002, 'boost at +100ms preserves finish deadline at 10.57 (duckLeft=0.47)');
    const overlapRestore = tgtEvents(mBus).filter((e) => Math.abs(e[1] - 1) < 1e-6);
    assert.equal(overlapRestore.length, 1, 'exactly one restore scheduled');
    assert.ok(Math.abs(overlapRestore[0][2] - 10.57) < 1e-6, `restore stays at 10.57, not 10.40 (got ${overlapRestore[0][2]})`);

    // 4. Longer overlap (finish 100 ms after hit) extends deadline from 11.30 -> 11.67 cleanly
    env.setTime(11.0);
    mBus.gain.events.length = 0;
    audio.sfx('hit');
    expectDucks++;
    env.setTime(11.1);
    audio.sfx('finish', 1);
    expectDucks++;
    assert.equal(audio.audioState().ducks, expectDucks, 'longer finish extending short hit counts cleanly');
    assert.ok(Math.abs(audio.audioState().kit.duckLeft - 0.57) < 0.002, 'deadline extends to 11.67 (duckLeft=0.57)');
    const extRestores = tgtEvents(mBus).filter((e) => Math.abs(e[1] - 1) < 1e-6);
    assert.equal(extRestores.length, 1, 'stale 11.30 restore was cancelled');
    assert.ok(Math.abs(extRestores[0][2] - 11.67) < 1e-6, `extended restore scheduled at 11.67 (got ${extRestores[0][2]})`);

    // 5. Nearby rival cues NEVER steal music ducking
    env.setTime(13.0);
    mBus.gain.events.length = 0;
    const me = { id: 0, x: 0, z: 0, yaw: 0, vf: 15 };
    const rival = { id: 1, x: 4, z: 4, yaw: 0, vf: 15 };
    audio.rivalEvent(me, rival, { type: 'fumble' }, 13.0);
    audio.rivalEvent(me, rival, { type: 'boost', kind: 'hot' }, 13.05);
    audio.rivalEvent(me, rival, { type: 'use', item: 'duck', action: 'throw' }, 13.1);
    assert.equal(audio.audioState().ducks, expectDucks, 'nearby rival hit/boost/use never increments ducks');
    assert.equal(audio.audioState().kit.duckLeft, 0, 'nearby rivals leave duckLeft at 0');
    assert.equal(tgtEvents(mBus).length, 0, 'nearby rivals schedule zero music-bus dips');

    // 6. Music Off mid-duck cancels pending restore and stays silent
    env.setTime(14.0);
    mBus.gain.events.length = 0;
    audio.sfx('finish', 1);
    expectDucks++;
    env.setTime(14.15);
    audio.setAudio({ sound: true, music: false, ambience: true, volume: 0.6, musicVol: 1 });
    assert.equal(audio.audioState().kit.duckLeft, 0, 'Music Off mid-duck clears duckLeft');
    const afterMusicOff = tgtEvents(mBus).filter((e) => e[2] >= 14.15 - 1e-6);
    assert.equal(afterMusicOff.length, 1, 'stale 14.57 restore cancelled on Music Off');
    assert.equal(afterMusicOff[0][1], 0, 'music bus ramps to 0 and has no delayed restore');
    // Calling hit while Music Off must not duck or increment ducks
    env.setTime(14.25);
    audio.sfx('hit');
    assert.equal(audio.audioState().ducks, expectDucks, 'hit while Music Off does not increment ducks');

    // 7. Music level change mid-duck cancels stale 1.0 restore and re-anchors dip + restore to new level (0.4)
    env.setTime(15.0);
    audio.setAudio({ sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1 });
    mBus.gain.events.length = 0;
    audio.sfx('finish', 1);
    expectDucks++;
    env.setTime(15.15);
    audio.setAudio({ sound: true, music: true, ambience: true, volume: 0.6, musicVol: 0.4 });
    const afterLevel = tgtEvents(mBus).filter((e) => e[2] >= 15.15 - 1e-6);
    assert.equal(afterLevel.length, 2, 'level change mid-duck re-anchors dip and restore');
    assert.ok(Math.abs(afterLevel[0][1] - 0.4 * DUCK_TARGET) < 0.001, 'active dip rescales to new musicVol');
    assert.ok(Math.abs(afterLevel[1][1] - 0.4) < 1e-6 && Math.abs(afterLevel[1][2] - 15.57) < 1e-6, 'restore targets new musicVol 0.4 at preserved 15.57 deadline');

    // 8. Sound Off mid-duck cancels master & music-bus pending restore
    env.setTime(16.0);
    audio.setAudio({ sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1 });
    mBus.gain.events.length = 0;
    mG.gain.events.length = 0;
    audio.sfx('finish', 1);
    expectDucks++;
    env.setTime(16.15);
    audio.setAudio({ sound: false, music: true, ambience: true, volume: 0.6, musicVol: 1 });
    assert.equal(audio.audioState().kit.duckLeft, 0, 'Sound Off mid-duck clears duckLeft');
    assert.equal(tgtEvents(mBus).filter((e) => e[2] > 16.2).length, 0, 'Sound Off cancels delayed 16.57 restore on music bus');
    const masterAfterOff = tgtEvents(mG).filter((e) => e[2] >= 16.15 - 1e-6);
    assert.equal(masterAfterOff.length, 1, 'master gain ramps once to 0 on Sound Off');
    assert.equal(masterAfterOff[0][1], 0, 'master gain target is 0');

    // 9. Pause hold (setMuffle) mid-duck clears duck deadline and suppresses duck counting while held
    env.setTime(17.0);
    audio.setAudio({ sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1 });
    mBus.gain.events.length = 0;
    audio.sfx('finish', 1);
    expectDucks++;
    env.setTime(17.15);
    audio.setMuffle(true);
    assert.equal(audio.audioState().kit.held, true, 'kit is held on pause');
    assert.equal(audio.audioState().kit.duckLeft, 0, 'pause hold clears duckLeft');
    assert.equal(tgtEvents(mBus).filter((e) => e[2] > 17.2).length, 0, 'pause hold cancels delayed 17.57 restore');
    audio.sfx('hit');
    assert.equal(audio.audioState().ducks, expectDucks, 'hit while held does not count a music duck');
    audio.setMuffle(false);

    // 10. Direct audiokit offline-style explicit `at` scheduling preserves longer deadlines across overlapping requests
    const offCtx = new env.FakeAudioContext();
    const out = offCtx.createGain();
    const k = makeAudioKit(offCtx, out, { music: 1, ambience: 1 });
    assert.equal(k.music.duck(6, 570, 1.0), true, 'long offline duck schedules');
    assert.equal(k.music.duck(6, 300, 1.1), false, 'shorter offline overlap is ignored');
    assert.equal(k.music.duck(6, 570, 1.3), true, 'later deadline extends cleanly');
  } finally {
    env.restore();
  }
});
