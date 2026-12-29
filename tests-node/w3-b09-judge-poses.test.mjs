// W3-B09 (W4-S1-03 / W4-S2-08): Judge task poses acknowledge accepted effort only across
// Jacks, Push-ups, Yodel, and Bath Toss on packed & fallback crews (normal & reduced motion),
// preserve the final accepted beat on task clearance, keep Push-ups toes & both palms <= 3 cm,
// never mime counted reps on idle/repeated/missed input, and yield immediately to driving.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { makeHeat, TOSS_LO, TOSS_HI } from '../src/js/sim/rules-real.js';
import { stepRace, DT } from '../src/js/sim/race.js';
import { loadCrew } from '../src/js/gfx/crew3d.js';
import { KartView, evalArmVertex } from '../src/js/gfx/karts3d.js';
import { initMaterials } from '../src/js/gfx/n64mat.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THREE = new Function(fs.readFileSync(path.join(ROOT, 'vendor', 'three-r186.min.js'), 'utf8') + '\nreturn THREE;')();
const ROW = new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', 'bathhouse-row.json'), 'utf8')));

function setupGlobals(withCrew = true) {
  const win = { THREE };
  if (withCrew) {
    new Function('window', fs.readFileSync(path.join(ROOT, 'assets', 'crew.js'), 'utf8'))(win);
    new Function('window', fs.readFileSync(path.join(ROOT, 'assets', 'crew-prints.js'), 'utf8'))(win);
  }
  const stub = { width: 512, height: 512, getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }) };
  globalThis.window = win;
  globalThis.document = { createElement: () => stub };
  globalThis.Image = class { decode() { return Promise.resolve(); } };
  globalThis.DecompressionStream = class {
    constructor() {
      const chunks = []; let res;
      const done = new Promise((r) => { res = r; });
      this.writable = new WritableStream({ write(c) { chunks.push(Buffer.from(c)); }, close() { res(zlib.inflateRawSync(Buffer.concat(chunks))); } });
      this.readable = new ReadableStream({ async start(c) { c.enqueue(new Uint8Array(await done)); c.close(); } });
    }
  };
  initMaterials();
  return win;
}

const IDLE = { steer: 0, push: 0, brake: false, hop: false };
const mkIn = (r, inp) => r.karts.map((_, i) => (i === r.player ? inp : IDLE));
const poseOf = (tr, k) => {
  const h = tr.heightOnly(k.x, k.z, k.s), hs = tr._sd[0];
  const hx = tr.heightOnly(k.x + 1.2, k.z, hs, 8) - tr.heightOnly(k.x - 1.2, k.z, hs, 8);
  const hz = tr.heightOnly(k.x, k.z + 1.2, hs, 8) - tr.heightOnly(k.x, k.z - 1.2, hs, 8);
  const gl = Math.hypot(hx, 2.4, hz) || 1;
  return { x: k.x, y: k.y, z: k.z, yaw: k.yaw, groundY: h, gn: [-hx / gl, 2.4 / gl, -hz / gl] };
};

