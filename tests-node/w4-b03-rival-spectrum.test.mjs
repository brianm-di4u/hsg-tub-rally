// W4-B03 (W4-S4-11 / tr_audio_rival_depth): Node WebAudio graph & parameter verification for
// distance-dependent rival voice low-pass cutoff (warm <= 520 Hz close, softer with distance),
// pre-room low-pass rolloff on distant rival one-shot events, 3-voice cap, range bounds, Mirror pan
// reversal, room/voice reuse, and direct unfiltered local alert preservation.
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
    advance(dt) { curTime += dt; },
    counts() {
      return Object.fromEntries(Object.entries(nodes).map(([k, v]) => [k, v.length]));
    },
    restore() {
      globalThis.setInterval = origSetInt;
      globalThis.clearInterval = origClrInt;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    },
  };
}

test('W4-S4-11: continuous rival voices lower LP cutoff gently from warm 520 Hz across 4/12/22 m, reuse 3 voices, flip pan in Mirror, and drop beyond 25 m', async () => {
  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w4s411a=' + Date.now());
    audio.initAudio({ sound: true, music: false, ambience: false, volume: 0.6 });
    audio.wakeAudio();
    audio.setListener(1, 0);

    const me = { id: 0, x: 0, z: 0, yaw: 0, vf: 15 };
    const mkRival = (id, x, z, vf = 16) => ({ id, x, z, yaw: 0, vf });

    // Place 1 fixed-speed rival on the right (+X) at 0.5, 4, 12, 22, 26, 32 m
    const samples = {};
    let createdAfterFirst = null;
    for (const dist of [0.5, 4, 12, 22, 26, 32]) {
      env.advance(0.1);
      audio.rivalLoop(me, [me, mkRival(1, dist, 0, 16)], true, 0.05);
      const voices = audio.audioState().rivals.voices;
      samples[dist] = voices[0] || null;
      if (dist === 0.5) createdAfterFirst = env.counts();
      else {
        // Reuses the existing 3-voice pool without allocating new filters, sources, or panners
        const now = env.counts();
        assert.equal(now.filter, createdAfterFirst.filter, `dist ${dist}: zero extra filters allocated`);
        assert.equal(now.src, createdAfterFirst.src, `dist ${dist}: zero extra noise sources allocated`);
        assert.equal(now.panner, createdAfterFirst.panner, `dist ${dist}: zero extra panners allocated`);
        assert.equal(now.convolver, 1, 'single shared room convolver reused');
      }
    }

    assert.ok(samples[0.5] && samples[0.5].hz <= 520 && samples[0.5].hz >= 490, `close voice stays warm <= 520 Hz (${samples[0.5]?.hz})`);
    assert.ok(samples[4] && samples[12] && samples[22], 'voices present at 4, 12, and 22 m');
    assert.ok(samples[4].hz <= 520 && samples[4].hz > samples[12].hz && samples[12].hz > samples[22].hz && samples[22].hz >= 170,
      `voice LP cutoff falls gently with distance: 4m=${samples[4].hz} > 12m=${samples[12].hz} > 22m=${samples[22].hz} Hz`);
    assert.ok(samples[4].gain > samples[12].gain && samples[12].gain > samples[22].gain && samples[22].gain > 0,
      `voice gain falls with distance: 4m=${samples[4].gain} > 12m=${samples[12].gain} > 22m=${samples[22].gain}`);
    assert.ok(samples[4].pan >= 0.69 && samples[4].pan <= 0.701, `right rival pans right (${samples[4].pan})`);
    assert.equal(samples[26], null, 'rival beyond 25 m (26 m) has no voice');
    assert.equal(samples[32], null, 'rival beyond 30 m (32 m) has no voice');

    // Mirror reverses listener right vector -> pan flips sign while gain and hz match
    audio.setListener(-1, 0);
    env.advance(0.1);
    audio.rivalLoop(me, [me, mkRival(1, 12, 0, 16)], true, 0.05);
    const mir12 = audio.audioState().rivals.voices[0];
    assert.ok(mir12 && mir12.pan <= -0.69 && mir12.pan >= -0.701, `Mirror flips pan left (${mir12?.pan})`);
    assert.equal(mir12.hz, samples[12].hz, 'Mirror preserves exact distance LP cutoff');
    assert.equal(mir12.gain, samples[12].gain, 'Mirror preserves exact distance gain');

    // Three-voice limit holds with 5 nearby rivals, picking nearest three with monotonically lower cutoffs
    audio.setListener(1, 0);
    env.advance(0.1);
    const pack = [me, mkRival(1, 4, 0), mkRival(2, 12, 0), mkRival(3, 22, 0), mkRival(4, 23, 0), mkRival(5, 24, 0)];
    audio.rivalLoop(me, pack, true, 0.05);
    const active = audio.audioState().rivals.voices;
    assert.equal(active.length, 3, 'strictly capped at 3 nearest rival voices');
    const ids = active.map((v) => v.id).sort((a, b) => a - b);
    assert.deepEqual(ids, [1, 2, 3], 'nearest 3 rivals selected');
    const byId = Object.fromEntries(active.map((v) => [v.id, v]));
    assert.ok(byId[1].hz > byId[2].hz && byId[2].hz > byId[3].hz, 'nearest voices have monotonically decreasing cutoffs');
  } finally {
    env.restore();
  }
});

