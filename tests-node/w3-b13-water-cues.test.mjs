import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, finishLoad, DT } from '../src/js/sim/race.js';
import { makeHeat, finishHeat } from '../src/js/sim/rules-real.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { applyZones } from '../src/js/sim/kart.js';
import { MIN_FINISH_GAL, makeWater, addWater } from '../src/js/sim/water.js';

const loadTrack = (name) => new Track(JSON.parse(fs.readFileSync(new URL(`../data/tracks/${name}.json`, import.meta.url), 'utf8')));
const ROW = loadTrack('bathhouse-row');
const GULPHA = loadTrack('goat-rock-gulpha');
const PLAZA = loadTrack('hill-wheatley');

function makeAudioSpyEnv() {
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origSetInt = globalThis.setInterval, origClrInt = globalThis.clearInterval;
  let curTime = 1.0, nextId = 1;
  const timers = new Map(), oscs = [];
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
    createGain() { return mkNode({ gain: mkParam(1) }); }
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
    oscs,
    restore() {
      globalThis.setInterval = origSetInt;
      globalThis.clearInterval = origClrInt;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    },
  };
}

test('W4-S4-04: applyZones exposes per-tick gain by source and confirms once per positive refill, ford, or moving fountain passage only', () => {
  // 1. Paying refill lane on Bathhouse Row (s=521..547, d=-7..-1)
  const race = makeRace(ROW, { laps: 1, classId: 'soak', player: 'engine-six', seed: 42, count: 2 });
  const k = race.karts[race.player];

  // Partial tub inside refill lane -> exactly 1 refill event over 15 ticks + positive refillFx
  k.water.gal = 20; k.water.refillFx = 0; k.s = 530; k.d = -4; k.events.length = 0;
  let refillEvs = 0;
  for (let i = 0; i < 15; i++) {
    k.events.length = 0;
    applyZones(k, ROW, DT);
    assert.ok(k.water.gain.refill > 0, `tick ${i} records positive refill gain`);
    assert.equal(k.water.gain.crowd, 0);
    assert.ok(k.water.refillFx >= 0.22, `tick ${i} raises visible refillFx (${k.water.refillFx})`);
    refillEvs += k.events.filter((e) => e.type === 'refill').length;
  }
  assert.equal(refillEvs, 1, 'one paying refill passage emits exactly one refill event');

  // Leaving and re-entering rearms the passage confirmation
  k.s = 400; k.d = 0; applyZones(k, ROW, DT);
  k.s = 530; k.d = -4; k.events.length = 0;
  applyZones(k, ROW, DT);
  assert.equal(k.events.filter((e) => e.type === 'refill').length, 1, 're-entering refill lane after exit confirms once again');

  // Full tub inside refill lane -> zero gain, zero refill event, zero refillFx
  k.s = 400; k.d = 0; applyZones(k, ROW, DT);
  k.water.gal = k.water.cap; k.water.refillFx = 0; k.s = 530; k.d = -4; k.events.length = 0;
  applyZones(k, ROW, DT);
  assert.equal(k.water.gain.refill, 0, 'full tub gains zero water');
  assert.equal(k.events.filter((e) => e.type === 'refill').length, 0, 'full tub emits zero refill confirmation');
  assert.equal(k.water.refillFx, 0, 'full tub triggers zero refillFx');

  // Outside refill lane (d = +4) -> zero gain, zero event
  k.water.gal = 20; k.s = 530; k.d = 4; k.events.length = 0;
  applyZones(k, ROW, DT);
  assert.equal(k.water.gain.refill, 0);
  assert.equal(k.events.filter((e) => e.type === 'refill').length, 0, 'off-lane pass emits zero refill confirmation');

  // Passive crowd zone (s = 100, d = 0) -> crowd gain only, zero refill event, zero refillFx
  k.water.gal = 20; k.water.refillFx = 0; k.s = 100; k.d = 0; k.events.length = 0;
  applyZones(k, ROW, DT);
  assert.ok(k.water.gain.crowd > 0, 'crowd trickle recorded under crowd source');
  assert.equal(k.water.gain.refill, 0);
  assert.equal(k.events.filter((e) => e.type === 'refill').length, 0, 'passive crowd trickle never emits payment cue');
  assert.equal(k.water.refillFx, 0, 'passive crowd trickle never triggers refillFx');

  // 2. Creek ford on Goat Rock / Gulpha (s = 412.7..429.4)
  const gRace = makeRace(GULPHA, { laps: 1, classId: 'soak', player: 'engine-six', seed: 42, count: 2 });
  const gk = gRace.karts[gRace.player];
  gk.water.gal = 20; gk.water.refillFx = 0; gk.s = 420; gk.d = 0; gk.events.length = 0;
  let fordEvs = 0;
  for (let i = 0; i < 10; i++) {
    gk.events.length = 0;
    applyZones(gk, GULPHA, DT);
    fordEvs += gk.events.filter((e) => e.type === 'refill' && e.source === 'ford').length;
  }
  assert.equal(fordEvs, 1, 'positive creek ford passage emits exactly one ford refill event');
  assert.ok(gk.water.gain.ford > 0);
  // Full tub in ford -> zero event
  gk.s = 380; applyZones(gk, GULPHA, DT);
  gk.water.gal = gk.water.cap; gk.s = 420; gk.events.length = 0;
  applyZones(gk, GULPHA, DT);
  assert.equal(gk.events.filter((e) => e.type === 'refill').length, 0, 'full tub in ford emits zero refill event');

  // 3. Arena Water Fight moving fountain pass (hill-wheatley s = 10..30, d = -13..-9)
  const bRace = makeBattle(PLAZA, { classId: 'soak', human: 'engine-six', seed: 42, count: 4 });
  const bk = bRace.karts[bRace.player >= 0 ? bRace.player : 0];
  bk.water.gal = 20; bk.vf = 8; bk.d = -11; bk.s = 12; bk.events.length = 0;
  let jugEvs = 0;
  for (let i = 0; i < 45; i++) {
    bk.s = PLAZA.wrapS(bk.s + bk.vf * DT);
    bk.events.length = 0;
    applyZones(bk, PLAZA, DT);
    jugEvs += bk.events.filter((e) => e.type === 'jug' && e.source === 'refill').length;
  }
  assert.equal(jugEvs, 1, 'moving arena fountain pass confirms once with source=refill');
  // Full tub moving pass on second approach (s = 58..77) -> zero jug event
  bk.water.gal = bk.water.cap; bk.s = 59; bk.d = -11; bk.jug = null;
  let fullJug = 0;
  for (let i = 0; i < 45; i++) {
    bk.s = PLAZA.wrapS(bk.s + bk.vf * DT);
    bk.events.length = 0;
    applyZones(bk, PLAZA, DT);
    fullJug += bk.events.filter((e) => e.type === 'jug').length;
  }
  assert.equal(fullJug, 0, 'full tub moving arena fountain pass emits zero jug confirmation');

  // 4. Tiny positive top-off still raises visible refillFx >= 0.22
  const w = makeWater(42);
  w.gal = 41.98;
  assert.ok(addWater(w, 0.02, 'refill') > 0.01);
  assert.ok(w.refillFx >= 0.22, `tiny paying top-off still shows refillFx (${w.refillFx})`);
});

