// W3-B09 (W4-S1-04): Ease slide yaw offset without one-frame reverse snaps, give hops
// immediate takeoff extension, tucked apex, and ground-contact hip/shoulder compression
// scaled by impact and water load while keeping 0 mm free-hand grip, grounded soles,
// heavy-only >5.5 m/s land events, dt=0 pause invariance, and immediate cancel on new state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { makeKart, stepKart, fumble } from '../src/js/sim/kart.js';
import { loadCrew, GRIP_RAILS } from '../src/js/gfx/crew3d.js';
import { KartView, evalArmVertex } from '../src/js/gfx/karts3d.js';
import { initMaterials } from '../src/js/gfx/n64mat.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THREE = new Function(fs.readFileSync(path.join(ROOT, 'vendor', 'three-r186.min.js'), 'utf8') + '\nreturn THREE;')();
const DT = 1 / 60;

function setupGlobals() {
  const win = { THREE };
  new Function('window', fs.readFileSync(path.join(ROOT, 'assets', 'crew.js'), 'utf8'))(win);
  new Function('window', fs.readFileSync(path.join(ROOT, 'assets', 'crew-prints.js'), 'utf8'))(win);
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

const flatTrack = {
  length: 10000, step: 5,
  wrap: (i) => ((i % 2000) + 2000) % 2000,
  wrapS: (s) => ((s % 10000) + 10000) % 10000,
  grade: new Float32Array(2005),
  a: { limL: new Float32Array(2005).fill(50), limR: new Float32Array(2005).fill(50) },
  heightOnly() { return 0; },
  _sd: [0, 0],
  legalCenterLim() { return 50; },
  ds(a, b) { return b - a; },
  at(s) { return { i: 0, x: 0, y: 0, z: s, tx: 0, ty: 0, tz: 1, nx: 0, ny: 1, nz: 0 }; },
  surface(x, z) {
    return {
      h: 0, nx: 0, ny: 1, nz: 0, grade: 0, s: z, d: -x, ad: Math.abs(x), lim: 50, limType: 2,
      off: false, rough: 0, drag: 1, grip: 1,
      c: { i: 0, x: 0, y: 0, z, tx: 0, ty: 0, tz: 1, nx: 0, ny: 1, nz: 0 },
    };
  },
  point(s, d = 0) { return { x: -d, y: 0, z: s, tx: 0, ty: 0, tz: 1, nx: 0, ny: 1, nz: 0 }; },
  zones: [], boosts: [], bumps: [], puddles: [], steam: [], springs: [],
  zonesAt() { return []; },
};

const poseOf = (k) => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw, groundY: 0, gn: [0, 1, 0] });

function makeView(win, packed) {
  const saved = win.TR_CREW.teams['engine-six'];
  if (!packed) delete win.TR_CREW.teams['engine-six'];
  let v;
  try { v = new KartView(THREE, 'engine-six', { hero: true }); } finally { win.TR_CREW.teams['engine-six'] = saved; }
  return v;
}

function makeFlatKart(fillRatio = 1) {
  const k = makeKart(0, 'engine-six', 'soak', { x: 0, y: 0, z: 0, yaw: 0, s: 0 }, { human: true });
  k.vf = 13.63; k.vs = 0; k.runPhase = 0;
  k.water.gal = k.water.cap * fillRatio;
  return k;
}

function maxGripError(v) {
  const u = v.mat.uniforms.uParts.value, ua = v.mat.uniforms.uArm.value, ar = v.pv.arm;
  let maxErr = 0;
  const pt = new THREE.Vector3();
  for (let i = 0; i < 4; i++) {
    const sideSign = i % 2 === 0 ? 1 : -1, fs = -sideSign, freeSlot = i * 2 + (sideSign > 0 ? 1 : 0);
    const a = ua[freeSlot];
    const [lx, ly, lz] = evalArmVertex(fs * ar.hx, ar.hy, ar.hz, fs * ar.shX, ar.shY, ar.shZ, a.x, a.y, a.z);
    pt.set(lx, ly, lz).applyMatrix4(u[11 + i * 3]);
    let best = Infinity;
    for (const [A, B] of GRIP_RAILS[i]) {
      const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2], l2 = dx * dx + dy * dy + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((pt.x - A[0]) * dx + (pt.y - A[1]) * dy + (pt.z - A[2]) * dz) / l2));
      const d = Math.hypot(pt.x - (A[0] + t * dx), pt.y - (A[1] + t * dy), pt.z - (A[2] + t * dz));
      if (d < best) best = d;
    }
    if (best > maxErr) maxErr = best;
  }
  return maxErr;
}

