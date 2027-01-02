// W4-B08 (W6-S1-03 / podium-keeps-crossing-load): Podium crews render from frozen
// crossing water, actual team capacity, and gear mask across procedural & packed rigs,
// bone-dry/sliver/Water Fight cases, resize/suppression/restore, independent ceremony
// hop/sway, neutral preview fallback, and zero write-back into race state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, finishRace } from '../src/js/sim/race.js';
import { makeBattle, finishBattle } from '../src/js/sim/battle.js';
import { loadCrew, crewReady } from '../src/js/gfx/crew3d.js';
import { KartView, FootBlobs, solveWaterPose } from '../src/js/gfx/karts3d.js';
import { Geo } from '../src/js/gfx/geom.js';
import { worldMat } from '../src/js/gfx/brickmat.js';
import { initMaterials } from '../src/js/gfx/n64mat.js';
import { pixelText } from '../src/js/ui/pixelfont.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THREE = new Function(fs.readFileSync(path.join(ROOT, 'vendor', 'three-r186.min.js'), 'utf8') + '\nreturn THREE;')();
const FINALE_SRC = fs.readFileSync(path.join(ROOT, 'assets', 'finale.js'), 'utf8');
const ROW_TRACK = new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', 'bathhouse-row.json'), 'utf8')));

function makeCanvas() {
  const ctx = {
    clearRect() {}, fillRect() {}, strokeRect() {}, strokeText() {}, fillText() {},
    createRadialGradient() { return { addColorStop() {} }; },
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, rect() {}, clip() {},
    beginPath() {}, ellipse() {}, arc() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, closePath() {}, fill() {}, stroke() {},
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt',
  };
  return { width: 64, height: 64, getContext: () => ctx };
}

function setupRuntime(withCrew = true) {
  const win = { THREE };
  if (withCrew) {
    new Function('window', fs.readFileSync(path.join(ROOT, 'assets', 'crew.js'), 'utf8'))(win);
    new Function('window', fs.readFileSync(path.join(ROOT, 'assets', 'crew-prints.js'), 'utf8'))(win);
  }
  globalThis.window = win;
  globalThis.document = { createElement: () => makeCanvas() };
  globalThis.Image = class { decode() { return Promise.resolve(); } };
  globalThis.DecompressionStream = class {
    constructor() {
      const chunks = [];
      let doneRes;
      const done = new Promise((r) => { doneRes = r; });
      this.writable = new WritableStream({
        write(c) { chunks.push(Buffer.from(c)); },
        close() { doneRes(zlib.inflateRawSync(Buffer.concat(chunks))); },
      });
      this.readable = new ReadableStream({
        async start(ctrl) { ctrl.enqueue(new Uint8Array(await done)); ctrl.close(); },
      });
    }
  };
  initMaterials();
  return win;
}

function mountFinale({ track = ROW_TRACK, race, reducedMotion = false, vw = 1280, vh = 720, panelRect = { left: 16, right: 620, top: 80, bottom: 700, width: 604, height: 620 } }) {
  let curW = vw, curH = vh, curRect = panelRect;
  const dataset = {};
  const panelEl = { isConnected: true, getBoundingClientRect: () => curRect };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, vw / vh, 0.1, 450);
  const footBlobs = new FootBlobs(THREE, scene, 10);
  const capturedViews = [];
  const origSet = footBlobs.set.bind(footBlobs);
  footBlobs.set = (list) => { capturedViews.length = 0; capturedViews.push(...list); return origSet(list); };

  const App = {
    scene: 'race',
    race,
    raceOpts: { mode: race.battle ? 'battle' : 'quick', mirror: false },
    track,
    world: new THREE.Group(),
    views: [],
    footBlobs,
    renderer: { scene, camera, baseFov: 60, size: { w: vw, h: vh }, render() {} },
    fx: { burst() {}, clearRace() {} },
    screens: {
      cur: 'race',
      root: { querySelector: () => ({ setAttribute() {} }) },
      app: { banner: null },
      show(name) { this.cur = name; return true; },
      hide() { this.cur = null; },
    },
    time: 10, motionTime: 0, reducedMotion, tier: 'medium', mirror: false,
    paused: false, testPaused: false, visualHold: false, hostHold: false, resumeT: 0, camOverride: false,
  };
  const listeners = new Map();
  const ctx = {
    console, Math, Number, String, Array, Object, Float32Array, Uint8Array, THREE,
    get innerWidth() { return curW; },
    get innerHeight() { return curH; },
    addEventListener(k, fn) { if (!listeners.has(k)) listeners.set(k, new Set()); listeners.get(k).add(fn); },
    removeEventListener(k, fn) { listeners.get(k)?.delete(fn); },
    document: {
      body: { dataset },
      querySelector: (s) => (s === '.panel.results' ? panelEl : null),
      createElement: () => makeCanvas(),
      fonts: { ready: Promise.resolve() },
    },
    TR_APP: { App, KartView, setMirror: (on) => { App.mirror = !!on; }, worldMat, Geo, pixelText },
  };
  ctx.window = ctx;
  globalThis.document = ctx.document;
  vm.createContext(ctx);
  vm.runInContext(FINALE_SRC, ctx);

  const step = (dt = 0) => { App.time += dt; App.motionTime += dt; App.renderer.render(App.time); };
  const resize = (w, h, rect) => {
    curW = w; curH = h; curRect = rect;
    camera.aspect = w / h; camera.updateProjectionMatrix();
    for (const fn of (listeners.get('resize') || [])) fn();
  };
  return { App, scene, camera, capturedViews, step, resize, finale: ctx.TR_FINALE };
}

