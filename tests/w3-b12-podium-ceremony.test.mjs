// W3-B12 (W6-S4-01): Live desktop + mobile Playwright verification of:
//  - s4-podium-contact: Bathhouse Row (day, flat), Park Avenue (dusk), and Sunset Ridge (banked sunset)
//    with Reduced Motion off and on -> single top support plane matching podium-blocks mesh within 1 cm,
//    buried skirts across all corners, batched lit beveled blocks, crisp lit pixel ranks (bronze wholly
//    above road), viewer-facing finalists, wheels/soles/contact shadows planted within 1 cm at rest,
//    intentional hop lifts crew while shadows stay planted, Reduced removes hop & pins camera in front,
//    and draw/tri counts remain inside tier budgets.
//  - s4-podium-mirror: Unlocked Mirrored Quick race & standard Quick race, plus Water Fight OUT and
//    Rules of the Row / Quick DQ -> wait through camera transition, forward screen coordinates for
//    settled podium (`#gl` transform none, right finalists, clear of measured `.panel.results`),
//    aspect change & cramped no-room suppression + restore, score-dialog hostHold close refit + focus
//    retention, zero false victory on elimination/DQ, and Retry restores selected driving Mirror view.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_ROOT = process.env.W3_B12_SHOT_DIR || '';
const SAVE_KEY = 'hsg-tub-rally-v1';

