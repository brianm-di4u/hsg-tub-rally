// W3-B04 (W4-S3-05 / W6-S6-23): Node verification for fx-active-birth-age, fx-cadence-pool, and qa6_cadence.
// Covers:
// 1) Prosecutor fixed Hot-slide fixture (stage=2, charge=2, rand=0.5, 600 slots) at 1x200ms, 6x33.33ms,
//    12x16.67ms, 18x11.11ms, 24x8.33ms, uneven deltas, and held-halfway control.
// 2) Moving Hot-slide source world-path parity + snapshotted urgent contact hit origin & age across multi-step frames.
// 3) 1-second Hot slide solo & 8-tub Hot pack + player hit + approaching duck + armed slick across 30/60/90/120 Hz,
//    uneven sequence, held interval, distance taper, and tier drop (medium -> low honoring TIERS.low.particles = 0.4).
// 4) qa6_cadence matched 1-second spill + jet + guarded field + nearby hazard + Pause -> Reduced Motion stillness.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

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
const THREE = globalThis.THREE;

const { Track } = await import('../src/js/sim/track.js');
const { makeRace } = await import('../src/js/sim/race.js');
const { TIERS } = await import('../src/js/gfx/tiers.js');
const { Fx, FX_KIND } = await import('../src/js/gfx/fx.js');

const ROW = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));

function makeFxFixture(count = 1, tier = 'medium', detRand = true) {
  const track = new Track(ROW);
  const rivals = ['lather-linen', 'bellhop-brigade', 'vapor-valet', 'towel-troop', 'mineral-mules', 'steam-scouts', 'spa-sprites'].slice(0, Math.max(0, count - 1));
  const race = makeRace(track, { count, laps: 1, classId: 'soak', player: 'engine-six', rivals, seed: 42 });
  race.phase = 'race';
  race.time = 0;
  race.items.bubbles.length = 0;
  race.items.tickets.length = 0;
  race.items.judges.length = 0;
  race.items.live.length = 0;
  for (let i = 0; i < race.karts.length; i++) {
    const k = race.karts[i];
    Object.assign(k, {
      x: 0, y: 0, z: 0, s: 100, d: 0, yaw: 0, vf: 0, vl: 0, yawRate: 0,
      state: 'run', drift: 0, stage: 0, charge: 0, boostT: 0, boostKind: null,
      hoseT: 0, sprayT: 0, shield: 0, bubbleT: 0, finished: false, out: false, events: [],
    });
    k.water.gal = 30;
    k.water.spillFx = 0;
  }
  const scene = new THREE.Scene();
  const fx = new Fx(THREE, scene);
  fx.setRace(race, track);
  fx.syncTier(tier);
  if (detRand) fx.rand = () => 0.5;
  return { track, race, fx };
}

function snapshotLive(fx) {
  const out = [];
  for (let i = 0; i < fx.life.length; i++) {
    if (fx.life[i] > 0) {
      out.push({
        i,
        owner: fx.pOwner[i],
        kind: Math.round(fx.pKind[i]),
        age: fx.maxLife[i] - fx.life[i],
        life: fx.life[i],
        maxLife: fx.maxLife[i],
        x: fx.pp[i * 3],
        y: fx.pp[i * 3 + 1],
        z: fx.pp[i * 3 + 2],
        vx: fx.pv[i * 3],
        vy: fx.pv[i * 3 + 1],
        vz: fx.pv[i * 3 + 2],
        ps: fx.ps[i],
      });
    }
  }
  return out;
}