function cargoCollapsed(geo, slotIdx) {
  const pos = geo.attributes.position.array;
  const nodes = (geo.userData.cargo || []).filter((n) => n.slot === slotIdx);
  assert.ok(nodes.length > 0, `expected cargo node for slot ${slotIdx}`);
  return nodes.every((n) => {
    for (let i = n.start; i < n.start + n.count; i++) if (pos[i] !== 0) return false;
    return !!n.saved;
  });
}

function cargoIntact(geo, slotIdx) {
  const pos = geo.attributes.position.array;
  const nodes = (geo.userData.cargo || []).filter((n) => n.slot === slotIdx);
  assert.ok(nodes.length > 0, `expected cargo node for slot ${slotIdx}`);
  return nodes.every((n) => {
    let any = false;
    for (let i = n.start; i < n.start + n.count; i++) if (pos[i] !== 0) { any = true; break; }
    return any && !n.saved;
  });
}

function waterMatrixInfo(view) {
  const e = view.mat.uniforms.uParts.value[23].elements;
  return {
    visible: view.water.visible,
    y: e[13],
    sx: Math.hypot(e[0], e[1], e[2]),
    sz: Math.hypot(e[8], e[9], e[10]),
  };
}

function snapshotRace(race) {
  return JSON.stringify({
    phase: race.phase,
    results: race.results,
    karts: race.karts.map((k) => ({
      id: k.id, team: k.team, gal: k.water.gal, cap: k.water.cap,
      items: k.items, finishLoad: k.finishLoad, clean: k.clean, finished: k.finished,
    })),
  });
}

