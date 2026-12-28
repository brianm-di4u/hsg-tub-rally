// W3-B03 (W4-S3-03, merged W4-S1-07/W4-S2-09/W4-S4-09/W6-S3-06):
// Node verification of s3-defend (Experiment 7), fx-contact-outcome, tub-pose-single-impact,
// multi-source Blaster/Hose episode aggregation (CD-WF4-13), and Towel world-space outward shove (CD-WF6-10).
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
const { makeRace, stepRace, DT } = await import('../src/js/sim/race.js');
const { stepItems, useItem } = await import('../src/js/sim/items.js');
const { Fx, FX_KIND } = await import('../src/js/gfx/fx.js');

const ROW = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));

function makeFixture(count = 2, seed = 2) {
  const track = new Track(ROW);
  track.zones = [];
  const rivals = ['lather-linen', 'bellhop-brigade', 'gator-gang'].slice(0, count - 1);
  const race = makeRace(track, { count, laps: 1, classId: 'soak', player: 'engine-six', rivals, seed });
  race.phase = 'race';
  race.time = 10;
  race.items.bubbles.length = 0;
  race.items.tickets.length = 0;
  race.items.judges.length = 0;
  race.items.live.length = 0;
  race.drivers = race.karts.map(() => null);
  return { track, race };
}

function placeKart(track, k, s, d = 0, gal = 42, yawOff = 0) {
  const c = track.at(s), p = track.point(s, d);
  Object.assign(k, {
    x: p.x, y: p.y, z: p.z, s, d, yaw: Math.atan2(c.tx, c.tz) + yawOff,
    vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0,
    bubbleT: 0, hitImmune: 0, shield: 0, sprayT: 0, hoseT: 0,
    held: null, heldN: 0, _sprayed: false, _hosed: false, _sprayHit: false, _hoseHit: false,
    events: [],
  });
  k.water.gal = gal;
  k.water.spillFx = 0;
}

function countFxKinds(fx) {
  const kinds = {};
  let liveLife = 0;
  for (let i = 0; i < fx.ps.length; i++) {
    if (fx.ps[i] > 0) {
      const k = Math.round(fx.pKind[i]);
      kinds[k] = (kinds[k] || 0) + 1;
    }
    if (fx.life[i] > 0) liveLife++;
  }
  return { kinds, liveLife };
}

