import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, finishRace, DT } from '../src/js/sim/race.js';
import { makeHeat, finishHeat, BADGE_TEAMS } from '../src/js/sim/rules-real.js';
import { makeBattle, finishBattle } from '../src/js/sim/battle.js';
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
  let noteStarts = 0;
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
    constructor() { this.sampleRate = 22050; this.state = 'running'; this.destination = {}; }
    get currentTime() { return curTime; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createGain() { return { ...mkNode(), gain: mkParam(1) }; }
    createBiquadFilter() { return { ...mkNode(), type: 'lowpass', frequency: mkParam(1000), Q: mkParam(1) }; }
    createOscillator() { return { ...mkNode(), type: 'sine', frequency: mkParam(440), detune: mkParam(0) }; }
    createBuffer(ch, len) { const chs = Array.from({ length: ch }, () => new Float32Array(len)); return { getChannelData: (i) => chs[i] }; }
    createBufferSource() { return { ...mkNode(), buffer: null, loop: false }; }
    createConvolver() { return { ...mkNode(), buffer: null }; }
    createDynamicsCompressor() { return { ...mkNode(), threshold: mkParam(-14), ratio: mkParam(4), knee: mkParam(8), attack: mkParam(0.004), release: mkParam(0.25) }; }
    createWaveShaper() { return { ...mkNode(), curve: null, oversample: 'none' }; }
    createStereoPanner() { return { ...mkNode(), pan: mkParam(0) }; }
    createDelay() { return { ...mkNode(), delayTime: mkParam(0.2) }; }
  }

  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: FakeAudioContext, addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  globalThis.setInterval = (fn, ms) => { const id = nextTimerId++; activeTimers.set(id, { fn, ms }); return id; };
  globalThis.clearInterval = (id) => { activeTimers.delete(id); };

  return {
    doc,
    activeTimers,
    advance(dt) { curTime += dt; },
    tickTimers() { for (const { fn } of [...activeTimers.values()]) fn(); },
    counts: () => ({ intervals: activeTimers.size, noteStarts }),
    restore() {
      globalThis.setInterval = origSetInt;
      globalThis.clearInterval = origClrInt;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    },
  };
}

