// W2-B03 (W2-P-N01) browser test: plaza_map_envelope on Low phone (both hand layouts) and Medium desktop.
// Verifies straight launch to tick 360, full 63x25 legal edge sweep, CW/CCW jug/crowd approaches,
// OUT rival exclusion, zero red start mark in arena, restored circuit start mark on Quick Race,
// and unchanged touch/HUD non-obstruction.

export const tests = [
  {
    name: 'W2-P-N01 plaza_map_envelope: arena map keeps player arrow and active dots inside canvas, excludes OUT, restores circuit map',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      const mobile = t.viewport === 'mobile';
      if (mobile) await t.page.setViewportSize({ width: 320, height: 568 });
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', team: 'engine-six', classId: 'soak', seed: 42, paused: true });

      const probe = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, tr = a.track, hud = a.hud, me = r.karts[r.player];
        // 1. Straight launch from SCRUB through tick 360 (exact prosecutor fixture)
        let launchMinX = Infinity, launchMaxX = -Infinity, launchMinY = Infinity, launchMaxY = -Infinity;
        for (let tick = 1; tick <= 360; tick++) {
          const push = r.phase === 'race' ? 1 : 0;
          __game.act('input', { push, steer: 0, brake: false, hop: false });
          __game.step(1);
          const [mx, my] = hud.mapT(me.x, me.z);
          if (mx < launchMinX) launchMinX = mx; if (mx > launchMaxX) launchMaxX = mx;
          if (my < launchMinY) launchMinY = my; if (my > launchMaxY) launchMaxY = my;
        }
        // Check rendered arena map canvas pixels: zero red start square, arrow inside [0, 150]
        const ctx = document.querySelector('.hud-map').getContext('2d');
        const img = ctx.getImageData(0, 0, 150, 150).data;
        let redStartPx = 0, edgeBorderArrowPx = 0;
        for (let y = 0; y < 150; y++) for (let x = 0; x < 150; x++) {
          const i = (y * 150 + x) * 4;
          const R = img[i], G = img[i + 1], B = img[i + 2], A = img[i + 3];
          if (A > 180 && R > 185 && G < 65 && B < 65) redStartPx++;
          if ((x === 0 || x === 149 || y === 0 || y === 149) && A > 180 && R > 235 && G > 225 && B > 170) edgeBorderArrowPx++;
        }

        // 2. Sweep both legal edges, crowd and jug approaches in CW and CCW
        let sweepMinX = Infinity, sweepMaxX = -Infinity, sweepMinY = Infinity, sweepMaxY = -Infinity;
        let minInnerOuterSep = Infinity;
        for (let i = 0; i < tr.n; i++) {
          const s = i * tr.step, c = tr.at(s);
          for (const d of [-c.limL, -10.5, 0, 11, c.limR]) {
            const p = tr.point(s, d);
            const [mx, my] = hud.mapT(p.x, p.z);
            if (mx < sweepMinX) sweepMinX = mx; if (mx > sweepMaxX) sweepMaxX = mx;
            if (my < sweepMinY) sweepMinY = my; if (my > sweepMaxY) sweepMaxY = my;
          }
          const pi = tr.point(s, -9), po = tr.point(s, 11);
          const [ix, iy] = hud.mapT(pi.x, pi.z), [ox, oy] = hud.mapT(po.x, po.z);
          minInnerOuterSep = Math.min(minInnerOuterSep, Math.hypot(ox - ix, oy - iy));
        }

        // 3. Eliminate rival 0 (distinct position) and verify its dot disappears from the canvas
        const r0 = r.karts[0];
        const p0 = tr.point(30, 10);
        Object.assign(r0, { x: p0.x, y: p0.y, z: p0.z, s: 30, d: 10, out: false });
        // Move other karts away from r0 so pixel check around r0 is isolated
        for (const k of r.karts) {
          if (k === r0) continue;
          const pk = tr.point(90, -10);
          Object.assign(k, { x: pk.x, y: pk.y, z: pk.z, s: 90, d: -10 });
        }
        hud.last.map = '';
        hud.drawMap(r, me);
        const [rx, ry] = hud.mapT(r0.x, r0.z);
        const samplePatch = () => {
          const d = ctx.getImageData(Math.max(0, Math.round(rx) - 5), Math.max(0, Math.round(ry) - 5), 11, 11).data;
          let sum = 0;
          for (let j = 0; j < d.length; j += 4) sum += d[j] + d[j + 1] + d[j + 2];
          return sum;
        };
        const activePatch = samplePatch();
        r0.out = true;
        hud.drawMap(r, me);
        const outPatch = samplePatch();

        // Restore player at tick 360 outer edge for visual screenshot
        const pEdge = tr.point(0, 11);
        Object.assign(me, { x: pEdge.x, y: pEdge.y, z: pEdge.z, s: 0, d: 11, out: false });
        hud.last.map = '';
        hud.drawMap(r, me);

        const box = (sel) => {
          const e = document.querySelector(sel);
          if (!e) return null;
          const b = e.getBoundingClientRect();
          return b.width && b.height ? { x: b.left, y: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height } : null;
        };
        return {
          mapMeta: hud.mapMeta,
          launch: { minX: +launchMinX.toFixed(2), maxX: +launchMaxX.toFixed(2), minY: +launchMinY.toFixed(2), maxY: +launchMaxY.toFixed(2) },
          sweep: { minX: +sweepMinX.toFixed(2), maxX: +sweepMaxX.toFixed(2), minY: +sweepMinY.toFixed(2), maxY: +sweepMaxY.toFixed(2), minInnerOuterSep: +minInnerOuterSep.toFixed(2) },
          redStartPx, edgeBorderArrowPx,
          activePatch, outPatch,
          mapBox: box('.hud-map'), steerBox: box('#touch-steer'), btnsBox: box('.t-btns'),
        };
      });
      await t.waitFrames(2);
      t.log('arena', JSON.stringify(probe));
      t.expect(probe.mapMeta?.arena === true, 'arena map projection enabled');
      t.expect(probe.launch.minX >= 11.5 && probe.launch.maxX <= 138.5 && probe.launch.minY >= 11.5 && probe.launch.maxY <= 138.5,
        `straight launch stayed in [11.5, 138.5]: ${JSON.stringify(probe.launch)}`);
      t.expect(probe.sweep.minX >= 11.5 && probe.sweep.maxX <= 138.5 && probe.sweep.minY >= 11.5 && probe.sweep.maxY <= 138.5,
        `legal edge sweep stayed in [11.5, 138.5]: ${JSON.stringify(probe.sweep)}`);
      t.expect(probe.sweep.minInnerOuterSep >= 30, `inner vs outer clearly separated (${probe.sweep.minInnerOuterSep}px)`);
      t.expect(probe.redStartPx === 0 && probe.edgeBorderArrowPx === 0, 'no red start square and no clipped arrow pixels on border');
      t.expect(probe.activePatch !== probe.outPatch, `eliminated rival dot removed from map (${probe.activePatch} -> ${probe.outPatch})`);
      if (mobile && probe.mapBox && probe.steerBox && probe.btnsBox) {
        const hit = (a, b) => a.x < b.r - 1 && a.r > b.x + 1 && a.y < b.b - 1 && a.b > b.y + 1;
        t.expect(!hit(probe.mapBox, probe.steerBox) && !hit(probe.mapBox, probe.btnsBox), 'mobile arena map does not obstruct steer or action buttons');
      }
      await t.shot('w2-b03-arena-map');

      // On mobile, verify left-handed layout keeps map off the steer side too
      if (mobile) {
        await t.game('act', 'menu', 'set', { k: 'lefty', v: 'true' });
        await t.page.evaluate(() => { const a = TR_APP.App; a.screens.hide(); a.paused = false; });
        await t.waitFrames(2);
        const lefty = await t.page.evaluate(() => {
          const box = (s) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b ? { x: b.left, y: b.top, r: b.right, b: b.bottom } : null; };
          return { map: box('.hud-map'), steer: box('#touch-steer'), btns: box('.t-btns'), lefty: document.body.classList.contains('lefty') };
        });
        const hit = (a, b) => a && b && a.x < b.r - 1 && a.r > b.x + 1 && a.y < b.b - 1 && a.b > b.y + 1;
        t.expect(lefty.lefty && !hit(lefty.map, lefty.steer) && !hit(lefty.map, lefty.btns), 'lefty mobile arena map stays clear of steer and actions');
        await t.shot('w2-b03-arena-map-lefty');
        await t.game('act', 'menu', 'set', { k: 'lefty', v: 'false' });
        await t.page.evaluate(() => { const a = TR_APP.App; a.screens.hide(); a.paused = false; });
      }

      // 4. Return to Quick Race on Bathhouse Row and confirm circuit map + red start square return
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 7, paused: true });
      await t.waitFrames(2);
      const back = await t.page.evaluate(() => {
        const a = TR_APP.App, hud = a.hud;
        const countRed = (canvas) => {
          const img = canvas.getContext('2d').getImageData(0, 0, 150, 150).data;
          let n = 0;
          for (let i = 0; i < img.length; i += 4) if (img[i + 3] > 180 && img[i] > 180 && img[i + 1] < 70 && img[i + 2] < 70) n++;
          return n;
        };
        return { arena: hud.mapMeta?.arena, extent: hud.mapExtent, cacheRedPx: countRed(hud.mapCache), liveRedPx: countRed(document.querySelector('.hud-map')) };
      });
      t.log('quick-return', JSON.stringify(back));
      t.expect(back.arena === false && back.cacheRedPx >= 40, `circuit map & red start square restored (${back.cacheRedPx} cache red px, ${back.liveRedPx} live)`);
      await t.shot('w2-b03-quick-map-return');
    },
  },
];
