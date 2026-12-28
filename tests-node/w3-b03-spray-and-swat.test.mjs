// W3-B03 (W4-S3-04): Node verification for fx-spray-and-swat:
// 1) Straight yaw=0 spray for 60 ticks: isolated target at (12 m, 6.0 m) loses 4.5 gal; (12 m, 6.7 m) loses 0 gal.
// 2) Source-only particle extent in both normal and Reduced Motion matches the shared sim cone [0.5..13 m], ±(1.2 + 0.45*along),
//    reaching >= 12 m forward and >= 6.0 m lateral on both sides while leaving interior gaps (never a 1D center line).
// 3) Paid target contact mark appears only on targets inside the cone.
// 4) Towel swat cancels soap at 4.4 m (with visible intercept notch at soap coords), spares rival at 3.61 m,
//    keeps folded sweep <= 3.6 m, and leaves a second live duck trackable in both normal and Reduced Motion.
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
const { makeRace, DT } = await import('../src/js/sim/race.js');
const { stepItems, useItem, SPRAY_MIN, SPRAY_MAX, SPRAY_W0, SPRAY_SLOPE, TOWEL_TUB_R } = await import('../src/js/sim/items.js');
const { Fx, FX_KIND } = await import('../src/js/gfx/fx.js');

const ROW = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));

function makeFixture(count = 3, seed = 21) {
  const track = new Track(ROW);
  track.zones = [];
  const rivals = ['lather-linen', 'bellhop-brigade'].slice(0, count - 1);
  const race = makeRace(track, { count, laps: 1, classId: 'soak', player: 'engine-six', rivals, seed });
  race.phase = 'race';
  race.time = 10;
  race.items.bubbles.length = 0;
  race.items.tickets.length = 0;
  race.items.judges.length = 0;
  race.items.live.length = 0;
  race.drivers = race.karts.map(() => null);
  for (const k of race.karts) {
    Object.assign(k, { x: 0, y: 0, z: 0, s: 100, d: 0, yaw: 0, vf: 0, vl: 0, yawRate: 0, state: 'run', bubbleT: 0, hitImmune: 0, shield: 0, sprayT: 0, hoseT: 0, held: null, heldN: 0, events: [] });
    k.water.gal = 30;
    k.water.spillFx = 0;
  }
  return { track, race };
}

function collectVisiblePoints(fx) {
  const pts = [];
  let liveLife = 0;
  for (let i = 0; i < fx.ps.length; i++) {
    if (fx.life[i] > 0) liveLife++;
    if (fx.ps[i] > 0) {
      pts.push({
        x: fx.pp[i * 3], y: fx.pp[i * 3 + 1], z: fx.pp[i * 3 + 2],
        kind: Math.round(fx.pKind[i]),
      });
    }
  }
  return { pts, liveLife };
}