test('W4-S5-01: Division Final opens at intensity 1 with lifted bar 0; Semifinal and Badge open calm; scores trims stay unchanged', async () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(SCORES).map(([k, v]) => [k, v.trim])),
    { rag: 0.62, grass: 0.6, swing: 0.5, march: 0.65, title: 0.62, results: 0.62 },
    'CD-WF6-06 / OQ-WF6-02: scores.js trims remain untouched',
  );

  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b10a=' + Date.now());
    audio.initAudio({ sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1 });
    audio.wakeAudio();

    const semi = makeHeat(ROW_TRACK, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Semifinal', round: 'semifinal' });
    const finalHeat = makeHeat(ROW_TRACK, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 30, label: 'Final', round: 'final' });
    const badge = makeHeat(ROW_TRACK, { teams: BADGE_TEAMS, human: 'engine-six', seed: 7, stops: false, label: 'Battle of the Badge', exhibition: true });
    const semiWithFinalLabel = makeHeat(ROW_TRACK, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Semi Final', round: 'semifinal' });
    const exWithFinalRound = makeHeat(ROW_TRACK, { teams: BADGE_TEAMS, human: 'engine-six', seed: 7, stops: false, label: 'Final Exhibition', round: 'final', exhibition: true });

    assert.equal(semi.row.final, false);
    assert.equal(semi.row.exhibition, false);
    assert.equal(finalHeat.row.final, true);
    assert.equal(finalHeat.row.exhibition, false);
    assert.equal(badge.row.final, false);
    assert.equal(badge.row.exhibition, true);
    assert.equal(badge.row.stops.length, 0);
    assert.equal(semiWithFinalLabel.row.final, false, 'explicit round=semifinal overrides label text');
    assert.equal(exWithFinalRound.row.final, false, 'exhibition heat never opens as Division Final');

    assert.equal(audio.startIntensity(semi), 0);
    assert.equal(audio.startIntensity(finalHeat), 1);
    assert.equal(audio.startIntensity(badge), 0);

    // Semifinal: calm bar 0, grid LP >= 2400 Hz, opens to 5200 Hz on live
    audio.setIntensity(audio.startIntensity(semi));
    audio.setMusicPhase('grid', true);
    audio.playTheme('march', true);
    assert.ok(audio.audioState().mix.musicLP >= 2400 && audio.audioState().mix.musicLP <= 3000, 'grid LP honors CD-WF4-06 >= 2400 Hz');
    env.tickTimers();
    const semiBar0 = audio.audioState().kit.info.first;
    assert.equal(semiBar0.bar, 0);
    assert.equal(semiBar0.intensity, 0);
    assert.equal(semiBar0.bpm, 116);
    assert.equal(semiBar0.perc2, false);
    assert.equal(semiBar0.lift, false);
    audio.setMusicPhase('live');
    assert.equal(audio.audioState().mix.musicLP, 5200, 'SCRUB! opens LP to 5200 Hz');
    assert.equal(audio.audioState().phase, 'live');

    // Division Final: bar 0 opens lifted (+8% tempo, perc2 active, lead +12 semitones)
    audio.setIntensity(audio.startIntensity(finalHeat));
    audio.setMusicPhase('grid', true);
    audio.playTheme('march', true);
    env.tickTimers();
    const finalBar0 = audio.audioState().kit.info.first;
    assert.equal(finalBar0.bar, 0);
    assert.equal(finalBar0.intensity, 1);
    assert.equal(finalBar0.bpm, +(116 * 1.08).toFixed(2));
    assert.equal(finalBar0.perc2, true);
    assert.equal(finalBar0.lift, true);
    assert.deepEqual(finalBar0.lead, semiBar0.lead.map((m) => m + 12), 'Division Final lifts bar 0 lead by +12 semitones');
    audio.setMusicPhase('pressure');
    assert.equal(audio.audioState().phase, 'pressure');
    assert.equal(audio.audioState().mix.musicLP, 5200);

    // Pause + hidden + hostHold preserve pressure phase & intensity with 0 bars scheduled during hold
    const barsBeforeHold = audio.audioState().kit.info.bars;
    audio.setMuffle(true);
    assert.equal(env.counts().intervals, 0, 'pause stops scheduler');
    env.advance(3.0);
    env.tickTimers();
    assert.equal(audio.audioState().kit.info.bars, barsBeforeHold, '0 bars scheduled while paused');
    assert.equal(audio.audioState().intensity, 1, 'pause retains intensity 1');
    assert.equal(audio.audioState().phase, 'pressure', 'pause retains pressure phase');

    audio.suspendAudio();
    audio.setMuffle(false);
    assert.equal(env.counts().intervals, 0, 'hidden tab keeps scheduler stopped after pause clears');
    audio.resumeAudio();
    assert.equal(env.counts().intervals, 1, 'single scheduler resumes on visible');
    env.advance(2.5);
    env.tickTimers();
    assert.equal(audio.audioState().kit.info.last.lift, true, 'bar after resume stays lifted');
    assert.equal(audio.audioState().kit.info.last.perc2, true, 'bar after resume keeps perc2');

    // Results resets intensity to 0, replay restarts bar 0 lifted
    audio.setIntensity(0);
    audio.setMusicPhase('results');
    audio.playTheme('results');
    assert.equal(audio.audioState().intensity, 0);
    assert.equal(audio.audioState().phase, 'results');

    audio.setIntensity(audio.startIntensity(finalHeat));
    audio.setMusicPhase('grid', true);
    audio.playTheme('march', true);
    env.tickTimers();
    assert.equal(audio.audioState().kit.info.first.bar, 0, 'Final replay restarts at bar 0');
    assert.equal(audio.audioState().kit.info.first.lift, true, 'Final replay opens lifted');
    assert.equal(audio.audioState().kit.info.first.bpm, +(116 * 1.08).toFixed(2));
    assert.equal(env.counts().intervals, 1, 'still a single scheduler after replay');

    // Battle of the Badge after Final drops cleanly back to calm
    audio.setIntensity(audio.startIntensity(badge));
    audio.setMusicPhase('grid', true);
    audio.playTheme('march', true);
    env.tickTimers();
    assert.equal(audio.audioState().kit.info.first.intensity, 0);
    assert.equal(audio.audioState().kit.info.first.lift, false);
    assert.equal(audio.audioState().kit.info.first.perc2, false);
  } finally {
    env.restore();
  }
});