test('W6-S1-03: procedural rig bone-dry (0 gal), low sliver (0.5 gal), Water Fight survivor podium, and neutral preview fallback', () => {
  setupRuntime(false);
  assert.equal(crewReady(), false, 'runs before loadCrew to verify procedural fallback rig');

  const race = { phase: 'done', mode: 'quick', battle: false, karts: [] };
  const h = mountFinale({ race, reducedMotion: true });
  h.step(0);

  // 1. Circuit bone-dry (0 gal), sliver (0.5 gal, CD-WF3-14), and missing towel+loofah
  h.App.screens.show('results', {
    mode: 'quick',
    results: [
      { place: 1, team: 'engine-six', human: true, rawGal: 0, cap: 42, gear: { towel: true, mat: true, soap: true, loofah: true }, eligible: true },
      { place: 2, team: 'bubble-patrol', human: false, rawGal: 0.5, cap: 34, gear: { towel: true, mat: true, soap: true, loofah: true }, eligible: true },
      { place: 3, team: 'steam-rangers', human: false, rawGal: 18, cap: 38, lost: ['towel', 'loofah'], eligible: true },
    ],
  });
  h.step(0);
  const st1 = h.finale.state().podium;
  assert.equal(st1.slots[0].gal, 0);
  assert.equal(st1.slots[0].fill, 0);
  assert.equal(h.capturedViews[0].water.visible, false, '0 gal hides tub water sheet');
  assert.equal(st1.slots[1].gal, 0.5);
  assert.equal(h.capturedViews[1].water.visible, true, '0.5 gal sliver remains visible (CD-WF3-14)');
  assert.equal(st1.slots[2].gearMask, 6, 'lost towel+loofah leaves mat+soap (0b0110)');
  assert.equal(st1.slots[2].cargoMask, 9, 'cargoMask hides towel (1) + loofah (8)');
  assert.equal(cargoCollapsed(h.capturedViews[2].near, 0), true, 'procedural rig collapses towel');
  assert.equal(cargoCollapsed(h.capturedViews[2].farGeo, 0), true, 'procedural rig far/depth collapses towel');
  assert.equal(cargoCollapsed(h.capturedViews[2].near, 3), true, 'procedural rig collapses loofah');
  assert.equal(cargoIntact(h.capturedViews[2].near, 1), true, 'procedural rig keeps mat');

  // 2. Neutral defaults ONLY for preview rows without classified water/gear fields
  h.App.screens.show('results', {
    mode: 'quick',
    results: [
      { place: 1, team: 'engine-six', human: true, eligible: true },
      { place: 2, team: 'bubble-patrol', human: false, eligible: true },
      { place: 3, team: 'steam-rangers', human: false, eligible: true },
    ],
  });
  h.step(0);
  const stPrev = h.finale.state().podium;
  assert.deepEqual(Array.from(stPrev.slots, (s) => [s.cap, s.gal, s.fill, s.gearMask]), [
    [42, 42, 1, 15],
    [34, 34, 1, 15],
    [38, 38, 1, 15],
  ], 'preview rows without classified load default cleanly to full team capacity and all 4 items');

  // 3. Water Fight finishBattle freezes cap, rawGal, and gear for survivor podium
  const plaza = new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', 'hill-wheatley.json'), 'utf8')));
  const bRace = makeBattle(plaza, { human: 'engine-six', classId: 'soak', seed: 7 });
  bRace.phase = 'race'; bRace.time = 150;
  const survivors = [bRace.karts[bRace.player], ...bRace.karts.filter((k) => !k.human).slice(0, 2)];
  survivors[0].water.gal = 12.5; survivors[0].items.soap = false;
  survivors[1].water.gal = 6.0;
  survivors[2].water.gal = 0.25; // just above 0.2 survival threshold
  for (const k of bRace.karts) {
    if (survivors.includes(k)) continue;
    k.water.gal = 0; k.out = true; k.finishT = 40 + k.id; bRace.battle.out.push(k.id);
  }
  finishBattle(bRace);
  assert.equal(bRace.results[0].cap, survivors[0].water.cap, 'finishBattle freezes cap');
  assert.equal(bRace.results[0].gear.soap, false, 'finishBattle freezes gear mask');

  const hb = mountFinale({ track: plaza, race: bRace, reducedMotion: true });
  hb.step(0);
  hb.App.screens.show('results', { mode: 'battle', results: bRace.results });
  hb.step(0);
  const stb = hb.finale.state().podium;
  assert.ok(stb && stb.shown, 'Water Fight 3-survivor podium builds');
  assert.equal(stb.slots[0].gearMask, 11, 'Water Fight 1st retains lost soap');
  assert.equal(cargoCollapsed(hb.capturedViews[0].near, 2), true, 'Water Fight 1st collapses soap');
  assert.equal(stb.slots[2].gal, 0.25, 'Water Fight 3rd retains 0.25 gal sliver');
  assert.equal(hb.capturedViews[2].water.visible, true, 'Water Fight 0.25 gal > 0.2 stays visible');
});