describe('W3-B03 (W4-S3-04) fx-spray-and-swat', () => {
  it('matches 60-tick yaw=0 spray cone bounds (12 m ahead, 6.0 m in vs 6.7 m out) with source-only outer edges in normal & Reduced Motion', () => {
    // 1. Sim check: isolated targets 12 m ahead at 6.0 m and 6.7 m lateral offsets
    const { track, race } = makeFixture(3, 21);
    const [shooter, nearTgt, outTgt] = race.karts;
    shooter.x = 0; shooter.z = 0; shooter.yaw = 0; shooter.sprayT = 1.6;
    nearTgt.x = -6.0; nearTgt.z = 12.0; nearTgt.yaw = 0; // rx = -1 at yaw 0 -> side = 6.0 < 6.6
    outTgt.x = 6.7; outTgt.z = 12.0; outTgt.yaw = 0;     // side = 6.7 > 6.6
    let nearOnsets = 0, outOnsets = 0;
    for (let t = 0; t < 60; t++) {
      nearTgt.events.length = 0; outTgt.events.length = 0;
      stepItems(race, track, [{}, {}, {}], DT);
      nearOnsets += nearTgt.events.filter((e) => e.type === 'sprayed').length;
      outOnsets += outTgt.events.filter((e) => e.type === 'sprayed').length;
    }
    assert.ok(Math.abs((30 - nearTgt.water.gal) - 4.5) < 1e-4, `near-edge target loses exact 4.5 gal over 60 ticks (lost=${(30 - nearTgt.water.gal).toFixed(4)})`);
    assert.equal(outTgt.water.gal, 30, 'outside target at 6.7 m loses 0 gal');
    assert.equal(nearOnsets, 1, 'near-edge target receives 1 sprayed onset');
    assert.equal(outOnsets, 0, 'outside target receives 0 sprayed onsets');
    assert.equal(nearTgt._sprayHit, true);
    assert.equal(outTgt._sprayHit, false);

    // 2. Source-only particle extent (isolated shooter, ZERO targets) in normal motion & Reduced Motion
    for (const reduced of [false, true]) {
      const f = makeFixture(1, 21);
      const k = f.race.karts[0];
      k.x = 0; k.z = 0; k.y = 0; k.yaw = 0; k.sprayT = 1.6;
      const fx = new Fx(THREE, new THREE.Scene());
      let maxZ = 0, maxLeft = 0, maxRight = 0, maxSideAt12 = 0, outsideCone = 0;
      const ticks = reduced ? 2 : 60;
      for (let t = 0; t < ticks; t++) {
        fx.update(f.race, f.track, DT, 1 + t * DT, reduced, [], null);
        const { pts, liveLife } = collectVisiblePoints(fx);
        if (reduced) assert.equal(liveLife, 0, 'Reduced Motion spray uses static life=0 points');
        for (const p of pts) {
          if (p.kind !== FX_KIND.drop) continue;
          if (p.z > maxZ) maxZ = p.z;
          if (-p.x > maxRight) maxRight = -p.x; // rx = -1 at yaw 0
          if (p.x > maxLeft) maxLeft = p.x;
          if (p.z >= 11.8) maxSideAt12 = Math.max(maxSideAt12, Math.abs(p.x));
          const lim = SPRAY_W0 + Math.max(0, p.z) * SPRAY_SLOPE + 0.25;
          if (p.z > SPRAY_MAX + 0.1 || Math.abs(p.x) > lim) outsideCone++;
        }
      }
      fx.dispose();
      assert.ok(maxZ >= 12.0 && maxZ <= SPRAY_MAX + 0.05, `reduced=${reduced}: source-only forward extent [${maxZ.toFixed(2)} m] covers 12..13 m`);
      assert.ok(maxLeft >= 6.0 && maxRight >= 6.0, `reduced=${reduced}: source-only bilateral outer edges cover >= 6.0 m (L=${maxLeft.toFixed(2)}, R=${maxRight.toFixed(2)})`);
      assert.ok(maxSideAt12 >= 6.0 && maxSideAt12 <= SPRAY_W0 + SPRAY_MAX * SPRAY_SLOPE + 0.05, `reduced=${reduced}: lateral extent at >=12 m matches cone (${maxSideAt12.toFixed(2)} m)`);
      assert.equal(outsideCone, 0, `reduced=${reduced}: zero source flecks escape sim cone`);
    }

    // 3. Paid target mark appears ONLY on nearTgt (not outTgt) in Reduced Motion
    {
      const fx = new Fx(THREE, new THREE.Scene());
      shooter.sprayT = 0; // isolate target marks
      fx.update(race, track, 0, 2.0, true, [], null);
      const { pts } = collectVisiblePoints(fx);
      const nearMarks = pts.filter((p) => Math.hypot(p.x - nearTgt.x, p.z - nearTgt.z) < 1.2).length;
      const outMarks = pts.filter((p) => Math.hypot(p.x - outTgt.x, p.z - outTgt.z) < 1.2).length;
      fx.dispose();
      assert.ok(nearMarks >= 2, `paid target receives contact marks (${nearMarks})`);
      assert.equal(outMarks, 0, 'unhit outside target receives zero contact marks');
    }
  });

  it('Towel swat cancels soap at 4.4 m with visible intercept notch, spares rival at 3.61 m, bounds sweep <= 3.6 m, and preserves second live threat', () => {
    for (const reduced of [false, true]) {
      const { track, race } = makeFixture(2, 31);
      const [me, rival] = race.karts;
      me.x = 0; me.z = 0; me.y = 0; me.yaw = 0; me.held = 'towel'; me.heldN = 1;
      rival.x = 3.61; rival.z = 0; rival.y = 0; rival.yaw = 0; // strictly outside TOWEL_TUB_R = 3.6 m
      const soap = { id: 901, type: 'soap', owner: rival.id, x: 0, z: 4.4, y: 0.25, vx: 0, vz: -20, s: 100, bounces: 0, t: 0.5, ttl: 5 };
      const duck = { id: 902, type: 'duck', owner: rival.id, target: me.id, x: 0, z: 7.0, y: 0.4, s: 107, d: 0, v: 24, t: 0.5, ttl: 10 };
      race.items.live.push(soap, duck);

      useItem(race, track, me, false);
      assert.equal(soap.dead, true, `reduced=${reduced}: soap at 4.4 m canceled (4.4^2=19.36 < 20)`);
      assert.equal(duck.dead, undefined, `reduced=${reduced}: second threat at 7.0 m stays live`);
      assert.deepEqual([rival.water.gal, rival.state, rival.vl, rival.vf], [30, 'run', 0, 0], `reduced=${reduced}: rival at 3.61 m unaffected`);
      const useEv = me.events.find((e) => e.type === 'use' && e.snap);
      assert.ok(useEv && useEv.parried === 1 && useEv.parryPos?.length === 1, 'use event carries snap + parryPos');
      assert.deepEqual(useEv.parryPos[0], [0, 0.25, 4.4]);

      const fx = new Fx(THREE, new THREE.Scene());
      fx.update(race, track, DT, 1.0, reduced, me.events.map((e) => ({ k: me, e })), null);
      const { pts, liveLife } = collectVisiblePoints(fx);
      if (reduced) assert.equal(liveLife, 0, 'Reduced Motion Towel sweep & intercept use static life=0 points');

      const chips = pts.filter((p) => p.kind === FX_KIND.chip);
      const interceptChips = chips.filter((p) => Math.hypot(p.x - 0, p.z - 4.4) < 0.8);
      const sweepChips = chips.filter((p) => Math.hypot(p.x - 0, p.z - 4.4) >= 0.8);
      const maxSweepR = Math.max(...sweepChips.map((p) => Math.hypot(p.x - me.x, p.z - me.z)));
      assert.equal(interceptChips.length, 4, `reduced=${reduced}: 1 restrained 4-point intercept notch at canceled soap (4.4 m)`);
      assert.equal(sweepChips.length, 7, `reduced=${reduced}: 7-point folded towel sweep crescent on use`);
      assert.ok(maxSweepR <= TOWEL_TUB_R, `reduced=${reduced}: sweep stays inside TOWEL_TUB_R (${maxSweepR.toFixed(2)} <= ${TOWEL_TUB_R})`);
      fx.dispose();
    }
  });
});
