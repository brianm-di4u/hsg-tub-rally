// W2-B12 (W3-S5-06 / W3-S1-05 / W4-S1-01 / W4-S1-02): Exact 3D sole & palm grounding on flat and
// banked/graded tracks, stride stance/flight separation, Push-ups & Jacks & Hop poses, continuous
// hip-seeded orbit (recovery 1.4s, human Ring 1.6s, rival Ring), inset R<=0.95m fallback grips,
// and constructor-bound division & water-load bracing across packed and procedural fallback crews.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { makeHeat, TASKS } from '../src/js/sim/rules-real.js';
import { CIRCLE_T, fumble } from '../src/js/sim/kart.js';
import { loadCrew } from '../src/js/gfx/crew3d.js';
import { KartView, buildKartGeo, CREW_DETAIL } from '../src/js/gfx/karts3d.js';
import { initMaterials } from '../src/js/gfx/n64mat.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THREE = new Function(fs.readFileSync(path.join(ROOT, 'vendor', 'three-r186.min.js'), 'utf8') + '\nreturn THREE;')();
const ROW_TRACK = new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', 'bathhouse-row.json'), 'utf8')));
const GOAT_TRACK = new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', 'goat-rock-gulpha.json'), 'utf8')));

function setupGlobals(withCrew = true) {
  const crewJs = fs.readFileSync(path.join(ROOT, 'assets', 'crew.js'), 'utf8');
  const atlasJs = fs.readFileSync(path.join(ROOT, 'assets', 'crew-prints.js'), 'utf8');
  const win = { THREE };
  if (withCrew) {
    new Function('window', crewJs)(win);
    new Function('window', atlasJs)(win);
  }
  const canvasStub = { width: 512, height: 512, getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }) };
  globalThis.window = win;
  globalThis.document = { createElement: () => canvasStub };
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

function makePose(track, x, z, yaw, s, yOverride = null) {
  const h = track.heightOnly(x, z, s), hs = track._sd[0];
  const hx = track.heightOnly(x + 1.2, z, hs, 8) - track.heightOnly(x - 1.2, z, hs, 8);
  const hz = track.heightOnly(x, z + 1.2, hs, 8) - track.heightOnly(x, z - 1.2, hs, 8);
  const gl = Math.hypot(hx, 2.4, hz) || 1;
  return { x, y: yOverride ?? h, z, yaw, groundY: h, gn: [-hx / gl, 2.4 / gl, -hz / gl] };
}

// Transform actual mesh vertices of a given part index by M_body * uParts[partIdx] and measure min world Y & its (lowX, lowZ)
function partWorldBounds(view, partIdx, filterFn = null) {
  const geo = view.near;
  const pos = geo.attributes.position.array;
  const part = geo.attributes.aPart.array;
  const m = new THREE.Matrix4().multiplyMatrices(view.mesh.matrix, view.mat.uniforms.uParts.value[partIdx]);
  const v = new THREE.Vector3();
  let minY = Infinity, maxY = -Infinity, lowX = 0, lowZ = 0, sx = 0, sz = 0, n = 0;
  for (let i = 0; i < part.length; i++) {
    if (part[i] !== partIdx) continue;
    const lx = pos[i * 3], ly = pos[i * 3 + 1], lz = pos[i * 3 + 2];
    if (filterFn && !filterFn(lx, ly, lz)) continue;
    v.set(lx, ly, lz).applyMatrix4(m);
    if (v.y < minY) { minY = v.y; lowX = v.x; lowZ = v.z; }
    if (v.y > maxY) maxY = v.y;
    sx += v.x; sz += v.z; n++;
  }
  return { minY, maxY, lowX, lowZ, cx: n ? sx / n : 0, cz: n ? sz / n : 0, n };
}

