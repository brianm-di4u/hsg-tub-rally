// W2-S3-01 browser verification: continuous curbed-street parade rail on Bathhouse Row (Low & Medium),
// zero duplicate wall/board barrier, lamps/fans/booths behind rail in gaps, lateral rail contact + fumble by lamp,
// and live draw/triangle budget compliance.

export const tests = [
  {
    name: 'W2-S3-01 Bathhouse Row continuous rail, gap clearance, contact envelope, and fumble by lamp',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      const mobile = t.viewport === 'mobile';
      if (mobile) await t.page.setViewportSize({ width: 320, height: 568 });
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 7, paused: true });
      await t.game('step', 210);
      await t.waitFrames(3);

      const check = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track;
        let railMeshes = 0, wallVertsOnCentral = 0, barrierCount = 0, crowdBoardCount = 0;
        a.world.traverse((o) => {
          if (o.isInstancedMesh && o.name === 'crowd') crowdBoardCount += o.count || 0;
          if (o.isInstancedMesh && o.name === 'crowd-barriers') barrierCount += o.count || 0;
          if (!o.isMesh || o.isInstancedMesh) return;
          if (o.name.startsWith('rail#')) railMeshes++;
          if (o.name.startsWith('wall#')) {
            const pos = o.geometry.getAttribute('position');
            for (let i = 0; i < pos.count; i += 4) {
              const sp = tr.locate(pos.getX(i), pos.getZ(i));
              if (sp.s >= 20 && sp.s <= 180) {
                const sf = tr.surface(pos.getX(i), pos.getZ(i), sp.s);
                if (tr.isStreetRail(sf.limType, sf.verge)) wallVertsOnCentral++;
              }
            }
          }
        });
        let badProps = 0, centralLamps = 0, centralCrowds = 0;
        for (const p of tr.json.props || []) {
          const sf = tr.surface(p.x, p.z, p.s);
          if (!tr.isStreetRail(sf.limType, sf.verge)) continue;
          if (p.type === 'lamp') {
            centralLamps++;
            if (sf.ad < sf.lim + 0.30) badProps++;
          } else if (p.type === 'crowd') {
            centralCrowds++;
            if (sf.ad < sf.lim + 0.65) badProps++;
          }
        }
        return { tier: a.builtTier || a.tier, railMeshes, wallVertsOnCentral, barrierCount, badProps, centralLamps, centralCrowds, crowdBoardCount };
      });
      t.log('rail-mesh', JSON.stringify(check));
      t.expect(check.railMeshes >= 1, `continuous street rail meshes present (${check.railMeshes})`);
      t.expect(check.wallVertsOnCentral === 0, `no duplicate grey wall on Central Ave (${check.wallVertsOnCentral})`);
      t.expect(check.barrierCount === 0, `no duplicate per-board crowd-barriers on Bathhouse Row (${check.barrierCount})`);
      t.expect(check.badProps === 0, `all lamps and spectators sit behind street rail (${check.badProps} bad)`);
      t.expect(check.crowdBoardCount >= 10, `spectators visible behind rail (${check.crowdBoardCount})`);

      // 1. Lateral 9 m/s crossing toward right rail at s=36
      const rightRun = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, k = a.race.karts[a.race.player];
        const c = tr.at(36), p = tr.point(36, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = 36; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 8; k.vl = 9; k.state = 'run'; k.wallHold = 0; k.stats_.walls = 0;
        let maxExceed = -Infinity, hitWall = false;
        for (let i = 0; i < 110; i++) {
          if (i < 80) k.vl = Math.max(k.vl, 9);
          k.vf = Math.max(k.vf, 8);
          __game.step(1);
          const sf = tr.surface(k.x, k.z, k.s);
          maxExceed = Math.max(maxExceed, sf.ad - tr.legalCenterLim(sf, k.yaw));
          if (k.wallT > 0 || k.stats_.walls > 0) hitWall = true;
        }
        return { s: +k.s.toFixed(1), d: +k.d.toFixed(2), maxExceed: +maxExceed.toFixed(4), hitWall };
      });
      await t.waitFrames(3);
      t.log('right-rail', JSON.stringify(rightRun));
      t.expect(rightRun.maxExceed <= 0.05, `right rail envelope respected (${rightRun.maxExceed})`);
      t.expect(rightRun.hitWall, 'right rail contact occurred');
      await t.shot('w2-b03-row-rail-s36');

      // 2. Lateral 9 m/s crossing toward left rail at s=50 (across 23 m spectator gap) + fumble by lamp
      const leftRun = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, k = a.race.karts[a.race.player];
        const c = tr.at(50), p = tr.point(50, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = 50; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 8; k.vl = -9; k.state = 'run'; k.wallHold = 0; k.stats_.walls = 0;
        let maxExceed = -Infinity, hitWall = false;
        for (let i = 0; i < 110; i++) {
          if (i < 80) k.vl = -Math.max(Math.abs(k.vl), 9);
          k.vf = Math.max(k.vf, 8);
          __game.step(1);
          const sf = tr.surface(k.x, k.z, k.s);
          maxExceed = Math.max(maxExceed, sf.ad - tr.legalCenterLim(sf, k.yaw));
          if (k.wallT > 0 || k.stats_.walls > 0) hitWall = true;
        }
        // Fumble beside lamp/rail and verify tub stays inside legal envelope while circling
        k.state = 'circle'; k.stateT = 1.2; k.vf = 0; k.vl = 0;
        for (let i = 0; i < 30; i++) {
          __game.step(1);
          const sf = tr.surface(k.x, k.z, k.s);
          maxExceed = Math.max(maxExceed, sf.ad - tr.legalCenterLim(sf, k.yaw));
        }
        return { s: +k.s.toFixed(1), d: +k.d.toFixed(2), maxExceed: +maxExceed.toFixed(4), hitWall, state: k.state };
      });
      await t.waitFrames(3);
      const crewCheck = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, k = a.race.karts[a.race.player], v = a.views[a.race.player];
        let maxCrewOver = -Infinity;
        for (let i = 0; i < 4; i++) {
          const fx = v.feet[i * 3], fz = v.feet[i * 3 + 2];
          const sf = tr.surface(fx, fz, k.s);
          maxCrewOver = Math.max(maxCrewOver, sf.ad - sf.lim);
        }
        return { maxCrewOver: +maxCrewOver.toFixed(3) };
      });
      t.log('left-rail-gap', JSON.stringify({ ...leftRun, ...crewCheck }));
      t.expect(leftRun.maxExceed <= 0.05, `left rail & lamp fumble envelope respected (${leftRun.maxExceed})`);
      t.expect(crewCheck.maxCrewOver <= -0.25, `all 4 circling crew stay road-side of visible rail (${crewCheck.maxCrewOver})`);
      t.expect(leftRun.hitWall, 'left rail contact occurred');
      await t.shot('w2-b03-row-rail-gap');

      // 3. Judge booth pass at s=464.6 & active render budget verification
      const boothStats = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, k = a.race.karts[a.race.player];
        const c = tr.at(454), p = tr.point(454, 1.8);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = 454; k.d = 1.8; k.yaw = Math.atan2(c.tx, c.tz);
        k.state = 'run'; k.stateT = 0; k.vf = 11; k.vl = 0; k.tickets = 3;
        __game.step(30);
        return { s: +k.s.toFixed(1), d: +k.d.toFixed(2), tickets: k.tickets, bribes: k.bribes || 0 };
      });
      await t.waitFrames(3);
      const render = await t.page.evaluate(() => __game.getState().render);
      t.log('booth-render', JSON.stringify({ ...boothStats, ...render, tier: check.tier }));
      await t.shot('w2-b03-row-rail-booth');

      const maxDraws = check.tier === 'low' ? 120 : 200;
      const maxTris = check.tier === 'low' ? 120000 : 450000;
      t.expect(render.draws <= maxDraws && render.tris <= maxTris, `Bathhouse Row ${check.tier} within ${maxDraws} draws / ${maxTris} tris (got ${render.draws} / ${render.tris})`);
    },
  },
];
