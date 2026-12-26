// W2-B19 (W3-S1-02): Real-browser verification of crew_grip_clearance and crew_jacks_action
// across Traditional (engine-six), Stock (steam-rangers), Modified (trail-shredders), and
// procedural fallback tubs on desktop (Medium) and mobile (Low), including side/chase/shadow
// frames and the 5-stage Jumping Jacks strip with mid-task Pause/Resume and Reduced Motion.
import fs from 'node:fs';
import path from 'node:path';
import { Track } from '../src/js/sim/track.js';
import { rowCourse } from '../src/js/sim/rules-real.js';

const ROW_TRACK = new Track(JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8')));
const ROW_STOPS = rowCourse(ROW_TRACK).stops;

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b19',
);

async function saveShot(t, name) {
  const dir = path.join(SHOT_DIR, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function saveCameraShot(t, name, camFn, args = null) {
  const dir = path.join(SHOT_DIR, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  const pngB64 = await t.page.evaluate(({ fnSrc, arg }) => {
    const a = window.TR_APP.App, gl = a.renderer.gl, cam = a.renderer.camera;
    const savedPos = cam.position.clone(), savedQ = cam.quaternion.clone(), savedFov = cam.fov;
    try {
      const fn = new Function('a', 'cam', 'arg', fnSrc);
      fn(a, cam, arg);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);
      gl.render(a.renderer.scene, cam);
      return gl.domElement.toDataURL('image/png').split(',')[1];
    } finally {
      cam.position.copy(savedPos);
      cam.quaternion.copy(savedQ);
      cam.fov = savedFov;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);
      gl.render(a.renderer.scene, cam);
    }
  }, { fnSrc: camFn, arg: args });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(pngB64, 'base64'));
}

