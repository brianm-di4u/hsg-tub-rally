// W2-B09 (W2-S5-03): Live judge ticket lanes (14 m x 4 m rectangle, 3-ticket road & roadside relief,
// entry/exit ticks), exclusive blue feather flags (Row stops vs circuit judges vs forked parade pennants),
// items-off / Time Trial / Badge / Water Fight exclusions, Display Spring refill check, Mirror, grayscale,
// and Low/Medium render budgets.

export const tests = [
  {
    name: 'W2-B09 W2-S5-03: Bathhouse/Bridge/Whittington live ticket lanes, parade pennants, mode exclusions, Display Spring, Mirror & grayscale',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });

      const snapAt = async (s, d, vf = 12) => {
        await t.page.evaluate(([ss, dd, v]) => {
          const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
          r.drivers.fill(null);
          r.phase = 'race';
          r.time = 20;
          const sw = tr.wrapS(ss), c = tr.at(sw), p = tr.point(sw, dd);
          Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sw, d: dd, yaw: Math.atan2(c.tx, c.tz), vf: v, vl: 0, yawRate: 0, air: false });
          r.karts.forEach((k, i) => {
            if (k === me) return;
            const rs = tr.wrapS(sw - 35 - i * 8), rc = tr.at(rs), rp = tr.point(rs, i % 2 ? 2.5 : -2.5);
            Object.assign(k, { x: rp.x, y: rp.y, z: rp.z, s: rs, d: i % 2 ? 2.5 : -2.5, yaw: Math.atan2(rc.tx, rc.tz), vf: 0, vl: 0 });
          });
          a.cam.snap();
          __game.act('input', { push: 0, steer: 0 });
          __game.step(1);
        }, [s, d, vf]);
        await t.waitFrames(3);
      };

      // 1. Bathhouse Row (items ON): verify exact 457.6-471.6 m, d 1.5-5.5 ticket lane, spending/miss/2-ticket, grayscale shot
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: false, paused: true });
      await snapAt(445, 2.2, 12);
      await t.shot('w2-b09-bathhouse-judge');
      await t.page.evaluate(() => { document.getElementById('gl').style.filter = 'grayscale(1)'; });
      await t.waitFrames(2);
      await t.shot('w2-b09-bathhouse-judge-gray');
      await t.page.evaluate(() => { document.getElementById('gl').style.filter = ''; });

      const bhInfo = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, r = a.race, me = r.karts[r.player];
        const lane = a.fx.ticketLanes[0];
        const runPass = (tickets, d) => {
          me.tickets = tickets; me.bribes = 0; me.boostT = 0; me.boostKind = null; me._judge = null;
          for (let i = 0; i < 8; i++) {
            const s = tr.wrapS(lane.s0 - 2 + i * 2.2), c = tr.at(s), p = tr.point(s, d);
            Object.assign(me, { x: p.x, y: p.y, z: p.z, s, d, yaw: Math.atan2(c.tx, c.tz), vf: 12, vl: 0 });
            __game.step(1);
          }
          return { tickets: me.tickets, bribes: me.bribes, boostKind: me.boostKind, boostT: +me.boostT.toFixed(2) };
        };
        const hit3 = runPass(3, 3.5);
        const low2 = runPass(2, 3.5);
        const miss = runPass(3, 0.5);
        // Display Spring resting 60-tick delta at s=534 d=-4 vs d=+4
        const dispAt = (d) => {
          me.water.gal = 8; me.water.bySource = { refill: 0, crowd: 0, ford: 0, item: 0 };
          const c = tr.at(534), p = tr.point(534, d);
          for (let i = 0; i < 60; i++) {
            Object.assign(me, { x: p.x, y: p.y, z: p.z, s: 534, d, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0, air: false });
            __game.step(1);
          }
          return +me.water.bySource.refill.toFixed(2);
        };
        return {
          lane, feathers: a.fx.featherCount, booths: a.fx.booths.length,
          hit3, low2, miss, dispLeft: dispAt(-4), dispRight: dispAt(4),
        };
      });
      t.log('bathhouse-judge', JSON.stringify(bhInfo));
      t.expect(Math.abs(bhInfo.lane.s0 - 457.6) < 0.1 && Math.abs(bhInfo.lane.s1 - 471.6) < 0.1, 'Bathhouse lane s 457.6-471.6');
      t.expect(Math.abs(bhInfo.lane.d0 - 1.5) < 0.1 && Math.abs(bhInfo.lane.d1 - 5.5) < 0.1, 'Bathhouse lane d 1.5-5.5');
      t.expect(bhInfo.feathers === 2 && bhInfo.booths === 1, 'Bathhouse has 1 judge booth + 2 live feather flags');
      t.expect(bhInfo.hit3.tickets === 0 && bhInfo.hit3.bribes === 1 && bhInfo.hit3.boostKind === 'headstart', '3 tickets inside lane spends 3 once for Head Start');
      t.expect(bhInfo.low2.tickets === 2 && bhInfo.low2.bribes === 0, '2 tickets inside lane spends 0');
      t.expect(bhInfo.miss.tickets === 3 && bhInfo.miss.bribes === 0, '3 tickets outside lane spends 0');
      t.expect(Math.abs(bhInfo.dispLeft - 7) < 0.1 && bhInfo.dispRight === 0, `Display Spring s=534 d=-4 (${bhInfo.dispLeft} gal) vs d=+4 (${bhInfo.dispRight} gal)`);

      // 2. Bridge Street: items ON (parade pennants spend 0, live lane spends 3), Mirror, and items OFF (0 lanes, 0 feathers)
      await t.game('newGame', { mode: 'quick', track: 'bridge-street', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: false, paused: true });
      await snapAt(450, 2.2, 12);
      await t.shot('w2-b09-bridge-judge');
      const brOn = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, me = a.race.karts[a.race.player];
        me.tickets = 3; me.bribes = 0; me._judge = null;
        for (let s = 76; s <= 94; s += 3) {
          const c = tr.at(s), p = tr.point(s, 4);
          Object.assign(me, { x: p.x, y: p.y, z: p.z, s, d: 4, yaw: Math.atan2(c.tx, c.tz), vf: 12, vl: 0 });
          __game.step(1);
        }
        return {
          pennantSpend: 3 - me.tickets,
          pennants: (tr.json.props || []).filter((p) => p.type === 'pennant').length,
          staticFlags: (tr.json.props || []).filter((p) => p.type === 'flag').length,
          lanes: a.fx.ticketLanes.length,
          feathers: a.fx.featherCount,
        };
      });
      t.expect(brOn.pennantSpend === 0 && brOn.pennants === 8 && brOn.staticFlags === 0 && brOn.lanes === 1 && brOn.feathers === 2, 'Bridge Street pennants spend 0 and live lane active');

      await t.game('newGame', { mode: 'quick', track: 'bridge-street', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: false, mirror: true, paused: true });
      await snapAt(450, 2.2, 12);
      await t.shot('w2-b09-bridge-judge-mirror');

      await t.game('newGame', { mode: 'quick', track: 'bridge-street', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: true, paused: true });
      await snapAt(450, 2.2, 12);
      const brOff = await t.page.evaluate(() => ({ lanes: TR_APP.App.fx.ticketLanes.length, feathers: TR_APP.App.fx.featherCount, booths: TR_APP.App.fx.booths.length }));
      t.expect(brOff.lanes === 0 && brOff.feathers === 0 && brOff.booths === 0, 'Bridge Street items-off has zero ticket lanes, feathers, or booths');
      await t.shot('w2-b09-bridge-noitems');

      // 3. Whittington Valley: items ON (17 parade pennants spend 0, live lane active) and items OFF
      await t.game('newGame', { mode: 'quick', track: 'whittington-valley', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: false, paused: true });
      await snapAt(442, 2.5, 12);
      await t.shot('w2-b09-whittington-judge');
      const whOn = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, me = a.race.karts[a.race.player];
        me.tickets = 3; me.bribes = 0; me._judge = null;
        for (let s = 610; s <= 730; s += 20) {
          const c = tr.at(s), p = tr.point(s, 4);
          Object.assign(me, { x: p.x, y: p.y, z: p.z, s, d: 4, yaw: Math.atan2(c.tx, c.tz), vf: 12, vl: 0 });
          __game.step(1);
        }
        return {
          pennantSpend: 3 - me.tickets,
          pennants: (tr.json.props || []).filter((p) => p.type === 'pennant').length,
          staticFlags: (tr.json.props || []).filter((p) => p.type === 'flag').length,
          lanes: a.fx.ticketLanes.length,
          feathers: a.fx.featherCount,
        };
      });
      t.expect(whOn.pennantSpend === 0 && whOn.pennants === 17 && whOn.staticFlags === 0 && whOn.lanes === 1 && whOn.feathers === 2, 'Whittington pennants spend 0 and live lane active');

      await t.game('newGame', { mode: 'quick', track: 'whittington-valley', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: true, paused: true });
      const whOff = await t.page.evaluate(() => ({ lanes: TR_APP.App.fx.ticketLanes.length, feathers: TR_APP.App.fx.featherCount }));
      t.expect(whOff.lanes === 0 && whOff.feathers === 0, 'Whittington items-off omits ticket cues and feathers');

      // 4. Rules of the Row (retains paired feather stops, 0 ticket lanes), Badge, Time Trial, Water Fight (0 ticket lanes & 0 feathers)
      await t.game('newGame', { mode: 'row', track: 'bathhouse-row', team: 'engine-six', heatTeams: ['engine-six', 'lather-linen'], classId: 'soak', seed: 42, paused: true });
      const rowInfo = await t.page.evaluate(() => ({
        lanes: TR_APP.App.fx.ticketLanes.length,
        feathers: TR_APP.App.fx.featherCount,
        stops: TR_APP.App.race.row.stops.length,
        stop0S: TR_APP.App.race.row.stops[0]?.s,
      }));
      t.log('row-stops', JSON.stringify(rowInfo));
      t.expect(rowInfo.lanes === 0 && rowInfo.stops === 3 && rowInfo.feathers === 12, 'Row keeps 3 paired-feather stops (12 feathers) and 0 circuit ticket lanes');
      await snapAt(rowInfo.stop0S - 18, 0, 10);
      await t.shot('w2-b09-row-stop');

      await t.game('newGame', { mode: 'row', track: 'bathhouse-row', team: 'engine-six', heatTeams: ['engine-six', 'bubble-patrol'], classId: 'soak', seed: 42, stops: false, exhibition: true, paused: true });
      const badgeInfo = await t.page.evaluate(() => ({ lanes: TR_APP.App.fx.ticketLanes.length, feathers: TR_APP.App.fx.featherCount }));
      t.expect(badgeInfo.lanes === 0 && badgeInfo.feathers === 0, 'Badge exhibition has 0 ticket lanes and 0 feathers');

      await t.game('newGame', { mode: 'timetrial', track: 'bathhouse-row', team: 'engine-six', classId: 'scald', seed: 42, paused: true });
      const ttInfo = await t.page.evaluate(() => ({ lanes: TR_APP.App.fx.ticketLanes.length, feathers: TR_APP.App.fx.featherCount }));
      t.expect(ttInfo.lanes === 0 && ttInfo.feathers === 0, 'Time Trial has 0 ticket lanes and 0 feathers');

      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', team: 'engine-six', classId: 'soak', seed: 42, paused: true });
      const batInfo = await t.page.evaluate(() => ({ lanes: TR_APP.App.fx.ticketLanes.length, feathers: TR_APP.App.fx.featherCount }));
      t.expect(batInfo.lanes === 0 && batInfo.feathers === 0, 'Water Fight plaza has 0 ticket lanes and 0 feathers');

      // 5. Render budget check on Bathhouse Row 8-tub grid at 70 ticks
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, noItems: false, paused: true });
      await t.game('step', 70);
      await t.waitFrames(4);
      const gfx = await t.page.evaluate(() => ({
        tier: TR_APP.App.builtTier || TR_APP.App.tier,
        draws: TR_APP.App.renderer.info.draws,
        tris: TR_APP.App.renderer.info.tris,
      }));
      t.log(`bathhouse-grid-${gfx.tier}`, JSON.stringify(gfx));
      const maxD = gfx.tier === 'low' ? 120 : gfx.tier === 'medium' ? 200 : 220;
      const maxT = gfx.tier === 'low' ? 120000 : gfx.tier === 'medium' ? 450000 : 1600000;
      t.expect(gfx.draws <= maxD, `${gfx.tier} draws ${gfx.draws} <= ${maxD}`);
      t.expect(gfx.tris <= maxT, `${gfx.tier} tris ${gfx.tris} <= ${maxT}`);
    },
  },
];
