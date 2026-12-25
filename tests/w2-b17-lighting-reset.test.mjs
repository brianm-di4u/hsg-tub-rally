// W2-B17 (W3-S2-02 / W6-S6-19 / s4-return-day): Browser verification of repeatable lighting across
// Row <-> Sunset, Goat Rock <-> Park, same-course retries, governor drop + between-race climb, and WebGL context restore.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b17/s2-02'
);

async function saveShot(page, viewport, name) {
  const dir = path.join(SHOT_DIR, viewport);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function samplePose(t, track, opts = {}) {
  await t.game('newGame', { track, team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true, ...opts });
  await t.waitIdle(12000);
  await t.game('act', 'skipCountdown');
  await t.game('act', 'clock', 1400);
  await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
  await t.game('step', 125);
  await t.game('act', 'input', null);
  await t.page.evaluate(() => { window.TR_APP.App.cam.snap(); });
  await t.waitFrames(5);

  return t.page.evaluate(() => {
    const { App } = window.TR_APP;
    const v = App.views[App.race.player], u = v.mat.uniforms;
    const gl = App.renderer.gl.getContext();
    const cw = gl.drawingBufferWidth, ch = gl.drawingBufferHeight;
    // Read 3 clean WebGL framebuffer patches (road, hero crew center, upper-left landmark/Fordyce side)
    const readPatch = (nx, ny) => {
      const px = Math.max(4, Math.min(cw - 8, Math.round(cw * nx)));
      const py = Math.max(4, Math.min(ch - 8, Math.round(ch * (1 - ny))));
      const buf = new Uint8Array(4 * 4 * 4);
      gl.readPixels(px - 2, py - 2, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < buf.length; i += 4) { r += buf[i]; g += buf[i + 1]; b += buf[i + 2]; }
      return [Math.round(r / 16), Math.round(g / 16), Math.round(b / 16)];
    };
    const fordyce = App.world?.getObjectByName('landmark:fordyce');
    const fordyceDefs = [];
    if (fordyce) fordyce.traverse((o) => { if (o.isMesh && o.material?.defines) fordyceDefs.push(`${o.name}:${Object.keys(o.material.defines).sort().join(',')}`); });
    return {
      tier: App.tier,
      builtTier: App.builtTier || App.tier,
      variant: App.world?.userData?.variant || null,
      draws: App.renderer.info.draws,
      tris: App.renderer.info.tris,
      sun: [u.uSun.value.x, u.uSun.value.y, u.uSun.value.z].map((x) => +x.toFixed(5)),
      amb: +u.uAmb.value.toFixed(4),
      diff: +u.uDiff.value.toFixed(4),
      tint: [u.uLightTint.value.r, u.uLightTint.value.g, u.uLightTint.value.b].map((x) => +x.toFixed(4)),
      hemiSky: u.uHemiSky.value.getHexString(),
      hemiGround: u.uHemiGround.value.getHexString(),
      horizon: u.uHorizon.value.getHexString(),
      fog: [u.uFogColor.value.getHexString(), u.uFogNear.value, u.uFogFar.value],
      shadowSoft: +u.uShadowSoft.value.toFixed(4),
      shadowOn: u.uShadowOn.value,
      fill: +u.uFill.value.toFixed(4),
      fordyceDefs,
      patches: {
        road: readPatch(0.32, 0.72),
        crew: readPatch(0.50, 0.68),
        landmark: readPatch(0.18, 0.36),
      },
    };
  });
}

const maxPatchDelta = (a, b) => {
  let mx = 0;
  for (const k of ['road', 'crew', 'landmark']) {
    for (let i = 0; i < 3; i++) mx = Math.max(mx, Math.abs(a.patches[k][i] - b.patches[k][i]));
  }
  return mx;
};

export const tests = [
  {
    name: 'W3-S2-02 course-light-history & s4-return-day: fresh Row/Goat Rock match post-Sunset/Park revisits, retries, and governor cycle',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

      const freshRow = await samplePose(t, 'bathhouse-row');
      await saveShot(t.page, t.viewport, 'row-fresh');
      t.equal(freshRow.amb, 0.55, 'fresh Row uAmb is 0.55');
      t.equal(freshRow.diff, 0.6, 'fresh Row uDiff is 0.60');

      const sunset = await samplePose(t, 'sunset-ridge');
      t.equal(sunset.amb, 0.8, 'Sunset Ridge uAmb is 0.80');
      t.equal(sunset.diff, 0.62, 'Sunset Ridge uDiff is 0.62');
      t.expect(sunset.shadowSoft > 2.0, 'Sunset Ridge widens shadow softness');

      const rowAfterSunset = await samplePose(t, 'bathhouse-row');
      await saveShot(t.page, t.viewport, 'row-after-sunset');
      t.log('row-compare', JSON.stringify({ freshRow, rowAfterSunset, delta: maxPatchDelta(freshRow, rowAfterSunset) }));
      t.equal(rowAfterSunset.amb, freshRow.amb, 'Row after Sunset restores uAmb = 0.55');
      t.equal(rowAfterSunset.diff, freshRow.diff, 'Row after Sunset restores uDiff = 0.60');
      t.equal(rowAfterSunset.sun, freshRow.sun, 'Row after Sunset restores uSun');
      t.equal(rowAfterSunset.tint, freshRow.tint, 'Row after Sunset restores uLightTint');
      t.equal(rowAfterSunset.hemiSky, freshRow.hemiSky, 'Row after Sunset restores uHemiSky');
      t.equal(rowAfterSunset.hemiGround, freshRow.hemiGround, 'Row after Sunset restores uHemiGround');
      t.equal(rowAfterSunset.horizon, freshRow.horizon, 'Row after Sunset restores uHorizon');
      t.equal(rowAfterSunset.fog, freshRow.fog, 'Row after Sunset restores fog');
      t.equal(rowAfterSunset.shadowSoft, freshRow.shadowSoft, 'Row after Sunset restores uShadowSoft');
      t.equal(rowAfterSunset.fordyceDefs, freshRow.fordyceDefs, 'Fordyce landmark shader defines match fresh Row');
      t.expect(maxPatchDelta(freshRow, rowAfterSunset) <= 1, `Row after Sunset pixels match fresh Row (delta=${maxPatchDelta(freshRow, rowAfterSunset)})`);

      // Same-course retry on Row must also keep identical lighting
      const rowRetry = await samplePose(t, 'bathhouse-row');
      t.equal(rowRetry.amb, freshRow.amb, 'Row retry preserves uAmb');
      t.equal(rowRetry.diff, freshRow.diff, 'Row retry preserves uDiff');
      t.expect(maxPatchDelta(freshRow, rowRetry) <= 1, `Row retry pixels match fresh Row (delta=${maxPatchDelta(freshRow, rowRetry)})`);

      // Fresh Goat Rock vs Park Avenue -> Goat Rock
      const freshGoat = await samplePose(t, 'goat-rock-gulpha');
      await saveShot(t.page, t.viewport, 'goat-fresh');
      t.equal(freshGoat.amb, 0.55, 'fresh Goat Rock uAmb is 0.55');
      t.equal(freshGoat.diff, 0.6, 'fresh Goat Rock uDiff is 0.60');

      const park = await samplePose(t, 'park-avenue');
      t.equal(park.amb, 0.64, 'Park Avenue uAmb is 0.64');
      t.equal(park.diff, 0.55, 'Park Avenue uDiff is 0.55');
      t.expect(park.tint[1] < 0.9, 'Park dusk stays distinct from daylight');

      const goatAfterPark = await samplePose(t, 'goat-rock-gulpha');
      await saveShot(t.page, t.viewport, 'goat-after-park');
      t.log('goat-compare', JSON.stringify({ freshGoat, goatAfterPark, delta: maxPatchDelta(freshGoat, goatAfterPark) }));
      t.equal(goatAfterPark.amb, 0.55, 'Goat Rock after Park restores uAmb = 0.55');
      t.equal(goatAfterPark.diff, 0.6, 'Goat Rock after Park restores uDiff = 0.60');
      t.equal(goatAfterPark.tint, freshGoat.tint, 'Goat Rock after Park restores uLightTint');
      t.equal(goatAfterPark.hemiSky, freshGoat.hemiSky, 'Goat Rock after Park restores uHemiSky');
      t.equal(goatAfterPark.shadowSoft, freshGoat.shadowSoft, 'Goat Rock after Park restores uShadowSoft');
      t.expect(maxPatchDelta(freshGoat, goatAfterPark) <= 1, `Goat Rock after Park pixels match fresh Goat Rock (delta=${maxPatchDelta(freshGoat, goatAfterPark)})`);

      // Desktop Medium: governor drop to Low -> verify no mid-race climb -> eligible between-race climb -> exact Medium Row parity
      if (t.viewport === 'desktop') {
        await samplePose(t, 'park-avenue');
        await t.game('act', 'governorDown', 'low');
        const droppedRow = await samplePose(t, 'bathhouse-row');
        t.equal(droppedRow.builtTier, 'low', 'governor drop builds Row at Low');
        t.equal(droppedRow.amb, 0.55, 'dropped Low Row keeps 0.55 amb (no Park carryover)');
        t.equal(droppedRow.diff, 0.6, 'dropped Low Row keeps 0.60 diff');
        t.expect(droppedRow.draws <= 120 && droppedRow.tris <= 120000, `dropped Low Row inside cap (${droppedRow.draws}/${droppedRow.tris})`);

        // Qualify smooth race metrics: tier MUST NOT climb during active race
        await t.game('act', 'lastRace', { windows: 12, worst: 0.015, cpu: 2 });
        const midTier = await t.page.evaluate(() => window.TR_APP.App.tier);
        t.equal(midTier, 'low', 'quality never rises during a live race');

        // Next race start climbs cleanly back to Medium and matches freshRow
        const climbedRow = await samplePose(t, 'bathhouse-row');
        await saveShot(t.page, t.viewport, 'row-after-climb');
        t.equal(climbedRow.builtTier, 'medium', 'eligible between-race return climbs back to Medium');
        t.equal(climbedRow.amb, freshRow.amb, 'climbed Row restores exact uAmb');
        t.equal(climbedRow.diff, freshRow.diff, 'climbed Row restores exact uDiff');
        t.equal(climbedRow.variant, freshRow.variant, 'climbed Row restores exact material variant');
        t.equal(climbedRow.fordyceDefs, freshRow.fordyceDefs, 'climbed Fordyce defines match fresh Medium');
        t.expect(maxPatchDelta(freshRow, climbedRow) <= 1, `climbed Row matches fresh Medium pixels (delta=${maxPatchDelta(freshRow, climbedRow)})`);
      }
    },
  },
  {
    name: 'W3-S2-02 qa6_light_reset: cold Row -> Park -> Row -> WebGL context loss/restore keeps exact Row preset',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

      const coldRow = await samplePose(t, 'bathhouse-row');
      await samplePose(t, 'park-avenue');
      const backRow = await samplePose(t, 'bathhouse-row');
      t.equal(backRow.amb, coldRow.amb, 'Row after Park matches cold Row uAmb');
      t.equal(backRow.diff, coldRow.diff, 'Row after Park matches cold Row uDiff');
      t.equal(backRow.tint, coldRow.tint, 'Row after Park matches cold Row uLightTint');
      t.expect(maxPatchDelta(coldRow, backRow) <= 1, `Row after Park pixels match cold Row (delta=${maxPatchDelta(coldRow, backRow)})`);

      // Trigger real WebGL context loss + restore at the identical Row pose
      await t.page.evaluate(() => {
        const gl = document.querySelector('#gl').getContext('webgl2') || document.querySelector('#gl').getContext('webgl');
        window.__loseW2B17 = gl.getExtension('WEBGL_lose_context');
        window.__loseW2B17.loseContext();
      });
      await t.page.waitForFunction(() => window.TR_APP.App.glLost === true, null, { timeout: 5000 });
      await t.page.evaluate(() => { window.__loseW2B17.restoreContext(); });
      await t.page.waitForFunction(() => window.TR_APP.App.glLost === false, null, { timeout: 5000 });
      await t.waitFrames(5);

      const restoredRow = await t.page.evaluate(() => {
        const { App } = window.TR_APP;
        const u = App.views[App.race.player].mat.uniforms;
        return {
          sun: [u.uSun.value.x, u.uSun.value.y, u.uSun.value.z].map((x) => +x.toFixed(5)),
          amb: +u.uAmb.value.toFixed(4),
          diff: +u.uDiff.value.toFixed(4),
          tint: [u.uLightTint.value.r, u.uLightTint.value.g, u.uLightTint.value.b].map((x) => +x.toFixed(4)),
          hemiSky: u.uHemiSky.value.getHexString(),
          hemiGround: u.uHemiGround.value.getHexString(),
          horizon: u.uHorizon.value.getHexString(),
          shadowSoft: +u.uShadowSoft.value.toFixed(4),
          draws: App.renderer.info.draws,
        };
      });
      await saveShot(t.page, t.viewport, 'row-after-context-restore');
      t.log('context-restore', JSON.stringify({ coldRow: { amb: coldRow.amb, diff: coldRow.diff, tint: coldRow.tint, shadowSoft: coldRow.shadowSoft }, restoredRow }));
      t.equal(restoredRow.sun, coldRow.sun, 'context restore retains exact uSun');
      t.equal(restoredRow.amb, coldRow.amb, 'context restore retains exact uAmb');
      t.equal(restoredRow.diff, coldRow.diff, 'context restore retains exact uDiff');
      t.equal(restoredRow.tint, coldRow.tint, 'context restore retains exact uLightTint');
      t.equal(restoredRow.hemiSky, coldRow.hemiSky, 'context restore retains exact uHemiSky');
      t.equal(restoredRow.hemiGround, coldRow.hemiGround, 'context restore retains exact uHemiGround');
      t.equal(restoredRow.horizon, coldRow.horizon, 'context restore retains exact uHorizon');
      t.equal(restoredRow.shadowSoft, coldRow.shadowSoft, 'context restore retains exact uShadowSoft');
      t.expect(restoredRow.draws > 0, `context restore draws frame (${restoredRow.draws} draws)`);
    },
  },
];
