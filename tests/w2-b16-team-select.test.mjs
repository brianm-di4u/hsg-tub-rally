// W2-B16 (W1-S5-01): Browser verification of Team Select common-class full-tub stat bars,
// visible & accessible comparison basis (including fixed Scald for Time Trial after Splash/Boil),
// conditional Traditional shove copy, K-04 stud clearance (including 320x568), and Row / Water Fight class persistence.
export const tests = [
  {
    name: 'W1-S5-01 team-select-basis-and-order: bars match physics across Splash/Boil/Time Trial, basis visible & accessible, conditional shove blurb, K-04 clearance',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      // Unlock all classes & teams to inspect all 12 teams after Splash and Boil
      await t.game('setState', {
        settings: { sound: false, tips: 'off', seenIntro: true },
        unlocked: { classes: ['splash', 'soak', 'scald', 'boil'], teams: ['gator-gang', 'silks-stirrups', 'flamingo-flock', 'tub-ninjas'] },
      });

      const readCard = async (teamId) => {
        await t.game('act', 'menu', 'team', { id: teamId });
        await t.waitFrames(3);
        return t.page.evaluate(() => {
          const info = document.querySelector('.panel.teams .team-info');
          const basisEl = info.querySelector('.stat-basis');
          const statsEl = info.querySelector('.stats');
          const noteEl = info.querySelector('.stat-note');
          const bars = [...info.querySelectorAll('.stat')].map((el) => ({
            label: el.getAttribute('aria-label'),
            title: el.getAttribute('title'),
            pct: parseInt((el.querySelector('b').style.width || '0').replace('%', ''), 10),
          }));
          const btn = document.querySelector('.panel.teams > .menu.row .mbtn');
          const panel = document.querySelector('.panel.teams');
          panel.scrollTop = panel.scrollHeight;
          const last = [...info.querySelectorAll('p, h3, .stat-note, .stat-basis')].reduce((m, e) => Math.max(m, e.getBoundingClientRect().bottom), 0);
          const stud = parseFloat(getComputedStyle(btn, '::before').height) || 0;
          return {
            title: info.querySelector('h3')?.textContent?.trim(),
            text: info.textContent,
            basis: basisEl?.textContent?.trim() || '',
            groupAria: statsEl?.getAttribute('aria-label') || '',
            note: noteEl?.textContent?.trim() || '',
            bars,
            flowClass: window.TR_APP.App.flow?.classId || '',
            flowMode: window.TR_APP.App.flow?.mode || '',
            gapPx: Math.round((btn.getBoundingClientRect().top - stud - last) * 10) / 10,
          };
        });
      };

      // 1. After saving Splash -> Quick Race Team Select
      await t.page.evaluate(() => { window.TR_APP.App.save.lastClass = 'splash'; });
      await t.game('act', 'menu', 'quick');
      await t.waitFrames(3);
      const e6Splash = await readCard('engine-six');
      await t.shot('w2-b16-team-e6');
      const srSplash = await readCard('steam-rangers');
      const tsSplash = await readCard('trail-shredders');
      await t.shot('w2-b16-team-trail');

      t.log('splash-cards', JSON.stringify({ e6: e6Splash.bars, sr: srSplash.bars, ts: tsSplash.bars, basis: e6Splash.basis, gap: e6Splash.gapPx }));
      t.expect(/resists shoves when loaded/i.test(e6Splash.text) && !/wins every shove/i.test(e6Splash.text), 'Traditional blurb qualifies shove resistance on loaded mass');
      t.equal(e6Splash.note, 'Water: a bigger tub holds more, but is heavier and slower to get going.', 'Water caption stays verbatim');
      t.expect(/Full-tub stats/i.test(e6Splash.basis) && /within speed class/i.test(e6Splash.basis), 'visible comparison basis stated clearly');
      t.expect(/Full-tub comparison/i.test(e6Splash.groupAria) && /full water weight/i.test(e6Splash.groupAria), 'accessible group label explains full-tub weight basis');
      // Division order: Top Trad > Stock > Mod; Push Mod > Stock > Trad; Handling Mod > Stock > Trad
      t.expect(e6Splash.bars[0].pct > srSplash.bars[0].pct && srSplash.bars[0].pct > tsSplash.bars[0].pct, 'Top speed bar: Trad > Stock > Mod');
      t.expect(tsSplash.bars[1].pct > srSplash.bars[1].pct && srSplash.bars[1].pct > e6Splash.bars[1].pct, 'Push bar: Mod > Stock > Trad');
      t.expect(tsSplash.bars[2].pct > srSplash.bars[2].pct && srSplash.bars[2].pct > e6Splash.bars[2].pct, 'Handling bar: Mod > Stock > Trad');

      // 2. After saving Boil -> bars stay identical (class-invariant) & unclipped across heavy and light crews
      await t.game('scene', 'title');
      await t.waitFrames(2);
      await t.page.evaluate(() => { window.TR_APP.App.save.lastClass = 'boil'; });
      await t.game('act', 'menu', 'quick');
      await t.waitFrames(3);
      const e6Boil = await readCard('engine-six');
      const tsBoil = await readCard('trail-shredders');
      t.equal(JSON.stringify(e6Boil.bars), JSON.stringify(e6Splash.bars), 'Engine Six bars remain identical after saving Boil');
      t.equal(JSON.stringify(tsBoil.bars), JSON.stringify(tsSplash.bars), 'Trail Shredders bars remain identical after saving Boil');

      // 3. Time Trial after saving Splash and Boil -> fixed Scald basis stated & flow.classId === 'scald'
      for (const prevCls of ['splash', 'boil']) {
        await t.game('scene', 'title');
        await t.waitFrames(2);
        await t.page.evaluate((c) => { window.TR_APP.App.save.lastClass = c; }, prevCls);
        await t.game('act', 'menu', 'timetrial');
        await t.waitFrames(3);
        const ttCard = await readCard('engine-six');
        t.equal(ttCard.flowClass, 'scald', `Time Trial after ${prevCls} binds flow.classId to scald`);
        t.expect(/Scald/i.test(ttCard.basis) && /Time Trial/i.test(ttCard.basis), `Time Trial after ${prevCls} states fixed Scald basis`);
        t.equal(JSON.stringify(ttCard.bars), JSON.stringify(e6Splash.bars), `Time Trial after ${prevCls} preserves identical relative bars`);
        if (prevCls === 'boil') await t.shot('w2-b16-team-trial');
      }

      // 4. Layout & K-04 stud clearance on narrow 320x568 phone (and standard viewport)
      if (t.viewport === 'mobile') {
        for (const [w, h] of [[320, 568], [360, 640], [390, 844], [667, 375], [844, 390]]) {
          await t.page.setViewportSize({ width: w, height: h });
          await t.waitFrames(3);
          const c = await readCard('engine-six');
          t.log(`k04-${w}x${h}`, JSON.stringify({ gapPx: c.gapPx }));
          t.expect(c.gapPx >= 8, `${w}x${h}: team info clears button studs by >= 8 px (got ${c.gapPx})`);
          if (w === 320) await t.shot('w2-b16-team-320');
        }
        await t.page.setViewportSize({ width: 390, height: 844 });
      } else {
        t.expect(e6Splash.gapPx >= 8, `desktop: team info clears button studs by >= 8 px (got ${e6Splash.gapPx})`);
      }

      // 5. Row & Water Fight choose unlocked Water Temperature, keep locked locked, and persist across Back & restart
      await t.game('scene', 'title');
      await t.waitFrames(2);
      await t.game('setState', {
        unlocked: { classes: ['splash', 'soak'], teams: [] },
      });
      await t.page.evaluate(() => { window.TR_APP.App.save.lastClass = 'soak'; });
      for (const mode of ['row', 'battle']) {
        await t.game('scene', 'title');
        await t.waitFrames(2);
        await t.game('act', 'menu', mode);
        await t.waitFrames(3);
        await t.game('act', 'menu', 'teamOk');
        await t.waitFrames(3);
        const clsScreen = await t.page.evaluate(() => ({
          screen: window.TR_APP.App.screens.cur,
          lockedScald: document.querySelector('[data-id="scald"]')?.getAttribute('data-act'),
          lockedBoil: document.querySelector('[data-id="boil"]')?.getAttribute('data-act'),
        }));
        t.equal(clsScreen.screen, 'classes', `${mode}: routes through Water Temperature screen`);
        t.equal(clsScreen.lockedScald, 'locked', `${mode}: locked Scald stays locked`);
        t.equal(clsScreen.lockedBoil, 'locked', `${mode}: locked Boil stays locked`);
        // Choose Splash, back up, confirm Splash persists into launch & restart
        await t.game('act', 'menu', 'cls', { id: 'splash' });
        await t.waitFrames(4);
        if (mode === 'row') {
          await t.game('act', 'menu', 'rowStart');
        }
        await t.waitIdle(12000);
        const launched = await t.page.evaluate(() => ({
          mode: window.TR_APP.App.raceOpts?.mode,
          classId: window.TR_APP.App.race?.classId,
          savedLast: window.TR_APP.App.save.lastClass,
        }));
        t.equal(launched.classId, 'splash', `${mode}: chosen Splash class reaches live session`);
        t.equal(launched.savedLast, 'splash', `${mode}: chosen class saved`);
        // Restart keeps Splash
        await t.game('act', 'menu', 'restart');
        await t.waitIdle(12000);
        const restarted = await t.page.evaluate(() => window.TR_APP.App.race?.classId);
        t.equal(restarted, 'splash', `${mode}: restart preserves chosen Splash class`);
      }
    },
  },
];
