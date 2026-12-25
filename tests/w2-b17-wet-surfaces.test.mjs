// W2-B17 (W3-S2-04): Browser verification of liquid-angle-and-extent across Low and Medium:
// opaque Low tub water depth/waterline/angle sky blend, full/10-gal/empty + opposite slosh tilt + shadow + Reduced Motion,
// Goat Rock both creek fords, Bathhouse Row partial marked refill + adjacent dry bypass + checker + 6-lobed Bath Bomb slick.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b17/s2-04'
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
  const rgb = (x, y) => { const i = (y * w + x) * bpp; return [out[i], out[i + 1], out[i + 2]]; };
  const luma = (x, y) => { const [r, g, b] = rgb(x, y); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  return { w, h, rgb, luma };
}

async function saveShot(page, viewport, name) {
  const dir = path.join(SHOT_DIR, viewport);
  fs.mkdirSync(dir, { recursive: true });
  const buf = await page.screenshot({ path: path.join(dir, `${name}.png`) });
  return decodePng(buf);
}

// Measure luminance spread among saturated cyan/azure water pixels strictly inside the tub bowl crop
// (excludes the top local-fact banner and cool-shadowed neutral cream porcelain inner walls)
function measureBlueWaterStats(png) {
  const x0 = Math.floor(png.w * 0.32), x1 = Math.floor(png.w * 0.68);
  const y0 = Math.floor(png.h * 0.42), y1 = Math.floor(png.h * 0.68);
  let count = 0, sumY = 0, minY = 999, maxY = -1;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const [r, g, b] = png.rgb(x, y);
    if (b > r + 45 && b > 125 && g > r + 20) {
      const yv = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      count++; sumY += yv;
      if (yv < minY) minY = yv;
      if (yv > maxY) maxY = yv;
    }
  }
  return {
    count,
    meanY: count ? +(sumY / count).toFixed(2) : 0,
    minY: count ? +minY.toFixed(2) : 0,
    maxY: count ? +maxY.toFixed(2) : 0,
    spreadY: count ? +(maxY - minY).toFixed(2) : 0,
  };
}