function measurePose(v) {
  const u = v.mat.uniforms.uParts.value, ua = v.mat.uniforms.uArm.value, M = v.mesh.matrix;
  const capW = new THREE.Vector3(u[7].elements[12], u[7].elements[13], u[7].elements[14]).applyMatrix4(M);
  const hipW = new THREE.Vector3(u[11].elements[12], u[11].elements[13], u[11].elements[14]).applyMatrix4(M);
  const eL = new THREE.Euler().setFromRotationMatrix(u[12], 'YXZ');
  const eR = new THREE.Euler().setFromRotationMatrix(u[13], 'YXZ');
  const pos = v.near.attributes.position, pid = v.near.attributes.aPart, tmp = new THREE.Vector3();
  let minSoleY = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const p = Math.round(pid.getX(i));
    if (p === 12 || p === 13 || p === 15 || p === 16 || p === 18 || p === 19 || p === 21 || p === 22) {
      tmp.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(u[p]).applyMatrix4(M);
      if (tmp.y < minSoleY) minSoleY = tmp.y;
    }
  }
  return {
    capY: u[7].elements[13], capWY: capW.y,
    hipY: u[11].elements[13], hipWY: hipW.y,
    rxL: eL.x, rxR: eR.x, legDiff: Math.abs(eL.x - eR.x),
    carryRx: ua[0].x, minSoleY, gripErr: maxGripError(v),
  };
}

test('W4-S1-04 slide easing: physics starts on tick 1, driftVis eases in 4-6 ticks, and Hot release has zero reverse-snap frames', async () => {
  const win = setupGlobals();
  await loadCrew(THREE);

  for (const packed of [true, false]) {
    const tag = packed ? 'packed' : 'fallback';
    for (const releaseSteer of [1, 0]) {
      const k = makeFlatKart(1), v = makeView(win, packed);
      v.update(k, poseOf(k), 0, 0, false, flatTrack);
      let prevSim = k.yaw, prevVis = k.yaw + v.driftVis;
      let entryTicks = 0, settleTicks = 0, reverseSnaps = 0, stageAtRelease = 0;

      for (let t = 0; t < 195; t++) {
        const inp = { push: 1, brake: false, steer: t < 170 ? 1 : releaseSteer, hop: t < 170, asked: true };
        stepKart(k, inp, flatTrack, DT);
        v.update(k, poseOf(k), DT, (t + 1) * DT, false, flatTrack);
        const vis = k.yaw + v.driftVis;
        const dSim = Math.atan2(Math.sin(k.yaw - prevSim), Math.cos(k.yaw - prevSim));
        const dVis = Math.atan2(Math.sin(vis - prevVis), Math.cos(vis - prevVis));

        if (t === 0) {
          assert.equal(k.air, true, `${tag}: hop starts on tick 1`);
          assert.equal(k.drift, 1, `${tag}: right slide commits on tick 1`);
          assert.ok(k.yaw < 0, `${tag}: simulated yaw turns right immediately`);
          assert.ok(v.driftVis < 0 && Math.abs(v.driftVis) < 0.06, `${tag}: driftVis eases rather than snapping to -0.192 (got ${v.driftVis})`);
        }
        if (t < 15 && Math.abs(v.driftVis) < 0.1919) entryTicks++;
        if (t === 169) stageAtRelease = k.stage;
        if (t >= 170) {
          if (Math.abs(v.driftVis) > 1e-6) settleTicks++;
          if (Math.abs(dSim) > 1e-4 && Math.sign(dVis) !== Math.sign(dSim)) reverseSnaps++;
          // Check dt=0 pause invariance mid-settle
          if (t === 172 && releaseSteer === 1) {
            const frozen = v.driftVis;
            v.update(k, poseOf(k), 0, (t + 1) * DT, false, flatTrack);
            assert.equal(v.driftVis, frozen, `${tag}: dt=0 freezes driftVis mid-settle`);
          }
        }
        prevSim = k.yaw; prevVis = vis;
      }

      assert.equal(stageAtRelease, 2, `${tag} steer=${releaseSteer}: reached Hot stage 2 by tick 170`);
      assert.ok(entryTicks >= 4 && entryTicks <= 6, `${tag}: slide entry eases over 4-6 active ticks (got ${entryTicks})`);
      assert.equal(reverseSnaps, 0, `${tag} releaseSteer=${releaseSteer}: zero reverse-snap frames on Hot slide release`);
      assert.ok(settleTicks >= 4 && settleTicks <= 12, `${tag} releaseSteer=${releaseSteer}: continuous settle to 0 (got ${settleTicks} ticks)`);
      assert.equal(v.driftVis, 0, `${tag} releaseSteer=${releaseSteer}: driftVis settles cleanly to 0`);
    }
  }
});

