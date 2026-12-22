// W2-B05 (W3-P-N03): Node unit tests for Fx dynamic lit/transparent batching, frustum culling, priority bounding, transform reuse, and clean clear().
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { useItem } from '../src/js/sim/items.js';
import { fumble } from '../src/js/sim/kart.js';

// Load real vendored Three.js + minimal 2D canvas stub so Fx runs verbatim in Node.
function setupEnv() {
  const ctx2d = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
    fillRect() {}, strokeRect() {}, clearRect() {}, beginPath() {}, closePath() {},
    arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
    createRadialGradient() { return { addColorStop() {} }; },
    createLinearGradient() { return { addColorStop() {} }; },
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    drawImage() {}, fillText() {},
    getImageData() { return { data: new Uint8ClampedArray(16) }; },
    putImageData() {},
  };
  globalThis.window = globalThis;
  globalThis.document = {
    createElement() { return { width: 64, height: 64, getContext: () => ctx2d }; },
  };
  if (!globalThis.THREE) {
    const src = fs.readFileSync(new URL('../vendor/three-r186.min.js', import.meta.url), 'utf8');
    vm.runInThisContext(src, { filename: 'three-r186.min.js' });
  }
  return globalThis.THREE;
}

const THREE = setupEnv();
const { Fx } = await import('../src/js/gfx/fx.js');

