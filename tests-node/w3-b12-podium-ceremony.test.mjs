// W3-B12 (W6-S4-01): Podium support planes, buried skirts, batched lit beveled blocks,
// local lit pixel ranks wholly above the road across flat & banked courses, viewer-facing
// finalists, wheel/shoe/contact-shadow planting within 1 cm, intentional hop & Reduced Motion
// camera pin, forward screen coordinates for Mirrored finishes, free-rect refit & no-room
// suppression, ineligible finish gating, and single-disposal resource ownership.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { loadCrew } from '../src/js/gfx/crew3d.js';
import { KartView, FootBlobs } from '../src/js/gfx/karts3d.js';
import { Geo } from '../src/js/gfx/geom.js';
import { worldMat } from '../src/js/gfx/brickmat.js';
import { initMaterials } from '../src/js/gfx/n64mat.js';
import { pixelText } from '../src/js/ui/pixelfont.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THREE = new Function(fs.readFileSync(path.join(ROOT, 'vendor', 'three-r186.min.js'), 'utf8') + '\nreturn THREE;')();
const FINALE_SRC = fs.readFileSync(path.join(ROOT, 'assets', 'finale.js'), 'utf8');
const TRACKS = Object.fromEntries(
  ['bathhouse-row', 'park-avenue', 'sunset-ridge', 'hs-mountain', 'west-mountain', 'goat-rock-gulpha'].map((id) => [
    id,
    new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', `${id}.json`), 'utf8'))),
  ])
);

function makeTrackingCanvas(stats) {
  const ctx = {
    clearRect() {},
    fillRect() { stats.rectDraws++; },
    strokeText() { stats.textDraws++; },
    fillText() { stats.textDraws++; },
    createRadialGradient() { return { addColorStop() {} }; },
    set font(v) { stats.fontWrites.push(String(v)); },
    get font() { return ''; },
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
  };
  return { width: 64, height: 64, getContext: () => ctx };
}

function setupRuntime(stats, withCrew = true) {
  const win = { THREE };
  if (withCrew) {
    new Function('window', fs.readFileSync(path.join(ROOT, 'assets', 'crew.js'), 'utf8'))(win);
    new Function('window', fs.readFileSync(path.join(ROOT, 'assets', 'crew-prints.js'), 'utf8'))(win);
  }
  globalThis.window = win;
  globalThis.document = { createElement: () => makeTrackingCanvas(stats) };
  globalThis.Image = class { decode() { return Promise.resolve(); } };
  globalThis.DecompressionStream = class {
    constructor() {
      const chunks = [];
      let resolveOut;
      const done = new Promise((r) => { resolveOut = r; });
      this.writable = new WritableStream({
        write(c) { chunks.push(Buffer.from(c)); },
        close() { resolveOut(zlib.inflateRawSync(Buffer.concat(chunks))); },
      });
      this.readable = new ReadableStream({
        async start(ctrl) { ctrl.enqueue(new Uint8Array(await done)); ctrl.close(); },
      });
    }
  };
  initMaterials();
  return win;
}

function partWorldMinY(view, partIdx) {
  const geo = view.near;
  const pos = geo.attributes.position.array;
  const part = geo.attributes.aPart.array;
  const m = new THREE.Matrix4().multiplyMatrices(view.mesh.matrix, view.mat.uniforms.uParts.value[partIdx]);
  const v = new THREE.Vector3();
  let minY = Infinity, n = 0;
  for (let i = 0; i < part.length; i++) {
    if (part[i] !== partIdx) continue;
    v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(m);
    if (v.y < minY) minY = v.y;
    n++;
  }
  return { minY, n };
}

