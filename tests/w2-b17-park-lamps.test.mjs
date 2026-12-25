// W2-B17 (W3-S2-03 / W3-S3-08 / W6-S4-07): Browser verification of park-pool-grade,
// park_lamp_footprint, s4-lamp-receiver, and s4-return-day across desktop Medium & mobile Low.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b17/s2-03'
);

function decodePng(buf) {
  let off = 8, w = 0, h = 0, ct = 0;
  const idats = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; }
    else if (type === 'IDAT') idats.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = w * bpp, out = new Uint8Array(w * h * bpp);
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < h; y++) {
    const filt = raw[y * (stride + 1)], rowIn = y * (stride + 1) + 1, rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[rowIn + x];
      const a = x >= bpp ? out[rowOut + x - bpp] : 0;
      const b = y > 0 ? out[rowOut - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? out[rowOut - stride + x - bpp] : 0;
      let r = v;
      if (filt === 1) r = (v + a) & 255;
      else if (filt === 2) r = (v + b) & 255;
      else if (filt === 3) r = (v + ((a + b) >> 1)) & 255;
      else if (filt === 4) r = (v + paeth(a, b, c)) & 255;
      out[rowOut + x] = r;
    }
  }
  const luma = (x, y) => {
    const i = (y * w + x) * bpp;
    return 0.2126 * out[i] + 0.7152 * out[i + 1] + 0.0722 * out[i + 2];
  };
  const rgb = (x, y) => {
    const i = (y * w + x) * bpp;
    return [out[i], out[i + 1], out[i + 2]];
  };
  return { w, h, bpp, out, luma, rgb };
}

async function saveShot(page, viewport, name) {
  const dir = path.join(SHOT_DIR, viewport);
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, `${name}.png`);
  const buf = await page.screenshot({ path: p });
  return { path: p, png: decodePng(buf) };
}

function measureStripe(png, targetX, y, searchHalf = 32) {
  let bestX = targetX, bestGap = -1e9, bestStripeY = 0, bestAsphY = 0;
  for (let x = Math.max(16, targetX - searchHalf); x <= Math.min(png.w - 2, targetX + searchHalf); x++) {
    const sy = png.luma(x, y), ay = png.luma(x - 12, y), g = sy - ay;
    // Confirm the pixel is on the bright painted stripe (higher than inward asphalt)
    if (g > bestGap && sy > 120) { bestGap = g; bestX = x; bestStripeY = sy; bestAsphY = ay; }
  }
  return {
    baselineX: targetX, y,
    registeredX: bestX,
    dxFromBaseline: bestX - targetX,
    stripeY: +bestStripeY.toFixed(2),
    asphY: +bestAsphY.toFixed(2),
    gap: +bestGap.toFixed(2),
    stripeRGB: png.rgb(bestX, y),
    asphRGB: png.rgb(bestX - 12, y),
  };
}

