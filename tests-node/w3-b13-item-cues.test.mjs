import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, DT } from '../src/js/sim/race.js';
import { ITEMS, useItem, stepItems } from '../src/js/sim/items.js';
import { SCORES } from '../src/js/ui/scores.js';

const ROW_DATA = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));
const ROW_TRACK = new Track(ROW_DATA);

function makeAudioSpyEnv() {
  const activeTimers = new Map();
  let nextTimerId = 1;
  const origSetInt = globalThis.setInterval;
  const origClrInt = globalThis.clearInterval;
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');

  let curTime = 1.0;
  const oscs = [];
  const noises = [];
  const gains = [];
  const panners = [];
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
  const mkNode = (extra = {}) => ({
    ...extra,
    connected: [],
    stopped: 0,
    connect(dst) { this.connected.push(dst); return dst; },
    disconnect() {},
    start(t = 0) { this.startedAt = t; },
    stop(t = 0) { this.stopped++; this.stoppedAt = t; },
  });

  class FakeAudioContext {
    constructor() { this.sampleRate = 22050; this.state = 'running'; this.destination = {}; }
    get currentTime() { return curTime; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createGain() { const g = mkNode({ gain: mkParam(1) }); gains.push(g); return g; }
    createBiquadFilter() { return mkNode({ type: 'lowpass', frequency: mkParam(1000), Q: mkParam(1) }); }
    createOscillator() { const o = mkNode({ type: 'sine', frequency: mkParam(440), detune: mkParam(0) }); oscs.push(o); return o; }
    createBuffer(ch, len) { const chs = Array.from({ length: ch }, () => new Float32Array(len)); return { getChannelData: (i) => chs[i] }; }
    createBufferSource() { const s = mkNode({ buffer: null, loop: false }); noises.push(s); return s; }
    createConvolver() { return mkNode({ buffer: null }); }
    createDynamicsCompressor() { return mkNode({ threshold: mkParam(-14), ratio: mkParam(4), knee: mkParam(8), attack: mkParam(0.004), release: mkParam(0.25) }); }
    createWaveShaper() { return mkNode({ curve: null, oversample: 'none' }); }
    createStereoPanner() { const p = mkNode({ pan: mkParam(0) }); panners.push(p); return p; }
    createDelay() { return mkNode({ delayTime: mkParam(0.2) }); }
  }

  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: FakeAudioContext, addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  globalThis.setInterval = (fn, ms) => { const id = nextTimerId++; activeTimers.set(id, { fn, ms }); return id; };
  globalThis.clearInterval = (id) => { activeTimers.delete(id); };

  return {
    oscs,
    noises,
    gains,
    panners,
    advance(dt) { curTime += dt; },
    clearLogs() { oscs.length = 0; noises.length = 0; gains.length = 0; panners.length = 0; },
    restore() {
      globalThis.setInterval = origSetInt;
      globalThis.clearInterval = origClrInt;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    },
  };
}

test('W4-S4-01: all 10 items resolve canonical actions and cues with no menu/pickup fallback or forbidden names', async () => {
  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b13a=' + Date.now());
    const ids = Object.keys(ITEMS);
    assert.equal(ids.length, 10, '10 legal items exist');

    const forbidden = new Set(['bombPop', 'soapSlide', 'deny', 'lowTen', 'tossMiss']);
    for (const k of Object.keys(audio.SFX)) assert.equal(forbidden.has(k), false, `CD-WF4-08 forbids cue name ${k}`);

    const expected = {
      duck: 'quack',
      soap: 'soap',
      bomb: 'bomb',
      loofah: 'loofah',
      towel: 'snap',
      jet: 'steam',
      jet3: 'steam',
      blaster: 'blaster',
      bubble: 'bubble',
      hose: 'hose',
    };
    for (const id of ids) {
      assert.equal(audio.USE_CUE[id], expected[id], `USE_CUE[${id}]`);
      assert.ok(audio.SFX[expected[id]], `SFX.${expected[id]} exists`);
      assert.notEqual(expected[id], 'menu', `no menu fallback for ${id}`);
      assert.notEqual(expected[id], 'pickup', `no pickup alias for ${id}`);
    }
    assert.ok(audio.SFX.fling, 'SFX.fling exists for Loofah throw');
    assert.ok(audio.SFX.block, 'SFX.block exists for Loofah guard break');
    assert.deepEqual(
      Object.fromEntries(Object.entries(SCORES).map(([k, v]) => [k, v.trim])),
      { rag: 0.62, grass: 0.6, swing: 0.5, march: 0.65, title: 0.62, results: 0.62 },
      'CD-WF6-06: scores.js music trims remain untouched',
    );

    const r = makeRace(ROW_TRACK, { mode: 'quick', laps: 3, seed: 42, team: 'engine-six' });
    const k = r.karts[r.player >= 0 ? r.player : 0];
    k.state = 'run'; k.vf = 14;

    // Empty press is rejected with zero events and zero cues
    k.held = null; k.events.length = 0;
    assert.equal(useItem(r, ROW_TRACK, k, false), false, 'empty press returns false');
    assert.equal(k.events.length, 0, 'empty press emits no event');
    assert.equal(audio.useCue({ type: 'use', item: null }), null, 'null item maps to null');

    // Retired (out) kart cannot use an item
    k.held = 'soap'; k.out = true; k.events.length = 0;
    assert.equal(useItem(r, ROW_TRACK, k, false), false, 'retired kart use returns false');
    assert.equal(k.events.length, 0, 'retired kart emits no event');
    k.out = false;

    // Forward and backward drops for soap and bomb
    for (const [id, back, wantAction] of [
      ['duck', false, 'throw'],
      ['soap', false, 'throw'],
      ['soap', true, 'drop'],
      ['bomb', false, 'throw'],
      ['bomb', true, 'drop'],
      ['towel', false, 'snap'],
      ['jet', false, 'boost'],
      ['blaster', false, 'spray'],
      ['bubble', false, 'guard'],
      ['hose', false, 'boost'],
    ]) {
      k.held = id; k.heldN = 1; k.events.length = 0;
      const ok = useItem(r, ROW_TRACK, k, back);
      assert.equal(ok, true, `${id} (back=${back}) accepted`);
      const ev = k.events.find((e) => e.type === 'use');
      assert.ok(ev, `${id} emits use event`);
      assert.equal(ev.action, wantAction, `${id} back=${back} action`);
      assert.equal(audio.useCue(ev), expected[id], `${id} back=${back} cue`);
    }

    // Loofah: deploy (shield 0 -> 3) maps to 'loofah'; throwing while shield > 0 maps to 'fling'
    k.shield = 0; k.held = 'loofah'; k.heldN = 1; k.events.length = 0;
    assert.equal(useItem(r, ROW_TRACK, k, false), true);
    const depEv = k.events.find((e) => e.type === 'use');
    assert.equal(depEv.action, 'deploy');
    assert.equal(k.shield, 3, 'Loofah deploy grants 3 layers');
    assert.equal(audio.useCue(depEv), 'loofah');

    k.held = 'loofah'; k.heldN = 3; k.events.length = 0;
    assert.equal(useItem(r, ROW_TRACK, k, false), true);
    const throwEv = k.events.find((e) => e.type === 'use');
    assert.equal(throwEv.action, 'throw');
    assert.equal(k.shield, 2, 'throwing a layer spends one guard layer');
    assert.equal(audio.useCue(throwEv), 'fling');

    // Triple Jet: 3 accepted uses all map to 'steam', 4th press returns false
    k.held = 'jet3'; k.heldN = 3;
    for (let i = 0; i < 3; i++) {
      k.events.length = 0;
      assert.equal(useItem(r, ROW_TRACK, k, false), true, `jet3 press ${i + 1}`);
      const ev = k.events.find((e) => e.type === 'use');
      assert.equal(ev.action, 'boost');
      assert.equal(audio.useCue(ev), 'steam');
    }
    assert.equal(k.held, null, 'jet3 clears inventory on 3rd press');
    k.events.length = 0;
    assert.equal(useItem(r, ROW_TRACK, k, false), false, '4th press after jet3 empty is rejected');
    assert.equal(k.events.length, 0);
  } finally {
    env.restore();
  }
});

