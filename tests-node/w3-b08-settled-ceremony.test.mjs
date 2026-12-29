// W3-B08 (W5-S4-04 / motion-settled-once): unit verification of immediate settlement
// (zero 1200ms/1500ms/300ms setTimeout holds), live ceremony/record audio cancellation,
// outcome-qualified ceremony/podium/banner gating, cached panel rect refit (zero per-frame
// layout reads), Reduced Motion zero podium confetti, and clean departure cleanup.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { initAudio, wakeAudio, sfx, stopCeremonyAudio, suspendAudio, audioState } from '../src/js/ui/audio.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function withAudioSpy(fn) {
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let stopped = 0, disconnected = 0, canceled = 0;
  const mkParam = (v = 0) => ({
    value: v,
    setValueAtTime(x) { this.value = x; },
    linearRampToValueAtTime(x) { this.value = x; },
    exponentialRampToValueAtTime(x) { this.value = x; },
    setTargetAtTime(x) { this.value = x; },
    cancelScheduledValues() { canceled++; },
  });
  const mkSrc = () => ({
    connect() {},
    disconnect() { disconnected++; },
    start() {},
    stop(t) { if (t === 1) stopped++; },
  });
  class FakeAudioContext {
    constructor() { this.sampleRate = 22050; this.state = 'running'; this.destination = {}; this.currentTime = 1; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createGain() { return { connect() {}, disconnect() { disconnected++; }, gain: mkParam(1) }; }
    createBiquadFilter() { return { connect() {}, disconnect() {}, type: 'lowpass', frequency: mkParam(1000), Q: mkParam(1) }; }
    createOscillator() { return { ...mkSrc(), type: 'sine', frequency: mkParam(440), detune: mkParam(0) }; }
    createBuffer(ch, len) { const a = Array.from({ length: ch }, () => new Float32Array(len)); return { getChannelData: (i) => a[i] }; }
    createBufferSource() { return { ...mkSrc(), buffer: null, loop: false }; }
    createConvolver() { return { connect() {}, disconnect() {}, buffer: null }; }
    createDynamicsCompressor() { return { connect() {}, disconnect() {}, threshold: mkParam(-14), ratio: mkParam(4), knee: mkParam(8), attack: mkParam(0.004), release: mkParam(0.25) }; }
    createWaveShaper() { return { connect() {}, disconnect() {}, curve: null, oversample: 'none' }; }
    createStereoPanner() { return { connect() {}, disconnect() {}, pan: mkParam(0) }; }
    createDelay() { return { connect() {}, disconnect() {}, delayTime: mkParam(0.2) }; }
  }
  const win = { AudioContext: FakeAudioContext, addEventListener() {}, removeEventListener() {} };
  const doc = { hidden: false, addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
  try {
    initAudio({ sound: true, music: false, ambience: false });
    wakeAudio();
    return fn({ counts: () => ({ stopped, disconnected, canceled }) });
  } finally {
    stopCeremonyAudio();
    suspendAudio();
    if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
    if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
  }
}

function loadFinaleSandbox({ reducedMotion = false, tier = 'medium' } = {}) {
  let bursts = 0, clearRaceCalls = 0, rectCalls = 0, viewOffsetCalls = 0, roDisconnected = 0, removedResize = 0;
  let panelRect = { left: 16, right: 620, top: 80, bottom: 720, width: 604, height: 640 };
  const winEvents = new Map();
  let roCb = null;

  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { return this.set(v.x, v.y, v.z); }
    clone() { return new Vec3(this.x, this.y, this.z); }
    negate() { return this.set(-this.x, -this.y, -this.z); }
    cross() { return this; }
    normalize() { return this; }
    multiplyScalar() { return this; }
    addScaledVector() { return this; }
  }
  class Quat {
    clone() { return new Quat(); }
    copy() { return this; }
    slerp() { return this; }
  }
  class Obj3 {
    constructor() { this.children = []; this.position = new Vec3(); this.rotation = { x: 0, y: 0, z: 0 }; this.userData = {}; this.visible = true; }
    add(o) { this.children.push(o); }
    remove(o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); }
    updateMatrixWorld() {}
  }
  class BufGeo {
    constructor() { this.attributes = { position: { count: 24, needsUpdate: false }, normal: { getY: () => 1, getZ: () => 0 } }; }
    setAttribute(k, v) { this.attributes[k] = v; }
    translate() {}
    dispose() {}
  }
  const THREE = {
    Vector3: Vec3,
    Color: class { set() { return this; } multiplyScalar() { return this; } },
    BufferGeometry: BufGeo,
    BoxGeometry: BufGeo,
    PlaneGeometry: BufGeo,
    BufferAttribute: class { constructor(a) { this.array = a; } setUsage() { return this; } },
    Float32BufferAttribute: class {},
    InstancedBufferAttribute: class { setUsage() { return this; } },
    DynamicDrawUsage: 1,
    DoubleSide: 2,
    NoColorSpace: 0,
    ShaderMaterial: class { constructor(o) { this.uniforms = o.uniforms; } dispose() {} },
    MeshBasicMaterial: class { dispose() {} },
    CanvasTexture: class { dispose() {} },
    Points: class extends Obj3 { constructor(g, m) { super(); this.geometry = g; this.material = m; } },
    Mesh: class extends Obj3 { constructor(g, m) { super(); this.geometry = g; this.material = m; } },
    Group: class extends Obj3 {},
    Box3: class { setFromObject() { return this; } getSize(v) { return v.set(4, 4, 4); } getCenter(v) { return v.set(0, 2, 0); } max = { y: 4 }; },
  };

  const panelEl = {
    isConnected: true,
    getBoundingClientRect() { rectCalls++; return { ...panelRect }; },
    setAttribute() {},
  };
  const cam = {
    position: new Vec3(0, 5, -10),
    quaternion: new Quat(),
    far: 300,
    fov: 55,
    lookAt() {},
    setViewOffset() { viewOffsetCalls++; },
    clearViewOffset() {},
  };
  const scene = new Obj3();
  const App = {
    scene: 'race',
    time: 0,
    motionTime: 0,
    tier,
    reducedMotion,
    glLost: false,
    hostHold: false,
    visualHold: false,
    paused: false,
    resumeT: 0,
    testPaused: false,
    clock: null,
    mirror: false,
    world: new Obj3(),
    track: {
      id: 'bathhouse-row',
      length: 500,
      json: { env: {}, props: [] },
      at: () => ({ wl: 6, wr: 6, tx: 0, tz: 1, s: 16 }),
      point: (s, d) => ({ x: d, y: 0, z: s }),
      heightAt: () => 0,
      surface: () => ({ h: 0 }),
    },
    views: [{ mesh: { visible: true }, shadow: { visible: true } }],
    footBlobs: { set() {} },
    fx: { burst() { bursts++; }, clearRace() { clearRaceCalls++; } },
    renderer: { scene, camera: cam, baseFov: 55, size: { w: 1280, h: 800 }, render() {} },
    screens: {
      cur: null,
      app: { banner: null },
      root: { querySelector: () => panelEl },
      show(name) { this.cur = name; },
      hide() { this.cur = null; },
    },
    race: null,
  };
  class KartView {
    constructor() { this.mesh = new Obj3(); this.shadow = new Obj3(); this.geo = { dispose() {} }; }
    update() {}
  }
  const canvasMock = () => ({
    width: 0, height: 0,
    getContext: () => ({
      createRadialGradient: () => ({ addColorStop() {} }),
      fillRect() {}, strokeText() {}, fillText() {},
    }),
  });
  const win = {
    THREE,
    TR_APP: { App, KartView },
    innerWidth: 1280,
    innerHeight: 800,
    ResizeObserver: class {
      constructor(cb) { roCb = cb; }
      observe() {}
      disconnect() { roDisconnected++; }
    },
    addEventListener(e, fn) { if (!winEvents.has(e)) winEvents.set(e, new Set()); winEvents.get(e).add(fn); },
    removeEventListener(e, fn) { if (winEvents.get(e)?.delete(fn) && e === 'resize') removedResize++; },
    document: {
      hidden: false,
      body: { dataset: {} },
      fonts: { ready: Promise.resolve() },
      createElement: () => canvasMock(),
      querySelector: (s) => (s === '.panel.results' ? panelEl : null),
    },
    console,
  };
  win.window = win;
  const src = fs.readFileSync(path.join(ROOT, 'assets/finale.js'), 'utf8');
  vm.runInNewContext(src, win, { filename: 'assets/finale.js' });
  return {
    win, App,
    setRect: (r) => { panelRect = r; },
    triggerResize: (w, h) => { win.innerWidth = w; win.innerHeight = h; for (const fn of (winEvents.get('resize') || [])) fn(); },
    triggerRO: () => roCb?.(),
    metrics: () => ({ bursts, clearRaceCalls, rectCalls, viewOffsetCalls, roDisconnected, removedResize }),
  };
}

