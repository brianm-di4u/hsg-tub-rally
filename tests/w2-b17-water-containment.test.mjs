// W2-B17 (W3-P-N02 / W6-S4-05): Browser verification of water_inside_moving_bowl,
// water_shallow_live_load, and s4-last-water on Low and Medium, across packed and fallback tubs.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b17/p-n02'
);

async function saveShot(page, viewport, name) {
  const dir = path.join(SHOT_DIR, viewport);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

function readWaterMetrics() {
  const { App } = window.TR_APP;
  const r = App.race, me = r.karts[r.player], v = App.views[r.player];
  const wm = v.mat.uniforms.uParts.value[23];
  const pos = new window.THREE.Vector3(), quat = new window.THREE.Quaternion(), scl = new window.THREE.Vector3();
  wm.decompose(pos, quat, scl);
  const eul = new window.THREE.Euler().setFromQuaternion(quat, 'YXZ');
  const wp = v.water.geometry.attributes.position.array;
  const vec = new window.THREE.Vector3();
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < wp.length; i += 3) {
    vec.set(wp[i] * scl.x, wp[i + 1], wp[i + 2] * scl.z).applyQuaternion(quat);
    const wy = vec.y + pos.y;
    if (wy < minY) minY = wy;
    if (wy > maxY) maxY = wy;
  }
  const canvas = App.hud.el.water, ctx = canvas.getContext('2d');
  // Sample bottom band strictly inside HUD tub silhouette (y=63..67, above 3 px outline at y=68.5..71.5)
  const px = ctx.getImageData(45, 63, 60, 5).data;
  let liquidPx = 0;
  for (let i = 0; i < px.length; i += 4) {
    // Non-cream interior pixel (cream #E9E4DA has R~233,G~228,B~218; blue #3FA8C0 or low-red #E2574C or dark crosshatch)
    if (Math.abs(px[i] - 233) + Math.abs(px[i + 1] - 228) + Math.abs(px[i + 2] - 218) > 35) liquidPx++;
  }
  return {
    tier: App.tier,
    draws: App.renderer.info.draws,
    tris: App.renderer.info.tris,
    visible: v.water.visible,
    gal: +me.water.gal.toFixed(4),
    tf: +me.water.tf.toFixed(4),
    tr: +me.water.tr.toFixed(4),
    spillFx: +me.water.spillFx.toFixed(4),
    out: !!me.out,
    y: +pos.y.toFixed(4),
    minY: +minY.toFixed(4),
    maxY: +maxY.toFixed(4),
    rx: +eul.x.toFixed(4),
    rz: +eul.z.toFixed(4),
    sx: +scl.x.toFixed(4),
    sz: +scl.z.toFixed(4),
    floor: v.pv.bowl.floor,
    rim: v.pv.bowl.rim,
    hudLabel: App.hud.el.water.getAttribute('aria-label'),
    hudAmount: App.hud.el.amount.textContent,
    hudStatus: App.hud.el.waterStatus.textContent,
    hudLiquidPx: liquidPx,
  };
}