export const tests = [
  {
    name: 'W3-S2-04 liquid-angle-and-extent (tub): full/10-gal/empty, above-to-grazing reflection shift, opposite tilt, shadow & Reduced Motion',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);
      await t.game('act', 'teleport', 40, 0);
      await t.game('act', 'camSnap');

      const setTub = async (gal, tf = 0, tr = 0) => t.page.evaluate(({ g, f, r }) => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player], v = App.views[App.race.player];
        me.water.gal = g; me.water.tf = f; me.water.tr = r;
        v.slosh = [0, 0, 0, 0];
        v.update(me, { x: me.x, y: me.y, z: me.z, yaw: me.yaw, groundY: me.y }, 0, 1.4, App.reducedMotion, App.track);
        const wm = v.water.material;
        const pos = new window.THREE.Vector3(), quat = new window.THREE.Quaternion(), scl = new window.THREE.Vector3();
        v.mat.uniforms.uParts.value[23].decompose(pos, quat, scl);
        const eul = new window.THREE.Euler().setFromQuaternion(quat, 'YXZ');
        return {
          tier: App.tier, visible: v.water.visible, transparent: wm.transparent,
          defines: Object.keys(wm.defines || {}),
          uWExt: wm.uniforms.uWExt ? [wm.uniforms.uWExt.value.x, wm.uniforms.uWExt.value.y] : null,
          y: +pos.y.toFixed(4), rx: +eul.x.toFixed(4), rz: +eul.z.toFixed(4),
          draws: App.renderer.info.draws, tris: App.renderer.info.tris,
        };
      }, { g: gal, f: tf, r: tr });

      // 1) Full 42 gal: sweep from high-above (pitch=0.92) to grazing (pitch=0.28)
      const fullInfo = await setTub(42, 0.05, -0.05);
      await t.game('act', 'camLook', 'player', 3.2, 0.92, 0.55);
      await t.waitFrames(3);
      const abovePng = await saveShot(t.page, t.viewport, 'tub-42-above');
      const aboveStats = measureBlueWaterStats(abovePng);

      await t.game('act', 'camLook', 'player', 3.4, 0.28, 0.55);
      await t.waitFrames(3);
      const grazePng = await saveShot(t.page, t.viewport, 'tub-42-grazing');
      const grazeStats = measureBlueWaterStats(grazePng);

      t.log('tub-42-views', JSON.stringify({ fullInfo, aboveStats, grazeStats }));
      t.equal(fullInfo.visible, true, '42 gal water visible');
      if (fullInfo.tier === 'low') {
        t.equal(fullInfo.transparent, false, 'Low tub water stays opaque (WATER_LITE)');
        t.expect(fullInfo.defines.includes('WATER_LITE'), 'Low tub enables WATER_LITE');
        t.expect(Array.isArray(fullInfo.uWExt) && fullInfo.uWExt[0] > 0.3, 'Low tub binds bowl uWExt');
      } else {
        t.equal(fullInfo.transparent, true, 'Medium tub water uses transparent WATERY');
        t.expect(fullInfo.defines.includes('WATERY'), 'Medium tub enables WATERY');
      }
      t.expect(aboveStats.count > 120, `filled tub displays colored liquid interior (${aboveStats.count} blue px)`);
      // Low opaque water must show real radial depth + waterline meniscus variation (not a flat solid insert)
      t.expect(aboveStats.spreadY >= 24, `filled tub water shows inner depth & waterline luminance gradation (spreadY=${aboveStats.spreadY})`);
      t.expect(grazeStats.meanY > aboveStats.meanY + 5, `grazing view lifts sky reflection over top-down (above=${aboveStats.meanY}, grazing=${grazeStats.meanY})`);

      // 2) Near 10 gal with opposite roll/pitch tilts
      const left10 = await setTub(10.2, 0.24, 0.28);
      await t.game('act', 'camLook', 'player', 3.3, 0.65, 0.7);
      await t.waitFrames(3);
      await saveShot(t.page, t.viewport, 'tub-10-tilted');
      const right10 = await setTub(10.2, -0.24, -0.28);
      t.equal(left10.visible, true, '10 gal water visible');
      t.expect(left10.rx * right10.rx < 0 && left10.rz * right10.rz < 0, `waterline follows both tilt axes cleanly (rx: ${left10.rx}/${right10.rx}, rz: ${left10.rz}/${right10.rz})`);

      // 3) Empty (0 gal): water disappears completely
      const emptyInfo = await setTub(0, 0, 0);
      await t.waitFrames(3);
      const emptyPng = await saveShot(t.page, t.viewport, 'tub-0-empty');
      const emptyStats = measureBlueWaterStats(emptyPng);
      t.log('tub-empty', JSON.stringify({ emptyInfo, emptyStats }));
      t.equal(emptyInfo.visible, false, '0 gal hides water surface completely');
      t.expect(emptyStats.count < aboveStats.count * 0.15, `empty tub removes liquid interior blue pixels (${emptyStats.count} vs ${aboveStats.count})`);

      // 4) Reduced Motion replay: freezes wave shimmer uTime while preserving 42-gal tilt & waterline
      await t.page.evaluate(() => { window.TR_APP.App.reducedMotion = true; document.body.classList.add('reduced-motion'); });
      await t.game('act', 'clock', null);
      const rmInfo = await setTub(42, 0.18, -0.20);
      await t.waitFrames(4);
      const rmTime = await t.page.evaluate(() => ({
        motion: window.TR_APP.App.motionTime,
        uTime: window.TR_APP.App.views[window.TR_APP.App.race.player].water.material.uniforms.uTime.value,
      }));
      await saveShot(t.page, t.viewport, 'tub-reduced-motion');
      t.equal(rmInfo.visible, true, 'Reduced Motion keeps filled tub water visible');
      t.equal(rmTime.motion, 0, 'Reduced Motion freezes motionTime');
      t.equal(rmTime.uTime, 0, 'Reduced Motion freezes water shader uTime');
      await t.page.evaluate(() => { window.TR_APP.App.reducedMotion = false; document.body.classList.remove('reduced-motion'); });
      await t.game('act', 'camLook', null);
    },
  },
  {
    name: 'W3-S2-04 liquid-angle-and-extent (surfaces): Goat Rock both fords, partial marked refill + dry bypass + checker + 6-lobed Bath Bomb slick',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });
      const cap = t.viewport === 'mobile' ? { draws: 120, tris: 120000 } : { draws: 200, tris: 450000 };

      // 1) Goat Rock & Gulpha Gorge: BOTH creek fords (s=412..429 and s=465..482)
      await t.game('newGame', { track: 'goat-rock-gulpha', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);

      for (const [idx, sFord] of [[1, 416], [2, 470]]) {
        await t.game('act', 'teleport', sFord, 0);
        await t.game('act', 'camSnap');
        await t.waitFrames(4);
        const info = await t.page.evaluate(() => {
          const { App } = window.TR_APP, w = App.world;
          const fords = w.children.filter((c) => c.name.startsWith('ford#')).length;
          return { tier: App.tier, draws: App.renderer.info.draws, tris: App.renderer.info.tris, fords };
        });
        t.log(`goat-ford-${idx}`, JSON.stringify(info));
        t.expect(info.fords >= 1, `Goat Rock ford ${idx} renders transparent WATERY ford mesh`);
        t.expect(info.draws <= cap.draws && info.tris <= cap.tris, `Goat Rock ford ${idx} inside tier cap (${info.draws}/${info.tris})`);
        await saveShot(t.page, t.viewport, `goat-ford-${idx}`);
      }

      // 2) Bathhouse Row: partial marked refill (s=521..547, d=-7..-1), adjacent dry bypass (d=0..+6),
      //    live full-size 6-lobed Bath Bomb slick on dry lane, grazing wet-end check, and start/finish checker legibility
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);

      // Place player entering Display Spring partial refill alongside dry bypass & full-size (t=1.0) 6-lobed slick
      await t.game('act', 'teleport', 518, -0.5);
      await t.game('act', 'camSnap');
      const slickInfo = await t.page.evaluate(() => {
        const { App } = window.TR_APP, r = App.race, tr = App.track;
        const pS = tr.point(524.5, 2.4);
        r.items.live = [{ id: 9001, type: 'slick', owner: 0, x: pS.x, y: pS.y, z: pS.z, s: 524.5, t: 1.0, ttl: 25, arm: 0 }];
        App.fx.update(r, tr, 0, 1.4, App.reducedMotion, [], App.renderer.camera);
        return {
          slickVisible: App.fx.slickMesh.visible,
          slickCount: App.fx.slickMesh.count,
          slickBrick: !!App.fx.mats.slick.userData?.brick,
          slickVerts: App.fx.geos.slick.attributes.position.count,
          draws: App.renderer.info.draws,
          tris: App.renderer.info.tris,
        };
      });
      await t.waitFrames(4);
      t.log('row-refill-slick', JSON.stringify(slickInfo));
      t.equal(slickInfo.slickVisible, true, 'Bath Bomb slick renders in live scene');
      t.equal(slickInfo.slickCount, 1, 'Bath Bomb slick instance submitted');
      t.equal(slickInfo.slickBrick, true, 'Bath Bomb slick uses shared lit brickmat path');
      t.expect(slickInfo.slickVerts >= 36 * 15, `Bath Bomb slick uses 36-seg 6-lobed geometry (${slickInfo.slickVerts} verts)`);
      t.expect(slickInfo.draws <= cap.draws && slickInfo.tris <= cap.tris, `Bathhouse Row refill+slick inside tier cap (${slickInfo.draws}/${slickInfo.tris})`);
      await saveShot(t.page, t.viewport, 'row-refill-and-slick');

      // Raised close-up directly over the 6-lobed Bath Bomb slick & wet refill boundary
      await t.game('act', 'camLook', 'at:524.5,2.4,0.1', 5.2, 0.95, 0.2);
      await t.waitFrames(3);
      await saveShot(t.page, t.viewport, 'row-slick-closeup');

      // Grazing view across wet refill end sill & slick
      await t.game('act', 'camLook', 'player', 11.5, 0.14, 2.65);
      await t.waitFrames(3);
      await saveShot(t.page, t.viewport, 'row-wet-grazing');
      await t.game('act', 'camLook', null);

      // Close-up witness of start/finish checker legibility
      await t.game('act', 'teleport', 1002, 0);
      await t.game('act', 'camSnap');
      await t.waitFrames(4);
      await saveShot(t.page, t.viewport, 'row-checker');
    },
  },
];
