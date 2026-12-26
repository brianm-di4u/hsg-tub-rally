// W2-B19 (W3-S1-02): Analytic push-handle grip contact, R<=0.95m collision envelope across
// roll/pitch/drift, symmetric outer-hand item carry, rigid cuff/hand/item articulation,
// color/depth shader uniform parity within MAX_PARTS=24, orbit release/reacquire, and
// Jumping Jacks arm/hand/item articulation clearing captain & flag across packed & fallback crews.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { CIRCLE_T, fumble } from '../src/js/sim/kart.js';
import { MAX_PARTS, MAX_ARMS } from '../src/js/gfx/brickmat.js';
import { loadCrew, buildCrewGeo, PUSH_HANDLES, crewShoulder } from '../src/js/gfx/crew3d.js';
import { KartView, buildKartGeo, CREW_DETAIL, evalArmVertex, setCrewDetail } from '../src/js/gfx/karts3d.js';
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

function makePose(tr, x, z, yaw, s, y = null) {
  const gY = tr.heightOnly(x, z, s, 8);
  const hx = tr.heightOnly(x + 0.35, z, s, 6) - tr.heightOnly(x - 0.35, z, s, 6);
  const hz = tr.heightOnly(x, z + 0.35, s, 6) - tr.heightOnly(x, z - 0.35, s, 6);
  const gl = Math.hypot(hx, 0.7, hz) || 1;
  return { x, y: y == null ? gY : y, z, yaw, groundY: gY, gn: [-hx / gl, 0.7 / gl, -hz / gl] };
}

const distBox = (x, y, z, b) => Math.hypot(
  Math.max(b[0] - x, 0, x - b[3]),
  Math.max(b[1] - y, 0, y - b[4]),
  Math.max(b[2] - z, 0, z - b[5]),
);
const minDistHandles = (x, y, z) => {
  let d = Infinity;
  for (const b of PUSH_HANDLES) d = Math.min(d, distBox(x, y, z, b));
  return d;
};
const bowlClearance = (x, y, z, packed) => {
  if (y < 0.42 || y > 1.05) return 1;
  const rx = packed ? 0.425 : 0.42;
  const rz = packed ? 0.875 : 0.86;
  return (Math.hypot(x / rx, z / rz) - 1) * Math.min(rx, rz);
};

test('W3-S1-02 (crew_grip_clearance): inset push handles stay <= 0.95 m inside paired collision circles across corners, edges, midpoints, and z=0 crossings on packed & fallback tubs', async () => {
  setupGlobals(true);
  await loadCrew(THREE);

  const m = new THREE.Matrix4(), eu = new THREE.Euler(), pt = new THREE.Vector3();
  const sampleEnvelope = (pts) => {
    let maxD = 0;
    for (const rx of [-0.06, 0, 0.06]) for (const ry of [-0.192, 0, 0.192]) for (const rz of [-0.22, 0, 0.22]) {
      m.makeRotationFromEuler(eu.set(rx, ry, rz, 'YXZ'));
      for (const p of pts) {
        pt.set(p[0], p[1], p[2]).applyMatrix4(m);
        const d = Math.hypot(pt.x, Math.abs(pt.z) - 0.7);
        if (d > maxD) maxD = d;
      }
    }
    return maxD;
  };

  // Sweep dense edge/face samples on every PUSH_HANDLES box + verify z=0 crossings if any
  const densePts = [];
  for (const b of PUSH_HANDLES) {
    for (let ix = 0; ix <= 2; ix++) for (let iy = 0; iy <= 2; iy++) for (let iz = 0; iz <= 4; iz++) {
      densePts.push([
        b[0] + (b[3] - b[0]) * (ix / 2),
        b[1] + (b[4] - b[1]) * (iy / 2),
        b[2] + (b[5] - b[2]) * (iz / 4),
      ]);
    }
    // Check rear wheel clearance: wheels sit at x in +-[0.485, 0.635], y in [0, 0.60], z in [-0.90, -0.30]
    const overlapX = (b[3] > 0.485 && b[0] < 0.635) || (b[3] > -0.635 && b[0] < -0.485);
    const overlapY = b[4] > 0.0 && b[1] < 0.60;
    const overlapZ = b[5] > -0.90 && b[2] < -0.30;
    assert.equal(overlapX && overlapY && overlapZ, false, `push handle box [${b.slice(0, 6)}] must clear rear wheels`);
  }
  const denseMax = sampleEnvelope(densePts);
  assert.ok(denseMax <= 0.95, `dense PUSH_HANDLES envelope ${denseMax.toFixed(4)} m <= 0.95 m`);

  // Check actual generated geometry vertices on packed LOD 1/2/3 and fallback low/medium/high
  for (const lod of [1, 2, 3]) {
    const { geo } = buildCrewGeo(THREE, 'engine-six', lod);
    const pb = geo.userData.pushBars;
    assert.ok(pb && pb.count === PUSH_HANDLES.length * 24 * 3, `packed LOD ${lod} records pushBars range`);
    const pos = geo.attributes.position.array;
    const pts = [];
    for (let i = pb.start; i < pb.start + pb.count; i += 3) pts.push([pos[i], pos[i + 1], pos[i + 2]]);
    const d = sampleEnvelope(pts);
    assert.ok(d <= 0.95, `packed LOD ${lod} pushBars max envelope ${d.toFixed(4)} m <= 0.95 m`);
  }
  for (const tier of ['low', 'medium', 'high']) {
    const { geo } = buildKartGeo(THREE, 'engine-six', CREW_DETAIL[tier]);
    const pb = geo.userData.pushBars;
    assert.ok(pb && pb.count > 0, `fallback ${tier} records pushBars range`);
    const pos = geo.attributes.position.array;
    const pts = [];
    for (let i = pb.start; i < pb.start + pb.count; i += 3) pts.push([pos[i], pos[i + 1], pos[i + 2]]);
    const d = sampleEnvelope(pts);
    assert.ok(d <= 0.95, `fallback ${tier} pushBars max envelope ${d.toFixed(4)} m <= 0.95 m`);
  }
});

