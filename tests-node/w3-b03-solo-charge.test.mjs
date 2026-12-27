// W4-S2-10 (tr_motion_solo_slide): Node verification of solo vs pack slide charge arc parity,
// hue-independent Warm/Hot shape thresholds, immediate spill/swap/release clearing with zero canceled boost,
// and ghost view exclusion.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { WARM_T, HOT_T, fumble } from '../src/js/sim/kart.js';

const ctx2d = {
  fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', font: '', textAlign: '', textBaseline: '',
  fillRect() {}, strokeRect() {}, clearRect() {}, beginPath() {}, closePath() {},
  arc() {}, ellipse() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
  rect() {}, clip() {}, createRadialGradient() { return { addColorStop() {} }; },
  createLinearGradient() { return { addColorStop() {} }; }, save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
  drawImage() {}, fillText() {}, getImageData() { return { data: new Uint8ClampedArray(16) }; }, putImageData() {},
};
globalThis.window = globalThis;
globalThis.Image = class { set src(_) {} decode() { return Promise.resolve(); } };
globalThis.document = { createElement() { return { width: 64, height: 64, getContext: () => ctx2d }; } };
if (!globalThis.THREE) {
  vm.runInThisContext(fs.readFileSync(new URL('../vendor/three-r186.min.js', import.meta.url), 'utf8'), { filename: 'three-r186.min.js' });
}
if (!globalThis.TR_CREW) {
  vm.runInThisContext(fs.readFileSync(new URL('../assets/crew.js', import.meta.url), 'utf8'), { filename: 'crew.js' });
}
if (!globalThis.TR_CREW_ATLAS) {
  vm.runInThisContext(fs.readFileSync(new URL('../assets/crew-prints.js', import.meta.url), 'utf8'), { filename: 'crew-prints.js' });
}
const THREE = globalThis.THREE;
const { KartView } = await import('../src/js/gfx/karts3d.js');

const ROW = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));

function makeSlideFixture(mode) {
  const track = new Track(ROW);
  const count = mode === 'timetrial' ? 1 : 8;
  const race = makeRace(track, {
    mode, count, laps: 3, classId: 'scald', player: 'engine-six',
    noItems: mode === 'timetrial', seed: 42,
  });
  race.phase = 'race';
  race.time = 2;
  race.drivers = race.karts.map(() => null);
  const me = race.karts[race.player];
  const p = track.point(695, 2.5), c = track.at(695);
  Object.assign(me, {
    x: p.x, y: p.y, z: p.z, s: 695, d: 2.5, yaw: Math.atan2(c.tx, c.tz),
    vf: 18, vl: 0, yawRate: 0, state: 'run', stateT: 0, air: false, drift: 0, charge: 0, stage: 0, boostT: 0, boostKind: '',
  });
  return { track, race, me };
}

function stepHuman(f, inp) {
  const inputs = f.race.karts.map((k) => (k === f.me ? { asked: true, ...inp } : { steer: 0, push: 0, brake: false, hop: false }));
  stepRace(f.race, f.track, inputs, DT);
}

