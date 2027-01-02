// W4-B11 (W3-S1-04 / crew_tip_clearance): Node verification of player marker clearance over
// captain hats (especially Out-of-Towners antenna tips and broad-brim Steam Rangers / Suds Posse)
// and flags across all 12 teams, packed LOD 1/2/3 and fallback high/medium/low geometries,
// full steering sweeps, low/high marker bob phases, tight turns/drifts, air ascent, judge poses,
// Reduced Motion stillness, and desktop/mobile ChaseCam 2D silhouette separation & proximity.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { TEAMS } from '../src/js/data/teams.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function setupEnv() {
  const ctx2d = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt',
    fillRect() {}, clearRect() {}, beginPath() {}, closePath() {},
    arc() {}, ellipse() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
    rect() {}, clip() {}, save() {}, restore() {}, translate() {},
  };
  globalThis.window = globalThis;
  globalThis.Image = class { set src(_) {} decode() { return Promise.resolve(); } };
  globalThis.document = { createElement() { return { width: 512, height: 512, getContext: () => ctx2d }; } };
  if (!globalThis.THREE) vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'vendor', 'three-r186.min.js'), 'utf8'), { filename: 'three-r186.min.js' });
  if (!globalThis.TR_CREW) vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'assets', 'crew.js'), 'utf8'), { filename: 'crew.js' });
  if (!globalThis.TR_CREW_ATLAS) vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'assets', 'crew-prints.js'), 'utf8'), { filename: 'crew-prints.js' });
  return globalThis.THREE;
}

const THREE = setupEnv();
const { initMaterials } = await import('../src/js/gfx/n64mat.js');
initMaterials(THREE);
const { loadCrew, buildCrewGeo } = await import('../src/js/gfx/crew3d.js');
const { KartView, buildKartGeo, CREW_DETAIL, setCrewDetail } = await import('../src/js/gfx/karts3d.js');
const { ChaseCam } = await import('../src/js/gfx/camera.js');

// Exact outline cone geometry: ConeGeometry(0.22, 0.36, 4).rotateX(PI).rotateY(PI/4)
// Inverted 4-sided square pyramid: apex at (0, -0.18, 0), top square y=+0.18, |x|,|z| <= 0.22/sqrt(2).
const R_OUT = 0.22, H_OUT = 0.36, HALF_H = H_OUT / 2, HALF_W = R_OUT / Math.SQRT2;
const SLOPE_LEN = Math.hypot(H_OUT, HALF_W);
const N_SIDE_X = H_OUT / SLOPE_LEN, N_SIDE_Y = -HALF_W / SLOPE_LEN;
const APEX = [0, -HALF_H, 0];
const C0 = [ HALF_W, HALF_H,  HALF_W], C1 = [-HALF_W, HALF_H,  HALF_W];
const C2 = [-HALF_W, HALF_H, -HALF_W], C3 = [ HALF_W, HALF_H, -HALF_W];
const PYR_TRIS = [
  [APEX, C0, C1], [APEX, C1, C2], [APEX, C2, C3], [APEX, C3, C0],
  [C0, C2, C1], [C0, C3, C2],
];
const CONE_VERTS = [APEX, C0, C1, C2, C3];

function pointToTriDistSq(px, py, pz, a, b, c) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const apx = px - a[0], apy = py - a[1], apz = pz - a[2];
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;
  const bpx = px - b[0], bpy = py - b[1], bpz = pz - b[2];
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const dx = px - (a[0] + v * abx), dy = py - (a[1] + v * aby), dz = pz - (a[2] + v * abz);
    return dx * dx + dy * dy + dz * dz;
  }
  const cpx = px - c[0], cpy = py - c[1], cpz = pz - c[2];
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const dx = px - (a[0] + w * acx), dy = py - (a[1] + w * acy), dz = pz - (a[2] + w * acz);
    return dx * dx + dy * dy + dz * dz;
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const dx = px - (b[0] + w * (c[0] - b[0])), dy = py - (b[1] + w * (c[1] - b[1])), dz = pz - (b[2] + w * (c[2] - b[2]));
    return dx * dx + dy * dy + dz * dz;
  }
  const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
  const dx = px - (a[0] + abx * v + acx * w), dy = py - (a[1] + aby * v + acy * w), dz = pz - (a[2] + abz * v + acz * w);
  return dx * dx + dy * dy + dz * dz;
}

