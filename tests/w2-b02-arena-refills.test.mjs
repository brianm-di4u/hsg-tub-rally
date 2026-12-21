// W2-B02 (W1-S3-04) browser tests: Hill Wheatley marked fountain approaches, traversal/rearm/pause,
// arena survival HUD & minimap vs circuit cues, and Bridge Street / Goat Rock / Mirror boundaries.

export const tests = [
  {
    name: 'W1-S3-04 Water Fight: marked fountain approaches, CW/CCW pass, no parking/dry gain, live HUD gap, Pause & minimap',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      const mobile = t.viewport === 'mobile';
      if (mobile) await t.page.setViewportSize({ width: 320, height: 568 });
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', team: 'engine-six', classId: 'soak', seed: 7, paused: true });

      // Start live race with drivers muted so we control exact path without combat noise
      await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
        r.drivers.fill(null);
        r.phase = 'race';
        r.time = 10;
        me.water.gal = 14;
        for (const k of r.karts) if (k !== me) k.water.gal = 18;
        // Position player looking straight into Approach 1 (east approach) along the inner lane
        const z1 = tr.zones.find((z) => z.type === 'refill');
        const s0 = z1.s0 - 4, c = tr.at(s0), p = tr.point(s0, -10.5);
        Object.assign(me, { x: p.x, y: p.y, z: p.z, s: s0, d: -10.5, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0 });
        __game.act('input', { push: 0, steer: 0 });
        __game.step(1);
      });
      await t.waitFrames(3);
      const init = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, tr = a.track;
        const worldNames = a.world ? a.world.children.map((m) => m.name) : [];
        const mapCtx = document.querySelector('.hud-map').getContext('2d');
        const mapData = mapCtx.getImageData(0, 0, 150, 150).data;
        let cyanPx = 0, redStartPx = 0;
        for (let i = 0; i < mapData.length; i += 4) {
          const R = mapData[i], G = mapData[i + 1], B = mapData[i + 2], A = mapData[i + 3];
          if (A > 180 && R < 110 && G > 190 && B > 220) cyanPx++;
          if (A > 180 && R > 180 && G < 70 && B < 70) redStartPx++;
        }
        return {
          refills: tr.zones.filter((z) => z.type === 'refill').length,
          bubbles: r.items.bubbles.length,
          tickets: r.items.tickets.length,
          judges: r.items.judges.length,
          fxStatic: !!a.fx.static,
          hasWetMesh: worldNames.some((n) => n.startsWith('ford#')),
          hasPaintMesh: worldNames.some((n) => n.startsWith('paint#')),
          hasPropsMesh: worldNames.some((n) => n.startsWith('props#')),
          draws: a.world?.userData?.draws || 0,
          cyanPx,
          redStartPx,
          gapText: document.querySelector('.hud-par')?.textContent || '',
          gapHidden: document.querySelector('.hud-par')?.hidden,
          pipsHidden: getComputedStyle(document.querySelector('.hud-pips')).display === 'none',
          tkHidden: getComputedStyle(document.querySelector('.hud-item .tickets')).display === 'none',
          waterAria: document.querySelector('.hud-water')?.getAttribute('aria-label') || '',
        };
      });
      t.log('init', JSON.stringify(init));
      t.expect(init.refills === 2, 'two separated plaza fountain approaches');
      t.expect(init.bubbles === 12 && init.tickets === 0 && init.judges === 0 && !init.fxStatic, 'bubbles only, no race tickets/judges/flags');
      t.expect(init.hasWetMesh && init.hasPaintMesh && init.hasPropsMesh, 'wet paving, scalloped borders, and spouts built in world');
      t.expect(init.cyanPx > 30 && init.redStartPx === 0, `arena minimap shows fountain arcs (${init.cyanPx} cyan px) and no red race start (${init.redStartPx})`);
      t.expect(!init.gapHidden && /−4\.0 GAL/.test(init.gapText), `live water gap badge shown: ${init.gapText}`);
      t.expect(init.pipsHidden && init.tkHidden && /14 GAL/.test(init.waterAria), 'race pips & tickets hidden, water shown');
      await t.shot('w2-b02-arena-approach');

      // 1. Park inside Approach 1 and on dry inner paving -> 0 gain; then drive CW through Approach 1 -> +2.5 gal
      const pass1Sim = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
        const [z1, z2] = tr.zones.filter((z) => z.type === 'refill');
        const place = (s, d, dir = 1) => {
          const sw = tr.wrapS(s), c = tr.at(sw), p = tr.point(sw, d);
          Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sw, d, yaw: Math.atan2(c.tx * dir, c.tz * dir), vf: 0, vl: 0 });
        };
        // Park inside z1 for 60 ticks
        for (let i = 0; i < 60; i++) { place(20, -11, 1); __game.step(1); }
        const parkedRefill = me.water.bySource.refill;
        // Park on dry inner arc (s=45) for 60 ticks
        for (let i = 0; i < 60; i++) { place(45, -11, 1); __game.step(1); }
        const dryRefill = me.water.bySource.refill;
        // CW pass across z1
        for (let i = 0; i < 60; i++) { place(z1.s0 + 1 + i * 0.12, -11, 1); __game.step(1); }
        const afterCW = me.water.bySource.refill;
        // Stop inside z1 after payout -> no extra gain
        for (let i = 0; i < 60; i++) { place(z1.s1 - 1, -11, 1); __game.step(1); }
        const afterStop = me.water.bySource.refill;
        return { parkedRefill, dryRefill, afterCW, afterStop, gal: me.water.gal, z2s0: z2.s0, z2s1: z2.s1 };
      });
      await t.waitFrames(3);
      const pass1Hud = await t.page.evaluate(() => ({
        callText: document.querySelector('.hud-call')?.textContent || '',
        gapAfter: document.querySelector('.hud-par')?.textContent || '',
      }));
      const pass1 = { ...pass1Sim, ...pass1Hud };
      t.log('pass1', JSON.stringify(pass1));
      t.expect(pass1.parkedRefill === 0 && pass1.dryRefill === 0, 'parking and dry arc give zero fountain water');
      t.expect(Math.abs(pass1.afterCW - 2.5) < 1e-5 && pass1.afterStop === pass1.afterCW, 'CW traversal pays 2.5 gal once and stops');
      t.expect(/Fountain \+2\.5 gal/.test(pass1.callText) && /−1\.5 GAL/.test(pass1.gapAfter), `callout & live gap updated: ${pass1.callText} | ${pass1.gapAfter}`);
      await t.shot('w2-b02-arena-refilled');

      // 2. Pause mid-match -> verify survival rules and zero clean/10-gal language, then resume
      if (mobile) await t.page.locator('#t-pause').tap();
      else await t.page.keyboard.press('Escape');
      const pausePanel = t.page.locator('.panel.pause');
      await pausePanel.waitFor();
      const pauseText = await pausePanel.innerText();
      t.log('pause', pauseText);
      t.expect(/0\.2 gal/i.test(pauseText) && /8 left/i.test(pauseText) && /150 seconds/i.test(pauseText) && !/10 gallons/i.test(pauseText), 'Pause shows survival stakes without 10-gal Clean rule');
      await t.shot('w2-b02-arena-pause');
      if (mobile) await pausePanel.locator('[data-act=resume]').tap();
      else await pausePanel.locator('[data-act=resume]').press('Enter');
      await t.page.waitForFunction(() => !document.querySelector('.panel.pause'));

      // 3. Move through dry gap and make CCW pass across Approach 2, plus check outer crowd trickle
      const pass2Sim = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
        const [z1, z2] = tr.zones.filter((z) => z.type === 'refill');
        const place = (s, d, dir = 1) => {
          const sw = tr.wrapS(s), c = tr.at(sw), p = tr.point(sw, d);
          Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sw, d, yaw: Math.atan2(c.tx * dir, c.tz * dir), vf: 0, vl: 0 });
        };
        // Drive along dry gap s = 31..55 at d = -11
        for (let s = z1.s1 + 1; s < z2.s0 - 1; s += 0.25) { place(s, -11, 1); __game.step(1); }
        const afterDryGap = me.water.bySource.refill;
        // CCW pass through Approach 2 -> earns second +2.5 gal
        for (let i = 0; i < 60; i++) { place(z2.s1 - 1 - i * 0.12, -11, -1); __game.step(1); }
        const afterCCW = me.water.bySource.refill;
        // Outer crowd trickle (d = 11)
        for (let i = 0; i < 60; i++) { place(45, 11, 1); __game.step(1); }
        const crowd = me.water.bySource.crowd;
        // Position on dry arc (s=42) for visual inspection
        place(42, -10.5, 1);
        __game.step(1);
        return { afterDryGap, afterCCW, crowd, place: me.place, gal: me.water.gal };
      });
      await t.waitFrames(3);
      const pass2Hud = await t.page.evaluate(() => ({
        gapLead: document.querySelector('.hud-par')?.textContent || '',
      }));
      const pass2 = { ...pass2Sim, ...pass2Hud };
      t.log('pass2', JSON.stringify(pass2));
      t.expect(Math.abs(pass2.afterDryGap - 2.5) < 1e-5, 'dry gap grants zero fountain water');
      t.expect(Math.abs(pass2.afterCCW - 5.0) < 1e-5, 'rearmed CCW pass through Approach 2 grants +2.5 gal');
      t.expect(Math.abs(pass2.crowd - 0.08) < 1e-5, 'outer crowd grants separate 0.08 gal/s trickle');
      t.expect(pass2.place === 1 && /^\+1\./.test(pass2.gapLead), `player takes lead with live positive gap: ${pass2.gapLead}`);
      await t.shot('w2-b02-arena-dry-gap');

      // Check zero HUD overlap on mobile 320x568
      if (mobile) {
        const boxes = await t.page.evaluate(() => {
          const box = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
          return { tl: box('.hud-tl'), tr: box('.hud-tr'), item: box('.hud-item'), bl: box('.hud-bl'), map: box('.hud-map'), pause: box('#t-pause'), par: box('.hud-par') };
        });
        t.log('mobile-boxes', JSON.stringify(boxes));
        t.expect(boxes.tr.b <= 568 * 0.28 + 1 && boxes.bl.b <= 568 * 0.28 + 1, 'mobile HUD stays above 28% road corridor');
        t.expect(boxes.par.b <= boxes.tr.b + 1 && boxes.par.r <= boxes.tr.r + 1, 'live water gap fits inside top-right place tile');
      }

      // Check Help text reflects marked wet fountain approaches
      await t.game('scene', 'help');
      await t.waitFrames(3);
      const helpTxt = await t.page.locator('.panel.help').innerText();
      t.expect(/marked wet fountain approach/i.test(helpTxt) && /leave the zone to rearm/i.test(helpTxt), 'Help describes marked wet approaches and rearming');
    },
  },
  {
    name: 'W1-S3-04 / s3-wet: Circuit tickets/judges/10-gal line stay intact and Bridge seam & Goat Rock ford hold in Mirror',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });

      // 1. Normal circuit race (Bathhouse Row) retains tickets, judge lane, pips, and 10-gal line
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', laps: 1, seed: 7, paused: true });
      const circuit = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race;
        r.phase = 'race'; r.time = 5;
        __game.step(1);
        return {
          tickets: r.items.tickets.length,
          judges: r.items.judges.length,
          pipsShown: getComputedStyle(document.querySelector('.hud-pips')).display !== 'none',
          tkShown: getComputedStyle(document.querySelector('.hud-item .tickets')).display !== 'none',
          parHidden: document.querySelector('.hud-par').hidden,
        };
      });
      t.log('circuit', JSON.stringify(circuit));
      t.expect(circuit.tickets === 9 && circuit.judges === 1 && circuit.pipsShown && circuit.tkShown && circuit.parHidden, 'normal circuit preserves tickets, judge lane, pips, and hides par/gap');

      // 2. Bridge Street wrapped refill pays on both sides of s=0 in both normal and Mirror mode
      for (const mirror of [false, true]) {
        await t.game('newGame', { mode: 'quick', track: 'bridge-street', team: 'engine-six', classId: 'soak', laps: 1, seed: 3, mirror, paused: true });
        const seam = await t.page.evaluate(() => {
          const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
          r.drivers.fill(null); r.phase = 'race'; r.time = 5;
          const sample = (s, d) => {
            me.water.gal = 10; me.water.bySource.refill = 0; me.water.bySource.crowd = 0;
            const sw = tr.wrapS(s), c = tr.at(sw), p = tr.point(sw, d);
            for (let i = 0; i < 60; i++) {
              Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sw, d, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0 });
              __game.step(1);
            }
            return { refill: +me.water.bySource.refill.toFixed(2), crowd: +me.water.bySource.crowd.toFixed(2) };
          };
          return { mirror: a.mirror, beforeZero: sample(tr.length - 10, -6), afterZero: sample(10, -6), outside: sample(10, 4) };
        });
        t.log('bridge-seam', JSON.stringify(seam));
        t.expect(seam.mirror === mirror, `mirror=${mirror}`);
        t.expect(seam.beforeZero.refill >= 8.9 && seam.afterZero.refill >= 8.9 && seam.outside.refill === 0, `Bridge seam pays both sides (mirror=${mirror})`);
      }

      // 3. Goat Rock ford pays inside wet sheet and misses outside wet edge (wr + 2.5)
      await t.game('newGame', { mode: 'quick', track: 'goat-rock-gulpha', team: 'engine-six', classId: 'soak', laps: 1, seed: 3, mirror: true, paused: true });
      const ford = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
        r.drivers.fill(null); r.phase = 'race'; r.time = 5;
        const fd = tr.zones.find((z) => z.type === 'ford');
        const sMid = (fd.s0 + fd.s1) / 2, c = tr.at(sMid);
        const sample = (d) => {
          me.water.gal = 10; me.water.bySource.ford = 0;
          const p = tr.point(sMid, d);
          for (let i = 0; i < 60; i++) {
            Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sMid, d, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0 });
            __game.step(1);
          }
          return +me.water.bySource.ford.toFixed(2);
        };
        return { inside: sample(c.wr + 1.2), dryBank: sample(c.wr + 2.5) };
      });
      t.log('goat-ford', JSON.stringify(ford));
      t.expect(ford.inside >= 8.9 && ford.dryBank === 0, `Goat Rock ford pays inside (${ford.inside}) and misses on dry bank (${ford.dryBank})`);
    },
  },
];
