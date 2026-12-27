import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { makeHeat, TOSS_LO, TOSS_HI, TOSS_MISS, TASK_LIMIT } from '../src/js/sim/rules-real.js';
import { stepRace, DT } from '../src/js/sim/race.js';
import { KartView } from '../src/js/gfx/karts3d.js';
import { initMaterials } from '../src/js/gfx/n64mat.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THREE = new Function(fs.readFileSync(path.join(ROOT, 'vendor', 'three-r186.min.js'), 'utf8') + '\nreturn THREE;')();

const track = new Track(JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8')));

function enterTask(taskId, seed = 7) {
  const r = makeHeat(track, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed, classId: 'soak', tasks: [taskId, 'jacks', 'yodel'], label: 'Semifinal' });
  r.phase = 'race'; r.time = 10;
  const k = r.karts[r.player], st = r.row.stops[0];
  const p = track.point(st.s, 0);
  Object.assign(k, { x: p.x, y: p.y, z: p.z, s: st.s, rowPrev: st.s, rowDist: track.ds(r.row.s0, st.s), rowStarted: true, vf: 10 });
  stepRace(r, track, [], DT);
  assert.equal(k.task?.id, taskId, `entered ${taskId}`);
  return { r, k };
}

test('W4-S2-04 sim: Bath Toss press sets actT=0, phase never jumps on miss, taskBeat carries past completion and interrupts immediately on Hop', () => {
  const { r, k } = enterTask('toss', 7);
  // 1. Simulate slow display (3 grouped steps per frame): miss on exact edge 0.4 -> -0.5s once, phase advances by exact 3*DT, actT=0 on press tick
  k.task.marker = TOSS_LO;
  k.task.shownMarker = TOSS_LO;
  const phase0 = k.task.phase, t0 = k.task.t;
  let actAtPress = null;
  for (let s = 0; s < 3; s++) {
    const ins = []; ins[r.player] = { steer: 0, push: 0, brake: false, hop: false, item: s === 0, asked: true };
    stepRace(r, track, ins, DT);
    if (s === 0) actAtPress = k.task.actT;
  }
  assert.equal(actAtPress, 0, 'Toss miss press resets actT to 0 for release/recoil pose');
  assert.equal(k.task.misses, 1, 'exact boundary 0.4 counts as 1 miss');
  assert.ok(Math.abs((k.task.phase - phase0) - 3 * DT) < 1e-6, `phase unpenalized across miss (${phase0} -> ${k.task.phase})`);
  assert.ok(Math.abs((k.task.t - t0) - (3 * DT + TOSS_MISS)) < 1e-6, 'deadline deducts exactly 0.5 s');
  assert.ok(k.task.missFx > 0.35, 'missFx active after miss');

  // 2. Last visible inside sample (0.405) succeeds across grouped 3-step frame -> sets interruptible taskBeat!
  k.task.marker = TOSS_LO + 0.005;
  k.task.shownMarker = TOSS_LO + 0.005;
  const insPass = []; insPass[r.player] = { steer: 0, push: 1, brake: false, hop: false, item: true, asked: true };
  stepRace(r, track, insPass, DT);
  assert.equal(k.task, null, 'inside sample resolves Bath Toss');
  assert.equal(k.state, 'run', 'control restored immediately');
  assert.equal(k.taskBeat?.id, 'toss', 'taskBeat carries toss completion past task removal');
  assert.ok(k.taskBeat.t > 0.2, 'taskBeat starts with brief follow-through window');

  // 3. Compatible run step decays taskBeat smoothly without blocking movement
  const beat0 = k.taskBeat.t;
  const insRun = []; insRun[r.player] = { steer: 0, push: 1, brake: false, hop: false, item: false, asked: true };
  stepRace(r, track, insRun, DT);
  assert.ok(k.taskBeat && Math.abs((beat0 - k.taskBeat.t) - DT) < 1e-6, 'taskBeat decays by DT while compatible with run');
  assert.ok(k.vf > 0, 'zero input delay: kart accelerates immediately while taskBeat plays');

  // 4. Incompatible action (Hop) interrupts taskBeat immediately on the exact same tick!
  const insHop = []; insHop[r.player] = { steer: 0, push: 1, brake: false, hop: true, item: false, asked: true };
  stepRace(r, track, insHop, DT);
  assert.equal(k.air, true, 'Hop executes with zero delay');
  assert.equal(k.taskBeat, null, 'Hop interrupts taskBeat immediately');
});