export const tests = [
  {
    name: 'W3-P-N02 water_inside_moving_bowl: 125-tick Row & Park launch, brake, L/R turns, Pause/Resume & Reduced Motion',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

      for (const track of ['bathhouse-row', 'park-avenue']) {
        await t.game('newGame', { track, team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
        await t.waitIdle(12000);
        await t.game('act', 'skipCountdown');
        await t.game('act', 'clock', 1400);
        await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
        await t.game('step', 125);
        await t.game('act', 'input', null);
        await t.page.evaluate(() => { window.TR_APP.App.cam.snap(); });
        await t.waitFrames(4);

        const m125 = await t.page.evaluate(readWaterMetrics);
        t.log(`${track}-125`, JSON.stringify(m125));
        t.equal(m125.visible, true, `${track} tick 125 water visible`);
        t.expect(m125.maxY <= m125.rim + 0.005 && m125.minY >= m125.floor - 0.005, `${track} tick 125 water [${m125.minY}, ${m125.maxY}] inside [${m125.floor}, ${m125.rim}]`);
        if (track === 'bathhouse-row') {
          await saveShot(t.page, t.viewport, 'row-125-chase');
          // Side witness at the exact 125th tick
          await t.game('act', 'camLook', 'player', 3.4, 0.22, Math.PI / 2);
          await t.waitFrames(3);
          await saveShot(t.page, t.viewport, 'row-125-side');
          await t.game('act', 'camLook', null);

          // Brake, sharp left turn, sharp right turn -> both tilt directions visible & contained
          await t.game('act', 'input', { push: 0, steer: 0, brake: true, hop: false, item: false });
          await t.game('step', 22);
          await t.waitFrames(2);
          const mBrake = await t.page.evaluate(readWaterMetrics);

          await t.game('act', 'input', { push: 1, steer: -1, brake: false, hop: false, item: false });
          await t.game('step', 32);
          await t.waitFrames(2);
          const mLeft = await t.page.evaluate(readWaterMetrics);

          await t.game('act', 'input', { push: 1, steer: 1, brake: false, hop: false, item: false });
          await t.game('step', 38);
          await t.waitFrames(2);
          const mRight = await t.page.evaluate(readWaterMetrics);
          await t.game('act', 'input', null);

          t.log('row-maneuvers', JSON.stringify({ mBrake, mLeft, mRight }));
          for (const [tag, m] of [['brake', mBrake], ['left', mLeft], ['right', mRight]]) {
            t.expect(m.maxY <= m.rim + 0.005 && m.minY >= m.floor - 0.005, `${tag}: water [${m.minY}, ${m.maxY}] inside [${m.floor}, ${m.rim}]`);
          }
          t.expect(mLeft.rz * mRight.rz < 0, `opposite turns produce opposite roll tilt signs (left=${mLeft.rz}, right=${mRight.rz})`);

          // Interrupt a spill with Pause and Resume -> frozen pose holds cleanly and first frame after return agrees
          await t.game('act', 'hit', 4);
          await t.game('step', 2);
          await t.waitFrames(2);
          const prePause = await t.page.evaluate(readWaterMetrics);
          await t.game('pause');
          await t.waitFrames(4);
          const inPause = await t.page.evaluate(readWaterMetrics);
          t.equal(inPause.gal, prePause.gal, 'Pause holds exact water load');
          t.equal(inPause.y, prePause.y, 'Pause holds exact water height');
          t.equal(inPause.rx, prePause.rx, 'Pause holds exact water pitch');
          t.equal(inPause.rz, prePause.rz, 'Pause holds exact water roll');

          // Compare Reduced Motion at the exact same held tick
          await t.page.evaluate(() => { window.TR_APP.App.reducedMotion = true; document.body.classList.add('reduced-motion'); });
          await t.waitFrames(3);
          const inRM = await t.page.evaluate(readWaterMetrics);
          t.expect(inRM.maxY <= inRM.rim + 0.005 && inRM.minY >= inRM.floor - 0.005, 'Reduced Motion keeps water inside bowl');
          await saveShot(t.page, t.viewport, 'row-spill-reduced');
          await t.page.evaluate(() => { window.TR_APP.App.reducedMotion = false; document.body.classList.remove('reduced-motion'); });

          // Resume and step 1 frame
          await t.game('resume');
          await t.game('pause');
          await t.game('step', 1);
          await t.waitFrames(2);
          const postReturn = await t.page.evaluate(readWaterMetrics);
          t.expect(postReturn.maxY <= postReturn.rim + 0.005 && postReturn.minY >= postReturn.floor - 0.005, 'first frame after Resume stays inside bowl');
        }
      }
    },
  },
  {
    name: 'W3-P-N02 water_shallow_live_load & s4-last-water: packed & fallback 42-gal sweep 1..0.21 live vs 0.20/0 OUT + HUD clarity',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: true } });
      await t.game('newGame', { track: 'hill-wheatley', mode: 'battle', team: 'engine-six', classId: 'soak', seed: 42, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);
      await t.game('act', 'camLook', 'player', 3.4, 0.65, 0.75);
      await t.waitFrames(2);

      const sweep = async (gal, tf = 0.15, tr = -0.15, outFlag = false) => t.page.evaluate(({ g, f, r, o }) => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player], v = App.views[App.race.player];
        me.out = o;
        me.water.gal = g; me.water.tf = f; me.water.tr = r;
        v.slosh = [0, 0, 0, 0];
        v.update(me, { x: me.x, y: me.y, z: me.z, yaw: me.yaw, groundY: me.y }, 0, 1.4, true, App.track);
        App.hud.update(App.race, App.track, me, 0, App.camBearing);
        return ({ ...(() => {
          const wm = v.mat.uniforms.uParts.value[23];
          const pos = new window.THREE.Vector3(), quat = new window.THREE.Quaternion(), scl = new window.THREE.Vector3();
          wm.decompose(pos, quat, scl);
          const wp = v.water.geometry.attributes.position.array, vec = new window.THREE.Vector3();
          let minY = Infinity, maxY = -Infinity;
          for (let i = 0; i < wp.length; i += 3) {
            vec.set(wp[i] * scl.x, wp[i + 1], wp[i + 2] * scl.z).applyQuaternion(quat);
            const wy = vec.y + pos.y;
            if (wy < minY) minY = wy;
            if (wy > maxY) maxY = wy;
          }
          const ctx = App.hud.el.water.getContext('2d'), px = ctx.getImageData(45, 63, 60, 5).data;
          let liquidPx = 0;
          for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - 233) + Math.abs(px[i + 1] - 228) + Math.abs(px[i + 2] - 218) > 35) liquidPx++;
          return {
            visible: v.water.visible, y: +pos.y.toFixed(4), minY: +minY.toFixed(4), maxY: +maxY.toFixed(4),
            sx: +scl.x.toFixed(4), sz: +scl.z.toFixed(4), floor: v.pv.bowl.floor, rim: v.pv.bowl.rim,
            hudLabel: App.hud.el.water.getAttribute('aria-label'), hudAmount: App.hud.el.amount.textContent,
            hudStatus: App.hud.el.waterStatus.textContent, hudLiquidPx: liquidPx,
          };
        })() });
      }, { g: gal, f: tf, r: tr, o: outFlag });

      const rows = {};
      for (const g of [1.0, 0.85, 0.84, 0.50, 0.21]) {
        rows[g] = await sweep(g);
        t.equal(rows[g].visible, true, `${g} gal water surface visible`);
        t.expect(rows[g].y > rows[g].floor && rows[g].maxY <= rows[g].rim + 0.004 && rows[g].minY >= rows[g].floor - 0.004, `${g} gal stays inside bowl [${rows[g].floor}, ${rows[g].rim}]`);
        t.expect(rows[g].hudLabel.startsWith('LOW '), `${g} gal HUD marks low-but-live (${rows[g].hudLabel})`);
        t.expect(rows[g].hudLiquidPx > 80, `${g} gal HUD canvas draws visible low liquid sliver (${rows[g].hudLiquidPx} px)`);
      }
      t.equal(rows[0.21].hudLabel, 'LOW 0.21 GAL', '0.21 gal prints exact two-decimal LOW 0.21 GAL (never rounds to 0.2)');
      await t.waitFrames(2);
      await saveShot(t.page, t.viewport, 'arena-021-live-raised');

      // Refill a surviving 0.21 gal tub -> water rises cleanly and stays live
      const refilled = await sweep(4.5, 0.05, -0.05, false);
      t.equal(refilled.visible, true, 'refilled surviving tub shows raised water');
      t.expect(refilled.y > rows[0.21].y, 'refilled tub water height rises above 0.21 gal');
      t.expect(!refilled.hudLabel.startsWith('LOW '), `refilled tub clears LOW sign (${refilled.hudLabel})`);

      // Trigger real battle elimination at 0.20 gal -> OUT on first tick, empty tub & empty HUD
      await t.page.evaluate(() => { const me = window.TR_APP.App.race.karts[window.TR_APP.App.race.player]; me.out = false; me.water.gal = 0.20; });
      await t.game('step', 1);
      await t.waitFrames(3);
      const outState = await t.page.evaluate(readWaterMetrics);
      t.log('arena-sweep', JSON.stringify({ live021: rows[0.21], out020: outState }));
      t.equal(outState.out, true, '0.20 gal resolves OUT on first battle step');
      t.equal(outState.visible, false, '0.20 gal OUT hides 3D water sheet');
      t.equal(outState.hudLabel, 'OUT', '0.20 gal HUD reads OUT');
      t.equal(outState.hudLiquidPx, 0, '0.20 gal OUT HUD draws empty bowl (0 liquid px)');
      await saveShot(t.page, t.viewport, 'arena-020-out-raised');

      const empty0 = await sweep(0, 0, 0, true);
      t.equal(empty0.visible, false, '0 gal dry tub hides water');
      t.equal(empty0.hudLabel, 'OUT', '0 gal arena HUD reads OUT');
      t.equal(empty0.hudLiquidPx, 0, '0 gal arena HUD draws empty bowl');

      // Real fallback (buildKartGeo + LEGACY_PIVOTS) browser check on same viewport/tier via DecompressionStream=undefined
      const fbCtx = await t.page.context().browser().newContext({
        viewport: t.viewport === 'mobile' ? { width: 390, height: 844 } : { width: 1280, height: 800 },
        deviceScaleFactor: t.viewport === 'mobile' ? 2 : 1,
        hasTouch: t.viewport === 'mobile',
        isMobile: t.viewport === 'mobile',
      });
      const fbPage = await fbCtx.newPage();
      await fbPage.addInitScript(() => {
        window.__TEST__ = true;
        window.DecompressionStream = undefined;
        localStorage.setItem('hsg-tub-rally-v1', JSON.stringify({ v: 1, settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: true } }));
      });
      await fbPage.goto(t.page.url(), { waitUntil: 'domcontentloaded' });
      await fbPage.waitForFunction(() => window.__game && window.__game.isIdle(), null, { timeout: 25000 });
      await fbPage.evaluate(() => window.__game.newGame({ track: 'hill-wheatley', mode: 'battle', team: 'engine-six', classId: 'soak', seed: 42, count: 8, paused: true }));
      await fbPage.waitForFunction(() => window.__game.isIdle() && window.__game.getState().scene === 'race', null, { timeout: 25000 });
      await fbPage.evaluate(() => { window.__game.act('skipCountdown'); window.__game.act('clock', 1400); window.__game.act('camLook', 'player', 3.4, 0.65, 0.75); });
      const fbSweep = await fbPage.evaluate(() => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player], v = App.views[App.race.player];
        const runOne = (g, o) => {
          me.out = o; me.water.gal = g; me.water.tf = 0.22; me.water.tr = -0.22;
          v.slosh = [0, 0, 0, 0];
          v.update(me, { x: me.x, y: me.y, z: me.z, yaw: me.yaw, groundY: me.y }, 0, 1.4, true, App.track);
          App.hud.update(App.race, App.track, me, 0, App.camBearing);
          const wm = v.mat.uniforms.uParts.value[23];
          const pos = new window.THREE.Vector3(), quat = new window.THREE.Quaternion(), scl = new window.THREE.Vector3();
          wm.decompose(pos, quat, scl);
          const wp = v.water.geometry.attributes.position.array, vec = new window.THREE.Vector3();
          let minY = Infinity, maxY = -Infinity;
          for (let i = 0; i < wp.length; i += 3) {
            vec.set(wp[i] * scl.x, wp[i + 1], wp[i + 2] * scl.z).applyQuaternion(quat);
            const wy = vec.y + pos.y;
            if (wy < minY) minY = wy;
            if (wy > maxY) maxY = wy;
          }
          return { gal: g, visible: v.water.visible, y: +pos.y.toFixed(4), minY: +minY.toFixed(4), maxY: +maxY.toFixed(4), hud: App.hud.el.water.getAttribute('aria-label') };
        };
        const res = {
          linear: !!v.pv.bowl.linear,
          floor: v.pv.bowl.floor,
          rim: v.pv.bowl.rim,
          full42: runOne(42, false),
          live084: runOne(0.84, false),
          live021: runOne(0.21, false),
        };
        return res;
      });
      await fbPage.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await saveShot(fbPage, t.viewport, 'fallback-021-live');
      await fbPage.evaluate(() => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player], v = App.views[App.race.player];
        me.out = false; me.water.gal = 0;
        v.update(me, { x: me.x, y: me.y, z: me.z, yaw: me.yaw, groundY: me.y }, 0, 1.4, true, App.track);
        App.hud.update(App.race, App.track, me, 0, App.camBearing);
      });
      await fbPage.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await saveShot(fbPage, t.viewport, 'fallback-000-dry');
      const fbOut = await fbPage.evaluate(() => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player], v = App.views[App.race.player];
        me.out = true; me.water.gal = 0.20;
        v.update(me, { x: me.x, y: me.y, z: me.z, yaw: me.yaw, groundY: me.y }, 0, 1.4, true, App.track);
        App.hud.update(App.race, App.track, me, 0, App.camBearing);
        return { gal: 0.20, visible: v.water.visible, hud: App.hud.el.water.getAttribute('aria-label') };
      });
      fbSweep.out020 = fbOut;
      await fbCtx.close();
      t.log('fallback-sweep', JSON.stringify(fbSweep));
      t.equal(fbSweep.linear, true, 'fallback context actually uses LEGACY_PIVOTS fallback tub');
      t.equal(fbSweep.full42.visible, true, 'fallback 42 gal visible');
      t.expect(fbSweep.full42.maxY <= fbSweep.rim + 0.004 && fbSweep.full42.minY >= fbSweep.floor - 0.004, 'fallback 42 gal stays inside bowl');
      t.equal(fbSweep.live084.visible, true, 'fallback 0.84 gal visible');
      t.equal(fbSweep.live021.visible, true, 'fallback 0.21 gal visible');
      t.equal(fbSweep.live021.hud, 'LOW 0.21 GAL', 'fallback 0.21 gal HUD distinguishes low-but-live');
      t.equal(fbSweep.out020.visible, false, 'fallback 0.20 gal hides water');
      t.equal(fbSweep.out020.hud, 'OUT', 'fallback 0.20 gal HUD reads OUT');
      await t.game('act', 'camLook', null);
    },
  },
];