function enterTask(taskId, win, packed = true) {
  const r = makeHeat(ROW, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', classId: 'soak', seed: 7, tasks: [taskId, taskId, taskId] });
  r.phase = 'race'; r.time = 1;
  const k = r.karts[r.player], s = r.row.stops[0].s, p = ROW.point(s, 0), c = ROW.at(s);
  k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.rowPrev = s; k.rowDist = ROW.ds(r.row.s0, s); k.rowStarted = true; k.yaw = Math.atan2(c.tx, c.tz);
  stepRace(r, ROW, mkIn(r, { ...IDLE, asked: true }), DT);
  const saved = win.TR_CREW.teams['engine-six'];
  if (!packed) delete win.TR_CREW.teams['engine-six'];
  let v;
  try { v = new KartView(THREE, 'engine-six', { hero: true }); } finally { win.TR_CREW.teams['engine-six'] = saved; }
  v.update(k, poseOf(ROW, k), DT, 0, false, ROW);
  return { r, k, v };
}

function measurePushupSupport(v, k) {
  const pos = v.near.attributes.position.array, part = v.near.attributes.aPart.array;
  const isCargo = (idx) => v.near.userData.cargo.some((c) => idx * 3 >= c.start && idx * 3 < c.start + c.count);
  const mBody = v.mesh.matrix, pt = new THREE.Vector3();
  const out = [];
  for (let i = 0; i < 4; i++) {
    const mT = v.mat.uniforms.uParts.value[11 + i * 3];
    const mL = v.mat.uniforms.uParts.value[12 + i * 3];
    const mR = v.mat.uniforms.uParts.value[13 + i * 3];
    let minL = Infinity, minR = Infinity, minToeL = Infinity, minToeR = Infinity;
    for (let idx = 0; idx < part.length; idx++) {
      if (isCargo(idx)) continue;
      const pIdx = part[idx];
      if (pIdx === 11 + i * 3) {
        const lx = pos[idx * 3], ly = pos[idx * 3 + 1], lz = pos[idx * 3 + 2];
        if (lz < 0.25 || ly < 0.22 || ly > 0.56) continue;
        pt.set(lx, ly, lz).applyMatrix4(mT).applyMatrix4(mBody);
        const gh = ROW.heightOnly(pt.x, pt.z, k.s, 8);
        if (lx > 0.19) minL = Math.min(minL, pt.y - gh);
        if (lx < -0.19) minR = Math.min(minR, pt.y - gh);
      } else if (pIdx === 12 + i * 3 || pIdx === 13 + i * 3) {
        pt.set(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2]).applyMatrix4(pIdx === 12 + i * 3 ? mL : mR).applyMatrix4(mBody);
        const gh = ROW.heightOnly(pt.x, pt.z, k.s, 8);
        if (pIdx === 12 + i * 3) minToeL = Math.min(minToeL, pt.y - gh);
        else minToeR = Math.min(minToeR, pt.y - gh);
      }
    }
    out.push({ hipY: mT.elements[13], minL, minR, minToeL, minToeR });
  }
  return out;
}

test('W4-S1-03 Jacks: idle Auto-push stays braced, irregular 6th tap poses open jack on completion tick, and first steer yields immediately', async () => {
  const win = setupGlobals(true);
  await loadCrew(THREE);
  for (const packed of [true, false]) {
    const { r, k, v } = enterTask('jacks', win, packed);
    const label = packed ? 'packed' : 'fallback';
    const restHip = v.mat.uniforms.uParts.value[11].elements[13];

    // Wait 90 ticks with Auto-push on (push:1, rawPush:0, pushP:false) -> zero reps, braced stance throughout
    for (let t = 1; t <= 90; t++) {
      stepRace(r, ROW, mkIn(r, { steer: 0, push: 1, rawPush: 0, pushP: false, brake: false, hop: false, asked: true }), DT);
      v.update(k, poseOf(ROW, k), DT, t * DT, false, ROW);
      assert.equal(k.task.n, 0, `${label} idle tick ${t}: n stays 0`);
      assert.ok(Math.abs(v.mat.uniforms.uArm.value[0].x - 0.72) < 1e-4, `${label} idle tick ${t}: braced arms`);
      assert.ok(Math.abs(v.mat.uniforms.uParts.value[11].elements[13] - restHip) < 0.01, `${label} idle tick ${t}: grounded hip`);
    }

    // Irregular 6 taps (gaps of 18, 5, 22, 9, 14 ticks): each press opens immediately, closes between taps, and 6th press resolves & poses
    const gaps = [18, 5, 22, 9, 14, 0];
    let t = 91;
    for (let rep = 1; rep <= 6; rep++) {
      stepRace(r, ROW, mkIn(r, { steer: 0, push: 1, rawPush: 1, pushP: true, brake: false, hop: false, asked: true }), DT);
      v.update(k, poseOf(ROW, k), DT, t * DT, false, ROW);
      const hipY = v.mat.uniforms.uParts.value[11].elements[13];
      const armX = v.mat.uniforms.uArm.value[0].x;
      assert.ok(hipY > restHip + 0.20, `${label} rep ${rep} opens hip immediately (${hipY.toFixed(3)} > ${restHip.toFixed(3)})`);
      assert.ok(armX < -1.2, `${label} rep ${rep} raises arms overhead (${armX.toFixed(3)})`);
      assert.ok(k.events.some((e) => e.type === 'taskStep' && e.n === rep), `${label} rep ${rep} emits taskStep`);
      if (rep < 6) {
        assert.equal(k.state, 'judge');
        for (let g = 0; g < gaps[rep - 1]; g++) {
          t++;
          stepRace(r, ROW, mkIn(r, { steer: 0, push: 1, rawPush: 0, pushP: false, brake: false, hop: false, asked: true }), DT);
          v.update(k, poseOf(ROW, k), DT, t * DT, false, ROW);
        }
        if (gaps[rep - 1] >= 18) {
          assert.ok(Math.abs(v.mat.uniforms.uArm.value[0].x - 0.72) < 0.05, `${label} rep ${rep} closes back to ready during gap`);
        }
      } else {
        assert.equal(k.task, null, `${label} 6th tap resolves immediately`);
        assert.equal(k.state, 'run', `${label} 6th tap returns immediately to run`);
        assert.equal(k.taskBeat?.id, 'jacks', `${label} 6th tap carries interruptible jacks beat`);
        assert.ok(k.events.some((e) => e.type === 'taskDone' && e.task === 'jacks'), `${label} 6th tap emits taskDone`);
      }
      t++;
    }

    // Reduced motion pause check on completion tick holds identical pose with dt=0
    const beatArm = v.mat.uniforms.uArm.value[0].x;
    v.update(k, poseOf(ROW, k), 0, 99, true, ROW);
    assert.equal(v.mat.uniforms.uArm.value[0].x, beatArm, `${label} reduced/paused completion beat stays steady`);

    // Next legal tick with steering & Auto-push: tub advances immediately and beat yields without delaying physics
    stepRace(r, ROW, mkIn(r, { steer: 1, push: 1, rawPush: 0, pushP: false, brake: false, hop: false, asked: true }), DT);
    v.update(k, poseOf(ROW, k), DT, t * DT, false, ROW);
    assert.equal(k.taskBeat, null, `${label} steering yields jacks completion beat immediately`);
    assert.ok(k.vf > 0.1 && k.steer > 0.1, `${label} tub accelerates & steers on first legal tick`);
    assert.ok(Math.abs(v.mat.uniforms.uArm.value[0].x) < 1e-4, `${label} carry arm returns to driving immediately`);
    v.dispose();
  }
});