async function touchTap(t, sel) {
  const cdp = await t.page.context().newCDPSession(t.page);
  const b = await t.page.locator(sel).boundingBox();
  const pt = { id: 1, x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

const prefs = async (t, k, v) => {
  await t.game('act', 'menu', 'set', { k, v: String(v) });
  await t.waitFrames(1);
};

// In-page analytic audit matching brickmat.js/shadows.js ZYX rigid shoulder rotation
const measureGripInPage = (t) => t.page.evaluate(() => {
  const a = window.TR_APP.App, r = a.race, v = a.views[r.player];
  const g = v.near, pos = g.attributes.position.array, ap = g.attributes.aPart.array, aa = g.attributes.aArm?.array;
  const uArm = v.mat.uniforms.uArm?.value || [];
  const dm = v.mesh.userData.depthMat;
  const pb = g.userData.pushBars;
  const boxes = [
    [-0.46, 0.915, -0.97, 0.46, 0.965, -0.92],
    [0.42, 0.34, -0.965, 0.46, 0.92, -0.925],
    [-0.46, 0.34, -0.965, -0.42, 0.92, -0.925],
    [0.38, 0.34, -0.96, 0.46, 0.385, -0.78],
    [-0.46, 0.34, -0.96, -0.38, 0.385, -0.78],
    [0.45, 0.835, -0.95, 0.485, 0.885, -0.28],
    [-0.485, 0.835, -0.95, -0.45, 0.885, -0.28],
    [0.45, 0.54, -0.32, 0.48, 0.845, -0.28],
    [-0.48, 0.54, -0.32, -0.45, 0.845, -0.28],
    [0.39, 0.84, -0.64, 0.46, 0.88, -0.60],
    [-0.46, 0.84, -0.64, -0.39, 0.88, -0.60],
    [0.37, 0.54, -0.32, 0.46, 0.58, -0.28],
    [-0.46, 0.54, -0.32, -0.37, 0.58, -0.28],
  ];
  const minBar = (x, y, z) => {
    let d = Infinity;
    for (const b of boxes) {
      const dx = Math.max(b[0] - x, 0, x - b[3]), dy = Math.max(b[1] - y, 0, y - b[4]), dz = Math.max(b[2] - z, 0, z - b[5]);
      const dd = Math.hypot(dx, dy, dz);
      if (dd < d) d = dd;
    }
    return d;
  };
  const distBoxBox = (a, b) => Math.hypot(
    Math.max(b[0] - a[3], 0, a[0] - b[3]),
    Math.max(b[1] - a[4], 0, a[1] - b[4]),
    Math.max(b[2] - a[5], 0, a[2] - b[5]),
  );
  const minBoxBar = (a) => {
    let d = Infinity;
    for (const b of boxes) {
      const dd = distBoxBox(a, b);
      if (dd < d) d = dd;
    }
    return d;
  };
  const evalArm = (lx, ly, lz, shX, shY, shZ, rx, ry, rz) => {
    let qx = lx - shX, qy = ly - shY, qz = lz - shZ;
    const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
    let t = qy * cx - qz * sx; qz = qy * sx + qz * cx; qy = t;
    t = qx * cy + qz * sy; qz = -qx * sy + qz * cy; qx = t;
    t = qx * cz - qy * sz; qy = qx * sz + qy * cz; qx = t;
    return [shX + qx, shY + qy, shZ + qz];
  };
  const packed = !!g.index;
  const rxB = packed ? 0.425 : 0.42, rzB = packed ? 0.875 : 0.86;
  const v3 = new window.THREE.Vector3();
  const perAtt = [];
  for (let i = 0; i < 4; i++) {
    const freeSlot = i % 2 === 0 ? i * 2 + 1 : i * 2;
    const carrySlot = i % 2 === 0 ? i * 2 : i * 2 + 1;
    const af = uArm[freeSlot], ac = uArm[carrySlot], mT = v.mat.uniforms.uParts.value[11 + i * 3];
    let vertGap = Infinity, bowl = Infinity;
    let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
    for (let idx = 0; idx < ap.length; idx++) {
      if (Math.round(aa[idx * 4 + 3]) !== freeSlot + 1) continue;
      const lx = pos[idx * 3], ly = pos[idx * 3 + 1], lz = pos[idx * 3 + 2];
      if (lz < 0.25) continue;
      const [ex, ey, ez] = evalArm(lx, ly, lz, aa[idx * 4], aa[idx * 4 + 1], aa[idx * 4 + 2], af.x, af.y, af.z);
      v3.set(ex, ey, ez).applyMatrix4(mT);
      if (v3.x < mnx) mnx = v3.x; if (v3.x > mxx) mxx = v3.x;
      if (v3.y < mny) mny = v3.y; if (v3.y > mxy) mxy = v3.y;
      if (v3.z < mnz) mnz = v3.z; if (v3.z > mxz) mxz = v3.z;
      const db = minBar(v3.x, v3.y, v3.z);
      if (db < vertGap) vertGap = db;
      if (v3.y >= 0.42 && v3.y <= 1.05) {
        const bc = (Math.hypot(v3.x / rxB, v3.z / rzB) - 1) * Math.min(rxB, rzB);
        if (bc < bowl) bowl = bc;
      }
    }
    const boxGap = minBoxBar([mnx, mny, mnz, mxx, mxy, mxz]);
    perAtt.push({
      i,
      gapMm: +(boxGap * 1000).toFixed(2),
      vertGapMm: +(vertGap * 1000).toFixed(2),
      bowlCm: +(bowl * 100).toFixed(2),
      freeNorm: +Math.hypot(af.x, af.y, af.z).toFixed(3),
      carryNorm: +Math.hypot(ac.x, ac.y, ac.z).toFixed(3),
    });
  }
  return {
    packed,
    partsCount: v.mat.uniforms.uParts.value.length,
    armsCount: uArm.length,
    depthSharesParts: !!(dm && dm.uniforms.uParts === v.mat.uniforms.uParts),
    depthSharesArm: !!(dm && dm.uniforms.uArm === v.mat.uniforms.uArm),
    depthHasArmGLSL: !!(dm && dm.vertexShader.includes('uArm[') && dm.vertexShader.includes('aArm')),
    hasPushBars: !!(pb && pb.count > 0),
    draws: a.renderer.info.draws,
    tris: a.renderer.info.tris,
    perAtt,
    arms: uArm.map((u) => [+u.x.toFixed(3), +u.y.toFixed(3), +u.z.toFixed(3)]),
  };
});

export const tests = [
  {
    name: 'w2-b19 W3-S1-02 (crew_grip_clearance): packed Traditional/Stock/Modified & fallback grips, shadow depth parity, orbit release, and side/chase/shadow views',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      const isMob = t.viewport === 'mobile';
      const maxD = isMob ? 120 : 200;
      const maxT = isMob ? 120000 : 450000;

      // 1) Packed Traditional (engine-six) in full 8-tub field: still, launch, boost, turns, shadow & orbit release
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(3);

      const still = await measureGripInPage(t);
      t.log('engineSixStill', JSON.stringify(still));
      t.equal(still.packed, true, 'packed crew active');
      t.equal(still.partsCount, 24, 'MAX_PARTS remains 24');
      t.equal(still.armsCount, 8, '8 analytic arm slots');
      t.equal(still.depthSharesParts, true, 'depthMat shares uParts uniform ref');
      t.equal(still.depthSharesArm, true, 'depthMat shares uArm uniform ref');
      t.equal(still.depthHasArmGLSL, true, 'depthMat executes armVsBody shader');
      t.equal(still.hasPushBars, true, 'packed tub carries inset push handles');
      t.expect(still.draws <= maxD, `still draws ${still.draws} <= ${maxD}`);
      t.expect(still.tris <= maxT, `still tris ${still.tris} <= ${maxT}`);
      for (const a of still.perAtt) {
        t.expect(a.gapMm <= 5, `still att${a.i} grip gap ${a.gapMm} mm <= 5 mm`);
        t.expect(a.bowlCm >= 0.5, `still att${a.i} bowl clearance ${a.bowlCm} cm >= 0.5 cm`);
        t.expect(a.carryNorm < 0.001, `still att${a.i} carry arm at rest (${a.carryNorm})`);
      }

      // Close side view at rest showing both side & rear handles + free hands gripping + outer item carry
      await saveCameraShot(t, 'w2-b19-grip-side-still', `
        const k = a.race.karts[a.race.player], v = a.views[a.race.player], e = v.mesh.matrix.elements;
        const m = ${isMob ? 1.55 : 1};
        cam.fov = 38;
        cam.position.set(k.x - e[0] * 2.9 * m - e[8] * 1.9 * m, k.y + 1.38 * Math.sqrt(m), k.z - e[2] * 2.9 * m - e[10] * 1.9 * m);
        cam.lookAt(k.x, k.y + 0.85, k.z - e[10] * 0.45);
      `);

      // Launch + boosted full-lock right turn
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false });
      await t.game('step', 45);
      await t.game('act', 'input', { steer: -1, push: 1, brake: false, hop: false });
      await t.page.evaluate(() => { window.TR_APP.App.race.karts[window.TR_APP.App.race.player].boostT = 0.8; });
      await t.game('step', 30);
      await t.waitFrames(3);

      const turnR = await measureGripInPage(t);
      t.log('engineSixTurnR', JSON.stringify(turnR));
      t.expect(turnR.draws <= maxD, `turnR draws ${turnR.draws} <= ${maxD}`);
      t.expect(turnR.tris <= maxT, `turnR tris ${turnR.tris} <= ${maxT}`);
      for (const a of turnR.perAtt) {
        t.expect(a.gapMm <= 5, `turnR att${a.i} grip gap ${a.gapMm} mm <= 5 mm`);
        t.expect(a.bowlCm >= 0.5, `turnR att${a.i} bowl clearance ${a.bowlCm} cm >= 0.5 cm`);
      }

      // Live chase view + close boosted-turn side view + sun-shadow view (showing matched articulated shadow!)
      await saveShot(t, 'w2-b19-grip-chase');
      await saveCameraShot(t, 'w2-b19-grip-side-turn', `
        const k = a.race.karts[a.race.player], v = a.views[a.race.player], e = v.mesh.matrix.elements;
        const m = ${isMob ? 1.55 : 1};
        cam.fov = 38;
        cam.position.set(k.x + e[0] * 3.0 * m - e[8] * 1.8 * m, k.y + 1.38 * Math.sqrt(m), k.z + e[2] * 3.0 * m - e[10] * 1.8 * m);
        cam.lookAt(k.x, k.y + 0.85, k.z - e[10] * 0.45);
      `);
      await saveCameraShot(t, 'w2-b19-grip-shadow-cast', `
        const k = a.race.karts[a.race.player], v = a.views[a.race.player], e = v.mesh.matrix.elements;
        const m = ${isMob ? 1.45 : 1};
        cam.fov = 42;
        cam.position.set(k.x + e[0] * 2.4 * m - e[8] * 3.6 * m, k.y + 2.8 * Math.sqrt(m), k.z + e[2] * 2.4 * m - e[10] * 3.6 * m);
        cam.lookAt(k.x, k.y + 0.45, k.z);
      `);

      // Full-lock left turn
      await t.game('act', 'input', { steer: 1, push: 1, brake: false, hop: false });
      await t.game('step', 30);
      await t.waitFrames(2);
      const turnL = await measureGripInPage(t);
      for (const a of turnL.perAtt) {
        t.expect(a.gapMm <= 5, `turnL att${a.i} grip gap ${a.gapMm} mm <= 5 mm`);
        t.expect(a.bowlCm >= 0.5, `turnL att${a.i} bowl clearance ${a.bowlCm} cm >= 0.5 cm`);
      }

      // Circle -> Push transition: verify clean mid-orbit arm release and push reacquire
      await t.page.evaluate(() => {
        const a = window.TR_APP.App, k = a.race.karts[a.race.player];
        k.state = 'circle'; k.stateT = 0.7;
      });
      await t.game('step', 1);
      await t.waitFrames(2);
      const inOrbit = await measureGripInPage(t);
      t.log('engineSixOrbit', JSON.stringify(inOrbit.arms));
      for (const a of inOrbit.perAtt) t.expect(a.freeNorm < 0.01, `mid-orbit att${a.i} released free arm (${a.freeNorm})`);
      await t.game('step', 50);
      await t.waitFrames(2);
      const afterOrbit = await measureGripInPage(t);
      for (const a of afterOrbit.perAtt) {
        t.expect(a.gapMm <= 5, `post-orbit att${a.i} reacquired grip (${a.gapMm} mm)`);
        t.expect(a.freeNorm > 0.05, `post-orbit att${a.i} active arm solve (${a.freeNorm})`);
      }

      // 2) Packed Stock (steam-rangers) & Modified (trail-shredders)
      for (const [teamId, shotName] of [
        ['steam-rangers', 'w2-b19-grip-stock-side'],
        ['trail-shredders', 'w2-b19-grip-modified-side'],
      ]) {
        await t.game('newGame', { track: 'bathhouse-row', team: teamId, classId: 'soak', paused: true, seed: 42 });
        await t.game('act', 'skipCountdown');
        await t.game('act', 'input', { steer: -1, push: 1, brake: false, hop: false });
        await t.game('step', 45);
        await t.waitFrames(2);
        const st = await measureGripInPage(t);
        t.log(`grip_${teamId}`, JSON.stringify(st.perAtt));
        t.equal(st.packed, true, `${teamId} packed active`);
        for (const a of st.perAtt) {
          t.expect(a.gapMm <= 5, `${teamId} att${a.i} grip gap ${a.gapMm} mm <= 5 mm`);
          t.expect(a.bowlCm >= 0.5, `${teamId} att${a.i} bowl clearance ${a.bowlCm} cm >= 0.5 cm`);
        }
        await saveCameraShot(t, shotName, `
          const k = a.race.karts[a.race.player], v = a.views[a.race.player], e = v.mesh.matrix.elements;
          const m = ${isMob ? 1.55 : 1};
          cam.fov = 38;
          cam.position.set(k.x + e[0] * 3.0 * m - e[8] * 1.9 * m, k.y + 1.38 * Math.sqrt(m), k.z + e[2] * 3.0 * m - e[10] * 1.9 * m);
          cam.lookAt(k.x, k.y + 0.85, k.z - e[10] * 0.45);
        `);
      }

      // 3) Procedural fallback repeat (packed team omitted)
      await t.page.evaluate(async () => {
        const saved = window.TR_CREW.teams['engine-six'];
        delete window.TR_CREW.teams['engine-six'];
        try {
          await window.__game.newGame({ track: 'bathhouse-row', team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
          window.__game.act('skipCountdown');
          window.__game.act('input', { steer: -1, push: 1, brake: false, hop: false });
          window.__game.step(40);
        } finally {
          window.TR_CREW.teams['engine-six'] = saved;
        }
      });
      await t.waitFrames(2);
      const fb = await measureGripInPage(t);
      t.log('fallbackGrip', JSON.stringify(fb));
      t.equal(fb.packed, false, 'procedural fallback active');
      t.equal(fb.depthSharesArm, true, 'fallback depthMat shares uArm ref');
      for (const a of fb.perAtt) {
        t.expect(a.gapMm <= 5, `fallback att${a.i} grip gap ${a.gapMm} mm <= 5 mm`);
        t.expect(a.bowlCm >= 0.5, `fallback att${a.i} bowl clearance ${a.bowlCm} cm >= 0.5 cm`);
      }
      await saveCameraShot(t, 'w2-b19-grip-fallback-side', `
        const k = a.race.karts[a.race.player], v = a.views[a.race.player], e = v.mesh.matrix.elements;
        const m = ${isMob ? 1.55 : 1};
        cam.fov = 38;
        cam.position.set(k.x + e[0] * 3.0 * m - e[8] * 1.9 * m, k.y + 1.38 * Math.sqrt(m), k.z + e[2] * 3.0 * m - e[10] * 1.9 * m);
        cam.lookAt(k.x, k.y + 0.85, k.z - e[10] * 0.45);
      `);
    },
  },
  {
    name: 'w2-b19 W3-S1-02 (crew_jacks_action): Row heat Jumping Jacks 6 presses with Pause/Resume interruption, 5-stage image strip, and Reduced Motion parity',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      const mobile = t.viewport === 'mobile';
      await prefs(t, 'sound', false);

      const inspectJacks = () => t.page.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
        const uArm = v.mat.uniforms.uArm.value.map((u) => [+u.x.toFixed(3), +u.y.toFixed(3), +u.z.toFixed(3)]);
        const attY = +v.mat.uniforms.uParts.value[11].elements[13].toFixed(4);
        const flagYaw = +v.mat.uniforms.uParts.value[5].elements[2].toFixed(4);
        return {
          state: k.state,
          paused: a.paused,
          task: k.task ? { id: k.task.id, n: k.task.n, t: +k.task.t.toFixed(3), actT: +(k.task.actT ?? 99).toFixed(3) } : null,
          attY,
          flagYaw,
          uArm,
          hudTime: document.querySelector('.hud-task .t-time')?.textContent || '',
        };
      });

      const pressPush = async () => {
        if (mobile) {
          await touchTap(t, '#t-push');
        } else {
          await t.page.keyboard.down('ArrowUp');
        }
        await t.game('step', 1);
        if (!mobile) await t.page.keyboard.up('ArrowUp');
        await t.waitFrames(2);
      };

      const jacksSideCam = `
        const k = a.race.karts[a.race.player], v = a.views[a.race.player], e = v.mesh.matrix.elements;
        const m = ${mobile ? 1.85 : 1.15};
        cam.fov = 40;
        cam.position.set(k.x - e[0] * 2.1 * m - e[8] * 3.3 * m, k.y + 1.65 * Math.sqrt(m), k.z - e[2] * 2.1 * m - e[10] * 3.3 * m);
        cam.lookAt(k.x, k.y + 1.15, k.z - e[10] * 0.65);
      `;

      const peakArmsByMode = {};
      for (const reduced of [false, true]) {
        await prefs(t, 'reducedMotion', reduced);
        await prefs(t, 'autoPush', false);
        await t.game('newGame', {
          mode: 'row', track: 'bathhouse-row', team: 'engine-six',
          heatTeams: ['engine-six', 'lather-linen'], label: 'Semifinal',
          tasks: ['ring', 'toss', 'jacks'], seed: 7, paused: true,
        });
        await t.game('act', 'skipCountdown');
        await t.page.evaluate(() => {
          const r = window.TR_APP.App.race, k = r.karts[r.player];
          k.stopDone[0] = true; k.stopDone[1] = true;
        });
        await t.game('act', 'teleport', ROW_STOPS[2], 0);
        await t.game('step', 2);
        await t.waitFrames(2);

        // Stage 1: Entry (min braced pose)
        const sEntry = await inspectJacks();
        t.log(`jacks_entry_rm_${reduced}`, JSON.stringify(sEntry));
        t.equal(sEntry.task?.id, 'jacks', `reduced=${reduced} entered Jumping Jacks`);
        t.equal(sEntry.task?.n, 0, `reduced=${reduced} entry n=0`);
        for (let sl = 0; sl < 8; sl++) {
          t.expect(Math.abs(sEntry.uArm[sl][0] - 0.72) < 0.01, `reduced=${reduced} entry slot ${sl} braced low (${sEntry.uArm[sl][0]})`);
        }
        if (!reduced) await saveCameraShot(t, 'w2-b19-jacks-1-entry', jacksSideCam);

        // Presses 1, 2, 3 -> Stage 2: Peak (max overhead V pose)
        for (let p = 1; p <= 3; p++) {
          await pressPush();
          const sp = await inspectJacks();
          t.equal(sp.task?.n, p, `reduced=${reduced} press ${p} -> n=${p}`);
          if (p === 3) {
            t.log(`jacks_peak_rm_${reduced}`, JSON.stringify(sp));
            t.expect(sp.attY > sEntry.attY + 0.2, `reduced=${reduced} peak lifts runners (${sEntry.attY} -> ${sp.attY})`);
            for (let sl = 0; sl < 8; sl++) {
              t.expect(sp.uArm[sl][0] < -1.2, `reduced=${reduced} peak slot ${sl} raised overhead (${sp.uArm[sl][0]})`);
            }
            peakArmsByMode[String(reduced)] = sp.uArm;
            if (!reduced) await saveCameraShot(t, 'w2-b19-jacks-2-peak', jacksSideCam);
          }
        }

        // Stage 3: Mid-task Pause interruption -> pose & count & timer freeze identically
        const beforePause = await inspectJacks();
        if (mobile) await t.page.locator('#t-pause').click();
        else await t.page.keyboard.press('Escape');
        await t.waitFrames(4);
        const whilePaused = await inspectJacks();
        t.log(`jacks_paused_rm_${reduced}`, JSON.stringify(whilePaused));
        t.equal(whilePaused.paused, true, `reduced=${reduced} paused mid-task`);
        t.equal(whilePaused.task?.n, 3, `reduced=${reduced} count frozen at 3`);
        t.equal(whilePaused.task?.t, beforePause.task?.t, `reduced=${reduced} timer frozen`);
        t.equal(JSON.stringify(whilePaused.uArm), JSON.stringify(beforePause.uArm), `reduced=${reduced} uArm frozen during pause`);
        if (!reduced) await saveCameraShot(t, 'w2-b19-jacks-3-paused', jacksSideCam);

        // Stage 4: Resume -> zero phantom presses
        await t.game('act', 'menu', 'resume');
        await t.waitFrames(2);
        await t.page.evaluate(() => { window.TR_APP.App.resumeT = 0; window.TR_APP.App.hud.clearCall(); });
        await t.game('step', 1);
        await t.waitFrames(2);
        const afterResume = await inspectJacks();
        t.equal(afterResume.paused, false, `reduced=${reduced} resumed`);
        t.equal(afterResume.task?.n, 3, `reduced=${reduced} resume adds 0 phantom presses`);
        if (!reduced) await saveCameraShot(t, 'w2-b19-jacks-4-resumed', jacksSideCam);

        // Presses 4, 5, 6 -> Complete task & exit back to pushing with grips reacquired
        for (let p = 4; p <= 6; p++) {
          await pressPush();
          if (p < 6) {
            const sp = await inspectJacks();
            t.equal(sp.task?.n, p, `reduced=${reduced} press ${p} -> n=${p}`);
          }
        }
        await t.game('step', 6);
        await t.waitFrames(2);
        const sExit = await inspectJacks();
        t.log(`jacks_exit_rm_${reduced}`, JSON.stringify(sExit));
        t.equal(sExit.state, 'run', `reduced=${reduced} exited Jumping Jacks into run`);
        t.equal(sExit.task, null, `reduced=${reduced} task cleared`);
        const exitGrip = await measureGripInPage(t);
        for (const a of exitGrip.perAtt) {
          t.expect(a.gapMm <= 5, `reduced=${reduced} exit att${a.i} reacquired push grip (${a.gapMm} mm)`);
        }
        if (!reduced) await saveCameraShot(t, 'w2-b19-jacks-5-exit', jacksSideCam);
      }

      t.equal(
        JSON.stringify(peakArmsByMode.true),
        JSON.stringify(peakArmsByMode.false),
        'Reduced Motion preserves exact Jumping Jacks peak arm articulation',
      );
      await prefs(t, 'reducedMotion', false);
    },
  },
];