test('W4-S1-04 hop takeoff, tucked apex, and contact compression scale by impact & water load with 0 mm grip and grounded soles', async () => {
  const win = setupGlobals();
  await loadCrew(THREE);

  for (const packed of [true, false]) {
    const tag = packed ? 'packed' : 'fallback';
    const runHop = (extraVy, fillRatio) => {
      const k = makeFlatKart(fillRatio), v = makeView(win, packed);
      v.update(k, poseOf(k), 0, 0, false, flatTrack);
      const base = measurePose(v);
      let contactTick = -1, landEvents = 0, maxGrip = 0, minSole = Infinity;
      let takeoff = null, apex = null, contact = null, postTail = null;

      for (let t = 0; t < 65; t++) {
        k.events.length = 0;
        if (extraVy && t === 1) k.vy = extraVy;
        stepKart(k, { push: 1, brake: false, steer: 0, hop: t === 0, asked: true }, flatTrack, DT);
        if (k.events.some((e) => e.type === 'land')) landEvents++;
        if (contactTick < 0 && t > 2 && !k.air) contactTick = t;
        v.update(k, poseOf(k), DT, (t + 1) * DT, false, flatTrack);
        const m = measurePose(v);
        if (m.gripErr > maxGrip) maxGrip = m.gripErr;
        if (m.minSoleY < minSole) minSole = m.minSoleY;
        if (t === 0) takeoff = { ...m, y: k.y };
        if (t === 8) apex = { ...m, y: k.y };
        if (t === contactTick) {
          contact = { ...m, landT: v.landT, landDur: v.landDur, landAmp: v.landAmp, imp: k.lastImpact };
          // Pause check: dt=0 preserves landing compression state
          const savedT = v.landT;
          v.update(k, poseOf(k), 0, (t + 1) * DT, false, flatTrack);
          assert.equal(v.landT, savedT, `${tag}: dt=0 freezes landT on contact tick`);
        }
        if (contactTick >= 0 && t === contactTick + 7) postTail = { ...m, landT: v.landT };
      }
      return { base, contactTick: contactTick + 1, landEvents, maxGrip, minSole, takeoff, apex, contact, postTail };
    };

    const soft = runHop(0, 1);
    const hard = runHop(7.5, 1);

    // Soft hop takeoff, tucked apex, and contact compression without heavy land event
    assert.equal(soft.contactTick, 18, `${tag}: straight hop lands on tick 18`);
    assert.equal(soft.landEvents, 0, `${tag}: soft flat hop stays free of heavy >5.5 land event`);
    assert.ok(soft.takeoff.rxL > 0.15 && soft.takeoff.rxR > 0.10, `${tag}: immediate takeoff leg extension`);
    assert.ok(soft.takeoff.capY > soft.base.capY + 0.01, `${tag}: captain lifts on takeoff`);
    assert.ok(soft.apex.y > 0.22 && soft.apex.y < 0.25, `${tag}: apex reaches ~0.235 m (got ${soft.apex.y.toFixed(3)})`);
    assert.ok(soft.apex.rxL < -0.20 && soft.apex.rxR < -0.20 && soft.apex.legDiff < 0.12, `${tag}: legs gather/tuck symmetrically at apex (diff=${soft.apex.legDiff.toFixed(3)})`);
    assert.ok(soft.apex.minSoleY > 0.25, `${tag}: soles clear road at apex`);
    assert.ok(soft.contact.landT > 0.06 && soft.contact.landT < 0.09, `${tag}: soft landing tail spans 4-5 ticks`);
    assert.ok(soft.contact.capY < soft.base.capY - 0.015, `${tag}: captain compresses immediately on contact tick`);
    assert.ok(soft.contact.hipWY < soft.base.hipWY - 0.012, `${tag}: attendant hip compresses below rest on contact tick (${soft.contact.hipWY.toFixed(4)} vs ${soft.base.hipWY.toFixed(4)})`);
    assert.ok(soft.contact.carryRx > 0.05, `${tag}: attendant shoulder braces on contact tick`);
    assert.equal(soft.postTail.landT, 0, `${tag}: soft landing tail settles completely within 7 ticks`);

    // Hard landing fires heavy land event and compresses strictly deeper & longer than soft
    assert.equal(hard.landEvents, 1, `${tag}: hard drop (>5.5 m/s) preserves heavy land event`);
    assert.ok(hard.contact.landAmp > soft.contact.landAmp * 1.4, `${tag}: hard impact scales landAmp higher`);
    assert.ok(hard.contact.landDur > soft.contact.landDur, `${tag}: hard impact extends settling tail`);
    assert.ok(hard.contact.capY < soft.contact.capY - 0.01, `${tag}: hard landing compresses captain deeper`);
    assert.ok(hard.contact.hipWY < soft.contact.hipWY - 0.015, `${tag}: hard landing compresses attendant hip deeper`);
    assert.ok(hard.contact.carryRx > soft.contact.carryRx + 0.04, `${tag}: hard landing increases shoulder brace`);

    // Water-load scaling at identical contact phase (same runPhase, same impact)
    const testLoad = (fillRatio) => {
      const k = makeFlatKart(fillRatio), v = makeView(win, packed);
      k.air = true; k.vy = -3.2; k.y = 0.02;
      v.update(k, poseOf(k), DT, 0, false, flatTrack);
      k.air = false; k.vy = 0; k.y = 0; k.lastImpact = 3.2; k.runPhase = 0.5;
      v.update(k, poseOf(k), DT, DT, false, flatTrack);
      return { amp: v.landAmp, dur: v.landDur, ...measurePose(v) };
    };
    const fullLoad = testLoad(1), lowLoad = testLoad(0.2);
    assert.ok(fullLoad.amp > lowLoad.amp, `${tag}: full water increases landAmp (${fullLoad.amp.toFixed(3)} > ${lowLoad.amp.toFixed(3)})`);
    assert.ok(fullLoad.dur > lowLoad.dur, `${tag}: full water extends landDur`);
    assert.ok(fullLoad.capY < lowLoad.capY, `${tag}: full water compresses captain deeper`);
    assert.ok(fullLoad.hipWY < lowLoad.hipWY, `${tag}: full water compresses attendant hip deeper`);

    // CD-WF4-09 grip continuity (<= 5 mm) & sole grounding (<= 3 cm penetration) across all hop/landing ticks
    assert.ok(soft.maxGrip <= 0.005, `${tag}: soft hop keeps free-hand grip <= 5 mm (got ${(soft.maxGrip * 1000).toFixed(2)} mm)`);
    assert.ok(hard.maxGrip <= 0.005, `${tag}: hard hop keeps free-hand grip <= 5 mm (got ${(hard.maxGrip * 1000).toFixed(2)} mm)`);
    assert.ok(soft.minSole >= -0.03, `${tag}: soft hop soles stay >= -3 cm (got ${(soft.minSole * 100).toFixed(2)} cm)`);
    assert.ok(hard.minSole >= -0.03, `${tag}: hard hop soles stay >= -3 cm (got ${(hard.minSole * 100).toFixed(2)} cm)`);
  }
});

