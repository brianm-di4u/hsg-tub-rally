// W3-B03 (W4-S3-02): Node verification for fx-slick-grade-arming:
// 1) Rear drops at Goat Rock s=352.00176 & 876.00438 and Park s=412 & 352 sit on road height across full 2.0 m footprint.
// 2) Pending (dashed, ticks 0..17) vs armed (solid notched 2.0 m + 6-lobed inner splash, tick 18+) differ without color.
// 3) Unprotected center passes at 1.95 m hit only once armed (exact tick 18) and 2.05 m passes always miss.
// 4) Forward bombArc landing on level road resets liveT=0 with arm=0 (no added grace) and 4-tick cubic inner settle.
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
const { useItem, stepItems, SLICK_R, SLICK_ARM } = await import('../src/js/sim/items.js');
const { Fx, slickEase } = await import('../src/js/gfx/fx.js');

const loadTrack = (name) => new Track(JSON.parse(fs.readFileSync(new URL(`../data/tracks/${name}.json`, import.meta.url), 'utf8')));

function makeTestRace(track, seed = 7) {
  const race = makeRace(track, { count: 2, laps: 1, classId: 'soak', player: 'engine-six', rivals: ['lather-linen'], seed });
  race.phase = 'race';
  race.time = 5;
  race.items.bubbles.length = 0;
  race.items.tickets.length = 0;
  race.items.judges.length = 0;
  race.items.live.length = 0;
  race.drivers = race.karts.map(() => null);
  return race;
}

function placeKart(track, k, s, d = 0) {
  const c = track.at(s), p = track.point(s, d);
  k.s = s; k.d = d; k.x = p.x; k.z = p.z; k.y = p.y;
  k.yaw = Math.atan2(c.tx, c.tz);
  k.vf = 0; k.vl = 0; k.yawRate = 0; k.state = 'run';
  k.bubbleT = 0; k.hitImmune = 0; k.shield = 0; k.events = [];
  k.water.gal = 30;
}

function measureSlickMesh(fx, track, slick) {
  const geo = fx.slickMesh.geometry;
  const count = geo.drawRange.count;
  const pos = geo.attributes.position.array;
  const col = geo.attributes.color.array;
  let maxErr = 0, minRel = Infinity, maxRel = -Infinity, maxRad = 0, midVerts = 0;
  for (let i = 0; i < count; i++) {
    const vx = pos[i * 3], vy = pos[i * 3 + 1], vz = pos[i * 3 + 2];
    const roadH = track.heightOnly(vx, vz, slick.s, 8);
    const rel = vy - roadH;
    const err = Math.abs(rel - 0.048);
    if (err > maxErr) maxErr = err;
    if (rel < minRel) minRel = rel;
    if (rel > maxRel) maxRel = rel;
    const rad = Math.hypot(vx - slick.x, vz - slick.z);
    if (rad > maxRad) maxRad = rad;
    const yL = 0.2126 * col[i * 3] + 0.7152 * col[i * 3 + 1] + 0.0722 * col[i * 3 + 2];
    if (yL >= 0.15 && yL <= 0.85) midVerts++;
  }
  return { count, maxErr, minRel, maxRel, maxRad, midVerts };
}

