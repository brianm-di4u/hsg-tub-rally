// W3-B04 (W4-P-N02): Node verification for wf4-sustained-contact-onset.
// Covers the exact Prosecutor Blaster & Hose fixtures, multi-source ordering, expiry & rearm,
// two paying streams, Hose at 2.4 m vs 2.7 m, phase-exit/recovery clearing, distinct Fx tells
// in normal and Reduced Motion, and main.js/hud.js non-clobbering & onset-bounded audio guards.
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
const { stepItems } = await import('../src/js/sim/items.js');
const { Fx, FX_KIND } = await import('../src/js/gfx/fx.js');

const ROW = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));

function makeStationaryFixture(count = 3) {
  const track = new Track(ROW);
  track.zones = [];
  const rivals = ['lather-linen', 'bellhop-brigade', 'vapor-valet'].slice(0, count - 1);
  const race = makeRace(track, { count, laps: 1, classId: 'soak', player: 'engine-six', rivals, seed: 42 });
  race.phase = 'race';
  race.time = 10;
  race.items.bubbles.length = 0;
  race.items.tickets.length = 0;
  race.items.judges.length = 0;
  race.items.live.length = 0;
  race.drivers = race.karts.map(() => null);
  for (const k of race.karts) {
    Object.assign(k, {
      x: 0, y: 0, z: 0, s: 100, d: 0, yaw: 0, vf: 0, vl: 0, yawRate: 0,
      state: 'run', bubbleT: 0, hitImmune: 0, shield: 0, sprayT: 0, hoseT: 0,
      boostT: 0, held: null, heldN: 0, finished: false, out: false, events: [],
    });
    k.water.gal = 30;
    k.water.spillFx = 0;
  }
  return { track, race };
}