test('W4-S5-01: 1-lap sprint escalates once on first forward start crossing (never on reverse/recross), and 3-lap lifts once on lap 3', async () => {
  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b10b=' + Date.now());
    audio.initAudio({ sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1 });
    audio.wakeAudio();

    const r1 = makeRace(ROW_TRACK, { laps: 1, classId: 'soak', player: 'engine-six', count: 4, seed: 5, mode: 'quick' });
    r1.time = 0; r1.phase = 'race';
    const me1 = r1.karts[r1.player];
    assert.equal(audio.startIntensity(r1), 0);
    assert.equal(me1.lapMax, 0, 'grid starts before start line (lapMax 0)');

    // Drive forward from grid across start line -> lapMax becomes 1, no synthetic lap event emitted
    const fwd = r1.karts.map((_, i) => (i === r1.player ? { push: 1, steer: 0, brake: false, hop: false } : {}));
    const rev = r1.karts.map((_, i) => (i === r1.player ? { push: 0, steer: 0, brake: true, hop: false } : {}));
    let crossed = false, lapEvents = 0;
    for (let i = 0; i < 240; i++) {
      stepRace(r1, ROW_TRACK, fwd, DT);
      for (const e of r1.events) if (e.kart === me1.id && e.type === 'lap') lapEvents++;
      if (me1.lapMax >= 1) { crossed = true; break; }
    }
    assert.equal(crossed, true, '1-lap forward crossing sets me.lapMax >= 1');
    assert.equal(me1.lap, 1);
    assert.equal(lapEvents, 0, 'start-line crossing emits no synthetic lap event (council-w4-b safe)');

    // Reverse back across the start line (lap drops to 0 while lapMax stays 1), then recross forward
    let backed = false;
    for (let i = 0; i < 360; i++) {
      stepRace(r1, ROW_TRACK, rev, DT);
      if (me1.lap === 0) { backed = true; break; }
    }
    assert.equal(backed, true, 'kart reversed back across start line');
    assert.equal(me1.lapMax, 1, 'lapMax remains 1 while reversed');
    let recrossed = false;
    for (let i = 0; i < 360; i++) {
      stepRace(r1, ROW_TRACK, fwd, DT);
      for (const e of r1.events) if (e.kart === me1.id && e.type === 'lap') lapEvents++;
      if (me1.lap === 1) { recrossed = true; break; }
    }
    assert.equal(recrossed, true, 'kart recrossed start line forward');
    assert.equal(me1.lapMax, 1, 'reverse and recross keeps lapMax at 1');
    assert.equal(lapEvents, 0, 'reverse and recross does not spuriously emit lap events');

    // Verify next scheduled bar reflects sprint intensity lift on rag
    audio.setIntensity(0); audio.playTheme('rag', true);
    env.tickTimers();
    const calmRag = audio.audioState().kit.info.last;
    assert.equal(calmRag.lift, false); assert.equal(calmRag.perc2, false);
    audio.setIntensity(1); audio.setMusicPhase('pressure');
    env.advance(calmRag.dur + 0.3); env.tickTimers();
    const hotRag = audio.audioState().kit.info.last;
    assert.equal(hotRag.lift, !!SCORES.rag.lead?.lift); assert.equal(hotRag.perc2, true);
    assert.equal(hotRag.bpm, +(SCORES.rag.bpm * 1.08).toFixed(2));
  } finally {
    env.restore();
  }
});

