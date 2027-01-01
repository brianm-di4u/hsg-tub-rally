// W4-B01 (W2-S2-08 / w2s2-bubble-value): Verify procedural pickup bubble internal form (stepped dark edge,
// fused dark lower crescent, clear deep-aqua inner mass <128 luma, bright upper rim, offset sharp white glint)
// beside the Hill Wheatley plaza basin and in a row against Park Avenue dusk lamps on desktop & mobile,
// in reduced motion & motion, in RGB & two-value luminance cut, with empty-slot collection vs full-slot pass,
// draw caps, and title/team art parity.
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.env.W4_B01_SHOTS || '';

async function saveShot(t, name) {
  const buf = await t.page.screenshot();
  if (OUT_DIR) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, `${name}-${t.viewport}.png`), buf);
  }
  await t.shot(name);
  return buf;
}

// Measure two-value luminance ((299R + 587G + 114B) / 1000 >= 128) strictly inside the inscribed disk
// of each projected screen rect (excluding square background corners) and optionally export a 1-bit 2-value PNG.
async function measureScreenRegions(t, pngBuf, regions, diagName = '') {
  const b64 = pngBuf.toString('base64');
  const res = await t.page.evaluate(async ({ b64, regions, wantDiag }) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([arr], { type: 'image/png' }));
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    const img = g.getImageData(0, 0, c.width, c.height);
    const d = img.data, W = c.width, H = c.height;
    const out = {};
    for (const [key, r] of Object.entries(regions)) {
      if (!r || !r.inView) { out[key] = { inView: false }; continue; }
      const x0 = Math.max(0, Math.floor(r.x0)), y0 = Math.max(0, Math.floor(r.y0));
      const x1 = Math.min(W, Math.ceil(r.x1)), y1 = Math.min(H, Math.ceil(r.y1));
      const cx = (r.x0 + r.x1) * 0.5, cy = (r.y0 + r.y1) * 0.5;
      const rx = Math.max(1, (r.x1 - r.x0) * 0.5), ry = Math.max(1, (r.y1 - r.y0) * 0.5);
      let n = 0, light = 0, dark = 0, veryDark = 0, bright = 0, lumMin = 255, lumMax = 0;
      let upperLight = 0, lowerDark = 0, upperN = 0, lowerN = 0, innerN = 0, innerDark = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - cy) / ry;
          const r2 = nx * nx + ny * ny;
          if (r2 > 1) continue;
          const o = (y * W + x) * 4;
          const lum = (299 * d[o] + 587 * d[o + 1] + 114 * d[o + 2]) / 1000;
          n++;
          if (lum >= 128) light++; else dark++;
          if (lum < 75) veryDark++;
          if (lum >= 180) bright++;
          if (lum < lumMin) lumMin = lum;
          if (lum > lumMax) lumMax = lum;
          if (ny < 0) { upperN++; if (lum >= 128) upperLight++; }
          else { lowerN++; if (lum < 128) lowerDark++; }
          if (r2 <= 0.35) { innerN++; if (lum < 128) innerDark++; }
        }
      }
      out[key] = {
        inView: true,
        box: [x0, y0, x1, y1],
        w: x1 - x0,
        h: y1 - y0,
        n,
        light,
        dark,
        veryDark,
        bright,
        lightPct: n ? +((light / n) * 100).toFixed(1) : 0,
        darkPct: n ? +((dark / n) * 100).toFixed(1) : 0,
        upperLightPct: upperN ? +((upperLight / upperN) * 100).toFixed(1) : 0,
        lowerDarkPct: lowerN ? +((lowerDark / lowerN) * 100).toFixed(1) : 0,
        innerDarkPct: innerN ? +((innerDark / innerN) * 100).toFixed(1) : 0,
        lumMin: +lumMin.toFixed(1),
        lumMax: +lumMax.toFixed(1),
      };
    }
    let diagB64 = '';
    if (wantDiag) {
      const bw = document.createElement('canvas');
      bw.width = W; bw.height = H;
      const bg = bw.getContext('2d');
      const bi = bg.createImageData(W, H);
      const bd = bi.data;
      for (let i = 0; i < d.length; i += 4) {
        const v = (299 * d[i] + 587 * d[i + 1] + 114 * d[i + 2]) / 1000 >= 128 ? 255 : 0;
        bd[i] = bd[i + 1] = bd[i + 2] = v; bd[i + 3] = 255;
      }
      bg.putImageData(bi, 0, 0);
      diagB64 = bw.toDataURL('image/png').split(',')[1];
    }
    bmp.close();
    return { out, diagB64 };
  }, { b64, regions, wantDiag: !!(OUT_DIR && diagName) });
  if (OUT_DIR && diagName && res.diagB64) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, `${diagName}-2val-${t.viewport}.png`), Buffer.from(res.diagB64, 'base64'));
  }
  return res.out;
}