describe('W3-B03 (W4-S3-02) fx-slick-grade-arming', () => {
  it('grounds rear-drop slicks across full 2.0 m footprint on steep Goat Rock & Park Avenue grades', () => {
    const cases = [
      ['goat-rock-gulpha', 352.00176],
      ['goat-rock-gulpha', 876.00438],
      ['park-avenue', 412],
      ['park-avenue', 352],
    ];
    for (const [trackId, s] of cases) {
      const track = loadTrack(trackId);
      const race = makeTestRace(track, 7);
      const dropper = race.karts[0];
      placeKart(track, dropper, s, 0);
      dropper.held = 'bomb'; dropper.heldN = 1;
      useItem(race, track, dropper, true);
      const slick = race.items.live.find((o) => o.type === 'slick');
      assert.ok(slick, `${trackId} s=${s}: rear drop spawns slick`);

      // Verify drop height uses exact surface at (x, z), not dropper tub height k.y
      const sf = track.surface(slick.x, slick.z, dropper.s);
      assert.ok(Math.abs(slick.y - sf.h) < 1e-4, `${trackId} s=${s}: slick.y (${slick.y.toFixed(4)}) matches road sf.h (${sf.h.toFixed(4)}), not tub y (${dropper.y.toFixed(4)})`);
      assert.equal(slick.armed, false, `${trackId} s=${s}: rear drop starts pending`);
      assert.equal(slick.arm, SLICK_ARM);

      const fx = new Fx(THREE, new THREE.Scene());
      // Pending render check (normal & Reduced Motion)
      for (const reduced of [false, true]) {
        fx.update(race, track, 0, 1.0, reduced, [], null);
        const pm = measureSlickMesh(fx, track, slick);
        assert.equal(fx.slickMesh.visible, true);
        assert.equal(pm.count, 324, `${trackId} s=${s} pending (reduced=${reduced}): dashed ring + center mark = 324 verts`);
        assert.equal(pm.midVerts, 0, `${trackId} s=${s} pending: zero purple inner splash`);
        assert.ok(pm.minRel > 0.035 && pm.maxRel < 0.062 && pm.maxErr <= 0.008,
          `${trackId} s=${s} pending: every vertex conforms to road (minRel=${pm.minRel.toFixed(4)}, maxRel=${pm.maxRel.toFixed(4)}, maxErr=${pm.maxErr.toFixed(4)})`);
        assert.ok(Math.abs(pm.maxRad - SLICK_R) < 1e-3, `${trackId} s=${s} pending: outer dashed edge sits at exact 2.0 m (${pm.maxRad.toFixed(4)})`);
      }

      // Advance 18 ticks to armed, then 4 ticks to settled
      placeKart(track, race.karts[1], track.wrapS(s + 40), 0);
      for (let t = 0; t < 22; t++) stepItems(race, track, [{}, {}], DT);
      assert.equal(slick.armed, true, `${trackId} s=${s}: armed after 18 ticks`);
      fx.update(race, track, 0, 1.5, true, [], null);
      const am = measureSlickMesh(fx, track, slick);
      assert.equal(am.count, 972, `${trackId} s=${s} armed: solid notched perimeter + 6-lobed splash = 972 verts`);
      assert.ok(am.midVerts > 100, `${trackId} s=${s} armed: inner splash populated without relying on hue`);
      assert.ok(am.minRel > 0.035 && am.maxRel < 0.062 && am.maxErr <= 0.008,
        `${trackId} s=${s} armed: every vertex conforms to road (minRel=${am.minRel.toFixed(4)}, maxRel=${am.maxRel.toFixed(4)}, maxErr=${am.maxErr.toFixed(4)})`);
      assert.ok(Math.abs(am.maxRad - SLICK_R) < 1e-3, `${trackId} s=${s} armed: outer notched edge sits at exact 2.0 m (${am.maxRad.toFixed(4)})`);
      fx.dispose();
    }
  });

  it('arms rear drops on exact tick 18, hits unprotected 1.95 m only once armed, and always misses 2.05 m', () => {
    const track = loadTrack('bathhouse-row');
    const runProbe = (offsetM, passTick) => {
      const race = makeTestRace(track, 11);
      placeKart(track, race.karts[0], 200, 0);
      placeKart(track, race.karts[1], 240, 0);
      race.karts[0].held = 'bomb'; race.karts[0].heldN = 1;
      useItem(race, track, race.karts[0], true);
      const slick = race.items.live.find((o) => o.type === 'slick');
      placeKart(track, race.karts[0], 260, 0);

      for (let tick = 1; tick <= passTick; tick++) {
        if (tick === passTick) {
          race.karts[1].x = slick.x + offsetM;
          race.karts[1].z = slick.z;
          race.karts[1].y = slick.y;
        }
        stepItems(race, track, [{}, {}], DT);
      }
      return {
        slickAlive: !slick.dead,
        arm: slick.arm,
        armed: slick.armed,
        liveT: slick.liveT,
        gal: race.karts[1].water.gal,
        yawRate: race.karts[1].yawRate,
        hits: race.karts[1].events.filter((e) => e.type === 'hit').length,
      };
    };

    // Tick 17 (last pending step): 1.95 m passes cleanly without hit
    const p17 = runProbe(1.95, 17);
    assert.equal(p17.armed, false, 'tick 17 is still pending');
    assert.ok(p17.arm > 0, `tick 17 arm > 0 (${p17.arm})`);
    assert.equal(p17.slickAlive, true);
    assert.equal(p17.gal, 30, 'pending slick at 1.95 m spends zero water');
    assert.equal(p17.yawRate, 0, 'pending slick adds zero yaw');
    assert.equal(p17.hits, 0);

    // Tick 18 (first armed step): 1.95 m hits immediately (no 19th-tick float residual!)
    const a18in = runProbe(1.95, 18);
    assert.equal(a18in.armed, true, 'tick 18 is armed');
    assert.equal(a18in.arm, 0, 'tick 18 arm is exact 0');
    assert.equal(a18in.liveT, 0, 'tick 18 starts liveT at 0 for cubic settle');
    assert.equal(a18in.slickAlive, false, 'armed slick consumed by 1.95 m pass');
    assert.equal(a18in.gal, 26.5, 'armed slick spends exact 3.5 gal at unit multiplier');
    assert.equal(a18in.yawRate, 4, 'armed slick adds +4 yawRate');
    assert.equal(a18in.hits, 1);

    // Tick 18 and tick 22: 2.05 m misses cleanly
    for (const tk of [18, 22]) {
      const out = runProbe(2.05, tk);
      assert.equal(out.armed, true);
      assert.equal(out.slickAlive, true, `2.05 m pass at tick ${tk} misses slick`);
      assert.equal(out.gal, 30, `2.05 m pass at tick ${tk} loses zero water`);
      assert.equal(out.yawRate, 0);
      assert.equal(out.hits, 0);
    }

    // Verify 4-tick cubic inner-lip settle curve & Reduced Motion instant settle
    assert.equal(slickEase(0, false, false), 0);
    assert.equal(slickEase(0, true, false), 0);
    assert.ok(Math.abs(slickEase(1 / 60, true, false) - (1 - (3 / 4) ** 3)) < 1e-6);
    assert.ok(Math.abs(slickEase(2 / 60, true, false) - (1 - (2 / 4) ** 3)) < 1e-6);
    assert.ok(Math.abs(slickEase(3 / 60, true, false) - (1 - (1 / 4) ** 3)) < 1e-6);
    assert.equal(slickEase(4 / 60, true, false), 1);
    assert.equal(slickEase(0, true, true), 1, 'Reduced Motion snaps armed inner splash immediately');
    assert.equal(slickEase(0, false, true), 0, 'Reduced Motion keeps pending distinct from armed');
  });

  it('starts a fresh 4-tick cubic accent with zero added grace on forward bombArc landing', () => {
    const track = loadTrack('bathhouse-row');
    const race = makeTestRace(track, 19);
    placeKart(track, race.karts[0], 200, 0);
    placeKart(track, race.karts[1], 320, 0);
    race.karts[0].held = 'bomb'; race.karts[0].heldN = 1;
    useItem(race, track, race.karts[0], false);
    const obj = race.items.live[0];
    assert.equal(obj.type, 'bombArc');

    let landTick = -1;
    for (let t = 1; t <= 120; t++) {
      stepItems(race, track, [{}, {}], DT);
      if (obj.type === 'slick') { landTick = t; break; }
    }
    assert.ok(landTick > 5, `bombArc flew before landing (landTick=${landTick})`);
    assert.equal(obj.arm, 0, 'forward landing adds zero arming grace');
    assert.equal(obj.armed, true, 'forward landing is immediately armed');
    assert.equal(obj.liveT, 0, 'forward landing resets liveT=0 despite non-zero flight time o.t');
    assert.ok(obj.t > 0.2, `flight time o.t=${obj.t.toFixed(3)} did not skip landing accent`);
    assert.equal(slickEase(obj.liveT, obj.armed, false), 0, 'forward landing starts cubic ease at 0');

    // Outer 2.05 m misses on next tick; inner 1.95 m hits immediately on next tick (zero grace!)
    race.karts[1].x = obj.x + 2.05; race.karts[1].z = obj.z; race.karts[1].y = obj.y;
    stepItems(race, track, [{}, {}], DT);
    assert.equal(obj.dead, undefined, '2.05 m misses forward-landed slick');
    assert.ok(Math.abs(obj.liveT - DT) < 1e-6, 'liveT advances to 1/60 after first armed tick');
    assert.equal(race.karts[1].water.gal, 30);

    race.karts[1].x = obj.x + 1.95; race.karts[1].z = obj.z; race.karts[1].y = obj.y;
    stepItems(race, track, [{}, {}], DT);
    assert.equal(obj.dead, true, '1.95 m hits forward-landed slick with zero added grace');
    assert.equal(race.karts[1].water.gal, 26.5);
    assert.equal(race.karts[1].yawRate, 4);
  });
});