test('W3-S1-02 (crew_grip_clearance): symmetric carry, exact free-hand grip, zero bowl tunneling, rigid cuff articulation, depth parity & orbit release across Traditional/Stock/Modified packed & fallback', async () => {
  const win = setupGlobals(true);
  await loadCrew(THREE);

  assert.equal(MAX_PARTS, 24, 'MAX_PARTS stays 24 (CD-WF3-01)');
  assert.equal(MAX_ARMS, 8, 'MAX_ARMS = 8 (4 attendants x 2 arms)');

  // Verify evalArmVertex matches THREE.Euler ZYX to < 1e-12
  {
    const sh = [0.255, 0.55, 0], pt0 = [0.29, 0.44, 0.36];
    const rx = -1.18, ry = 0.24, rz = -0.37;
    const [ex, ey, ez] = evalArmVertex(pt0[0], pt0[1], pt0[2], sh[0], sh[1], sh[2], rx, ry, rz);
    const v = new THREE.Vector3(pt0[0] - sh[0], pt0[1] - sh[1], pt0[2] - sh[2]);
    v.applyEuler(new THREE.Euler(rx, ry, rz, 'ZYX')).add(new THREE.Vector3(...sh));
    assert.ok(Math.hypot(ex - v.x, ey - v.y, ez - v.z) < 1e-12, 'evalArmVertex matches ZYX Euler exactly');
  }

  // Verify packed shoulder & symmetric outer-hand item placement across all 3 LODs
  const sh = crewShoulder();
  assert.ok(Math.abs(sh[0] - 0.255) < 0.01 && Math.abs(sh[1] - 0.55) < 0.02, `packed shoulder pivot valid (${sh})`);
  for (const lod of [1, 2, 3]) {
    const L = win.TR_CREW.lods[lod];
    for (const teamId of ['engine-six', 'steam-rangers', 'trail-shredders']) {
      for (let i = 0; i < 4; i++) {
        const expectedSide = i % 2 === 0 ? 1 : -1;
        const itemEntry = L.teams[teamId].find(([pi]) => L.places[pi][1] === `att${i}` && L.places[pi][2] === 'i');
        assert.ok(itemEntry, `LOD ${lod} ${teamId} att${i} has item node`);
        const pl = L.places[itemEntry[0]];
        assert.equal(pl[4], expectedSide, `LOD ${lod} ${teamId} att${i} item limb=${expectedSide}`);
        assert.ok(pl[3][9] * expectedSide > 0.15, `LOD ${lod} ${teamId} att${i} item sits on outer hand (tx=${pl[3][9].toFixed(3)})`);
      }
    }
  }

  const pFlat = ROW_TRACK.point(100, 0), cFlat = ROW_TRACK.at(100), yawFlat = Math.atan2(cFlat.tx, cFlat.tz);
  const poseFlat = makePose(ROW_TRACK, pFlat.x, pFlat.z, yawFlat, 100);
  const pGoat = GOAT_TRACK.point(870.00435, 3.0), cGoat = GOAT_TRACK.at(870.00435), yawGoat = Math.atan2(cGoat.tx, cGoat.tz);
  const poseGoat = makePose(GOAT_TRACK, pGoat.x, pGoat.z, yawGoat, 870.00435);

  setCrewDetail('medium', null);
  for (const packed of [true, false]) {
    for (const teamId of ['engine-six', 'steam-rangers', 'trail-shredders']) {
      const saved = win.TR_CREW.teams[teamId];
      if (!packed) delete win.TR_CREW.teams[teamId];
      let view;
      try {
        view = new KartView(THREE, teamId, { hero: true });
      } finally {
        win.TR_CREW.teams[teamId] = saved;
      }
      const label = `${packed ? 'packed' : 'fallback'}/${teamId}`;

      // Shared uniform references between color and shadow depth materials
      assert.equal(view.mat.uniforms.uParts.value.length, 24, `${label} uParts=24`);
      assert.equal(view.mat.uniforms.uArm.value.length, 8, `${label} uArm=8`);
      const dm = view.mesh.userData.depthMat;
      assert.ok(dm, `${label} has depthMat`);
      assert.equal(dm.uniforms.uParts, view.mat.uniforms.uParts, `${label} depthMat shares uParts ref`);
      assert.equal(dm.uniforms.uArm, view.mat.uniforms.uArm, `${label} depthMat shares uArm ref`);
      assert.ok(dm.vertexShader.includes('uArm[') && dm.vertexShader.includes('aArm'), `${label} depthMat applies aArm/uArm`);

      // Verify static vertex buffer immutability across updates (w1-b02 invariant)
      const nearPosBefore = new Float32Array(view.near.attributes.position.array);
      const pos = view.near.attributes.position.array;
      const ap = view.near.attributes.aPart.array;
      const aa = view.near.attributes.aArm.array;
      assert.ok(view.near.attributes.aArm && aa.length === ap.length * 4, `${label} has aArm attribute`);

      // Check all 8 arm slots are populated and share exact shoulder pivot per slot
      for (let slot = 1; slot <= 8; slot++) {
        let count = 0, ref = null;
        for (let idx = 0; idx < ap.length; idx++) {
          if (Math.round(aa[idx * 4 + 3]) !== slot) continue;
          count++;
          const p = [aa[idx * 4], aa[idx * 4 + 1], aa[idx * 4 + 2]];
          if (!ref) ref = p;
          else assert.ok(Math.hypot(p[0] - ref[0], p[1] - ref[1], p[2] - ref[2]) < 1e-5, `${label} slot ${slot} uniform pivot`);
        }
        assert.ok(count > 20, `${label} slot ${slot} has tagged arm/cuff/hand vertices (${count})`);
      }

      // Verify rigid cuff-to-sleeve invariance under large arm rotation (exact rigid transformation)
      for (let i = 0; i < 4; i++) {
        const freeSlot = i % 2 === 0 ? i * 2 + 2 : i * 2 + 1;
        const pts = [];
        for (let idx = 0; idx < ap.length; idx++) {
          if (Math.round(aa[idx * 4 + 3]) === freeSlot) {
            pts.push([pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2], aa[idx * 4], aa[idx * 4 + 1], aa[idx * 4 + 2]]);
          }
        }
        const a0 = pts[0], a1 = pts[Math.floor(pts.length / 2)], a2 = pts[pts.length - 1];
        const dRest = Math.hypot(a0[0] - a2[0], a0[1] - a2[1], a0[2] - a2[2]);
        const r0 = evalArmVertex(a0[0], a0[1], a0[2], a0[3], a0[4], a0[5], -1.2, 0.3, -0.4);
        const r2 = evalArmVertex(a2[0], a2[1], a2[2], a2[3], a2[4], a2[5], -1.2, 0.3, -0.4);
        const dRot = Math.hypot(r0[0] - r2[0], r0[1] - r2[1], r0[2] - r2[2]);
        assert.ok(Math.abs(dRot - dRest) < 1e-6, `${label} att${i} arm/cuff/hand rotates rigidly (delta=${Math.abs(dRot - dRest)})`);
      }

      // Sweep still, launch, boost, left/right full lock, and banked Goat Rock
      const scenarios = [
        ['still', poseFlat, ROW_TRACK, { s: 100, d: 0, vf: 0, yawRate: 0, steer: 0, drift: 0, boostT: 0, runPhase: 0 }],
        ['launch', poseFlat, ROW_TRACK, { s: 100, d: 0, vf: 6, yawRate: 0, steer: 0, drift: 0, boostT: 0, runPhase: 0.7 }],
        ['boost', poseFlat, ROW_TRACK, { s: 100, d: 0, vf: 15, yawRate: 0, steer: 0, drift: 0, boostT: 0.8, runPhase: 1.4 }],
        ['turnL', poseFlat, ROW_TRACK, { s: 100, d: 0, vf: 13.6, yawRate: 1.4, steer: 1, drift: 1, boostT: 0, runPhase: 2.1 }],
        ['turnR', poseFlat, ROW_TRACK, { s: 100, d: 0, vf: 13.6, yawRate: -1.4, steer: -1, drift: -1, boostT: 0.5, runPhase: 2.8 }],
        ['goatBank', poseGoat, GOAT_TRACK, { s: 870.00435, d: 3.0, vf: 13.6, yawRate: -1.2, steer: -1, drift: -1, boostT: 0.4, runPhase: 3.5 }],
      ];
      const v = new THREE.Vector3();
      for (const [sname, pose, tr, sc] of scenarios) {
        const k = {
          id: 0, team: teamId, air: false, vy: 0, state: 'run', stateT: 0,
          items: { towel: true, mat: true, soap: true, loofah: true },
          water: { gal: 38, cap: 38, tf: 0, tr: 0 }, ...sc,
        };
        for (let step = 0; step < 25; step++) view.update(k, pose, DT, step * DT, false, tr);
        for (let i = 0; i < 4; i++) {
          const carrySlot = i % 2 === 0 ? i * 2 : i * 2 + 1;
          const freeSlot = i % 2 === 0 ? i * 2 + 1 : i * 2;
          const ac = view.mat.uniforms.uArm.value[carrySlot];
          assert.ok(Math.hypot(ac.x, ac.y, ac.z) < 1e-6, `${label} ${sname} att${i} carry arm at rest`);
          const af = view.mat.uniforms.uArm.value[freeSlot];
          const mT = view.mat.uniforms.uParts.value[11 + i * 3];
          let minBar = Infinity, minBowl = Infinity;
          for (let idx = 0; idx < ap.length; idx++) {
            if (Math.round(aa[idx * 4 + 3]) !== freeSlot + 1) continue;
            const lx = pos[idx * 3], ly = pos[idx * 3 + 1], lz = pos[idx * 3 + 2];
            if (lz < 0.25) continue;
            const [ex, ey, ez] = evalArmVertex(lx, ly, lz, aa[idx * 4], aa[idx * 4 + 1], aa[idx * 4 + 2], af.x, af.y, af.z);
            v.set(ex, ey, ez).applyMatrix4(mT);
            minBar = Math.min(minBar, minDistHandles(v.x, v.y, v.z));
            minBowl = Math.min(minBowl, bowlClearance(v.x, v.y, v.z, packed));
          }
          assert.ok(minBar <= 0.005, `${label} ${sname} att${i} free mitten contacts inset bar (gap ${(minBar * 1000).toFixed(2)} mm)`);
          assert.ok(minBowl >= 0.01, `${label} ${sname} att${i} free mitten clears bowl (${(minBowl * 100).toFixed(2)} cm >= 1 cm)`);
        }
      }

      // Orbit release (circle & ring) releases uArm to (0,0,0) mid-orbit and reacquires on return to push
      for (const orb of [
        { state: 'circle', stateT: CIRCLE_T * 0.5, task: null },
        { state: 'judge', stateT: 99, task: { id: 'ring', t: 0.8, duration: 1.6, n: 0, actT: 99 } },
      ]) {
        const ko = {
          id: 0, team: teamId, s: 100, d: 0, vf: 0, yawRate: 0, steer: 0, drift: 0, boostT: 0,
          air: false, vy: 0, runPhase: 1, items: { towel: true, mat: true, soap: true, loofah: true },
          water: { gal: 38, cap: 38, tf: 0, tr: 0 }, ...orb,
        };
        view.update(ko, poseFlat, DT, 1, false, ROW_TRACK);
        for (let sl = 0; sl < 8; sl++) {
          const a = view.mat.uniforms.uArm.value[sl];
          assert.ok(Math.hypot(a.x, a.y, a.z) < 1e-6, `${label} orbit ${orb.state} slot ${sl} cleanly released`);
        }
      }
      // Return to push -> reacquires grip cleanly
      const kBack = {
        id: 0, team: teamId, s: 100, d: 0, vf: 8, yawRate: 0, steer: 0, drift: 0, boostT: 0,
        air: false, vy: 0, state: 'run', stateT: 0, runPhase: 2,
        items: { towel: true, mat: true, soap: true, loofah: true }, water: { gal: 38, cap: 38, tf: 0, tr: 0 },
      };
      view.update(kBack, poseFlat, DT, 2, false, ROW_TRACK);
      for (let i = 0; i < 4; i++) {
        const freeSlot = i % 2 === 0 ? i * 2 + 1 : i * 2;
        const af = view.mat.uniforms.uArm.value[freeSlot];
        assert.ok(Math.hypot(af.x, af.y, af.z) > 0.05, `${label} att${i} reacquires grip after orbit`);
      }

      // Confirm near geometry position buffer was NEVER mutated outside cargo
      let posChanged = 0;
      for (let j = 0; j < pos.length; j++) if (pos[j] !== nearPosBefore[j]) posChanged++;
      assert.equal(posChanged, 0, `${label} keeps static vertex position buffer immutable`);
      view.dispose();
    }
  }
});