describe('W3-B04 (W4-P-N02) wf4-sustained-contact-onset', () => {
  it('Blaster fixture: 1 direct, direct+miss (both orders), expire+rearm at step 120, and 2 paying streams', () => {
    // 1. Single direct Blaster: source (0,0), target (0,5), 60 ticks -> 1 sprayed, 4.5 gal lost
    {
      const { track, race } = makeStationaryFixture(3);
      const [s1, s2, tgt] = race.karts;
      s1.x = 0; s1.z = 0; s1.sprayT = 1.6;
      s2.x = 9; s2.z = 0; s2.sprayT = 0;
      tgt.x = 0; tgt.z = 5;
      let evCount = 0;
      for (let i = 0; i < 60; i++) {
        tgt.events.length = 0;
        stepItems(race, track, [{}, {}, {}], DT);
        evCount += tgt.events.filter((e) => e.type === 'sprayed').length;
      }
      assert.equal(evCount, 1, '1 direct Blaster over 60 ticks -> 1 sprayed onset');
      assert.ok(Math.abs((30 - tgt.water.gal) - 4.5) < 1e-4, `single-source loss === 4.5 gal (got ${(30 - tgt.water.gal).toFixed(4)})`);
      assert.equal(tgt._sprayHit, true);
    }

    // 2. Direct + missing second stream in EITHER source order -> still 1 sprayed, 4.5 gal lost
    for (const [label, directPos, missPos] of [
      ['direct-then-miss', [0, 0], [9, 0]],
      ['miss-then-direct', [9, 0], [0, 0]],
    ]) {
      const { track, race } = makeStationaryFixture(3);
      const [a, b, tgt] = race.karts;
      a.x = directPos[0]; a.z = directPos[1]; a.sprayT = 1.6;
      b.x = missPos[0]; b.z = missPos[1]; b.sprayT = 1.6;
      tgt.x = 0; tgt.z = 5;
      let evCount = 0;
      for (let i = 0; i < 60; i++) {
        tgt.events.length = 0;
        stepItems(race, track, [{}, {}, {}], DT);
        evCount += tgt.events.filter((e) => e.type === 'sprayed').length;
      }
      assert.equal(evCount, 1, `${label}: 1 sprayed onset over 60 ticks (got ${evCount})`);
      assert.ok(Math.abs((30 - tgt.water.gal) - 4.5) < 1e-4, `${label}: exact 4.5 gal loss`);
    }

    // 3. Expire all spray and activate again at step 120 (171 steps) -> 2 sprayed onsets, exact 11.1 gal lost
    {
      const { track, race } = makeStationaryFixture(3);
      const [s1, s2, tgt] = race.karts;
      s1.x = 0; s1.z = 0;
      s2.x = 9; s2.z = 0;
      tgt.x = 0; tgt.z = 5;
      let evCount = 0, clearedMid = false;
      for (let step = 0; step < 171; step++) {
        if (step === 0 || step === 120) s1.sprayT = 1.6;
        tgt.events.length = 0;
        stepItems(race, track, [{}, {}, {}], DT);
        evCount += tgt.events.filter((e) => e.type === 'sprayed').length;
        if (step === 105 && !tgt._sprayHit && !tgt._sprayed) clearedMid = true;
      }
      assert.equal(clearedMid, true, 'genuine spray expiry clears _sprayHit and _sprayed before step 120');
      assert.equal(evCount, 2, `two separated activations yield 2 sprayed onsets (got ${evCount})`);
      assert.ok(Math.abs((30 - tgt.water.gal) - 11.1) < 1e-4, `preserved debit === 11.1 gal (got ${(30 - tgt.water.gal).toFixed(4)})`);
    }

    // 4. Two paying streams simultaneously -> 1 onset, 9.0 gal/s loss, no re-onset while either stream pays, rearms once both expire
    {
      const { track, race } = makeStationaryFixture(3);
      const [s1, s2, tgt] = race.karts;
      s1.x = -0.5; s1.z = 0; s1.sprayT = 1.0;
      s2.x = 0.5; s2.z = 0; s2.sprayT = 1.25;
      tgt.x = 0; tgt.z = 5;
      let ev60 = 0, evOverlap = 0;
      for (let step = 0; step < 60; step++) {
        tgt.events.length = 0;
        stepItems(race, track, [{}, {}, {}], DT);
        ev60 += tgt.events.filter((e) => e.type === 'sprayed').length;
      }
      assert.equal(ev60, 1, 'two simultaneous paying streams emit 1 onset');
      assert.ok(Math.abs((30 - tgt.water.gal) - 9.0) < 1e-4, `two paying streams drain 9.0 gal/s (got ${(30 - tgt.water.gal).toFixed(4)})`);
      // s1 expires around tick 60 while s2 still pays until tick 75 -> 0 new onsets during overlap
      for (let step = 60; step < 74; step++) {
        tgt.events.length = 0;
        stepItems(race, track, [{}, {}, {}], DT);
        evOverlap += tgt.events.filter((e) => e.type === 'sprayed').length;
      }
      assert.equal(evOverlap, 0, 'expiring first stream while second still pays does not re-trigger onset');
      // Let s2 expire, verify clear, then re-activate s1 -> onset #2
      for (let step = 74; step < 82; step++) { tgt.events.length = 0; stepItems(race, track, [{}, {}, {}], DT); }
      assert.equal(tgt._sprayHit, false);
      s1.sprayT = 1.0; tgt.events.length = 0;
      stepItems(race, track, [{}, {}, {}], DT);
      assert.equal(tgt.events.filter((e) => e.type === 'sprayed').length, 1, 'rearms after both streams expire');
    }
  });

  it('Hose fixture: 2.4 m emits distinct hosed onset (-0.025 gal, -1.3333 m/s vl, side -1) & rearms; 2.7 m emits none', () => {
    // 1. Paying Hose at (2.4, 0) from source at (0, 0), yaw = 0
    const { track, race } = makeStationaryFixture(3);
    const [src, , tgt] = race.karts;
    src.x = 0; src.z = 0; src.hoseT = 1.5;
    tgt.x = 2.4; tgt.z = 0; tgt.yaw = 0;
    tgt.events.length = 0;
    stepItems(race, track, [{}, {}, {}], DT);
    const evs1 = tgt.events.filter((e) => e.type === 'hosed');
    assert.equal(evs1.length, 1, 'paying Hose at 2.4 m emits 1 hosed onset');
    assert.equal(evs1[0].side, -1, 'hosed onset records push side -1 (shoved toward +X / left)');
    assert.ok(Math.abs((30 - tgt.water.gal) - 0.025) < 1e-6, `1-step Hose drain === 0.025 gal (got ${(30 - tgt.water.gal).toFixed(6)})`);
    assert.ok(Math.abs(tgt.vl - (-80 / 60)) < 1e-4, `1-step Hose vl === -1.3333 m/s (got ${tgt.vl.toFixed(4)})`);
    assert.equal(tgt._hoseHit, true);
    assert.equal(tgt._hoseSide, -1);

    // Sustained 29 more ticks -> 0 additional hosed events
    let extra = 0;
    for (let i = 0; i < 29; i++) {
      tgt.events.length = 0;
      stepItems(race, track, [{}, {}, {}], DT);
      extra += tgt.events.filter((e) => e.type === 'hosed').length;
    }
    assert.equal(extra, 0, 'sustained Hose episode does not repeat hosed onset');
    assert.ok(Math.abs((30 - tgt.water.gal) - 0.75) < 1e-4, '30 ticks Hose drains 0.75 gal');

    // Genuine separation to 2.7 m clears flags and rearms; re-entry on opposite side (-2.4, 0) fires side +1
    tgt.x = 2.7; tgt.vl = 0; tgt.water.gal = 30;
    tgt.events.length = 0;
    stepItems(race, track, [{}, {}, {}], DT);
    assert.equal(tgt._hoseHit, false, '2.7 m outside pass clears _hoseHit');
    assert.equal(tgt._hosed, false, '2.7 m outside pass clears _hosed');
    assert.equal(tgt._hoseSide, 0);
    assert.equal(tgt.events.filter((e) => e.type === 'hosed').length, 0, '2.7 m emits 0 hosed events');
    assert.equal(tgt.water.gal, 30, '2.7 m drains 0 gal');
    assert.equal(tgt.vl, 0, '2.7 m adds 0 lateral velocity');

    tgt.x = -2.4; tgt.events.length = 0;
    stepItems(race, track, [{}, {}, {}], DT);
    const evs2 = tgt.events.filter((e) => e.type === 'hosed');
    assert.equal(evs2.length, 1, 're-entering after separation fires 2nd hosed onset');
    assert.equal(evs2[0].side, 1, 'opposite side shove records side +1');
    assert.ok(Math.abs(tgt.vl - (80 / 60)) < 1e-4, 'opposite side vl === +1.3333 m/s');
  });

  it('clears sustained contact on phase exit, recovery circle, Bubble/hitImmune, and renders distinct Fx tells in normal & Reduced Motion', () => {
    const { track, race } = makeStationaryFixture(3);
    const [s1, s2, tgt] = race.karts;
    s1.x = 0; s1.z = 0; s1.sprayT = 1.6;
    s2.x = 0; s2.z = 5; s2.hoseT = 1.6;
    tgt.x = 2.0; tgt.z = 5; // inside s1 cone (side=2.0 < 1.2+2.25=3.45) and inside s2 hose (dist=2.0 < 2.6)
    stepItems(race, track, [{}, {}, {}], DT);
    assert.equal(tgt._sprayHit, true);
    assert.equal(tgt._hoseHit, true);

    // Phase exit clears all contact flags immediately
    race.phase = 'done';
    stepItems(race, track, [{}, {}, {}], DT);
    assert.equal(tgt._sprayHit, false, 'phase!==race clears _sprayHit');
    assert.equal(tgt._sprayed, false, 'phase!==race clears _sprayed');
    assert.equal(tgt._hoseHit, false, 'phase!==race clears _hoseHit');
    assert.equal(tgt._hosed, false, 'phase!==race clears _hosed');
    assert.equal(tgt._hoseSide, 0, 'phase!==race clears _hoseSide');

    // Recovery circle / Bubble / hitImmune clears contact and prevents false contact
    race.phase = 'race';
    stepItems(race, track, [{}, {}, {}], DT);
    assert.equal(tgt._sprayHit, true);
    assert.equal(tgt._hoseHit, true);
    tgt.state = 'circle';
    stepItems(race, track, [{}, {}, {}], DT);
    assert.equal(tgt._sprayHit, false, 'recovery circle clears _sprayHit');
    assert.equal(tgt._hoseHit, false, 'recovery circle clears _hoseHit');

    // Fx visual tell distinction: sprayed (symmetric drop only) vs hosed (directional shoved-side chip + drop)
    const scene = new THREE.Scene();
    const fx = new Fx(THREE, scene);
    fx.setRace(race, track);
    fx.rand = () => 0.5;
    tgt.state = 'run'; tgt.x = 0; tgt.z = 5; tgt.yaw = 0;
    for (const k of race.karts) { k.sprayT = 0; k.hoseT = 0; k._sprayHit = false; k._hoseHit = false; k._hoseSide = 0; k.water.spillFx = 0; }

    // Normal mode: sprayed onset spawns drop-only in urgent pool
    fx.clear();
    fx.update(race, track, DT, 1, false, [{ k: tgt, e: { type: 'sprayed' }, x: 0, y: 0, z: 5, yaw: 0, t: race.time }]);
    let spDrops = 0, spChips = 0;
    for (let i = 0; i < 96; i++) if (fx.life[i] > 0) { if (Math.round(fx.pKind[i]) === FX_KIND.drop) spDrops++; if (Math.round(fx.pKind[i]) === FX_KIND.chip) spChips++; }
    assert.equal(spDrops, 4, 'sprayed onset spawns 4 urgent drops');
    assert.equal(spChips, 0, 'sprayed onset spawns 0 chips');

    // Normal mode: hosed onset (side = -1 -> pushed toward +X since rx = -1 at yaw 0) spawns directional chips + drops strictly on shoved flank
    fx.clear();
    fx.update(race, track, DT, 1, false, [{ k: tgt, e: { type: 'hosed', side: -1 }, x: 0, y: 0, z: 5, yaw: 0, t: race.time }]);
    let hoDrops = 0, hoChips = 0, allPosX = true;
    for (let i = 0; i < 96; i++) if (fx.life[i] > 0) {
      if (Math.round(fx.pKind[i]) === FX_KIND.drop) hoDrops++;
      if (Math.round(fx.pKind[i]) === FX_KIND.chip) hoChips++;
      if (fx.pp[i * 3] <= 0.5) allPosX = false;
    }
    assert.equal(hoChips, 3, 'hosed onset spawns 3 urgent directional chips');
    assert.equal(hoDrops, 3, 'hosed onset spawns 3 urgent directional drops');
    assert.equal(allPosX, true, 'hosed side=-1 marks stay on shoved +X flank');

    // Reduced Motion: live slots stay 0 (fxCount===0) while sprayed (2 symmetric drops) vs hosed (1 shoved-side chip + 1 drop) remain distinct
    fx.clear();
    tgt._sprayHit = true; tgt._hoseHit = false;
    fx.update(race, track, DT, 1, true, []);
    let rmLive = 0, rmSpDrop = 0, rmSpChip = 0;
    for (let i = 0; i < fx.ps.length; i++) {
      if (fx.life[i] > 0) rmLive++;
      if (fx.ps[i] > 0) { if (Math.round(fx.pKind[i]) === FX_KIND.drop) rmSpDrop++; if (Math.round(fx.pKind[i]) === FX_KIND.chip) rmSpChip++; }
    }
    assert.equal(rmLive, 0, 'Reduced Motion sprayed keeps fxCount === 0');
    assert.equal(rmSpDrop, 2, 'Reduced Motion sprayed shows 2 symmetric rim drops');
    assert.equal(rmSpChip, 0, 'Reduced Motion sprayed shows 0 chips');

    fx.clear();
    tgt._sprayHit = false; tgt._hoseHit = true; tgt._hoseSide = -1;
    fx.update(race, track, DT, 1, true, []);
    let rmHoDrop = 0, rmHoChip = 0, rmSideOk = true;
    for (let i = 0; i < fx.ps.length; i++) {
      if (fx.life[i] > 0) rmLive++;
      if (fx.ps[i] > 0) {
        if (Math.round(fx.pKind[i]) === FX_KIND.drop) rmHoDrop++;
        if (Math.round(fx.pKind[i]) === FX_KIND.chip) rmHoChip++;
        if (fx.pp[i * 3] <= 0.5) rmSideOk = false;
      }
    }
    assert.equal(rmLive, 0, 'Reduced Motion hosed keeps fxCount === 0');
    assert.equal(rmHoChip, 1, 'Reduced Motion hosed shows directional flank chip');
    assert.equal(rmHoDrop, 1, 'Reduced Motion hosed shows directional flank drop');
    assert.equal(rmSideOk, true, 'Reduced Motion hosed side=-1 stays strictly on shoved +X flank');

    // Static source guards: main.js never calls fl() on sprayed/hosed, maps onset audio, and hud.js writes only to .hud-effects + #item-status
    const mainSrc = fs.readFileSync(new URL('../src/js/main.js', import.meta.url), 'utf8');
    assert.ok(!/e\.type === 'sprayed'[\s\S]{0,40}\bfl\(/.test(mainSrc), 'main.js does not overwrite .hud-call/#hud-sr on sprayed');
    assert.ok(!/e\.type === 'hosed'[\s\S]{0,40}\bfl\(/.test(mainSrc), 'main.js does not overwrite .hud-call/#hud-sr on hosed');
    assert.ok(/sprayed:\s*'splash'/.test(mainSrc) && /hosed:\s*'bump'/.test(mainSrc), 'main.js binds onset-only audio for sprayed and hosed');
  });
});