test('W6-S1-03 (podium-keeps-crossing-load): packed rig crossing water, team cap, and gear mask hold across ceremony motion, resize, suppress/restore, post-line kart mutation, and zero race write-back', async () => {
  setupRuntime(true);
  await loadCrew(THREE);
  assert.equal(crewReady(), true, 'packed crew pack loaded');

  // Stage a real race crossing: 1st engine-six (42 cap, 36.2 gal clean),
  // 2nd bubble-patrol (34 cap, 5.0 gal low-water human), 3rd steam-rangers (38 cap, 28.4 gal missing mat).
  const order = ['bubble-patrol', 'engine-six', 'steam-rangers', 'lather-linen', 'velvet-mob', 'gator-gang', 'trail-shredders', 'out-of-towners'];
  const race = makeRace(ROW_TRACK, {
    mode: 'quick', laps: 1, classId: 'soak', seed: 42,
    player: 'bubble-patrol', rivals: order.slice(1), order,
  });
  race.phase = 'race';
  race.time = 58.0;
  const kHuman = race.karts[0]; // bubble-patrol (Modified, 34 gal)
  const kFirst = race.karts[1]; // engine-six (Traditional, 42 gal)
  const kThird = race.karts[2]; // steam-rangers (Stock, 38 gal)
  assert.equal(kFirst.water.cap, 42);
  assert.equal(kHuman.water.cap, 34);
  assert.equal(kThird.water.cap, 38);

  const linePos = ROW_TRACK.point(ROW_TRACK.length - 0.15, 0);
  const cross = (k, gal, missingItem) => {
    k.x = linePos.x; k.y = linePos.y; k.z = linePos.z;
    k.s = ROW_TRACK.length - 0.15; k.lap = 1; k.lapMax = 1; k.cpNext = ROW_TRACK.cps.length;
    k.vf = 18; k.water.gal = gal; k.water.tf = 0; k.water.tr = 0;
    if (missingItem) k.items[missingItem] = false;
  };
  cross(kFirst, 36.2, null);
  stepRace(race, ROW_TRACK, [{ steer: 0, push: 0, brake: false, hop: false }]);
  assert.equal(kFirst.finished, true, '1st crosses cleanly');

  cross(kHuman, 5.0, null);
  stepRace(race, ROW_TRACK, [{ steer: 0, push: 1, brake: false, hop: false }]);
  assert.equal(kHuman.finished, true, '2nd (human) crosses cleanly with 5.0 gal');

  cross(kThird, 28.4, 'mat');
  stepRace(race, ROW_TRACK, [{ steer: 0, push: 0, brake: false, hop: false }]);
  assert.equal(kThird.finished, true, '3rd crosses cleanly missing mat');

  finishRace(race, ROW_TRACK);
  assert.deepEqual(race.results.slice(0, 3).map((r) => r.team), ['engine-six', 'bubble-patrol', 'steam-rangers']);
  assert.equal(race.results[0].clean, true);
  assert.equal(race.results[1].dry, true);
  assert.equal(race.results[1].clean, false);
  assert.deepEqual(race.results[2].lost, ['mat']);
  assert.equal(race.results[2].clean, false);

  // Mutate the live race.karts AFTER settlement — podium must read frozen results only!
  kHuman.water.gal = 34;
  kThird.items.mat = true;
  const raceBefore = snapshotRace(race);

  const h = mountFinale({ race, reducedMotion: false });
  h.step(0);
  h.App.screens.show('results', { mode: 'quick', results: race.results });
  h.step(0);

  const st = h.finale.state().podium;
  assert.ok(st && st.shown, 'podium shown for qualified top-3');
  assert.equal(h.capturedViews.length, 3, '3 finalist KartViews live');

  const expected = [
    { team: 'engine-six', cap: 42, gal: race.results[0].rawGal, gearMask: 15, cargoMask: 0 },
    { team: 'bubble-patrol', cap: 34, gal: race.results[1].rawGal, gearMask: 15, cargoMask: 0 },
    { team: 'steam-rangers', cap: 38, gal: race.results[2].rawGal, gearMask: 13, cargoMask: 2 },
  ];
  for (let i = 0; i < 3; i++) {
    const sl = st.slots[i], ex = expected[i], v = h.capturedViews[i];
    assert.equal(sl.team, ex.team, `slot ${i + 1} team`);
    assert.equal(sl.cap, ex.cap, `slot ${i + 1} uses actual division cap ${ex.cap}`);
    assert.ok(Math.abs(sl.gal - ex.gal) < 1e-6, `slot ${i + 1} keeps exact crossing gal`);
    assert.ok(Math.abs(sl.fill - ex.gal / ex.cap) < 1e-6, `slot ${i + 1} fill ratio exact`);
    assert.equal(sl.gearMask, ex.gearMask, `slot ${i + 1} gearMask`);
    assert.equal(sl.cargoMask, ex.cargoMask, `slot ${i + 1} cargoMask`);
    assert.equal(v.cargoMask, ex.cargoMask, `slot ${i + 1} KartView.cargoMask matches`);

    const wm = waterMatrixInfo(v);
    const wp = solveWaterPose(v.pv.bowl, { gal: ex.gal, cap: ex.cap, tf: 0, tr: 0 }, [0, 0, 0, 0], false, false, 0);
    assert.equal(wm.visible, true, `slot ${i + 1} water visible`);
    assert.ok(Math.abs(wm.y - wp.y) < 1e-3, `slot ${i + 1} water Y matches crossing solveWaterPose`);
    assert.ok(Math.abs(wm.sx - wp.sx) < 1e-3 && Math.abs(wm.sz - wp.sz) < 1e-3, `slot ${i + 1} water taper scale matches`);
  }

  const w1 = waterMatrixInfo(h.capturedViews[0]), w2 = waterMatrixInfo(h.capturedViews[1]), w3 = waterMatrixInfo(h.capturedViews[2]);
  assert.ok(w1.y - w2.y > 0.22, `1st water (${w1.y.toFixed(3)}) sits >22cm higher than 5-gal 2nd (${w2.y.toFixed(3)})`);
  assert.ok(w3.y - w2.y > 0.18, `3rd water (${w3.y.toFixed(3)}) sits >18cm higher than 5-gal 2nd (${w2.y.toFixed(3)})`);

  const v3 = h.capturedViews[2];
  assert.equal(cargoCollapsed(v3.near, 1), true, '3rd near geo collapses missing mat');
  assert.equal(cargoCollapsed(v3.farGeo, 1), true, '3rd far/depth shadow geo collapses missing mat');
  assert.equal(v3.mesh.userData.depthGeo, v3.farGeo, 'depthGeo shares farGeo');
  for (const s of [0, 2, 3]) {
    assert.equal(cargoIntact(v3.near, s), true, `3rd near geo keeps cargo slot ${s}`);
    assert.equal(cargoIntact(v3.farGeo, s), true, `3rd far geo keeps cargo slot ${s}`);
  }
  for (const v of [h.capturedViews[0], h.capturedViews[1]]) {
    for (const s of [0, 1, 2, 3]) {
      assert.equal(cargoIntact(v.near, s), true, `near slot ${s} intact`);
      assert.equal(cargoIntact(v.farGeo, s), true, `far slot ${s} intact`);
    }
  }

  let maxGoldHop = 0, maxSilverHop = 0;
  for (let i = 0; i < 16; i++) {
    h.step(0.1);
    maxGoldHop = Math.max(maxGoldHop, h.capturedViews[0].mesh.matrix.elements[13] - st.slots[0].topY);
    maxSilverHop = Math.max(maxSilverHop, h.capturedViews[1].mesh.matrix.elements[13] - st.slots[1].topY);
  }
  assert.ok(maxGoldHop > 0.10 && maxGoldHop <= 0.145, `gold ceremony hop active (${maxGoldHop.toFixed(4)})`);
  assert.ok(maxSilverHop > 0.03 && maxSilverHop <= 0.065, `silver ceremony hop active (${maxSilverHop.toFixed(4)})`);
  assert.ok(Math.abs(waterMatrixInfo(h.capturedViews[1]).y - w2.y) < 0.015, '2nd water stays pinned during hop');
  assert.equal(cargoCollapsed(v3.near, 1), true, '3rd mat stays collapsed during hop');

  h.resize(390, 844, { left: 10, right: 380, top: 340, bottom: 830, width: 370, height: 490 });
  h.step(0.05);
  assert.equal(h.finale.state().podium.shown, true, 'portrait resize keeps podium shown');

  h.resize(360, 480, { left: 8, right: 352, top: 40, bottom: 440, width: 344, height: 400 });
  h.step(0.05);
  assert.equal(h.finale.state().podium.suppressed, true, 'cramped rect suppresses podium');

  h.resize(1280, 720, { left: 16, right: 620, top: 80, bottom: 700, width: 604, height: 620 });
  h.step(0.05);
  assert.equal(h.finale.state().podium.shown, true, 'restore brings podium back');
  assert.equal(h.capturedViews[1].cargoMask, 0);
  assert.equal(h.capturedViews[2].cargoMask, 2);
  assert.equal(cargoCollapsed(h.capturedViews[2].near, 1), true, 'missing mat survives suppress/restore');
  assert.ok(Math.abs(waterMatrixInfo(h.capturedViews[1]).y - w2.y) < 0.015, 'low water survives suppress/restore');

  h.App.hostHold = true; h.step(0.1);
  h.App.hostHold = false; h.step(0.05);
  assert.equal(h.finale.state().podium.shown, true);
  assert.equal(cargoCollapsed(h.capturedViews[2].farGeo, 1), true);

  h.App.screens.hide();
  assert.equal(h.finale.state().podium, null);
  assert.equal(snapshotRace(race), raceBefore, 'finale never mutates race.karts or race.results');
});