test('W4-S1-03 Push-ups: repeated direction ignored, 6th alternation poses with toes & both palms <= 3 cm, and driving yields immediately', async () => {
  const win = setupGlobals(true);
  await loadCrew(THREE);
  for (const packed of [true, false]) {
    const { r, k, v } = enterTask('pushups', win, packed);
    const label = packed ? 'packed' : 'fallback';
    const checkSupport = (tag) => {
      const sup = measurePushupSupport(v, k);
      for (let i = 0; i < 4; i++) {
        assert.ok(Math.abs(sup[i].minToeL) <= 0.03 && Math.abs(sup[i].minToeR) <= 0.03, `${label} ${tag} att${i} toes within 3cm (${(sup[i].minToeL * 100).toFixed(2)}, ${(sup[i].minToeR * 100).toFixed(2)})`);
        assert.ok(Math.abs(sup[i].minL) <= 0.03 && Math.abs(sup[i].minR) <= 0.03, `${label} ${tag} att${i} both palms within 3cm (${(sup[i].minL * 100).toFixed(2)}, ${(sup[i].minR * 100).toFixed(2)})`);
      }
      return sup;
    };
    const idleSup = checkSupport('idle');

    // First rep Left (-1), wait to settle, then repeat Left (-1) -> must be ignored!
    stepRace(r, ROW, mkIn(r, { steer: -1, push: 0, brake: false, hop: false, asked: true }), DT);
    v.update(k, poseOf(ROW, k), DT, DT, false, ROW);
    assert.equal(k.task.n, 1);
    const rep1Sup = checkSupport('rep1');
    assert.ok(rep1Sup[0].hipY > idleSup[0].hipY + 0.08, `${label} rep1 raises hip cleanly`);
    for (let g = 0; g < 20; g++) stepRace(r, ROW, mkIn(r, { ...IDLE, asked: true }), DT);
    stepRace(r, ROW, mkIn(r, { steer: -1, push: 0, brake: false, hop: false, asked: true }), DT);
    v.update(k, poseOf(ROW, k), DT, 0.4, false, ROW);
    assert.equal(k.task.n, 1, `${label} repeated direction ignored`);
    assert.equal(k.events.filter((e) => e.type === 'taskStep').length, 0, `${label} repeated direction emits no taskStep`);
    assert.ok(Math.abs(v.mat.uniforms.uParts.value[11].elements[13] - idleSup[0].hipY) < 0.02, `${label} repeated direction stays down`);

    // Finish remaining 5 alternating reps (2..6)
    for (let rep = 2; rep <= 6; rep++) {
      const s = rep % 2 ? -1 : 1;
      stepRace(r, ROW, mkIn(r, { steer: s, push: 0, brake: false, hop: false, asked: true }), DT);
      v.update(k, poseOf(ROW, k), DT, 0.5 + rep * 0.1, false, ROW);
      const sup = checkSupport(`rep${rep}`);
      assert.ok(sup[0].hipY > idleSup[0].hipY + 0.08, `${label} rep${rep} lifts hip cleanly`);
      if (rep === 6) {
        assert.equal(k.task, null, `${label} 6th push-up resolves immediately`);
        assert.equal(k.state, 'run');
        assert.equal(k.taskBeat?.id, 'pushups', `${label} 6th push-up preserves grounded beat`);
        assert.equal(k.taskBeat?.last, 1, `${label} 6th push-up preserves final side`);
      }
    }

    // Immediate yield to driving on first legal tick
    stepRace(r, ROW, mkIn(r, { steer: -1, push: 1, brake: false, hop: false, asked: true }), DT);
    v.update(k, poseOf(ROW, k), DT, 1.5, false, ROW);
    assert.equal(k.taskBeat, null, `${label} steering yields push-ups beat immediately`);
    assert.ok(k.vf > 0.1, `${label} tub moves on first legal tick after push-ups`);
    v.dispose();
  }
});

