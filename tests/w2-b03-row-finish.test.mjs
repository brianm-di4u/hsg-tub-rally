// W2-S3-02 browser test: rotate Quick Race -> Division Heat (3 stops) -> Badge (0 stops) -> Quick Race
// on the same cached Bathhouse Row world and tier (desktop Medium + mobile Low 320x568).

export const tests = [
  {
    name: 'W2-S3-02 Quick Race -> Division Heat -> Badge -> Quick Race finish checker, open lane, and HUD map',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      const mobile = t.viewport === 'mobile';
      if (mobile) await t.page.setViewportSize({ width: 320, height: 568 });
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });

      const inspectCheckerAndMap = async () => t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, fx = a.fx;
        // Count near-road black/white vertices in fx.static around s=0 and around row.s1 (124.3)
        let s0FxVerts = 0, s1FxVerts = 0;
        const s1Ref = a.race.row ? a.race.row.s1 : 124.3;
        if (fx.static?.geometry) {
          const pos = fx.static.geometry.getAttribute('position');
          const col = fx.static.geometry.getAttribute('color');
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
            const sp = tr.locate(x, z);
            const r = col.getX(i), g = col.getY(i), b = col.getZ(i);
            const isBlack = r < 0.16 && g < 0.16 && b < 0.16;
            if (!isBlack) continue;
            if (Math.abs(tr.ds(0, sp.s)) < 3.5 && Math.abs(sp.d) < 10) s0FxVerts++;
            if (Math.abs(tr.ds(s1Ref, sp.s)) < 3.5 && Math.abs(sp.d) < 10) s1FxVerts++;
          }
        }
        // Inspect rendered HUD minimap pixels: cyan stop bars (#71DDF0, completed stops at 0.45 alpha) & red start square (#E2574C)
        const map = a.hud.el.map;
        const d = map.getContext('2d').getImageData(0, 0, map.width, map.height).data;
        const cd = a.hud.mapCache.getContext('2d').getImageData(0, 0, map.width, map.height).data;
        let cyanX = new Uint8Array(map.width), redLive = 0, redCache = 0;
        for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
          const i = (y * map.width + x) * 4;
          if (d[i + 3] > 90 && d[i] < 150 && d[i + 1] > 180 && d[i + 2] > 200) cyanX[x] = 1;
          if (d[i + 3] > 180 && d[i] > 190 && d[i + 1] < 110 && d[i + 2] < 100) redLive++;
          if (cd[i + 3] > 180 && cd[i] > 190 && cd[i + 1] < 110 && cd[i + 2] < 100) redCache++;
        }
        let cyanStopClusters = 0;
        for (let x = 0; x < map.width; x++) if (cyanX[x] && !cyanX[x - 1]) cyanStopClusters++;
        const cones = (fx.finishCones || []).map((c) => ({ d: +c.d.toFixed(2), wl: tr.at(c.s).wl, wr: tr.at(c.s).wr }));
        return {
          worldId: a.world.uuid,
          tier: a.builtTier || a.tier,
          checkerS: fx.checkerS,
          s0FxVerts,
          s1FxVerts,
          cyanStopClusters,
          redLive,
          redCache,
          conesInRoad: cones.filter((c) => c.d > -c.wl && c.d < c.wr).length,
          coneCount: cones.length,
          render: __game.getState().render,
        };
      });

      // 1. Bathhouse Quick Race
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 7, paused: true });
      await t.game('step', 10);
      await t.waitFrames(3);
      const q1 = await inspectCheckerAndMap();
      t.log('quick-1', JSON.stringify(q1));
      t.expect(q1.checkerS === 0 && q1.s0FxVerts >= 20 && q1.s1FxVerts === 0, `Quick Race places checker only at s=0 (${q1.s0FxVerts}/${q1.s1FxVerts})`);
      t.expect(q1.redCache >= 20, `Quick Race circuit map cache has red start mark (${q1.redCache})`);

      // 2. Division Heat (3 stops) on the SAME cached Bathhouse Row world & tier
      await t.game('newGame', { mode: 'row', track: 'bathhouse-row', team: 'engine-six', heatTeams: ['engine-six', 'bubble-patrol'], stops: true, label: 'Semifinal', classId: 'soak', seed: 7, paused: true });
      await t.game('step', 210);
      // Place player approaching s=0 (58.62% of the 300.4 m heat) with first 2 stops cleared -> course open, zero finish cue
      const divAtS0 = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, k = a.race.karts[a.race.player], rw = a.race.row;
        const s = tr.wrapS(-5), c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 11; k.vl = 0; k.rowStarted = true; k.rowPrev = s; k.rowDist = tr.ds(rw.s0, s);
        k.stopDone = { 0: true, 1: true }; k.task = null; k.state = 'run';
        __game.step(40); // crosses s=0
        return { s: +k.s.toFixed(1), rowDist: +k.rowDist.toFixed(1), pct: +((k.rowDist / rw.len) * 100).toFixed(2), finished: k.finished };
      });
      await t.waitFrames(3);
      const d1 = await inspectCheckerAndMap();
      t.log('div-s0', JSON.stringify({ ...divAtS0, ...d1 }));
      t.expect(d1.worldId === q1.worldId, 'Division Heat reused cached Bathhouse Row world on same tier');
      t.expect(d1.checkerS > 100 && d1.s0FxVerts === 0 && d1.s1FxVerts >= 20, `Division Heat omits checker at s=0 and places it at row.s1 (${d1.s0FxVerts}/${d1.s1FxVerts})`);
      t.expect(d1.coneCount === 4 && d1.conesInRoad === 0, `Division Heat finish cones flank road with open travel lane (${d1.coneCount} cones, ${d1.conesInRoad} in road)`);
      t.expect(d1.cyanStopClusters === 3, `Division Heat map shows 3 stop markers (${d1.cyanStopClusters})`);
      t.expect(d1.redLive === 0, `Division Heat open strip has no red circuit start mark (${d1.redLive})`);
      t.expect(divAtS0.finished === false, `Division Heat stays open crossing s=0 (${divAtS0.pct}%)`);
      await t.shot('w2-b03-row-s0-open');

      // Approach the real Exchange Street finish checker at row.s1 and cross it forward
      const divAtS1 = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, k = a.race.karts[a.race.player], rw = a.race.row;
        const s = tr.wrapS(rw.s1 - 12), c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 11; k.vl = 0; k.rowStarted = true; k.rowPrev = s; k.rowDist = rw.len - 12;
        k.stopDone = { 0: true, 1: true, 2: true }; k.task = null; k.state = 'run';
        __game.step(10);
        return { s: +k.s.toFixed(1), finishedBefore: k.finished };
      });
      await t.waitFrames(3);
      await t.shot('w2-b03-row-s1-checker');
      const divCrossed = await t.page.evaluate(() => {
        const a = TR_APP.App, k = a.race.karts[a.race.player];
        __game.step(80);
        return { s: +k.s.toFixed(1), finished: k.finished, rowDist: +k.rowDist.toFixed(1) };
      });
      t.log('div-s1', JSON.stringify({ ...divAtS1, ...divCrossed }));
      t.expect(divAtS1.finishedBefore === false && divCrossed.finished === true, 'valid forward crossing of row.s1 finishes Division Heat');

      // 3. Battle of the Badge (0 stops) on the SAME cached Bathhouse Row world & tier
      await t.game('newGame', { mode: 'row', track: 'bathhouse-row', team: 'engine-six', heatTeams: ['engine-six', 'bubble-patrol', 'suds-posse'], stops: false, exhibition: true, label: 'Battle of the Badge', classId: 'soak', seed: 7, paused: true });
      await t.game('step', 210);
      const badgeS0 = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, k = a.race.karts[a.race.player], rw = a.race.row;
        const s = tr.wrapS(-5), c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 11; k.vl = 0; k.rowStarted = true; k.rowPrev = s; k.rowDist = tr.ds(rw.s0, s);
        k.task = null; k.state = 'run';
        __game.step(40);
        return { s: +k.s.toFixed(1), finished: k.finished, stops: rw.stops.length };
      });
      await t.waitFrames(3);
      const b1 = await inspectCheckerAndMap();
      t.log('badge-s0', JSON.stringify({ ...badgeS0, ...b1 }));
      t.expect(b1.worldId === q1.worldId, 'Badge reused cached Bathhouse Row world');
      t.expect(badgeS0.stops === 0 && b1.cyanStopClusters === 0, `Badge map shows 0 stop markers (${b1.cyanStopClusters})`);
      t.expect(b1.s0FxVerts === 0 && b1.s1FxVerts >= 20 && b1.conesInRoad === 0, 'Badge places checker at row.s1 with open travel lane');
      t.expect(badgeS0.finished === false, 'Badge remains open at s=0');
      await t.shot('w2-b03-badge-s0-open');

      const badgeFinish = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, k = a.race.karts[a.race.player], rw = a.race.row;
        const s = tr.wrapS(rw.s1 - 4), c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 11; k.vl = 0; k.rowStarted = true; k.rowPrev = s; k.rowDist = rw.len - 4;
        __game.step(50);
        return { finished: k.finished, rowDist: +k.rowDist.toFixed(1) };
      });
      t.expect(badgeFinish.finished === true, 'Badge finishes on valid forward crossing of row.s1');

      // 4. Return to Bathhouse Quick Race on the SAME cached world & tier -> circuit checker & map restored
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 7, paused: true, autoplay: true });
      await t.game('step', 540);
      await t.waitFrames(3);
      const q2 = await inspectCheckerAndMap();
      t.log('quick-return', JSON.stringify(q2));
      t.expect(q2.worldId === q1.worldId, 'Quick Race return reused cached Bathhouse Row world');
      t.expect(q2.checkerS === 0 && q2.s0FxVerts >= 20 && q2.s1FxVerts === 0, `Quick Race return restores checker at s=0 (${q2.s0FxVerts}/${q2.s1FxVerts})`);
      t.expect(q2.redCache >= 20, `Quick Race return restores circuit map with red start square (${q2.redCache})`);
      const maxDraws = q2.tier === 'low' ? 120 : 200;
      const maxTris = q2.tier === 'low' ? 120000 : 450000;
      t.expect(q2.render.draws <= maxDraws && q2.render.tris <= maxTris, `Bathhouse Row ${q2.tier} return within ${maxDraws}/${maxTris} (got ${q2.render.draws}/${q2.render.tris})`);
      await t.shot('w2-b03-quick-checker-return');
    },
  },
];