function mountFinale({ track, reducedMotion = false, mirror = false, vw = 1280, vh = 720, panelRect = { left: 16, right: 620, top: 80, bottom: 700, width: 604, height: 620 } }) {
  const stats = { rectDraws: 0, textDraws: 0, fontWrites: [], mirrorCalls: [], viewOffsets: [], clearOffsets: 0, reads: 0 };
  let curW = vw, curH = vh, curRect = panelRect;
  const dataset = {};
  const panelEl = {
    isConnected: true,
    getBoundingClientRect() { stats.reads++; return curRect; },
  };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, vw / vh, 0.1, 450);
  const origSetOffset = camera.setViewOffset.bind(camera);
  const origClearOffset = camera.clearViewOffset.bind(camera);
  camera.setViewOffset = (...args) => { stats.viewOffsets.push(args); return origSetOffset(...args); };
  camera.clearViewOffset = () => { stats.clearOffsets++; return origClearOffset(); };

  const footBlobs = new FootBlobs(THREE, scene, 10);
  const race = { phase: 'done', mode: 'quick', battle: false, karts: [] };
  const App = {
    scene: 'race',
    race,
    raceOpts: { mode: 'quick', mirror },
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
    time: 10,
    motionTime: 0,
    reducedMotion,
    tier: 'medium',
    mirror,
    paused: false,
    testPaused: false,
    visualHold: false,
    hostHold: false,
    resumeT: 0,
    camOverride: false,
  };
  const setMirror = (on) => { App.mirror = !!on; stats.mirrorCalls.push(!!on); };
  const listeners = new Map();
  const ctx = {
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    Float32Array,
    Uint8Array,
    THREE,
    get innerWidth() { return curW; },
    get innerHeight() { return curH; },
    addEventListener(k, fn) { if (!listeners.has(k)) listeners.set(k, new Set()); listeners.get(k).add(fn); },
    removeEventListener(k, fn) { listeners.get(k)?.delete(fn); },
    document: {
      body: { dataset },
      querySelector: (s) => (s === '.panel.results' ? panelEl : null),
      createElement: () => makeTrackingCanvas(stats),
      fonts: { ready: Promise.resolve() },
    },
    TR_APP: { App, KartView, setMirror, worldMat, Geo, pixelText },
  };
  ctx.window = ctx;
  globalThis.document = ctx.document;
  vm.createContext(ctx);
  vm.runInContext(FINALE_SRC, ctx);

  const step = (dt = 0) => {
    App.time += dt;
    App.motionTime += dt;
    App.renderer.render(App.time);
  };
  const resize = (w, h, rect) => {
    curW = w; curH = h; curRect = rect;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    for (const fn of (listeners.get('resize') || [])) fn();
  };
  return { ctx, App, scene, camera, footBlobs, dataset, stats, step, resize, finale: ctx.TR_FINALE };
}

const SAMPLE_RESULTS = [
  { place: 1, team: 'engine-six', human: true, time: 92.1, water: 36, clean: true, eligible: true },
  { place: 2, team: 'bubble-patrol', human: false, time: 93.4, water: 34, clean: true, eligible: true },
  { place: 3, team: 'steam-rangers', human: false, time: 94.8, water: 30, clean: true, eligible: true },
  { place: 4, team: 'lather-linen', human: false, time: 96.2, water: 28, clean: true, eligible: true },
];

