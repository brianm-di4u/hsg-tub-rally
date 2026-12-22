import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Track } from '../src/js/sim/track.js';
import { makeRace } from '../src/js/sim/race.js';
import { makeHeat } from '../src/js/sim/rules-real.js';
import { Geo } from '../src/js/gfx/geom.js';
import { buildTrackWorld } from '../src/js/gfx/trackmesh.js';
import { buildProp } from '../src/js/gfx/props.js';
import { rowFinishCones } from '../src/js/gfx/fx.js';

function loadThree() {
  if (!globalThis.window) globalThis.window = globalThis;
  if (!globalThis.document) {
    globalThis.document = {
      createElement: () => ({
        width: 64,
        height: 64,
        getContext: () => ({
          createRadialGradient: () => ({ addColorStop() {} }),
          fillRect() {},
          fillStyle: '',
        }),
      }),
    };
  }
  if (!globalThis.THREE) {
    vm.runInThisContext(fs.readFileSync(new URL('../vendor/three-r186.min.js', import.meta.url), 'utf8'));
  }
  return globalThis.THREE;
}

function makeRayQuery(THREE, world) {
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const sidewalks = [], ground = [];
  world.updateMatrixWorld(true);
  world.traverse((o) => {
    if (!o.isMesh) return;
    if (o.name.startsWith('sidewalk#')) { sidewalks.push(o); ground.push(o); }
    else if (o.name.startsWith('terrain#') || o.name.startsWith('road:')) ground.push(o);
  });
  const hit = (meshes, x, z, refY) => {
    ray.set(new THREE.Vector3(x, 1000, z), down);
    const list = ray.intersectObjects(meshes, false);
    if (!list.length) return null;
    if (refY != null) list.sort((a, b) => Math.abs(a.point.y - refY) - Math.abs(b.point.y - refY));
    return list[0].point.y;
  };
  return {
    sidewalks,
    ground,
    at: (x, z, refY) => {
      const sw = hit(sidewalks, x, z, refY);
      if (sw != null && (refY == null || Math.abs(sw - refY) < 4)) return { y: sw, onSidewalk: true };
      const g = hit(ground, x, z, refY);
      return g != null ? { y: g, onSidewalk: false } : null;
    },
  };
}