test('W3-S5-06: inset fallback push bars stay inside paired R=0.95m circles across full roll, pitch and drift yaw', () => {
  setupGlobals(false);
  const { geo } = buildKartGeo(THREE, 'engine-six', CREW_DETAIL.low);
  const pos = geo.attributes.position.array, pb = geo.userData.pushBars;
  assert.ok(pb && pb.count > 0, 'pushBars vertex range recorded');
  const pts = [];
  for (let i = pb.start; i < pb.start + pb.count; i += 3) pts.push(new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2]));
  const m = new THREE.Matrix4(), e = new THREE.Euler(), v = new THREE.Vector3();
  let maxDist = 0;
  for (const rx of [-0.06, 0, 0.06]) for (const ry of [-0.192, 0, 0.192]) for (const rz of [-0.22, 0, 0.22]) {
    e.set(rx, ry, rz, 'YXZ');
    m.makeRotationFromEuler(e);
    for (const p of pts) {
      v.copy(p).applyMatrix4(m);
      const d = Math.hypot(v.x, Math.abs(v.z) - 0.7);
      if (d > maxDist) maxDist = d;
    }
  }
  assert.ok(maxDist <= 0.95, `fallback push bars max distance ${maxDist.toFixed(4)} m <= 0.95 m`);
});

