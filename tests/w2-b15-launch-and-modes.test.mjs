// W2-B15 (W1-S1-01 & W1-S1-02): Phase-aware launch cues, mode-aware tips, KeyT remap,
// unseen tip survival, recovery handoff, and all-mode Setup/HUD/Pause/Help/Results/Standings promises.
const KEY = 'hsg-tub-rally-v1';

async function reloadReady(t) {
  await t.page.reload({ waitUntil: 'domcontentloaded' });
  await t.page.waitForFunction(() => window.TR_APP?.App?.ready === true, null, { timeout: 15000 });
  await t.waitIdle(10000);
  await t.waitFrames(3);
}

function baseSave(extra = {}) {
  return {
    v: 1,
    settings: {
      sound: false, music: false, ambience: false, volume: 0.6, musicVol: 1,
      res: 'native', quality: 'auto', autoPush: false, steerAssist: false,
      reducedMotion: false, hudScale: 1, keys: null, mirror: false, lefty: false,
      seenIntro: false, seenTips: [], raceLaps: 3, raceItems: true, raceRivals: 7, vibration: false,
      ...(extra.settings || {}),
    },
    unlocked: {
      teams: [], cups: ['bathhouse'], classes: ['splash', 'soak', 'scald'], mirror: false, rec: 2,
      ...(extra.unlocked || {}),
    },
    best: {}, bests: {}, trial: {}, ghosts: {}, cups: {}, cupReceipts: {},
    daily: {}, dailyStreak: { n: 0, last: '' },
    stats: { races: 0, wins: 0, gallonsSpilled: 0, bestStreak: 0 },
    lastTeam: 'engine-six', lastClass: 'soak',
  };
}

