// W3-B04 (W4-S3-05 / W6-S6-23): Browser verification for fx-active-birth-age, fx-cadence-pool,
// qa6_cadence, and fx-combined-race-budget across desktop (Low/Medium/High) and mobile (Low).
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-3-suites/w3-b04/fx-cadence'
);

async function saveShot(page, viewport, name) {
  const dir = path.join(OUT_DIR, viewport);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const tests = [{
  name: 'W4-S3-05 / W6-S6-23: cadence-invariant birth age, 3-tier pool protection, Reduced Motion stillness, and combined race budgets',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(12000);
    await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
    await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'false' });
    await t.game('setState', { settings: { tips: 'off', seenIntro: true } });

    const tiersToProfile = t.viewport === 'desktop' ? ['medium', 'low'] : ['low'];
    const CAPS = {
      low: { draws: 120, tris: 120000 },
      medium: { draws: 200, tris: 450000 },
      high: { draws: 220, tris: 1600000 },
    };
    const budgetLedger = [];
    let cadenceRes = null;
    let rmCheck = null;
    let dropCheck = null;

    for (const tier of tiersToProfile) {
      await t.game('newGame', {
        mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak',
        seed: 42, laps: 1, count: 8, paused: true,
      });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');

      // On first tier of each viewport, run in-browser cadence, birth-age & 8-tub pool checks
      if (!cadenceRes) {
        cadenceRes = await t.page.evaluate(() => {
          const { App } = window.TR_APP, r = App.race, tr = App.track, fx = App.fx;
          const origRand = fx.rand, origScale = fx.particleScale;
          const me = r.karts[r.player];
          const savedK = r.karts.map((k) => ({
            x: k.x, y: k.y, z: k.z, s: k.s, d: k.d, yaw: k.yaw, vf: k.vf, vl: k.vl,
            drift: k.drift, stage: k.stage, charge: k.charge, boostT: k.boostT, boostKind: k.boostKind,
            hoseT: k.hoseT, sprayT: k.sprayT, shield: k.shield, finished: k.finished, out: k.out, spillFx: k.water.spillFx,
          }));
          const savedLive = r.items.live.slice(), savedTime = r.time;
          const resetAll = () => {
            r.items.live.length = 0; r.time = 0;
            for (let i = 0; i < r.karts.length; i++) {
              const k = r.karts[i];
              Object.assign(k, { x: 0, y: 0, z: i ? 5 + i * 2 : 0, yaw: 0, vf: 0, vl: 0, drift: 0, stage: 0, charge: 0, boostT: 0, boostKind: null, hoseT: 0, sprayT: 0, shield: 0, finished: false, out: false });
              k.water.spillFx = 0;
            }
            fx.clear(); fx.rand = () => 0.5;
          };
          const runHot200 = (dts, holdMid = false) => {
            resetAll(); fx.syncTier('medium');
            me.drift = 1; me.stage = 2; me.charge = 2;
            let holdBirths = 0, holdUploads = 0;
            for (let i = 0; i < dts.length; i++) {
              if (holdMid && i === Math.floor(dts.length / 2)) {
                const b0 = fx.stats.births, u0 = fx.stats.pointUploads;
                for (let h = 0; h < 6; h++) fx.update(r, tr, 0, r.time, false, [], App.renderer.camera);
                holdBirths = fx.stats.births - b0; holdUploads = fx.stats.pointUploads - u0;
              }
              r.time += dts[i];
              fx.update(r, tr, dts[i], r.time, false, [], App.renderer.camera);
            }
            const ages = [];
            for (let i = 0; i < fx.life.length; i++) if (fx.life[i] > 0) ages.push((fx.maxLife[i] - fx.life[i]) * 1000);
            return { births: fx.stats.births, live: ages.length, oldestMs: Math.max(...ages), youngestMs: Math.min(...ages), holdBirths, holdUploads };
          };
          const c12 = runHot200(Array(12).fill(0.2 / 12));
          const c1 = runHot200([0.2]);
          const c6 = runHot200(Array(6).fill(0.2 / 6));
          const c18 = runHot200(Array(18).fill(0.2 / 18));
          const c24 = runHot200(Array(24).fill(0.2 / 24));
          const cHold = runHot200(Array(12).fill(0.2 / 12), true);

          const runPack1s = (pkTier) => {
            resetAll(); fx.syncTier(pkTier);
            me.drift = 1; me.stage = 2; me.charge = 2; me.shield = 3;
            for (let i = 0; i < r.karts.length; i++) if (r.karts[i] !== me) {
              const rk = r.karts[i];
              rk.x = (i % 2 ? 1 : -1) * 2; rk.z = 5 + i * 1.4;
              rk.drift = 1; rk.stage = 2; rk.charge = 2; rk.water.spillFx = 0.7;
            }
            r.items.live.push(
              { id: 901, type: 'duck', owner: 1, target: me.id, x: me.x, y: me.y + 0.4, z: me.z + 9, s: me.s + 9, t: 0.2 },
              { id: 902, type: 'slick', owner: 2, x: me.x + 1, y: me.y, z: me.z + 7, s: me.s + 7, armed: true, liveT: 0.2, t: 0.2 },
            );
            let maxOcc = 0, hitSlots = null, aliveAfter220 = 0;
            for (let s = 1; s <= 60; s++) {
              r.time = s / 60;
              const evs = s === 30 ? [{ k: me, e: { type: 'hit' }, x: me.x, y: me.y, z: me.z, yaw: me.yaw, tf: 0, tr: 0, t: r.time }] : [];
              fx.update(r, tr, 1 / 60, r.time, false, evs, App.renderer.camera);
              let occ = 0;
              for (let i = 0; i < fx.life.length; i++) if (fx.life[i] > 0) occ++;
              if (occ > maxOcc) maxOcc = occ;
              if (s === 30) {
                hitSlots = [];
                for (let i = 0; i < fx.life.length; i++) if (fx.life[i] > 0 && fx.pOwner[i] === 0) hitSlots.push(i);
              }
              if (s === 44 && hitSlots) aliveAfter220 = hitSlots.filter((i) => fx.life[i] > 0 && fx.pOwner[i] === 0).length;
            }
            return { stats: { ...fx.stats }, maxOcc, hitCount: hitSlots ? hitSlots.length : 0, aliveAfter220 };
          };
          const packMed = runPack1s('medium');
          const packLow = runPack1s('low');

          r.items.live = savedLive; r.time = savedTime;
          for (let i = 0; i < r.karts.length; i++) {
            const s = savedK[i], k = r.karts[i];
            Object.assign(k, s); k.water.spillFx = s.spillFx;
          }
          fx.clear(); fx.rand = origRand; fx.particleScale = origScale;
          return { c12, c1, c6, c18, c24, cHold, packMed, packLow };
        });

        t.equal(cadenceRes.c12.births, 96, '12x16.67ms births === 96');
        t.equal(cadenceRes.c1.births, 96, '1x200ms births === 96');
        t.equal(cadenceRes.c6.births, 96, '6x33.33ms births === 96');
        t.equal(cadenceRes.c18.births, 96, '18x11.11ms births === 96');
        t.equal(cadenceRes.c24.births, 96, '24x8.33ms births === 96');
        t.expect(Math.abs(cadenceRes.c1.oldestMs - cadenceRes.c12.oldestMs) < 0.2, `1x200ms oldest age matches 12x16.67ms (${cadenceRes.c1.oldestMs.toFixed(2)} vs ${cadenceRes.c12.oldestMs.toFixed(2)})`);
        t.expect(Math.abs(cadenceRes.c1.youngestMs - 0) < 0.2, `1x200ms youngest age is 0ms (${cadenceRes.c1.youngestMs.toFixed(2)})`);
        t.equal(cadenceRes.cHold.holdBirths, 0, 'held frames emit 0 births');
        t.equal(cadenceRes.cHold.holdUploads, 0, 'held frames perform 0 GPU particle uploads');
        t.equal(cadenceRes.packMed.hitCount, 10, 'urgent hit spawns all 10 particles');
        t.equal(cadenceRes.packMed.stats.urgentEvictions, 0, '8-tub Hot pack causes 0 urgent evictions');
        t.equal(cadenceRes.packMed.stats.playerEvictions, 0, '8-tub Hot pack causes 0 player evictions');
        t.equal(cadenceRes.packMed.aliveAfter220, 10, 'all 10 urgent particles survive +220ms under 8-tub saturation');
        t.expect(cadenceRes.packMed.maxOcc <= 600, `pool stays <= 600 (got ${cadenceRes.packMed.maxOcc})`);
        t.expect(cadenceRes.packLow.stats.playerBirths < cadenceRes.packMed.stats.playerBirths * 0.5, `Low tier honors 0.4x trail scale (${cadenceRes.packLow.stats.playerBirths} vs ${cadenceRes.packMed.stats.playerBirths})`);
      }

      // Stage packed Bathhouse Row start: 3 guards, rival guards, live duck + slick, Hot trails + hit
      await t.page.evaluate(() => {
        const { App } = window.TR_APP, r = App.race, tr = App.track;
        const me = r.karts[r.player];
        me.shield = 3; me.boostT = 1.6; me.boostKind = 'hot'; me.water.spillFx = 0.75;
        for (let i = 0; i < r.karts.length; i++) {
          const rk = r.karts[i];
          if (rk === me) continue;
          if (i <= 2) rk.shield = 2;
          rk.drift = 1; rk.stage = 2; rk.charge = 2;
        }
        const pAhead = tr.point(me.s + 14, 0), pSlick = tr.point(me.s + 10, 1.2);
        r.items.live.push(
          { id: 701, type: 'duck', owner: 1, target: me.id, x: pAhead.x, y: pAhead.y + 0.4, z: pAhead.z, s: me.s + 14, d: 0, t: 0.2 },
          { id: 702, type: 'slick', owner: 2, x: pSlick.x, y: pSlick.y, z: pSlick.z, s: me.s + 10, d: 1.2, armed: true, liveT: 0.25, t: 0.25 },
        );
      });
      await t.game('act', 'input', { steer: 0.45, push: 1, brake: false, hop: true });
      await t.game('step', 40);
      await t.game('act', 'hit');
      await t.game('step', 8);
      await t.waitFrames(3);

      const fwd = await t.page.evaluate(() => {
        const { App } = window.TR_APP, gfx = window.__game.act('gfx'), mem = App.renderer.gl.info.memory;
        return {
          gfx, fxCount: window.__game.act('fxCount'), fxStats: { ...App.fx.stats },
          steps: App.steps, tier: App.tier, builtTier: App.builtTier,
          particleScale: App.fx.particleScale, geometries: mem.geometries, textures: mem.textures,
        };
      });
      await saveShot(t.page, t.viewport, `packed-${tier}-forward`);

      // Reverse view (KeyC)
      await t.page.keyboard.down('KeyC');
      await t.game('step', 4);
      await t.waitFrames(3);
      const rev = await t.page.evaluate(() => ({
        gfx: window.__game.act('gfx'), fxCount: window.__game.act('fxCount'),
        fxStats: { ...window.TR_APP.App.fx.stats }, tier: window.TR_APP.App.tier,
      }));
      await saveShot(t.page, t.viewport, `packed-${tier}-reverse`);
      await t.page.keyboard.up('KeyC');
      await t.game('act', 'input', null);

      const fc = await t.frameCost(600);
      const cap = CAPS[tier];
      t.equal(fwd.tier, tier, `booted/built on requested tier ${tier} (got ${fwd.tier})`);
      t.expect(fwd.gfx.calls <= cap.draws, `${tier} forward draws ${fwd.gfx.calls} <= ${cap.draws}`);
      t.expect(fwd.gfx.tris <= cap.tris, `${tier} forward tris ${fwd.gfx.tris} <= ${cap.tris}`);
      t.expect(rev.gfx.calls <= cap.draws, `${tier} reverse draws ${rev.gfx.calls} <= ${cap.draws}`);
      t.expect(rev.gfx.tris <= cap.tris, `${tier} reverse tris ${rev.gfx.tris} <= ${cap.tris}`);
      t.expect(fwd.fxCount <= 600, `${tier} particle pool <= 600 (${fwd.fxCount})`);
      t.expect(fwd.fxStats.litSubmitted >= 3, `${tier} visible guards/threats submitted (${fwd.fxStats.litSubmitted})`);
      t.equal(rev.tier, fwd.tier, `${tier} no mid-race tier promotion (${fwd.tier} -> ${rev.tier})`);
      if (tier === 'low') t.equal(fwd.particleScale, 0.4, 'Low tier sets fx.particleScale === 0.4');
      budgetLedger.push({ viewport: t.viewport, tier, forward: fwd, reverse: rev, frameCost: fc });

      // On first tier (medium on desktop, low on mobile), test qa6_cadence Pause -> Reduced Motion + Mute -> Resume
      // and (on desktop medium) mid-race governorDown('low') without promotion (which also prepares next Low-tier race)
      if (tier === tiersToProfile[0]) {
        if (tier === 'medium') {
          await t.game('act', 'governorDown', 'low');
          dropCheck = await t.page.evaluate(() => ({
            tier: window.TR_APP.App.tier,
            particleScale: window.TR_APP.App.fx.particleScale,
          }));
          t.equal(dropCheck.tier, 'low', 'governorDown drops mid-race tier to low');
          t.equal(dropCheck.particleScale, 0.4, 'governorDown updates fx.particleScale to 0.4');
          await t.game('step', 4);
          const stillLow = await t.page.evaluate(() => window.TR_APP.App.tier);
          t.equal(stillLow, 'low', 'no in-race promotion after governorDown');
        }

        // qa6_cadence: Pause -> enable Reduced Motion + Mute -> Resume
        await t.page.evaluate(() => {
          const { App } = window.TR_APP, r = App.race, tr = App.track, me = r.karts[r.player];
          me.shield = 3; me.boostT = 2.0; me.boostKind = 'hot'; me.water.spillFx = 0.85;
          const pAhead = tr.point(me.s + 11, 0), pSlick = tr.point(me.s + 8, 0.8);
          r.items.live.push(
            { id: 801, type: 'duck', owner: 1, target: me.id, x: pAhead.x, y: pAhead.y + 0.4, z: pAhead.z, s: me.s + 11, d: 0, t: 0.2 },
            { id: 802, type: 'slick', owner: 2, x: pSlick.x, y: pSlick.y, z: pSlick.z, s: me.s + 8, d: 0.8, armed: true, liveT: 0.3, t: 0.3 },
          );
        });
        await t.game('step', 4);
        await t.waitFrames(2);
        await saveShot(t.page, t.viewport, 'qa6-normal-active');

        await t.game('scene', 'pause');
        await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'true' });
        await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
        await t.game('act', 'menu', 'resume');
        await t.page.evaluate(() => { window.TR_APP.App.screens.hide(); window.TR_APP.App.paused = false; });
        await t.game('pause');
        await t.game('step', 6);
        await t.waitFrames(3);
        await saveShot(t.page, t.viewport, 'qa6-reduced-muted');

        rmCheck = await t.page.evaluate(() => {
          const { App } = window.TR_APP;
          const runningCss = document.getAnimations ? document.getAnimations().filter((a) => a.playState === 'running').length : 0;
          let visPts = 0;
          for (let i = 0; i < App.fx.ps.length; i++) if (App.fx.ps[i] > 0) visPts++;
          return {
            reducedMotion: App.reducedMotion,
            bodyClass: document.body.classList.contains('reduced-motion'),
            motionTime: App.motionTime,
            runningCss,
            fxCount: window.__game.act('fxCount'),
            visPts,
            litSubmitted: App.fx.stats.litSubmitted,
            slickSubmitted: App.fx.stats.slickSubmitted,
            gfx: window.__game.act('gfx'),
          };
        });
        t.equal(rmCheck.reducedMotion, true, 'Reduced Motion enabled via Settings');
        t.equal(rmCheck.bodyClass, true, 'body.reduced-motion active');
        t.equal(rmCheck.motionTime, 0, 'motionTime === 0 in Reduced Motion');
        t.equal(rmCheck.runningCss, 0, 'zero running CSS animations in Reduced Motion');
        t.equal(rmCheck.fxCount, 0, 'zero animated live particle slots in Reduced Motion');
        t.expect(rmCheck.visPts >= 2, `static spill/jet markers retained in Reduced Motion (${rmCheck.visPts})`);
        t.expect(rmCheck.litSubmitted >= 4, `guards and approaching duck retained in Reduced Motion (${rmCheck.litSubmitted})`);
        t.expect(rmCheck.slickSubmitted >= 1, 'armed slick retained in Reduced Motion');

        // Restore Reduced Motion off before next tier loop
        await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'false' });
      }
    }

    // Desktop High tier: fresh boot with quality:'high' so renderer/world build at High (<= 220 draws / 1.6M tris)
    if (t.viewport === 'desktop') {
      const p2 = await t.page.context().newPage();
      await p2.setViewportSize(t.page.viewportSize());
      await p2.addInitScript(() => {
        localStorage.setItem('hsg-tub-rally-v1', JSON.stringify({ v: 1, settings: { quality: 'high', sound: false, music: false, tips: 'off', seenIntro: true, reducedMotion: false } }));
      });
      await p2.goto(t.page.url(), { waitUntil: 'domcontentloaded' });
      await p2.waitForFunction(() => window.__game && window.__game.getState().scene === 'title', { timeout: 20000 });
      await p2.evaluate(async () => {
        await window.__game.newGame({ mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
        window.__game.act('skipCountdown');
        const { App } = window.TR_APP, r = App.race, tr = App.track, me = r.karts[r.player];
        me.shield = 3; me.boostT = 1.6; me.boostKind = 'hot'; me.water.spillFx = 0.75;
        for (let i = 0; i < r.karts.length; i++) {
          const rk = r.karts[i];
          if (rk === me) continue;
          if (i <= 2) rk.shield = 2;
          rk.drift = 1; rk.stage = 2; rk.charge = 2;
        }
        const pAhead = tr.point(me.s + 14, 0), pSlick = tr.point(me.s + 10, 1.2);
        r.items.live.push(
          { id: 701, type: 'duck', owner: 1, target: me.id, x: pAhead.x, y: pAhead.y + 0.4, z: pAhead.z, s: me.s + 14, d: 0, t: 0.2 },
          { id: 702, type: 'slick', owner: 2, x: pSlick.x, y: pSlick.y, z: pSlick.z, s: me.s + 10, d: 1.2, armed: true, liveT: 0.25, t: 0.25 },
        );
        window.__game.act('input', { steer: 0.45, push: 1, brake: false, hop: true });
        window.__game.step(40);
        window.__game.act('hit');
        window.__game.step(8);
      });
      await p2.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
      const hiFwd = await p2.evaluate(() => {
        const { App } = window.TR_APP, gfx = window.__game.act('gfx'), mem = App.renderer.gl.info.memory;
        return { gfx, fxCount: window.__game.act('fxCount'), fxStats: { ...App.fx.stats }, steps: App.steps, tier: App.tier, builtTier: App.builtTier, particleScale: App.fx.particleScale, geometries: mem.geometries, textures: mem.textures };
      });
      await saveShot(p2, 'desktop', 'packed-high-forward');
      await p2.keyboard.down('KeyC');
      await p2.evaluate(() => { window.__game.step(4); });
      await p2.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const hiRev = await p2.evaluate(() => ({
        gfx: window.__game.act('gfx'), fxCount: window.__game.act('fxCount'),
        fxStats: { ...window.TR_APP.App.fx.stats }, tier: window.TR_APP.App.tier,
      }));
      await p2.keyboard.up('KeyC');
      await p2.close();
      t.equal(hiFwd.tier, 'high', `desktop High tier boots cleanly as high (got ${hiFwd.tier})`);
      t.expect(hiFwd.gfx.calls <= CAPS.high.draws, `high forward draws ${hiFwd.gfx.calls} <= ${CAPS.high.draws}`);
      t.expect(hiFwd.gfx.tris <= CAPS.high.tris, `high forward tris ${hiFwd.gfx.tris} <= ${CAPS.high.tris}`);
      t.expect(hiRev.gfx.calls <= CAPS.high.draws, `high reverse draws ${hiRev.gfx.calls} <= ${CAPS.high.draws}`);
      t.expect(hiRev.gfx.tris <= CAPS.high.tris, `high reverse tris ${hiRev.gfx.tris} <= ${CAPS.high.tris}`);
      t.expect(hiFwd.fxCount <= 600, `high particle pool <= 600 (${hiFwd.fxCount})`);
      t.expect(hiFwd.fxStats.litSubmitted >= 3, `high visible guards/threats submitted (${hiFwd.fxStats.litSubmitted})`);
      budgetLedger.push({ viewport: 'desktop', tier: 'high', forward: hiFwd, reverse: hiRev, frameCost: { taskMs: hiFwd.gfx.cpuMs } });
    }

    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, `budget-${t.viewport}.json`), JSON.stringify({ viewport: t.viewport, cadenceRes, dropCheck, budgetLedger, rmCheck }, null, 2));
    t.log('w3-b04-fx-cadence', JSON.stringify({
      viewport: t.viewport,
      tiers: budgetLedger.map((b) => ({
        tier: b.tier,
        fwdDraws: b.forward.gfx.calls,
        fwdTris: b.forward.gfx.tris,
        revDraws: b.reverse.gfx.calls,
        revTris: b.reverse.gfx.tris,
        passes: b.forward.gfx.passes,
        taskMs: b.frameCost.taskMs,
        software: b.forward.gfx.software,
        renderer: b.forward.gfx.renderer,
      })),
    }));
  },
}];