test('W4-S4-11: distant rival events insert LP filter BEFORE panner and room send; local alerts stay direct, unfiltered, and duck music', async () => {
  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w4s411b=' + Date.now());
    audio.initAudio({ sound: true, music: true, ambience: false, volume: 0.6 });
    audio.wakeAudio();
    audio.setListener(1, 0);

    const me = { id: 0, x: 0, z: 0, yaw: 0 };
    const conv = env.nodes.convolver[0];
    assert.ok(conv, 'shared room convolver exists');

    // Measure rival 'fall' (plays splash with send=0.3 on layer 0) at 4, 12, 22, and 32 m
    const cutoffs = {};
    for (const dist of [4, 12, 22]) {
      const fBefore = env.nodes.filter.length;
      const pBefore = env.nodes.panner.length;
      const cBefore = env.nodes.convolver.length;
      audio.rivalEvent(me, { id: 1, x: dist, z: 0, yaw: 0 }, { type: 'fall' }, 10 + dist);
      assert.equal(env.nodes.convolver.length, cBefore, 'reuses existing room convolver');

      const newFilters = env.nodes.filter.slice(fBefore);
      const newPanners = env.nodes.panner.slice(pBefore);
      const lpFilters = newFilters.filter((f) => f.type === 'lowpass');
      assert.ok(lpFilters.length >= 3, `dist ${dist}: rival splash routes each layer through a distance LP filter (got ${lpFilters.length})`);
      const hzSet = [...new Set(lpFilters.map((f) => Math.round(f.frequency.value)))];
      assert.equal(hzSet.length, 1, `dist ${dist}: all layers share the same distance LP cutoff (${hzSet})`);
      cutoffs[dist] = hzSet[0];

      // Verify the reverb-sending layer feeds the LP filter BEFORE the room send gain -> convolver
      const preRoomLP = lpFilters.find((f) =>
        f.connected.some((dst) => dst.kind === 'gain' && dst.connected.includes(conv))
      );
      assert.ok(preRoomLP, `dist ${dist}: rival transient LP sits BEFORE room send (LP -> sendGain -> convolver)`);
      assert.ok(newPanners.every((p) => p.pan.value > 0.65), `dist ${dist}: panned right`);
    }

    assert.ok(cutoffs[4] > cutoffs[12] && cutoffs[12] > cutoffs[22] && cutoffs[22] >= 900 && cutoffs[4] <= 7200,
      `rival event LP cutoff falls strictly with distance: 4m=${cutoffs[4]} > 12m=${cutoffs[12]} > 22m=${cutoffs[22]} Hz`);

    // Beyond 30 m -> silent (zero nodes, zero cues)
    const cueBefore32 = audio.audioState().cueN;
    const fBefore32 = env.nodes.filter.length;
    audio.rivalEvent(me, { id: 1, x: 32, z: 0, yaw: 0 }, { type: 'fall' }, 50);
    assert.equal(audio.audioState().cueN, cueBefore32, 'rival event beyond 30 m logs zero cues');
    assert.equal(env.nodes.filter.length, fBefore32, 'rival event beyond 30 m allocates zero filter nodes');

    // Mirror reverses pan on rival event while keeping identical cutoff
    audio.setListener(-1, 0);
    const fBeforeMir = env.nodes.filter.length;
    const pBeforeMir = env.nodes.panner.length;
    audio.rivalEvent(me, { id: 1, x: 12, z: 0, yaw: 0 }, { type: 'fall' }, 55);
    const mirLP = env.nodes.filter.slice(fBeforeMir).filter((f) => f.type === 'lowpass');
    const mirPan = env.nodes.panner.slice(pBeforeMir);
    assert.equal(Math.round(mirLP[0].frequency.value), cutoffs[12], 'Mirror keeps exact distance LP cutoff');
    assert.ok(mirPan.every((p) => p.pan.value < -0.65), 'Mirror reverses rival event pan left');

    // Local panned alert keeps direct gain (1.00), ZERO extra distance LP filter, ZERO reverb send, and ducks music once
    const ducksBefore = audio.audioState().ducks;
    const fBeforeAlert = env.nodes.filter.length;
    audio.sfxPan('alert', -0.6);
    const st = audio.audioState();
    assert.equal(st.ducks, ducksBefore + 1, 'local panned alert still ducks music once');
    assert.equal(st.cues.at(-1), 'alert@-0.60*1.00', 'local alert keeps direct 1.00 gain');
    const alertFilters = env.nodes.filter.slice(fBeforeAlert);
    // SFX.alert uses 1 HP (3600 Hz) + 2 oscillator LPs (4200 & 3600 Hz) -> NO distance route LP filter connected to panner!
    const routeLPOnAlert = alertFilters.filter((f) => f.type === 'lowpass' && f.connected.some((dst) => dst.kind === 'panner'));
    assert.equal(routeLPOnAlert.length, 0, 'local alert bypasses distance LP routing filter completely');
    const alertSendToConv = env.nodes.gain.filter((g) => g.connected.includes(conv));
    const alertRoutedToConv = alertFilters.some((f) => f.connected.some((d) => alertSendToConv.includes(d)));
    assert.equal(alertRoutedToConv, false, 'local alert stays dry (no room send)');
  } finally {
    env.restore();
  }
});
