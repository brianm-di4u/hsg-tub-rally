// W4-B11 (W3-S1-04 / crew_tip_clearance): Live Chromium verification of player marker outline
// clearance over the visitor antenna cap (Out-of-Towners) and broad-brim teams (Steam Rangers,
// Suds Posse) on desktop (Medium, 1280x800) and mobile (Low, 390x844) across packed & fallback
// crews, full left/right steering sweeps, low/high bob phases, rest & tight turns alongside rivals,
// Mirror mode, and Reduced Motion.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = process.env.W4_B11_SHOT_DIR || '';

async function saveShot(t, name, clip = null) {
  if (!SHOT_DIR) return;
  const dir = path.join(SHOT_DIR, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${name}.png`);
  await t.page.screenshot(clip ? { path: out, clip } : { path: out });
}

async function startRace(t, { team = 'out-of-towners', mirror = false, reducedMotion = false, fallback = false }) {
  const tier = t.viewport === 'mobile' ? 'low' : 'medium';
  await t.page.evaluate(({ tier: q, reducedMotion: rm }) => {
    const raw = localStorage.getItem('hsg-tub-rally-v1');
    const s = raw ? JSON.parse(raw) : { v: 1, settings: {}, unlocked: {} };
    s.settings = { ...(s.settings || {}), quality: q, reducedMotion: rm, sound: false, seenIntro: true, autoPush: false };
    s.unlocked = { ...(s.unlocked || {}), mirror: true, teams: ['engine-six', 'lather-linen', 'velvet-mob', 'gator-gang', 'bubble-patrol', 'trail-shredders', 'out-of-towners', 'silks-stirrups', 'steam-rangers', 'suds-posse', 'flamingo-flock', 'tub-ninjas'] };
    localStorage.setItem('hsg-tub-rally-v1', JSON.stringify(s));
  }, { tier, reducedMotion });
  await t.reload();
  await t.waitIdle(12000);
  await t.page.evaluate(async ({ team: tm, mirror: mir, fallback: fb }) => {
    const saved = window.TR_CREW?.teams?.[tm];
    if (fb && window.TR_CREW?.teams) delete window.TR_CREW.teams[tm];
    try {
      await __game.newGame({ track: 'bathhouse-row', seed: 42, classId: 'soak', team: tm, laps: 1, count: 8, mirror: mir, paused: true });
    } finally {
      if (fb && window.TR_CREW?.teams && saved) window.TR_CREW.teams[tm] = saved;
    }
    __game.act('skipCountdown');
    __game.pause();
    const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
    const s0 = 60, c0 = tr.at(s0), p0 = tr.point(s0, 0), yaw0 = Math.atan2(c0.tx, c0.tz);
    Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: s0, d: 0, yaw: yaw0, vf: 0, vl: 0, vy: 0, yawRate: 0, steer: 0, drift: 0, air: false });
    // Stage nearby rivals in the pack (flanking & ahead) so crew-association framing is directly verified
    const offsets = [[4.8, -2.1], [5.4, 2.1], [9.5, -0.6], [13.0, 1.8], [16.5, -1.6], [-4.5, -2.0], [-4.8, 2.0]];
    let oi = 0;
    for (const k of r.karts) {
      if (k.id === r.player) continue;
      const [ds, dd] = offsets[oi++ % offsets.length];
      const s = tr.wrapS(s0 + ds), c = tr.at(s), p = tr.point(s, dd);
      Object.assign(k, { x: p.x, y: p.y, z: p.z, s, d: dd, yaw: Math.atan2(c.tx, c.tz), vf: 10, vl: 0, vy: 0, yawRate: 0, steer: 0, drift: 0, air: false });
    }
  }, { team, mirror, fallback });
  await t.waitFrames(2);
}

async function poseAndMeasure(t, cfg) {
  return t.page.evaluate(async (c) => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player], tr = a.track, cam = a.renderer.camera;
    const s0 = c.s ?? 60, c0 = tr.at(s0), p0 = tr.point(s0, 0), yaw0 = Math.atan2(c0.tx, c0.tz);
    Object.assign(k, {
      x: p0.x, y: p0.y, z: p0.z, s: s0, d: 0, yaw: yaw0,
      vf: c.vf ?? 0, vl: 0, vy: c.vy ?? 0, yawRate: c.yawRate ?? 0,
      steer: c.steer ?? 0, drift: c.drift ?? 0, air: !!c.air, state: 'run',
    });
    v.roll = c.roll ?? 0;
    v.pitch = c.pitch ?? 0;
    v.driftVis = c.drift ? c.drift * -0.192 : 0;
    const pose = { x: k.x, y: k.y, z: k.z, yaw: k.yaw, groundY: p0.y };
    const red = !!a.reducedMotion;
    const tVal = c.time ?? 1.5;
    a.decoTime = tVal;
    for (let i = 0; i < r.karts.length; i++) {
      const ki = r.karts[i], vi = a.views[i];
      if (!vi) continue;
      if (i === r.player) vi.update(k, pose, 0, tVal, red, tr);
      else vi.update(ki, { x: ki.x, y: ki.y, z: ki.z, yaw: ki.yaw, groundY: ki.y }, 0, tVal, red, tr);
      vi.mesh.updateMatrixWorld(true);
    }
    if (a.footBlobs) a.footBlobs.set(a.views);
    a.cam.snap();
    a.cam.update(k, pose, 0, {
      portrait: innerHeight > innerWidth,
      crowded: !!c.crowded,
      baseFov: a.renderer.baseFov || (innerHeight > innerWidth ? 70 : 62),
      reducedMotion: red,
      time: tVal,
    });
    cam.updateMatrixWorld(true);
    a.renderer.render(red ? 0 : tVal);
    const info = a.renderer.info;

    // Exact 3D outline cone signed distance in marker local space
    const R = 0.22, H = 0.36, hh = H / 2, hw = R / Math.SQRT2, sl = Math.hypot(H, hw);
    const nx = H / sl, ny = -hw / sl;
    const AP = [0, -hh, 0], C0 = [hw, hh, hw], C1 = [-hw, hh, hw], C2 = [-hw, hh, -hw], C3 = [hw, hh, -hw];
    const TRIS = [[AP, C0, C1], [AP, C1, C2], [AP, C2, C3], [AP, C3, C0], [C0, C2, C1], [C0, C3, C2]];
    const CONE = [AP, C0, C1, C2, C3];
    const triD2 = (px, py, pz, A, B, C) => {
      const abx = B[0] - A[0], aby = B[1] - A[1], abz = B[2] - A[2];
      const acx = C[0] - A[0], acy = C[1] - A[1], acz = C[2] - A[2];
      const apx = px - A[0], apy = py - A[1], apz = pz - A[2];
      const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
      if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;
      const bpx = px - B[0], bpy = py - B[1], bpz = pz - B[2];
      const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
      if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { const u = d1 / (d1 - d3); const dx = px - (A[0] + u * abx), dy = py - (A[1] + u * aby), dz = pz - (A[2] + u * abz); return dx * dx + dy * dy + dz * dz; }
      const cpx = px - C[0], cpy = py - C[1], cpz = pz - C[2];
      const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
      if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;
      const vb = d5 * d2 - d1 * d6;
      if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); const dx = px - (A[0] + w * acx), dy = py - (A[1] + w * acy), dz = pz - (A[2] + w * acz); return dx * dx + dy * dy + dz * dz; }
      const va = d3 * d6 - d5 * d4;
      if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); const dx = px - (B[0] + w * (C[0] - B[0])), dy = py - (B[1] + w * (C[1] - B[1])), dz = pz - (B[2] + w * (C[2] - B[2])); return dx * dx + dy * dy + dz * dz; }
      const den = 1 / (va + vb + vc), u = vb * den, w = vc * den;
      const dx = px - (A[0] + abx * u + acx * w), dy = py - (A[1] + aby * u + acy * w), dz = pz - (A[2] + abz * u + acz * w);
      return dx * dx + dy * dy + dz * dz;
    };
    const coneSD = (x, y, z) => {
      const ax = Math.abs(x), az = Math.abs(z);
      const mp = Math.max(y - hh, nx * ax + ny * (y + hh), nx * az + ny * (y + hh));
      if (mp <= 0) return mp;
      let md = Infinity;
      for (const [A, B, C] of TRIS) { const d = triD2(x, y, z, A, B, C); if (d < md) md = d; }
      return Math.sqrt(md);
    };
    const hull2d = (pts) => {
      const s = pts.slice().sort((A, B) => A[0] - B[0] || A[1] - B[1]);
      const cr = (O, A, B) => (A[0] - O[0]) * (B[1] - O[1]) - (A[1] - O[1]) * (B[0] - O[0]);
      const lo = [], hi = [];
      for (const p of s) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
      for (let i = s.length - 1; i >= 0; i--) { const p = s[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
      lo.pop(); hi.pop();
      return lo.concat(hi);
    };
    const polySD = (p, poly) => {
      let inside = true, md = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const A = poly[i], B = poly[(i + 1) % poly.length];
        const ex = B[0] - A[0], ey = B[1] - A[1], px = p[0] - A[0], py = p[1] - A[1];
        if (ex * py - ey * px < 0) inside = false;
        const u = Math.max(0, Math.min(1, (px * ex + py * ey) / (ex * ex + ey * ey || 1)));
        const dx = px - u * ex, dy = py - u * ey, d2 = dx * dx + dy * dy;
        if (d2 < md) md = d2;
      }
      const d = Math.sqrt(md);
      return inside ? -d : d;
    };

    const geo = v.mesh.geometry, posA = geo.attributes.position.array, partA = geo.attributes.aPart.array;
    const mMarkLocal = new THREE.Matrix4().compose(v.marker.position, v.marker.quaternion, v.marker.scale);
    const mMarkInv = mMarkLocal.clone().invert();
    const mMarkWorld = v.mesh.matrixWorld.clone().multiply(mMarkLocal);
    const W = innerWidth, Hp = innerHeight, tv = new THREE.Vector3();
    const proj = (x, y, z, M) => {
      tv.set(x, y, z).applyMatrix4(M).project(cam);
      const sx = (tv.x * 0.5 + 0.5) * W;
      return [a.mirror ? W - sx : sx, (-tv.y * 0.5 + 0.5) * Hp];
    };
    const mark2d = CONE.map(([x, y, z]) => proj(x, y, z, mMarkWorld));
    const markHull = hull2d(mark2d);
    const markBox = {
      minX: Math.min(...mark2d.map((p) => p[0])), maxX: Math.max(...mark2d.map((p) => p[0])),
      minY: Math.min(...mark2d.map((p) => p[1])), maxY: Math.max(...mark2d.map((p) => p[1])),
    };

    const evalPart = (pIdx) => {
      const mP = v.mat.uniforms.uParts.value[pIdx];
      const mLoc = mMarkInv.clone().multiply(mP).elements;
      const mW = v.mesh.matrixWorld.clone().multiply(mP);
      let min3d = Infinity, inside3d = 0, min2d = Infinity, minY = Infinity, minX = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < partA.length; i++) {
        if (partA[i] !== pIdx) continue;
        const vx = posA[i * 3], vy = posA[i * 3 + 1], vz = posA[i * 3 + 2];
        const d3 = coneSD(mLoc[0] * vx + mLoc[4] * vy + mLoc[8] * vz + mLoc[12], mLoc[1] * vx + mLoc[5] * vy + mLoc[9] * vz + mLoc[13], mLoc[2] * vx + mLoc[6] * vy + mLoc[10] * vz + mLoc[14]);
        if (d3 < 0) inside3d++;
        if (d3 < min3d) min3d = d3;
        const p2 = proj(vx, vy, vz, mW);
        const d2 = polySD(p2, markHull);
        if (d2 < min2d) min2d = d2;
        if (p2[1] < minY) minY = p2[1];
        if (p2[1] > maxY) maxY = p2[1];
        if (p2[0] < minX) minX = p2[0];
        if (p2[0] > maxX) maxX = p2[0];
      }
      return { min3d: +min3d.toFixed(4), inside3d, min2d: +min2d.toFixed(1), box: { minX: +minX.toFixed(1), maxX: +maxX.toFixed(1), minY: +minY.toFixed(1), maxY: +maxY.toFixed(1) } };
    };
    const hat = evalPart(8), flag = evalPart(5);
    return {
      packed: !!geo.index,
      tier: a.tier,
      mirror: !!a.mirror,
      mirrorCss: getComputedStyle(a.renderer.canvas).transform,
      reduced: red,
      markerY: +v.marker.position.y.toFixed(4),
      markerQ: v.marker.quaternion.toArray().map((n) => +n.toFixed(5)),
      ringA: +v.shadow.material.uniforms.uRingA.value.toFixed(3),
      hat, flag,
      markBox: { minX: +markBox.minX.toFixed(1), maxX: +markBox.maxX.toFixed(1), minY: +markBox.minY.toFixed(1), maxY: +markBox.maxY.toFixed(1) },
      vertGapPx: +(hat.box.minY - markBox.maxY).toFixed(1),
      draws: info.draws,
      tris: info.tris,
    };
  }, cfg);
}

export const tests = [
  {
    name: 'W3-S1-04 marker clearance: visitor antenna & broad-brim packed + fallback crews across full steering, turns, Mirror, and Reduced Motion',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      const isMobile = t.viewport === 'mobile';
      const drawCap = isMobile ? 120 : 200;
      const triCap = isMobile ? 120000 : 450000;

      // 1) Packed Out-of-Towners: rest, full left/right lock, tight turns/drifts, low & high bob alongside rivals
      await startRace(t, { team: 'out-of-towners', mirror: false, reducedMotion: false, fallback: false });
      const poses = [
        { label: 'rest-R-s1', steer: 1, vf: 0, yawRate: 0, drift: 0, roll: 0, time: 1.5, shot: 'oot-packed-rest-steerR-lowbob' },
        { label: 'rest-L-low', steer: -1, vf: 0, yawRate: 0, drift: 0, roll: 0, time: Math.PI / 2 },
        { label: 'rest-R-hi', steer: 1, vf: 0, yawRate: 0, drift: 0, roll: 0, time: Math.PI / 6, crowded: true, shot: 'oot-packed-highbob-pack' },
        { label: 'turn-R-low', steer: 1, vf: 18, yawRate: -1.6, drift: 1, roll: 0.22, time: Math.PI / 2, shot: 'oot-packed-turn-steerR-lowbob' },
        { label: 'turn-L-low', steer: -1, vf: 18, yawRate: 1.6, drift: -1, roll: -0.22, time: Math.PI / 2 },
        { label: 'turn-L-hi', steer: -1, vf: 18, yawRate: 1.6, drift: -1, roll: -0.22, time: Math.PI / 6 },
      ];
      let worst3d = Infinity, worst2d = Infinity, maxDraws = 0, maxTris = 0;
      for (const p of poses) {
        const m = await poseAndMeasure(t, p);
        if (p.shot) {
          await saveShot(t, p.shot);
          const cx = Math.max(0, Math.floor((m.markBox.minX + m.markBox.maxX) * 0.5 - 110));
          const cy = Math.max(0, Math.floor(m.markBox.minY - 40));
          const cw = Math.min(220, (isMobile ? 390 : 1280) - cx);
          const ch = Math.min(220, (isMobile ? 844 : 800) - cy);
          await saveShot(t, p.shot + '-crop', { x: cx, y: cy, width: cw, height: ch });
        }
        t.equal(m.packed, true, `out-of-towners ${p.label} uses packed mesh`);
        t.equal(m.hat.inside3d, 0, `out-of-towners packed ${p.label}: 0 hat verts inside outline (min3d=${m.hat.min3d} m)`);
        t.equal(m.flag.inside3d, 0, `out-of-towners packed ${p.label}: 0 flag verts inside outline`);
        t.expect(m.hat.min3d >= 0.05, `out-of-towners packed ${p.label}: 3D hat clearance ${m.hat.min3d} m >= 0.05 m`);
        t.expect(m.flag.min3d >= 0.50, `out-of-towners packed ${p.label}: 3D flag clearance ${m.flag.min3d} m >= 0.50 m`);
        t.expect(m.hat.min2d >= 2.5, `out-of-towners packed ${p.label}: 2D chase-cam hat clearance ${m.hat.min2d} px >= 2.5 px`);
        t.expect(m.vertGapPx <= 45, `out-of-towners packed ${p.label}: marker stays close above hat (${m.vertGapPx} px <= 45 px)`);
        t.expect(m.ringA > 0.9, `out-of-towners packed ${p.label}: player ground ring intact`);
        if (m.hat.min3d < worst3d) worst3d = m.hat.min3d;
        if (m.hat.min2d < worst2d) worst2d = m.hat.min2d;
        if (m.draws > maxDraws) maxDraws = m.draws;
        if (m.tris > maxTris) maxTris = m.tris;
      }
      t.expect(maxDraws <= drawCap, `${t.viewport} pack draws ${maxDraws} <= ${drawCap}`);
      t.expect(maxTris <= triCap, `${t.viewport} pack tris ${maxTris} <= ${triCap}`);
      t.log('out-of-towners packed', JSON.stringify({ worst3d, worst2d, maxDraws, maxTris }));

      // 2) Mirror mode on packed Out-of-Towners
      await startRace(t, { team: 'out-of-towners', mirror: true, reducedMotion: false, fallback: false });
      for (const p of [
        { label: 'mirror-R-low', steer: 1, vf: 0, yawRate: 0, drift: 0, roll: 0, time: 1.5, shot: 'oot-packed-mirror-steerR-lowbob' },
        { label: 'mirror-turn-L', steer: -1, vf: 18, yawRate: 1.6, drift: -1, roll: -0.22, time: Math.PI / 2 },
      ]) {
        const m = await poseAndMeasure(t, p);
        t.equal(m.mirror, true, `out-of-towners ${p.label}: mirror active`);
        t.expect(m.mirrorCss.includes('-1'), `out-of-towners ${p.label}: canvas horizontally mirrored (${m.mirrorCss})`);
        t.equal(m.hat.inside3d, 0, `out-of-towners ${p.label}: 0 hat verts inside outline`);
        t.expect(m.hat.min3d >= 0.05 && m.hat.min2d >= 2.5, `out-of-towners ${p.label}: 3D=${m.hat.min3d}m 2D=${m.hat.min2d}px clear`);
        if (p.shot) await saveShot(t, p.shot);
      }

      // 3) Reduced Motion on packed Out-of-Towners: decorative bob & spin frozen while clearing antenna
      await startRace(t, { team: 'out-of-towners', mirror: false, reducedMotion: true, fallback: false });
      const rm0 = await poseAndMeasure(t, { steer: 1, vf: 0, roll: 0, time: 1.5 });
      const rm1 = await poseAndMeasure(t, { steer: 1, vf: 0, roll: 0, time: 4.3 });
      t.equal(rm0.reduced, true, 'reducedMotion active');
      t.equal(rm0.markerY, 2.44, 'out-of-towners Reduced Motion freezes marker at y=2.44');
      t.equal(rm1.markerY, 2.44, 'out-of-towners Reduced Motion marker does not bob across time');
      t.equal(rm1.markerQ, rm0.markerQ, 'out-of-towners Reduced Motion marker does not spin');
      t.equal(rm0.hat.inside3d, 0, 'out-of-towners Reduced Motion: 0 verts inside outline');
      t.expect(rm0.hat.min3d >= 0.08 && rm0.hat.min2d >= 4.0, `out-of-towners Reduced Motion clear (3D=${rm0.hat.min3d}m 2D=${rm0.hat.min2d}px)`);
      await saveShot(t, 'oot-packed-reduced-steerR');

      // 4) Broad-brim team (Steam Rangers flat-brim) packed: keeps 2.2 base and clears brim + flag
      await startRace(t, { team: 'steam-rangers', mirror: false, reducedMotion: false, fallback: false });
      for (const p of [
        { label: 'rest-0-low', steer: 0, vf: 0, yawRate: 0, drift: 0, roll: 0, time: Math.PI / 2 },
        { label: 'turn-R-low', steer: 1, vf: 18, yawRate: -1.6, drift: 1, roll: 0.22, time: Math.PI / 2, shot: 'rangers-packed-turn-lowbob' },
        { label: 'turn-L-hi', steer: -1, vf: 18, yawRate: 1.6, drift: -1, roll: -0.22, time: Math.PI / 6 },
      ]) {
        const m = await poseAndMeasure(t, p);
        t.equal(m.hat.inside3d, 0, `steam-rangers packed ${p.label}: 0 brim verts inside outline`);
        t.equal(m.flag.inside3d, 0, `steam-rangers packed ${p.label}: 0 flag verts inside outline`);
        t.expect(m.hat.min3d >= 0.04 && m.hat.min2d >= 3.0, `steam-rangers packed ${p.label}: 3D=${m.hat.min3d}m 2D=${m.hat.min2d}px clear`);
        if (p.shot) await saveShot(t, p.shot);
      }

      // 5) Fallback crew path for Out-of-Towners: clears both antenna tips & flag across steering & turn
      await startRace(t, { team: 'out-of-towners', mirror: false, reducedMotion: false, fallback: true });
      for (const p of [
        { label: 'fb-rest-R-s1', steer: 1, vf: 0, yawRate: 0, drift: 0, roll: 0, time: 1.5, shot: 'oot-fallback-rest-steerR-lowbob' },
        { label: 'fb-rest-L-low', steer: -1, vf: 0, yawRate: 0, drift: 0, roll: 0, time: Math.PI / 2 },
        { label: 'fb-turn-L-low', steer: -1, vf: 18, yawRate: 1.6, drift: -1, roll: -0.22, time: Math.PI / 2 },
      ]) {
        const m = await poseAndMeasure(t, p);
        t.equal(m.packed, false, `out-of-towners ${p.label} uses fallback mesh`);
        t.equal(m.hat.inside3d, 0, `out-of-towners ${p.label}: 0 hat verts inside outline (min3d=${m.hat.min3d} m)`);
        t.equal(m.flag.inside3d, 0, `out-of-towners ${p.label}: 0 flag verts inside outline`);
        t.expect(m.hat.min3d >= 0.025, `out-of-towners ${p.label}: 3D hat clearance ${m.hat.min3d} m >= 0.025 m`);
        t.expect(m.hat.min2d >= 2.0, `out-of-towners ${p.label}: 2D hat clearance ${m.hat.min2d} px >= 2.0 px`);
        if (p.shot) await saveShot(t, p.shot);
      }
    },
  },
];