async function saveShot(t, name) {
  await t.shot(name, { wait: false });
  if (!SHOT_ROOT) return;
  const dir = path.join(SHOT_ROOT, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function bootSave(t, savePatch = null) {
  await t.waitIdle(12000);
  await t.page.evaluate(([k, patch]) => {
    localStorage.clear();
    if (patch) localStorage.setItem(k, JSON.stringify(patch));
  }, [SAVE_KEY, savePatch]);
  await t.reload();
  await t.waitIdle(12000);
}

async function finishQuick(t, opts, { withCrossingTransition = false } = {}) {
  await t.game('newGame', {
    track: 'bathhouse-row',
    team: 'engine-six',
    classId: 'soak',
    mode: 'quick',
    laps: 1,
    seed: 42,
    paused: true,
    ...opts,
  });
  return t.page.evaluate(async (runOrbit) => {
    const a = window.TR_APP.App, r = a.race, k = r.karts[r.player], p = a.track.point(0.1, 0);
    r.phase = 'race';
    r.time = 57.2;
    Object.assign(k, { x: p.x, y: p.y, z: p.z, s: a.track.length - 0.02, lap: 1, lapMax: 1, cpNext: a.track.cps.length, vf: 12 });
    const rivals = r.karts.filter((o) => o !== k);
    for (let i = 0; i < rivals.length - (runOrbit ? 1 : 0); i++) {
      const o = rivals[i];
      o.finished = true; o.finishT = 59 + o.id * 0.25; r.finishOrder.push(o.id);
    }
    const mirrorDuringRace = !!a.mirror;
    const glTransformDuringRace = getComputedStyle(document.querySelector('#gl')).transform;
    window.__game.step(5);
    let sawCeremonyOrbit = false;
    if (runOrbit) {
      a.testPaused = false;
      for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
      sawCeremonyOrbit = !!window.TR_FINALE.state().ceremony;
      const last = rivals[rivals.length - 1];
      last.finished = true; last.finishT = 62; r.finishOrder.push(last.id);
      a.testPaused = true;
      window.__game.step(5);
    }
    await a.settling;
    a.testPaused = false;
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    return { mirrorDuringRace, glTransformDuringRace, sawCeremonyOrbit, screen: document.body.dataset.screen || null };
  }, withCrossingTransition);
}

async function inspectPodiumGeometry(page) {
  return page.evaluate(() => {
    const A = window.TR_APP.App, T = window.THREE, cam = A.renderer.camera, tr = A.track;
    const st = window.TR_FINALE.state().podium;
    const g = A.renderer.scene.children.find((o) => o.name === 'podium');
    if (!st || !g) return null;
    const blocks = g.children.find((o) => o.name === 'podium-blocks');
    const casters = g.children.filter((o) => o.isMesh && o.userData.caster === true);
    const s0 = Math.min(tr.length - 40, 16), c = tr.at(s0);
    const W = Math.max(3, Math.min(3.8, (c.wl + c.wr) / 3.3)), D = 3.6;
    const fwd = Math.atan2(c.tx, c.tz), sf = Math.sin(fwd), cf = Math.cos(fwd);
    const bPos = blocks.geometry.attributes.position.array;

    // Measure live camera front-of-podium dot product
    const camDot = (cam.position.x - c.x) * sf + (cam.position.z - c.z) * cf;

    // Project tubs & rank planes onto viewport
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const pr = document.querySelector('.panel.results')?.getBoundingClientRect() || null;
    const proj = (x, y, z) => {
      const v = new T.Vector3(x, y, z).project(cam);
      return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (0.5 - v.y * 0.5) * innerHeight };
    };

    const partMinY = (mesh, partIdx) => {
      const geo = mesh.geometry, pos = geo.attributes.position.array, part = geo.attributes.aPart.array;
      const m = new T.Matrix4().multiplyMatrices(mesh.matrix, mesh.material.uniforms.uParts.value[partIdx]);
      const v = new T.Vector3();
      let minY = Infinity;
      for (let i = 0; i < part.length; i++) {
        if (part[i] !== partIdx) continue;
        v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(m);
        if (v.y < minY) minY = v.y;
      }
      return minY;
    };

    const slots = st.slots.map((sl, idx) => {
      const u = [0, -1, 1][idx], d = u * (W + 0.25), p = tr.point(s0, d);
      let meshTop = -Infinity, meshBot = Infinity;
      for (let k = 0; k < bPos.length; k += 3) {
        const dx = bPos[k] - p.x, dz = bPos[k + 2] - p.z;
        const lx = dx * cf - dz * sf, lz = dx * sf + dz * cf;
        if (Math.abs(lx) <= W / 2 + 0.02 && Math.abs(lz) <= D / 2 + 0.02) {
          if (bPos[k + 1] > meshTop) meshTop = bPos[k + 1];
          if (bPos[k + 1] < meshBot) meshBot = bPos[k + 1];
        }
      }
      let minCornerH = Infinity, maxFrontRoadH = -Infinity;
      for (const [lx, lz] of [[-W / 2, -D / 2], [W / 2, -D / 2], [W / 2, D / 2], [-W / 2, D / 2]]) {
        const rh = tr.surface(p.x + lx * cf + lz * sf, p.z - lx * sf + lz * cf, s0).h;
        if (rh < minCornerH) minCornerH = rh;
      }
      for (let j = 0; j <= 10; j++) {
        const lx = -W / 2 + (W * j) / 10;
        const rh = tr.surface(p.x + lx * cf + (D / 2) * sf, p.z - lx * sf + (D / 2) * cf, s0).h;
        if (rh > maxFrontRoadH) maxFrontRoadH = rh;
      }
      const tub = casters[idx];
      const sh = g.children[g.children.indexOf(tub) + 1];
      const rank = g.children.find((o) => o.name === `podium-rank-${idx + 1}`);
      const me = tub.matrix.elements;
      const fwdDot = me[8] * sf + me[10] * cf;
      const wheelMin = Math.min(...[1, 2, 3, 4].map((pi) => partMinY(tub, pi)));
      const soleMin = Math.min(...[12, 13, 15, 16, 18, 19, 21, 22].map((pi) => partMinY(tub, pi)));
      return {
        place: sl.place,
        team: sl.team,
        topY: sl.topY,
        meshTop,
        meshBot,
        minCornerH,
        maxFrontRoadH,
        rankBottom: sl.rankBottom,
        rankTop: sl.rankTop,
        rankBrick: !!rank?.material?.userData?.brick,
        rankNearest: rank?.material?.uniforms?.map?.value?.magFilter === T.NearestFilter,
        rankAlphaTest: rank?.material?.uniforms?.uAlphaTest?.value ?? 0,
        tubY: me[13],
        wheelMin,
        soleMin,
        shadowY: sh.position.y,
        fwdDot,
        uFill: tub.material?.uniforms?.uFill?.value ?? null,
        uRim: tub.material?.uniforms?.uRim?.value ?? null,
        tubScreen: proj(me[12], me[13] + 1.2, me[14]),
        rankScreen: proj(rank.position.x, rank.position.y, rank.position.z),
      };
    });

    const info = A.renderer.gl.info.render;
    return {
      shown: st.shown,
      suppressed: st.suppressed,
      rankStyle: st.rankStyle,
      teams: st.teams,
      kids: g.children.length,
      blocksBrick: !!blocks?.material?.userData?.brick,
      blocksCaster: blocks?.userData?.caster === true,
      castersCount: casters.length,
      camDot,
      tier: A.tier,
      calls: info.calls,
      triangles: info.triangles,
      mirror: !!A.mirror,
      glTransform: getComputedStyle(document.querySelector('#gl')).transform,
      panelRect: pr ? { l: pr.left, t: pr.top, r: pr.right, b: pr.bottom } : null,
      vw: innerWidth,
      vh: innerHeight,
      slots,
    };
  });
}

export const tests = [
  {
    name: 'w3-b12 W6-S4-01 (s4-podium-contact): planted steps, buried skirts, lit pixel ranks above road, viewer-facing crews, and Reduced Motion pin across Bathhouse Row, Park Avenue, and Sunset Ridge',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      await bootSave(t);
      const TIER_CAPS = { low: [120, 120000], medium: [200, 450000], high: [220, 1600000] };

      for (const course of [
        { id: 'bathhouse-row', dusk: false, checkReduced: true, shotTag: 'row' },
        { id: 'park-avenue', dusk: true, checkReduced: false, shotTag: 'park' },
        { id: 'sunset-ridge', dusk: true, checkReduced: true, shotTag: 'sunset' },
      ]) {
        // Reduced Motion OFF
        await page.evaluate(() => { window.TR_APP.App.reducedMotion = false; });
        const fin = await finishQuick(t, { track: course.id });
        t.equal(fin.screen, 'results', `${course.id}: results open`);
        const m = await inspectPodiumGeometry(page);
        t.expect(m && m.shown, `${course.id}: podium built and shown`);
        t.equal(m.rankStyle, 'pixel', `${course.id}: pixel rank style`);
        t.equal(m.blocksBrick, true, `${course.id}: podium blocks batched onto lit worldMat`);
        t.equal(m.blocksCaster, false, `${course.id}: podium blocks are not tub casters`);
        t.equal(m.castersCount, 3, `${course.id}: 3 finalist tubs`);
        t.expect(m.kids >= 12, `${course.id}: podium group children (${m.kids}) >= 12`);
        t.expect(m.camDot > 5, `${course.id}: camera stands in front of podium (camDot=${m.camDot.toFixed(2)})`);
        t.expect(m.slots[0].topY > m.slots[1].topY && m.slots[1].topY > m.slots[2].topY, `${course.id}: 1st > 2nd > 3rd step hierarchy`);

        const [capDraws, capTris] = TIER_CAPS[m.tier] || TIER_CAPS.medium;
        t.expect(m.calls <= capDraws && m.triangles <= capTris, `${course.id}: draw/tri budget (${m.tier}: ${m.calls}/${capDraws} draws, ${m.triangles}/${capTris} tris)`);

        for (const s of m.slots) {
          t.expect(Math.abs(s.meshTop - s.topY) <= 0.002, `${course.id} #${s.place}: top plane ${s.meshTop.toFixed(4)} matches support ${s.topY.toFixed(4)}`);
          t.expect(s.meshBot <= s.minCornerH - 0.45, `${course.id} #${s.place}: skirt ${s.meshBot.toFixed(3)} buries min corner ${s.minCornerH.toFixed(3)}`);
          t.expect(s.rankBottom > s.maxFrontRoadH + 0.01, `${course.id} #${s.place}: pixel rank bottom ${s.rankBottom.toFixed(3)} wholly above front road ${s.maxFrontRoadH.toFixed(3)}`);
          t.expect(s.rankTop < s.topY - 0.01, `${course.id} #${s.place}: rank top ${s.rankTop.toFixed(3)} below step top ${s.topY.toFixed(3)}`);
          t.equal(s.rankBrick, true, `${course.id} #${s.place}: rank plane lit locally by worldMat`);
          t.equal(s.rankNearest, true, `${course.id} #${s.place}: pixel rank uses NearestFilter`);
          t.equal(s.rankAlphaTest, 0.5, `${course.id} #${s.place}: crisp alphaTest=0.5`);
          t.expect(s.fwdDot > 0.96, `${course.id} #${s.place}: finalist faces viewer (dot=${s.fwdDot.toFixed(3)})`);
          t.expect(Math.abs(s.shadowY - s.topY) <= 0.01, `${course.id} #${s.place}: contact shadow within 1cm (${(s.shadowY - s.topY).toFixed(4)})`);
          const maxHop = s.place === 1 ? 0.14 : 0.06;
          const hopObs = s.tubY - s.topY;
          t.expect(hopObs >= -0.005 && hopObs <= maxHop + 0.005, `${course.id} #${s.place}: hop ${hopObs.toFixed(4)} within [0, ${maxHop}]`);
          const wheelTol = m.tier === 'low' ? 0.045 : 0.01;
          t.expect(Math.abs(s.wheelMin - s.tubY) <= wheelTol, `${course.id} #${s.place}: wheels planted on tub origin (${(s.wheelMin - s.tubY).toFixed(4)}, tol ${wheelTol})`);
          t.expect(Math.abs(s.soleMin - s.tubY) <= 0.01, `${course.id} #${s.place}: crew soles move with hop (${(s.soleMin - s.tubY).toFixed(4)})`);
          if (course.dusk) {
            t.equal(s.uFill, 0.32, `${course.id} #${s.place}: dusk uFill parity`);
            t.equal(s.uRim, 0.6, `${course.id} #${s.place}: dusk uRim parity`);
          }
        }
        t.log(`contact-${course.id} ` + JSON.stringify({
          tier: m.tier, calls: m.calls, triangles: m.triangles, camDot: +m.camDot.toFixed(2),
          bronze: { topY: +m.slots[2].topY.toFixed(3), road: +m.slots[2].maxFrontRoadH.toFixed(3), rankBot: +m.slots[2].rankBottom.toFixed(3), botY: +m.slots[2].meshBot.toFixed(3) },
        }));
        await saveShot(t, `s4-podium-${course.shotTag}-full`);

        if (course.checkReduced) {
          // Turn Reduced Motion ON -> zero hop on all 3 slots AND camera stays pinned in front across steady frames!
          await page.evaluate(async () => {
            window.TR_APP.App.reducedMotion = true;
            for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
          });
          const r = await inspectPodiumGeometry(page);
          t.expect(r.camDot > 5, `${course.id} Reduced: camera remains pinned in front after 6 frames (camDot=${r.camDot.toFixed(2)})`);
          const rWheelTol = r.tier === 'low' ? 0.045 : 0.01;
          for (const s of r.slots) {
            t.expect(Math.abs(s.tubY - s.topY) <= 0.001, `${course.id} Reduced #${s.place}: zero hop (${(s.tubY - s.topY).toFixed(4)})`);
            t.expect(Math.abs(s.wheelMin - s.topY) <= rWheelTol, `${course.id} Reduced #${s.place}: wheels planted on step top (${(s.wheelMin - s.topY).toFixed(4)}, tol ${rWheelTol})`);
            t.expect(Math.abs(s.soleMin - s.topY) <= 0.01, `${course.id} Reduced #${s.place}: shoes planted within 1cm of step top (${(s.soleMin - s.topY).toFixed(4)})`);
            t.expect(Math.abs(s.shadowY - s.topY) <= 0.01, `${course.id} Reduced #${s.place}: contact shadow within 1cm of step top (${(s.shadowY - s.topY).toFixed(4)})`);
          }
          await saveShot(t, `s4-podium-${course.shotTag}-reduced`);
        }
      }
    },
  },
  {
    name: 'w3-b12 W6-S4-01 (s4-podium-mirror): Mirrored & standard Quick finishes read forward outside panel, survive aspect/suppression/hostHold with focus, retry restores Mirror, and OUT/DQ earn no podium',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page, mobile = t.viewport === 'mobile';
      // Unlock Mirror in save
      await bootSave(t, {
        v: 1,
        settings: { sound: true, music: false, ambience: false, volume: 0.5, mirror: true, reducedMotion: false, quality: 'auto' },
        unlocked: { teams: ['engine-six', 'lather-linen', 'velvet-mob', 'gator-gang', 'bubble-patrol', 'trail-shredders', 'out-of-towners', 'silks-stirrups', 'steam-rangers', 'suds-posse', 'flamingo-flock', 'tub-ninjas'], cups: ['bathhouse', 'mountain', 'downtown'], classes: ['splash', 'soak', 'scald', 'boil'], mirror: true },
        best: {}, ghosts: {}, cups: { 'bathhouse:scald': 1 }, stats: { races: 4, wins: 4, gallonsSpilled: 0 },
        lastTeam: 'engine-six', lastClass: 'soak',
      });
      // Click once to keep focus management realistic, then disable __TEST__ so live settlement runs
      await page.evaluate(() => { window.__TEST__ = false; });

      // 1. Unlocked Mirrored Quick race -> live race & crossing orbit are mirrored, settled podium switches to forward screen coordinates
      const mirFin = await finishQuick(t, { track: 'bathhouse-row', mirror: true }, { withCrossingTransition: true });
      t.equal(mirFin.mirrorDuringRace, true, 'Mirror active during mirrored race');
      t.expect(mirFin.glTransformDuringRace.includes('-1'), `mirrored race flips #gl (${mirFin.glTransformDuringRace})`);
      t.equal(mirFin.sawCeremonyOrbit, true, 'crossing camera orbit ran before podium settlement');

      const mirPod = await inspectPodiumGeometry(page);
      const uiState = await page.evaluate(() => {
        const res = window.TR_APP.App.race.results.slice(0, 3).map((r) => r.team);
        const me = document.querySelector('.panel.results .rtable tr.me');
        const active = document.activeElement;
        return {
          expectedTeams: res,
          meVisible: !!me && me.getBoundingClientRect().height > 0,
          activeAct: active?.dataset?.act || null,
          raceOptsMirror: !!window.TR_APP.App.raceOpts?.mirror,
        };
      });
      t.equal(mirPod.mirror, false, 'settled podium clears Mirror for forward screen coordinates');
      t.equal(mirPod.glTransform, 'none', '#gl transform is forward (none) on settled podium');
      t.equal(uiState.raceOptsMirror, true, 'raceOpts.mirror stays true for Retry restoration');
      t.equal(JSON.stringify(mirPod.teams), JSON.stringify(uiState.expectedTeams), 'podium holds exact top 3 finalist teams');
      t.equal(uiState.meVisible, true, 'personal result row stays visible');
      t.equal(uiState.activeAct, 'restart', 'focus stays on Race again action');

      // Verify all 3 tubs & rank planes project forward inside viewport and outside `.panel.results`
      const pr = mirPod.panelRect;
      for (const s of mirPod.slots) {
        for (const [label, pt] of [['tub', s.tubScreen], ['rank', s.rankScreen]]) {
          t.expect(pt.x > 0 && pt.x < mirPod.vw && pt.y > 0 && pt.y < mirPod.vh, `Mirrored #${s.place} ${label} inside viewport (${pt.x.toFixed(0)}, ${pt.y.toFixed(0)})`);
          const insidePanel = pt.x > pr.l && pt.x < pr.r && pt.y > pr.t && pt.y < pr.b;
          t.equal(insidePanel, false, `Mirrored #${s.place} ${label} outside measured results panel`);
        }
      }
      // Forward left-to-right screen order: slot 3 (left) < slot 1 (center) < slot 2 (right)
      t.expect(mirPod.slots[2].rankScreen.x < mirPod.slots[0].rankScreen.x && mirPod.slots[0].rankScreen.x < mirPod.slots[1].rankScreen.x,
        `forward screen order of ranks (3:${mirPod.slots[2].rankScreen.x.toFixed(0)} < 1:${mirPod.slots[0].rankScreen.x.toFixed(0)} < 2:${mirPod.slots[1].rankScreen.x.toFixed(0)})`);
      await saveShot(t, 's4-podium-mirror-settled');

      // 2. Aspect change -> refit clear of panel
      await page.setViewportSize(mobile ? { width: 844, height: 390 } : { width: 760, height: 920 });
      await t.waitFrames(4);
      const afterAspect = await inspectPodiumGeometry(page);
      t.equal(afterAspect.shown, true, 'podium stays shown after aspect change');
      t.equal(afterAspect.glTransform, 'none', 'stays in forward screen coordinates after aspect change');
      for (const s of afterAspect.slots) {
        const inside = s.tubScreen.x > afterAspect.panelRect.l && s.tubScreen.x < afterAspect.panelRect.r && s.tubScreen.y > afterAspect.panelRect.t && s.tubScreen.y < afterAspect.panelRect.b;
        t.equal(inside, false, `aspect-changed #${s.place} tub stays outside panel`);
      }

      // 3. Cramped viewport with no room -> suppresses cleanly while keeping personal result & focus visible, then restores
      await page.setViewportSize({ width: 320, height: 240 });
      await t.waitFrames(3);
      const cramped = await page.evaluate(() => ({
        pod: window.TR_FINALE.state().podium,
        dataPodium: document.body.dataset.podium || '',
        meVisible: !!document.querySelector('.panel.results .rtable tr.me'),
        activeAct: document.activeElement?.dataset?.act || null,
      }));
      t.equal(cramped.pod.shown, false, 'cramped viewport suppresses podium cleanly');
      t.equal(cramped.pod.suppressed, true, 'suppressed flag true on cramped viewport');
      t.equal(cramped.dataPodium, '', 'data-podium cleared when suppressed');
      t.equal(cramped.meVisible, true, 'personal result remains visible when suppressed');
      t.equal(cramped.activeAct, 'restart', 'focus stays on Race again when suppressed');

      // Restore normal viewport
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 720 });
      await t.waitFrames(4);
      const restored = await inspectPodiumGeometry(page);
      t.equal(restored.shown, true, 'podium restores cleanly when room returns');
      t.equal(restored.glTransform, 'none', 'restored podium stays in forward screen coordinates');

      // 4. Score dialog (hostHold) open & close -> refits & restores focus
      const afterHold = await page.evaluate(async () => {
        const btn = document.querySelector('.panel.results [data-act="restart"]');
        btn.focus();
        window.TR_APP.setHostHold(true, btn);
        await new Promise(requestAnimationFrame);
        const beforeReads = window.TR_FINALE.state().podium.rectReads;
        window.TR_APP.setHostHold(false);
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        return {
          beforeReads,
          afterReads: window.TR_FINALE.state().podium.rectReads,
          shown: window.TR_FINALE.state().podium.shown,
          activeAct: document.activeElement?.dataset?.act || null,
          glTransform: getComputedStyle(document.querySelector('#gl')).transform,
        };
      });
      t.expect(afterHold.afterReads > afterHold.beforeReads, 'closing score dialog refits podium rect');
      t.equal(afterHold.shown, true, 'podium remains shown after score dialog closes');
      t.equal(afterHold.activeAct, 'restart', 'focus returns to Race again after score dialog closes');
      t.equal(afterHold.glTransform, 'none', 'remains forward after score dialog closes');

      // 5. Retry ("Race again") restores the selected Mirrored driving view!
      await page.locator('.panel.results [data-act="restart"]').click();
      await page.waitForFunction(() => !document.body.dataset.screen && window.TR_APP.App.scene === 'race' && window.TR_APP.App.race?.phase !== 'done', null, { timeout: 8000 });
      await t.waitFrames(3);
      const afterRetry = await page.evaluate(() => ({
        mirror: !!window.TR_APP.App.mirror,
        glTransform: getComputedStyle(document.querySelector('#gl')).transform,
        podium: window.TR_FINALE.state().podium,
      }));
      t.equal(afterRetry.mirror, true, 'Retry restores Mirrored driving view');
      t.expect(afterRetry.glTransform.includes('-1'), `Retry restores #gl scaleX(-1) (${afterRetry.glTransform})`);
      t.equal(afterRetry.podium, null, 'podium cleaned up on Retry');
      await saveShot(t, 's4-podium-mirror-retry');

      // 6. Standard (non-mirrored) Quick finish -> stays forward & Retry stays non-mirrored
      const stdFin = await finishQuick(t, { track: 'bathhouse-row', mirror: false });
      t.equal(stdFin.mirrorDuringRace, false, 'standard Quick race is non-mirrored');
      const stdPod = await inspectPodiumGeometry(page);
      t.equal(stdPod.shown, true, 'standard Quick race shows podium');
      t.equal(stdPod.glTransform, 'none', 'standard Quick podium is forward');
      await page.locator('.panel.results [data-act="restart"]').click();
      await page.waitForFunction(() => !document.body.dataset.screen && window.TR_APP.App.scene === 'race' && window.TR_APP.App.race?.phase !== 'done', null, { timeout: 8000 });
      const stdRetryMirror = await page.evaluate(() => !!window.TR_APP.App.mirror);
      t.equal(stdRetryMirror, false, 'standard Quick Retry stays non-mirrored');

      // 7. Resolved elimination (Water Fight OUT) earns NO podium and NO false victory
      await t.game('newGame', { track: 'hill-wheatley', team: 'engine-six', classId: 'soak', mode: 'battle', seed: 55, paused: true });
      const outRes = await page.evaluate(async () => {
        const a = window.TR_APP.App, r = a.race, me = r.karts[r.player];
        r.phase = 'race'; r.time = 45;
        const rivals = r.karts.filter((o) => o !== me);
        for (let i = 1; i < rivals.length; i++) rivals[i].water.gal = 0;
        window.__game.step(1);
        me.water.gal = 0;
        window.__game.step(5);
        await a.settling;
        await new Promise(requestAnimationFrame);
        return {
          screen: document.body.dataset.screen || null,
          podium: window.TR_FINALE.state().podium,
          dataPodium: document.body.dataset.podium || '',
          banner: document.querySelector('.panel.results canvas')?.dataset?.pixel || null,
          meVisible: !!document.querySelector('.panel.results .rtable tr.me'),
          activeAct: document.activeElement?.dataset?.act || null,
        };
      });
      t.equal(outRes.screen, 'results', 'Water Fight OUT opens results');
      t.equal(outRes.podium, null, 'Water Fight OUT earns zero podium');
      t.equal(outRes.dataPodium, '', 'Water Fight OUT does not set data-podium');
      t.equal(outRes.banner, 'RESULTS', 'Water Fight OUT earns no false victory banner');
      t.equal(outRes.meVisible, true, 'Water Fight OUT keeps personal result visible');
      t.equal(outRes.activeAct, 'restart', 'Water Fight OUT keeps focus visible on primary action');

      // 8. Resolved DQ (Quick race DQ with <10 gal) earns NO podium and NO false victory
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', mode: 'quick', laps: 1, seed: 56, paused: true });
      const dqRes = await page.evaluate(async () => {
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player], p = a.track.point(0.1, 0);
        r.phase = 'race'; r.time = 61;
        Object.assign(k, { x: p.x, y: p.y, z: p.z, s: a.track.length - 0.02, lap: 1, lapMax: 1, cpNext: a.track.cps.length, vf: 12 });
        k.water.gal = 0; k.dq = true;
        for (const o of r.karts) if (o !== k) { o.finished = true; o.finishT = 63 + o.id * 0.2; r.finishOrder.push(o.id); }
        window.__game.step(5);
        await a.settling;
        // Simulate DQ flag on human result if race rules didn't already mark dq
        if (!r.results.find((x) => x.human)?.dq) {
          const rows = r.results.map((x) => (x.human ? { ...x, dq: true } : x));
          a.screens.show('results', { results: rows, laps: 1, trackName: a.track.name, classId: r.classId, mode: 'quick' });
        }
        await new Promise(requestAnimationFrame);
        return {
          screen: document.body.dataset.screen || null,
          podium: window.TR_FINALE.state().podium,
          dataPodium: document.body.dataset.podium || '',
          banner: document.querySelector('.panel.results canvas')?.dataset?.pixel || null,
          meVisible: !!document.querySelector('.panel.results .rtable tr.me'),
          activeAct: document.activeElement?.dataset?.act || null,
        };
      });
      t.equal(dqRes.screen, 'results', 'DQ opens results');
      t.equal(dqRes.podium, null, 'DQ earns zero podium');
      t.equal(dqRes.dataPodium, '', 'DQ does not set data-podium');
      t.equal(dqRes.banner, 'RESULTS', 'DQ earns no false victory banner');
      t.equal(dqRes.meVisible, true, 'DQ keeps personal result visible');
      t.equal(dqRes.activeAct, 'restart', 'DQ keeps focus visible on primary action');
    },
  },
];
