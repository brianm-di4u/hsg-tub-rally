import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, DT } from '../src/js/sim/race.js';
import { incoming, projectThreat, stepItems, INCOMING_GAP } from '../src/js/sim/items.js';
import { ChaseCam } from '../src/js/gfx/camera.js';

const ROW_DATA = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));
const ROW_TRACK = new Track(ROW_DATA);

function makeAudioSpyEnv() {
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origSetInt = globalThis.setInterval, origClrInt = globalThis.clearInterval;
  let curTime = 1.0, nextId = 1;
  const timers = new Map();
  const mkParam = (v = 0) => ({ value: v, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const mkNode = (extra = {}) => ({ ...extra, connect() {}, disconnect() {}, start() {}, stop() {} });
  class FakeAudioContext {
    constructor() { this.sampleRate = 22050; this.state = 'running'; this.destination = {}; }
    get currentTime() { return curTime; }
    resume() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createGain() { return mkNode({ gain: mkParam(1) }); }
    createBiquadFilter() { return mkNode({ type: 'lowpass', frequency: mkParam(1000), Q: mkParam(1) }); }
    createOscillator() { return mkNode({ type: 'sine', frequency: mkParam(440), detune: mkParam(0) }); }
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
    restore() {
      globalThis.setInterval = origSetInt;
      globalThis.clearInterval = origClrInt;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    },
  };
}

function stageTwoDucks(v1 = 28, v2 = 28) {
  const race = makeRace(ROW_TRACK, { laps: 1, classId: 'soak', player: 'engine-six', seed: 42, count: 4 });
  race.phase = 'race';
  race.time = 5.0;
  const me = race.karts[race.player];
  const s0 = 120;
  const p = ROW_TRACK.point(s0, 0), c = ROW_TRACK.at(s0);
  me.s = s0; me.d = 0; me.x = p.x; me.y = p.y; me.z = p.z;
  me.yaw = Math.atan2(c.tx, c.tz); me.vf = 12; me.state = 'run'; me.shield = 3;
  me.warnT = -9;

  const mkDuck = (id, backM, v) => {
    const s = ROW_TRACK.wrapS(s0 - backM);
    const pt = ROW_TRACK.point(s, 0);
    return { id, type: 'duck', owner: 1, target: me.id, s, d: 0, x: pt.x, y: pt.y + 0.4, z: pt.z, v, ttl: 12, t: 0.2 };
  };
  race.items.live = [mkDuck(701, 8, v1), mkDuck(702, 24, v2)];
  return { race, me };
}

test('W4-S4-02 (tr_audio_second_threat): 8 m and 24 m two-duck 3-guard fixture warns both threats once across 0.7 s gap and suppresses canceled threats', () => {
  // Run 1: standard closing speed (nearer duck meets guard #1 early, 2nd duck survives past 0.7 s)
  const { race, me } = stageTwoDucks(28, 28);
  const alerts = [];
  let guard1BlockAt = null;
  let hudSawSecondBeforeGap = false;

  for (let step = 0; step < 120; step++) {
    me.events.length = 0;
    // Keep player advancing at 12 m/s along the straight
    me.s = ROW_TRACK.wrapS(me.s + me.vf * DT);
    const p = ROW_TRACK.point(me.s, 0);
    me.x = p.x; me.y = p.y; me.z = p.z;
    race.time += DT;
    stepItems(race, ROW_TRACK, [], DT);
    for (const e of me.events) {
      if (e.type === 'incoming') alerts.push({ step, t: race.time, id: e.id, dist: e.dist });
      if (e.type === 'blocked' && guard1BlockAt == null) guard1BlockAt = race.time;
    }
    const vis = incoming(race, me)[0];
    if (guard1BlockAt != null && alerts.length === 1 && vis?.id === 702) hudSawSecondBeforeGap = true;
  }

  assert.equal(alerts.length, 2, `both ducks alert once (got ${JSON.stringify(alerts)})`);
  assert.equal(alerts[0].id, 701, 'nearer 8 m duck alerts first');
  assert.equal(alerts[1].id, 702, 'second 24 m duck alerts once eligible');
  assert.ok(alerts[1].t - alerts[0].t >= INCOMING_GAP - 1e-6, `spacing ${alerts[1].t - alerts[0].t} >= ${INCOMING_GAP} s`);
  assert.ok(alerts[1].t - alerts[0].t < INCOMING_GAP + DT * 2, `second duck alerts at first eligible tick (${alerts[1].t - alerts[0].t} s)`);
  assert.equal(hudSawSecondBeforeGap, true, 'HUD immediately tracks second threat during gap before audio onset');
  assert.equal(me.shield, 1, 'two ducks consumed 2 of 3 guard layers');

  // Run 2: slower closing speed (duck 1 takes longer than 0.7 s to hit guard -> duck 2 alerts immediately upon becoming nearest)
  const slow = stageTwoDucks(19, 19);
  const slowAlerts = [];
  let slowBlockAt = null;
  for (let step = 0; step < 240; step++) {
    slow.me.events.length = 0;
    slow.me.s = ROW_TRACK.wrapS(slow.me.s + slow.me.vf * DT);
    const p = ROW_TRACK.point(slow.me.s, 0);
    slow.me.x = p.x; slow.me.y = p.y; slow.me.z = p.z;
    slow.race.time += DT;
    stepItems(slow.race, ROW_TRACK, [], DT);
    for (const e of slow.me.events) {
      if (e.type === 'incoming') slowAlerts.push({ step, t: slow.race.time, id: e.id });
      if (e.type === 'blocked' && slowBlockAt == null) slowBlockAt = slow.race.time;
    }
  }
  assert.equal(slowAlerts.length, 2, `slower closing speed still alerts both ducks once (${JSON.stringify(slowAlerts)})`);
  assert.equal(slowAlerts[0].id, 701);
  assert.equal(slowAlerts[1].id, 702);
  assert.ok(slowBlockAt - slowAlerts[0].t > INCOMING_GAP, 'slow duck 1 hits guard after 0.7 s');
  assert.ok(Math.abs(slowAlerts[1].t - slowBlockAt) <= DT * 2, 'slow duck 2 alerts right when duck 1 clears');

  // Run 3: cancel duck 2 before the 0.7 s gap expires -> zero alert for duck 2
  const cancel = stageTwoDucks(28, 28);
  const cancelAlerts = [];
  for (let step = 0; step < 90; step++) {
    cancel.me.events.length = 0;
    cancel.me.s = ROW_TRACK.wrapS(cancel.me.s + cancel.me.vf * DT);
    const p = ROW_TRACK.point(cancel.me.s, 0);
    cancel.me.x = p.x; cancel.me.y = p.y; cancel.me.z = p.z;
    cancel.race.time += DT;
    // Cancel duck 2 at ~0.40 s before 0.7 s gap expires
    if (step === 24) {
      const d2 = cancel.race.items.live.find((o) => o.id === 702);
      if (d2) d2.dead = true;
    }
    stepItems(cancel.race, ROW_TRACK, [], DT);
    for (const e of cancel.me.events) if (e.type === 'incoming') cancelAlerts.push({ step, t: cancel.race.time, id: e.id });
  }
  assert.equal(cancelAlerts.length, 1, 'canceled second duck stays silent');
  assert.equal(cancelAlerts[0].id, 701);
  assert.equal(incoming(cancel.race, cancel.me).length, 0, 'no live incoming threat remains after cancel');
});

test('W4-S4-02 (tr_audio_rear_view): HUD projectThreat and audio rival spatial pan agree across forward, rear-view damping, and Mirror', async () => {
  const env = makeAudioSpyEnv();
  try {
    const audio = await import('../src/js/ui/audio.js?w3b13t=' + Date.now());
    audio.initAudio({ sound: true, music: false, ambience: false, volume: 0.6 });
    audio.wakeAudio();

    const fakeCam = { position: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } }, fov: 62, lookAt() {}, rotateX() {}, rotateZ() {}, updateProjectionMatrix() {} };
    const cam = new ChaseCam(fakeCam);
    const me = { id: 0, x: 0, z: 0, yaw: 0, vf: 14, yawRate: 0, drift: 0, boostT: 0, air: false };
    const pose = { x: 0, y: 0, z: 0, yaw: 0 };
    // Lateral threat and rival 10 m to kart-right (-X when facing +Z)
    const threat = { id: 801, type: 'soap', dist: 10, dx: -10, dz: 0, along: 0, side: 10 };
    const rival = { id: 1, x: -10, z: 0, yaw: 0 };

    const checkAgreement = (view, mirror, label) => {
      const p = projectThreat(threat, view, mirror);
      // Exact same listener formula as main.js syncListener(view)
      audio.setListener(mirror ? view.fz : -view.fz, mirror ? -view.fx : view.fx);
      audio.rivalEvent(me, rival, { type: 'use', item: 'soap', action: 'drop' }, 5.0);
      const last = audio.audioState().cues.at(-1);
      const m = last.match(/^soap@(-?[\d.]+)\*/);
      assert.ok(m, `${label}: rival cue pan logged (${last})`);
      const rivalPan = Number(m[1]);
      assert.ok(Math.abs(rivalPan - p.pan) <= 0.02, `${label}: rival pan (${rivalPan}) matches projectThreat pan (${p.pan.toFixed(3)})`);
      return { edge: p.edge, pan: p.pan, rivalPan };
    };

    // Forward -> rear-view sweep -> return sweep, normal & Mirror
    cam.update(me, pose, DT, { lookBack: false });
    const fwdNorm = checkAgreement({ fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) }, false, 'forward normal');
    assert.equal(fwdNorm.edge, 'right');
    assert.ok(fwdNorm.pan > 0.65);

    const fwdMir = checkAgreement({ fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) }, true, 'forward mirror');
    assert.equal(fwdMir.edge, 'left');
    assert.ok(fwdMir.pan < -0.65);

    // Damped sweep into rear view (check every step along the turn)
    for (let i = 0; i < 24; i++) {
      cam.update(me, pose, DT, { lookBack: true });
      const v = { fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) };
      checkAgreement(v, false, `rear sweep step ${i}`);
      checkAgreement(v, true, `rear sweep mirror step ${i}`);
    }
    const rearNorm = checkAgreement({ fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) }, false, 'rear settled normal');
    assert.equal(rearNorm.edge, 'left');
    assert.ok(rearNorm.pan < -0.65);
    const rearMir = checkAgreement({ fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) }, true, 'rear settled mirror');
    assert.equal(rearMir.edge, 'right');
    assert.ok(rearMir.pan > 0.65);

    // Return sweep back to forward
    for (let i = 0; i < 45; i++) {
      cam.update(me, pose, DT, { lookBack: false });
      checkAgreement({ fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) }, false, `return step ${i}`);
    }
    const retNorm = checkAgreement({ fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) }, false, 'return settled normal');
    assert.equal(retNorm.edge, 'right');
    assert.ok(retNorm.pan > 0.65);
  } finally {
    env.restore();
  }
});
