import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeItemState } from '../src/js/sim/items.js';
import { Geo } from '../src/js/gfx/geom.js';
import { buildProp } from '../src/js/gfx/props.js';
import { bendChevrons, circuitRefills } from '../src/js/gfx/trackmesh.js';

const loadTrack = (id) => new Track(JSON.parse(readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8')));

function projectPt(camPos, lookPos, fovDeg, W, H, pt) {
  let fx = lookPos[0] - camPos[0], fy = lookPos[1] - camPos[1], fz = lookPos[2] - camPos[2];
  const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
  let rx = -fz, ry = 0, rz = fx;
  const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
  const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
  const dx = pt[0] - camPos[0], dy = pt[1] - camPos[1], dz = pt[2] - camPos[2];
  const z = dx * fx + dy * fy + dz * fz;
  const x = dx * rx + dy * ry + dz * rz;
  const y = dx * ux + dy * uy + dz * uz;
  if (z <= 0.3) return { x: NaN, y: NaN, z, inView: false };
  const f = (H / 2) / Math.tan((fovDeg * Math.PI / 180) / 2);
  const sx = W / 2 + f * (x / z), sy = H / 2 - f * (y / z);
  return { x: sx, y: sy, z, inView: sx >= 12 && sx <= W - 12 && sy >= 30 && sy <= H - 30 };
}

function camAt(tr, s, d, portrait) {
  const c = tr.at(s), p = tr.point(s, d), yaw = Math.atan2(c.tx, c.tz), v = 16;
  const dist = 6.3 + Math.min(1.5, v * 0.06) + portrait * 1.6;
  const height = 2.9 + Math.min(0.6, v * 0.02) + portrait * 1.6;
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  let cx = p.x - fx * dist, cz = p.z - fz * dist, cy = p.y + height;
  const g0 = tr.surface(cx, cz, s).h;
  if (cy < g0 + 1.2) cy = g0 + 1.2;
  const ty = p.y + 1.2;
  for (const fr of [0.25, 0.5, 0.75]) {
    const px = cx + (p.x - cx) * fr, pz = cz + (p.z - cz) * fr, gh = tr.surface(px, pz, s).h;
    const lineY = cy + (ty - cy) * fr;
    if (gh + 0.9 > lineY) cy += (gh + 0.9 - lineY) / (1 - fr);
  }
  const look = 6 + portrait * 2;
  const fov = (portrait ? 78 : 62) + Math.min(6, v * 0.18);
  return { pos: [cx, cy, cz], look: [p.x + fx * look, p.y + 0.9 - portrait * 1.6, p.z + fz * look], fov };
}

test('W2-S3-04 bend-advance-plates & sight-bend-preview: calibrated chevrons project in frame on all severe approaches across 5 viewports and both lines', () => {
  const approaches = [
    ['bathhouse-row', 234, 1],
    ['bridge-street', 200, -1],
    ['hs-mountain', 88, 1],
    ['park-avenue', 466, 1],
    ['whittington-valley', 172, 1],
  ];
  const viewports = [[320, 568, 1], [390, 844, 1], [430, 932, 1], [844, 390, 0], [1280, 800, 0]];
  for (const [id, s, expectedDir] of approaches) {
    const tr = loadTrack(id);
    const plates = bendChevrons(tr);
    assert.ok(plates.length >= 6, `${id} has calibrated bend chevrons (${plates.length})`);
    for (const [vw, vh, port] of viewports) {
      for (const laneD of [0, -expectedDir * 3]) { // center and inside line
        const cam = camAt(tr, s, laneD, port);
        const vis = plates.filter((pl) => {
          const ds = tr.ds(s, pl.s);
          if (ds < 4 || ds > 35 || pl.dir !== expectedDir) return false;
          const pr = projectPt(cam.pos, cam.look, cam.fov, vw, vh, [pl.x, pl.y + 1.38, pl.z]);
          return pr.inView;
        });
        assert.ok(vis.length >= 1, `${id}@${s} ${vw}x${vh} d=${laneD} sees >=1 directional chevron plate (got ${vis.length})`);
        // Mirrored projection flips x -> vw - x while keeping y and visibility identical
        for (const pl of vis) {
          const pr = projectPt(cam.pos, cam.look, cam.fov, vw, vh, [pl.x, pl.y + 1.38, pl.z]);
          const mx = vw - pr.x;
          assert.ok(mx >= 12 && mx <= vw - 12, `mirrored chevron stays in frame on ${id}@${s}`);
        }
      }
    }
  }
});

test('W2-S3-04 quiet gentle bends, plaza exclusion, judge/refill clearance, and outward chevron normals', () => {
  // Gentle curves (Sunset Ridge) and Hill Wheatley plaza stay completely free of racing chevrons
  assert.equal(bendChevrons(loadTrack('sunset-ridge')).length, 0, 'Sunset Ridge gentle curves carry 0 chevrons');
  assert.equal(bendChevrons(loadTrack('hill-wheatley')).length, 0, 'Hill Wheatley plaza carries 0 chevrons');

  // Every circuit plate sits off the road and clears judge booths (>=11 m) and refill markers (>=3.5 m)
  for (const id of ['bathhouse-row', 'bridge-street', 'goat-rock-gulpha', 'hs-mountain', 'park-avenue', 'west-mountain', 'whittington-valley']) {
    const tr = loadTrack(id);
    const items = makeItemState(tr, {});
    const refs = circuitRefills(tr);
    const plates = bendChevrons(tr);
    for (const pl of plates) {
      const c = tr.at(pl.s);
      const w = pl.side > 0 ? c.wr : c.wl;
      assert.ok(Math.abs(pl.d) >= w + 0.8, `${id} chevron at s=${pl.s.toFixed(1)} stays clear of road (|d|=${Math.abs(pl.d).toFixed(2)} >= ${(w + 0.8).toFixed(2)})`);
      for (const jj of items.judges) {
        if (jj.side === pl.side) assert.ok(Math.abs(tr.ds(jj.s, pl.s)) >= 11, `${id} chevron at s=${pl.s.toFixed(1)} clears judge booth at ${jj.s.toFixed(1)}`);
      }
      for (const rf of refs) {
        if (rf.side === 0 || rf.side === pl.side) {
          assert.ok(Math.abs(tr.ds(rf.entryS, pl.s)) >= 3.5 && Math.abs(tr.ds(rf.exitS, pl.s)) >= 3.5, `${id} chevron clears refill pail markers`);
        }
      }
    }
  }

  // Chevron arrow geometry: front-facing (-z) yellow quads on both left (+1) and right (-1) plates
  for (const dir of [1, -1]) {
    const g = new Geo();
    buildProp('chevron', g, [0, 0, 0], 0, 1, { dir });
    let yellowFront = 0, maxY = -Infinity;
    for (let i = 0; i < g.p.length; i += 3) {
      if (g.p[i + 1] > maxY) maxY = g.p[i + 1];
      if (g.c[i] > 0.9 && g.c[i + 1] > 0.7 && g.c[i + 2] < 0.3 && g.n[i + 2] < -0.9) yellowFront++;
    }
    assert.equal(yellowFront, 12, `dir=${dir} chevron has 12 front-facing (-z) yellow vertices (2 quads)`);
    assert.ok(maxY <= 1.8 && maxY >= 1.65, `low chevron plate top ${maxY.toFixed(2)} m clears 1.01 m street rails`);
  }
});
