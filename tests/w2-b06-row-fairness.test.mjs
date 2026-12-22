// W1-S2-07: Browser verification of Judges' Whim caption ('JUDGES’ HEAD START!'),
// Final seed 17 Great Start priority, player-eliminated bracket AI-only Final in chosen class,
// retry keeping same task schedule & class, and Awards Ceremony displaying Most Original explanation & Fan Favorite.

export const tests = [{
  name: 'W2-B06 W1-S2-07: Row whim caption, Final seed 17 Great Start, retry task parity, AI-only Final class, and Awards ceremony',
  async run(t) {
    await t.page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('hsg-tub-rally-v1', JSON.stringify({
        v: 1, lastTeam: 'engine-six', lastClass: 'scald',
        unlocked: { classes: ['splash', 'soak', 'scald', 'boil'], cups: ['bathhouse', 'ouachita'], teams: [], mirror: false },
        settings: { seenIntro: true, autoPush: false },
        stats: { races: 2, wins: 1, gallonsSpilled: 10, bestStreak: 0 },
      }));
    });
    await t.reload();
    await t.waitIdle(15000);

    // 1. Semifinal with Judges' Whim -> ordinary start displays distinct 'JUDGES’ HEAD START!' (never 'WARM STEAM')
    await t.game('newGame', {
      mode: 'row', track: 'bathhouse-row', team: 'engine-six',
      heatTeams: ['engine-six', 'lather-linen'], label: 'Semifinal', round: 'semifinal',
      classId: 'scald', seed: 7, paused: true,
    });
    await t.waitIdle(15000);
    const whimCallout = await t.page.evaluate(() => {
      const a = window.TR_APP.App, r = a.race, me = r.karts[r.player];
      me.whim = true;
      window.__game.act('input', { push: 0, steer: 0, brake: false, hop: false });
      for (let i = 0; i < 200 && r.phase === 'countdown'; i++) window.__game.step(1);
      return { boostKind: me.boostKind, boostT: +me.boostT.toFixed(3), callout: a.hud.el.call.textContent.trim() };
    });
    await t.waitFrames(2);
    await t.shot('row-whim-callout');
    t.equal(whimCallout.boostKind, 'whim', 'Semifinal whim triggers boostKind=whim');
    t.expect(whimCallout.boostT > 0 && whimCallout.boostT <= 0.55, `Whim <= 0.55 s (${whimCallout.boostT})`);
    t.expect(/JUDGES.*HEAD START/i.test(whimCallout.callout), `Distinct whim caption shown (${whimCallout.callout})`);
    t.expect(!/WARM STEAM/i.test(whimCallout.callout), 'Whim never falls through to WARM STEAM');

    // 2. Final seed 17 -> NO whim; timed Push in final quarter-second earns GREAT START!
    await t.game('newGame', {
      mode: 'row', track: 'bathhouse-row', team: 'engine-six',
      heatTeams: ['engine-six', 'lather-linen'], label: 'Final', round: 'final',
      classId: 'soak', seed: 17, paused: true,
    });
    await t.waitIdle(15000);
    const fin17 = await t.page.evaluate(() => {
      const a = window.TR_APP.App, r = a.race, me = r.karts[r.player];
      const anyWhim = r.karts.some((k) => k.whim);
      for (let i = 0; i < 200 && r.phase === 'countdown'; i++) {
        window.__game.act('input', { push: r.time > -0.25 ? 1 : 0, steer: 0, brake: false, hop: false });
        window.__game.step(1);
      }
      return { anyWhim, boostKind: me.boostKind, boostT: +me.boostT.toFixed(3), callout: a.hud.el.call.textContent.trim() };
    });
    t.equal(fin17.anyWhim, false, 'Final seed 17 rolls zero whim');
    t.equal(fin17.boostKind, 'start', 'Final seed 17 timed Push earns Great Start');
    t.expect(/GREAT START/i.test(fin17.callout), `Great Start caption (${fin17.callout})`);

    // 3. Full Scald bracket: lose Semifinal (DQ -> retry keeps same tasks & class -> then lose cleanly -> AI-only Final runs in Scald -> Awards show Most Original + Fan Favorite)
    await t.game('act', 'menu', 'quit');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'title');
    await t.game('act', 'menu', 'row');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'teams');
    await t.game('act', 'menu', 'teamOk');
    await t.page.waitForFunction(() => document.body.dataset.screen === 'classes');
    await t.game('act', 'menu', 'cls', { id: 'scald' });
    await t.page.waitForFunction(() => document.body.dataset.screen === 'rowIntro', null, { timeout: 15000 });
    const bracketTasks = await t.page.evaluate(() => window.TR_APP.App.row.bracket.tasks);
    await t.game('act', 'menu', 'rowStart');
    await t.page.waitForFunction(() => window.__game.getState().scene === 'race' && window.__game.isIdle(), null, { timeout: 15000 });

    // Force DQ on human -> retry -> verify same tasks & Scald class
    await t.page.evaluate(() => {
      const a = window.TR_APP.App, r = a.race;
      a.testPaused = true;
      r.phase = 'race'; r.time = 35;
      r.karts.forEach((k) => {
        k.stopDone = { 0: true, 1: true, 2: true };
        k.rowStarted = true; k.rowDist = r.row.len + 1;
        if (k.human) { k.water.gal = 5; r.row.dq[k.id] = 'under 10 gallons'; }
        else { k.finished = true; k.finishT = 35; k.tasksWon = 2; }
      });
      window.__game.step(1);
    });
    await t.page.waitForFunction(() => document.body.dataset.screen === 'rowResult', null, { timeout: 10000 });
    await t.page.locator('[data-act="rowRetry"]').click();
    await t.page.waitForFunction(() => window.__game.getState().scene === 'race' && window.__game.isIdle(), null, { timeout: 15000 });
    const retryMeta = await t.page.evaluate(() => ({
      classId: window.TR_APP.App.race.classId,
      tasks: window.TR_APP.App.race.row.stops.map((s) => s.task),
    }));
    t.equal(retryMeta, { classId: 'scald', tasks: bracketTasks }, 'Retry keeps identical Scald class and ordered task plan');

    // Finish Semifinal eliminated (rival finishes faster) -> advance to AI-only Final & Awards ceremony
    await t.page.evaluate(() => {
      const a = window.TR_APP.App, r = a.race;
      a.testPaused = true;
      r.phase = 'race'; r.time = 34;
      r.karts.forEach((k) => {
        k.stopDone = { 0: true, 1: true, 2: true };
        k.rowStarted = true; k.rowDist = r.row.len + 1;
        k.finished = true; k.finishT = k.human ? 34 : 31; k.tasksWon = k.human ? 1 : 2;
      });
      window.__game.step(1);
    });
    await t.page.waitForFunction(() => document.body.dataset.screen === 'rowResult', null, { timeout: 10000 });
    await t.page.locator('[data-act="rowAwards"]').click();
    await t.page.waitForFunction(() => document.body.dataset.screen === 'awards', null, { timeout: 10000 });
    await t.shot('row-awards');
    const awardsAudit = await t.page.evaluate(() => {
      const hs = window.TR_APP.App.row.heats;
      const fin = hs.find((h) => h.row.label === 'Final');
      return {
        heatClasses: hs.map((h) => ({ label: h.row.label, classId: h.classId, tasks: h.row.stops.map((s) => s.task), anyWhim: h.karts.some((k) => k.whim) })),
        hasSimFinal: !!fin,
        text: document.querySelector('.panel.awards')?.innerText || '',
      };
    });
    t.log('awardsAudit', JSON.stringify({ heatClasses: awardsAudit.heatClasses, hasSimFinal: awardsAudit.hasSimFinal }));
    t.expect(awardsAudit.hasSimFinal, 'Player-eliminated bracket ran simulated AI-only Final');
    t.expect(awardsAudit.heatClasses.every((h) => h.classId === 'scald'), 'Every heat (including simulated semi & AI-only Final) ran in Scald');
    t.expect(awardsAudit.heatClasses.every((h) => JSON.stringify(h.tasks) === JSON.stringify(bracketTasks)), 'Every heat shared the exact bracket task schedule');
    const simFin = awardsAudit.heatClasses.find((h) => h.label === 'Final');
    t.equal(simFin.anyWhim, false, 'Simulated AI-only Final received zero Judges Whim');
    t.expect(/Most Original/i.test(awardsAudit.text) && /most successful timed tasks/i.test(awardsAudit.text), 'Most Original feat is disclosed');
    t.expect(/Fan Favorite/i.test(awardsAudit.text), 'Fan Favorite retains its owner-approved name');
    await t.checkLayout({ allowScrollY: true });
  },
}];