test('W4-S1-04 state interruption: loss on contact tick or mid-tail cancels landing compression immediately', async () => {
  const win = setupGlobals();
  await loadCrew(THREE);

  for (const packed of [true, false]) {
    const tag = packed ? 'packed' : 'fallback';
    for (const offset of [0, 2]) {
      const k = makeFlatKart(1), v = makeView(win, packed);
      v.update(k, poseOf(k), 0, 0, false, flatTrack);
      const base = measurePose(v);
      let contactTick = -1;
      for (let t = 0; t < 55; t++) {
        if (t === 1) k.vy = 7.5;
        stepKart(k, { push: 1, brake: false, steer: 0, hop: t === 0, asked: true }, flatTrack, DT);
        if (contactTick < 0 && t > 2 && !k.air) contactTick = t;
        if (contactTick >= 0 && t === contactTick + offset) fumble(k);
        v.update(k, poseOf(k), DT, (t + 1) * DT, false, flatTrack);
        if (contactTick >= 0 && t === contactTick + offset) {
          const m = measurePose(v);
          assert.equal(k.state, 'circle', `${tag} offset=${offset}: fumble enters circle state`);
          assert.equal(v.landT, 0, `${tag} offset=${offset}: loss cancels landT immediately`);
          assert.equal(v.landAmp, 0, `${tag} offset=${offset}: loss cancels landAmp immediately`);
          assert.ok(Math.abs(m.capY - base.capY) < 1e-5, `${tag} offset=${offset}: captain landing compression cleared immediately`);
          assert.equal(m.carryRx, 0, `${tag} offset=${offset}: shoulder landing brace cleared immediately`);
          break;
        }
      }
      assert.ok(contactTick > 0, `${tag} offset=${offset}: reached contact tick`);
    }
  }
});
