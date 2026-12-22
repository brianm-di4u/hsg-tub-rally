// W2-B13 (W3-S5-03 / W3-S4-08 / W6-S6-09): Effective tier & capability snapshot before construction,
// variant-keyed model cache, Low 0.85 scene target on native canvas, non-MSAA / WebGL1 guards, and budget compliance.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b13'
);

async function saveShot(page, subdir, name) {
  const dir = path.join(SHOT_DIR, subdir);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

function inspectScene() {
  const { App } = window.TR_APP;
  const r = App.renderer;
  const worldMats = { total: 0, lite: 0, shadow: 0, bevel: 0, a2c: 0, a2cProp: 0 };
  if (App.world) {
    App.world.traverse((o) => {
      if (!o.isMesh || !o.material || !o.material.userData?.brick) return;
      const d = o.material.defines || {};
      worldMats.total++;
      if ('LITE' in d) worldMats.lite++;
      if ('USE_SHADOW' in d) worldMats.shadow++;
      if ('BEVEL' in d) worldMats.bevel++;
      if ('A2C' in d) worldMats.a2c++;
      if (o.material.alphaToCoverage) worldMats.a2cProp++;
    });
  }
  const lm = App.world?.getObjectByName('landmark:fordyce');
  const lmDefines = [];
  if (lm) {
    lm.traverse((o) => {
      if (o.isMesh && o.material?.defines) {
        lmDefines.push({
          name: o.name,
          lite: 'LITE' in o.material.defines,
          shadow: 'USE_SHADOW' in o.material.defines,
          bevel: 'BEVEL' in o.material.defines,
          a2c: 'A2C' in o.material.defines || !!o.material.alphaToCoverage,
        });
      }
    });
  }
  const pv = App.views?.[App.race?.player >= 0 ? App.race.player : 0];
  const heroMat = pv?.mat ? {
    lite: 'LITE' in (pv.mat.defines || {}),
    shadow: 'USE_SHADOW' in (pv.mat.defines || {}),
    a2c: 'A2C' in (pv.mat.defines || {}) || !!pv.mat.alphaToCoverage,
    nearTris: pv.near ? Math.round((pv.near.index ? pv.near.index.count : pv.near.attributes.position.count) / 3) : 0,
  } : null;
  const fxLit = App.fx?.mats?.lit ? {
    lite: 'LITE' in (App.fx.mats.lit.defines || {}),
    shadow: 'USE_SHADOW' in (App.fx.mats.lit.defines || {}),
    bevel: 'BEVEL' in (App.fx.mats.lit.defines || {}),
  } : null;
  return {
    tier: App.tier,
    builtTier: App.builtTier || App.tier,
    worldTier: App.worldTier,
    worldTris: App.world?.userData?.tris || 0,
    worldVariant: App.world?.userData?.variant || null,
    size: { ...r.size },
    sceneSize: { ...r.sceneSize },
    buf: { w: r.gl.domElement.width, h: r.gl.domElement.height },
    css: { w: r.canvas.clientWidth, h: r.canvas.clientHeight },
    draws: r.info.draws,
    tris: r.info.tris,
    passes: r.info.passes,
    blit: !!r.info.blit,
    hasMSAA: !!r.hasMSAA,
    samples: r.samples || 0,
    isWebGL2: !!r.isWebGL2,
    ssao: !!r.ssao,
    lowRT: !!r.lowRT,
    shadowOn: App.shadow ? App.shadow.on !== false : false,
    shadowSize: App.shadow ? App.shadow.size : 0,
    shadowRadius: App.shadow ? App.shadow.radius : 0,
    worldMats,
    lmDefines,
    heroMat,
    fxLit,
    hudRect: (() => {
      const h = document.getElementById('hud')?.getBoundingClientRect();
      return h ? { w: Math.round(h.width), h: Math.round(h.height) } : null;
    })(),
  };
}

async function openFresh(t, { viewport, dpr = 1, quality = 'auto', initScript = null }) {
  const ctx = await t.page.context().browser().newContext({
    viewport,
    deviceScaleFactor: dpr,
    hasTouch: viewport.width < 600,
    isMobile: viewport.width < 600,
  });
  const page = await ctx.newPage();
  await page.addInitScript((q) => {
    window.__TEST__ = true;
    localStorage.setItem('hsg-tub-rally-v1', JSON.stringify({ v: 1, settings: { quality: q, sound: false, music: false, seenIntro: true } }));
  }, quality);
  if (initScript) await page.addInitScript(initScript);
  await page.goto(t.page.url(), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__game && window.__game.isIdle() && window.__game.getState().scene === 'title', null, { timeout: 25000 });
  return { ctx, page };
}

async function settleRace(page, opts = {}) {
  await page.evaluate((o) => window.__game.newGame({ track: 'bathhouse-row', team: 'engine-six', classId: 'soak', laps: 1, seed: 42, paused: true, ...o }), opts);
  await page.waitForFunction(() => window.__game.isIdle() && window.__game.getState().scene === 'race', null, { timeout: 25000 });
  await page.evaluate(() => {
    window.__game.act('clock', 1400);
    window.__game.act('skipCountdown');
    window.__game.act('input', { steer: 0, push: 1, brake: false, hop: false });
    window.__game.step(80);
    window.__game.act('camSnap');
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  return page.evaluate(inspectScene);
}

export const tests = [
  {
    name: 'w2-b13 W3-S5-03 world-variant-cycle & course-tier-rebuild: stepped-down Low and climbed Medium match cold tier references',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(10000);
      const vp = { width: 1280, height: 800 };

      // 1) Cold Low reference
      const coldLowCtx = await openFresh(t, { viewport: vp, dpr: 1, quality: 'low' });
      const coldLow = await settleRace(coldLowCtx.page);
      await saveShot(coldLowCtx.page, 'desktop', 'w2-b13-cold-low-row');
      await coldLowCtx.ctx.close();

      // 2) Cold Medium reference
      const coldMedCtx = await openFresh(t, { viewport: vp, dpr: 1, quality: 'medium' });
      const coldMed = await settleRace(coldMedCtx.page);
      await saveShot(coldMedCtx.page, 'desktop', 'w2-b13-cold-med-row');
      await coldMedCtx.ctx.close();

      // 3) Auto Medium session: drop -> restart Row -> switch to Park -> return to Row -> qualify climb -> rebuild Medium
      const autoCtx = await openFresh(t, { viewport: vp, dpr: 1, quality: 'auto' });
      const p = autoCtx.page;
      const startMed = await settleRace(p);
      t.equal(startMed.builtTier, 'medium', 'auto desktop starts at Medium');
      t.equal(startMed.worldTris, coldMed.worldTris, 'auto Medium matches cold Medium world tris');

      // Force governor drop to Low mid-race
      await p.evaluate(() => window.__game.act('governorDown', 'low'));
      const midDrop = await p.evaluate(inspectScene);
      t.equal(midDrop.tier, 'low', 'governor dropped tier to Low');
      t.equal(midDrop.lowRT, true, 'Low RT engages immediately');
      t.equal(midDrop.shadowOn, false, 'sun shadow turns off on Low');

      // Restart same track (Bathhouse Row) -> rebuilt at Low matching cold Low
      const dropRow = await settleRace(p, { track: 'bathhouse-row' });
      await saveShot(p, 'desktop', 'w2-b13-dropped-low-row');
      t.log('coldLow', JSON.stringify(coldLow));
      t.log('dropRow', JSON.stringify(dropRow));
      t.equal(dropRow.builtTier, 'low', 'rebuilt same course builds at Low');
      t.equal(dropRow.worldTris, coldLow.worldTris, 'stepped-down Low matches cold Low world tris');
      t.equal(dropRow.worldVariant, coldLow.worldVariant, 'stepped-down Low matches cold Low material variant');
      t.equal(dropRow.worldMats.lite, dropRow.worldMats.total, 'every brick world material in Low has LITE define');
      t.equal(dropRow.worldMats.shadow, 0, 'zero world materials sample shadows in Low');
      t.equal(dropRow.worldMats.bevel, 0, 'zero world materials use BEVEL in Low');
      t.equal(dropRow.worldMats.a2c, 0, 'zero world materials use A2C in Low');
      t.equal(dropRow.lmDefines, coldLow.lmDefines, 'landmark Fordyce defines match cold Low exactly');
      t.equal(dropRow.heroMat, coldLow.heroMat, 'hero KartView LOD and defines match cold Low exactly');
      t.equal(dropRow.fxLit, coldLow.fxLit, 'Fx lit item shader matches cold Low exactly');
      t.equal(dropRow.size, coldLow.size, 'presentation canvas size matches cold Low');
      t.equal(dropRow.sceneSize, coldLow.sceneSize, 'scene target size matches cold Low');
      t.equal(dropRow.blit, true, 'Low uses native blit presentation');
      t.expect(dropRow.draws <= 120 && dropRow.tris <= 120000, `Low budgets met (${dropRow.draws} draws, ${dropRow.tris} tris)`);

      // Switch to Park Avenue then return to Bathhouse Row -> stays exact Low variant
      const dropPark = await settleRace(p, { track: 'park-avenue' });
      t.equal(dropPark.worldVariant, coldLow.worldVariant, 'Park Avenue on stepped-down Low keeps Low variant');
      const returnRow = await settleRace(p, { track: 'bathhouse-row' });
      t.equal(returnRow.lmDefines, coldLow.lmDefines, 'revisited Fordyce landmark stays on Low variant');

      // Qualify for climb: must NOT promote during play, MUST climb on next race start
      await p.evaluate(() => window.__game.act('lastRace', { windows: 12, worst: 0.016, cpu: 2 }));
      const beforeNext = await p.evaluate(inspectScene);
      t.equal(beforeNext.tier, 'low', 'no mid-race promotion after smooth reading');

      const climbedMed = await settleRace(p, { track: 'bathhouse-row' });
      await saveShot(p, 'desktop', 'w2-b13-climbed-med-row');
      t.log('climbedMed', JSON.stringify(climbedMed));
      t.equal(climbedMed.builtTier, 'medium', 'climbed back to Medium between races');
      t.equal(climbedMed.worldTris, coldMed.worldTris, 'climbed Medium matches cold Medium world tris');
      t.equal(climbedMed.worldVariant, coldMed.worldVariant, 'climbed Medium matches cold Medium material variant');
      t.equal(climbedMed.lmDefines, coldMed.lmDefines, 'climbed Fordyce landmark matches cold Medium defines');
      t.equal(climbedMed.heroMat, coldMed.heroMat, 'climbed hero KartView matches cold Medium');
      t.equal(climbedMed.fxLit, coldMed.fxLit, 'climbed Fx lit shader matches cold Medium');
      t.equal(climbedMed.lowRT, false, 'climbed Medium releases Low RT');
      t.equal(climbedMed.shadowOn, true, 'climbed Medium restores sun shadow');
      t.expect(climbedMed.draws <= 200 && climbedMed.tris <= 450000, `Medium budgets met (${climbedMed.draws} draws, ${climbedMed.tris} tris)`);
      await autoCtx.ctx.close();
    },
  },
  {
    name: 'w2-b13 W3-S5-03 non-MSAA and WebGL1 capability guards: no A2C without samples and no AO without WebGL2',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(10000);
      const vp = { width: 1280, height: 800 };

      // 1) Non-MSAA Medium context -> zero A2C defines or alphaToCoverage flags
      const noMsaaCtx = await openFresh(t, {
        viewport: vp,
        dpr: 1,
        quality: 'medium',
        initScript: () => {
          const orig = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (type, attrs) {
            const ctx = orig.call(this, type, type && type.includes('webgl') ? { ...(attrs || {}), antialias: false } : attrs);
            if (ctx && type && type.includes('webgl')) {
              const origAttrs = ctx.getContextAttributes.bind(ctx);
              ctx.getContextAttributes = () => ({ ...(origAttrs() || {}), antialias: false });
              const origParam = ctx.getParameter.bind(ctx);
              ctx.getParameter = (p) => (p === ctx.SAMPLES ? 0 : origParam(p));
            }
            return ctx;
          };
        },
      });
      const noMsaa = await settleRace(noMsaaCtx.page);
      t.log('noMsaa', JSON.stringify(noMsaa));
      t.equal(noMsaa.hasMSAA, false, 'non-MSAA context detected as hasMSAA=false');
      t.equal(noMsaa.worldMats.a2c, 0, 'zero world materials enable A2C define without MSAA');
      t.equal(noMsaa.worldMats.a2cProp, 0, 'zero world materials set alphaToCoverage without MSAA');
      t.equal(noMsaa.heroMat.a2c, false, 'hero KartView does not enable A2C without MSAA');
      await noMsaaCtx.ctx.close();

      // 2) Non-WebGL2 capability flag with High tier requested -> SSAO must NOT instantiate
      const gl1Ctx = await openFresh(t, {
        viewport: vp,
        dpr: 1,
        quality: 'high',
        initScript: () => {
          let threeVal;
          Object.defineProperty(window, 'THREE', {
            configurable: true,
            get() { return threeVal; },
            set(v) {
              if (v && v.WebGLRenderer) {
                const Orig = v.WebGLRenderer;
                const Wrapped = function (...args) {
                  const inst = new Orig(...args);
                  inst.capabilities = { ...inst.capabilities, isWebGL2: false };
                  return inst;
                };
                Wrapped.prototype = Orig.prototype;
                threeVal = { ...v, WebGLRenderer: Wrapped };
              } else threeVal = v;
            },
          });
        },
      });
      const gl1 = await settleRace(gl1Ctx.page);
      t.log('nonWebgl2High', JSON.stringify(gl1));
      t.equal(gl1.isWebGL2, false, 'non-WebGL2 capability detected');
      t.equal(gl1.ssao, false, 'SSAO is never instantiated without WebGL2');
      t.expect(gl1.draws > 0 && gl1.draws <= 220, `non-WebGL2 High renders cleanly within budget (${gl1.draws} draws)`);
      await gl1Ctx.ctx.close();
    },
  },
  {
    name: 'w2-b13 W3-S5-03 qa6_tier: DPR 2 phone 390x844 High -> Medium -> Low downgrade, rotation, and all-course + arena + Trial ghost budgets',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(10000);
      const { ctx, page } = await openFresh(t, { viewport: { width: 390, height: 844 }, dpr: 2, quality: 'high' });

      // Enable auto governor on High to exercise real sustained-load hysteresis drops High -> Medium -> Low
      await page.evaluate(() => { window.TR_APP.App.governor.auto = true; });
      const hi = await settleRace(page, { track: 'bathhouse-row' });
      t.log('dpr2High', JSON.stringify(hi));
      t.equal(hi.builtTier, 'high', 'starts at High');
      t.equal(hi.size.w, 780, 'High at DPR 2 uses 2x width (780)');
      t.equal(hi.size.h, 1688, 'High at DPR 2 uses 2x height (1688)');
      t.equal(hi.ssao, true, 'High WebGL2 enables SSAO');
      t.expect(hi.draws <= 220 && hi.tris <= 1600000, `High 390x844 DPR2 within budget (${hi.draws} draws, ${hi.tris} tris)`);

      // Force sustained load via governor.frame() -> drops High -> Medium
      const drop1 = await page.evaluate(() => {
        const A = window.TR_APP.App, g = A.governor;
        let d = null;
        for (let i = 0; i < 6 * 30; i++) d = g.frame(1 / 30, true, 12, true) || d;
        if (d) window.__game.act('governorDown', d);
        return d;
      });
      t.equal(drop1, 'medium', 'sustained load drops High -> Medium');
      const med = await settleRace(page, { track: 'bathhouse-row' });
      t.log('dpr2Med', JSON.stringify(med));
      t.equal(med.builtTier, 'medium', 'next race builds at Medium');
      t.equal(med.ssao, false, 'SSAO disposed on Medium');
      t.equal(med.shadowSize, 1024, 'shadow map resized to Medium 1024');
      t.equal(med.shadowRadius, 40, 'shadow radius resized to Medium 40');
      t.equal(med.size.w, Math.round(390 * 1.5), 'Medium at DPR 2 caps at 1.5x width (585)');
      t.equal(med.size.h, Math.round(844 * 1.5), 'Medium at DPR 2 caps at 1.5x height (1266)');
      t.expect(med.draws <= 200 && med.tris <= 450000, `Medium 390x844 DPR2 within budget (${med.draws} draws, ${med.tris} tris)`);

      // Force sustained load again -> drops Medium -> Low
      const drop2 = await page.evaluate(() => {
        const A = window.TR_APP.App, g = A.governor;
        let d = null;
        for (let i = 0; i < 6 * 30; i++) d = g.frame(1 / 30, true, 12, true) || d;
        if (d) window.__game.act('governorDown', d);
        return d;
      });
      t.equal(drop2, 'low', 'sustained load drops Medium -> Low');
      const low = await settleRace(page, { track: 'bathhouse-row' });
      await saveShot(page, 'mobile', 'w2-b13-dpr2-low-portrait');
      t.log('dpr2LowPortrait', JSON.stringify(low));
      t.equal(low.builtTier, 'low');
      t.expect(low.size.w >= 390 && low.size.h >= 844, `Low native canvas covers 390x844 (${low.size.w}x${low.size.h})`);
      t.expect(low.sceneSize.w <= Math.ceil(390 * 0.85) && low.sceneSize.h <= Math.ceil(844 * 0.85), `Low scene ${low.sceneSize.w}x${low.sceneSize.h} <= ceil(0.85*CSS)`);
      t.equal(low.blit, true, 'Low presents via blit');
      t.expect(low.passes === 2, `Low passes = ${low.passes} (scene + blit)`);
      t.expect(low.hudRect.w >= 390 && low.hudRect.h >= 844, `HUD covers CSS viewport (${JSON.stringify(low.hudRect)})`);
      t.expect(low.draws <= 120 && low.tris <= 120000, `Low portrait within budget (${low.draws} draws, ${low.tris} tris)`);

      // Rotate to landscape 844x390 -> native backing store & 0.85 scene update cleanly
      await page.setViewportSize({ width: 844, height: 390 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const rot = await page.evaluate(inspectScene);
      await saveShot(page, 'mobile', 'w2-b13-dpr2-low-landscape');
      t.log('dpr2LowLandscape', JSON.stringify(rot));
      t.expect(rot.size.w >= 844 && rot.size.h >= 390, `rotated native canvas covers 844x390 (${rot.size.w}x${rot.size.h})`);
      t.expect(rot.sceneSize.w <= Math.ceil(844 * 0.85) && rot.sceneSize.h <= Math.ceil(390 * 0.85), `rotated Low scene ${rot.sceneSize.w}x${rot.sceneSize.h} <= ceil(0.85*CSS)`);

      // Rotate back and check all 8 courses, arena, and Time Trial with par ghost on Low
      await page.setViewportSize({ width: 390, height: 844 });
      const routes = [
        { mode: 'quick', track: 'park-avenue' },
        { mode: 'quick', track: 'bridge-street' },
        { mode: 'quick', track: 'whittington-valley' },
        { mode: 'quick', track: 'hs-mountain' },
        { mode: 'quick', track: 'goat-rock-gulpha' },
        { mode: 'quick', track: 'west-mountain' },
        { mode: 'quick', track: 'sunset-ridge' },
        { mode: 'battle', track: 'hill-wheatley' },
        { mode: 'timetrial', track: 'bathhouse-row', count: 1 },
      ];
      for (const rt of routes) {
        const st = await settleRace(page, rt);
        t.log('lowRoute:' + rt.track + ':' + rt.mode, JSON.stringify({ draws: st.draws, tris: st.tris, sceneSize: st.sceneSize, size: st.size, variant: st.worldVariant }));
        t.equal(st.builtTier, 'low', `${rt.track} (${rt.mode}) builds at Low`);
        t.expect(st.draws <= 120 && st.tris <= 120000, `${rt.track} (${rt.mode}) Low budget (${st.draws} <= 120, ${st.tris} <= 120000)`);
        t.expect(st.sceneSize.w <= 332 && st.sceneSize.h <= 717, `${rt.track} (${rt.mode}) Low scene capped (${st.sceneSize.w}x${st.sceneSize.h})`);
      }

      await ctx.close();
    },
  },
];
