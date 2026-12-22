// W2-B08 (W2-P-N02, W2-S4-09, W2-S5-01, W2-S3-04) browser visual & runtime verification:
// Goat Rock bounded fords, Bridge Street wrapped fountain & forked pennants, Bathhouse Display Spring &
// full-width mountain runoff markings, refill gauge acknowledgement vs ambient crowd, early refill tip,
// severe-bend outer-rail chevrons in daylight/dusk/Mirror, and Low/Medium draw & triangle budgets.

const placeKart = () => {};

export const tests = [
  {
    name: 'W2-B08 water routes & refill markings: Goat Rock ford banks, Bridge seam & pennants, Display Spring, HS Mountain runoff, Mirror, gauge & early tip',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });

      const snapAt = async (s, d, gal = 9, vf = 14) => {
        await t.page.evaluate(([ss, dd, g, v]) => {
          const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
          r.drivers.fill(null);
          r.phase = 'race';
          r.time = 20;
          me.water.gal = g;
          me.water.refillFx = 0;
          me.water.bySource = { refill: 0, crowd: 0, ford: 0, item: 0 };
          const sw = tr.wrapS(ss), c = tr.at(sw), p = tr.point(sw, dd);
          Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sw, d: dd, yaw: Math.atan2(c.tx, c.tz), vf: v, vl: 0, yawRate: 0, air: false });
          // Move rivals behind camera so the approach view is unobstructed
          r.karts.forEach((k, i) => {
            if (k === me) return;
            const rs = tr.wrapS(sw - 35 - i * 8), rc = tr.at(rs), rp = tr.point(rs, (i % 2 ? 2.5 : -2.5));
            Object.assign(k, { x: rp.x, y: rp.y, z: rp.z, s: rs, d: (i % 2 ? 2.5 : -2.5), yaw: Math.atan2(rc.tx, rc.tz), vf: 0, vl: 0 });
          });
          a.cam.snap();
          __game.act('input', { push: 0, steer: 0 });
          __game.step(1);
        }, [s, d, gal, vf]);
        await t.waitFrames(3);
      };

      // 1. Goat Rock Gulpha: ford approach + inside sheet vs dry grass bank (+9.5 m)
      await t.game('newGame', { mode: 'quick', track: 'goat-rock-gulpha', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: true, paused: true });
      await snapAt(406, 0, 5, 14);
      await t.shot('w2-b08-ford-approach');
      const fordRes = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, me = a.race.karts[a.race.player];
        const runAt = (s, d) => {
          me.water.gal = 5; me.water.refillFx = 0; me.water.bySource = { refill: 0, crowd: 0, ford: 0, item: 0 };
          for (let i = 0; i < 30; i++) {
            const c = tr.at(s), p = tr.point(s, d);
            Object.assign(me, { x: p.x, y: p.y, z: p.z, s, d, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0 });
            __game.step(1);
          }
          a.hud.update(a.race, tr, me, 1 / 60);
          return {
            ford: me.water.bySource.ford,
            surf: me.surfType,
            refillAttr: document.querySelector('.hud-volume')?.dataset.refill || '0',
          };
        };
        return { inside: runAt(421.053, 0), dryRight: runAt(421.053, 9.5), dryLeft: runAt(473.553, -10) };
      });
      t.log('goat-ford', JSON.stringify(fordRes));
      t.expect(fordRes.inside.ford > 4.4 && fordRes.inside.refillAttr === '1', 'inside ford pays & activates gauge refill cue');
      t.expect(fordRes.dryRight.ford === 0 && fordRes.dryRight.surf === 'grass' && fordRes.dryRight.refillAttr === '0', 'right dry grass pays 0 & keeps gauge idle');
      t.expect(fordRes.dryLeft.ford === 0 && fordRes.dryLeft.surf === 'grass' && fordRes.dryLeft.refillAttr === '0', 'left dry grass pays 0 & keeps gauge idle');

      // 2. Bridge Street: wrapped fountain approach across s=0 (standard & Mirror), gauge separation vs crowd, and forked pennants
      await t.game('newGame', { mode: 'quick', track: 'bridge-street', team: 'engine-six', classId: 'soak', seed: 42, laps: 3, noItems: true, paused: true });
      await snapAt(992, -3, 9, 14);
      await t.shot('w2-b08-bridge-seam');
      const bridgeRes = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, me = a.race.karts[a.race.player];
        const testLane = (d) => {
          me.water.gal = 9; me.water.refillFx = 0; me.water.bySource = { refill: 0, crowd: 0, ford: 0, item: 0 };
          for (let i = 0; i < 30; i++) {
            const s = tr.wrapS(1008 + i * 0.2), c = tr.at(s), p = tr.point(s, d);
            Object.assign(me, { x: p.x, y: p.y, z: p.z, s, d, yaw: Math.atan2(c.tx, c.tz), vf: 12, vl: 0 });
            __game.step(1);
          }
          a.hud.update(a.race, tr, me, 1 / 60);
          return {
            refill: me.water.bySource.refill,
            crowd: me.water.bySource.crowd,
            gal: me.water.gal,
            refillAttr: document.querySelector('.hud-volume')?.dataset.refill || '0',
          };
        };
        const left = testLane(-6);
        const mid = testLane(0);
        const pennants = (tr.json.props || []).filter((p) => p.type === 'pennant').length;
        const rawFlags = (tr.json.props || []).filter((p) => p.type === 'flag').length;
        return { left, mid, pennants, rawFlags, draws: a.renderer.info.draws, tris: a.renderer.info.tris };
      });
      t.log('bridge-seam', JSON.stringify(bridgeRes));
      t.expect(bridgeRes.left.refill > 4.2 && bridgeRes.left.refillAttr === '1', 'Bridge left lane before s=0 pays refill & lights +WATER gauge');
      t.expect(bridgeRes.mid.refill === 0 && bridgeRes.mid.crowd > 0.1 && bridgeRes.mid.refillAttr === '0', 'Bridge center gets crowd only and does NOT trigger +WATER gauge');
      t.expect(bridgeRes.pennants === 8 && bridgeRes.rawFlags === 0, 'Bridge Street uses 8 forked pennants and 0 decorative judge flags');

      // Bridge Street decorative pennants shot (s = 68 looking down Bridge Street)
      await snapAt(68, 0, 25, 12);
      await t.shot('w2-b08-bridge-pennants');

      // Mirror mode Bridge Street wrapped seam shot
      await t.game('newGame', { mode: 'quick', track: 'bridge-street', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: true, mirror: true, paused: true });
      await snapAt(992, -3, 9, 14);
      const mirOk = await t.page.evaluate(() => getComputedStyle(document.getElementById('gl')).transform !== 'none');
      t.expect(mirOk, 'Mirror applies horizontal transform to WebGL canvas');
      await t.shot('w2-b08-bridge-seam-mirror');

      // 3. Bathhouse Row: Display Spring approach + refilling gauge active + early teach.js refill lesson
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: true, paused: true });
      await snapAt(504, 0, 9, 14);
      await t.shot('w2-b08-display-spring');
      // Enter left lane d = -4 inside Display Spring -> +WATER badge visible on gauge
      await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, me = a.race.karts[a.race.player];
        me.water.gal = 9; me.water.refillFx = 0; me.water.bySource = { refill: 0, crowd: 0, ford: 0, item: 0 };
        for (let i = 0; i < 20; i++) {
          const s = 524 + i * 0.25, c = tr.at(s), p = tr.point(s, -4);
          Object.assign(me, { x: p.x, y: p.y, z: p.z, s, d: -4, yaw: Math.atan2(c.tx, c.tz), vf: 12, vl: 0 });
          __game.step(1);
        }
        a.cam.snap();
        a.hud.update(a.race, tr, me, 1 / 60);
      });
      await t.waitFrames(3);
      const dispRefill = await t.page.evaluate(() => ({
        refill: TR_APP.App.race.karts[TR_APP.App.race.player].water.bySource.refill,
        refillAttr: document.querySelector('.hud-volume')?.dataset.refill || '0',
        sr: document.querySelector('#water-status')?.textContent || '',
      }));
      t.log('display-spring', JSON.stringify(dispRefill));
      t.expect(dispRefill.refill > 2.2 && dispRefill.refillAttr === '1' && /Refilling/.test(dispRefill.sr), 'Display Spring d=-4 refills and updates gauge + SR');
      await t.shot('w2-b08-display-spring-refilling');

      // 4. HS Mountain: full-width thermal runoff paired pail markers & both-side scalloped edges
      await t.game('newGame', { mode: 'quick', track: 'hs-mountain', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: true, paused: true });
      await snapAt(48, 0, 9, 14);
      await t.shot('w2-b08-mountain-runoff');
    },
  },
  {
    name: 'W2-B08 W2-S3-04 severe-bend chevrons (Park dusk, Mountain, Bathhouse, Mirror, Sunset/Plaza clear) and Low/Medium budgets',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      const mobile = t.viewport === 'mobile';

      const snapBend = async (track, s, d, mirror = false) => {
        await t.game('newGame', { mode: 'quick', track, team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: false, mirror, paused: true });
        await t.page.evaluate(([ss, dd]) => {
          const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
          r.drivers.fill(null);
          r.phase = 'race';
          r.time = 20;
          const sw = tr.wrapS(ss), c = tr.at(sw), p = tr.point(sw, dd);
          Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sw, d: dd, yaw: Math.atan2(c.tx, c.tz), vf: 16, vl: 0, yawRate: 0, air: false });
          r.karts.forEach((k, i) => {
            if (k === me) return;
            const rs = tr.wrapS(sw - 35 - i * 8), rc = tr.at(rs), rp = tr.point(rs, (i % 2 ? 2.5 : -2.5));
            Object.assign(k, { x: rp.x, y: rp.y, z: rp.z, s: rs, d: (i % 2 ? 2.5 : -2.5), yaw: Math.atan2(rc.tx, rc.tz), vf: 0, vl: 0 });
          });
          a.cam.snap();
          __game.act('input', { push: 0, steer: 0 });
          __game.step(1);
        }, [s, d]);
        await t.waitFrames(3);
        return t.page.evaluate(() => ({
          tier: TR_APP.App.tier,
          draws: TR_APP.App.renderer.info.draws,
          tris: TR_APP.App.renderer.info.tris,
        }));
      };

      // Park Avenue dusk s = 466 (past s=460 judge booth, outer right chevrons visible!)
      const pk = await snapBend('park-avenue', 466, 0, false);
      t.log('park-dusk-bend', JSON.stringify(pk));
      await t.shot('w2-b08-bend-park-dusk');

      // HS Mountain s = 88
      const mt = await snapBend('hs-mountain', 88, 0, false);
      t.log('mountain-bend', JSON.stringify(mt));
      await t.shot('w2-b08-bend-mountain');

      // Bathhouse Row s = 234 standard & Mirror
      const br = await snapBend('bathhouse-row', 234, 0, false);
      t.log('bathhouse-bend', JSON.stringify(br));
      await t.shot('w2-b08-bend-bathhouse');

      await snapBend('bathhouse-row', 234, 0, true);
      await t.shot('w2-b08-bend-bathhouse-mirror');

      // Check active tier draw/triangle budget on Bathhouse Row starting grid (full 8-tub pack: Medium on desktop, Low on mobile)
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, paused: true });
      await t.game('step', 70);
      await t.waitFrames(4);
      const stat = await t.page.evaluate(() => ({
        tier: TR_APP.App.builtTier || TR_APP.App.tier,
        draws: TR_APP.App.renderer.info.draws,
        tris: TR_APP.App.renderer.info.tris,
      }));
      t.log(`bathhouse-grid-${stat.tier}`, JSON.stringify(stat));
      const maxD = stat.tier === 'low' ? 120 : stat.tier === 'medium' ? 200 : 220;
      const maxT = stat.tier === 'low' ? 120000 : stat.tier === 'medium' ? 450000 : 1600000;
      t.expect(stat.draws <= maxD, `${stat.tier} draws ${stat.draws} <= ${maxD}`);
      t.expect(stat.tris <= maxT, `${stat.tier} tris ${stat.tris} <= ${maxT}`);
      if (mobile) {
        // Also verify 320x568 portrait framing on Bathhouse Row bend
        await t.page.setViewportSize({ width: 320, height: 568 });
        await snapBend('bathhouse-row', 234, 0, false);
        await t.shot('w2-b08-bend-bathhouse-320');
      }
    },
  },
];