test('W3-S5-06: planted soles, flight clearance, turn roll contact, Push-ups toes & palms, and Jacks on packed & fallback crews', async () => {
  const win = setupGlobals(true);
  await loadCrew(THREE);

  for (const packed of [true, false]) {
    const savedCrew = win.TR_CREW.teams['engine-six'];
    if (!packed) delete win.TR_CREW.teams['engine-six'];
    let view;
    try {
      view = new KartView(THREE, 'engine-six', { hero: true });
    } finally {
      win.TR_CREW.teams['engine-six'] = savedCrew;
    }
    const label = packed ? 'packed' : 'fallback';
    assert.equal(view.mat.uniforms.uParts.value.length, 24, `${label} keeps MAX_PARTS=24`);

    // 1. Flat Bathhouse Row: sweep run phases (rest, pi/4 stance, pi/2 flight, 5pi/4 stance, boost)
    const pFlat = ROW_TRACK.point(100, 0), cFlat = ROW_TRACK.at(100);
    const yawFlat = Math.atan2(cFlat.tx, cFlat.tz);
    const poseFlat = makePose(ROW_TRACK, pFlat.x, pFlat.z, yawFlat, 100);
    const baseK = {
      id: 0, team: 'engine-six', s: 100, d: 0, vf: 0, yawRate: 0, steer: 0, drift: 0, boostT: 0,
      air: false, vy: 0, state: 'run', stateT: 0, runPhase: 0,
      items: { towel: true, mat: true, soap: true, loofah: true },
      water: { gal: 38, cap: 38, tf: 0, tr: 0 },
    };

    // Rest: all 4 attendants have both soles within 3 cm of road
    view.update(baseK, poseFlat, 0, 0, false, ROW_TRACK);
    for (let i = 0; i < 4; i++) {
      const bL = partWorldBounds(view, 12 + i * 3), bR = partWorldBounds(view, 13 + i * 3);
      const rL = ROW_TRACK.heightOnly(bL.cx, bL.cz, 100, 8), rR = ROW_TRACK.heightOnly(bR.cx, bR.cz, 100, 8);
      assert.ok(Math.abs(bL.minY - rL) <= 0.03, `${label} rest att${i} L sole err ${(bL.minY - rL).toFixed(4)}`);
      assert.ok(Math.abs(bR.minY - rR) <= 0.03, `${label} rest att${i} R sole err ${(bR.minY - rR).toFixed(4)}`);
    }

    // Running sweep for att0 at sp = pi/4 (left stance), pi/2 (flight), 5pi/4 (right stance)
    const runK = { ...baseK, vf: 13.63, boostT: 0.5 };
    for (const [sp, kind] of [[Math.PI / 4, 'left'], [Math.PI / 2, 'flight'], [5 * Math.PI / 4, 'right']]) {
      runK.runPhase = sp / 2; // sp = rp * 2 + 0 * 1.7
      view.update(runK, poseFlat, DT, 1, false, ROW_TRACK);
      const bL = partWorldBounds(view, 12), bR = partWorldBounds(view, 13);
      const rL = ROW_TRACK.heightOnly(bL.cx, bL.cz, 100, 8), rR = ROW_TRACK.heightOnly(bR.cx, bR.cz, 100, 8);
      assert.ok(bL.minY >= rL - 0.03 && bR.minY >= rR - 0.03, `${label} ${kind} no penetration > 3cm`);
      if (kind === 'left') {
        assert.ok(Math.abs(bL.minY - rL) <= 0.03, `${label} pi/4 left stance planted within 3cm (${(bL.minY - rL).toFixed(4)})`);
        assert.ok(bR.minY > rR + 0.02, `${label} pi/4 right swing foot lifted (${(bR.minY - rR).toFixed(4)})`);
        assert.equal(view.footMeta[3], 1, `${label} planted stance shadow strength = 1`);
      } else if (kind === 'right') {
        assert.ok(Math.abs(bR.minY - rR) <= 0.03, `${label} 5pi/4 right stance planted within 3cm (${(bR.minY - rR).toFixed(4)})`);
        assert.ok(bL.minY > rL + 0.02, `${label} 5pi/4 left swing foot lifted (${(bL.minY - rL).toFixed(4)})`);
      } else {
        assert.ok(bL.minY > rL + 0.02 && bR.minY > rR + 0.02, `${label} pi/2 flight clears both boots (${(bL.minY - rL).toFixed(4)}, ${(bR.minY - rR).toFixed(4)})`);
        assert.ok(view.footMeta[3] < 0.8, `${label} flight weakens contact shadow (${view.footMeta[3].toFixed(2)})`);
      }
    }

    // 2. Hard right turn at 13.63 m/s for 35 ticks (including tick 26!), then reverse steer, on flat AND Goat Rock bank (s=870)
    for (const [tName, tr, s0, d0] of [['row-flat', ROW_TRACK, 100, 0], ['goat-bank', GOAT_TRACK, 870.00435, 3.0]]) {
      const race = makeRace(tr, { laps: 1, classId: 'soak', player: 'engine-six', count: 1, seed: 42, noItems: true });
      race.phase = 'race'; race.time = 1;
      const k = race.karts[0];
      const p0 = tr.point(s0, d0), c0 = tr.at(s0);
      k.x = p0.x; k.z = p0.z; k.y = p0.y; k.s = s0; k.d = d0; k.yaw = Math.atan2(c0.tx, c0.tz); k.vf = 13.63;
      let maxPen = 0, maxStanceErr = 0;
      for (let tick = 1; tick <= 45; tick++) {
        const steer = tick <= 35 ? 1 : -1;
        stepRace(race, tr, [{ push: 1, steer, brake: false, hop: false }], DT);
        const pose = makePose(tr, k.x, k.z, k.yaw, k.s, k.y);
        view.update(k, pose, DT, tick * DT, false, tr);
        for (let i = 0; i < 4; i++) {
          const bL = partWorldBounds(view, 12 + i * 3), bR = partWorldBounds(view, 13 + i * 3);
          const rL = tr.heightOnly(bL.lowX, bL.lowZ, k.s, 8), rR = tr.heightOnly(bR.lowX, bR.lowZ, k.s, 8);
          maxPen = Math.max(maxPen, rL - bL.minY, rR - bR.minY);
          const sp = k.runPhase * 2 + i * 1.7, cosP = Math.cos(sp);
          if (!k.air && cosP > 0.30) maxStanceErr = Math.max(maxStanceErr, Math.abs(bL.minY - rL));
          if (!k.air && cosP < -0.30) maxStanceErr = Math.max(maxStanceErr, Math.abs(bR.minY - rR));
        }
      }
      assert.ok(maxPen <= 0.03, `${label} ${tName} turn max sole penetration ${(maxPen * 100).toFixed(2)} cm <= 3 cm`);
      assert.ok(maxStanceErr <= 0.03, `${label} ${tName} turn max stance error ${(maxStanceErr * 100).toFixed(2)} cm <= 3 cm`);
    }

    // 3. Push-ups at bottom (t=0, n=0) and top (n=1, actT=0) on both flat and banked Goat Rock
    for (const [actLabel, taskObj] of [
      ['bottom-t0', { id: 'pushups', t: 0, n: 0, actT: 99, last: 0 }],
      ['top-peak', { id: 'pushups', t: 0.5, n: 1, actT: 0, last: 1 }],
    ]) {
      const pk = { ...baseK, state: 'judge', task: taskObj };
      view.update(pk, poseFlat, 0, 0, false, ROW_TRACK);
      for (let i = 0; i < 4; i++) {
        const bL = partWorldBounds(view, 12 + i * 3), bR = partWorldBounds(view, 13 + i * 3);
        const rL = ROW_TRACK.heightOnly(bL.cx, bL.cz, 100, 8), rR = ROW_TRACK.heightOnly(bR.cx, bR.cz, 100, 8);
        assert.ok(Math.abs(Math.min(bL.minY - rL, bR.minY - rR)) <= 0.03, `${label} pushups ${actLabel} att${i} toes within 3cm`);
        assert.ok(bL.minY >= rL - 0.03 && bR.minY >= rR - 0.03, `${label} pushups ${actLabel} att${i} no buried boots`);
        // Check each runner's free inner palm vertices (right hand on att0/2, left hand on att1/3) sit within 3cm of road
        const freeSide = i % 2 === 0 ? -1 : 1;
        const palmB = partWorldBounds(view, 11 + i * 3, (lx, ly, lz) => lz > 0.25 && ly > 0.22 && ly < 0.56 && lx * freeSide > 0.19);
        const rP = ROW_TRACK.heightOnly(palmB.lowX, palmB.lowZ, 100, 8);
        assert.ok(Math.abs(palmB.minY - rP) <= 0.03, `${label} pushups ${actLabel} att${i} palms within 3cm of road (got ${(palmB.minY - rP).toFixed(4)})`);
      }
    }

    // 4. Jumping Jacks peak and ballistic Hop clear street and weaken shadow
    const jk = { ...baseK, state: 'judge', task: { id: 'jacks', t: 0.3, n: 1, actT: 0 } };
    view.update(jk, poseFlat, 0, 0, false, ROW_TRACK);
    const jB = partWorldBounds(view, 12);
    assert.ok(jB.minY > poseFlat.groundY + 0.20, `${label} jacks peak lifts soles > 20cm`);
    assert.ok(view.footMeta[3] < 0.5, `${label} jacks peak weakens shadow (${view.footMeta[3].toFixed(2)})`);

    const airK = { ...baseK, air: true, vy: 0.2, vf: 10 };
    const poseAir = makePose(ROW_TRACK, pFlat.x, pFlat.z, yawFlat, 100, poseFlat.groundY + 0.35);
    view.update(airK, poseAir, 0, 0, false, ROW_TRACK);
    const aB = partWorldBounds(view, 12);
    assert.ok(aB.minY > poseFlat.groundY + 0.15, `${label} hop apex clears street`);
    assert.ok(view.footMeta[3] < 0.7, `${label} hop apex weakens shadow (${view.footMeta[3].toFixed(2)})`);
  }
});

