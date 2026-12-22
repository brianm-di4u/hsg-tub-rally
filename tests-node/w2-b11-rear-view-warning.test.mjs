import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace } from '../src/js/sim/race.js';
import { incoming, projectThreat, stepItems, INCOMING_GAP } from '../src/js/sim/items.js';
import { ChaseCam } from '../src/js/gfx/camera.js';

function loadBathhouse() {
  const raw = fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8');
  return new Track(JSON.parse(raw));
}

function makeFakeCam() {
  return {
    position: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    fov: 62,
    lookAt() {},
    rotateX() {},
    rotateZ() {},
    updateProjectionMatrix() {},
  };
}

test('W2-P-N04: projectThreat rotates world delta into damped camera space and applies Mirror once', () => {
  // Kart at origin facing +Z (yaw = 0); kart-right is (-1, 0). Target 10 m to kart-right: dx = -10, dz = 0.
  const rightThreat = { id: 1, type: 'soap', dist: 10, dx: -10, dz: 0, along: 0, side: 10 };

  // Forward chase camera: fx = 0, fz = 1
  const fwdView = { fx: 0, fz: 1 };
  const fNorm = projectThreat(rightThreat, fwdView, false);
  assert.equal(fNorm.edge, 'right');
  assert.ok(fNorm.pan > 0.69, `forward normal pan should be +0.7, got ${fNorm.pan}`);

  const fMir = projectThreat(rightThreat, fwdView, true);
  assert.equal(fMir.edge, 'left');
  assert.ok(fMir.pan < -0.69, `forward mirror pan should be -0.7, got ${fMir.pan}`);

  // Rear view camera (turned by pi): fx = 0, fz = -1
  const rearView = { fx: 0, fz: -1 };
  const rNorm = projectThreat(rightThreat, rearView, false);
  assert.equal(rNorm.edge, 'left', 'target to kart-right projects left in rear view');
  assert.ok(rNorm.pan < -0.69, `rear normal pan should be -0.7, got ${rNorm.pan}`);

  const rMir = projectThreat(rightThreat, rearView, true);
  assert.equal(rMir.edge, 'right', 'Mirror flips rear view once back to right');
  assert.ok(rMir.pan > 0.69, `rear mirror pan should be +0.7, got ${rMir.pan}`);

  // Rear threat behind kart (dx = 0, dz = -15): 'behind' in forward chase, 'ahead' in rear view
  const rearThreat = { id: 2, type: 'duck', dist: 15, dx: 0, dz: -15, along: -15, side: 0 };
  assert.equal(projectThreat(rearThreat, fwdView, false).edge, 'behind');
  assert.equal(projectThreat(rearThreat, rearView, false).edge, 'ahead');
  assert.equal(projectThreat(rearThreat, rearView, true).edge, 'ahead');

  // Front threat ahead of kart (dx = 0, dz = +14): 'ahead' in forward chase, 'behind' in rear view
  const frontThreat = { id: 3, type: 'soap', dist: 14, dx: 0, dz: 14, along: 14, side: 0 };
  assert.equal(projectThreat(frontThreat, fwdView, false).edge, 'ahead');
  assert.equal(projectThreat(frontThreat, rearView, false).edge, 'behind');

  // Synthetic kart-relative event without dx/dz stays backward compatible (council-w3-e S5-21)
  const synLeft = projectThreat({ type: 'incoming', by: 'duck', side: -0.8, dist: 20 }, rearView, false);
  assert.ok(Math.abs(synLeft.pan - (-0.56)) < 1e-6);
  const synRight = projectThreat({ type: 'incoming', by: 'soap', side: 0.5, dist: 12 }, fwdView, false);
  assert.ok(Math.abs(synRight.pan - 0.35) < 1e-6);
});