async function startMatched125(t, track) {
  await t.game('newGame', { track, team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
  await t.waitIdle(12000);
  await t.game('act', 'skipCountdown');
  await t.game('act', 'clock', 1400);
  await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
  await t.game('step', 125);
  await t.game('act', 'input', null);
  await t.page.evaluate(() => { window.TR_APP.App.cam.snap(); });
  await t.waitFrames(5);
}

export const tests = [
  {
    name: 'W3-S2-03 s4-lamp-receiver & park-pool-grade: 125-tick Row & Park stripe Y-prime separation, sloped s=102/116 drive & look-back',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });
      const cap = t.viewport === 'mobile' ? { draws: 120, tris: 120000 } : { draws: 200, tris: 450000 };

      // 1) Bathhouse Row daylight control at tick 125
      await startMatched125(t, 'bathhouse-row');
      const rowShot = await saveShot(t.page, t.viewport, 'row-125');
      const rowCoord = t.viewport === 'mobile' ? [509, 620] : [965, 474];
      const rowM = measureStripe(rowShot.png, rowCoord[0], rowCoord[1]);
      const rowStats = await t.page.evaluate(() => ({
        tier: window.TR_APP.App.tier, draws: window.TR_APP.App.renderer.info.draws, tris: window.TR_APP.App.renderer.info.tris,
      }));
      t.log('row-125-stripe', JSON.stringify({ ...rowM, ...rowStats }));
      t.expect(rowStats.draws <= cap.draws && rowStats.tris <= cap.tris, `Row 125 inside tier cap (${rowStats.draws}/${rowStats.tris})`);

      // 2) Park Avenue dusk at tick 125
      await startMatched125(t, 'park-avenue');
      const parkShot = await saveShot(t.page, t.viewport, 'park-125');
      const parkCoord = t.viewport === 'mobile' ? [509, 620] : [901, 474];
      const parkM = measureStripe(parkShot.png, parkCoord[0], parkCoord[1]);
      const parkStats = await t.page.evaluate(() => {
        const { App } = window.TR_APP, w = App.world;
        const lampChunks = w.children.filter((c) => c.geometry?.attributes?.aLamp && 'LAMP_LIGHT' in (c.material?.defines || {})).length;
        return {
          tier: App.tier, draws: App.renderer.info.draws, tris: App.renderer.info.tris,
          hasLightPools: !!w.getObjectByName('lightpools'), lampChunks,
          uAmb: +App.views[0].mat.uniforms.uAmb.value.toFixed(4),
          uDiff: +App.views[0].mat.uniforms.uDiff.value.toFixed(4),
        };
      });
      t.log('park-125-stripe', JSON.stringify({ ...parkM, ...parkStats }));
      t.equal(parkStats.hasLightPools, false, 'Park Avenue has no floating lightpools mesh');
      t.expect(parkStats.lampChunks > 0, `Park Avenue has vertex-baked LAMP_LIGHT chunks (${parkStats.lampChunks})`);
      t.expect(parkStats.draws <= cap.draws && parkStats.tris <= cap.tris, `Park 125 inside tier cap (${parkStats.draws}/${parkStats.tris})`);

      // Verify baseline vs post-fix encoded luma Y' gaps on registered right stripe vs 12 image pixels inward
      if (t.viewport === 'desktop') {
        t.expect(parkM.gap > 70, `Desktop Park dusk right stripe gap exceeds baseline 70 (${parkM.gap} at x=${parkM.registeredX})`);
        t.expect(rowM.gap >= 92, `Desktop Row daylight right stripe retains >=92 (${rowM.gap} at x=${rowM.registeredX})`);
      } else {
        t.expect(parkM.gap > 64, `Mobile Park dusk right stripe gap exceeds baseline 64 (${parkM.gap} at x=${parkM.registeredX})`);
        t.expect(rowM.gap >= 125.5, `Mobile Row daylight right stripe retains >=126 within rounding (${rowM.gap} at x=${rowM.registeredX})`);
      }

      // 3) Drive through sloped lamps at s=102 and s=116 (approach, low oblique view, look-back)
      const driveThrough = async (s, d = 0) => {
        await t.game('act', 'teleport', s, d);
        await t.game('setState', { kart: { vf: 11 } });
        await t.game('act', 'camSnap');
        await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
        await t.game('step', 8);
        await t.game('act', 'input', null);
        await t.game('act', 'camSnap');
        await t.waitFrames(3);
      };

      await driveThrough(94, 0);
      const s102Stats = await t.page.evaluate(() => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player];
        return { s: +me.s.toFixed(1), draws: App.renderer.info.draws, tris: App.renderer.info.tris };
      });
      t.log('park-s102', JSON.stringify(s102Stats));
      t.expect(s102Stats.s >= 94 && s102Stats.s <= 108, `player reached Park s=102 sloped zone (s=${s102Stats.s})`);
      await saveShot(t.page, t.viewport, 'park-s102-approach');
      await t.game('act', 'camLook', 'player', 9.0, 0.20, 0.85);
      await t.waitFrames(3);
      await saveShot(t.page, t.viewport, 'park-s102-oblique');
      await t.game('act', 'camLook', null);

      await driveThrough(110, 0);
      const s116Stats = await t.page.evaluate(() => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player];
        return { s: +me.s.toFixed(1), draws: App.renderer.info.draws, tris: App.renderer.info.tris };
      });
      t.log('park-s116', JSON.stringify(s116Stats));
      t.expect(s116Stats.s >= 110 && s116Stats.s <= 124, `player reached Park s=116 sloped zone (s=${s116Stats.s})`);
      t.expect(s116Stats.draws <= cap.draws && s116Stats.tris <= cap.tris, `Park s=116 inside tier cap (${s116Stats.draws}/${s116Stats.tris})`);
      await saveShot(t.page, t.viewport, 'park-s116-approach');

      // Look back under sloped lamp at s=116 (yaw ~ 0.25 looks from ahead of player back down the sloped avenue)
      await t.game('act', 'camLook', 'player', 8.5, 0.22, 0.25);
      await t.waitFrames(3);
      await saveShot(t.page, t.viewport, 'park-s116-lookback');
      await t.game('act', 'camLook', null);
    },
  },
  {
    name: 'W3-S2-03 s4-return-day: direct Row & Goat Rock controls match Sunset->Row (with retry) and Park->Goat Rock',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

      const sampleClean = async (track, shotName) => {
        await startMatched125(t, track);
        const s = await saveShot(t.page, t.viewport, shotName);
        const u = await t.page.evaluate(() => {
          const su = window.TR_APP.App.views[0].mat.uniforms;
          return {
            amb: +su.uAmb.value.toFixed(4), diff: +su.uDiff.value.toFixed(4),
            tint: su.uLightTint.value.getHexString(), horizon: su.uHorizon.value.getHexString(),
          };
        });
        return { png: s.png, u };
      };
      const patchDiff = (a, b) => {
        const x0 = Math.floor(a.w * 0.35), x1 = Math.floor(a.w * 0.65);
        const y0 = Math.floor(a.h * 0.55), y1 = Math.floor(a.h * 0.72);
        let maxD = 0;
        for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
          const ra = a.rgb(x, y), rb = b.rgb(x, y);
          const d = Math.max(Math.abs(ra[0] - rb[0]), Math.abs(ra[1] - rb[1]), Math.abs(ra[2] - rb[2]));
          if (d > maxD) maxD = d;
        }
        return maxD;
      };

      const rowFresh = await sampleClean('bathhouse-row', 'return-row-fresh');
      await startMatched125(t, 'sunset-ridge');
      const rowAfterSunset = await sampleClean('bathhouse-row', 'return-row-after-sunset');
      const rowRetry = await sampleClean('bathhouse-row', 'return-row-retry');

      const goatFresh = await sampleClean('goat-rock-gulpha', 'return-goat-fresh');
      const parkCtrl = await sampleClean('park-avenue', 'return-park-dusk');
      const goatAfterPark = await sampleClean('goat-rock-gulpha', 'return-goat-after-park');

      t.equal(rowFresh.u.amb, 0.55, 'Row fresh uAmb=0.55');
      t.equal(rowFresh.u.diff, 0.6, 'Row fresh uDiff=0.60');
      t.equal(JSON.stringify(rowAfterSunset.u), JSON.stringify(rowFresh.u), 'Row after Sunset recovers exact daylight preset');
      t.equal(JSON.stringify(rowRetry.u), JSON.stringify(rowFresh.u), 'Row retry recovers exact daylight preset');
      t.equal(patchDiff(rowFresh.png, rowAfterSunset.png), 0, 'Row after Sunset matches fresh Row pixels identically');
      t.equal(patchDiff(rowFresh.png, rowRetry.png), 0, 'Row retry matches fresh Row pixels identically');

      t.equal(parkCtrl.u.amb, 0.64, 'Park dusk remains distinct (uAmb=0.64)');
      t.equal(parkCtrl.u.diff, 0.55, 'Park dusk remains distinct (uDiff=0.55)');
      t.equal(goatFresh.u.amb, 0.55, 'Goat Rock fresh uAmb=0.55');
      t.equal(goatFresh.u.diff, 0.6, 'Goat Rock fresh uDiff=0.60');
      t.equal(JSON.stringify(goatAfterPark.u), JSON.stringify(goatFresh.u), 'Goat Rock after Park recovers exact daylight preset');
      t.equal(patchDiff(goatFresh.png, goatAfterPark.png), 0, 'Goat Rock after Park matches fresh Goat Rock pixels identically');
    },
  },
];