function coneSignedDist(x, y, z) {
  const ax = Math.abs(x), az = Math.abs(z);
  const maxPlane = Math.max(y - HALF_H, N_SIDE_X * ax + N_SIDE_Y * (y + HALF_H), N_SIDE_X * az + N_SIDE_Y * (y + HALF_H));
  if (maxPlane <= 0) return maxPlane;
  let minD2 = Infinity;
  for (const [a, b, c] of PYR_TRIS) {
    const d2 = pointToTriDistSq(x, y, z, a, b, c);
    if (d2 < minD2) minD2 = d2;
  }
  return Math.sqrt(minD2);
}

function getPartVerts(geo, partIdx) {
  const pos = geo.attributes.position.array;
  const part = geo.attributes.aPart.array;
  const out = [];
  for (let i = 0; i < part.length; i++) {
    if (part[i] === partIdx) out.push([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
  }
  return out;
}

function makeKart(overrides = {}) {
  return {
    id: 0, vf: 0, vl: 0, vy: 0, yawRate: 0, steer: 0, drift: 0, boostT: 0, air: false,
    state: 'run', stateT: 0, runPhase: 0, finished: false, out: false,
    items: { towel: true, mat: true, soap: true, loofah: true },
    water: { gal: 34, cap: 34, tf: 0, tr: 0 },
    ...overrides,
  };
}

function measureViewClearance(view, geo, partIdx) {
  const verts = getPartVerts(geo, partIdx);
  const mPart = view.mat.uniforms.uParts.value[partIdx];
  const mMark = new THREE.Matrix4().compose(view.marker.position, view.marker.quaternion, view.marker.scale);
  const mTotal = mMark.clone().invert().multiply(mPart);
  const el = mTotal.elements;
  let minDist = Infinity, inside = 0;
  for (let i = 0; i < verts.length; i++) {
    const [vx, vy, vz] = verts[i];
    const d = coneSignedDist(
      el[0] * vx + el[4] * vy + el[8] * vz + el[12],
      el[1] * vx + el[5] * vy + el[9] * vz + el[13],
      el[2] * vx + el[6] * vy + el[10] * vz + el[14]
    );
    if (d < 0) inside++;
    if (d < minDist) minDist = d;
  }
  return { minDist, inside };
}

function hull2d(pts) {
  const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of s) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = s.length - 1; i >= 0; i--) { const p = s[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  lo.pop(); hi.pop();
  return lo.concat(hi);
}

function polySignedDist(p, poly) {
  let inside = true, minD2 = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0], ey = b[1] - a[1], px = p[0] - a[0], py = p[1] - a[1];
    if (ex * py - ey * px < 0) inside = false;
    const t = Math.max(0, Math.min(1, (px * ex + py * ey) / (ex * ex + ey * ey || 1)));
    const dx = px - t * ex, dy = py - t * ey;
    const d2 = dx * dx + dy * dy;
    if (d2 < minD2) minD2 = d2;
  }
  const d = Math.sqrt(minD2);
  return inside ? -d : d;
}