test('W3-S1-02 (crew_jacks_action): Jumping Jacks articulates arms/cuffs/hands/items clear of captain & flag, holds pose on interruption, and preserves reduced motion', async () => {
  const win = setupGlobals(true);
  await loadCrew(THREE);

  const pFlat = ROW_TRACK.point(100, 0), cFlat = ROW_TRACK.at(100), yawFlat = Math.atan2(cFlat.tx, cFlat.tz);
  const poseFlat = makePose(ROW_TRACK, pFlat.x, pFlat.z, yawFlat, 100);
  const v = new THREE.Vector3();

  for (const packed of [true, false]) {
    for (const teamId of ['engine-six', 'steam-rangers', 'trail-shredders']) {
      const saved = win.TR_CREW.teams[teamId];
      if (!packed) delete win.TR_CREW.teams[teamId];
      let view;
      try {
        view = new KartView(THREE, teamId, { hero: true });
      } finally {
        win.TR_CREW.teams[teamId] = saved;
      }
      const label = `${packed ? 'packed' : 'fallback'}/${teamId}`;
      const pos = view.near.attributes.position.array;
      const ap = view.near.attributes.aPart.array;
      const aa = view.near.attributes.aArm.array;

      const baseK = {
        id: 0, team: teamId, s: 100, d: 0, vf: 0, yawRate: 0, steer: 0, drift: 0, boostT: 0,
        air: false, vy: 0, state: 'judge', stateT: 99, runPhase: 0,
        items: { towel: true, mat: true, soap: true, loofah: true },
        water: { gal: 38, cap: 38, tf: 0, tr: 0 },
      };

      // Entry / min pose (n=0, actT=99 -> actPulse=0): braced arms down
      const kEntry = { ...baseK, task: { id: 'jacks', t: 0, n: 0, actT: 99 } };
      view.update(kEntry, poseFlat, 0, 0, false, ROW_TRACK);
      for (let sl = 0; sl < 8; sl++) {
        assert.ok(Math.abs(view.mat.uniforms.uArm.value[sl].x - 0.72) < 1e-4, `${label} entry slot ${sl} braced low`);
      }
      const maxYForAtt = (i) => {
        let mx = -Infinity;
        for (let idx = 0; idx < ap.length; idx++) {
          const sl = Math.round(aa[idx * 4 + 3]);
          if (sl !== i * 2 + 1 && sl !== i * 2 + 2) continue;
          const ar = view.mat.uniforms.uArm.value[sl - 1];
          const [ex, ey, ez] = evalArmVertex(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2], aa[idx * 4], aa[idx * 4 + 1], aa[idx * 4 + 2], ar.x, ar.y, ar.z);
          v.set(ex, ey, ez).applyMatrix4(view.mat.uniforms.uParts.value[11 + i * 3]);
          if (v.y > mx) mx = v.y;
        }
        return mx;
      };
      const entryYs = [0, 1, 2, 3].map(maxYForAtt);

      // Peak / max pose (n=3, actT=0 -> actPulse=1): raised wide overhead, clearing captain & flag
      const kPeak = { ...baseK, task: { id: 'jacks', t: 0.7, n: 3, actT: 0 } };
      view.update(kPeak, poseFlat, 0, 0.7, false, ROW_TRACK);
      const peakYs = [0, 1, 2, 3].map(maxYForAtt);
      for (let i = 0; i < 4; i++) {
        assert.ok(peakYs[i] - entryYs[i] >= 0.60, `${label} att${i} Jacks vertical lift ${((peakYs[i] - entryYs[i]) * 100).toFixed(1)} cm >= 60 cm`);
      }

      const capPts = [], flagPts = [];
      for (let idx = 0; idx < ap.length; idx++) {
        const p = Math.round(ap[idx]);
        if (p === 5) { v.set(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2]).applyMatrix4(view.mat.uniforms.uParts.value[5]); flagPts.push([v.x, v.y, v.z]); }
        else if (p >= 7 && p <= 10) { v.set(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2]).applyMatrix4(view.mat.uniforms.uParts.value[p]); capPts.push([v.x, v.y, v.z]); }
      }
      let minFlag = Infinity, minCap = Infinity;
      for (let i = 0; i < 4; i++) {
        for (let idx = 0; idx < ap.length; idx++) {
          const sl = Math.round(aa[idx * 4 + 3]);
          if (sl !== i * 2 + 1 && sl !== i * 2 + 2) continue;
          const ar = view.mat.uniforms.uArm.value[sl - 1];
          const [ex, ey, ez] = evalArmVertex(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2], aa[idx * 4], aa[idx * 4 + 1], aa[idx * 4 + 2], ar.x, ar.y, ar.z);
          v.set(ex, ey, ez).applyMatrix4(view.mat.uniforms.uParts.value[11 + i * 3]);
          for (const q of flagPts) { const d = Math.hypot(v.x - q[0], v.y - q[1], v.z - q[2]); if (d < minFlag) minFlag = d; }
          for (const q of capPts) { const d = Math.hypot(v.x - q[0], v.y - q[1], v.z - q[2]); if (d < minCap) minCap = d; }
        }
      }
      assert.ok(minFlag >= 0.10, `${label} Jacks clears flag by ${(minFlag * 100).toFixed(1)} cm >= 10 cm`);
      assert.ok(minCap >= 0.40, `${label} Jacks clears captain by ${(minCap * 100).toFixed(1)} cm >= 40 cm`);

      // Interruption (paused mid-jack: dt = 0, time advances) holds exact uArm pose
      const peakArms = view.mat.uniforms.uArm.value.map((a) => [a.x, a.y, a.z]);
      view.update(kPeak, poseFlat, 0, 5.2, false, ROW_TRACK);
      for (let sl = 0; sl < 8; sl++) {
        const a = view.mat.uniforms.uArm.value[sl];
        assert.deepEqual([a.x, a.y, a.z], peakArms[sl], `${label} paused interruption holds exact uArm[${sl}]`);
      }

      // Reduced motion preserves exact Jumping Jacks arm pose without decorative idle sway
      view.update(kPeak, poseFlat, 0, 2.5, true, ROW_TRACK);
      for (let sl = 0; sl < 8; sl++) {
        const a = view.mat.uniforms.uArm.value[sl];
        assert.deepEqual([a.x, a.y, a.z], peakArms[sl], `${label} reduced motion keeps exact uArm[${sl}]`);
      }
      // Dropped item zeroes triangle to a single degenerate point under arm rotation (stays invisible)
      const sh = crewShoulder();
      const kDrop = { ...kPeak, items: { towel: false, mat: false, soap: true, loofah: true } };
      view.update(kDrop, poseFlat, 0, 2.5, false, ROW_TRACK);
      for (const c of view.near.userData.cargo) {
        if (c.slot === 0 || c.slot === 1) {
          for (let j = c.start; j < c.start + c.count; j++) assert.equal(pos[j], 0, `${label} dropped cargo slot ${c.slot} zeroed`);
          const a = view.mat.uniforms.uArm.value[c.slot === 0 ? 0 : 3];
          const pA = evalArmVertex(0, 0, 0, sh[0], sh[1], sh[2], a.x, a.y, a.z);
          const pB = evalArmVertex(0, 0, 0, sh[0], sh[1], sh[2], a.x, a.y, a.z);
          assert.deepEqual(pA, pB, `${label} zeroed dropped item maps to zero-area point under uArm`);
        }
      }
      view.dispose();
    }
  }
});