test('W4-S4-01: rival use/block cues follow same vocabulary, distance attenuation, pan/Mirror, and silence beyond 30 m', async () => {
  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b13b=' + Date.now());
    audio.initAudio({ sound: true, music: false, ambience: false, volume: 0.6 });
    audio.wakeAudio();

    const me = { id: 0, x: 0, z: 0, yaw: 0 };
    const rightRival = { id: 1, x: 8, z: 0, yaw: 0 };
    const farRival = { id: 2, x: 34, z: 0, yaw: 0 };

    // Normal listener: right is +X -> rightRival at +8 m pans right (> 0)
    audio.setListener(1, 0);
    const beforeN = audio.audioState().cueN;
    for (const ev of [
      { type: 'use', item: 'soap', action: 'drop' },
      { type: 'use', item: 'bomb', action: 'throw' },
      { type: 'use', item: 'loofah', action: 'deploy' },
      { type: 'use', item: 'loofah', action: 'throw' },
      { type: 'use', item: 'blaster', action: 'spray' },
      { type: 'use', item: 'bubble', action: 'guard' },
      { type: 'use', item: 'hose', action: 'boost' },
      { type: 'blocked' },
    ]) {
      audio.rivalEvent(me, rightRival, ev, 5.0);
    }
    const st = audio.audioState();
    assert.equal(st.cueN, beforeN + 8, 'all 8 rival item/block events sounded within 30 m');
    const recent = st.cues.slice(-8);
    const wantNames = ['soap', 'bomb', 'loofah', 'fling', 'blaster', 'bubble', 'hose', 'block'];
    for (let i = 0; i < wantNames.length; i++) {
      assert.ok(recent[i].startsWith(wantNames[i] + '@'), `rival cue ${i} (${recent[i]}) starts with ${wantNames[i]}@`);
      const m = recent[i].match(/@(-?[\d.]+)\*([\d.]+)/);
      assert.ok(m, `pan and gain logged in ${recent[i]}`);
      assert.ok(Number(m[1]) > 0.5, `right rival panned right (${m[1]})`);
      assert.ok(Number(m[2]) > 0.2 && Number(m[2]) < 0.8, `8 m rival attenuated below player (${m[2]})`);
    }

    // Mirror flips listener right vector (-1, 0) -> same world rival pans left (< 0)
    audio.setListener(-1, 0);
    audio.rivalEvent(me, rightRival, { type: 'use', item: 'soap', action: 'drop' }, 5.1);
    const mirrored = audio.audioState().cues.at(-1);
    const mm = mirrored.match(/^soap@(-?[\d.]+)\*/);
    assert.ok(mm && Number(mm[1]) < -0.5, `mirrored listener flips rival pan left (${mirrored})`);

    // Distant rival beyond 30 m stays completely silent
    const beforeFar = audio.audioState().cueN;
    for (const item of Object.keys(ITEMS)) {
      audio.rivalEvent(me, farRival, { type: 'use', item, action: 'use' }, 5.2);
    }
    audio.rivalEvent(me, farRival, { type: 'blocked' }, 5.2);
    assert.equal(audio.audioState().cueN, beforeFar, 'rival beyond 30 m produces zero cues');

    // Master mute silences both player and rival cues
    audio.setAudio({ sound: false });
    const beforeMute = audio.audioState().cueN;
    env.clearLogs();
    audio.sfx('soap');
    audio.rivalEvent(me, rightRival, { type: 'use', item: 'bomb', action: 'throw' }, 5.3);
    assert.equal(audio.audioState().cueN, beforeMute, 'Sound off produces zero cues');
    assert.equal(env.oscs.length, 0, 'Sound off creates zero oscillators');
    assert.equal(env.noises.length, 0, 'Sound off creates zero noise sources');
  } finally {
    env.restore();
  }
});