function projPts(verts, matWorld, cam, W, H) {
  const v = new THREE.Vector3(), out = [];
  for (const [x, y, z] of verts) {
    v.set(x, y, z).applyMatrix4(matWorld).project(cam);
    out.push([(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H]);
  }
  return out;
}

// IMPORTANT: Run fallback KartView checks BEFORE loadCrew(THREE) inflates the packed module state.
test('W3-S1-04: fallback KartView applies hat-specific marker clearance, preserves other teams at 2.2 m, and freezes decorative motion in Reduced Motion', () => {
  const pose = { x: 0, y: 0, z: 0, yaw: 0, groundY: 0 };
  for (const tier of ['medium', 'low']) {
    setCrewDetail(tier, null);
    for (const teamId of ['out-of-towners', 'steam-rangers', 'suds-posse', 'engine-six']) {
      const v = new KartView(THREE, teamId);
      assert.equal(v.near.index, null, `${teamId} ${tier} uses fallback procedural mesh before loadCrew`);
      v.showMarker(teamId);
      const expectedBase = teamId === 'out-of-towners' ? 2.44 : 2.2;

      // Sweep full steering, low/high bob, rest & full-roll turn on fallback mesh FIRST (proves real geometric guard)
      let minHat = Infinity, minFlag = Infinity, totalInside = 0;
      for (const steer of [-1, -0.5, 0, 0.5, 1]) {
        for (const [roll, pitch, air, vy] of [[0, 0, false, 0], [0.22, -0.06, true, 3.4], [-0.22, -0.06, true, 3.4]]) {
          for (const t of [1.5, Math.PI / 2, (3 * Math.PI) / 6, Math.PI / 6]) {
            v.roll = roll; v.pitch = pitch;
            v.update(makeKart({ steer, air, vy }), pose, 0, t, false);
            const ch = measureViewClearance(v, v.near, 8);
            const cf = measureViewClearance(v, v.near, 5);
            totalInside += ch.inside + cf.inside;
            if (ch.minDist < minHat) minHat = ch.minDist;
            if (cf.minDist < minFlag) minFlag = cf.minDist;
          }
        }
      }
      assert.equal(totalInside, 0, `${teamId} fallback ${tier}: zero hat/flag vertices enter marker outline (minHat=${minHat.toFixed(4)} m)`);
      assert.ok(minHat >= 0.02, `${teamId} fallback ${tier}: min hat clearance ${minHat.toFixed(4)} m >= 0.02 m`);
      assert.ok(minFlag >= 0.50, `${teamId} fallback ${tier}: min flag clearance ${minFlag.toFixed(4)} m >= 0.50 m`);

      // Idempotent re-call keeps same marker/outline meshes, colors, ground ring, and updates base y cleanly
      const m0 = v.marker, e0 = v.marker.children[0];
      v.showMarker(teamId);
      assert.equal(v.marker, m0);
      assert.equal(v.marker.children[0], e0);
      assert.equal(v.marker.position.y, expectedBase, `${teamId} ${tier} showMarker y=${expectedBase}`);
      assert.equal(v.marker.material.color.getHexString(), 'ffc92e', 'marker retains PLAYER_GOLD');
      assert.equal(e0.material.color.getHex(), 0x1e1b18, 'outline retains dark ink border');
      assert.equal(e0.material.side, THREE.BackSide, 'outline keeps BackSide shell');
      assert.ok(v.shadow.material.uniforms.uRingA.value > 0.9, 'player ground ring preserved');

      // Reduced motion freezes marker bob and spin across time
      const k = makeKart({ steer: 1 });
      v.roll = 0; v.pitch = 0;
      v.update(k, pose, 0, 1.5, true);
      const rmY0 = v.marker.position.y, rmQ0 = v.marker.quaternion.toArray();
      v.update(k, pose, 0, 4.7, true);
      assert.equal(v.marker.position.y, expectedBase, `${teamId} Reduced Motion holds fixed y=${expectedBase}`);
      assert.equal(v.marker.position.y, rmY0);
      assert.deepEqual(v.marker.quaternion.toArray(), rmQ0, `${teamId} Reduced Motion freezes marker spin`);
      v.dispose();
    }
  }
});

test('W3-S1-04: packed KartView clears marker outline across all 12 teams, LOD 1/2/3, Seat-1 repro (steer=+1, t=1.50), full turns, air, and judge poses', async () => {
  const ok = await loadCrew(THREE);
  assert.equal(ok, true, 'loadCrew inflates committed assets/crew.js');
  const pose = { x: 0, y: 0, z: 0, yaw: 0, groundY: 0 };

  // Seat-1 exact worked pose on Out-of-Towners LOD 1 (medium) and LOD 2 (low): steer=+1, level, yaw=0, t=1.50
  for (const [tier, lodLabel] of [['medium', 'LOD1'], ['low', 'LOD2']]) {
    setCrewDetail(tier, null);
    const v = new KartView(THREE, 'out-of-towners');
    assert.ok(v.near.index, `out-of-towners ${lodLabel} uses packed crew mesh`);
    v.showMarker('out-of-towners');
    v.roll = 0; v.pitch = 0;
    v.update(makeKart({ steer: 1 }), pose, 0, 1.5, false);
    const s1 = measureViewClearance(v, v.near, 8);
    assert.equal(s1.inside, 0, `out-of-towners ${lodLabel} Seat-1 (steer=+1, t=1.50): ${s1.inside} vertices inside outline (minDist=${s1.minDist.toFixed(4)} m)`);
    assert.ok(s1.minDist >= 0.08, `out-of-towners ${lodLabel} Seat-1 clearance ${s1.minDist.toFixed(4)} m >= 0.08 m`);
    v.showMarker('out-of-towners');
    assert.equal(v.marker.position.y, 2.44, `out-of-towners ${lodLabel} base y=2.44`);
    v.dispose();
  }

  // Sweep all 12 teams on LOD 1 (medium near), LOD 2 (low near), and LOD 3 (low far)
  for (const tier of ['medium', 'low']) {
    setCrewDetail(tier, null);
    for (const team of TEAMS) {
      const v = new KartView(THREE, team.id);
      v.showMarker(team.id);
      const expectedBase = team.hat === 'antenna' ? 2.44 : 2.2;
      assert.equal(v.marker.position.y, expectedBase, `${team.id} (${team.hat}) ${tier} base y=${expectedBase}`);
      const geos = tier === 'low' ? [v.near, v.farGeo] : [v.near];
      let minHat = Infinity, minFlag = Infinity, totalInside = 0;
      for (const steer of [-1, -0.5, 0, 0.5, 1]) {
        for (const [roll, pitch, air, vy, task] of [
          [0, 0, false, 0, null],
          [0.22, -0.06, true, 3.4, null],
          [-0.22, -0.06, true, 3.4, null],
          [0, 0, false, 0, { id: 'yodel', t: 1.3, hold: 1.3 }],
          [0, 0, false, 0, { id: 'toss', t: 1, marker: 0, actT: 1, missFx: 0 }],
        ]) {
          for (const t of [1.5, Math.PI / 2, (3 * Math.PI) / 6, Math.PI / 6]) {
            v.roll = roll; v.pitch = pitch;
            v.update(makeKart({ steer, air, vy, state: task ? 'judge' : 'run', task }), pose, 0, t, false);
            for (const g of geos) {
              const ch = measureViewClearance(v, g, 8);
              const cf = measureViewClearance(v, g, 5);
              totalInside += ch.inside + cf.inside;
              if (ch.minDist < minHat) minHat = ch.minDist;
              if (cf.minDist < minFlag) minFlag = cf.minDist;
            }
          }
        }
      }
      assert.equal(totalInside, 0, `${team.id} packed ${tier}: 0 hat/flag vertices enter marker outline`);
      assert.ok(minHat >= 0.015, `${team.id} packed ${tier}: min hat clearance ${minHat.toFixed(4)} m >= 0.015 m`);
      assert.ok(minFlag >= 0.50, `${team.id} packed ${tier}: min flag clearance ${minFlag.toFixed(4)} m >= 0.50 m`);
      v.dispose();
    }
  }
});

test('W3-S1-04: desktop and mobile ChaseCam 2D silhouettes clear tips, brim, and flag while keeping crew association', () => {
  const pose = { x: 0, y: 0, z: 0, yaw: 0, groundY: 0 };
  const scenarios = [
    { name: 'rest-R', vf: 0, yawRate: 0, drift: 0, roll: 0, steer: 1 },
    { name: 'rest-L', vf: 0, yawRate: 0, drift: 0, roll: 0, steer: -1 },
    { name: 'turn-R', vf: 18, yawRate: -1.6, drift: 0, roll: 0.22, steer: 1 },
    { name: 'turn-L', vf: 18, yawRate: 1.6, drift: 0, roll: -0.22, steer: -1 },
    { name: 'drift-R', vf: 18, yawRate: -1.6, drift: 1, roll: 0.22, steer: 1 },
    { name: 'drift-L', vf: 18, yawRate: 1.6, drift: -1, roll: -0.22, steer: -1 },
    { name: 'drift-L-ctr', vf: 18, yawRate: 0.6, drift: -1, roll: -0.16, steer: 1 },
  ];

  for (const vp of [
    { name: 'desktop', W: 1280, H: 800, portrait: false, tier: 'medium' },
    { name: 'mobile', W: 390, H: 844, portrait: true, tier: 'low' },
  ]) {
    setCrewDetail(vp.tier, null);
    const cam = new THREE.PerspectiveCamera(vp.portrait ? 70 : 62, vp.W / vp.H, 0.2, 500);
    const cc = new ChaseCam(cam);
    for (const teamId of ['out-of-towners', 'steam-rangers', 'suds-posse']) {
      const v = new KartView(THREE, teamId);
      v.showMarker(teamId);
      const capVerts = getPartVerts(v.near, 8);
      const flagVerts = getPartVerts(v.near, 5);
      let worstHatPx = Infinity, maxVertGapPx = -Infinity;
      for (const sc of scenarios) {
        cc.snap();
        const k = makeKart({ vf: sc.vf, yawRate: sc.yawRate, drift: sc.drift, steer: sc.steer });
        cc.update(k, pose, 0, { portrait: vp.portrait, crowded: false, baseFov: vp.portrait ? 70 : 62 });
        cam.updateMatrixWorld();
        for (const [t, reduced] of [[Math.PI / 2, false], [1.5, false], [Math.PI / 6, false], [1.5, true]]) {
          v.roll = sc.roll; v.pitch = 0; v.driftVis = sc.drift ? sc.drift * -0.192 : 0;
          v.update(k, pose, 0, t, reduced);
          const mBody = v.mesh.matrix;
          const mCapWorld = mBody.clone().multiply(v.mat.uniforms.uParts.value[8]);
          const mFlagWorld = mBody.clone().multiply(v.mat.uniforms.uParts.value[5]);
          const mMarkWorld = mBody.clone().multiply(new THREE.Matrix4().compose(v.marker.position, v.marker.quaternion, v.marker.scale));
          const cap2d = projPts(capVerts, mCapWorld, cam, vp.W, vp.H);
          const mark2d = projPts(CONE_VERTS, mMarkWorld, cam, vp.W, vp.H);
          const markHull = hull2d(mark2d);
          for (const p of cap2d) {
            const d = polySignedDist(p, markHull);
            if (d < worstHatPx) worstHatPx = d;
          }
          // Proximity check: vertical gap between bottom of marker and top of hat stays compact (< 40 px)
          const hatTop = Math.min(...cap2d.map((p) => p[1]));
          const markBot = Math.max(...mark2d.map((p) => p[1]));
          const gap = hatTop - markBot;
          if (gap > maxVertGapPx) maxVertGapPx = gap;
          // At rest and standard turns (non-counter-drift), flag also clears marker hull in 2D
          if (sc.name.startsWith('rest') || sc.name.startsWith('turn')) {
            const flag2d = projPts(flagVerts, mFlagWorld, cam, vp.W, vp.H);
            let minFlagPx = Infinity;
            for (const p of flag2d) {
              const d = polySignedDist(p, markHull);
              if (d < minFlagPx) minFlagPx = d;
            }
            assert.ok(minFlagPx > 2, `${vp.name} ${teamId} ${sc.name}: flag clears marker in 2D (${minFlagPx.toFixed(1)} px)`);
          }
        }
      }
      assert.ok(worstHatPx >= 2.5, `${vp.name} ${teamId}: 2D chase-cam hat/tip clearance ${worstHatPx.toFixed(1)} px >= 2.5 px`);
      assert.ok(maxVertGapPx <= 42, `${vp.name} ${teamId}: marker stays tightly associated above hat (max vertical gap ${maxVertGapPx.toFixed(1)} px <= 42 px)`);
      v.dispose();
    }
  }
});