test('W4-S2-10 tr_motion_solo_slide: solo showCharge matches pack charge arc uniforms & Warm/Hot shape thresholds without pack marker or ghost markers', () => {
  const soloView = new KartView(THREE, 'engine-six', { hero: true });
  soloView.showCharge();
  const packView = new KartView(THREE, 'engine-six', { hero: true });
  packView.showMarker('engine-six');
  const ghostView = new KartView(THREE, 'engine-six', { ghost: true });

  // Solo gets dedicated charge arc with zero pack marker/gold ring; ghost gets neither
  assert.ok(soloView.charge && !soloView.marker, 'solo view has charge arc without pack cone marker');
  assert.equal(soloView.shadow.material.uniforms.uRingA.value, 0, 'solo view omits pack gold ring');
  assert.equal(soloView.shadow.material.uniforms.uOutA.value, 0, 'solo view omits pack ring outline');
  assert.ok(packView.charge && packView.marker, 'pack view has both charge arc and pack marker');
  assert.ok(packView.shadow.material.uniforms.uRingA.value > 0.9, 'pack view keeps gold ring');
  assert.equal(ghostView.charge, undefined, 'ghost view has no charge arc');
  assert.equal(ghostView.marker, undefined, 'ghost view has no marker');
  assert.equal(ghostView.shadow.material.uniforms.uRingA.value, 0, 'ghost view has no ring');

  // Fragment shader defines hue-independent structural steps (rMax width steps + Warm single break + Hot double break + core stripe)
  const frag = soloView.charge.material.fragmentShader;
  assert.equal(frag, packView.charge.material.fragmentShader, 'solo and pack share identical charge shader');
  assert.match(frag, /rMax=uStage>=1\.5\?1\.18:uStage>=0\.5\?1\.15:1\.12/);
  assert.match(frag, /bool wn=abs\(ang-uWarm\)<0\.022/);
  assert.match(frag, /bool hn=uStage>=1\.5&&\(abs\(ang-0\.84\)<0\.02\|\|abs\(ang-0\.93\)<0\.02\)/);
  assert.equal(soloView.charge.material.uniforms.uWarm.value, WARM_T / HOT_T, 'Warm notch anchored at WARM_T/HOT_T');

  const pose = { x: 0, y: 0, z: 0, yaw: 0, groundY: 0 };
  const baseK = { id: 0, vf: 15, yawRate: 0, steer: 1, air: false, state: 'run', finished: false, boostT: 0, runPhase: 0, items: { towel: true, mat: true, soap: true, loofah: true }, water: { gal: 38, cap: 42, tf: 0, tr: 0 } };

  // Compare below Warm, at Warm, at Hot, released, and interrupted (circle & swap) in Reduced Motion
  const states = [
    { label: 'belowWarm', drift: 1, charge: 0.48, stage: 0, state: 'run', expVis: true, expStage: 0 },
    { label: 'atWarm', drift: 1, charge: WARM_T + 0.04, stage: 1, state: 'run', expVis: true, expStage: 1 },
    { label: 'atHot', drift: 1, charge: HOT_T + 0.05, stage: 2, state: 'run', expVis: true, expStage: 2 },
    { label: 'released', drift: 0, charge: 0, stage: 0, state: 'run', expVis: false, expStage: 0 },
    { label: 'spillCircle', drift: 1, charge: 1.5, stage: 1, state: 'circle', expVis: false, expStage: 0 },
    { label: 'wallSwap', drift: 1, charge: 1.5, stage: 1, state: 'swap', expVis: false, expStage: 0 },
  ];
  for (const s of states) {
    const k = { ...baseK, drift: s.drift, charge: s.charge, stage: s.stage, state: s.state };
    soloView.update(k, pose, 0, 0, true, null);
    packView.update(k, pose, 0, 0, true, null);
    const su = soloView.charge.material.uniforms, pu = packView.charge.material.uniforms;
    assert.equal(soloView.charge.visible, s.expVis, `${s.label}: solo visibility`);
    assert.equal(packView.charge.visible, s.expVis, `${s.label}: pack visibility`);
    assert.equal(su.uStage.value, s.expStage, `${s.label}: solo uStage`);
    assert.equal(pu.uStage.value, s.expStage, `${s.label}: pack uStage`);
    assert.equal(su.uFill.value, pu.uFill.value, `${s.label}: solo and pack uFill identical`);
    assert.equal(su.uA.value, pu.uA.value, `${s.label}: solo and pack uA identical`);
  }

  soloView.dispose();
  packView.dispose();
  ghostView.dispose();
});

