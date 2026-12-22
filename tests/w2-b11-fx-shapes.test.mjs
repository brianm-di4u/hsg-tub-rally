// W2-B11 (W2-S1-04 / W4-S3-06): distinct spray, steam, impact chip, pickup, and Warm/Hot charge-arc
// silhouettes across sun & dusk, Engine Six & dark crew, Low & Medium, and muted Reduced Motion.
export const tests = [
  {
    name: 'W2-S1-04 w2s1_impact_read: impact splash+chips keep helmet, uniform, flag, kit loss, and player ring legible in sun, dusk, dark crew, and reduced motion',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

      const runImpact = async (track, team, reduced, tag) => {
        await t.page.evaluate((rm) => {
          document.body.classList.toggle('reduced-motion', rm);
          if (window.TR_APP?.App) {
            window.TR_APP.App.reducedMotion = rm;
            if (window.TR_APP.App.hud) window.TR_APP.App.hud.still = rm;
          }
        }, reduced);
        await t.game('newGame', { track, team, classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
        await t.waitIdle(12000);
        await t.game('act', 'skipCountdown');
        await t.game('act', 'clock', 1400);
        await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
        await t.game('step', 45);
        await t.game('act', 'input', null);
        await t.waitFrames(2);

        // Apply 4-gallon hit -> record hit, orbit, missing kit, non-bleaching uFlash, and distinct FX kinds
        await t.game('act', 'hit', 4);
        await t.game('step', 2);
        await t.game('act', 'clock', 1435);
        await t.waitFrames(2);
        const onHit = await t.page.evaluate(() => {
          const { App } = window.TR_APP, r = App.race, me = r.karts[r.player], v = App.views[r.player];
          const fl = v.mat.uniforms.uFlash.value;
          const kinds = {};
          for (let i = 0; i < App.fx.ps.length; i++) {
            if (App.fx.ps[i] > 0) { const k = Math.round(App.fx.pKind[i]); kinds[k] = (kinds[k] || 0) + 1; }
          }
          const lostKey = Object.keys(me.items).find((k) => !me.items[k]) || '';
          const collapsed = (v.near.userData.cargo || []).filter((n) => !!n.saved).length;
          return {
            state: me.state,
            lostKey,
            collapsed,
            flashMag: +(Math.hypot(fl.x, fl.y, fl.z)).toFixed(4),
            ringA: +(v.shadow.material.uniforms.uRingA.value).toFixed(2),
            kinds,
            draws: App.renderer.info.draws,
            tris: App.renderer.info.tris,
            tier: App.tier,
            fxCount: App.fx.life.reduce((a, x) => a + (x > 0 ? 1 : 0), 0),
          };
        });
        t.log(`impact-${tag}`, JSON.stringify(onHit));
        t.equal(onHit.state, 'circle', `${tag}: hit enters fumble orbit`);
        t.expect(!!onHit.lostKey && onHit.collapsed >= 1, `${tag}: lost kit (${onHit.lostKey}) collapsed in crew mesh`);
        t.equal(onHit.flashMag, 0, `${tag}: zero broad white bleaching flash on crew`);
        t.expect(onHit.ringA >= 0.9, `${tag}: gold player ground ring stays crisp`);
        if (!reduced) {
          t.expect((onHit.kinds[0] || 0) > 0 && (onHit.kinds[2] || 0) > 0, `${tag}: impact emits both drop (0) and low-value chip (2) shapes: ${JSON.stringify(onHit.kinds)}`);
        } else {
          t.equal(onHit.fxCount, 0, `${tag}: reduced motion creates zero animated life particles`);
        }
        await t.shot(`w2-b11-impact-${tag}`);

        // Advance through orbit to exact item restoration and verify recovery
        await t.game('step', 90);
        await t.game('act', 'clock', 1600);
        await t.waitFrames(2);
        const restored = await t.page.evaluate(() => {
          const { App } = window.TR_APP, r = App.race, me = r.karts[r.player], v = App.views[r.player];
          return {
            state: me.state,
            allHeld: Object.values(me.items).every(Boolean),
            collapsed: (v.near.userData.cargo || []).filter((n) => !!n.saved).length,
          };
        });
        t.equal(restored.state, 'run', `${tag}: orbit returns cleanly to run`);
        t.expect(restored.allHeld && restored.collapsed === 0, `${tag}: restored item reappears on crew`);
        await t.game('act', 'clock', null);
      };

      // Check PROC.bubble() procedural pickup disc value contrast (dark stepped arc vs bright offset glint)
      const bubbleStats = await t.page.evaluate(() => {
        const img = window.TR_APP.App.fx.bubbleTex?.image;
        if (!img) return null;
        const g = img.getContext('2d'), d = g.getImageData(0, 0, img.width, img.height).data;
        let dark = 0, bright = 0, mid = 0, opaque = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 50) continue;
          opaque++;
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          if (lum < 55) dark++;
          else if (lum > 235) bright++;
          else mid++;
        }
        return { w: img.width, h: img.height, opaque, dark, mid, bright };
      });
      t.log('bubble-contrast', JSON.stringify(bubbleStats));
      t.expect(bubbleStats && bubbleStats.dark >= 300 && bubbleStats.bright >= 60 && bubbleStats.mid >= 500, 'pickup bubble has dark stepped rim/arc, mid interior, and offset white glint in grayscale');

      await runImpact('bathhouse-row', 'engine-six', false, 'sun-e6');
      await runImpact('park-avenue', 'trail-shredders', false, 'dusk-dark');
      await runImpact('bathhouse-row', 'trail-shredders', true, 'reduced-dark');
    },
  },
  {
    name: 'W2-S1-04 fx-sun-dusk-cue-read: loaded-rim spill, Warm/Hot steam & notched charge arc, course-matched FX lighting, and solo charge arc',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

      // 1. Reference fixture on Bathhouse Row (sun): seed 42, clock 1400, 125 straight ticks + 5 settle frames, then turning spill + Warm & Hot slide
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);
      await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
      await t.game('step', 125);
      await t.waitFrames(5);

      const sunRow = await t.page.evaluate(() => {
        const u = window.TR_APP.App.fx.points.material.uniforms;
        return { sun: u.uSun.value.toArray().map((x) => +x.toFixed(3)), tint: u.uLightTint.value.toArray().map((x) => +x.toFixed(3)), draws: window.TR_APP.App.renderer.info.draws, tris: window.TR_APP.App.renderer.info.tris, tier: window.TR_APP.App.tier };
      });
      t.log('ref-row-125', JSON.stringify(sunRow));

      // Stage Warm boundary (0.85) + turning spill alongside a pickup
      await t.page.evaluate(() => {
        const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
        me.drift = 1; me.charge = 0.88; me.stage = 1;
        me.water.tr = -0.28; me.water.tf = -0.05; me.water.spillFx = 0.9;
        // Bring one pickup bubble into view near the player for side-by-side silhouette comparison
        if (r.items.bubbles[0]) {
          const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;
          r.items.bubbles[0].on = true;
          r.items.bubbles[0].x = me.x + fx * 6 + rx * 2.4;
          r.items.bubbles[0].z = me.z + fz * 6 + rz * 2.4;
          r.items.bubbles[0].y = me.y + 1.1;
          const p = App.fx.pickupMesh.geometry.getAttribute('iPos');
          p.setXYZ(0, r.items.bubbles[0].x, r.items.bubbles[0].y - 0.8, r.items.bubbles[0].z);
          p.needsUpdate = true;
        }
      });
      await t.game('act', 'clock', 1440);
      await t.waitFrames(2);
      const warmState = await t.page.evaluate(() => {
        const { App } = window.TR_APP, v = App.views[App.race.player], cu = v.charge.material.uniforms;
        const kinds = {};
        for (let i = 0; i < App.fx.ps.length; i++) if (App.fx.ps[i] > 0) { const k = Math.round(App.fx.pKind[i]); kinds[k] = (kinds[k] || 0) + 1; }
        return {
          chargeVis: v.charge.visible,
          uWarm: +cu.uWarm.value.toFixed(4),
          uStage: cu.uStage.value,
          uFill: +cu.uFill.value.toFixed(3),
          kinds,
          draws: App.renderer.info.draws,
          tris: App.renderer.info.tris,
          tier: App.tier,
        };
      });
      t.log('cue-row-warm', JSON.stringify(warmState));
      t.expect(warmState.chargeVis && warmState.uStage === 1 && Math.abs(warmState.uWarm - 0.85 / 1.9) < 1e-3, 'Warm threshold marked at authoritative 0.85/1.9');
      t.expect((warmState.kinds[0] || 0) > 0 && (warmState.kinds[1] || 0) > 0, 'overlapping spill drop (0) and Warm steam (1) both present in single fx-points draw');
      await t.shot('w2-b11-cue-row-warm');

      // Stage Hot boundary (1.9)
      await t.page.evaluate(() => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player];
        me.drift = 1; me.charge = 1.92; me.stage = 2;
        me.water.tr = -0.28; me.water.spillFx = 0.85;
      });
      await t.game('act', 'clock', 1480);
      await t.waitFrames(2);
      const hotState = await t.page.evaluate(() => {
        const { App } = window.TR_APP, v = App.views[App.race.player], cu = v.charge.material.uniforms;
        return { chargeVis: v.charge.visible, uStage: cu.uStage.value, uFill: +cu.uFill.value.toFixed(3), draws: App.renderer.info.draws, tris: App.renderer.info.tris, tier: App.tier };
      });
      t.log('cue-row-hot', JSON.stringify(hotState));
      t.expect(hotState.chargeVis && hotState.uStage === 2 && hotState.uFill >= 0.99, 'Hot threshold reaches stage 2 at authoritative 1.9');
      const maxD = hotState.tier === 'low' ? 120 : 200, maxT = hotState.tier === 'low' ? 120000 : 450000;
      t.expect(hotState.draws <= maxD && hotState.tris <= maxT, `overlapping FX + charge arc within ${hotState.tier} cap (${hotState.draws}/${maxD} draws, ${hotState.tris}/${maxT} tris)`);
      await t.shot('w2-b11-cue-row-hot');

      // Release clears charge arc immediately
      await t.page.evaluate(() => { const me = window.TR_APP.App.race.karts[window.TR_APP.App.race.player]; me.drift = 0; me.charge = 0; me.stage = 0; });
      await t.game('act', 'clock', 1510);
      await t.waitFrames(2);
      t.equal(await t.page.evaluate(() => window.TR_APP.App.views[window.TR_APP.App.race.player].charge.visible), false, 'charge arc clears immediately on release');

      // 2. Park Avenue dusk (dark crew) + verify course lighting tint/sun updates on fx-points shader + Reduced Motion static read
      await t.game('newGame', { track: 'park-avenue', team: 'trail-shredders', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);
      await t.game('act', 'input', { push: 1, steer: 0, brake: false, hop: false, item: false });
      await t.game('step', 60);
      await t.game('act', 'input', null);
      await t.page.evaluate(() => {
        const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
        me.drift = 1; me.charge = 1.92; me.stage = 2;
        me.water.tr = 0.28; me.water.spillFx = 0.9;
        if (r.items.bubbles[0]) {
          const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;
          r.items.bubbles[0].on = true;
          r.items.bubbles[0].x = me.x + fx * 7 + rx * 2.2;
          r.items.bubbles[0].z = me.z + fz * 7 + rz * 2.2;
          r.items.bubbles[0].y = me.y + 1.1;
          const p = App.fx.pickupMesh.geometry.getAttribute('iPos');
          p.setXYZ(0, r.items.bubbles[0].x, r.items.bubbles[0].y - 0.8, r.items.bubbles[0].z);
          p.needsUpdate = true;
        }
      });
      await t.game('act', 'clock', 1440);
      await t.waitFrames(2);
      const duskPark = await t.page.evaluate(() => {
        const u = window.TR_APP.App.fx.points.material.uniforms;
        return { sun: u.uSun.value.toArray().map((x) => +x.toFixed(3)), tint: u.uLightTint.value.toArray().map((x) => +x.toFixed(3)), draws: window.TR_APP.App.renderer.info.draws, tris: window.TR_APP.App.renderer.info.tris, tier: window.TR_APP.App.tier };
      });
      t.log('cue-park-dusk', JSON.stringify(duskPark));
      t.expect(JSON.stringify(duskPark.sun) !== JSON.stringify(sunRow.sun) || JSON.stringify(duskPark.tint) !== JSON.stringify(sunRow.tint), 'fx-points lighting matches course sun/tint between Bathhouse sun and Park Ave dusk');
      await t.shot('w2-b11-cue-park-dusk');

      // Muted Reduced Motion static spill + steam silhouette read
      await t.page.evaluate(() => {
        const a = window.TR_APP.App;
        a.reducedMotion = true; document.body.classList.add('reduced-motion');
        a.fx.clear();
        const me = a.race.karts[a.race.player];
        me.drift = 1; me.charge = 1.92; me.stage = 2; me.water.spillFx = 0.85;
      });
      await t.game('act', 'clock', 1460);
      await t.waitFrames(2);
      const redCheck = await t.page.evaluate(() => {
        const a = window.TR_APP.App, kinds = {};
        for (let i = 0; i < a.fx.ps.length; i++) if (a.fx.ps[i] > 0) { const k = Math.round(a.fx.pKind[i]); kinds[k] = (kinds[k] || 0) + 1; }
        return { kinds, fxCount: a.fx.life.reduce((s, x) => s + (x > 0 ? 1 : 0), 0), chargeVis: a.views[a.race.player].charge.visible };
      });
      t.log('cue-reduced', JSON.stringify(redCheck));
      t.expect(redCheck.fxCount === 0 && (redCheck.kinds[0] || 0) >= 2 && (redCheck.kinds[1] || 0) >= 2 && redCheck.chargeVis, 'Reduced Motion retains static drop+steam shapes and charge arc with fxCount=0');
      await t.shot('w2-b11-cue-reduced');

      // 3. Solo Time Trial dedicated charge arc without pack marker assembly (CD-WF4-15)
      await t.page.evaluate(() => { window.TR_APP.App.reducedMotion = false; document.body.classList.remove('reduced-motion'); });
      await t.game('newGame', { mode: 'timetrial', track: 'sunset-ridge', team: 'engine-six', classId: 'scald', seed: 42, count: 1, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.page.evaluate(() => { const me = window.TR_APP.App.race.karts[window.TR_APP.App.race.player]; me.drift = 1; me.charge = 1.0; me.stage = 1; });
      await t.game('act', 'clock', 1420);
      await t.waitFrames(2);
      const solo = await t.page.evaluate(() => {
        const v = window.TR_APP.App.views[window.TR_APP.App.race.player];
        return { hasMarker: !!v.marker, ringA: v.shadow.material.uniforms.uRingA.value, hasCharge: !!v.charge, chargeVis: !!v.charge?.visible };
      });
      t.log('solo-charge', JSON.stringify(solo));
      t.expect(!solo.hasMarker && solo.ringA === 0 && solo.hasCharge && solo.chargeVis, 'solo Time Trial gets dedicated charge arc without pack marker or gold ring');
      await t.game('act', 'clock', null);
    },
  },
];