test('W6-S4-01 (s4-podium-contact): single top support plane, buried skirts, batched lit beveled blocks, crisp lit pixel ranks wholly above road, and <=1cm resting contact + exact hop across flat and banked courses', async () => {
  const stats = { rectDraws: 0, textDraws: 0, fontWrites: [] };
  setupRuntime(stats, true);
  await loadCrew(THREE);

  for (const trackId of ['bathhouse-row', 'park-avenue', 'sunset-ridge', 'hs-mountain', 'west-mountain', 'goat-rock-gulpha']) {
    const track = TRACKS[trackId];
    const isDusk = /dusk|sunset/.test(track.json?.env?.time || '');
    const h = mountFinale({ track, reducedMotion: false });
    h.step(0); // prime S.last = App.time so the first podium frame starts at P.t = 0
    h.App.screens.show('results', { mode: 'quick', results: SAMPLE_RESULTS });
    h.step(0);

    const st = h.finale.state().podium;
    assert.ok(st && st.shown, `${trackId}: podium built and shown`);
    assert.equal(st.rankStyle, 'pixel', `${trackId}: pixel rank style`);
    assert.equal(h.stats.textDraws, 0, `${trackId}: zero vector strokeText/fillText draws on podium ranks`);
    assert.equal(h.stats.fontWrites.length, 0, `${trackId}: zero font writes (no Georgia/serif fallback)`);
    assert.ok(h.stats.rectDraws > 0, `${trackId}: crisp pixel fillRect draws rendered`);

    const group = h.scene.children.find((o) => o.name === 'podium');
    assert.ok(group && group.children.length >= 12, `${trackId}: podium group present with >=12 parts (${group?.children.length})`);

    // 1. Batched softly beveled lit podium blocks in 1 draw call (never marked as tub caster)
    const blocks = group.children.find((o) => o.name === 'podium-blocks');
    assert.ok(blocks && blocks.isMesh, `${trackId}: single batched podium-blocks mesh`);
    assert.ok(blocks.material?.userData?.brick, `${trackId}: podium blocks use lit worldMat surface`);
    assert.notEqual(blocks.userData.caster, true, `${trackId}: podium blocks do not masquerade as tub caster`);
    const casters = group.children.filter((o) => o.isMesh && o.userData.caster === true);
    assert.equal(casters.length, 3, `${trackId}: exactly 3 finalist tub caster meshes`);

    // 2. Verify actual block geometry top Y matches slot.topY within 1 mm, 1st > 2nd > 3rd hierarchy, and buried skirt
    assert.ok(st.slots[0].topY > st.slots[1].topY && st.slots[1].topY > st.slots[2].topY,
      `${trackId}: 1st (${st.slots[0].topY.toFixed(3)}) > 2nd (${st.slots[1].topY.toFixed(3)}) > 3rd (${st.slots[2].topY.toFixed(3)})`);

    const s0 = Math.min(track.length - 40, 16);
    const c = track.at(s0);
    const W = Math.max(3, Math.min(3.8, (c.wl + c.wr) / 3.3)), D = 3.6;
    const fwd = Math.atan2(c.tx, c.tz), sf = Math.sin(fwd), cf = Math.cos(fwd);
    const bPos = blocks.geometry.attributes.position.array;

    for (let i = 0; i < 3; i++) {
      const slot = st.slots[i];
      const u = [0, -1, 1][i];
      const d = u * (W + 0.25);
      const p = track.point(s0, d);

      // Measure actual top and bottom vertices of this block inside podium-blocks geometry
      let meshTop = -Infinity, meshBot = Infinity;
      for (let k = 0; k < bPos.length; k += 3) {
        const dx = bPos[k] - p.x, dz = bPos[k + 2] - p.z;
        const lx = dx * cf - dz * sf, lz = dx * sf + dz * cf;
        if (Math.abs(lx) <= W / 2 + 0.02 && Math.abs(lz) <= D / 2 + 0.02) {
          if (bPos[k + 1] > meshTop) meshTop = bPos[k + 1];
          if (bPos[k + 1] < meshBot) meshBot = bPos[k + 1];
        }
      }
      assert.ok(Math.abs(meshTop - slot.topY) < 0.001, `${trackId} slot ${i + 1}: actual top mesh ${meshTop.toFixed(4)} matches slot.topY ${slot.topY.toFixed(4)}`);

      // Sample all 4 corners + 11 points across the full front face width
      let minCornerH = Infinity, maxFrontRoadH = -Infinity;
      for (const [lx, lz] of [[-W / 2, -D / 2], [W / 2, -D / 2], [W / 2, D / 2], [-W / 2, D / 2]]) {
        const rh = track.surface(p.x + lx * cf + lz * sf, p.z - lx * sf + lz * cf, s0).h;
        if (rh < minCornerH) minCornerH = rh;
      }
      for (let j = 0; j <= 10; j++) {
        const lx = -W / 2 + (W * j) / 10;
        const rh = track.surface(p.x + lx * cf + (D / 2) * sf, p.z - lx * sf + (D / 2) * cf, s0).h;
        if (rh > maxFrontRoadH) maxFrontRoadH = rh;
      }
      assert.ok(meshBot <= minCornerH - 0.45, `${trackId} slot ${i + 1}: skirt bottom ${meshBot.toFixed(3)} buries lowest corner ${minCornerH.toFixed(3)} by >=0.45m`);
      assert.ok(slot.topY - maxFrontRoadH >= 0.49, `${trackId} slot ${i + 1}: exposed front face ${(slot.topY - maxFrontRoadH).toFixed(3)} m >= 0.49 m`);

      // 3. Lit pixel rank plane wholly above the road and below topY
      const rankMesh = group.children.find((o) => o.name === `podium-rank-${i + 1}`);
      assert.ok(rankMesh && rankMesh.isMesh, `${trackId} slot ${i + 1}: rank plane exists`);
      assert.ok(rankMesh.material?.userData?.brick, `${trackId} slot ${i + 1}: rank plane lit locally by worldMat`);
      assert.equal(rankMesh.material.uniforms.uAlphaTest.value, 0.5, `${trackId} slot ${i + 1}: crisp alphaTest=0.5`);
      assert.equal(rankMesh.material.uniforms.map.value.magFilter, THREE.NearestFilter, `${trackId} slot ${i + 1}: NearestFilter pixel texture`);
      assert.ok(rankMesh.geometry.attributes.color, `${trackId} slot ${i + 1}: white vertex color attribute present for worldMat`);
      assert.ok(slot.rankBottom > maxFrontRoadH + 0.01, `${trackId} slot ${i + 1}: rankBottom ${slot.rankBottom.toFixed(3)} wholly above road ${maxFrontRoadH.toFixed(3)}`);
      assert.ok(slot.rankTop < slot.topY - 0.01, `${trackId} slot ${i + 1}: rankTop ${slot.rankTop.toFixed(3)} wholly below step top ${slot.topY.toFixed(3)}`);
    }

    // 4. Resting contact (hop = 0): wheels, all 8 attendant soles, tub shadow, FootBlobs within 1 cm of topY, facing viewer
    const podViews = casters.map((m, idx) => {
      const slot = st.slots[idx];
      const sh = group.children[group.children.indexOf(m) + 1];
      return { mesh: m, shadow: sh, slot };
    });
    // Also grab live KartView instances via FootBlobs.set capture:
    const capturedViews = [];
    const origSet = h.footBlobs.set.bind(h.footBlobs);
    h.footBlobs.set = (list) => { capturedViews.length = 0; capturedViews.push(...list); return origSet(list); };
    h.step(0);
    assert.equal(capturedViews.length, 3, `${trackId}: 3 podium KartViews passed to FootBlobs`);

    for (let i = 0; i < 3; i++) {
      const view = capturedViews[i], slot = st.slots[i];
      if (isDusk) {
        assert.equal(view.mat.uniforms.uFill.value, 0.32, `${trackId} slot ${i + 1}: dusk uFill parity`);
        assert.equal(view.mat.uniforms.uRim.value, 0.6, `${trackId} slot ${i + 1}: dusk uRim parity`);
      }
      // Viewer-facing check: body +Z axis in world space aligns with (+sf, 0, +cf)
      const me = view.mesh.matrix.elements;
      const fwdDot = me[8] * sf + me[10] * cf;
      assert.ok(fwdDot > 0.98, `${trackId} slot ${i + 1}: finalist faces viewer (dot=${fwdDot.toFixed(3)} > 0.98, not reversed)`);

      // At t = 0: gold hop = 0; silver/bronze start at sin(place)*0.03+0.03, so check resting contact via Reduced Motion below
      if (i === 0) {
        for (const wi of [1, 2, 3, 4]) {
          const wMin = partWorldMinY(view, wi).minY;
          assert.ok(Math.abs(wMin - slot.topY) <= 0.01, `${trackId} gold wheel ${wi}: ${wMin.toFixed(4)} within 1 cm of topY ${slot.topY.toFixed(4)}`);
        }
        for (let a = 0; a < 4; a++) {
          for (const leg of [11 + a * 3 + 1, 11 + a * 3 + 2]) {
            const sMin = partWorldMinY(view, leg).minY;
            assert.ok(Math.abs(sMin - slot.topY) <= 0.01, `${trackId} gold sole part ${leg}: ${sMin.toFixed(4)} within 1 cm of topY ${slot.topY.toFixed(4)}`);
          }
        }
      }
      assert.ok(Math.abs(view.shadow.position.y - slot.topY) <= 0.01, `${trackId} slot ${i + 1}: tub shadow Y ${view.shadow.position.y.toFixed(4)} within 1 cm of topY ${slot.topY.toFixed(4)}`);
      for (let f = 0; f < 4; f++) {
        const fy = view.feet[f * 3 + 1];
        assert.ok(Math.abs(fy - slot.topY) <= 0.012, `${trackId} slot ${i + 1} foot blob ${f}: Y ${fy.toFixed(4)} hugs topY ${slot.topY.toFixed(4)}`);
      }
    }

    // 5. Intentional hop lifts wheels AND soles together while shadows stay planted and soften
    const dtPeak = (Math.PI / 2) / 4.2;
    const baseBlobA = capturedViews[0].shadow.material.uniforms.uBlobA.value;
    const baseFootS = capturedViews[0].footMeta[3];
    h.step(dtPeak / 2);
    h.step(dtPeak / 2);
    const goldHop = Math.abs(Math.sin(dtPeak * 4.2)) * 0.14;
    assert.ok(Math.abs(goldHop - 0.14) < 0.001, 'sampled exact gold hop peak 0.14 m');
    const goldWheelPeak = partWorldMinY(capturedViews[0], 1).minY;
    const goldSolePeak = partWorldMinY(capturedViews[0], 12).minY;
    assert.ok(Math.abs(goldWheelPeak - (st.slots[0].topY + 0.14)) <= 0.01, `${trackId}: gold wheels lift with 0.14m hop (${(goldWheelPeak - st.slots[0].topY).toFixed(4)})`);
    assert.ok(Math.abs(goldSolePeak - (st.slots[0].topY + 0.14)) <= 0.01, `${trackId}: gold soles lift with 0.14m hop (${(goldSolePeak - st.slots[0].topY).toFixed(4)})`);
    assert.ok(Math.abs(capturedViews[0].shadow.position.y - st.slots[0].topY) <= 0.01, `${trackId}: tub contact shadow stays on step top during hop`);
    assert.ok(capturedViews[0].shadow.material.uniforms.uBlobA.value < baseBlobA, `${trackId}: tub shadow softens during hop`);
    assert.ok(capturedViews[0].footMeta[3] < baseFootS, `${trackId}: foot contact shadow softens during hop`);

    // 6. Reduced Motion removes ALL hop on all 3 slots and keeps camera pinned in front on EVERY frame
    h.App.reducedMotion = true;
    h.camera.position.set(-999, 50, -999); // simulate ChaseCam trying to steal camera
    h.step(0.2);
    const camToCtr = new THREE.Vector3(h.camera.position.x - c.x, 0, h.camera.position.z - c.z);
    assert.ok(camToCtr.x * sf + camToCtr.z * cf > 5, `${trackId}: Reduced Motion keeps camera pinned in front of podium on every frame`);
    for (let i = 0; i < 3; i++) {
      const view = capturedViews[i], slot = st.slots[i];
      for (const wi of [1, 2, 3, 4]) {
        const wMin = partWorldMinY(view, wi).minY;
        assert.ok(Math.abs(wMin - slot.topY) <= 0.01, `${trackId} Reduced slot ${i + 1} wheel ${wi}: ${wMin.toFixed(4)} within 1 cm of topY ${slot.topY.toFixed(4)}`);
      }
      for (let a = 0; a < 4; a++) {
        for (const leg of [11 + a * 3 + 1, 11 + a * 3 + 2]) {
          const sMin = partWorldMinY(view, leg).minY;
          assert.ok(Math.abs(sMin - slot.topY) <= 0.01, `${trackId} Reduced slot ${i + 1} sole ${leg}: ${sMin.toFixed(4)} within 1 cm of topY ${slot.topY.toFixed(4)}`);
        }
      }
    }

    h.finale.endPodium();
    assert.equal(h.finale.state().podium, null, `${trackId}: endPodium cleans up state`);
  }
});