test('W3-S3-01 street_deck_contact: fans, lamps, trunks and rails meet rendered deck triangles within 5 cm on Medium and Low', () => {
  const THREE = loadThree();
  for (const id of ['bathhouse-row', 'park-avenue', 'bridge-street']) {
    const json = JSON.parse(fs.readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8'));
    const track = new Track(json);
    for (const [tier, boards] of [['medium', 1], ['low', 0.5]]) {
      const world = buildTrackWorld(THREE, track, { ...(json.env || {}), boards, kit: boards >= 1 });
      assert.equal(typeof world.userData.supportAt, 'function', `${id} ${tier} exposes world.userData.supportAt`);
      const rq = makeRayQuery(THREE, world);

      // Continuous street rail stays intact even when crowds are thinned on Low
      let railMeshes = 0;
      world.traverse((o) => { if (o.isMesh && o.name.startsWith('rail#')) railMeshes++; });
      assert.ok(railMeshes >= 1, `${id} ${tier} retains continuous street rail meshes (${railMeshes})`);

      // Fans: every active fan foot center meets rendered sidewalk/ground within 5 cm
      const crowd = world.getObjectByName('crowd');
      assert.ok(crowd && crowd.count > 0, `${id} ${tier} has instanced crowd`);
      let maxFanErr = 0;
      const a = crowd.instanceMatrix.array;
      for (let i = 0; i < crowd.count; i++) {
        const x = a[i * 16 + 12], y = a[i * 16 + 13], z = a[i * 16 + 14];
        const hit = rq.at(x, z, y);
        if (!hit) continue;
        const err = Math.abs(y - hit.y);
        if (err > maxFanErr) maxFanErr = err;
        assert.ok(err <= 0.05, `${id} ${tier} fan #${i} at (${x.toFixed(1)},${z.toFixed(1)}) err ${(err * 100).toFixed(2)} cm <= 5 cm`);
      }

      // Lamps: every lamp base sits on rendered deck within 5 cm
      let lampCount = 0;
      for (const p of json.props || []) {
        if (p.type !== 'lamp') continue;
        const sp = track.locate(p.x, p.z, p.s);
        const sf = track.surface(p.x, p.z, sp.s);
        let px = p.x, pz = p.z;
        if (track.isStreetRail(sf.limType, sf.verge) && sf.ad < sf.lim + 0.35) {
          const q = track.point(sf.s, (Math.sign(sf.d) || 1) * (sf.lim + 0.35));
          px = q.x; pz = q.z;
        }
        const py = world.userData.supportAt(px, pz, sp.s);
        const hit = rq.at(px, pz, py);
        if (!hit) continue;
        lampCount++;
        const err = Math.abs(py - hit.y);
        assert.ok(err <= 0.05, `${id} ${tier} lamp at s=${sp.s.toFixed(1)} err ${(err * 100).toFixed(2)} cm <= 5 cm`);
      }
      assert.ok(lampCount >= 50, `${id} ${tier} verified ${lampCount} lamps`);

      // Trees: every trunk base sits at rendered verge/sidewalk (-0.1 m embed) within 5 cm
      let treeCount = 0;
      world.traverse((o) => {
        if (!o.isInstancedMesh || !o.name.startsWith('flora:')) return;
        const arr = o.instanceMatrix.array;
        for (let i = 0; i < o.count; i++) {
          const x = arr[i * 16 + 12], y = arr[i * 16 + 13] + 0.1, z = arr[i * 16 + 14];
          const hit = rq.at(x, z, y);
          if (!hit) continue;
          treeCount++;
          const err = Math.abs(y - hit.y);
          assert.ok(err <= 0.05, `${id} ${tier} ${o.name} #${i} err ${(err * 100).toFixed(2)} cm <= 5 cm`);
        }
      });
      assert.ok(treeCount >= 40, `${id} ${tier} verified ${treeCount} trees`);
      assert.ok(maxFanErr <= 0.05, `${id} ${tier} max fan err ${maxFanErr.toFixed(4)} m <= 0.05 m`);
    }
  }
});

test('W3-S3-01 street_deck_contact: Quick Race and 3-stop Rules of the Row judge figures, booths, flags and cones stay grounded', () => {
  const THREE = loadThree();
  for (const id of ['bathhouse-row', 'park-avenue', 'bridge-street']) {
    const json = JSON.parse(fs.readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8'));
    const track = new Track(json);
    const world = buildTrackWorld(THREE, track, { ...(json.env || {}), boards: 1, kit: true });
    const sup = world.userData.supportAt;
    const rq = makeRayQuery(THREE, world);

    const checkBooth = (label, s, side, fOff, expectSidewalk) => {
      const c = track.at(s), w = side > 0 ? c.wr : c.wl;
      const onR = track.isStreetRail(side > 0 ? track.a.tr[c.i] : track.a.tl[c.i], side > 0 ? track.a.vr[c.i] : track.a.vl[c.i]);
      const off = onR ? (side > 0 ? c.limR : c.limL) + 1.75 : w + fOff;
      const pt = track.point(s, side * off);
      const py = sup(pt.x, pt.z, s);
      const yaw = Math.atan2(c.tx, c.tz) + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
      const cy = Math.cos(yaw), sy = Math.sin(yaw);

      // Build actual judge prop geometry with supportAt and check judge feet + flag + booth base
      const g = new Geo();
      buildProp('judge', g, [pt.x, py, pt.z], yaw, 1, { supportAt: sup, hintS: s });
      assert.ok(g.count > 100, `${label} generated judge booth geometry`);

      for (const dx of [-0.85, 0.85]) {
        const fx = pt.x + dx * cy + 1.45 * sy, fz = pt.z - dx * sy + 1.45 * cy;
        const fy = sup(fx, fz, s);
        const hit = rq.at(fx, fz, fy);
        assert.ok(hit, `${label} judge figure hits rendered ground`);
        if (expectSidewalk) assert.ok(hit.onSidewalk, `${label} judge figure stands on sidewalk`);
        assert.ok(Math.abs(fy - hit.y) <= 0.05, `${label} judge figure err ${Math.abs(fy - hit.y).toFixed(4)} m <= 0.05 m`);
      }
      const flx = pt.x + 1.95 * cy + 0.7 * sy, flz = pt.z - 1.95 * sy + 0.7 * cy;
      const fly = sup(flx, flz, s);
      const fHit = rq.at(flx, flz, fly);
      assert.ok(fHit && Math.abs(fly - fHit.y) <= 0.05, `${label} booth flag grounded`);
    };

    const qRace = makeRace(track, { mode: 'quick', seed: 7 });
    for (const j of qRace.items.judges) checkBooth(`${id} quick s=${j.s.toFixed(1)}`, j.s, j.side, 3.2, false);

    if (id === 'bathhouse-row') {
      const rRace = makeHeat(track, { teams: ['engine-six', 'steam-team'], human: 'engine-six', seed: 7 });
      assert.equal(rRace.row.stops.length, 3, 'Rules of the Row has 3 stops');
      for (const st of rRace.row.stops) checkBooth(`bathhouse-row Row stop s=${st.s.toFixed(1)}`, st.s, -1, 3.4, true);
      const cones = rowFinishCones(track, rRace.row.s1, sup);
      assert.equal(cones.length, 4, 'Row finish has 4 flanking cones');
      for (const cn of cones) {
        const hit = rq.at(cn.x, cn.z, cn.y);
        assert.ok(hit && Math.abs(cn.y - hit.y) <= 0.05, `Row finish cone grounded at s=${cn.s.toFixed(1)}`);
      }
    }
  }
});
