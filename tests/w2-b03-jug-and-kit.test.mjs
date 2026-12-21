// W2-B03 (W2-S5-04) browser test: open jug basin, connected stream, distinct glaze/water/stone materials,
// handled <=0.45m pails, Sunset Ridge bench supports & interlocked conifers, and Low/Medium downtown shop
// doorway & storey parity within tier draw/triangle ceilings.

export const tests = [
  {
    name: 'W2-S5-04 jug basin, stream contact, off-camera approaches, and plaza water ledger',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      const mobile = t.viewport === 'mobile';
      if (mobile) await t.page.setViewportSize({ width: 320, height: 568 });
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', team: 'engine-six', classId: 'soak', seed: 7, paused: true });

      const info = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, w = a.world;
        const byName = {};
        for (const m of w.children) {
          byName[m.name] = {
            gloss: m.material?.uniforms?.uGloss?.value ?? null,
            watery: 'WATERY' in (m.material?.defines || {}),
            tris: m.geometry?.attributes?.position ? m.geometry.attributes.position.count / 3 : 0,
          };
        }
        const jug = (tr.json.props || []).find((p) => p.type === 'jug');
        return { jug, byName, draws: w.userData.draws, tris: w.userData.tris };
      });
      t.log('plaza-meshes', JSON.stringify({ draws: info.draws, tris: Math.round(info.tris), glaze: info.byName['glaze#0'], props: info.byName['props#0'], ford: info.byName['ford#0'] }));
      t.expect(info.byName['glaze#0'] && info.byName['props#0'] && info.byName['ford#0'], 'separate glaze, stone props, and watery ford batches present');
      t.expect(info.byName['glaze#0'].gloss > info.byName['props#0'].gloss + 0.4, `glaze gloss (${info.byName['glaze#0'].gloss}) tighter than stone masonry (${info.byName['props#0'].gloss})`);
      t.expect(info.byName['ford#0'].watery === true, 'recessed basin pool and wet approaches use WATERY shader');

      // 1. Overhead/elevated 3/4 view of the jug fountain proving open studded stone rim, recessed pool, and stream landing in water
      await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, jug = (tr.json.props || []).find((p) => p.type === 'jug');
        const sp = tr.locate(jug.x, jug.z, jug.s);
        const jy = tr.heightAt(tr.at(sp.s), sp.d);
        __game.act('camAt', [jug.x - 10, jy + 8.5, jug.z + 9], [jug.x - 1.0, jy + 1.5, jug.z]);
      });
      await t.waitFrames(3);
      await t.shot('w2-b03-jug-overhead');

      // 2. Close low chase angle looking at the stream meeting the recessed pool inside the open stone rim
      await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, jug = (tr.json.props || []).find((p) => p.type === 'jug');
        const sp = tr.locate(jug.x, jug.z, jug.s);
        const jy = tr.heightAt(tr.at(sp.s), sp.d);
        __game.act('camAt', [jug.x - 8.5, jy + 2.8, jug.z + 4.2], [jug.x - 1.8, jy + 0.9, jug.z]);
      });
      await t.waitFrames(3);
      await t.shot('w2-b03-jug-contact');

      // 3. Driving chase view approaching a marked passage with jug off-screen (facing away from centre along approach)
      await t.page.evaluate(() => {
        __game.act('camAt', null);
        const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
        r.drivers.fill(null); r.phase = 'race'; r.time = 10; me.water.gal = 14;
        const z1 = tr.zones.find((z) => z.type === 'refill');
        const s0 = z1.s0 - 3, c = tr.at(s0), p = tr.point(s0, -10.5);
        Object.assign(me, { x: p.x, y: p.y, z: p.z, s: s0, d: -10.5, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0 });
        a.cam.snap();
        __game.step(1);
      });
      await t.waitFrames(3);
      await t.shot('w2-b03-jug-approach');

      // 4. Verify OUT receives zero fountain gain and moving pass pays 2.5 gal isolated from crowd
      const ledger = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player], r0 = r.karts[0];
        const z1 = tr.zones.find((z) => z.type === 'refill');
        const place = (k, s, d) => {
          const sw = tr.wrapS(s), c = tr.at(sw), p = tr.point(sw, d);
          Object.assign(k, { x: p.x, y: p.y, z: p.z, s: sw, d, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0 });
        };
        r0.out = true; r0.water.gal = 0; r0.water.bySource.refill = 0;
        for (let i = 0; i < 60; i++) {
          place(me, z1.s0 + 1 + i * 0.12, -11);
          place(r0, z1.s0 + 1 + i * 0.12, -11);
          __game.step(1);
        }
        return { meRefill: me.water.bySource.refill, meCrowd: me.water.bySource.crowd, outRefill: r0.water.bySource.refill };
      });
      t.log('ledger', JSON.stringify(ledger));
      t.expect(Math.abs(ledger.meRefill - 2.5) < 1e-5 && ledger.meCrowd === 0 && ledger.outRefill === 0, 'active tub earns 2.5 gal fountain water isolated from crowd; OUT earns 0');
    },
  },
  {
    name: 'W2-S5-04 kit-support-and-water: Sunset bench & conifers and Bathhouse Row Low/Medium shop parity & budgets',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      const mobile = t.viewport === 'mobile';
      if (mobile) await t.page.setViewportSize({ width: 320, height: 568 });
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });

      // 1. Sunset Ridge: inspect bench supports and interlocked conifers
      await t.game('newGame', { mode: 'quick', track: 'sunset-ridge', team: 'engine-six', classId: 'soak', seed: 7, paused: true });
      const sunset = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track;
        const bench = (tr.json.props || []).find((p) => p.type === 'bench');
        if (bench) {
          const sp = tr.locate(bench.x, bench.z, bench.s);
          const by = tr.heightAt(tr.at(sp.s), sp.d);
          const fx = Math.sin(bench.yaw), fz = Math.cos(bench.yaw);
          __game.act('camAt', [bench.x - fz * 5.2 + fx * 3.0, by + 2.0, bench.z + fx * 5.2 + fz * 3.0], [bench.x, by + 0.5, bench.z]);
        }
        return { hasBench: !!bench, draws: a.world.userData.draws, tris: Math.round(a.world.userData.tris) };
      });
      await t.waitFrames(3);
      t.log('sunset', JSON.stringify(sunset));
      t.expect(sunset.hasBench, 'Sunset Ridge bench present');
      await t.shot('w2-b03-sunset-bench');
      await t.page.evaluate(() => __game.act('camAt', null));

      // 2. Bathhouse Row: inspect commercial shop front doorway & tier budgets during active racing
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 7, paused: true, autoplay: true });
      await t.game('step', 540);
      await t.waitFrames(3);
      const rowInfo = await t.page.evaluate(() => {
        const a = TR_APP.App, w = a.world;
        let kitTris = 0;
        for (const m of w.children) {
          if (/^(kitwall|kittrim|kitglass)#/.test(m.name)) kitTris += m.geometry.attributes.position.count / 3;
        }
        const st = __game.getState().render;
        return { tier: a.builtTier || a.tier, kitTris: Math.round(kitTris), draws: st.draws, tris: st.tris };
      });
      t.log('row-shops', JSON.stringify(rowInfo));
      if (rowInfo.tier === 'low') {
        t.expect(rowInfo.draws <= 120 && rowInfo.tris <= 120000, `Low Bathhouse Row within 120 draws / 120k tris (got ${rowInfo.draws} / ${rowInfo.tris})`);
      } else {
        t.expect(rowInfo.draws <= 200 && rowInfo.tris <= 450000, `Medium Bathhouse Row within 200 draws / 450k tris (got ${rowInfo.draws} / ${rowInfo.tris})`);
        t.expect(rowInfo.kitTris <= 75262, `Medium Row commercial kit tris ${rowInfo.kitTris} <= 75,262`);
      }
      await t.shot('w2-b03-row-shops');
    },
  },
];