test('W4-S2-04 karts3d: Bath Toss anticipation tracks marker, release & miss recoil differ, completion beat carries & interrupts within MAX_PARTS=24', () => {
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  const canvasStub = { width: 512, height: 512, getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }) };
  globalThis.window = { THREE };
  globalThis.document = { createElement: () => canvasStub };
  initMaterials();
  const { r, k } = enterTask('toss', 9);
  const view = new KartView(THREE, 'engine-six', { hero: true });
  try {
    const pose = { x: k.x, y: k.y, z: k.z, yaw: k.yaw, groundY: k.y, gn: [0, 1, 0] };
    const armOf = (slot) => { const u = view.mat.uniforms.uArm.value[slot]; return [u.x, u.y, u.z]; };
    const soapSlot = 4; // att2 carrySlot (i=2, sideSign=+1 -> slotL = 4)

    // Anticipation at marker=0.15 vs marker=0.85 moves soap attendant carry arm
    k.task.marker = 0.15; k.task.actT = 5; k.task.missFx = 0;
    view.update(k, pose, DT, 1, false, track);
    const armLow = armOf(soapSlot);
    k.task.marker = 0.85;
    view.update(k, pose, DT, 1.1, false, track);
    const armHigh = armOf(soapSlot);
    assert.ok(Math.abs(armHigh[1] - armLow[1]) > 0.35, `soap arm anticipation tracks marker (${armLow[1].toFixed(3)} vs ${armHigh[1].toFixed(3)})`);

    // Release gesture (actT = 0, missFx = 0) whips arm upward (-rx)
    k.task.marker = 0.5; k.task.actT = 0.02; k.task.missFx = 0;
    view.update(k, pose, DT, 1.2, false, track);
    const armThrow = armOf(soapSlot);
    assert.ok(armThrow[0] < -1.1, `Toss release gesture lifts soap arm sharply (rx=${armThrow[0].toFixed(3)})`);

    // Distinct miss recoil (missFx = 0.42) drops/recoils arm (+rx, +rz)
    k.task.missFx = 0.42;
    view.update(k, pose, DT, 1.3, false, track);
    const armMiss = armOf(soapSlot);
    assert.ok(armMiss[0] > 0.2 && armMiss[2] > 0.2, `Toss miss produces distinct recoil pose (${armMiss.map((n) => n.toFixed(3))})`);

    // Post-completion interruptible beat carries lift on carrySlot while run state active, clears immediately when taskBeat=null
    k.task = null; k.state = 'run'; k.taskBeat = { id: 'toss', t: 0.2 };
    view.update(k, pose, DT, 1.4, false, track);
    const armBeat = armOf(soapSlot);
    assert.ok(armBeat[0] < -0.9, `completion beat carries soap follow-through (rx=${armBeat[0].toFixed(3)})`);
    k.taskBeat = null;
    view.update(k, pose, DT, 1.5, false, track);
    const armRest = armOf(soapSlot);
    assert.equal(armRest[0], 0, 'cleared taskBeat immediately restores carry arm to 0');
    assert.equal(view.mat.uniforms.uParts.value.length, 24, 'MAX_PARTS stays 24');
    assert.equal(view.mat.uniforms.uArm.value.length, 8, 'arm slots stay 8');
  } finally {
    view.dispose();
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test('W4-S2-04 expiry priority: miss pushing t past TASK_LIMIT emits single taskFail + fumble and zero taskMiss', () => {
  const { r, k } = enterTask('toss', 15);
  const gal0 = k.water.gal;
  k.task.t = TASK_LIMIT.timing - 0.2;
  k.task.marker = 0.1; k.task.shownMarker = 0.1;
  const ins = []; ins[r.player] = { steer: 0, push: 0, brake: false, hop: false, item: true, asked: true };
  stepRace(r, track, ins, DT);
  assert.equal(k.task, null, 'expired Toss clears task');
  assert.equal(k.taskBeat, null, 'failed Toss carries no completion beat');
  assert.equal(k.events.filter((e) => e.type === 'taskMiss').length, 0, 'zero taskMiss on terminal miss');
  assert.equal(k.events.filter((e) => e.type === 'taskFail').length, 1, 'single taskFail');
  assert.equal(k.events.filter((e) => e.type === 'fumble').length, 1, 'single fumble');
  assert.ok(Math.abs((gal0 - k.water.gal) - 3) < 0.05, 'single 3 gal penalty');
});