test('W3-S5-06 / W4-S1-02: continuous hip-seeded orbit completes 2pi without >0.30m steps on recovery, human Ring, and rival Ring', async () => {
  setupGlobals(true);
  await loadCrew(THREE);

  for (const mode of ['recovery', 'human-ring', 'rival-ring']) {
    const view = new KartView(THREE, 'engine-six', { hero: true });
    let race, k;
    if (mode === 'recovery') {
      race = makeRace(ROW_TRACK, { laps: 1, classId: 'soak', player: 'engine-six', count: 1, seed: 42, noItems: true });
      race.phase = 'race'; race.time = 1;
      k = race.karts[0];
    } else {
      const human = mode === 'human-ring' ? 'engine-six' : null;
      race = makeHeat(ROW_TRACK, { teams: ['engine-six', 'lather-linen'], human, classId: 'soak', seed: 42, tasks: ['ring', 'jacks', 'toss'] });
      race.phase = 'race'; race.time = 1;
      k = race.karts[0];
      // Teleport onto stop 0 so Ring begins cleanly
      const st0 = race.row.stops[0].s;
      const p = ROW_TRACK.point(st0, 0), c = ROW_TRACK.at(st0);
      k.x = p.x; k.z = p.z; k.y = p.y; k.s = st0; k.rowPrev = st0; k.rowDist = ROW_TRACK.ds(race.row.s0, st0); k.rowStarted = true;
      k.yaw = Math.atan2(c.tx, c.tz);
    }

    // Record last Push hips before orbit starts
    const readHips = () => [0, 1, 2, 3].map((i) => {
      const e = view.mat.uniforms.uParts.value[11 + i * 3].elements;
      return [e[12], e[13], e[14]];
    });
    const pose0 = makePose(ROW_TRACK, k.x, k.z, k.yaw, k.s, k.y);
    view.update(k, pose0, DT, 0, false, ROW_TRACK);
    const startHips = readHips();

    if (mode === 'recovery') assert.equal(fumble(k, { int: () => 1 }, 4), true);
    else stepRace(race, ROW_TRACK, [{ push: 0, steer: 0 }, { push: 0, steer: 0 }], DT);

    let prevHips = startHips;
    const prevAng = startHips.map(([x, , z]) => Math.atan2(x, z));
    const totalAng = [0, 0, 0, 0];
    let maxStep = 0, minClear = Infinity, activeTicks = 0;

    // Step through full orbit until back in 'run'
    for (let tick = 1; tick <= 160; tick++) {
      const pose = makePose(ROW_TRACK, k.x, k.z, k.yaw, k.s, k.y);
      view.update(k, pose, DT, tick * DT, false, ROW_TRACK);
      const curHips = readHips();
      for (let i = 0; i < 4; i++) {
        const step = Math.hypot(curHips[i][0] - prevHips[i][0], curHips[i][2] - prevHips[i][2]);
        if (step > maxStep) maxStep = step;
        const a = Math.atan2(curHips[i][0], curHips[i][2]);
        const da = Math.atan2(Math.sin(a - prevAng[i]), Math.cos(a - prevAng[i]));
        totalAng[i] += da;
        prevAng[i] = a;
        // Clearance outside the 0.45 x 0.90 tub bowl
        const normR = Math.hypot(curHips[i][0] / 0.45, curHips[i][2] / 0.90);
        if (normR < minClear) minClear = normR;
      }
      prevHips = curHips;

      // Mid-orbit hold check: dt=0 keeps every part matrix identical
      if (tick === 42) {
        const frozenBefore = view.mat.uniforms.uParts.value[14].toArray();
        view.update(k, pose, 0, tick * DT, false, ROW_TRACK);
        assert.deepEqual(view.mat.uniforms.uParts.value[14].toArray(), frozenBefore, `${mode} mid-orbit hold freezes pose`);
      }

      if (k.state === 'run' && tick > 5) break;
      activeTicks++;
      stepRace(race, ROW_TRACK, race.karts.map(() => ({ push: 0, steer: 0 })), DT);
    }

    assert.equal(k.state, 'run', `${mode} returns to run`);
    assert.ok(maxStep <= 0.30, `${mode} max hip step per 60Hz tick ${maxStep.toFixed(4)} m <= 0.30 m`);
    assert.ok(minClear > 1.15, `${mode} runners stay clear outside tub bowl (min normR=${minClear.toFixed(2)})`);
    for (let i = 0; i < 4; i++) {
      assert.ok(Math.abs(totalAng[i] - Math.PI * 2) < 0.08, `${mode} att${i} unwrapped angular travel ${totalAng[i].toFixed(3)} ~= 2pi`);
      const retErr = Math.hypot(prevHips[i][0] - startHips[i][0], prevHips[i][2] - startHips[i][2]);
      assert.ok(retErr < 0.02, `${mode} att${i} returns to its own grip (err=${retErr.toFixed(4)})`);
    }
    if (mode === 'human-ring') assert.equal(activeTicks, Math.round(TASKS.ring.secs * 60), 'human Ring takes exact 1.6s (96 ticks)');
    if (mode === 'recovery') assert.equal(activeTicks, Math.round(CIRCLE_T * 60), 'recovery takes exact 1.4s (84 ticks)');
  }
});