// Project a 3D world billboard disk (center + half-extents) into PNG pixel coordinates using App.renderer.camera.
async function projectWorldBoxes(t, specs) {
  return t.page.evaluate((specs) => {
    const { App } = window.TR_APP, cam = App.renderer.camera, dpr = window.devicePixelRatio || 1;
    const W = window.innerWidth * dpr, H = window.innerHeight * dpr;
    cam.updateMatrixWorld();
    const T = window.THREE;
    const right = new T.Vector3(cam.matrixWorld.elements[0], cam.matrixWorld.elements[1], cam.matrixWorld.elements[2]).normalize();
    const up = new T.Vector3(cam.matrixWorld.elements[4], cam.matrixWorld.elements[5], cam.matrixWorld.elements[6]).normalize();
    const proj = (x, y, z) => {
      const v = new T.Vector3(x, y, z).project(cam);
      return { sx: (v.x * 0.5 + 0.5) * W, sy: (-v.y * 0.5 + 0.5) * H, z: v.z };
    };
    const out = {};
    for (const [key, sp] of Object.entries(specs)) {
      const c = new T.Vector3(sp.x, sp.y, sp.z);
      const pts = [
        proj(c.x - right.x * sp.rx, c.y - right.y * sp.rx, c.z - right.z * sp.rx),
        proj(c.x + right.x * sp.rx, c.y + right.y * sp.rx, c.z + right.z * sp.rx),
        proj(c.x - up.x * sp.ry, c.y - up.y * sp.ry, c.z - up.z * sp.ry),
        proj(c.x + up.x * sp.ry, c.y + up.y * sp.ry, c.z + up.z * sp.ry),
      ];
      const inView = pts.every((p) => p.z >= -1 && p.z <= 1) && pts[0].sx < W && pts[1].sx > 0 && pts[2].sy > 0 && pts[3].sy < H;
      const xs = pts.map((p) => p.sx), ys = pts.map((p) => p.sy);
      out[key] = { inView, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    }
    return out;
  }, specs);
}

export const tests = [
  {
    name: 'W2-S2-08 w2s2-bubble-value: plaza basin & Park Ave dusk pickup value structure, empty vs full collection, reduced vs motion, and art parity',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: true } });

      // 0. Verify Title & Team art remain untouched and PROC.bubble texture has dark edge, dark lower crescent,
      // clear mid-dark aqua inner mass (<128 luma), bright upper rim, and offset sharp white glint.
      const artParity = await t.page.evaluate(() => {
        const packs = window.TR_PACKS || {};
        const hasBubblePack = Object.values(packs).some((p) => p?.tex && 'bubble' in p.tex);
        const hasCrewAtlas = !!(window.TR_CREW && window.TR_CREW_ATLAS);
        const hasLogo = !!document.querySelector('.title-logo, .logo, canvas.px-logo');
        const img = window.TR_APP.App.fx.bubbleTex?.image;
        const g = img.getContext('2d'), d = g.getImageData(0, 0, img.width, img.height).data;
        let opaque = 0, dark55 = 0, mid = 0, bright235 = 0, light128 = 0, dark128 = 0, lowerDark75 = 0, upperBright235 = 0;
        let centerN = 0, centerDark128 = 0;
        for (let y = 0; y < img.height; y++) {
          for (let x = 0; x < img.width; x++) {
            const o = (y * img.width + x) * 4;
            if (d[o + 3] < 51) continue; // alphaTest 0.2
            opaque++;
            const lum = (299 * d[o] + 587 * d[o + 1] + 114 * d[o + 2]) / 1000;
            if (lum < 55) dark55++;
            else if (lum > 235) bright235++;
            else mid++;
            if (lum >= 128) light128++; else dark128++;
            if (y >= img.height / 2 && lum < 75) lowerDark75++;
            if (y < img.height / 2 && x < img.width / 2 && lum >= 235) upperBright235++;
            const rr = Math.hypot(x - 31.5, y - 31.5);
            if (rr <= 14) { centerN++; if (lum < 128) centerDark128++; }
          }
        }
        return {
          hasBubblePack, hasCrewAtlas, hasLogo, w: img.width, h: img.height,
          opaque, dark55, mid, bright235, light128, dark128,
          lightPct: +((light128 / opaque) * 100).toFixed(1),
          lowerDark75, upperBright235,
          centerDarkPct: +((centerDark128 / Math.max(1, centerN)) * 100).toFixed(1),
        };
      });
      t.log('art-and-tex', JSON.stringify(artParity));
      t.equal(artParity.hasBubblePack, false, 'procedural PROC.bubble is active (no pack override)');
      t.equal(artParity.hasCrewAtlas, true, 'packed crew & team atlas remain intact');
      t.equal(artParity.hasLogo, true, 'title logo remains intact');
      t.expect(artParity.w === 64 && artParity.h === 64, 'pickup bubble canvas is 64x64');
      t.expect(artParity.dark55 >= 900 && artParity.mid >= 900 && artParity.bright235 >= 250, 'PROC.bubble has stepped dark rim/arc, clear aqua mass, and bright upper rim/glint');
      t.expect(artParity.lightPct >= 12 && artParity.lightPct <= 35 && artParity.centerDarkPct >= 75,
        `PROC.bubble breaks the uniform-white disk in two values (light=${artParity.lightPct}%, centerDark=${artParity.centerDarkPct}%)`);

      // 1. Hill Wheatley Plaza (battle): unobscured pickup beside the plaza basin in Reduced Motion -> Close -> Motion -> Empty collect vs Full pass
      await t.page.evaluate(() => {
        const a = window.TR_APP.App;
        a.reducedMotion = true; document.body.classList.add('reduced-motion');
        if (a.hud) a.hud.still = true;
      });
      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', team: 'engine-six', classId: 'soak', seed: 7, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);

      // Position kart slightly offset to the right of b0 so b0 sits cleanly unobscured right beside the plaza jug & basin
      const plazaApproachInfo = await t.page.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
        r.drivers.fill(null);
        for (const k of r.karts) {
          if (k === me) continue;
          const p = tr.point(65, 8);
          Object.assign(k, { x: p.x, y: p.y, z: p.z, s: 65, d: 8, vf: 0, vl: 0 });
        }
        const b0 = r.items.bubbles[0]; // s=1.3, d=-10.71 right beside inner plaza basin
        b0.on = true; b0.t = 0;
        const sPos = tr.wrapS(b0.s - 6.2), c = tr.at(sPos), p = tr.point(sPos, b0.d + 2.2);
        Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sPos, d: b0.d + 2.2, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0, held: null, heldN: 0 });
        a.cam.snap();
        return { b0: { s: b0.s, d: b0.d, x: b0.x, y: b0.y, z: b0.z }, instanced: !!a.fx.pickupMesh?.geometry?.isInstancedBufferGeometry, count: a.fx.pickupMesh?.geometry?.instanceCount };
      });
      await t.waitFrames(3);
      const plazaBuf = await saveShot(t, 'w4-b01-plaza-reduced-approach');
      const plazaBoxes = await projectWorldBoxes(t, {
        bubble: { x: plazaApproachInfo.b0.x, y: plazaApproachInfo.b0.y, z: plazaApproachInfo.b0.z, rx: 0.72, ry: 0.72 },
      });
      const plazaMetrics = await measureScreenRegions(t, plazaBuf, plazaBoxes, 'w4-b01-plaza-reduced-approach');
      const plazaDrawInfo = await t.page.evaluate(() => ({
        draws: window.TR_APP.App.renderer.info.draws,
        tris: window.TR_APP.App.renderer.info.tris,
        tier: window.TR_APP.App.tier,
        bobT: window.TR_APP.App.fx.bobT,
      }));
      t.log('plaza-reduced-approach', JSON.stringify({ ...plazaDrawInfo, metrics: plazaMetrics.bubble }));
      t.equal(plazaApproachInfo.instanced, true, 'pickups render in single InstancedBufferGeometry pass');
      t.expect(plazaMetrics.bubble.inView && plazaMetrics.bubble.n > 150, 'plaza pickup unobscured and visible at approach distance');
      t.expect(
        plazaMetrics.bubble.upperLightPct >= 15 && plazaMetrics.bubble.lowerDarkPct >= 80 && plazaMetrics.bubble.innerDarkPct >= 60 && plazaMetrics.bubble.lightPct >= 10 && plazaMetrics.bubble.lightPct <= 45,
        `plaza pickup holds light upper facet/rim + dark inner mass & lower arc in two values (${JSON.stringify(plazaMetrics.bubble)})`,
      );
      const maxD = plazaDrawInfo.tier === 'low' ? 120 : 200;
      t.expect(plazaDrawInfo.draws <= maxD, `plaza draw count ${plazaDrawInfo.draws} <= ${maxD}`);

      // Move right to collection-edge distance (~2.2 m ahead, slightly offset so bubble is unobscured) in Reduced Motion
      await t.page.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player], b0 = r.items.bubbles[0];
        const sPos = tr.wrapS(b0.s - 2.3), c = tr.at(sPos), p = tr.point(sPos, b0.d + 1.45);
        Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sPos, d: b0.d + 1.45, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0 });
        a.cam.snap();
      });
      await t.waitFrames(3);
      const plazaCloseBuf = await saveShot(t, 'w4-b01-plaza-close');
      const plazaCloseBoxes = await projectWorldBoxes(t, {
        bubble: { x: plazaApproachInfo.b0.x, y: plazaApproachInfo.b0.y, z: plazaApproachInfo.b0.z, rx: 0.72, ry: 0.72 },
      });
      const plazaCloseMetrics = await measureScreenRegions(t, plazaCloseBuf, plazaCloseBoxes, 'w4-b01-plaza-close');
      t.log('plaza-close-reduced', JSON.stringify(plazaCloseMetrics.bubble));
      t.expect(
        plazaCloseMetrics.bubble.inView && plazaCloseMetrics.bubble.upperLightPct >= 15 && plazaCloseMetrics.bubble.lowerDarkPct >= 80 && plazaCloseMetrics.bubble.innerDarkPct >= 60,
        `plaza pickup at collection distance holds dark lower arc, clear dark inner core, and light upper facet (${JSON.stringify(plazaCloseMetrics.bubble)})`,
      );

      // Compare same point in Motion (reducedMotion = false): bobbing activates while value structure stays intact
      await t.page.evaluate(() => {
        const a = window.TR_APP.App;
        a.reducedMotion = false; document.body.classList.remove('reduced-motion');
        if (a.hud) a.hud.still = false;
      });
      await t.game('act', 'clock', 1900);
      await t.waitFrames(3);
      const plazaMotionState = await t.page.evaluate(() => {
        const a = window.TR_APP.App, b0 = a.race.items.bubbles[0];
        const py = a.fx.pickupMesh.geometry.getAttribute('iPos').getY(0);
        return { bobT: +a.fx.bobT.toFixed(3), py: +py.toFixed(3), baseY: +(b0.y - 0.8).toFixed(3), cy: +(py + 0.8).toFixed(3) };
      });
      const plazaMotBuf = await saveShot(t, 'w4-b01-plaza-close-motion');
      const plazaMotBoxes = await projectWorldBoxes(t, {
        bubble: { x: plazaApproachInfo.b0.x, y: plazaMotionState.cy, z: plazaApproachInfo.b0.z, rx: 0.72, ry: 0.72 },
      });
      const plazaMotMetrics = await measureScreenRegions(t, plazaMotBuf, plazaMotBoxes);
      t.log('plaza-close-motion', JSON.stringify({ ...plazaMotionState, metrics: plazaMotMetrics.bubble }));
      t.expect(plazaMotionState.bobT > 0, 'motion mode advances pickup bobT');
      t.expect(
        plazaMotMetrics.bubble.inView && plazaMotMetrics.bubble.upperLightPct >= 15 && plazaMotMetrics.bubble.lowerDarkPct >= 80 && plazaMotMetrics.bubble.innerDarkPct >= 60,
        `plaza pickup in motion holds dark lower arc & light upper facet (${JSON.stringify(plazaMotMetrics.bubble)})`,
      );

      // Empty-slot pass consumes bubble & grants held item; full-slot pass leaves next bubble intact
      const collectRes = await t.page.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
        const b0 = r.items.bubbles[0];
        me.held = null; me.heldN = 0; b0.on = true; b0.t = 0;
        const s0 = tr.wrapS(b0.s - 2.4), c0 = tr.at(s0), p0 = tr.point(s0, b0.d);
        Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: s0, d: b0.d, yaw: Math.atan2(c0.tx, c0.tz), vf: 10, vl: 0 });
        __game.act('input', { push: 1, steer: 0, brake: false, hop: false, item: false });
        for (let i = 0; i < 30 && b0.on; i++) __game.step(1);
        const afterEmpty = { b0On: b0.on, held: me.held, heldN: me.heldN };

        const b4 = r.items.bubbles[4];
        b4.on = true; b4.t = 0;
        const heldBefore = me.held, heldNBefore = me.heldN;
        const s4 = tr.wrapS(b4.s - 2.4), c4 = tr.at(s4), p4 = tr.point(s4, b4.d);
        Object.assign(me, { x: p4.x, y: p4.y, z: p4.z, s: s4, d: b4.d, yaw: Math.atan2(c4.tx, c4.tz), vf: 10, vl: 0 });
        for (let i = 0; i < 35; i++) __game.step(1);
        __game.act('input', null);
        const afterFull = { b4On: b4.on, held: me.held, heldN: me.heldN, heldBefore, heldNBefore, passedS: +me.s.toFixed(1), b4s: +b4.s.toFixed(1) };
        return { afterEmpty, afterFull };
      });
      t.log('collection-empty-vs-full', JSON.stringify(collectRes));
      t.equal(collectRes.afterEmpty.b0On, false, 'empty-slot pass consumes pickup bubble');
      t.expect(!!collectRes.afterEmpty.held, `empty-slot pass grants held item (${collectRes.afterEmpty.held})`);
      t.equal(collectRes.afterFull.b4On, true, 'full-slot pass does NOT consume pickup bubble');
      t.equal(collectRes.afterFull.held, collectRes.afterFull.heldBefore, 'full-slot pass preserves existing held item');

      // 2. Park Avenue (dusk): pickup row against glowing dusk lamps AND Fountain at the Y refill mark in Reduced Motion
      await t.page.evaluate(() => {
        const a = window.TR_APP.App;
        a.reducedMotion = true; document.body.classList.add('reduced-motion');
        if (a.hud) a.hud.still = true;
      });
      await t.game('newGame', { track: 'park-avenue', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);

      // Row 3 (s=840) sits directly beside Fountain at the Y refill mark (808..842) with dusk street lamps lining the left curb ahead!
      const parkInfo = await t.page.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
        r.drivers.fill(null);
        for (const k of r.karts) {
          if (k === me) continue;
          const p = tr.point(500, 0);
          Object.assign(k, { x: p.x, y: p.y, z: p.z, s: 500, d: 0, vf: 0, vl: 0 });
        }
        const b = r.items.bubbles[13]; // row 3 s=840, d=-1.84 (unobscured left-center, beside refill + dusk lamps behind)
        const sPos = b.s - 10, c = tr.at(sPos), p = tr.point(sPos, -2.5);
        Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sPos, d: -2.5, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0, held: null, heldN: 0 });
        // Find a visible glowing dusk lamp globe ahead along left curb (s ~ 850..880)
        const lamps = (tr.json.props || []).filter((pr) => pr.type === 'lamp' && pr.s >= 845 && pr.s <= 895);
        const lampProp = lamps.find((pr) => pr.d < 0) || lamps[0] || null;
        const lp = lampProp ? tr.point(lampProp.s, lampProp.d) : null;
        a.cam.snap();
        return {
          b: { x: b.x, y: b.y, z: b.z },
          lamp: lp ? { x: lp.x, y: lp.y + 4.05, z: lp.z, s: lampProp.s, d: lampProp.d } : null,
          ticketSize: [a.fx.ticketMesh?.geometry?.getAttribute('iSize')?.getX(0) || 0, a.fx.ticketMesh?.geometry?.getAttribute('iSize')?.getY(0) || 0],
          bubbleSize: [a.fx.pickupMesh?.geometry?.getAttribute('iSize')?.getX(0) || 0, a.fx.pickupMesh?.geometry?.getAttribute('iSize')?.getY(0) || 0],
        };
      });
      await t.waitFrames(3);
      const parkBuf = await saveShot(t, 'w4-b01-park-dusk-row');
      const parkSpecs = {
        bubble: { x: parkInfo.b.x, y: parkInfo.b.y, z: parkInfo.b.z, rx: 0.72, ry: 0.72 },
      };
      if (parkInfo.lamp) parkSpecs.lamp = { x: parkInfo.lamp.x, y: parkInfo.lamp.y, z: parkInfo.lamp.z, rx: 0.42, ry: 0.42 };
      const parkBoxes = await projectWorldBoxes(t, parkSpecs);
      const parkMetrics = await measureScreenRegions(t, parkBuf, parkBoxes, 'w4-b01-park-dusk-row');
      const parkDraws = await t.page.evaluate(() => ({ draws: window.TR_APP.App.renderer.info.draws, tris: window.TR_APP.App.renderer.info.tris, tier: window.TR_APP.App.tier }));
      t.log('park-dusk-row', JSON.stringify({ ...parkDraws, bubbleSize: parkInfo.bubbleSize, ticketSize: parkInfo.ticketSize, bubble: parkMetrics.bubble, lamp: parkMetrics.lamp }));
      t.expect(
        parkMetrics.bubble.inView && parkMetrics.bubble.upperLightPct >= 15 && parkMetrics.bubble.lowerDarkPct >= 80 && parkMetrics.bubble.innerDarkPct >= 60 && parkMetrics.bubble.lightPct >= 10 && parkMetrics.bubble.lightPct <= 45,
        `Park Ave dusk pickup keeps distinct dark lower arc, dark inner core & light upper facet vs lamp dots (${JSON.stringify(parkMetrics.bubble)})`,
      );
      t.expect(
        Math.abs(parkInfo.bubbleSize[0] - 1.6) < 0.01 && Math.abs(parkInfo.bubbleSize[1] - 1.6) < 0.01 && parkInfo.ticketSize[0] > parkInfo.ticketSize[1] * 1.4,
        `circular 1.6x1.6 pickup silhouette remains distinct from rectangular ticket (${parkInfo.bubbleSize} vs ${parkInfo.ticketSize})`,
      );
      t.expect(parkDraws.draws <= (parkDraws.tier === 'low' ? 120 : 200), `Park Ave draw count within tier cap (${parkDraws.draws})`);

      await t.game('act', 'clock', null);
    },
  },
];