test('W5-S4-04: stopCeremonyAudio cancels active & scheduled finish/record/trophy/unlock voices while sparing UI cues', () => {
  withAudioSpy(({ counts }) => {
    sfx('tick');
    sfx('confirm', false);
    assert.equal(audioState().cereLive, 0, 'menu UI cues are not tracked as ceremony voices');

    sfx('finish', 1);
    sfx('record');
    sfx('unlock');
    const liveBefore = audioState().cereLive;
    assert.ok(liveBefore >= 12, `expected active/scheduled ceremony voices, got ${liveBefore}`);

    const stoppedN = stopCeremonyAudio();
    assert.ok(stoppedN >= 12, 'stopCeremonyAudio returns canceled voice count');
    assert.equal(audioState().cereLive, 0, 'all ceremony/record/unlock voices cleared immediately');
    assert.equal(audioState().cereStops, 1);
    assert.ok(counts().stopped >= stoppedN && counts().canceled >= 1 && counts().disconnected >= stoppedN);
  });
});

test('W5-S4-04: main.js settleRace removes 1200ms/1500ms/300ms setTimeout holds and hooks departure cancellation + hostHold refit', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/js/main.js'), 'utf8');
  const settleMatch = mainSrc.match(/function settleRace\([\s\S]*?\n\}\n/);
  assert.ok(settleMatch, 'found settleRace in main.js');
  assert.doesNotMatch(settleMatch[0], /setTimeout\s*\(/, 'settleRace must not delay results or rowResult with setTimeout');
  assert.match(settleMatch[0], /if\s*\(r\.mode === 'row'\)\s*\{\s*onHeatDone\(r\);\s*return;\s*\}/);
  assert.match(settleMatch[0], /show\('results',/);
  assert.match(mainSrc, /stopCeremonyAudio\(\)/);
  assert.match(mainSrc, /TR_FINALE\?\.endCeremony/);
  assert.match(mainSrc, /TR_FINALE\?\.refitPodium\?\.\(\)/);
});

test('W5-S4-04: finale.js qualifies ceremony/podium by actual outcome, caches panel rect (zero per-frame reads), suppresses Reduced Motion podium confetti, and cleans up on departure', () => {
  // 1. Disqualified / OUT / estimated outcomes never launch podium, victory banner, or confetti
  const sb = loadFinaleSandbox({ reducedMotion: false });
  const { App, win } = sb;
  const mkRows = (humanPatch) => [
    { place: 1, team: 'engine-six', human: false, out: false, estimated: false, dq: false, eligible: true },
    { place: 2, team: 'lather-linen', human: true, out: false, estimated: false, dq: false, eligible: true, ...humanPatch },
    { place: 3, team: 'velvet-mob', human: false, out: false, estimated: false, dq: false, eligible: true },
  ];
  for (const patch of [{ out: true }, { estimated: true }, { dq: true }, { eligible: false }]) {
    const rows = mkRows(patch);
    App.race = { mode: 'battle', battle: !!patch.out, phase: 'done', player: 0, finishOrder: [0], karts: [{ id: 0, place: 2, finished: true, out: !!patch.out, x: 0, y: 0, z: 0, s: 10 }], results: rows };
    App.screens.show('results', { mode: App.race.mode, results: rows });
    App.time += 0.1; App.renderer.render(0);
    const st = win.TR_FINALE.state();
    assert.equal(st.podium, null, `no podium for unqualified outcome ${JSON.stringify(patch)}`);
    assert.equal(st.ceremony, null, `no finish ceremony for unqualified outcome ${JSON.stringify(patch)}`);
    assert.equal(App.screens.app.banner, null, `no victory/podium banner for unqualified outcome ${JSON.stringify(patch)}`);
    assert.equal(sb.metrics().bursts, 0, `zero confetti for unqualified outcome ${JSON.stringify(patch)}`);
  }

  // 2. Qualified Quick Race opens podium with cached panel rect -> zero per-frame layout reads across 60 frames, immediate refit on resize/RO, clean teardown on departure
  const qRows = [
    { place: 1, team: 'engine-six', human: true, out: false, estimated: false, dq: false, eligible: true },
    { place: 2, team: 'lather-linen', human: false, out: false, estimated: false, dq: false, eligible: true },
    { place: 3, team: 'velvet-mob', human: false, out: false, estimated: false, dq: false, eligible: true },
  ];
  App.race = { mode: 'quick', battle: false, phase: 'done', player: 0, finishOrder: [0, 1, 2], karts: [{ id: 0, place: 1, finished: true, out: false, x: 0, y: 0, z: 0, s: 10 }], results: qRows };
  App.screens.show('results', { mode: 'quick', results: qRows });
  assert.equal(App.screens.app.banner, 'WINNER!');
  const readsAtOpen = sb.metrics().rectCalls;
  assert.equal(readsAtOpen, 1, 'panel rect read once on buildPodium');
  for (let i = 0; i < 60; i++) { App.time += 1 / 60; App.renderer.render(i); }
  assert.equal(sb.metrics().rectCalls, readsAtOpen, 'zero per-frame getBoundingClientRect() reads across 60 steady podium frames');
  assert.equal(win.TR_FINALE.state().podium.rectReads, 1);

  // Resize/rotation triggers immediate refit + new rect read
  const voBefore = sb.metrics().viewOffsetCalls;
  sb.setRect({ left: 0, right: 390, top: 340, bottom: 844, width: 390, height: 504 });
  sb.triggerResize(390, 844);
  assert.equal(sb.metrics().rectCalls, readsAtOpen + 1, 'resize updates cached panel rect immediately');
  assert.ok(sb.metrics().viewOffsetCalls > voBefore, 'resize immediately updates camera view offset');
  sb.triggerRO();
  assert.equal(sb.metrics().rectCalls, readsAtOpen + 2, 'ResizeObserver updates cached panel rect immediately');

  // Departure via hide() tears down podium, ResizeObserver, resize listeners, and clears ceremony FX
  App.screens.hide();
  assert.equal(win.TR_FINALE.state().podium, null, 'hide() tears down podium');
  assert.equal(win.TR_FINALE.state().ceremony, null, 'hide() clears ceremony');
  assert.equal(sb.metrics().roDisconnected, 1, 'ResizeObserver disconnected on departure');
  assert.equal(sb.metrics().removedResize, 1, 'window resize listener removed on departure');
  assert.ok(sb.metrics().clearRaceCalls >= 1, 'ceremony FX cleared on departure');
  assert.equal(App.views[0].mesh.visible, true, 'race views restored on departure');

  // 3. Reduced Motion: zero podium confetti bursts (even on 1st place!)
  const rm = loadFinaleSandbox({ reducedMotion: true });
  rm.App.race = { mode: 'quick', battle: false, phase: 'done', player: 0, finishOrder: [0, 1, 2], karts: [{ id: 0, place: 1, finished: true, out: false, x: 0, y: 0, z: 0, s: 10 }], results: qRows };
  rm.App.screens.show('results', { mode: 'quick', results: qRows });
  for (let i = 0; i < 30; i++) { rm.App.time += 1 / 60; rm.App.renderer.render(i); }
  assert.equal(rm.metrics().bursts, 0, 'Reduced Motion spawns zero podium confetti bursts');
  assert.ok(rm.win.TR_FINALE.state().podium !== null, 'Reduced Motion still presents settled static podium');
});