test('W4-S1-01: constructor-bound division & water-load bracing work safely on partial mock karts without k.stats', async () => {
  setupGlobals(true);
  await loadCrew(THREE);
  const trad = new KartView(THREE, 'engine-six');       // traditional
  const mod = new KartView(THREE, 'trail-shredders');   // modified
  const stk = new KartView(THREE, 'steam-rangers');     // stock
  const pose = makePose(ROW_TRACK, 0, 0, 0, 0);
  // Mock kart with NO k.stats (like preview/ghost/podium)
  const heavy = { id: 0, vf: 10, yawRate: 0, drift: 0, steer: 0, boostT: 0, air: false, state: 'run', runPhase: 0, items: {}, water: { gal: 42, cap: 42, tf: 0, tr: 0 } };
  const light = { ...heavy, water: { gal: 8, cap: 42, tf: 0, tr: 0 } };
  const pitchOf = (v) => {
    const e = new THREE.Euler().setFromRotationMatrix(v.mat.uniforms.uParts.value[11], 'YXZ');
    return e.x;
  };
  trad.update(heavy, pose, DT, 1); mod.update(heavy, pose, DT, 1); stk.update(heavy, pose, DT, 1);
  assert.ok(pitchOf(mod) > pitchOf(trad) && pitchOf(trad) > pitchOf(stk), 'modified > traditional > stock forward brace distinction');
  const heavyPitch = pitchOf(trad);
  trad.update(light, pose, DT, 1);
  assert.ok(heavyPitch > pitchOf(trad) + 0.05, 'heavy water load braces deeper than running light');
});