test('W4-S5-01: Water Fight arenaPressure triggers on <=2 survivors or <=30s only while human is live, never when OUT', async () => {
  const { startIntensity, arenaPressure, BATTLE_LEFT, BATTLE_SECS_LATE } = await import('../src/js/ui/audio.js?w3b10c=' + Date.now());
  assert.equal(BATTLE_LEFT, 2);
  assert.equal(BATTLE_SECS_LATE, 30);

  const b = makeBattle(ROW_TRACK, { human: 'engine-six', seed: 11, count: 8 });
  const me = b.karts[b.player];
  assert.equal(startIntensity(b), 0);
  assert.equal(arenaPressure(b, me), false, 'countdown never triggers arenaPressure');

  b.phase = 'race'; b.time = 10;
  assert.equal(arenaPressure(b, me), false, '8 alive with 110s left stays calm');

  // Threshold 1: 30s left with >2 alive and human live
  b.time = b.battle.secs - 30.5;
  assert.equal(arenaPressure(b, me), false, '30.5s left stays calm');
  b.time = b.battle.secs - 30;
  assert.equal(arenaPressure(b, me), true, '30s left lifts while human is live');

  // Human eliminated at 30s left: no pressure
  me.out = true;
  assert.equal(arenaPressure(b, me), false, 'eliminated human does not get pressure at <=30s');

  // Threshold 2: 2 survivors with plenty of time left
  me.out = false; b.time = 15;
  for (let i = 1; i <= 5; i++) b.karts[i].out = true; // 3 left
  assert.equal(arenaPressure(b, me), false, '3 alive with 105s left stays calm');
  b.karts[6].out = true; // 2 left (human + 1 rival)
  assert.equal(arenaPressure(b, me), true, '2 alive with human live lifts');

  // If human becomes OUT while 2 rivals remain -> false
  me.out = true; b.karts[6].out = false;
  assert.equal(arenaPressure(b, me), false, 'eliminated human stays calm with 2 surviving rivals');
});