describe('W3-B03 (W4-S3-03 / W6-S3-06) resolved contact outcomes & defense parity', () => {
  it('s3-defend Experiment 7: Towel parry short-circuits soap, slick leaves protected yaw/water intact, Hose respects Bubble/hitImmune/circle, and uncovered/expired contacts land', () => {
    // 1. Soap centered on target with Towel snap -> soap dead, zero travel, zero hit, 42 gal intact, second threat stays live
    {
      const { track, race } = makeFixture(2, 2);
      const [k0, k1] = race.karts;
      placeKart(track, k0, 120, 0, 42);
      placeKart(track, k1, 200, 0, 42);
      k1.held = 'towel'; k1.heldN = 1;
      const soap = { id: 10, type: 'soap', owner: k0.id, x: k1.x, z: k1.z, y: k1.y + 0.25, vx: 1, vz: 1, s: k1.s, bounces: 0, t: 0.8, ttl: 2 };
      const farDuckS = track.wrapS(k1.s - 8);
      const farDuckP = track.point(farDuckS, 0);
      const duck = { id: 11, type: 'duck', owner: k0.id, target: k1.id, s: farDuckS, d: 0, x: farDuckP.x, y: farDuckP.y + 0.4, z: farDuckP.z, v: 30, t: 0.8, ttl: 10 };
      race.items.live.push(soap, duck);
      stepItems(race, track, [{}, { item: true }], DT);
      assert.equal(soap.dead, true, 'parried soap is dead');
      assert.equal(soap.x, k1.x, 'parried soap never moved');
      assert.equal(k1.water.gal, 42, 'target retains full 42 gal after Towel parry');
      assert.equal(k1.state, 'run');
      assert.equal(k0.events.filter((e) => e.type === 'scored').length, 0, 'zero scored credit on parried soap');
      assert.deepEqual(race.items.live.map((o) => o.id), [11], 'independent second duck remains live');

      // Advance until independent duck lands
      let duckHit = false;
      for (let i = 0; i < 30; i++) {
        stepItems(race, track, [{}, {}], DT);
        if (k1.state === 'circle') { duckHit = true; break; }
      }
      assert.equal(duckHit, true, 'independent second threat still hits');
      assert.equal(k1.water.gal, 38, 'unblocked duck spends 4 gal');
      assert.equal(k0.events.filter((e) => e.type === 'scored').length, 1);
    }

    // 2. Side Fire Hose at 2.35 m lateral: Bubble, hitImmune, and circle reject shove & drain; uncovered & expired accept
    {
      const runHose = (setupTarget) => {
        const { track, race } = makeFixture(2, 2);
        const [k0, k1] = race.karts;
        placeKart(track, k0, 140, 0, 42);
        placeKart(track, k1, 140, 2.35, 42);
        k0.hoseT = 2.0;
        if (setupTarget) setupTarget(k1);
        const gal0 = k1.water.gal, vl0 = k1.vl;
        stepItems(race, track, [{}, {}], DT);
        return { dGal: +(gal0 - k1.water.gal).toFixed(5), dVl: +(k1.vl - vl0).toFixed(4), hoseHit: k1._hoseHit, events: k1.events.map((e) => e.type) };
      };
      const bub = runHose((k) => { k.bubbleT = 2.0; });
      const imm = runHose((k) => { k.hitImmune = 0.9; });
      const cir = runHose((k) => { k.state = 'circle'; k.stateT = 1.0; });
      const bare = runHose(null);

      assert.deepEqual([bub.dGal, bub.dVl, bub.hoseHit], [0, 0, false], `Bubble rejects Hose (${JSON.stringify(bub)})`);
      assert.deepEqual([imm.dGal, imm.dVl, imm.hoseHit], [0, 0, false], `hitImmune rejects Hose (${JSON.stringify(imm)})`);
      assert.deepEqual([cir.dGal, cir.dVl, cir.hoseHit], [0, 0, false], `circle rejects Hose (${JSON.stringify(cir)})`);
      assert.ok(Math.abs(bare.dGal - 0.025) < 1e-4, `uncovered Hose drains 0.025 gal/tick (${bare.dGal})`);
      assert.ok(Math.abs(Math.abs(bare.dVl) - 1.3333) < 0.02, `uncovered Hose shoves ~1.333 m/s (${bare.dVl})`);
      assert.equal(bare.hoseHit, true);
      assert.deepEqual(bare.events, ['hosed']);

      // Expiry check: once hitImmune expires, next tick takes real Hose contact
      const { track, race } = makeFixture(2, 2);
      const [k0, k1] = race.karts;
      placeKart(track, k0, 140, 0, 42);
      placeKart(track, k1, 140, 2.35, 42);
      k0.hoseT = 2.0; k1.hitImmune = DT * 0.5;
      const idle = { steer: 0, push: 0, brake: false, hop: false, item: false };
      stepRace(race, track, [idle, idle], DT); // hitImmune reaches 0 in stepKart, so stepItems sees hitImmune=0 -> lands!
      assert.ok(k1.water.gal < 42 && Math.abs(k1.vl) > 0.5, `after protection expires Hose contact resumes (gal=${k1.water.gal}, vl=${k1.vl})`);
    }

    // 3. Real pickup remains live alongside defense state
    {
      const { track, race } = makeFixture(2, 2);
      const [k0] = race.karts;
      placeKart(track, k0, 150, 0, 30);
      k0.bubbleT = 2.0;
      race.items.bubbles.push({ x: k0.x, y: k0.y + 1, z: k0.z, on: true, cool: 0 });
      stepItems(race, track, [{}, {}], DT);
      assert.ok(k0.held, 'protected tub still collects real pickup bubble');
    }
  });

  it('CD-WF6-10 Towel melee: protected targets take zero shove/credit; unguarded opposing-heading target is shoved outward in world coordinates', () => {
    const runSnap = (setupTarget, yawOff = 0) => {
      const { track, race } = makeFixture(2, 5);
      const [k0, k1] = race.karts;
      placeKart(track, k0, 160, 0, 30, 0);
      placeKart(track, k1, 160, 2.2, 30, yawOff);
      k0.held = 'towel'; k0.heldN = 1;
      if (setupTarget) setupTarget(k1);
      useItem(race, track, k0, false);
      const ofx = Math.sin(k1.yaw), ofz = Math.cos(k1.yaw), orx = -ofz, orz = ofx;
      const vx = ofx * k1.vf + orx * k1.vl, vz = ofz * k1.vf + orz * k1.vl;
      const dx = k1.x - k0.x, dz = k1.z - k0.z;
      const outwardDot = vx * dx + vz * dz;
      return {
        gal: k1.water.gal, state: k1.state, shield: k1.shield,
        vf: +k1.vf.toFixed(4), vl: +k1.vl.toFixed(4), outwardDot: +outwardDot.toFixed(4),
        k1Ev: k1.events.map((e) => e.type), k0Scored: k0.events.filter((e) => e.type === 'scored').length,
      };
    };

    const guard = runSnap((k) => { k.shield = 2; k.held = 'loofah'; k.heldN = 2; });
    assert.deepEqual([guard.gal, guard.shield, guard.vf, guard.vl, guard.k0Scored], [30, 1, 0, 0, 0], 'Loofah blocks Towel melee with zero shove/credit');
    assert.deepEqual(guard.k1Ev, ['blocked']);

    const bub = runSnap((k) => { k.bubbleT = 1.5; });
    assert.deepEqual([bub.gal, bub.vf, bub.vl, bub.k0Scored], [30, 0, 0, 0], 'Bubble rejects Towel melee with zero shove/credit');

    const imm = runSnap((k) => { k.hitImmune = 0.8; });
    assert.deepEqual([imm.gal, imm.vf, imm.vl, imm.k0Scored], [30, 0, 0, 0], 'hitImmune rejects Towel melee with zero shove/credit');

    const sameHeading = runSnap(null, 0);
    const oppHeading = runSnap(null, Math.PI);
    const sideHeading = runSnap(null, Math.PI / 2);
    for (const [label, r] of [['same', sameHeading], ['opposite', oppHeading], ['sideways', sideHeading]]) {
      assert.equal(r.gal, 28, `${label}: unguarded Towel takes 2 gal`);
      assert.equal(r.state, 'circle', `${label}: unguarded Towel enters circle`);
      assert.equal(r.k0Scored, 1, `${label}: attacker gets scored credit`);
      assert.ok(r.outwardDot > 10, `${label}: world-space shove pushes strictly outward (dot=${r.outwardDot})`);
    }
  });

  it('CD-WF4-13 multi-source Blaster aggregation: emits one onset per continuous episode regardless of missing second sprayer order', () => {
    for (const order of ['hit-then-miss', 'miss-then-hit']) {
      const { track, race } = makeFixture(3, 9);
      const [target, sA, sB] = race.karts;
      const hitter = order === 'hit-then-miss' ? sA : sB;
      const misser = order === 'hit-then-miss' ? sB : sA;
      placeKart(track, hitter, 120, 0, 30);
      placeKart(track, target, 128, 0, 30);
      placeKart(track, misser, 200, 0, 30);
      hitter.sprayT = 1.0; misser.sprayT = 1.0;

      let onsets = 0;
      for (let t = 0; t < 10; t++) {
        target.events.length = 0;
        stepItems(race, track, [{}, {}, {}], DT);
        onsets += target.events.filter((e) => e.type === 'sprayed').length;
      }
      assert.equal(onsets, 1, `${order}: exactly 1 sprayed onset across 10 continuous ticks with missing second sprayer`);
      assert.equal(target._sprayHit, true);

      // Expire both streams -> resets _sprayed -> fresh episode gets 1 new onset
      hitter.sprayT = 0; misser.sprayT = 0;
      target.events.length = 0;
      stepItems(race, track, [{}, {}, {}], DT);
      assert.equal(target._sprayed, false);
      assert.equal(target._sprayHit, false);

      hitter.sprayT = 0.5;
      target.events.length = 0;
      stepItems(race, track, [{}, {}, {}], DT);
      assert.equal(target.events.filter((e) => e.type === 'sprayed').length, 1, `${order}: new episode fires one fresh onset`);
    }
  });

  it('fx-contact-outcome & tub-pose-single-impact: unguarded slick/soap gives one spill group (6 drops + 4 chips), Loofah block gives local guard chips only (0 drops), immune/Bubble gives zero births', () => {
    const runFxCase = (mode, reduced) => {
      const { track, race } = makeFixture(2, 14);
      const [me, rv] = race.karts;
      placeKart(track, me, 140, 0, 30);
      placeKart(track, rv, 220, 0, 30);
      if (mode === 'guard') { me.shield = 3; me.held = 'loofah'; me.heldN = 3; }
      else if (mode === 'immune') me.hitImmune = 1.0;
      else if (mode === 'bubble') me.bubbleT = 2.0;
      race.items.live.push({ id: 501, type: 'slick', owner: rv.id, x: me.x, y: me.y, z: me.z, s: me.s, t: 1, ttl: 20, arm: 0, armed: true, liveT: 1 });
      const fx = new Fx(THREE, new THREE.Scene());
      stepItems(race, track, [{}, {}], DT);
      const evs = me.events.map((e) => ({ k: me, e }));
      fx.update(race, track, 0, 1.0, reduced, evs, null);
      const counts = countFxKinds(fx);
      const litSub = fx.stats.litSubmitted;
      fx.dispose();
      return {
        gal: me.water.gal, yawRate: me.yawRate, shield: me.shield, heldN: me.heldN,
        events: me.events.map((e) => e.type + (e.blocked ? ':blocked' : '')),
        scored: rv.events.filter((e) => e.type === 'scored').length,
        counts, litSub,
      };
    };

    const bare = runFxCase('bare', false);
    assert.equal(bare.gal, 26.5, 'bare slick spends 3.5 gal');
    assert.equal(bare.yawRate, 4, 'bare slick spins +4');
    assert.equal(bare.scored, 1, 'bare slick credits attacker');
    assert.equal(bare.counts.kinds[FX_KIND.drop], 6, 'single deduplicated spill group: 6 drops');
    assert.equal(bare.counts.kinds[FX_KIND.chip], 4, 'single deduplicated spill group: 4 chips');

    const guardNorm = runFxCase('guard', false);
    assert.deepEqual([guardNorm.gal, guardNorm.yawRate, guardNorm.shield, guardNorm.heldN, guardNorm.scored], [30, 0, 2, 2, 0]);
    assert.equal(guardNorm.counts.kinds[FX_KIND.drop] || 0, 0, 'blocked contact emits zero water drops');
    assert.equal(guardNorm.counts.kinds[FX_KIND.chip], 4, 'blocked contact emits 4 local guard-break chips');
    assert.equal(guardNorm.litSub, 2, 'remaining 2 guard layers packed in single fx-lit draw');

    const guardRed = runFxCase('guard', true);
    assert.equal(guardRed.counts.liveLife, 0, 'Reduced Motion blocked accent uses life=0 (fxCount=0)');
    assert.equal(guardRed.counts.kinds[FX_KIND.drop] || 0, 0, 'Reduced Motion blocked emits zero drops');
    assert.equal(guardRed.counts.kinds[FX_KIND.chip], 4, 'Reduced Motion blocked retains 4 static guard chips');

    for (const m of ['immune', 'bubble']) {
      const r = runFxCase(m, false);
      assert.deepEqual([r.gal, r.yawRate, r.scored, r.counts.liveLife], [30, 0, 0, 0], `${m}: zero loss, zero spin, zero credit, zero particles`);
    }
  });
});