test('W4-S4-01: coherent harmonic family pitch ratio, bounded rapid steam tails, and frame-rate-independent spill cadence with hit cooldown', async () => {
  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b13c=' + Date.now());
    audio.initAudio({ sound: true, music: false, ambience: false, volume: 0.6 });
    audio.wakeAudio();

    // 1. Coherent ±20-cent pitch ratio across all oscillators in a single cue (bubble has 260 Hz & 520 Hz exact 2:1 octave)
    for (let trial = 0; trial < 8; trial++) {
      env.clearLogs();
      audio.sfx('bubble');
      assert.equal(env.oscs.length, 2, 'bubble creates 2 oscillators');
      const f0 = env.oscs[0].frequency.events[0][1];
      const f1 = env.oscs[1].frequency.events[0][1];
      const ratio = f1 / f0;
      assert.ok(Math.abs(ratio - 2.0) < 1e-6, `harmonic pair preserves exact 2:1 ratio (got ${ratio})`);
      const cents = 1200 * Math.log2(f0 / 260);
      assert.ok(Math.abs(cents) <= 20.01, `pitch variation stays within ±20 cents (got ${cents.toFixed(2)})`);
    }

    // 2. Rapid 3x steam bounds overlapping tails without throwing
    env.clearLogs();
    audio.sfx('steam');
    const firstGains = env.gains.slice();
    env.advance(0.05);
    audio.sfx('steam');
    // At least one gain from the first steam was canceled and ramped to 1e-4 / 0
    const faded = firstGains.some((g) => g.gain.events.some((e) => e[0] === 'cancel') && g.gain.events.some((e) => e[0] === 'tgt' && e[1] === 1e-4));
    assert.equal(faded, true, 'second rapid steam fades previous steam tail smoothly');
    env.advance(0.05);
    audio.sfx('steam');

    // 3. Spill cadence in tubLoop is driven by elapsed time (independent of 30 / 60 / 120 Hz frame rate)
    const runSpillAtFps = (fps) => {
      const k = { vf: 14, state: 'run', air: false, drift: 0, charge: 0, boostT: 0, hoseT: 0, runPhase: 0, water: { gal: 30, cap: 42, spillFx: 0.6 } };
      // Reset spill episode cleanly
      audio.tubLoop({ ...k, water: { gal: 30, cap: 42, spillFx: 0 } }, 1 / 60, false);
      const startN = audio.audioState().cueN;
      const steps = Math.round(2.0 * fps);
      const dt = 1 / fps;
      for (let i = 0; i < steps; i++) {
        env.advance(dt);
        audio.tubLoop(k, dt, true);
      }
      return audio.audioState().cueN - startN;
    };
    const c30 = runSpillAtFps(30);
    const c60 = runSpillAtFps(60);
    const c120 = runSpillAtFps(120);
    assert.equal(c30, c60, `30 Hz (${c30}) matches 60 Hz (${c60}) spill splash count`);
    assert.equal(c60, c120, `60 Hz (${c60}) matches 120 Hz (${c120}) spill splash count`);
    assert.ok(c60 >= 4 && c60 <= 6, `2.0 s continuous spill emits ~5 accents at 0.42 s gap (got ${c60})`);

    // 4. Impact hit() suppresses immediate spill retrigger during the 0.52 s impact envelope
    const k = { vf: 14, state: 'run', air: false, drift: 0, charge: 0, boostT: 0, hoseT: 0, runPhase: 0, water: { gal: 30, cap: 42, spillFx: 0 } };
    audio.tubLoop(k, 1 / 60, false);
    audio.sfx('hit');
    const afterHit = audio.audioState().cueN;
    k.water.spillFx = 0.8;
    // Advance 0.35 s (< 0.52 s impact envelope): zero extra spill splashes
    for (let i = 0; i < 21; i++) { env.advance(DT); audio.tubLoop(k, DT, true); }
    assert.equal(audio.audioState().cueN, afterHit, 'no spill splash fires while hit impact envelope is active');
    // Advance another 0.30 s (past 0.52 s cooldown): spill resumes
    for (let i = 0; i < 18; i++) { env.advance(DT); audio.tubLoop(k, DT, true); }
    assert.ok(audio.audioState().cueN > afterHit, 'spill splash resumes once impact envelope ends');
  } finally {
    env.restore();
  }
});