test('W4-S4-04: raw MIN_FINISH_GAL boundary (10.00 qualifies, 9.99 fails), independent gear loss, and descending dip vs ascending fill contours', async () => {
  const heat = makeHeat(ROW, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Semifinal', round: 'semifinal' });
  const k = heat.karts[heat.player];
  // 10.00 qualifies, 9.99 is dry (fails Clean / Row)
  k.water.gal = MIN_FINISH_GAL;
  assert.equal(finishLoad(k).dry, false, '10.00 gal qualifies');
  k.water.gal = 9.99;
  assert.equal(finishLoad(k).dry, true, '9.99 gal is below MIN_FINISH_GAL');
  // Water recovery above 10 is resolved independently of missing attendant gear
  k.water.gal = 20;
  k.items.soap = false;
  const fl = finishLoad(k);
  assert.equal(fl.dry, false, 'water >= 10 is not dry even with missing gear');
  assert.deepEqual(fl.lost, ['soap'], 'missing gear tracked separately from water');
  heat.row.dq[k.id] = 'missing an attendant item';
  finishHeat(heat);
  assert.equal(heat.results.find((r) => r.human).dq, 'missing an attendant item');

  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b13w=' + Date.now());
    audio.initAudio({ sound: true, music: false, ambience: false, volume: 0.6 });
    audio.wakeAudio();

    // Verify descending dip contour vs ascending fill contour and zero forbidden names
    assert.equal('lowTen' in audio.SFX, false, 'CD-WF4-08 forbids lowTen');
    assert.ok(audio.SFX.dip && audio.SFX.fill, 'dip and fill cues exist');

    env.oscs.length = 0;
    audio.sfx('dip');
    const dipFreqs = env.oscs.map((o) => o.frequency.events[0][1]);
    assert.ok(dipFreqs.length >= 2 && dipFreqs[dipFreqs.length - 1] < dipFreqs[0] * 0.85, `dip descends (${dipFreqs.join(' -> ')})`);

    env.oscs.length = 0;
    audio.sfx('fill');
    const fillFreqs = env.oscs.map((o) => o.frequency.events[0][1]);
    assert.ok(fillFreqs.length >= 2 && fillFreqs[fillFreqs.length - 1] > fillFreqs[0] * 1.25, `fill ascends (${fillFreqs.join(' -> ')})`);
  } finally {
    env.restore();
  }
});