test('W2-P-N04: damped ChaseCam look-back and return sweeps continuously update visible edge and pan sign', () => {
  const cam = new ChaseCam(makeFakeCam());
  const kart = { vf: 14, yawRate: 0, drift: 0, boostT: 0, air: false };
  const pose = { x: 0, y: 0, z: 0, yaw: 0 };
  cam.update(kart, pose, 1 / 60, { lookBack: false });
  const rightThreat = { id: 10, type: 'soap', dist: 10, dx: -10, dz: 0, along: 0, side: 10 };

  // Enter rear view across 20 ticks
  const edgesIn = new Set();
  for (let i = 0; i < 20; i++) {
    cam.update(kart, pose, 1 / 60, { lookBack: true });
    const v = { fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) };
    const p = projectThreat(rightThreat, v, false);
    edgesIn.add(p.edge);
  }
  const settledRear = projectThreat(rightThreat, { fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) }, false);
  assert.equal(settledRear.edge, 'left', 'after 20 rear-view ticks, right target is on left edge');
  assert.ok(settledRear.pan < -0.65, `settled rear pan < -0.65, got ${settledRear.pan}`);

  // Release look-back: return sweep damps slower (lambda=5.5); verify mid-return still tracks damped camera yaw
  cam.update(kart, pose, 1 / 60, { lookBack: false });
  const earlyReturn = projectThreat(rightThreat, { fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) }, false);
  assert.notEqual(earlyReturn.edge, 'right', 'first tick after release must follow damped camera, not snap via key flag');
  for (let i = 0; i < 60; i++) cam.update(kart, pose, 1 / 60, { lookBack: false });
  const settledFwd = projectThreat(rightThreat, { fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) }, false);
  assert.equal(settledFwd.edge, 'right', 'after return sweep settles, right target returns to right edge');
  assert.ok(settledFwd.pan > 0.65);

  // Drift yaw offset shifts camera bearing cleanly
  const driftKart = { vf: 16, yawRate: -1.1, drift: 1, boostT: 0, air: false };
  for (let i = 0; i < 30; i++) cam.update(driftKart, pose, 1 / 60, { lookBack: true });
  const rearDriftView = { fx: Math.sin(cam.yaw), fz: Math.cos(cam.yaw) };
  const pDrift = projectThreat(rightThreat, rearDriftView, false);
  assert.equal(pDrift.edge, 'left');
  assert.ok(pDrift.pan < -0.5);
  assert.ok(edgesIn.size >= 1);
});

test('W2-P-N04: incoming() preserves threat exemptions, sorting, dx/dz world vector, and single warning per threat', () => {
  const track = loadBathhouse();
  const race = makeRace(track, { laps: 1, classId: 'soak', player: 'engine-six', seed: 42, count: 4 });
  race.phase = 'race';
  race.time = 5;
  const me = race.karts[race.player];
  const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;

  // Stage closer approaching soap on right (10 m) and further homing duck behind (18 m)
  const sx = me.x + rx * 10, sz = me.z + rz * 10;
  const dx = me.x - fx * 18, dz = me.z - fz * 18;
  race.items.live = [
    { id: 501, type: 'duck', owner: 1, target: me.id, s: track.wrapS(me.s - 18), d: me.d, x: dx, y: me.y + 0.4, z: dz, v: 26, ttl: 8, t: 0.2 },
    { id: 502, type: 'soap', owner: 2, x: sx, y: me.y + 0.3, z: sz, vx: -rx * 18, vz: -rz * 18, s: me.s, bounces: 0, ttl: 6, t: 0.2 },
  ];

  const list = incoming(race, me);
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 502, 'closer soap sorts ahead of further duck');
  assert.ok(Math.abs(list[0].dx - (sx - me.x)) < 1e-4 && Math.abs(list[0].dz - (sz - me.z)) < 1e-4, 'world dx/dz preserved');

  // Bubble immunity exempts incoming warnings
  me.bubbleT = 2;
  assert.equal(incoming(race, me).length, 0);
  me.bubbleT = 0;

  // stepItems emits incoming with id/dx/dz once and respects INCOMING_GAP
  me.events.length = 0;
  stepItems(race, track, [], 1 / 60);
  const evs = me.events.filter((e) => e.type === 'incoming');
  assert.equal(evs.length, 1, 'only one incoming event fires within INCOMING_GAP');
  assert.equal(evs[0].id, 502);
  assert.ok(evs[0].dx != null && evs[0].dz != null);

  // Subsequent step does not re-warn the same object
  me.events.length = 0;
  race.time += INCOMING_GAP + 0.2;
  stepItems(race, track, [], 1 / 60);
  assert.equal(me.events.filter((e) => e.type === 'incoming').length, 0, 'already-warned objects stay silent');
});