test('W6-S4-01 (s4-podium-mirror): forward screen coordinates on Mirrored finish, raceOpts.mirror preserved for retry, free-rect refit & cramped suppression, and ineligible finish gating', async () => {
  const stats = { rectDraws: 0, textDraws: 0, fontWrites: [] };
  setupRuntime(stats, true);
  await loadCrew(THREE);

  // 1. Mirrored Quick race finish presents settled ceremony in forward screen coordinates while keeping raceOpts.mirror intact
  const h = mountFinale({ track: TRACKS['bathhouse-row'], mirror: true });
  assert.equal(h.App.mirror, true, 'starts in mirrored driving view');
  h.App.screens.show('results', { mode: 'quick', results: SAMPLE_RESULTS });
  h.step(0);
  assert.equal(h.App.mirror, false, 'settled podium clears Mirror for forward screen coordinates');
  assert.equal(h.App.raceOpts.mirror, true, 'raceOpts.mirror stays true so Retry restores mirrored driving view');
  assert.equal(h.finale.state().podium.wasMirror, true, 'state records mirrored origin');
  assert.equal(h.finale.state().podium.freeRect.side, 'right', 'desktop landscape places podium in open right rect');
  const readsAtSteady = h.stats.reads;
  for (let i = 0; i < 10; i++) h.step(0.016);
  assert.equal(h.stats.reads, readsAtSteady, 'zero per-frame getBoundingClientRect reads during steady podium');

  // 2. Portrait aspect refits to open top rect
  h.resize(390, 844, { left: 10, right: 380, top: 360, bottom: 834, width: 370, height: 474 });
  assert.equal(h.finale.state().podium.shown, true, 'portrait phone with open top strip shows podium');
  assert.equal(h.finale.state().podium.freeRect.side, 'top', 'portrait fits actual open top rectangle');

  // 3. Cramped viewport with no room suppresses tableau cleanly without ResizeObserver ping-pong
  const group = h.scene.children.find((o) => o.name === 'podium');
  h.resize(320, 240, { left: 8, right: 312, top: 12, bottom: 232, width: 304, height: 220 });
  assert.equal(h.finale.state().podium.shown, false, 'cramped viewport suppresses podium');
  assert.equal(h.finale.state().podium.suppressed, true, 'suppressed flag set');
  assert.equal(group.visible, false, 'podium 3D group hidden when suppressed');
  assert.equal(h.dataset.podium, undefined, 'data-podium cleared so results panel centers cleanly');
  assert.ok(h.stats.clearOffsets > 0, 'camera view offset cleared on suppression');
  const readsWhenSuppressed = h.stats.reads;
  h.resize(320, 240, { left: 8, right: 312, top: 12, bottom: 232, width: 304, height: 220 });
  assert.equal(h.stats.reads, readsWhenSuppressed, 'no redundant layout oscillation while suppressed at same size');

  // 4. Expanding viewport back restores podium cleanly
  h.resize(1280, 720, { left: 16, right: 620, top: 80, bottom: 700, width: 604, height: 620 });
  assert.equal(h.finale.state().podium.shown, true, 'expanding viewport restores podium');
  assert.equal(group.visible, true, 'podium group visible again');
  assert.equal(h.dataset.podium, '1', 'data-podium restored');
  assert.equal(h.App.mirror, false, 'remains in forward screen coordinates after restore');

  // 5. Resource ownership: endPodium disposes every geometry, material, texture once (no double dispose)
  const disposed = { g: new Set(), m: new Set(), t: new Set(), dup: 0 };
  const trackDispose = (obj, set) => {
    if (!obj || obj._tracked) return;
    obj._tracked = true;
    const orig = obj.dispose.bind(obj);
    obj.dispose = () => { if (set.has(obj)) disposed.dup++; set.add(obj); return orig(); };
  };
  group.traverse((o) => {
    if (o.geometry) trackDispose(o.geometry, disposed.g);
    if (o.material) {
      trackDispose(o.material, disposed.m);
      if (o.material.uniforms?.map?.value) trackDispose(o.material.uniforms.map.value, disposed.t);
    }
  });
  h.finale.endPodium();
  assert.equal(disposed.dup, 0, 'zero double disposes on endPodium');
  assert.ok(disposed.g.size >= 7, `disposed podium & tub geometries (${disposed.g.size})`);
  assert.ok(disposed.m.size >= 4, `disposed podium block + rank materials (${disposed.m.size})`);
  assert.equal(disposed.t.size, 3, 'disposed all 3 pixel rank textures');

  // 6. Ineligible results earn zero podium and (for DQ/OUT/estimated/timetrial) zero victory banner
  const ineligibleCases = [
    { name: 'timetrial', noBanner: true, data: { mode: 'timetrial', results: [SAMPLE_RESULTS[0]] } },
    { name: 'row mode', noBanner: false, data: { mode: 'row', results: SAMPLE_RESULTS } },
    { name: 'row DQ', noBanner: true, data: { mode: 'row', results: [{ ...SAMPLE_RESULTS[0], dq: true }, SAMPLE_RESULTS[1], SAMPLE_RESULTS[2]] } },
    { name: 'Water Fight eliminated OUT', noBanner: true, data: { mode: 'battle', results: [{ ...SAMPLE_RESULTS[0], out: true }, SAMPLE_RESULTS[1], SAMPLE_RESULTS[2]] } },
    { name: 'human DQ', noBanner: true, data: { mode: 'quick', results: [{ ...SAMPLE_RESULTS[0], dq: true }, SAMPLE_RESULTS[1], SAMPLE_RESULTS[2]] } },
    { name: 'estimated human', noBanner: true, data: { mode: 'quick', results: [{ ...SAMPLE_RESULTS[0], estimated: true }, SAMPLE_RESULTS[1], SAMPLE_RESULTS[2]] } },
  ];
  for (const tc of ineligibleCases) {
    const h2 = mountFinale({ track: TRACKS['bathhouse-row'], mirror: false });
    h2.step(0);
    h2.App.screens.show('results', tc.data);
    h2.step(0);
    assert.equal(h2.finale.state().podium, null, `${tc.name}: no podium built`);
    if (tc.noBanner) assert.equal(h2.App.screens.app.banner, null, `${tc.name}: no false victory banner`);
    assert.equal(h2.dataset.podium, undefined, `${tc.name}: data-podium not set`);
  }
});