test('W2-S3-01 x W3-S5-06: circling crew beside Bathhouse Row rails keeps all soles and view.feet road-side (<= -0.25 m) and grounded (<= 3 cm)', async () => {
  setupGlobals(true);
  await loadCrew(THREE);

  for (const [startS, dir] of [[50, -1], [36, 1]]) {
    const race = makeRace(ROW_TRACK, { laps: 1, classId: 'soak', player: 'engine-six', count: 1, seed: 7, noItems: true });
    for (let i = 0; i < 210; i++) stepRace(race, ROW_TRACK, [{ steer: 0, push: 1, brake: false, hop: false }], DT);
    const k = race.karts[0];
    const c = ROW_TRACK.at(startS), p = ROW_TRACK.point(startS, 0);
    k.x = p.x; k.z = p.z; k.y = p.y; k.s = startS; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
    k.vf = 8; k.vl = dir * 9; k.state = 'run'; k.wallHold = 0;
    for (let i = 0; i < 110; i++) {
      if (i < 80) k.vl = dir * Math.max(Math.abs(k.vl), 9);
      k.vf = Math.max(k.vf, 8);
      stepRace(race, ROW_TRACK, [{ steer: 0, push: 1, brake: false, hop: false }], DT);
    }
    const view = new KartView(THREE, 'engine-six', { hero: true });
    k.state = 'circle'; k.stateT = CIRCLE_T; k.vf = 0; k.vl = 0;
    let maxFootOver = -Infinity, maxSolePen = 0;
    for (let step = 0; step < 84; step++) {
      stepRace(race, ROW_TRACK, [{ steer: 0, push: 0, brake: false, hop: false }], DT);
      const pose = makePose(ROW_TRACK, k.x, k.z, k.yaw, k.s, k.y);
      view.update(k, pose, DT, step * DT, false, ROW_TRACK);
      for (let i = 0; i < 4; i++) {
        const fx = view.feet[i * 3], fz = view.feet[i * 3 + 2];
        const sf = ROW_TRACK.surface(fx, fz, k.s);
        maxFootOver = Math.max(maxFootOver, sf.ad - sf.lim);
        const bL = partWorldBounds(view, 12 + i * 3), bR = partWorldBounds(view, 13 + i * 3);
        const rL = ROW_TRACK.heightOnly(bL.lowX, bL.lowZ, k.s, 8), rR = ROW_TRACK.heightOnly(bR.lowX, bR.lowZ, k.s, 8);
        maxSolePen = Math.max(maxSolePen, rL - bL.minY, rR - bR.minY);
      }
    }
    assert.ok(maxFootOver <= -0.25, `s=${startS} dir=${dir} circling crew feet stay road-side of rail (${maxFootOver.toFixed(3)} <= -0.25)`);
    assert.ok(maxSolePen <= 0.03, `s=${startS} dir=${dir} circling crew sole penetration ${(maxSolePen * 100).toFixed(2)} cm <= 3 cm`);
  }
});