export const tests = [
  {
    name: 'W2-B15 W1-S1-01: READY/SET/0.45s launch cues, KeyT drive binding, Time Trial clock goal, unseen item tip, recovery handoff, and Help verbs',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const mobile = t.viewport === 'mobile';
      if (mobile) await t.page.setViewportSize({ width: 320, height: 568 });

      // Fresh save: desktop binds Push to KeyT (proving T drives without dismissing tips), mobile uses default Auto-push
      const sv0 = baseSave({
        settings: {
          autoPush: mobile,
          keys: mobile ? null : { push: ['KeyT'], hop: ['KeyZ'], item: ['KeyQ'] },
          seenIntro: false,
          seenTips: [],
        },
      });
      await t.page.evaluate(([k, v]) => { localStorage.clear(); localStorage.setItem(k, v); }, [KEY, JSON.stringify(sv0)]);
      await reloadReady(t);

      // 1) Start solo Time Trial first -> launch cues + clock goal
      await t.game('newGame', { mode: 'timetrial', track: 'bathhouse-row', team: 'engine-six', classId: 'scald', count: 1, laps: 3, seed: 7, paused: true });
      await t.waitIdle(12000);

      // READY (-2.87 s)
      await t.game('step', 20);
      await t.waitFrames(2);
      const readyTip = await t.page.evaluate(() => ({
        text: document.querySelector('.hud-tip:not([hidden]) span')?.textContent || '',
        skip: document.querySelector('.hud-tip:not([hidden]) button')?.textContent || '',
      }));
      if (mobile) {
        t.expect(/Wait for SCRUB! Auto-push starts on go/i.test(readyTip.text), 'mobile READY cue waits for SCRUB!: ' + readyTip.text);
      } else {
        t.expect(/Wait for SET, then hold T just before SCRUB!/i.test(readyTip.text), 'desktop READY names bound KeyT: ' + readyTip.text);
        t.equal(readyTip.skip, 'Skip tips', 'Skip label drops (T) when T is bound to driving');
      }

      // SET (-1.87 s): desktop warns to wait for final 0.45 s (avoiding -1.6 s false start)
      await t.game('step', 60);
      await t.waitFrames(2);
      const setTip = await t.page.evaluate(() => document.querySelector('.hud-tip:not([hidden]) span')?.textContent || '');
      if (mobile) t.expect(/Wait for SCRUB! Auto-push starts on go/i.test(setTip), 'mobile SET still waits for SCRUB!: ' + setTip);
      else t.expect(/^Wait! Hold T in the final 0\.45 s before SCRUB!/i.test(setTip), 'desktop SET warns to wait for 0.45 s window: ' + setTip);

      // Final 0.45 s (-0.37 s): desktop shows explicit Now! cue
      await t.game('step', 90);
      await t.waitFrames(2);
      const nowTip = await t.page.evaluate(() => document.querySelector('.hud-tip:not([hidden]) span')?.textContent || '');
      if (!mobile) t.expect(/^Now! Hold T through SCRUB! for a GREAT START\./i.test(nowTip), 'desktop 0.45 s cue says Now! Hold T: ' + nowTip);
      await t.shot('w2-b15-launch-window');

      // Obey the cue: desktop holds bound KeyT (must NOT skip tips!), mobile stays hands-off for Auto-push
      if (!mobile) await t.page.keyboard.down('KeyT');
      await t.game('step', 28); // crosses SCRUB! into live race
      await t.waitFrames(2);
      const atGo = await t.state();
      const meGo = atGo.race.karts[atGo.race.player];
      if (!mobile) {
        t.equal(meGo.boostKind, 'start', 'holding bound KeyT on Now! earns GREAT START without false start');
        t.equal(atGo.tips.on, true, 'pressing bound KeyT does not skip tips');
        await t.page.keyboard.up('KeyT');
      } else {
        t.equal(meGo.state, 'run', 'Auto-push avoids false start');
        t.expect(meGo.vf > 0.2, 'Auto-push starts at SCRUB! (vf=' + meGo.vf.toFixed(2) + ')');
      }

      // Goal tip in Time Trial targets clock, NOT "finish first"
      await t.game('step', 2);
      await t.waitFrames(2);
      const goalTip = await t.page.evaluate(() => document.querySelector('.hud-tip:not([hidden]) span')?.textContent || '');
      t.expect(/^Goal: beat the clock\./i.test(goalTip), 'Time Trial goal tip targets the clock: ' + goalTip);
      await t.shot('w2-b15-trial-goal-tip');

      // 2) Finish a 1-lap items-off Quick Race -> saves completed tips, preserves unseen item tip across reload
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', count: 8, laps: 1, noItems: true, seed: 7, paused: true });
      await t.waitIdle(12000);
      await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, me = r.karts[r.player];
        __game.step(200); // launch + start
        me.vf = 10;
        __game.step(30); // goal completes
        const p = a.track.point(0.1, 0);
        r.time = 45;
        Object.assign(me, { x: p.x, y: p.y, z: p.z, s: a.track.length - 0.02, lap: 1, lapMax: 1, cpNext: a.track.cps.length });
        __game.step(780); // crosses line and settles field cutoff
      });
      await t.page.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 10000 });
      const afterFinish = await t.page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), KEY);
      t.equal(afterFinish?.settings?.seenIntro, false, 'finish keeps seenIntro=false while unseen tips remain');
      t.expect(afterFinish?.settings?.seenTips?.includes('launch') && afterFinish?.settings?.seenTips?.includes('goal'), 'launch and goal persisted in seenTips: ' + JSON.stringify(afterFinish?.settings?.seenTips));

      // Reload -> enter Quick Race with items -> launch/goal do NOT repeat, jet3 triggers item spacing tip, hit(4) pauses/recovers cleanly
      await reloadReady(t);
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', count: 8, laps: 1, noItems: false, seed: 9, paused: true });
      await t.waitIdle(12000);
      await t.game('step', 20);
      t.equal(await t.page.evaluate(() => !!document.querySelector('.hud-tip:not([hidden])')), false, 'already-seen launch tip does not repeat after reload');

      await t.game('act', 'skipCountdown');
      if (mobile) await t.game('step', 60 * 6); // touch Auto-push note takes its 5 s turn before item tip
      await t.game('setState', { kart: { held: 'jet3', vf: 10 } });
      await t.game('step', 60);
      await t.waitFrames(2);
      const jetTip = await t.page.evaluate(() => document.querySelector('.hud-tip:not([hidden]) span')?.textContent || '');
      t.expect(/space the three bursts/i.test(jetTip), 'unseen item tip appears in Race 2 with jet3 spacing cue: ' + jetTip);

      // Hit -> automatic circle recovery hides tip without burning it, Pause holds it, recovery clears retrieving on exact tick
      await t.game('act', 'hit', 4);
      await t.game('step', 4);
      await t.waitFrames(2);
      const duringCircle = await t.page.evaluate(() => ({
        call: document.querySelector('.hud-call')?.textContent || '',
        tipVis: !!document.querySelector('.hud-tip:not([hidden])'),
        done: window.TR_TEACH?.tipState()?.done || [],
      }));
      t.expect(/Auto circle · retrieving/i.test(duringCircle.call), 'circle shows automatic retrieval notice: ' + duringCircle.call);
      t.equal(duringCircle.tipVis, false, 'tip yields during automatic circle');
      t.equal(duringCircle.done.includes('item'), false, 'interrupted item tip not burned');

      // Step through remaining circle ticks -> exact restoration tick clears notice and activates Protected
      await t.game('step', 86);
      await t.waitFrames(2);
      const afterCircle = await t.page.evaluate(() => ({
        call: document.querySelector('.hud-call')?.textContent || '',
        effects: document.querySelector('.hud-effects')?.textContent || '',
        state: window.TR_APP.App.race.karts[window.TR_APP.App.race.player].state,
      }));
      t.equal(afterCircle.state, 'run', 'control restored after 1.4 s circle');
      t.expect(!/retrieving/i.test(afterCircle.call), 'retrieval notice clears on restoration tick: ' + afterCircle.call);
      t.expect(/Protected/i.test(afterCircle.effects), '1 s protection shown on restoration: ' + afterCircle.effects);

      // Explicit Skip -> persists across reload; Settings Show -> restores tips
      await t.game('step', 2);
      await t.waitFrames(2);
      await t.page.locator('.hud-tip button').click();
      await t.waitFrames(2);
      t.equal(await t.page.evaluate((k) => JSON.parse(localStorage.getItem(k)).settings.seenIntro, KEY), true, 'explicit Skip persists seenIntro=true');
      await t.game('scene', 'settings');
      await t.waitFrames(2);
      await t.page.locator('[data-k="seenIntro"][data-v="false"]').click();
      await t.waitFrames(2);
      const restored = await t.page.evaluate((k) => JSON.parse(localStorage.getItem(k)).settings, KEY);
      t.equal(restored.seenIntro, false, 'Settings Show clears seenIntro');
      t.equal(restored.seenTips, [], 'Settings Show clears seenTips for full replay');

      // 3) Help screen explains brake-to-reverse, rear-drop items vs forward-only, Pause side, and plaza water rates
      await t.game('scene', 'help');
      await t.waitFrames(2);
      await t.page.locator('[data-act="helpAll"]').click();
      await t.waitFrames(2);
      const helpTxt = await t.page.locator('.panel.help').innerText();
      t.expect(/past a stop to reverse/i.test(helpTxt), 'Help distinguishes brake from reverse');
      t.expect(/Bar of Soap.*Bath Bomb/i.test(helpTxt) && /other shots go forward/i.test(helpTxt), 'Help identifies the two rear-drop items vs forward-only shots');
      t.expect(/Pause is above Hop \(right side\)/i.test(helpTxt), 'Help states real Pause side');
      t.expect(/\+2\.5 gal/i.test(helpTxt) && /0\.08 gal\/s/i.test(helpTxt) && /up to 12 gal/i.test(helpTxt) && /35%/i.test(helpTxt), 'Help matches exact Water Fight water-source numbers');
      await t.shot('w2-b15-help-modes');
    },
  },
  {
    name: 'W2-B15 W1-S1-02: all-mode Setup, HUD, Pause, above-the-fold Daily/Trial Results, GP ticket tiebreaker, Row/Badge stops, and Water Fight OUT',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const mobile = t.viewport === 'mobile';
      if (mobile) await t.page.setViewportSize({ width: 320, height: 568 });
      const sv = baseSave({ settings: { seenIntro: true, raceLaps: 1, raceItems: true, raceRivals: 7 } });
      await t.page.evaluate(([k, v]) => { localStorage.clear(); localStorage.setItem(k, v); }, [KEY, JSON.stringify(sv)]);
      await reloadReady(t);

      // 1) Quick Race setup shows crew, class, and custom notice (without .trial-note) and toggles live to Standard
      await t.page.locator('[data-act="quick"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="teamOk"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="cls"][data-id="soak"]').click();
      await t.waitFrames(2);
      const customSetup = await t.page.evaluate(() => ({
        note: document.querySelector('.panel.courses .mode-note')?.textContent || '',
        hasTrialNote: !!document.querySelector('.panel.courses .trial-note'),
      }));
      t.equal(customSetup.hasTrialNote, false, 'Quick Race has no .trial-note');
      t.expect(/Engine Six.*Soak.*Custom setup/i.test(customSetup.note), 'Quick Race setup names crew, class, and custom exclusion: ' + customSetup.note);

      // Toggle back to 3 laps -> note updates in-place to Standard
      const setupToggle = t.page.locator('[data-act="raceSetup"]');
      if (await setupToggle.isVisible() && (await setupToggle.getAttribute('aria-expanded')) !== 'true') {
        await setupToggle.click();
        await t.waitFrames(2);
      }
      await t.page.locator('[data-act="raceOpt"][data-k="raceLaps"][data-v="3"]').click();
      await t.waitFrames(2);
      const stdNote = await t.page.locator('.panel.courses .mode-note').innerText();
      t.expect(/Standard race.*Soak records/i.test(stdNote), 'Standard 3-lap setup updates live to record-eligible note: ' + stdNote);

      // 2) Pause goals across Quick Custom, Time Trial, Daily, Grand Prix, Row (3 stops), Badge (0 stops), Water Fight
      const pauseFor = async (opts) => {
        await t.game('newGame', { seed: 7, paused: true, ...opts });
        await t.waitIdle(12000);
        await t.game('act', 'skipCountdown');
        await t.game('step', 5);
        await t.waitFrames(2);
        const hud = await t.page.evaluate(() => ({
          parText: document.querySelector('.hud-par')?.textContent || '',
          parHidden: !!document.querySelector('.hud-par')?.hidden,
        }));
        if (mobile) await t.page.locator('#t-pause').tap();
        else await t.page.keyboard.press('Escape');
        await t.page.waitForFunction(() => document.body.dataset.screen === 'pause', null, { timeout: 6000 });
        const goal = await t.page.locator('.panel.pause .sub').innerText();
        return { goal, hud };
      };

      const qCustom = await pauseFor({ mode: 'quick', track: 'bathhouse-row', classId: 'soak', laps: 1, noItems: true, count: 8 });
      t.expect(/Quick Race \(Custom\).*items off.*not DQ.*not kept as a local standard record/i.test(qCustom.goal), 'Quick Custom Pause explains rules: ' + qCustom.goal);

      const tt = await pauseFor({ mode: 'timetrial', track: 'bathhouse-row', classId: 'scald', laps: 3, count: 1 });
      t.expect(!tt.hud.parHidden && tt.hud.parText === 'GOLD', 'Time Trial HUD shows GOLD target');
      t.expect(/Time Trial.*Scald.*Lap 1\/3.*Gold.*laps 2–3/i.test(tt.goal), 'Time Trial Pause states Gold & flying laps 2-3: ' + tt.goal);

      const dly = await pauseFor({ mode: 'quick', track: 'bathhouse-row', classId: 'soak', laps: 2, count: 8, daily: '2026-12-22' });
      t.expect(/Daily Race \(2026-12-22\).*Soak.*Lap 1\/2.*place, then time/i.test(dly.goal), 'Daily Pause states date & place-then-time: ' + dly.goal);

      const gp = await pauseFor({ mode: 'gp', track: 'bathhouse-row', classId: 'soak', laps: 3, count: 8 });
      t.expect(/Grand Prix.*Soak.*10 pts.*Clean bonus.*not DQ/i.test(gp.goal), 'GP Pause states points & Clean bonus (not DQ): ' + gp.goal);

      const row = await pauseFor({ mode: 'row', track: 'bathhouse-row', classId: 'soak', heatTeams: ['engine-six', 'velvet-mob'], team: 'engine-six', label: 'Semifinal', round: 'semifinal' });
      t.expect(!row.hud.parHidden && row.hud.parText === 'STOPS 0/3', 'Row HUD shows live STOPS 0/3: ' + row.hud.parText);
      t.expect(/Rules of the Row \(Semifinal\).*3 of 3 judge stops left.*or DQ/i.test(row.goal), 'Row Pause shows remaining stops & DQ: ' + row.goal);
      await t.shot('w2-b15-row-pause');

      const badge = await pauseFor({ mode: 'row', track: 'bathhouse-row', classId: 'soak', heatTeams: ['engine-six', 'bubble-patrol', 'suds-posse'], team: 'engine-six', stops: false, label: 'Battle of the Badge', exhibition: true });
      t.expect(!badge.hud.parHidden && badge.hud.parText === '0 STOPS', 'Badge HUD shows 0 STOPS: ' + badge.hud.parText);
      t.expect(/Battle of the Badge.*No judge stops.*or DQ/i.test(badge.goal), 'Badge Pause states zero stops & DQ: ' + badge.goal);

      const wf = await pauseFor({ mode: 'battle', track: 'hill-wheatley', classId: 'soak', team: 'engine-six' });
      t.expect(/Water Fight.*Survive above 0\.2 gal.*8 left.*150 seconds/i.test(wf.goal) && !/10\+? gal/i.test(wf.goal), 'Water Fight Pause states survival without 10-gal Clean rule: ' + wf.goal);

      // 3) Above-the-fold Daily comparison on .finish (ENGINEERING.md daily-result.png)
      await t.page.evaluate(() => {
        const a = TR_APP.App;
        const rows = ['engine-six', 'lather-linen', 'velvet-mob', 'bubble-patrol', 'trail-shredders', 'out-of-towners', 'steam-rangers', 'suds-posse']
          .map((team, i) => ({ team, place: i + 1, gal: 22, items: 4, human: i === 4, time: 60.123, clean: true, points: 5, eligible: true, bribes: 0 }));
        a.screens.show('results', {
          results: rows, laps: 2, trackName: 'Bathhouse Row', mode: 'quick', custom: false,
          daily: { date: '2026-12-22', time: 60.123, place: 5, local: { place: 3, time: 70.0 }, streak: 4, better: false },
        });
      });
      await t.waitFrames(3);
      const dailyUi = await t.page.evaluate(() => {
        const panel = document.querySelector('.panel.results');
        const fin = panel.querySelector('.finish');
        const sheet = panel.querySelector('.sheet');
        const r = fin.getBoundingClientRect();
        return {
          text: fin.innerText,
          aboveScroll: !sheet.contains(fin) && r.top >= 0 && r.bottom <= innerHeight,
          overflow: fin.scrollWidth > fin.clientWidth + 1,
          hasPts: /pts/i.test(panel.querySelector('thead')?.innerText || ''),
          hasCustom: /custom setup/i.test(panel.innerText),
        };
      });
      t.expect(dailyUi.aboveScroll && !dailyUi.overflow, 'Daily comparison card sits above initial scroll without overflow: ' + JSON.stringify(dailyUi));
      t.expect(/2026-12-22.*best #3 \(1:10\.00\).*place, then time.*4 days streak/is.test(dailyUi.text), 'Daily .finish shows dated comparison & streak above the fold: ' + dailyUi.text);
      t.equal(dailyUi.hasPts, false, 'Daily results omit Pts column');
      t.equal(dailyUi.hasCustom, false, 'Daily results never say custom setup');
      await t.shot('w2-b15-daily-result');

      // 4) Grand Prix ticket tiebreaker (ENGINEERING.md tickets.png: 18 pts tied, 5 vs 3 tickets, plus unreachable lead)
      await t.page.evaluate(() => {
        const a = TR_APP.App;
        const rows = [
          { team: 'velvet-mob', points: 18, clean: 2, human: false, bribes: 5 },
          { team: 'engine-six', points: 18, clean: 2, human: true, bribes: 3 },
          { team: 'trail-shredders', points: 12, clean: 1, human: false, bribes: 2 },
          { team: 'lather-linen', points: 10, clean: 1, human: false, bribes: 1 },
        ];
        a.screens.show('standings', { rows, round: 2, rounds: 4, cupName: 'Bathhouse Cup', final: false, unsaved: false });
      });
      await t.waitFrames(3);
      const tieTxt = await t.page.locator('.panel.standings').innerText();
      t.expect(!/[−-]0\b/.test(tieTxt) && /\bTie\b/.test(tieTxt), 'Standings shows Tie instead of -0: ' + tieTxt);
      t.expect(/Tied on points\. The Velvet Mob lead on tickets \(5 vs 3\)\./.test(tieTxt), 'Standings names ticket leader and counts: ' + tieTxt);
      t.expect(/Finish ahead or win the ticket tie/i.test(tieTxt), 'Standings gives actionable tiebreaker advice');
      await t.shot('w2-b15-gp-tiebreaker');

      // 5) Water Fight OUT result: placement points shown, no Pts column, no Clean line, no victory banner or podium
      await t.page.evaluate(() => {
        const a = TR_APP.App;
        const rows = ['velvet-mob', 'trail-shredders', 'lather-linen', 'bubble-patrol', 'engine-six', 'steam-rangers', 'out-of-towners', 'suds-posse']
          .map((team, i) => ({ team, place: i + 1, gal: i < 4 ? 18 - i * 3 : 0, rawGal: i < 4 ? 18 - i * 3 : 0, items: 4, human: team === 'engine-six', time: i < 4 ? 150 : 75 + i, clean: false, points: 8 - i, eligible: true, out: i >= 4 }));
        a.screens.show('results', { results: rows, laps: 99, trackName: 'Hill Wheatley Plaza', mode: 'battle' });
      });
      await t.waitFrames(3);
      const wfRes = await t.page.evaluate(() => ({
        finish: document.querySelector('.panel.results .finish')?.innerText || '',
        header: document.querySelector('.panel.results thead')?.innerText || '',
        clean: !!document.querySelector('.panel.results .clean-note'),
        banner: window.TR_APP.App.banner || null,
        podium: !!document.body.dataset.podium,
      }));
      t.expect(/You OUT #5 · 4 placement points/i.test(wfRes.finish), 'OUT human shows 8..1 placement points: ' + wfRes.finish);
      t.equal(/pts/i.test(wfRes.header), false, 'Water Fight omits Pts column');
      t.equal(wfRes.clean, false, 'Water Fight omits Clean line');
      t.equal(wfRes.banner, null, 'OUT human gets no victory banner');
      t.equal(wfRes.podium, false, 'OUT human gets no celebration podium');
      await t.shot('w2-b15-arena-out');
    },
  },
];