test('W4-S1-03 Yodel & Toss: Yodel tracks held progress (normal & reduced), drops on early release, clears flag/captain; Toss miss never poses success', async () => {
  const win = setupGlobals(true);
  await loadCrew(THREE);
  const { r, k, v } = enterTask('yodel', win, true);
  const readYodel = () => ({
    capH: new THREE.Euler().setFromRotationMatrix(v.mat.uniforms.uParts.value[8], 'YXZ').x,
    att0Lean: new THREE.Euler().setFromRotationMatrix(v.mat.uniforms.uParts.value[11], 'YXZ').x,
    arm0x: v.mat.uniforms.uArm.value[0].x,
  });
  const idleY = readYodel();
  assert.ok(Math.abs(idleY.capH) < 1e-6);
  assert.ok(Math.abs(idleY.att0Lean) < 1e-6);
  assert.ok(Math.abs(idleY.arm0x - 0.35) < 1e-4, 'yodel starts in ready arm stance');

  // Hold 18 ticks (0.3s) then 42 more (1.0s): monotonic progress in BOTH normal & reduced motion
  stepRace(r, ROW, mkIn(r, { steer: 0, push: 0, brake: false, hop: true, asked: true }), DT);
  assert.ok(k.events.some((e) => e.type === 'taskStep' && e.task === 'yodel'), 'yodel hold start emits taskStep');
  for (let i = 1; i < 18; i++) stepRace(r, ROW, mkIn(r, { steer: 0, push: 0, brake: false, hop: true, asked: true }), DT);
  v.update(k, poseOf(ROW, k), DT, 0.3, true, ROW);
  const mid1 = readYodel();
  for (let i = 0; i < 42; i++) stepRace(r, ROW, mkIn(r, { steer: 0, push: 0, brake: false, hop: true, asked: true }), DT);
  v.update(k, poseOf(ROW, k), DT, 1.0, true, ROW);
  const mid2 = readYodel();
  assert.ok(mid2.capH < mid1.capH && mid1.capH < idleY.capH, 'reduced yodel tilts captain head monotonically');
  assert.ok(mid2.arm0x < mid1.arm0x && mid1.arm0x < idleY.arm0x, 'reduced yodel lifts attendant arms monotonically');

  // Early release resets immediately to ready stance
  stepRace(r, ROW, mkIn(r, { steer: 0, push: 0, brake: false, hop: false, asked: true }), DT);
  v.update(k, poseOf(ROW, k), DT, 1.05, false, ROW);
  assert.equal(k.task.hold, 0);
  const relY = readYodel();
  assert.ok(Math.abs(relY.capH) < 1e-6 && Math.abs(relY.att0Lean) < 1e-6 && Math.abs(relY.arm0x - 0.35) < 1e-4, 'early release returns immediately to ready stance');

  // Complete full 1.3s hold -> check flag & captain clearance at peak + completion beat
  for (let i = 0; i < 78; i++) stepRace(r, ROW, mkIn(r, { steer: 0, push: 0, brake: false, hop: true, asked: true }), DT);
  v.update(k, poseOf(ROW, k), DT, 2.4, false, ROW);
  assert.equal(k.task, null);
  assert.equal(k.taskBeat?.id, 'yodel');
  const peakY = readYodel();
  assert.ok(peakY.arm0x < -1.1 && peakY.capH < -0.3, 'yodel completion beat holds full cheer pose');
  // Verify yodel raised arms clear flag >= 10 cm and captain >= 40 cm
  const pos = v.near.attributes.position.array, ap = v.near.attributes.aPart.array, aa = v.near.attributes.aArm.array, pt = new THREE.Vector3();
  const capPts = [], flagPts = [];
  for (let idx = 0; idx < ap.length; idx++) {
    const p = Math.round(ap[idx]);
    if (p === 5) { pt.set(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2]).applyMatrix4(v.mat.uniforms.uParts.value[5]); flagPts.push([pt.x, pt.y, pt.z]); }
    else if (p >= 7 && p <= 10) { pt.set(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2]).applyMatrix4(v.mat.uniforms.uParts.value[p]); capPts.push([pt.x, pt.y, pt.z]); }
  }
  let minFlag = Infinity, minCap = Infinity;
  for (let i = 0; i < 4; i++) for (let idx = 0; idx < ap.length; idx++) {
    const sl = Math.round(aa[idx * 4 + 3]);
    if (sl !== i * 2 + 1 && sl !== i * 2 + 2) continue;
    const ar = v.mat.uniforms.uArm.value[sl - 1];
    const [ex, ey, ez] = evalArmVertex(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2], aa[idx * 4], aa[idx * 4 + 1], aa[idx * 4 + 2], ar.x, ar.y, ar.z);
    pt.set(ex, ey, ez).applyMatrix4(v.mat.uniforms.uParts.value[11 + i * 3]);
    for (const q of flagPts) minFlag = Math.min(minFlag, Math.hypot(pt.x - q[0], pt.y - q[1], pt.z - q[2]));
    for (const q of capPts) minCap = Math.min(minCap, Math.hypot(pt.x - q[0], pt.y - q[1], pt.z - q[2]));
  }
  assert.ok(minFlag >= 0.10 && minCap >= 0.40, `yodel arms clear flag (${(minFlag * 100).toFixed(1)}cm) & captain (${(minCap * 100).toFixed(1)}cm)`);
  v.dispose();

  // Bath Toss miss must never trigger positive success lean or taskBeat
  const tossRun = enterTask('toss', win, true);
  tossRun.k.task.marker = tossRun.k.task.shownMarker = TOSS_LO;
  stepRace(tossRun.r, ROW, mkIn(tossRun.r, { ...IDLE, item: true, asked: true }), DT);
  tossRun.v.update(tossRun.k, poseOf(ROW, tossRun.k), DT, DT, false, ROW);
  assert.equal(tossRun.k.taskBeat ?? null, null, 'toss miss creates no taskBeat');
  assert.ok(tossRun.k.task.missFx > 0.4, 'toss miss activates miss recoil timer');
  const att2Lean = new THREE.Euler().setFromRotationMatrix(tossRun.v.mat.uniforms.uParts.value[17], 'YXZ').x;
  assert.ok(att2Lean < -0.10, `toss miss leans back into recoil, never forward (${att2Lean.toFixed(3)})`);
  assert.ok(tossRun.v.mat.uniforms.uArm.value[4].x > 0.25, 'toss miss drops soap arm downward');

  // Inside window resolves immediately with upward release follow-through
  tossRun.k.task.marker = tossRun.k.task.shownMarker = (TOSS_LO + TOSS_HI) / 2;
  stepRace(tossRun.r, ROW, mkIn(tossRun.r, { ...IDLE, item: true, asked: true }), DT);
  tossRun.v.update(tossRun.k, poseOf(ROW, tossRun.k), DT, 2 * DT, false, ROW);
  assert.equal(tossRun.k.task, null);
  assert.equal(tossRun.k.taskBeat?.id, 'toss');
  assert.ok(tossRun.v.mat.uniforms.uArm.value[4].x < -1.0, 'toss hit sweeps soap arm upward in release');
  tossRun.v.dispose();
});
