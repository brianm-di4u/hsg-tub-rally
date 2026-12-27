import { test } from 'node:test';
import assert from 'node:assert/strict';

function makeAudioSpyEnv() {
  const activeTimers = new Map();
  let nextTimerId = 1;
  const origSetInt = globalThis.setInterval;
  const origClrInt = globalThis.clearInterval;
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');

  let curTime = 1.0;
  let resumeCalls = 0, suspendCalls = 0, hiddenResumeCalls = 0, noteStarts = 0;
  const listeners = new Map();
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
  const mkNode = () => ({ connect() {}, disconnect() {}, start() { noteStarts++; }, stop() {} });

  class FakeAudioContext {
    constructor() {
      this.sampleRate = 22050;
      this.state = 'running';
      this.destination = {};
    }
    get currentTime() { return curTime; }
    resume() {
      resumeCalls++;
      if (doc.hidden) hiddenResumeCalls++;
      this.state = 'running';
      return Promise.resolve();
    }
    suspend() {
      suspendCalls++;
      this.state = 'suspended';
      return Promise.resolve();
    }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createGain() { return { ...mkNode(), gain: mkParam(1) }; }
    createBiquadFilter() { return { ...mkNode(), type: 'lowpass', frequency: mkParam(1000), Q: mkParam(1) }; }
    createOscillator() { return { ...mkNode(), type: 'sine', frequency: mkParam(440), detune: mkParam(0) }; }
    createBuffer(ch, len) {
      const chs = Array.from({ length: ch }, () => new Float32Array(len));
      return { getChannelData: (i) => chs[i] };
    }
    createBufferSource() { return { ...mkNode(), buffer: null, loop: false }; }
    createConvolver() { return { ...mkNode(), buffer: null }; }
    createDynamicsCompressor() {
      return { ...mkNode(), threshold: mkParam(-14), ratio: mkParam(4), knee: mkParam(8), attack: mkParam(0.004), release: mkParam(0.25) };
    }
    createWaveShaper() { return { ...mkNode(), curve: null, oversample: 'none' }; }
    createStereoPanner() { return { ...mkNode(), pan: mkParam(0) }; }
    createDelay() { return { ...mkNode(), delayTime: mkParam(0.2) }; }
  }

  const win = {
    AudioContext: FakeAudioContext,
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  globalThis.setInterval = (fn, ms) => {
    const id = nextTimerId++;
    activeTimers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearInterval = (id) => { activeTimers.delete(id); };

  return {
    doc,
    activeTimers,
    advance(dt) { curTime += dt; },
    tickTimers() { for (const { fn } of [...activeTimers.values()]) fn(); },
    counts: () => ({
      intervals: activeTimers.size,
      resumeCalls,
      suspendCalls,
      hiddenResumeCalls,
      noteStarts,
    }),
    restore() {
      globalThis.setInterval = origSetInt;
      globalThis.clearInterval = origClrInt;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    },
  };
}

test('W4-S4-08 / W4-S5-03: scheduler stops on hidden, glLost, hostHold, and muffle; overlapping holds survive; single release wakes once without burst', async () => {
  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w4s408=' + Date.now());
    audio.initAudio({ sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1 });
    audio.playTheme('rag');
    audio.playScene('town');

    // Late unlock attempt while hidden MUST be ignored (zero context, zero intervals)
    env.doc.hidden = true;
    audio.wakeAudio();
    assert.equal(audio.audioState().started, false, 'hidden gesture does not unlock audio');
    assert.equal(env.counts().intervals, 0, 'zero intervals while hidden before unlock');
    assert.equal(env.counts().hiddenResumeCalls, 0, 'zero hidden resume calls');

    // Visible unlock starts exactly ONE 25 ms scheduler
    env.doc.hidden = false;
    audio.wakeAudio();
    assert.equal(audio.audioState().started, true, 'visible gesture unlocks audio');
    assert.equal(env.counts().intervals, 1, 'exactly one scheduler interval after unlock');
    env.tickTimers();
    const barsBefore = audio.audioState().kit.info.bars;
    assert.ok(barsBefore >= 1, 'scheduled initial bar while live');

    // Overlapping Pause (muffle) -> stops scheduler, holds kit, keeps visible menu SFX working
    audio.setMuffle(true);
    assert.equal(env.counts().intervals, 0, 'paused race stops scheduler interval');
    assert.equal(audio.audioState().kit.held, true, 'kit held on pause');
    const cuesBefore = audio.audioState().cueN;
    audio.sfx('confirm', false);
    assert.equal(audio.audioState().cueN, cuesBefore + 1, 'visible paused menu cue still plays');

    // Hide + pagehide while paused -> zero intervals, suspended context, zero wakes
    env.doc.hidden = true;
    audio.suspendAudio();
    assert.equal(env.counts().intervals, 0, 'zero intervals when hidden');
    assert.equal(audio.audioState().ctx, 'suspended', 'context suspended when hidden');
    audio.wakeAudio(); // simulated gamepad/gesture wake while hidden
    audio.resumeAudio(); // simulated pageshow firing while document.hidden is still true!
    assert.equal(env.counts().hiddenResumeCalls, 0, 'hidden wake & hidden pageshow never call ctx.resume()');
    assert.equal(env.counts().intervals, 0, 'zero intervals after hidden pageshow');

    // Visible again while still paused -> ctx resumes for paused Settings UI, kit stays held & stopped!
    env.doc.hidden = false;
    audio.resumeAudio();
    audio.resumeAudio(); // repeated pageshow
    assert.equal(audio.audioState().ctx, 'running', 'visible paused context resumes for menu SFX');
    assert.equal(audio.audioState().kit.held, true, 'kit stays held because pause is still active');
    assert.equal(env.counts().intervals, 0, 'scheduler stays stopped while paused');

    // Add overlapping hostHold + glLost -> ctx suspends, zero intervals, SFX suppressed
    audio.setAudioHold('host', true);
    assert.equal(env.counts().intervals, 0, 'hostHold keeps zero intervals');
    assert.equal(audio.audioState().ctx, 'suspended', 'hostHold suspends audio context');
    const cuesHost = audio.audioState().cueN;
    audio.sfx('confirm', false);
    assert.equal(audio.audioState().cueN, cuesHost, 'hostHold suppresses cues while modal owns focus');

    audio.setAudioHold('gl', true);
    audio.setAudioHold('gl', false);
    assert.equal(audio.audioState().hostHold, true, 'gl restore leaves hostHold intact');
    assert.equal(env.counts().intervals, 0, 'still zero intervals while hostHold active');
    assert.equal(audio.audioState().ctx, 'suspended', 'still suspended while hostHold active');

    // Release hostHold while muffle (Pause/Resume countdown) is STILL active
    audio.setAudioHold('host', false);
    assert.equal(audio.audioState().kit.held, true, 'kit remains held while muffle/resume hold active');
    assert.equal(env.counts().intervals, 0, 'scheduler still stopped until final hold releases');

    // Advance wall/audio clock by 12 seconds during hold, then release final hold ->
    // MUST restore exactly 1 scheduler, retain score bar position, and schedule at most 1 bar (NO catch-up burst!)
    env.advance(12.0);
    audio.setMuffle(false);
    assert.equal(env.counts().intervals, 1, 'final release restores exactly ONE scheduler interval');
    assert.equal(audio.audioState().kit.held, false, 'kit released on final hold clear');
    const barsBeforeTick = audio.audioState().kit.info.bars;
    assert.equal(barsBeforeTick, barsBefore, 'zero bars scheduled during 12 s hold');
    env.tickTimers();
    const barsAfterTick = audio.audioState().kit.info.bars;
    assert.equal(barsAfterTick - barsBeforeTick, 1, `no catch-up bar burst after 12 s hold (scheduled ${barsAfterTick - barsBeforeTick} bar)`);

    // Clean stop so test exits cleanly
    audio.suspendAudio();
    assert.equal(env.counts().intervals, 0, 'clean teardown');
  } finally {
    env.restore();
  }
});