test('W4-S2-10: real Scald sim matches charge progression below Warm, at Warm, at Hot, and awards zero boost when interrupted by spill', () => {
  const driveLeftSlide = (f) => {
    const c = f.track.at(f.me.s + 6);
    const tyaw = Math.atan2(c.tx, c.tz);
    const err = Math.atan2(Math.sin(tyaw - f.me.yaw), Math.cos(tyaw - f.me.yaw));
    // Left drift (dir = -1): steer in [-1, 0.7] keeps drift alive without counter-steer cancel
    const st = Math.max(-1, Math.min(0.7, -err * 2.5));
    stepHuman(f, { push: 1, steer: st, rawSteer: st, hop: true, hopHeld: true, hopP: false });
  };
  for (const mode of ['timetrial', 'quick']) {
    // 1. Release below Warm -> zero boost
    const f0 = makeSlideFixture(mode);
    stepHuman(f0, { push: 1, steer: -1, rawSteer: -1, hop: true, hopHeld: true, hopP: true });
    for (let i = 0; i < 30; i++) driveLeftSlide(f0);
    assert.equal(f0.me.drift, -1, `${mode}: entered slide`);
    assert.ok(f0.me.charge > 0.1 && f0.me.charge < WARM_T && f0.me.stage === 0, `${mode}: below Warm (${f0.me.charge.toFixed(3)})`);
    stepHuman(f0, { push: 1, steer: 0, rawSteer: 0, hop: false, hopHeld: false, hopP: false });
    assert.equal(f0.me.drift, 0);
    assert.equal(f0.me.boostT, 0, `${mode}: releasing below Warm awards zero boost`);

    // 2. Reach Warm -> release awards warm boost (0.65 s)
    const f1 = makeSlideFixture(mode);
    stepHuman(f1, { push: 1, steer: -1, rawSteer: -1, hop: true, hopHeld: true, hopP: true });
    let ticks = 0;
    while (f1.me.stage < 1 && ticks < 180) { driveLeftSlide(f1); ticks++; }
    assert.equal(f1.me.stage, 1, `${mode}: reached Warm stage`);
    assert.ok(f1.me.charge >= WARM_T && f1.me.charge < HOT_T);
    stepHuman(f1, { push: 1, steer: 0, rawSteer: 0, hop: false, hopHeld: false, hopP: false });
    assert.equal(f1.me.drift, 0);
    assert.equal(f1.me.boostKind, 'warm', `${mode}: releasing at Warm awards warm boost`);
    assert.ok(f1.me.boostT > 0.5);

    // 3. Reach Hot -> release awards hot boost (1.25 s)
    const f2 = makeSlideFixture(mode);
    stepHuman(f2, { push: 1, steer: -1, rawSteer: -1, hop: true, hopHeld: true, hopP: true });
    ticks = 0;
    while (f2.me.stage < 2 && ticks < 260) { driveLeftSlide(f2); ticks++; }
    assert.equal(f2.me.stage, 2, `${mode}: reached Hot stage (charge=${f2.me.charge.toFixed(2)}, vf=${f2.me.vf.toFixed(1)}, state=${f2.me.state})`);
    assert.ok(f2.me.charge >= HOT_T);
    stepHuman(f2, { push: 1, steer: 0, rawSteer: 0, hop: false, hopHeld: false, hopP: false });
    assert.equal(f2.me.drift, 0);
    assert.equal(f2.me.boostKind, 'hot', `${mode}: releasing at Hot awards hot boost`);
    assert.ok(f2.me.boostT > 1.1);

    // 4. Spill interruption mid-Warm/Hot slide -> clears charge & drift, awards ZERO boost
    const f3 = makeSlideFixture(mode);
    stepHuman(f3, { push: 1, steer: -1, rawSteer: -1, hop: true, hopHeld: true, hopP: true });
    ticks = 0;
    while (f3.me.stage < 1 && ticks < 180) { driveLeftSlide(f3); ticks++; }
    assert.equal(f3.me.stage, 1, `${mode}: armed Warm before spill`);
    const did = fumble(f3.me, f3.race.rng.items, 4);
    assert.equal(did, true);
    assert.equal(f3.me.drift, 0, `${mode}: spill clears drift`);
    assert.equal(f3.me.charge, 0, `${mode}: spill clears charge`);
    assert.equal(f3.me.stage, 0, `${mode}: spill clears stage`);
    assert.equal(f3.me.boostT, 0, `${mode}: spill awards zero boost`);
    assert.equal(f3.me.boostKind, '', `${mode}: spill clears boostKind`);
    // Subsequent step releasing Hop must NOT award a canceled-slide boost
    stepHuman(f3, { push: 1, steer: 0, rawSteer: 0, hop: false, hopHeld: false, hopP: false });
    assert.equal(f3.me.boostT, 0, `${mode}: no delayed boost after canceled slide`);
  }
});