describe('W3-B04 (W4-S3-05 / W6-S6-23) fx cadence, birth age, and pool priority', () => {
  it('fx-active-birth-age: fixed Hot slide matches 12x16.67ms control across 1x200ms, 6x33.33ms, 18x11.11ms, 24x8.33ms, uneven, and held-halfway', () => {
    const runSteps = (dts, holdAt = -1) => {
      const { track, race, fx } = makeFxFixture(1, 'medium', true);
      const me = race.karts[0];
      me.drift = 1; me.stage = 2; me.charge = 2;
      let holdBirths = 0, holdUploads = 0;
      for (let idx = 0; idx < dts.length; idx++) {
        if (idx === holdAt) {
          const b0 = fx.stats.births, u0 = fx.stats.pointUploads;
          const snap0 = snapshotLive(fx);
          for (let h = 0; h < 10; h++) fx.update(race, track, 0, race.time, false, []);
          holdBirths = fx.stats.births - b0;
          holdUploads = fx.stats.pointUploads - u0;
          const snap1 = snapshotLive(fx);
          assert.equal(snap1.length, snap0.length, 'held frames keep live particle count unchanged');
          for (let j = 0; j < snap0.length; j++) {
            assert.equal(snap1[j].age, snap0[j].age, 'held frames do not age live particles');
            assert.equal(snap1[j].y, snap0[j].y, 'held frames do not move live particles');
          }
        }
        const dt = dts[idx];
        race.time += dt;
        fx.update(race, track, dt, race.time, false, []);
      }
      const live = snapshotLive(fx);
      const ages = live.map((p) => p.age);
      return {
        births: fx.stats.births,
        evictions: fx.stats.evictions,
        live,
        oldestMs: Math.max(...ages) * 1000,
        youngestMs: Math.min(...ages) * 1000,
        holdBirths,
        holdUploads,
      };
    };

    const ctrl = runSteps(Array(12).fill(0.2 / 12));
    assert.equal(ctrl.births, 96, '12x16.67ms Hot slide spawns exact 96 particles');
    assert.equal(ctrl.live.length, 96);
    assert.equal(ctrl.evictions, 0);
    assert.ok(Math.abs(ctrl.oldestMs - (11 / 60) * 1000) < 0.05, `oldest age = 183.33ms, got ${ctrl.oldestMs}`);
    assert.ok(Math.abs(ctrl.youngestMs - 0) < 0.05, `youngest age = 0ms, got ${ctrl.youngestMs}`);

    const cases = [
      ['1x200ms', [0.2], -1],
      ['6x33.33ms', Array(6).fill(0.2 / 6), -1],
      ['18x11.11ms (90Hz)', Array(18).fill(0.2 / 18), -1],
      ['24x8.33ms (120Hz)', Array(24).fill(0.2 / 24), -1],
      ['uneven 200ms', [0.011, 0.047, 0.008, 0.062, 0.019, 0.053], -1],
      ['held halfway', Array(12).fill(0.2 / 12), 6],
    ];
    for (const [label, dts, holdAt] of cases) {
      const res = runSteps(dts, holdAt);
      assert.equal(res.births, 96, `${label}: births === 96 (got ${res.births})`);
      assert.equal(res.live.length, 96, `${label}: live === 96`);
      assert.equal(res.evictions, 0, `${label}: 0 evictions`);
      assert.ok(Math.abs(res.oldestMs - ctrl.oldestMs) < 0.1, `${label}: oldest age matches 12-step control (${res.oldestMs} vs ${ctrl.oldestMs})`);
      assert.ok(Math.abs(res.youngestMs - ctrl.youngestMs) < 0.1, `${label}: youngest age matches 12-step control (${res.youngestMs} vs ${ctrl.youngestMs})`);
      if (holdAt >= 0) {
        assert.equal(res.holdBirths, 0, 'held interval produces 0 births');
        assert.equal(res.holdUploads, 0, 'held interval produces 0 GPU particle uploads');
      }
      for (let j = 0; j < ctrl.live.length; j++) {
        const a = res.live[j], b = ctrl.live[j];
        assert.ok(Math.abs(a.age - b.age) < 1e-4, `${label} slot ${j} age parity`);
        assert.ok(Math.abs(a.y - b.y) < 1e-4, `${label} slot ${j} y parity`);
        assert.ok(Math.abs(a.vy - b.vy) < 1e-4, `${label} slot ${j} vy parity`);
        assert.ok(Math.abs(a.ps - b.ps) < 1e-4, `${label} slot ${j} size parity`);
      }
    }
  });

  it('fx-active-birth-age: moving source world paths match 12-step control and urgent hit stays anchored at contact origin/tick', () => {
    const runMoving = (dts) => {
      const { track, race, fx } = makeFxFixture(1, 'medium', true);
      const me = race.karts[0];
      me.drift = 1; me.stage = 2; me.charge = 2; me.vf = 12; me.yaw = 0;
      for (const dt of dts) {
        race.time += dt;
        me.z = 12 * race.time;
        fx.update(race, track, dt, race.time, false, []);
      }
      return snapshotLive(fx);
    };
    const ctrl = runMoving(Array(12).fill(0.2 / 12));
    for (const [label, dts] of [
      ['1x200ms', [0.2]],
      ['6x33.33ms', Array(6).fill(0.2 / 6)],
      ['18x11.11ms', Array(18).fill(0.2 / 18)],
      ['24x8.33ms', Array(24).fill(0.2 / 24)],
    ]) {
      const pts = runMoving(dts);
      assert.equal(pts.length, ctrl.length, `${label} moving count`);
      for (let j = 0; j < ctrl.length; j++) {
        assert.ok(Math.abs(pts[j].x - ctrl[j].x) < 1e-3, `${label} pt ${j} x parity`);
        assert.ok(Math.abs(pts[j].y - ctrl[j].y) < 1e-3, `${label} pt ${j} y parity`);
        assert.ok(Math.abs(pts[j].z - ctrl[j].z) < 1e-3, `${label} pt ${j} z parity (${pts[j].z} vs ${ctrl[j].z})`);
      }
      // Oldest particle was born near z = 0.2 - 0.78 = -0.58, NOT retroactively at final tub z = 2.4 - 0.78 = 1.62
      assert.ok(pts[0].z < 0, `${label} oldest particle anchored at early birth z (${pts[0].z.toFixed(3)}), not final tub z`);
    }

    // Urgent hit occurring at step 2 (t = 2/60, tub at z = 2.0) during a 1x200ms frame ending at z = 12.0 vs 12x16.67ms control
    const runHit = (singleBigFrame) => {
      const { track, race, fx } = makeFxFixture(1, 'medium', true);
      const me = race.karts[0];
      me.vf = 60; me.yaw = 0;
      const DT = 1 / 60;
      const evAt2 = { k: me, e: { type: 'hit' }, x: 0, y: 0, z: 2.0, yaw: 0, tf: 0, tr: 0, t: 2 * DT };
      if (singleBigFrame) {
        race.time = 12 * DT;
        me.z = 12.0;
        fx.update(race, track, 12 * DT, race.time, false, [evAt2]);
      } else {
        for (let s = 1; s <= 12; s++) {
          race.time = s * DT;
          me.z = s;
          fx.update(race, track, DT, race.time, false, s === 2 ? [evAt2] : []);
        }
      }
      return snapshotLive(fx).filter((p) => p.owner === 0);
    };
    const hitCtrl = runHit(false);
    const hitBig = runHit(true);
    assert.equal(hitCtrl.length, 10, 'hit spawns 6 drops + 4 chips in urgent pool [0,96)');
    assert.equal(hitBig.length, 10, 'multi-step hit preserves all 10 urgent particles');
    for (let j = 0; j < hitCtrl.length; j++) {
      assert.ok(hitBig[j].i < 96, 'urgent slot inside [0,96)');
      assert.ok(Math.abs(hitBig[j].age - hitCtrl[j].age) < 1e-4, `hit pt ${j} age matches 10/60s`);
      assert.ok(Math.abs(hitBig[j].z - hitCtrl[j].z) < 1e-4, `hit pt ${j} stays at contact origin z=${hitBig[j].z} (not 12.0)`);
      assert.ok(Math.abs(hitBig[j].y - hitCtrl[j].y) < 1e-4, `hit pt ${j} y matches control`);
      assert.ok(Math.abs(hitBig[j].z - 2.0) < 1.5, 'hit pt anchored near z=2.0 contact');
    }
  });

  it('fx-cadence-pool: 1s Hot slide solo & 8-tub pack honors Low 0.4x trail scale, protects urgent hit & duck, and keeps pool <= 600', () => {
    // 1. Solo 1-second Hot slide cadence parity & tier drop (Medium 480/s vs Low 192/s = exact 0.4x)
    const runSolo = (dts, tier = 'medium', dropAt = -1) => {
      const { track, race, fx } = makeFxFixture(1, tier, true);
      const me = race.karts[0];
      me.drift = 1; me.stage = 2; me.charge = 2;
      for (let i = 0; i < dts.length; i++) {
        if (i === dropAt) fx.syncTier('low');
        race.time += dts[i];
        fx.update(race, track, dts[i], race.time, false, []);
      }
      return { births: fx.stats.births, evictions: fx.stats.evictions, live: snapshotLive(fx).length };
    };
    const med60 = runSolo(Array(60).fill(1 / 60), 'medium');
    assert.equal(med60.births, 480, 'Medium 60Hz Hot slide emits 480/s');
    assert.equal(med60.evictions, 0, 'Medium solo Hot slide has 0 evictions in 384-slot player slice');
    for (const [label, dts] of [
      ['30Hz', Array(30).fill(1 / 30)],
      ['90Hz', Array(90).fill(1 / 90)],
      ['120Hz', Array(120).fill(1 / 120)],
      ['uneven 1s', [0.05, 0.012, 0.088, 0.02, 0.03, 0.15, 0.05, 0.1, 0.025, 0.075, 0.2, 0.2]],
    ]) {
      const r = runSolo(dts, 'medium');
      assert.ok(Math.abs(r.births - med60.births) <= 8, `${label} medium births within 1 tick (${r.births} vs ${med60.births})`);
      const rl = runSolo(dts, 'low');
      const expectedLow = Math.round(480 * TIERS.low.particles); // 192
      assert.ok(Math.abs(rl.births - expectedLow) <= 4, `${label} low honors TIERS.low.particles=0.4 (${rl.births} vs ${expectedLow})`);
    }
    const midDrop = runSolo(Array(60).fill(1 / 60), 'medium', 30);
    assert.equal(midDrop.births, 240 + 96, 'mid-second medium->low tier drop scales second half to 0.4x (336 births)');

    // 2. 8-tub Hot pack + player urgent hit + approaching homing duck + armed slick
    const runPack = (dts, tier = 'medium') => {
      const { track, race, fx } = makeFxFixture(8, tier, false);
      const me = race.karts[0];
      me.drift = 1; me.stage = 2; me.charge = 2;
      const rivalDists = [5, 7, 9, 11, 13, 14, 15];
      for (let i = 1; i < 8; i++) {
        const rk = race.karts[i];
        rk.x = (i % 2 ? 1 : -1) * 2;
        rk.z = rivalDists[i - 1];
        rk.drift = 1; rk.stage = 2; rk.charge = 2;
      }
      // Approaching duck targeting player + armed slick on road
      race.items.live.push(
        { id: 101, type: 'duck', owner: 1, target: me.id, x: 0, y: 0.4, z: 10, s: 110, t: 0.2 },
        { id: 102, type: 'slick', owner: 2, x: 1, y: 0, z: 8, s: 108, armed: true, liveT: 0.2, t: 0.2 },
      );
      let hitFired = false, hitTime = 0, hitSlots = null, urgentAliveAt250ms = 0, urgentMaxLife = 0;
      let maxOccupied = 0, litSubmitted = 0, slickSubmitted = 0;
      for (const dt of dts) {
        race.time += dt;
        const evs = [];
        // Fire urgent hit at 0.50 s once trails have saturated the pool
        if (!hitFired && race.time >= 0.5 - 1e-6) {
          hitFired = true; hitTime = race.time;
          evs.push({ k: me, e: { type: 'hit' }, x: me.x, y: me.y, z: me.z, yaw: me.yaw, tf: 0, tr: 0, t: race.time });
        }
        fx.update(race, track, dt, race.time, false, evs);
        const live = snapshotLive(fx);
        if (live.length > maxOccupied) maxOccupied = live.length;
        litSubmitted = fx.stats.litSubmitted;
        slickSubmitted = fx.stats.slickSubmitted;
        if (hitFired && !hitSlots) {
          hitSlots = live.filter((p) => p.owner === 0).map((p) => ({ i: p.i, maxLife: p.maxLife }));
          urgentMaxLife = Math.max(...hitSlots.map((h) => h.maxLife));
        }
        if (hitFired && race.time - hitTime >= 0.22 && urgentAliveAt250ms === 0) {
          urgentAliveAt250ms = hitSlots.filter((h) => fx.life[h.i] > 0 && fx.pOwner[h.i] === 0).length;
        }
      }
      return {
        stats: { ...fx.stats },
        maxOccupied,
        hitCount: hitSlots ? hitSlots.length : 0,
        urgentAliveAt250ms,
        urgentMaxLife,
        litSubmitted,
        slickSubmitted,
      };
    };

    const p60 = runPack(Array(60).fill(1 / 60), 'medium');
    assert.equal(p60.hitCount, 10, 'all 10 urgent hit particles spawn in [0,96)');
    assert.equal(p60.stats.urgentEvictions, 0, '7 Hot rivals never evict urgent player hit');
    assert.equal(p60.stats.playerEvictions, 0, '7 Hot rivals never evict player trail slice');
    assert.ok(p60.urgentAliveAt250ms === 10, `all 10 urgent particles still alive +220ms after hit under saturated 8-tub pack (got ${p60.urgentAliveAt250ms})`);
    assert.ok(p60.maxOccupied <= 600, `occupied slots <= 600 (got ${p60.maxOccupied})`);
    assert.ok(p60.litSubmitted >= 1, 'approaching duck remains submitted in fx-lit');
    assert.equal(p60.slickSubmitted, 1, 'armed slick remains submitted in fx-slick');
    assert.ok(p60.stats.rivalDropped > 0, 'excess decorative rival trails drop inside rival slice instead of stealing player/urgent slots');

    const p30 = runPack(Array(30).fill(1 / 30), 'medium');
    const p120 = runPack(Array(120).fill(1 / 120), 'medium');
    assert.equal(p30.stats.urgentEvictions, 0);
    assert.equal(p120.stats.urgentEvictions, 0);
    assert.ok(Math.abs(p30.stats.playerBirths - p60.stats.playerBirths) <= 8, `30Hz vs 60Hz player births parity (${p30.stats.playerBirths} vs ${p60.stats.playerBirths})`);
    assert.ok(Math.abs(p120.stats.playerBirths - p60.stats.playerBirths) <= 8, `120Hz vs 60Hz player births parity (${p120.stats.playerBirths} vs ${p60.stats.playerBirths})`);

    const pLow = runPack(Array(60).fill(1 / 60), 'low');
    assert.equal(pLow.stats.urgentEvictions, 0);
    assert.ok(pLow.stats.playerBirths < p60.stats.playerBirths * 0.5, `Low tier trims player trail births (${pLow.stats.playerBirths} vs ${p60.stats.playerBirths})`);
    assert.ok(pLow.litSubmitted >= 1 && pLow.slickSubmitted === 1, 'Low tier preserves visible duck and slick threats');

    // Remote rival (> 45 m) emits 0 decorative trail particles
    const { track, race, fx } = makeFxFixture(2, 'medium', true);
    race.karts[1].z = 55; race.karts[1].drift = 1; race.karts[1].stage = 2; race.karts[1].charge = 2;
    for (let s = 0; s < 30; s++) { race.time += 1 / 60; fx.update(race, track, 1 / 60, race.time, false, []); }
    assert.equal(fx.stats.rivalBirths, 0, 'rival beyond 45 m emits 0 decorative trail particles');
  });

  it('qa6_cadence: 1s spill + jet + guarded field + slick/duck parity across 30/60/120 Hz + long frame, plus Pause -> Reduced Motion stillness', () => {
    const runField = (dts) => {
      const { track, race, fx } = makeFxFixture(4, 'medium', true);
      const me = race.karts[0];
      me.water.spillFx = 0.8; me.boostT = 1.5; me.boostKind = 'hot'; me.shield = 3;
      race.karts[1].z = 10; race.karts[1].shield = 2; race.karts[1].drift = 1; race.karts[1].stage = 1; race.karts[1].charge = 1;
      race.items.live.push(
        { id: 201, type: 'duck', owner: 1, target: me.id, x: 0, y: 0.4, z: 12, s: 112, t: 0.3 },
        { id: 202, type: 'slick', owner: 2, x: -1, y: 0, z: 9, s: 109, armed: true, liveT: 0.3, t: 0.3 },
      );
      for (const dt of dts) {
        race.time += dt;
        fx.update(race, track, dt, race.time, false, []);
      }
      return { fx, race, track, stats: { ...fx.stats }, live: snapshotLive(fx).length };
    };
    const r60 = runField(Array(60).fill(1 / 60));
    const r30 = runField(Array(30).fill(1 / 30));
    const r120 = runField(Array(120).fill(1 / 120));
    const rLong = runField([0.2, ...Array(48).fill(1 / 60)]);

    for (const [label, r] of [['30Hz', r30], ['120Hz', r120], ['200ms+60Hz', rLong]]) {
      assert.ok(Math.abs(r.stats.playerBirths - r60.stats.playerBirths) <= 8, `${label} player births match 60Hz (${r.stats.playerBirths} vs ${r60.stats.playerBirths})`);
      assert.ok(r.live <= 600, `${label} pool <= 600`);
      assert.equal(r.stats.litSubmitted, 6, `${label} 5 loofah guards + 1 duck batched in fx-lit`);
      assert.equal(r.stats.slickSubmitted, 1, `${label} armed slick batched in fx-slick`);
    }

    // Pause -> zero births/uploads/bobT advance
    const { fx, race, track } = r60;
    const bob0 = fx.bobT, b0 = fx.stats.births, u0 = fx.stats.pointUploads, lu0 = fx.stats.litUploads, su0 = fx.stats.slickUploads;
    for (let h = 0; h < 6; h++) fx.update(race, track, 0, race.time, false, []);
    assert.equal(fx.bobT, bob0, 'paused hold freezes bobT');
    assert.equal(fx.stats.births, b0, 'paused hold emits 0 births');
    assert.equal(fx.stats.pointUploads, u0, 'paused hold does 0 point uploads');
    assert.equal(fx.stats.litUploads, lu0, 'paused hold does 0 lit uploads');
    assert.equal(fx.stats.slickUploads, su0, 'paused hold does 0 slick uploads');

    // Enable Reduced Motion & resume: live slots stay 0 (fxCount===0), static cues remain visible, steady frames upload 0
    fx.clear();
    fx.update(race, track, 1 / 60, race.time + 1 / 60, true, []);
    const liveRM = snapshotLive(fx).length;
    let visibleRM = 0;
    for (let i = 0; i < fx.ps.length; i++) if (fx.ps[i] > 0) visibleRM++;
    assert.equal(liveRM, 0, 'Reduced Motion keeps live animated particle count (fxCount) at 0');
    assert.ok(visibleRM >= 4, `Reduced Motion retains static spill & jet indicators (got ${visibleRM})`);
    assert.equal(fx.stats.litSubmitted, 6, 'Reduced Motion retains guards & duck');
    assert.equal(fx.stats.slickSubmitted, 1, 'Reduced Motion retains armed slick');
    const rmUploads0 = fx.stats.pointUploads;
    for (let s = 0; s < 5; s++) fx.update(race, track, 1 / 60, race.time + (s + 2) / 60, true, []);
    assert.equal(fx.stats.pointUploads, rmUploads0, 'stationary Reduced Motion cues require 0 redundant GPU uploads');
  });
});
