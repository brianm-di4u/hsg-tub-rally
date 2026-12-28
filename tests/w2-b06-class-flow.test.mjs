// W1-S1-07 (merged W1-S3-12, W2-S4-03, W5-S1-05, W6-S2-03):
// Explicit Water Temperature selection for Rules of the Row and Water Fight,
// Badge preview/preservation, Pause goals, simulated heat class parity, Back focus restoration,
// saved cup survival, fixed Daily/Time Trial, and Team Select stat bar parity.

const SAVE_KEY = 'hsg-tub-rally-v1';
const CUP_KEY = 'hsg-tub-rally-cup-v1';

async function activate(t, selector) {
  const loc = t.page.locator(selector).first();
  if (t.viewport === 'mobile') await loc.tap();
  else await loc.click();
}
async function pauseGame(t) {
  if (t.viewport === 'mobile') await t.page.locator('#t-pause').tap();
  else await t.page.keyboard.press('Escape');
}

export const tests = [{
  name: 'W2-B06 W1-S1-07: Row & Water Fight route through Water Temperature, preserve Badge/bracket/cup/Back, and sync Pause & simulated heats',
  async run(t) {
    // Seed profile with lastClass: 'soak', unlocked scald (boil locked), and a continuable Bathhouse Cup
    const keptCup = {
      v: 1, id: 'cup-keep-1', revision: 'rev-1', cup: 'bathhouse', name: 'Bathhouse Cup',
      tracks: ['bathhouse-row', 'park-avenue', 'whittington-valley', 'bridge-street'],
      round: 0, table: { 'engine-six': { team: 'engine-six', points: 11, clean: 1, human: true, bribes: 2 } },
      rivals: ['velvet-mob', 'trail-shredders', 'lather-linen', 'bubble-patrol', 'steam-rangers', 'out-of-towners', 'suds-posse'],
      team: 'engine-six', classId: 'soak', seed: 7, eligible: true, runId: 'run-keep-1',
    };
    await t.page.evaluate(([sk, ck, cup]) => {
      localStorage.clear();
      localStorage.setItem(sk, JSON.stringify({
        v: 1, lastTeam: 'engine-six', lastClass: 'soak',
        unlocked: { classes: ['splash', 'soak', 'scald'], cups: ['bathhouse', 'ouachita'], teams: [], mirror: false },
        settings: { seenIntro: true, raceLaps: 3, raceItems: true, raceRivals: 7 },
        stats: { races: 5, wins: 2, gallonsSpilled: 40, bestStreak: 0 },
      }));
      localStorage.setItem(ck, JSON.stringify(cup));
    }, [SAVE_KEY, CUP_KEY, keptCup]);
    await t.reload();
    await t.waitIdle(15000);

    // 1. Rules of the Row: select Lather & Linen -> teamOk -> Water Temperature (classes)
    await activate(t, '[data-act="row"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'teams');
    // Check Team Select stat bars (class-independent, loaded launch order: Modified > Stock > Traditional)
    const readBars = async (teamId) => {
      await t.page.locator(`.tcard[data-id="${teamId}"]`).click();
      await t.waitFrames(2);
      return t.page.evaluate(() => [...document.querySelectorAll('.panel.teams .stat')].map((el) => parseInt(el.querySelector('b').style.width, 10)));
    };
    const bTrad = await readBars('engine-six');
    const bStock = await readBars('steam-rangers');
    const bMod = await readBars('trail-shredders');
    t.expect(bTrad[0] > bStock[0] && bStock[0] > bMod[0], `Top speed bar: Trad ${bTrad[0]} > Stock ${bStock[0]} > Mod ${bMod[0]}`);
    t.expect(bMod[1] > bStock[1] && bStock[1] > bTrad[1], `Loaded Push bar: Mod ${bMod[1]} > Stock ${bStock[1]} > Trad ${bTrad[1]}`);

    // Pick Lather & Linen (non-Badge crew) and confirm
    await t.page.locator('.tcard[data-id="lather-linen"]').click();
    await t.waitFrames(2);
    await activate(t, '[data-act="teamOk"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'classes', null, { timeout: 10000 });

    // Verify locked Boil stays gated and Splash/Soak/Scald are open
    const clsState = await t.page.evaluate(() => ({
      sub: document.querySelector('.panel.classes .sub')?.textContent || '',
      boilAct: document.querySelector('.panel.classes [data-id="boil"]')?.dataset.act,
      boilDisabled: document.querySelector('.panel.classes [data-id="boil"]')?.getAttribute('aria-disabled'),
      scaldAct: document.querySelector('.panel.classes [data-id="scald"]')?.dataset.act,
    }));
    t.expect(/Rules of the Row.*Lather & Linen/i.test(clsState.sub), 'classes names mode and crew: ' + clsState.sub);
    t.equal(clsState.boilAct, 'locked', 'Boil stays locked');
    t.equal(clsState.boilDisabled, 'true', 'Boil has aria-disabled=true');
    t.equal(clsState.scaldAct, 'cls', 'Scald is selectable');

    // Choose Splash -> rowIntro
    await activate(t, '[data-act="cls"][data-id="splash"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'rowIntro', null, { timeout: 15000 });
    const introSplash = await t.page.locator('.panel.rowintro').innerText();
    const semisBefore = await t.page.evaluate(() => window.TR_APP.App.row.bracket.semis);
    await t.shot('row-intro-splash');
    t.expect(/Splash/i.test(introSplash), 'rowIntro shows Splash class');
    t.expect(/Lather & Linen.*3 judge stops/i.test(introSplash), 'rowIntro shows division crew and 3 stops');
    t.expect(/Battle of the Badge.*Engine Six Soakers.*no judge stops/is.test(introSplash), 'Badge identifies Engine Six Soakers and zero stops up front');
    await t.checkLayout({ allowScrollY: true });

    // Back from rowIntro -> classes with Splash focused -> switch to Scald -> rowIntro preserves bracket
    await activate(t, '[data-back]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'classes');
    const focusedOnBack = await t.page.evaluate(() => document.activeElement?.dataset?.id);
    t.equal(focusedOnBack, 'splash', 'Back from rowIntro restores focus to chosen class');
    await activate(t, '[data-act="cls"][data-id="scald"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'rowIntro', null, { timeout: 15000 });
    const semisAfter = await t.page.evaluate(() => window.TR_APP.App.row.bracket.semis);
    t.equal(semisAfter, semisBefore, 'Changing class via Back preserves the bracket');

    // Launch Battle of the Badge -> verify Engine Six, Scald, zero stops, Pause goal, and return to bracket
    await activate(t, '[data-act="badge"]');
    await t.page.waitForFunction(() => window.__game.getState().scene === 'race' && window.__game.isIdle(), null, { timeout: 15000 });
    const badgeMeta = await t.page.evaluate(() => {
      const a = window.TR_APP.App;
      a.testPaused = true;
      return { classId: a.race.classId, team: a.race.karts[a.race.player].team, stops: a.race.row.stops.length, label: a.race.row.label };
    });
    t.equal(badgeMeta, { classId: 'scald', team: 'engine-six', stops: 0, label: 'Battle of the Badge' }, 'Badge uses Scald, Engine Six, 0 stops');

    // Pause during Badge and verify stake & class
    await pauseGame(t);
    await t.page.waitForFunction(() => document.body.dataset.screen === 'pause');
    const badgePause = await t.page.locator('.panel.pause .sub').innerText();
    await t.shot('pause-badge');
    t.expect(/Battle of the Badge.*Scald.*No judge stops/i.test(badgePause), 'Badge Pause shows class and zero stops: ' + badgePause);

    // Finish Badge and return to bracket
    await t.page.evaluate(() => {
      const a = window.TR_APP.App;
      a.paused = false; a.screens.hide();
      const r = a.race, k = r.karts[r.player];
      r.phase = 'race'; r.time = 25; k.rowStarted = true; k.rowDist = r.row.len + 1;
      k.finished = true; k.finishT = 25;
      r.karts.forEach((o) => { o.finished = true; o.finishT = o.human ? 25 : 27; });
      window.__game.step(1);
    });
    await t.page.waitForFunction(() => document.body.dataset.screen === 'rowResult', null, { timeout: 10000 });
    await activate(t, '[data-act="rowIntroBack"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'rowIntro');
    const afterBadge = await t.page.evaluate(() => ({
      flowTeam: window.TR_APP.App.flow.team,
      rowClass: window.TR_APP.App.row.classId,
      semis: window.TR_APP.App.row.bracket.semis,
    }));
    t.equal(afterBadge, { flowTeam: 'lather-linen', rowClass: 'scald', semis: semisBefore }, 'Bracket keeps Lather & Linen and Scald after Badge');

    // Launch Division Semifinal -> verify Lather & Linen, Scald, 3 stops, Pause stake, and simulated other semi class parity
    await activate(t, '[data-act="rowStart"]');
    await t.page.waitForFunction(() => window.__game.getState().scene === 'race' && window.__game.isIdle(), null, { timeout: 15000 });
    const semiMeta = await t.page.evaluate(() => {
      const a = window.TR_APP.App;
      a.testPaused = true;
      return { classId: a.race.classId, team: a.race.karts[a.race.player].team, stops: a.race.row.stops.length, label: a.race.row.label };
    });
    t.equal(semiMeta, { classId: 'scald', team: 'lather-linen', stops: 3, label: 'Semifinal' }, 'Semifinal keeps Lather & Linen, Scald, 3 stops');

    await pauseGame(t);
    await t.page.waitForFunction(() => document.body.dataset.screen === 'pause');
    const semiPause = await t.page.locator('.panel.pause .sub').innerText();
    t.expect(/Rules of the Row.*Scald.*3 judge stops/i.test(semiPause), 'Row Pause shows class and 3 stops: ' + semiPause);

    // Complete human Semifinal -> verify simulated other semi uses Scald and identical task plan
    await t.page.evaluate(() => {
      const a = window.TR_APP.App;
      a.paused = false; a.screens.hide();
      const r = a.race;
      r.phase = 'race'; r.time = 30;
      r.karts.forEach((o) => { o.stopDone = { 0: true, 1: true, 2: true }; o.finished = true; o.finishT = o.human ? 30 : 32; o.rowStarted = true; o.rowDist = r.row.len + 1; });
      window.__game.step(1);
    });
    await t.page.waitForFunction(() => document.body.dataset.screen === 'rowResult', null, { timeout: 10000 });
    const simCheck = await t.page.evaluate(() => {
      const hs = window.TR_APP.App.row.heats;
      return hs.map((h) => ({ label: h.row.label, classId: h.classId, tasks: h.row.stops.map((s) => s.task) }));
    });
    t.equal(simCheck.length, 2, 'Played and simulated semifinals recorded');
    t.equal(simCheck[1].classId, 'scald', 'Simulated semifinal uses chosen Scald class');
    t.equal(simCheck[1].tasks, simCheck[0].tasks, 'Simulated semifinal uses exact same ordered task plan');

    // Quit to Title (W5-S1-04: armed before active Final) -> enter Water Fight -> verify classes picker -> choose Splash -> verify arena class & Pause
    await activate(t, '[data-act="quit"]');
    t.equal(await t.page.locator('[data-act="quit"]').getAttribute('data-armed'), '1', 'active RowFinal Title quit arms on first press');
    await activate(t, '[data-act="quit"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'title');
    await activate(t, '[data-act="battle"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'teams');
    await activate(t, '[data-act="teamOk"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'classes');
    await t.shot('battle-classes');
    await activate(t, '[data-act="cls"][data-id="splash"]');
    await t.page.waitForFunction(() => window.__game.getState().scene === 'race' && window.__game.isIdle(), null, { timeout: 15000 });
    const battleMeta = await t.page.evaluate(() => {
      const a = window.TR_APP.App;
      a.testPaused = true;
      return { mode: a.race.mode, classId: a.race.classId };
    });
    t.equal(battleMeta, { mode: 'battle', classId: 'splash' }, 'Water Fight uses chosen Splash class (not inherited Scald)');
    await pauseGame(t);
    await t.page.waitForFunction(() => document.body.dataset.screen === 'pause');
    const battlePause = await t.page.locator('.panel.pause .sub').innerText();
    t.expect(/Splash.*Survive above 0\.2 gal/i.test(battlePause), 'Water Fight Pause shows Splash and survival stake: ' + battlePause);

    // Quit to Title (W5-S1-04: armed on live Pause) -> verify saved GP cup survived untouched, Daily stays Soak, Time Trial stays Scald, Quick retains 1 lap across Back
    await activate(t, '[data-act="quit"]');
    t.equal(await t.page.locator('[data-act="quit"]').getAttribute('data-armed'), '1', 'live Water Fight Pause quit arms on first press');
    await activate(t, '[data-act="quit"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'title');
    const cupStill = await t.page.evaluate((ck) => JSON.parse(localStorage.getItem(ck) || 'null')?.id, CUP_KEY);
    t.equal(cupStill, 'cup-keep-1', 'Continuable GP cup survived untouched');

    // Time Trial skips classes -> courses (Scald)
    await activate(t, '[data-act="timetrial"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'teams');
    await activate(t, '[data-act="teamOk"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'courses', null, { timeout: 15000 });
    t.expect(/Scald/i.test(await t.page.locator('.panel.courses .trial-note').innerText()), 'Time Trial stays fixed Scald');
    await activate(t, '[data-back]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'teams');
    await activate(t, '[data-back]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'title');

    // Daily stays Soak
    await activate(t, '[data-act="daily"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'daily');
    t.expect(/Soak/i.test(await t.page.locator('.panel.daily').innerText()), 'Daily Race stays fixed Soak');
    await activate(t, '[data-back]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'title');

    // Quick Race: choose 1 lap -> Back to classes -> re-enter courses -> 1 lap preserved
    await activate(t, '[data-act="quick"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'teams');
    await activate(t, '[data-act="teamOk"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'classes');
    await activate(t, '[data-act="cls"][data-id="soak"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'courses');
    if (await t.page.locator('.setup-toggle[aria-expanded="false"]').count()) {
      await activate(t, '.setup-toggle');
      await t.waitFrames(2);
    }
    await activate(t, '[data-act="raceOpt"][data-k="raceLaps"][data-v="1"]');
    await t.waitFrames(2);
    await activate(t, '[data-back]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'classes');
    t.equal(await t.page.evaluate(() => document.activeElement?.dataset?.id), 'soak', 'Back from Quick courses focuses Soak');
    await activate(t, '[data-act="cls"][data-id="soak"]');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'courses');
    t.equal(await t.page.evaluate(() => window.TR_APP.App.save.settings.raceLaps), 1, 'Quick 1-lap setting retained across Back');
  },
}];