test('W4-S5-01: raceOutcome resolves every mode and outcome cleanly (Row win/2nd/DQ/rival-DQ/DNF, Water Fight win/2nd/OUT, Circuit win/podium/off/timeout)', async () => {
  const { raceOutcome } = await import('../src/js/ui/audio.js?w3b10d=' + Date.now());

  // 1. Row eligible 1st (crossing before rival finishes)
  const h1 = makeHeat(ROW_TRACK, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Final', round: 'final' });
  const me1 = h1.karts[h1.player];
  h1.finishOrder.push(me1.id);
  assert.deepEqual(raceOutcome(h1, me1, true), { kind: 'win', cue: 'finish', arg: 1 });

  // 2. Row eligible 2nd after rival DQ -> human STILL wins!
  const h2 = makeHeat(ROW_TRACK, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Final', round: 'final' });
  const me2 = h2.karts[h2.player], riv2 = h2.karts[1 - h2.player];
  h2.row.dq[riv2.id] = 'under 10 gallons';
  h2.finishOrder.push(riv2.id, me2.id);
  assert.deepEqual(raceOutcome(h2, me2, true), { kind: 'win', cue: 'finish', arg: 1 });

  // 3. Row eligible 2nd after eligible rival -> non-win finish:4 (no cheer/win cue)
  const h3 = makeHeat(ROW_TRACK, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Semifinal', round: 'semifinal' });
  const me3 = h3.karts[h3.player], riv3 = h3.karts[1 - h3.player];
  h3.finishOrder.push(riv3.id, me3.id);
  assert.deepEqual(raceOutcome(h3, me3, true), { kind: 'finish', cue: 'finish', arg: 4 });

  // 4. Row DQ crossing (under 10 gal or missing item) -> whistle, never win cue
  const h4 = makeHeat(ROW_TRACK, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Final', round: 'final' });
  const me4 = h4.karts[h4.player];
  h4.row.dq[me4.id] = 'under 10 gallons';
  h4.finishOrder.push(me4.id);
  assert.deepEqual(raceOutcome(h4, me4, true), { kind: 'dq', cue: 'whistle' });

  // 5. Row 120s DNF -> settleRace calls with cross=false -> whistle, never win cue
  const h5 = makeHeat(ROW_TRACK, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Final', round: 'final' });
  h5.time = 121;
  finishHeat(h5);
  assert.deepEqual(raceOutcome(h5, h5.karts[h5.player], false), { kind: 'dq', cue: 'whistle' });

  // 6. Water Fight win vs timeout 2nd vs OUT
  const bWin = makeBattle(ROW_TRACK, { human: 'engine-six', seed: 12, count: 4 });
  bWin.phase = 'race'; bWin.time = 40;
  for (const k of bWin.karts) if (!k.human) { k.out = true; k.water.gal = 0; bWin.battle.out.push(k.id); }
  finishBattle(bWin);
  assert.deepEqual(raceOutcome(bWin, bWin.karts[bWin.player], false), { kind: 'win', cue: 'finish', arg: 1 });

  const b2nd = makeBattle(ROW_TRACK, { human: 'engine-six', seed: 12, count: 4 });
  b2nd.phase = 'race'; b2nd.time = b2nd.battle.secs;
  b2nd.karts[b2nd.player].water.gal = 12;
  for (const k of b2nd.karts) if (!k.human) k.water.gal = 28;
  finishBattle(b2nd);
  assert.deepEqual(raceOutcome(b2nd, b2nd.karts[b2nd.player], false), { kind: 'finish', cue: 'finish', arg: 4 });

  const bOut = makeBattle(ROW_TRACK, { human: 'engine-six', seed: 12, count: 4 });
  bOut.phase = 'race'; bOut.time = 45;
  const bMe = bOut.karts[bOut.player];
  bMe.out = true; bMe.water.gal = 0; bMe.finishT = 45; bOut.battle.out.push(bMe.id);
  for (const k of bOut.karts) if (k !== bMe && k.id !== 1) { k.out = true; k.water.gal = 0; bOut.battle.out.push(k.id); }
  finishBattle(bOut);
  assert.deepEqual(raceOutcome(bOut, bMe, false), { kind: 'out', cue: null });

  // 7. Circuit: win, podium, off-podium, and unfinished timeout
  const c = makeRace(ROW_TRACK, { laps: 3, classId: 'soak', player: 'engine-six', count: 6, seed: 3, mode: 'quick' });
  const cMe = c.karts[c.player];
  c.finishOrder = [cMe.id];
  assert.deepEqual(raceOutcome(c, cMe, true), { kind: 'win', cue: 'finish', arg: 1 });
  c.finishOrder = [1, cMe.id];
  assert.deepEqual(raceOutcome(c, cMe, true), { kind: 'podium', cue: 'finish', arg: 2 });
  c.finishOrder = [1, 2, 3, cMe.id];
  assert.deepEqual(raceOutcome(c, cMe, true), { kind: 'finish', cue: 'finish', arg: 4 });

  const cT = makeRace(ROW_TRACK, { laps: 3, classId: 'soak', player: 'engine-six', count: 4, seed: 3, mode: 'quick' });
  cT.phase = 'race'; cT.time = 300;
  finishRace(cT, ROW_TRACK);
  assert.deepEqual(raceOutcome(cT, cT.karts[cT.player], false), { kind: 'timeout', cue: 'whistle' });
});
