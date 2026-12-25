// W2-B16 (W1-S4-13): Browser verification of brick surface separation, signed-incidence lighting,
// vertex-baked dusk lamps, daylight env reset, bounded non-bleaching hit feedback, Pause/Reduced Motion
// shimmer freeze, tapered tub water containment (0.20..42 gal), LOD back-emblem continuity, and tier budgets.
export const tests = [
  {
    name: 'W1-S4-13 surfaces-lamps-impact-budgets: 4 matched courses, dusk baked lamps, daylight reset, dark crew impact, plaza, LOD sweep & live progression',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

      const tierCaps = (tier) => tier === 'low' ? { draws: 120, tris: 120000 } : tier === 'high' ? { draws: 220, tris: 1600000 } : { draws: 200, tris: 450000 };

      const sampleCourse = async (track, team, tag, opts = {}) => {
        await t.game('newGame', { track, team, classId: 'soak', seed: 42, laps: 1, count: 8, paused: true, ...opts });
        await t.waitIdle(12000);
        await t.game('act', 'skipCountdown');
        await t.game('act', 'clock', 1400);
        await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
        await t.game('step', 125);
        await t.game('act', 'input', null);
        await t.page.evaluate(() => { window.TR_APP.App.cam.snap(); });
        await t.waitFrames(5);

        const info = await t.page.evaluate(() => {
          const { App } = window.TR_APP;
          const r = App.race, me = r.karts[r.player], v = App.views[r.player];
          const w = App.world;
          const hasLightPoolsMesh = !!w?.getObjectByName('lightpools');
          const lampChunks = w ? w.children.filter((c) => c.geometry?.attributes?.aLamp && 'LAMP_LIGHT' in (c.material?.defines || {})).length : 0;
          const paintVertGloss = w ? w.children.filter((c) => c.name.startsWith('paint#') && 'VERT_GLOSS' in (c.material?.defines || {}) && !!c.geometry?.attributes?.aGloss).length : 0;
          const crewVertGloss = !!('VERT_GLOSS' in (v.mat.defines || {}) && v.near.attributes?.aGloss);
          const waterDefines = Object.keys(v.water.material.defines || {});
          const su = v.mat.uniforms;
          return {
            tier: App.tier,
            draws: App.renderer.info.draws,
            tris: App.renderer.info.tris,
            hasLightPoolsMesh,
            lampChunks,
            paintVertGloss,
            crewVertGloss,
            waterDefines,
            uAmb: +su.uAmb.value.toFixed(4),
            uDiff: +su.uDiff.value.toFixed(4),
            uHorizon: su.uHorizon.value.getHexString(),
            s: +me.s.toFixed(2),
            gal: +me.water.gal.toFixed(2),
            slickBrick: !!App.fx?.mats?.slick?.userData?.brick,
          };
        });
        const cap = tierCaps(info.tier);
        t.log(`course-${tag}`, JSON.stringify(info));
        t.expect(info.draws <= cap.draws, `${tag}: draws ${info.draws} <= ${cap.draws} (${info.tier})`);
        t.expect(info.tris <= cap.tris, `${tag}: tris ${info.tris} <= ${cap.tris} (${info.tier})`);
        t.equal(info.hasLightPoolsMesh, false, `${tag}: no floating un-fogged lightpools mesh`);
        t.equal(info.crewVertGloss, true, `${tag}: crew mesh uses VERT_GLOSS + aGloss`);
        t.equal(info.slickBrick, true, `${tag}: slick uses lit brickmat material`);
        if (info.tier === 'low') {
          t.expect(info.waterDefines.includes('WATER_LITE'), `${tag}: Low water enables WATER_LITE`);
        } else {
          t.expect(info.waterDefines.includes('WATERY'), `${tag}: Medium/High water enables WATERY`);
        }
        await t.shot(`w2-b16-${tag}`);
        return info;
      };

      const row0 = await sampleCourse('bathhouse-row', 'engine-six', 'row-e6');
      t.expect(row0.paintVertGloss > 0, 'bathhouse-row paint enables VERT_GLOSS for wet refill strips');

      const park = await sampleCourse('park-avenue', 'engine-six', 'park-e6');
      t.expect(park.lampChunks > 0, 'park-avenue dusk bakes LAMP_LIGHT + aLamp into road/paint/sidewalk chunks');

      await sampleCourse('goat-rock-gulpha', 'engine-six', 'goat-e6');
      const sunset = await sampleCourse('sunset-ridge', 'engine-six', 'sunset-e6');
      t.expect(sunset.uHorizon !== row0.uHorizon, 'sunset horizon tint differs from midday Bathhouse Row');

      // Daylight return after sunset: amb/diff/horizon must match fresh Bathhouse Row exactly (no intensity leak)
      const rowReturn = await sampleCourse('bathhouse-row', 'engine-six', 'row-return');
      t.equal(rowReturn.uAmb, row0.uAmb, 'returning to daylight course restores exact uAmb');
      t.equal(rowReturn.uDiff, row0.uDiff, 'returning to daylight course restores exact uDiff');
      t.equal(rowReturn.uHorizon, row0.uHorizon, 'returning to daylight course restores exact uHorizon');

      // Hill Wheatley plaza pass (Water Fight)
      await sampleCourse('hill-wheatley', 'engine-six', 'plaza-e6', { mode: 'battle' });

      // Dark crew impact, Pause freeze, Resume, and Reduced Motion check on Bathhouse Row
      await t.game('newGame', { track: 'bathhouse-row', team: 'velvet-mob', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);
      await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
      await t.game('step', 80);
      await t.game('act', 'input', null);
      await t.game('act', 'hit', 4);
      await t.game('step', 3);
      await t.game('act', 'clock', 1450);
      await t.waitFrames(3);
      const hitInfo = await t.page.evaluate(() => {
        const { App } = window.TR_APP, r = App.race, me = r.karts[r.player], v = App.views[r.player];
        const fl = v.mat.uniforms.uFlash.value;
        const lost = Object.keys(me.items).find((k) => !me.items[k]) || '';
        const collapsed = (v.near.userData.cargo || []).filter((n) => !!n.saved).length;
        return { state: me.state, lost, collapsed, flashMag: +(Math.hypot(fl.x, fl.y, fl.z)).toFixed(4), draws: App.renderer.info.draws, tris: App.renderer.info.tris, tier: App.tier };
      });
      t.log('dark-hit', JSON.stringify(hitInfo));
      t.equal(hitInfo.state, 'circle', 'dark crew enters fumble orbit on 4-gal hit');
      t.expect(!!hitInfo.lost && hitInfo.collapsed >= 1, 'dark crew shows missing held item');
      t.equal(hitInfo.flashMag, 0, 'dark crew avoids broad whiteout flash on hit');
      await t.shot('w2-b16-dark-hit');

      // Pause & Reduced Motion freeze decorative uTime shimmer
      await t.game('act', 'clock', null);
      await t.page.evaluate(() => {
        const { App } = window.TR_APP;
        App.reducedMotion = true;
        document.body.classList.add('reduced-motion');
      });
      await t.waitFrames(4);
      const rmClock = await t.page.evaluate(() => ({ motion: window.TR_APP.App.motionTime, uTime: window.TR_APP.App.views[0].water.material.uniforms.uTime.value }));
      t.equal(rmClock.motion, 0, 'Reduced Motion freezes motionTime at 0');
      t.equal(rmClock.uTime, 0, 'Reduced Motion freezes water shader uTime at 0');

      // LOD distance sweep across Low 22 m / Medium 24 m thresholds: both near and farGeo keep non-zero torso print UVs
      const lodCheck = await t.page.evaluate(() => {
        const { App } = window.TR_APP, v = App.views[1];
        const uvSpread = (geo) => {
          const uv = geo.attributes.uv?.array;
          if (!uv) return 0;
          let nz = 0;
          for (let i = 0; i < uv.length; i += 2) if (uv[i] > 0.02 || uv[i + 1] > 0.02) nz++;
          return nz;
        };
        return { nearUVs: uvSpread(v.near), farUVs: uvSpread(v.farGeo), nearVerts: v.near.attributes.position.count, farVerts: v.farGeo.attributes.position.count };
      });
      t.log('lod-check', JSON.stringify(lodCheck));
      t.expect(lodCheck.nearUVs > 20 && lodCheck.farUVs > 20, `near (${lodCheck.nearUVs}) and far (${lodCheck.farUVs}) rival meshes retain print UVs across LOD transition`);

      // Live advancing race check (unpaused, no harness shortcuts)
      await t.page.evaluate(() => {
        const { App } = window.TR_APP;
        App.reducedMotion = false;
        document.body.classList.remove('reduced-motion');
        App.testPaused = false;
      });
      const beforeLive = await t.page.evaluate(() => ({ steps: window.TR_APP.App.steps, s: window.TR_APP.App.race.karts[0].s }));
      await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
      await t.page.waitForTimeout(900);
      await t.game('act', 'input', null);
      const afterLive = await t.page.evaluate(() => ({
        steps: window.TR_APP.App.steps, s: window.TR_APP.App.race.karts[0].s,
        draws: window.TR_APP.App.renderer.info.draws, tris: window.TR_APP.App.renderer.info.tris, tier: window.TR_APP.App.tier,
      }));
      t.log('live-advance', JSON.stringify({ beforeLive, afterLive }));
      t.expect(afterLive.steps > beforeLive.steps + 5, `live race advances simulation steps (${beforeLive.steps} -> ${afterLive.steps})`);
      t.expect(afterLive.s !== beforeLive.s, 'live race advances player along course');
      const liveCap = tierCaps(afterLive.tier);
      t.expect(afterLive.draws <= liveCap.draws && afterLive.tris <= liveCap.tris, `live advancing race stays inside ${afterLive.tier} budget (${afterLive.draws}/${afterLive.tris})`);
    },
  },
  {
    name: 'W1-S4-13 liquid-still-live & narrow-mobile-320: water thresholds 0.20/0.21/0.84/9.99/10.00 gal, slosh bowl containment & 320x568 Low <= 120 draws',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

      // 1. Water Fight arena 42-gal Traditional tub at 0.20 (OUT hidden) vs 0.21 (live visible sliver)
      await t.game('newGame', { track: 'hill-wheatley', mode: 'battle', team: 'engine-six', classId: 'soak', seed: 42, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);

      const probeWater = async (gal, tf, tr) => t.page.evaluate(({ g, f, r }) => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player], v = App.views[App.race.player];
        me.out = false;
        me.water.gal = g; me.water.tf = f; me.water.tr = r;
        v.slosh = [0, 0, 0, 0];
        v.update(me, { x: me.x, y: me.y, z: me.z, yaw: me.yaw, groundY: me.y }, 0, 1.4, false, App.track);
        App.hud.update(App.race, App.track, me, 0, App.camBearing);
        const wm = v.mat.uniforms.uParts.value[23];
        const pos = new window.THREE.Vector3(), quat = new window.THREE.Quaternion(), scl = new window.THREE.Vector3();
        wm.decompose(pos, quat, scl);
        const eul = new window.THREE.Euler().setFromQuaternion(quat, 'YXZ');
        return {
          visible: v.water.visible,
          y: +pos.y.toFixed(4), sx: +scl.x.toFixed(4), sz: +scl.z.toFixed(4),
          rx: +eul.x.toFixed(4), rz: +eul.z.toFixed(4),
          hudAmount: App.hud.el.amount.textContent,
          hudLow: App.hud.last.low,
          floor: v.pv.bowl.floor, rim: v.pv.bowl.rim,
        };
      }, { g: gal, f: tf, r: tr });

      const a020 = await probeWater(0.20, 0.2, -0.2);
      const a021 = await probeWater(0.21, 0.2, -0.2);
      t.log('arena-water', JSON.stringify({ a020, a021 }));
      t.equal(a020.visible, false, 'arena 0.20 gal hides water sheet at OUT threshold');
      t.equal(a021.visible, true, 'arena 0.21 gal renders visible live water sliver');
      t.expect(a021.sx > 0.5 && a021.sz > 0.7 && a021.y > a021.floor && a021.y < a021.rim, '0.21 gal sliver is legible and inside bowl');

      // 2. Circuit 42-gal tub at 0.84, 9.99, 10.00, 21.00 (tilted), 42.00 gal
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);

      const c084 = await probeWater(0.84, 0.1, -0.1);
      const c999 = await probeWater(9.99, 0.15, -0.15);
      const c1000 = await probeWater(10.00, 0.15, -0.15);
      const c21 = await probeWater(21.00, 0.25, -0.22);
      const c42 = await probeWater(42.00, 0.25, -0.22);
      t.log('circuit-water', JSON.stringify({ c084, c999, c1000, c21, c42 }));
      t.equal(c084.visible, true, 'circuit 0.84 gal remains visibly live');
      t.equal(c999.hudLow, true, '9.99 gal triggers LOW race threshold (raw 10 gal)');
      t.expect(c999.hudAmount.includes('<10'), `9.99 gal HUD reads <10 (got ${c999.hudAmount})`);
      t.equal(c1000.hudLow, false, '10.00 gal clears LOW race threshold');
      t.expect(Math.abs(c21.rx) > 0.12 && Math.abs(c21.rz) > 0.12, 'mid-load slosh tilts cleanly on both axes');
      t.expect(c42.y > c21.y && c21.y > c084.y && c42.y < c42.rim, 'water height rises monotonically with fill inside rim');
      await t.waitFrames(2);
      await t.shot('w2-b16-water-full-tilted');

      // 3. Narrow 320x568 mobile Low grid budget check (Engine Six, 70 straight ticks)
      if (t.viewport === 'mobile') {
        await t.page.setViewportSize({ width: 320, height: 568 });
        await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
        await t.waitIdle(12000);
        await t.game('act', 'skipCountdown');
        await t.game('act', 'clock', 1400);
        await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
        await t.game('step', 70);
        await t.game('act', 'input', null);
        await t.waitFrames(4);
        const narrow = await t.page.evaluate(() => ({
          w: innerWidth, h: innerHeight, tier: window.TR_APP.App.tier,
          draws: window.TR_APP.App.renderer.info.draws, tris: window.TR_APP.App.renderer.info.tris,
        }));
        t.log('mobile-320', JSON.stringify(narrow));
        t.expect(narrow.draws <= 120, `320x568 Low grid draws ${narrow.draws} <= 120`);
        t.expect(narrow.tris <= 120000, `320x568 Low grid tris ${narrow.tris} <= 120000`);
        await t.shot('w2-b16-mobile-320');
        await t.page.setViewportSize({ width: 390, height: 844 });
      }
    },
  },
];