function loadRow() {
  return new Track(JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8')));
}

describe('W2-B05 (W3-P-N03) Fx batched dynamic lit & transparent items', () => {
  it('guard_and_throw_draw_ceiling: 3-layer guard, flung loofah, block, camera culling, priority cap, dirty reuse, and clear()', () => {
    const track = loadRow();
    const race = makeRace(track, { laps: 3, classId: 'soak', player: 'trail-shredders', count: 8, seed: 6 });
    for (let i = 0; i < 200; i++) stepRace(race, track, [], DT);
    const me = race.karts[race.player];

    const scene = new THREE.Scene();
    const fx = new Fx(THREE, scene);
    fx.setRace(race, track);

    const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 350);
    const fwdX = Math.sin(me.yaw), fwdZ = Math.cos(me.yaw);
    const aimAhead = () => {
      cam.position.set(me.x - fwdX * 7, me.y + 3.4, me.z - fwdZ * 7);
      cam.lookAt(me.x + fwdX * 8, me.y + 0.9, me.z + fwdZ * 8);
      cam.updateMatrixWorld(true);
    };
    aimAhead();

    const childCountClean = fx.group.children.length;
    fx.update(race, track, 0, 1.0, false, [], cam);
    assert.equal(fx.litMesh.visible, false, 'clean start has 0 lit effect draws');
    assert.equal(fx.slickMesh.visible, false, 'clean start has 0 slick draws');
    assert.equal(fx.globeMesh.visible, false, 'clean start has 0 globe draws');
    assert.equal(fx.stats.litSubmitted, 0);

    // 1. Activate 3-layer Loofah Shield -> single fx-lit draw covering all 3 layers, 0 new scene children
    me.held = 'loofah';
    useItem(race, track, me, false);
    assert.equal(me.shield, 3);
    assert.equal(me.heldN, 3);
    fx.update(race, track, 0, 1.0, false, [], cam);
    assert.equal(fx.group.children.length, childCountClean, 'activating guard adds zero separate scene meshes');
    assert.equal(fx.litMesh.visible, true, 'fx-lit becomes visible');
    assert.equal(fx.litMesh.frustumCulled, true, 'fx-lit enables frustum culling');
    assert.equal(fx.stats.litSubmitted, 3, 'all 3 guard layers packed into fx-lit');
    assert.equal(fx.litMesh.geometry.drawRange.count, 3 * fx.litTpl.loofah.n);

    // Held frame dirty check: identical pose skips vertex buffer re-upload
    const verBefore = fx.litMesh.geometry.attributes.position.version;
    fx.update(race, track, 0, 1.0, false, [], cam);
    assert.equal(fx.litMesh.geometry.attributes.position.version, verBefore, 'unchanged held pose skips redundant GPU upload');

    // 2. Fling 1 loofah -> 2 orbiting + 1 flung = 3 pieces still inside the same single fx-lit draw
    useItem(race, track, me, false);
    assert.equal(me.shield, 2);
    assert.equal(me.heldN, 2);
    assert.equal(race.items.live.filter((o) => o.loofah).length, 1);
    fx.update(race, track, 0, 1.05, false, [], cam);
    assert.equal(fx.group.children.length, childCountClean, 'flinging loofah adds zero separate scene meshes');
    assert.equal(fx.stats.litSubmitted, 3, '2 guard + 1 flung loofah share single fx-lit batch');

    // 3. Block 1 hit -> shield drops 2->1, zero crew gear lost
    const didFumble = fumble(me, race.rng.items, 4);
    assert.equal(didFumble, false, 'loofah shield absorbs hit');
    assert.equal(me.shield, 1);
    assert.equal(me.heldN, 1);
    assert.deepEqual(Object.values(me.items), [true, true, true, true], 'crew gear stays intact');
    fx.update(race, track, 0, 1.1, false, [], cam);
    assert.equal(fx.stats.litSubmitted, 2, '1 guard + 1 flung loofah submitted after block');

    // 4. Turn camera 180° away from player & projectiles -> 0 submissions, fx-lit hidden
    cam.position.set(me.x - fwdX * 12, me.y + 3.4, me.z - fwdZ * 12);
    cam.lookAt(me.x - fwdX * 40, me.y + 1.0, me.z - fwdZ * 40);
    cam.updateMatrixWorld(true);
    fx.update(race, track, 0, 1.1, false, [], cam);
    assert.equal(fx.stats.litSubmitted, 0, 'off-camera guard and flung loofah submit 0 items');
    assert.equal(fx.litMesh.visible, false, 'fx-lit hides when all pieces leave camera');

    // Turn back toward player -> immediately visible again (no threat disappears on camera entry)
    aimAhead();
    fx.update(race, track, 0, 1.1, false, [], cam);
    assert.equal(fx.stats.litSubmitted, 2, 'pieces reappear immediately on camera re-entry');
    assert.equal(fx.litMesh.visible, true);

    // 5. Simultaneous multi-kind stress + overflow cap: near hero & incoming threat prioritized over distant clutter
    for (let i = 0; i < race.karts.length; i++) {
      race.karts[i].shield = 3;
      race.karts[i].bubbleT = 2.0;
    }
    // Inject 70 distant soaps ahead inside frustum plus 1 imminent duck targeting hero
    for (let i = 0; i < 70; i++) {
      const p = track.point(me.s + 60 + i * 2, 0);
      race.items.live.push({ id: 1000 + i, type: 'soap', owner: 1, x: p.x, y: p.y + 0.3, z: p.z, vx: 0, vz: 10, s: me.s + 60, ttl: 5, t: 0.1 });
    }
    race.items.live.push({ id: 9999, type: 'duck', owner: 2, target: me.id, x: me.x + fwdX * 4, y: me.y + 0.4, z: me.z + fwdZ * 4, s: me.s + 4, d: me.d, v: 30, ttl: 5, t: 0.2 });
    race.items.live.push({ id: 9998, type: 'slick', owner: 3, x: me.x + fwdX * 6, y: me.y, z: me.z + fwdZ * 6, s: me.s + 6, ttl: 10, t: 0.5 });

    fx.update(race, track, 0, 1.2, false, [], cam);
    assert.equal(fx.group.children.length, childCountClean, 'stress storm adds zero extra meshes');
    assert.ok(fx.stats.litSubmitted <= 64, `lit batch bounded <= 64 (got ${fx.stats.litSubmitted})`);
    assert.ok(fx.stats.litSubmitted > 0 && fx.litMesh.visible, 'lit batch stays active under stress');
    assert.equal(fx.slickMesh.visible, true, 'slick InstancedMesh active');
    assert.equal(fx.slickMesh.count, 1, '1 visible slick in InstancedMesh');
    assert.equal(fx.globeMesh.visible, true, 'globe InstancedMesh active');
    assert.ok(fx.globeMesh.count >= 1 && fx.globeMesh.count <= 12, 'globe InstancedMesh bounded');
    // Verify hero's imminent duck was NOT dropped by the cap (its vertex color yellow #F5D547 is present in litMesh)
    const duckPool = fx.pool.duck.filter((m) => m.visible);
    assert.equal(duckPool.length, 1);
    assert.equal(duckPool[0].culled, false, 'imminent incoming duck is not culled');

    // 6. clear() resets every batch and pool descriptor cleanly
    fx.clear();
    assert.equal(fx.litMesh.visible, false);
    assert.equal(fx.litMesh.geometry.drawRange.count, 0);
    assert.equal(fx.slickMesh.visible, false);
    assert.equal(fx.slickMesh.count, 0);
    assert.equal(fx.globeMesh.visible, false);
    assert.equal(fx.globeMesh.count, 0);
    assert.equal(fx.points.visible, false);
    assert.equal((fx.pool.loofah || []).filter((m) => m.visible).length, 0, 'pool cleared on clear()');
  });
});
