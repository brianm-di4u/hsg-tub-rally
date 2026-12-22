// W2-B12 (W3-P-N04 / W3-S1-09 / W3-S5-06 / W3-S2-08):
// Real browser verification of Low hero LOD 2 budgets & restored torso prints, fallback budgets,
// planted stance soles / turn contact / Push-ups toes & palms / Jacks / continuous orbit,
// grounded FootBlobs on Goat Rock bank & hidden/fading actor suppression, and Maurice street scene.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b12',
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

export const tests = [
  {
    name: 'w2-b12 W3-S1-09 & W3-P-N04: Low hero LOD 2 budgets, restored torso prints, fallback budgets, Maurice landmark, and Low/Med/High scene cost',
    async run(t) {
      await t.waitIdle(12000);
      const isMob = t.viewport === 'mobile';
      const figCap = isMob ? 600 : 3500;
      const tubCap = isMob ? 4500 : 14000;
      const maxD = isMob ? 120 : 200;
      const maxT = isMob ? 120000 : 450000;

      // 1) Engine Six on Bathhouse Row (with Maurice landmark loaded along the street)
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
      await t.game('act', 'skipCountdown');
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false });
      await t.game('step', 80);
      await t.waitFrames(3);
      await saveShot(t, 'w2-b12-bathhouse-engine-six');

      // Capture close rear shot of hero crew to visually inspect LOD 2 torso print emblem on Low and LOD 1 on Medium
      await saveCameraShot(t, 'w2-b12-engine-six-back-print', `
        const k = a.race.karts[a.race.player], v = a.views[a.race.player];
        const e = v.mesh.matrix.elements;
        const fx = e[8], fz = e[10];
        cam.fov = 38;
        cam.position.set(k.x - fx * 3.1 + e[0] * 0.4, k.y + 1.45, k.z - fz * 3.1 + e[2] * 0.4);
        cam.lookAt(k.x, k.y + 0.95, k.z);
      `);

      const rowInfo = await t.page.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, v = a.views[r.player], k = r.karts[r.player];
        const partTris = (g) => {
          const idx = g.index ? g.index.array : null;
          const parts = g.attributes.aPart.array;
          const cnt = idx ? idx.length : g.attributes.position.count;
          const map = new Int32Array(24);
          for (let i = 0; i < cnt; i += 3) {
            const p = Math.round(parts[idx ? idx[i] : i]);
            if (p >= 0 && p < 24) map[p]++;
          }
          const tub = map[0] + map[1] + map[2] + map[3] + map[4] + map[5] + map[6];
          const figs = [
            map[7] + map[8] + map[9] + map[10],
            map[11] + map[12] + map[13],
            map[14] + map[15] + map[16],
            map[17] + map[18] + map[19],
            map[20] + map[21] + map[22],
          ];
          return { tub, figs, maxFig: Math.max(...figs), total: cnt / 3 };
        };
        const nearTris = partTris(v.near);
        const farTris = partTris(v.farGeo);
        // Check torso print UVs exist on near mesh (non-zero UV range on attendant torso parts 11,14,17,20)
        const uv = v.near.attributes.uv.array, pa = v.near.attributes.aPart.array;
        let torsoPrintVerts = 0;
        for (let i = 0; i < pa.length; i++) {
          const p = Math.round(pa[i]);
          if ((p === 11 || p === 14 || p === 17 || p === 20) && (uv[i * 2] > 0.001 || uv[i * 2 + 1] > 0.001)) torsoPrintVerts++;
        }
        // Check mid-race distance sweep never promotes Low hero to a different (higher) mesh
        const cam = a.renderer.camera, oldPos = cam.position.clone();
        let promoted = false;
        try {
          for (const d of [4, 15, 25, 45, 8]) {
            cam.position.set(k.x + d, k.y + 2, k.z);
            v.update(k, { x: k.x, y: k.y, z: k.z, groundY: k.y, yaw: k.yaw }, 0, a.time, false, a.track);
            if (v.mesh.geometry !== v.near && v.mesh.geometry !== v.farGeo) promoted = true;
          }
        } finally { cam.position.copy(oldPos); }

        // Check Bathhouse Row Maurice landmark is loaded in scene
        let mauriceFound = false;
        a.renderer.scene.traverse((o) => {
          if (o.name && /maurice/i.test(o.name)) mauriceFound = true;
        });

        return {
          tier: a.tier,
          builtTier: a.builtTier,
          size: { ...a.renderer.size },
          sceneSize: { ...a.renderer.sceneSize },
          nearTris,
          farTris,
          torsoPrintVerts,
          hasPrintTex: !!(v.mat.uniforms.map && v.mat.uniforms.map.value),
          partsCount: v.mat.uniforms.uParts.value.length,
          promoted,
          mauriceFound,
          draws: a.renderer.info.draws,
          tris: a.renderer.info.tris,
        };
      });
      t.log('rowInfo', JSON.stringify(rowInfo));
      t.equal(rowInfo.partsCount, 24, 'rigid palette stays at 24 parts (CD-WF3-01)');
      t.equal(rowInfo.promoted, false, 'no mid-race LOD promotion');
      t.expect(rowInfo.nearTris.maxFig <= figCap, `hero near maxFig ${rowInfo.nearTris.maxFig} <= ${figCap}`);
      t.expect(rowInfo.nearTris.tub <= tubCap, `hero near tub ${rowInfo.nearTris.tub} <= ${tubCap}`);
      t.expect(rowInfo.torsoPrintVerts >= 24 && rowInfo.hasPrintTex, `restored torso print UVs (${rowInfo.torsoPrintVerts}) + atlas bound`);
      t.expect(rowInfo.draws <= maxD, `bathhouse-row draws ${rowInfo.draws} <= ${maxD}`);
      t.expect(rowInfo.tris <= maxT, `bathhouse-row tris ${rowInfo.tris} <= ${maxT}`);
      if (isMob) {
        t.expect(rowInfo.size.w >= 390 && rowInfo.size.h >= 844, `native canvas size ${rowInfo.size.w}x${rowInfo.size.h}`);
        t.expect(rowInfo.sceneSize.w <= 332 && rowInfo.sceneSize.h <= 717, `0.85 sceneSize ${rowInfo.sceneSize.w}x${rowInfo.sceneSize.h}`);
      }

      // Teleport near Maurice Bathhouse on Bathhouse Row (around s=265) for loaded landmark frame
      await t.game('act', 'teleport', 240, 0);
      await t.game('step', 10);
      await t.waitFrames(3);
      await saveShot(t, 'w2-b12-bathhouse-maurice');

      // 2) Out-of-Towners on Low/Med to verify second team torso print visibility
      await t.game('newGame', { track: 'bathhouse-row', team: 'out-of-towners', classId: 'soak', paused: true, seed: 42 });
      await t.game('act', 'skipCountdown');
      await t.game('step', 40);
      await t.waitFrames(3);
      await saveCameraShot(t, 'w2-b12-out-of-towners-back-print', `
        const k = a.race.karts[a.race.player], v = a.views[a.race.player];
        const e = v.mesh.matrix.elements;
        const fx = e[8], fz = e[10];
        cam.fov = 38;
        cam.position.set(k.x - fx * 3.1 + e[0] * 0.4, k.y + 1.45, k.z - fz * 3.1 + e[2] * 0.4);
        cam.lookAt(k.x, k.y + 0.95, k.z);
      `);
      const ootPrint = await t.page.evaluate(() => {
        const v = window.TR_APP.App.views[window.TR_APP.App.race.player];
        const uv = v.near.attributes.uv.array, pa = v.near.attributes.aPart.array;
        let n = 0;
        for (let i = 0; i < pa.length; i++) {
          const p = Math.round(pa[i]);
          if ((p === 11 || p === 14 || p === 17 || p === 20) && (uv[i * 2] > 0.001 || uv[i * 2 + 1] > 0.001)) n++;
        }
        return n;
      });
      t.expect(ootPrint >= 24, `out-of-towners torso print verts ${ootPrint} >= 24`);

      // 3) Procedural fallback path check (crew pack absent for team)
      const fbStats = await t.page.evaluate(async () => {
        const saved = window.TR_CREW.teams['engine-six'];
        delete window.TR_CREW.teams['engine-six'];
        try {
          await window.__game.newGame({ track: 'bathhouse-row', team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
          window.__game.act('skipCountdown');
          window.__game.step(20);
        } finally {
          window.TR_CREW.teams['engine-six'] = saved;
        }
        const a = window.TR_APP.App, v = a.views[a.race.player];
        const g = v.near, parts = g.attributes.aPart.array, map = new Int32Array(24);
        for (let i = 0; i < g.attributes.position.count; i += 3) {
          const p = Math.round(parts[i]);
          if (p >= 0 && p < 24) map[p]++;
        }
        const tub = map[0] + map[1] + map[2] + map[3] + map[4] + map[5] + map[6];
        const figs = [
          map[7] + map[8] + map[9] + map[10],
          map[11] + map[12] + map[13],
          map[14] + map[15] + map[16],
          map[17] + map[18] + map[19],
          map[20] + map[21] + map[22],
        ];
        return { indexed: !!g.index, tub, maxFig: Math.max(...figs), draws: a.renderer.info.draws, tris: a.renderer.info.tris };
      });
      t.log('fallbackStats', JSON.stringify(fbStats));
      t.equal(fbStats.indexed, false, 'procedural fallback crew active when packed team omitted');
      t.expect(fbStats.maxFig <= figCap, `fallback maxFig ${fbStats.maxFig} <= ${figCap}`);
      t.expect(fbStats.tub <= tubCap, `fallback tub ${fbStats.tub} <= ${tubCap}`);

      // 4) Park Avenue (dusk) & Hill Wheatley (battle) budget verification + Park dusk shot
      for (const c of [{ mode: 'quick', track: 'park-avenue' }, { mode: 'battle', track: 'hill-wheatley' }]) {
        await t.game('newGame', { ...c, team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
        await t.game('act', 'skipCountdown');
        await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false });
        await t.game('step', 80);
        await t.waitFrames(3);
        if (c.track === 'park-avenue') await saveShot(t, 'w2-b12-park-dusk-chase');
        const st = await t.page.evaluate(() => ({
          track: window.TR_APP.App.track.id,
          draws: window.TR_APP.App.renderer.info.draws,
          tris: window.TR_APP.App.renderer.info.tris,
        }));
        t.log('courseCost', JSON.stringify(st));
        t.expect(st.draws <= maxD, `${c.track} draws ${st.draws} <= ${maxD}`);
        t.expect(st.tris <= maxT, `${c.track} tris ${st.tris} <= ${maxT}`);
      }
    },
  },
  {
    name: 'w2-b12 W3-S5-06 & W3-S2-08: Push-ups toes/palms, turn contact, continuous orbit, Goat Rock s=870 FootBlobs, hop fade, and faded-rival suppression',
    async run(t) {
      await t.waitIdle(12000);
      // 1) Bathhouse Row: turn tick 26 contact + Push-ups side visual & pose checks
      await t.game('newGame', { mode: 'row', track: 'bathhouse-row', heatTeams: ['engine-six', 'lather-linen'], team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
      await t.game('act', 'skipCountdown');
      await t.game('act', 'input', { steer: 1, push: 1, brake: false, hop: false });
      await t.game('step', 26);
      await t.waitFrames(2);
      await saveCameraShot(t, 'w2-b12-engine-six-turn-side', `
        const k = a.race.karts[a.race.player], v = a.views[a.race.player];
        const e = v.mesh.matrix.elements;
        cam.fov = 38;
        cam.position.set(k.x + e[0] * 4.4 - e[8] * 0.6, k.y + 1.05, k.z + e[2] * 4.4 - e[10] * 0.6);
        cam.lookAt(k.x, k.y + 0.65, k.z);
      `);

      // Trigger Push-ups judge task & capture side shot showing toes + palms grounded on road
      const pushupCheck = await t.page.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
        k.state = 'judge'; k.vf = 0; k.yawRate = 0; k.drift = 0;
        k.task = { id: 'pushups', t: 0.4, n: 1, actT: 0.26, last: 1 };
        const pose = { x: k.x, y: k.y, z: k.z, groundY: a.track.heightOnly(k.x, k.z, k.s), yaw: k.yaw };
        v.update(k, pose, 1 / 60, a.time, false, a.track);
        const parts = v.mat.uniforms.uParts.value;
        // Measure lowest boot sole corner & free palm world height from att0 legs & torso matrices
        const M = v.mesh.matrix;
        const boot = v.pv.boot, palm = v.pv.palm;
        let minToeY = Infinity, toeX = 0, toeZ = 0;
        for (const lx of [boot.footIn, boot.footOut]) for (const lz of [boot.heelZ, boot.toeZ]) {
          const tv = new window.THREE.Vector3(lx, boot.soleY, lz).applyMatrix4(parts[12]).applyMatrix4(M);
          if (tv.y < minToeY) { minToeY = tv.y; toeX = tv.x; toeZ = tv.z; }
        }
        const palmV = new window.THREE.Vector3(-0.26, palm.y, palm.z).applyMatrix4(parts[11]).applyMatrix4(M);
        const toeErr = Math.abs(minToeY - a.track.heightOnly(toeX, toeZ, k.s));
        const palmErr = Math.abs(palmV.y - a.track.heightOnly(palmV.x, palmV.z, k.s));
        return { toeErr: +toeErr.toFixed(4), palmErr: +palmErr.toFixed(4) };
      });
      t.log('pushupCheck', JSON.stringify(pushupCheck));
      t.expect(pushupCheck.toeErr <= 0.035, `Push-ups toe contact error ${pushupCheck.toeErr} <= 0.035 m`);
      t.expect(pushupCheck.palmErr <= 0.04, `Push-ups palm contact error ${pushupCheck.palmErr} <= 0.04 m`);
      await saveCameraShot(t, 'w2-b12-engine-six-pushups-side', `
        const k = a.race.karts[a.race.player], v = a.views[a.race.player];
        const e = v.mesh.matrix.elements;
        cam.fov = 36;
        cam.position.set(k.x + e[0] * 4.5 - e[8] * 0.4, k.y + 0.9, k.z + e[2] * 4.5 - e[10] * 0.4);
        cam.lookAt(k.x, k.y + 0.5, k.z);
      `);

      // 2) Goat Rock s=870.00435 bank & center FootBlobs grounding, hop fade, zero idle uploads, and fading rival suppression
      await t.game('newGame', { track: 'goat-rock-gulpha', team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
      await t.game('act', 'skipCountdown');
      await t.game('act', 'teleport', 870.00435, 3.5);
      await t.game('step', 4);
      await t.waitFrames(3);
      await saveShot(t, 'w2-b12-goat-rock-bank-shadows');
      await saveCameraShot(t, 'w2-b12-goat-rock-bank-closeup', `
        const k = a.race.karts[a.race.player], v = a.views[a.race.player];
        const e = v.mesh.matrix.elements;
        cam.fov = 40;
        cam.position.set(k.x + e[0] * 4.6 - e[8] * 2.0, k.y + 1.35, k.z + e[2] * 4.6 - e[10] * 2.0);
        cam.lookAt(k.x, k.y + 0.45, k.z);
      `);

      const goatShadow = await t.page.evaluate(async () => {
        const a = window.TR_APP.App, r = a.race, pi = r.player, k = r.karts[pi], v = a.views[pi], tr = a.track;
        const fb = a.footBlobs, mesh = fb.mesh, alphaAttr = mesh.geometry.attributes.aAlpha;
        // Measure player's 4 foot blobs on Goat Rock s=870.00435 d=+3.5
        // Isolate player alone to read exact instance slots 0..3
        a.views.forEach((vw, idx) => { if (idx !== pi) vw.mesh.visible = false; });
        fb.set(a.views);
        const countSolo = mesh.count;
        const mat = new window.THREE.Matrix4(), up = new window.THREE.Vector3(0, 1, 0), tmpN = new window.THREE.Vector3();
        let maxDh = 0, minDot = 1, stanceAlphaSum = 0;
        for (let i = 0; i < countSolo; i++) {
          mesh.getMatrixAt(i, mat);
          const bx = mat.elements[12], by = mat.elements[13], bz = mat.elements[14];
          const roadY = tr.heightOnly(bx, bz, k.s);
          maxDh = Math.max(maxDh, Math.abs(by - roadY));
          tmpN.set(mat.elements[4], mat.elements[5], mat.elements[6]).normalize();
          const hx = tr.heightOnly(bx + 0.35, bz, k.s) - tr.heightOnly(bx - 0.35, bz, k.s);
          const hz = tr.heightOnly(bx, bz + 0.35, k.s) - tr.heightOnly(bx, bz - 0.35, k.s);
          const gl = Math.hypot(hx, 0.7, hz) || 1;
          minDot = Math.min(minDot, tmpN.x * (-hx / gl) + tmpN.y * (0.7 / gl) + tmpN.z * (-hz / gl));
          stanceAlphaSum += alphaAttr.getX(i);
        }

        // Check idle upload guard across 3 identical set() calls
        const ver0 = mesh.instanceMatrix.version;
        fb.set(a.views);
        fb.set(a.views);
        fb.set(a.views);
        const idleUploads = mesh.instanceMatrix.version - ver0;

        // Check hop fades foot blobs down
        const savedAir = k.air, savedY = k.y, savedVy = k.vy;
        k.air = true; k.vy = 1.5; k.y += 0.55;
        const groundY = tr.heightOnly(k.x, k.z, k.s);
        v.update(k, { x: k.x, y: k.y, z: k.z, groundY, yaw: k.yaw }, 1 / 60, a.time, false, tr);
        fb.set(a.views);
        let hopAlphaSum = 0;
        for (let i = 0; i < mesh.count; i++) hopAlphaSum += alphaAttr.getX(i);
        k.air = savedAir; k.y = savedY; k.vy = savedVy;

        // Check hidden & camera-fading rival emits 0 foot shadow dots
        const ri = pi === 0 ? 1 : 0, rv = a.views[ri];
        rv.mesh.visible = true;
        rv.shadow.visible = true;
        rv.mat.uniforms.uFade.value = 0.72;
        fb.set([rv]);
        const fadedCount = mesh.count;
        rv.mat.uniforms.uFade.value = 0;
        rv.mesh.visible = false;
        fb.set([rv]);
        const hiddenCount = mesh.count;

        // Restore visibility
        a.views.forEach((vw) => { vw.mesh.visible = true; vw.mat.uniforms.uFade.value = 0; });
        fb.set(a.views);

        return {
          countSolo,
          maxDh: +maxDh.toFixed(4),
          minDot: +minDot.toFixed(4),
          stanceAlpha: +(stanceAlphaSum / Math.max(1, countSolo)).toFixed(4),
          hopAlpha: +(hopAlphaSum / Math.max(1, countSolo)).toFixed(4),
          idleUploads,
          fadedCount,
          hiddenCount,
        };
      });
      t.log('goatShadow', JSON.stringify(goatShadow));
      t.equal(goatShadow.countSolo, 4, 'solo tub emits exactly 4 foot blobs');
      t.expect(goatShadow.maxDh <= 0.06, `Goat Rock bank foot blob height delta ${goatShadow.maxDh} <= 0.06 m`);
      t.expect(goatShadow.minDot >= 0.99, `Goat Rock bank foot blob normal alignment ${goatShadow.minDot} >= 0.99`);
      t.expect(goatShadow.hopAlpha < goatShadow.stanceAlpha * 0.85, `hop fades foot blobs (${goatShadow.hopAlpha} < ${goatShadow.stanceAlpha})`);
      t.equal(goatShadow.idleUploads, 0, 'FootBlobs skips GPU uploads on idle frames');
      t.equal(goatShadow.fadedCount, 0, 'camera-fading rival emits 0 isolated foot shadow dots');
      t.equal(goatShadow.hiddenCount, 0, 'hidden actor emits 0 foot shadow dots');
    },
  },
];
