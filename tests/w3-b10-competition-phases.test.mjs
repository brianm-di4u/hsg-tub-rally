// W3-B10 (W4-S5-01): Competition music phases & single outcome resolution across
// Rules of the Row (Semifinal, Division Final, Badge), 1-lap vs 3-lap circuits, and Water Fight.

async function instrumentTimers(page) {
  await page.addInitScript(() => {
    const active = new Map();
    const origSet = window.setInterval.bind(window);
    const origClr = window.clearInterval.bind(window);
    window.__audioTimers = {
      active,
      created: 0,
      cleared: 0,
      hiddenResumes: 0,
      count25: () => [...active.values()].filter((ms) => ms === 25).length,
    };
    window.setInterval = (fn, ms, ...rest) => {
      const id = origSet(fn, ms, ...rest);
      active.set(id, ms);
      if (ms === 25) window.__audioTimers.created++;
      return id;
    };
    window.clearInterval = (id) => {
      if (active.get(id) === 25) window.__audioTimers.cleared++;
      active.delete(id);
      return origClr(id);
    };
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      const origResume = AC.prototype.resume;
      AC.prototype.resume = function (...a) {
        if (document.hidden) window.__audioTimers.hiddenResumes++;
        return origResume.apply(this, a);
      };
    }
  });
}

async function unlockAudio(t) {
  await t.waitIdle(15000);
  if (t.viewport === 'mobile') await t.page.locator('[data-act="gp"]').tap();
  else await t.page.mouse.click(200, 200);
  await t.page.waitForFunction(() => window.__game.getState().audio.started && window.__game.getState().audio.ctx === 'running', null, { timeout: 5000 });
  if (t.viewport === 'mobile') {
    await t.game('scene', 'title');
    await t.waitFrames(2);
  }
}

const waitForBar = (page, minBars = 1) => page.waitForFunction(
  (n) => (window.__game.getState().audio.kit?.info?.bars ?? 0) >= n,
  minBars,
  { timeout: 6000 },
);

const waitNextBar = async (page) => {
  const prev = await page.evaluate(() => window.__game.getState().audio.kit?.info?.bars ?? 0);
  await waitForBar(page, prev + 1);
  return page.evaluate(() => window.__game.getState().audio);
};

async function pauseAndResume(t) {
  const mobile = t.viewport === 'mobile';
  if (mobile) await t.page.locator('#t-pause').click();
  else await t.page.keyboard.press('Escape');
  await t.waitFrames(3);
  const paused = await t.page.evaluate(() => ({
    t25: window.__audioTimers.count25(),
    audio: __game.getState().audio,
    paused: TR_APP.App.paused,
  }));
  await t.page.locator('[data-act="resume"]').click();
  await t.page.waitForFunction(
    () => !TR_APP.App.paused && TR_APP.App.resumeT <= 0 && window.__audioTimers.count25() === 1,
    null,
    { timeout: 8000 },
  );
  await t.waitFrames(2);
  const resumed = await t.page.evaluate(() => ({
    t25: window.__audioTimers.count25(),
    audio: __game.getState().audio,
  }));
  return { paused, resumed };
}

export const tests = [
  {
    name: 'W3-B10 W4-S5-01 Row Semifinal -> Division Final (bar 0 lifted, judge stop, Pause/hidden, DQ, replay) -> Badge -> Title',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await instrumentTimers(t.page);
      await t.reload();
      await unlockAudio(t);

      // 1. Enter Rules of the Row -> pick team -> pick class -> Semifinal via real menu flow
      await t.page.locator('[data-act="row"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="teamOk"]').click();
      await t.waitFrames(2);
      if (await t.page.locator('[data-act="cls"][data-id="soak"]').count()) {
        await t.page.locator('[data-act="cls"][data-id="soak"]').click();
        await t.waitFrames(2);
      }
      await t.page.locator('[data-act="rowStart"]').click();
      await t.waitIdle(12000);
      await waitForBar(t.page, 1);

      const semiGrid = await t.page.evaluate(() => ({
        t25: window.__audioTimers.count25(),
        audio: __game.getState().audio,
        row: { final: TR_APP.App.race.row.final, exhibition: TR_APP.App.race.row.exhibition, stops: TR_APP.App.race.row.stops.length },
      }));
      t.equal(semiGrid.row.final, false, 'Semifinal row.final is false');
      t.equal(semiGrid.row.stops, 3, 'Semifinal has 3 judge stops');
      t.equal(semiGrid.t25, 1, 'single 25 ms scheduler in Semifinal');
      t.equal(semiGrid.audio.theme, 'march', 'Semifinal plays march');
      t.equal(semiGrid.audio.intensity, 0, 'Semifinal opens calm');
      t.equal(semiGrid.audio.phase, 'grid', 'Semifinal starts in grid phase');
      t.expect(semiGrid.audio.mix.musicLP >= 2400 && semiGrid.audio.mix.musicLP <= 3000, `Semifinal grid LP ${semiGrid.audio.mix.musicLP} >= 2400 Hz`);
      t.equal(semiGrid.audio.kit.info.first.bar, 0, 'Semifinal bar 0 recorded');
      t.equal(semiGrid.audio.kit.info.first.intensity, 0, 'Semifinal bar 0 calm');
      t.equal(semiGrid.audio.kit.info.first.bpm, 116, 'Semifinal bar 0 at 116 bpm');
      t.equal(semiGrid.audio.kit.info.first.perc2, false, 'Semifinal bar 0 perc2 off');
      t.equal(semiGrid.audio.kit.info.first.lift, false, 'Semifinal bar 0 lead unlifted');

      // Start Semifinal -> open LP -> trigger judge stop -> finish eligible 1st
      await t.game('act', 'skipCountdown');
      await t.page.waitForFunction(() => window.__game.getState().audio.mix.musicLP >= 5100, null, { timeout: 2000 });
      const semiLive = await t.page.evaluate(() => __game.getState().audio);
      t.equal(semiLive.phase, 'live', 'Semifinal opens to live phase on SCRUB!');
      t.equal(semiLive.intensity, 0, 'Semifinal remains calm after SCRUB!');

      // Drive into stop 0 to verify judge stop keeps calm intensity and fires whistle
      const semiJudge = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, r = a.race, k = r.karts[r.player], rw = r.row;
        const st = rw.stops[0], s = tr.wrapS(st.s - 2), c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 10; k.vl = 0; k.rowStarted = true; k.rowPrev = s; k.rowDist = tr.ds(rw.s0, s);
        const beforeCues = __game.getState().audio.cueN;
        __game.step(30);
        return { inTask: !!k.task, audio: __game.getState().audio, beforeCues };
      });
      t.equal(semiJudge.inTask, true, 'human entered judge stop 0');
      t.equal(semiJudge.audio.intensity, 0, 'Semifinal judge stop stays calm');
      t.expect(semiJudge.audio.cues.some((c) => c === 'whistle'), 'judge stop plays whistle');

      // Win Semifinal cleanly (all 3 stops done, full water & 4 items, rival behind)
      const semiFinish = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, r = a.race, k = r.karts[r.player], rw = r.row;
        const riv = r.karts[1 - r.player];
        const s = tr.wrapS(rw.s1 - 4), c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 14; k.vl = 0; k.rowStarted = true; k.rowPrev = s; k.rowDist = rw.len - 4;
        k.stopDone = { 0: true, 1: true, 2: true }; k.task = null; k.state = 'run';
        k.water.gal = 32;
        const before = __game.getState().audio.cueN;
        __game.step(35);
        const midCues = __game.getState().audio.cues.slice();
        const midRes = __game.getState().audio.resolution;
        // Now finish rival too so heat settles
        const sr = tr.wrapS(rw.s1 - 4), cr = tr.at(sr), pr = tr.point(sr, 2);
        riv.x = pr.x; riv.z = pr.z; riv.y = pr.y; riv.s = sr; riv.d = 2; riv.yaw = Math.atan2(cr.tx, cr.tz);
        riv.vf = 14; riv.vl = 0; riv.rowStarted = true; riv.rowPrev = sr; riv.rowDist = rw.len - 4;
        riv.stopDone = { 0: true, 1: true, 2: true }; riv.task = null; riv.state = 'run';
        for (let i = 0; i < 60 && r.phase !== 'done'; i++) __game.step(1);
        return { phase: r.phase, before, midCues, midRes, after: __game.getState().audio };
      });
      t.equal(semiFinish.phase, 'done', 'Semifinal settled');
      t.equal(semiFinish.midRes, 'win', 'Semifinal win resolved on crossing');
      t.equal(semiFinish.midCues.filter((c) => c.startsWith('finish')).length, 1, 'single finish cue on Semifinal win');
      t.expect(semiFinish.midCues.includes('finish:1'), 'Semifinal win played finish:1');
      t.equal(semiFinish.after.cues.filter((c) => c.startsWith('finish')).length, 1, 'settleRace did not duplicate finish cue');
      t.equal(semiFinish.after.intensity, 0, 'Semifinal Results resets intensity to 0');
      t.equal(semiFinish.after.phase, 'results', 'Semifinal Results phase');
      t.equal(semiFinish.after.theme, 'results', 'Semifinal Results theme');

      // 2. Advance to Division Final via real rowFinal button
      await t.waitFrames(2);
      await t.page.locator('[data-act="rowFinal"]').click();
      await t.waitIdle(12000);
      await waitForBar(t.page, 1);

      const finalGrid = await t.page.evaluate(() => ({
        t25: window.__audioTimers.count25(),
        audio: __game.getState().audio,
        row: { final: TR_APP.App.race.row.final, exhibition: TR_APP.App.race.row.exhibition },
      }));
      t.equal(finalGrid.row.final, true, 'Division Final row.final is true');
      t.equal(finalGrid.t25, 1, 'single 25 ms scheduler in Division Final');
      t.equal(finalGrid.audio.theme, 'march', 'Division Final plays march');
      t.equal(finalGrid.audio.intensity, 1, 'Division Final opens at intensity 1');
      t.equal(finalGrid.audio.phase, 'grid', 'Division Final opens in grid phase');
      t.expect(finalGrid.audio.mix.musicLP >= 2400 && finalGrid.audio.mix.musicLP <= 3000, `Division Final grid LP ${finalGrid.audio.mix.musicLP} >= 2400 Hz`);
      t.equal(finalGrid.audio.kit.info.first.bar, 0, 'Division Final starts fresh at bar 0');
      t.equal(finalGrid.audio.kit.info.first.intensity, 1, 'Division Final bar 0 at intensity 1');
      t.equal(finalGrid.audio.kit.info.first.bpm, +(116 * 1.08).toFixed(2), 'Division Final bar 0 tempo +8%');
      t.equal(finalGrid.audio.kit.info.first.perc2, true, 'Division Final bar 0 perc2 active');
      t.equal(finalGrid.audio.kit.info.first.lift, true, 'Division Final bar 0 lead octave lifted');
      t.expect(
        JSON.stringify(finalGrid.audio.kit.info.first.lead) === JSON.stringify(semiGrid.audio.kit.info.first.lead.map((m) => m + 12)),
        'Division Final bar 0 MIDI lead is +12 semitones over Semifinal bar 0',
      );

      // SCRUB! -> opens LP to 5200 Hz, phase becomes pressure, intensity stays 1
      await t.game('act', 'skipCountdown');
      await t.page.waitForFunction(() => window.__game.getState().audio.mix.musicLP >= 5100, null, { timeout: 2000 });
      const finalLive = await t.page.evaluate(() => __game.getState().audio);
      t.equal(finalLive.phase, 'pressure', 'Division Final transitions to pressure phase on SCRUB!');
      t.equal(finalLive.intensity, 1, 'Division Final stays at intensity 1');

      // Judge stop in Division Final preserves intensity 1 & single scheduler
      const finalJudge = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, r = a.race, k = r.karts[r.player], rw = r.row;
        const st = rw.stops[0], s = tr.wrapS(st.s - 2), c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 10; k.vl = 0; k.rowStarted = true; k.rowPrev = s; k.rowDist = tr.ds(rw.s0, s);
        __game.step(30);
        return { inTask: !!k.task, t25: window.__audioTimers.count25(), audio: __game.getState().audio };
      });
      t.equal(finalJudge.inTask, true, 'entered judge stop in Division Final');
      t.equal(finalJudge.audio.intensity, 1, 'Division Final judge stop preserves intensity 1');
      t.equal(finalJudge.t25, 1, 'single scheduler in Division Final judge stop');

      // Pause + hidden tab + Resume in Division Final -> stops scheduler, retains intensity 1 & pressure, resumes cleanly
      const pr = await pauseAndResume(t);
      t.equal(pr.paused.t25, 0, 'Pause stops scheduler in Division Final');
      t.equal(pr.paused.audio.intensity, 1, 'Pause retains intensity 1');
      t.equal(pr.paused.audio.phase, 'pressure', 'Pause retains pressure phase');
      t.equal(pr.resumed.t25, 1, 'Resume restores single scheduler');
      t.equal(pr.resumed.audio.intensity, 1, 'Resume retains intensity 1');
      t.equal(pr.resumed.audio.phase, 'pressure', 'Resume retains pressure phase');

      // Hidden tab cycle during live Division Final -> stops scheduler cleanly and resumes lifted
      const hiddenCheck = await t.page.evaluate(async () => {
        const bars0 = __game.getState().audio.kit?.info?.bars ?? 0;
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((res) => setTimeout(res, 60));
        const during = {
          t25: window.__audioTimers.count25(),
          hiddenResumes: window.__audioTimers.hiddenResumes,
          barsDelta: (__game.getState().audio.kit?.info?.bars ?? 0) - bars0,
          intensity: __game.getState().audio.intensity,
        };
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((res) => setTimeout(res, 40));
        return { during, afterT25: window.__audioTimers.count25(), afterAudio: __game.getState().audio };
      });
      t.equal(hiddenCheck.during.t25, 0, 'hidden tab stops scheduler in Division Final');
      t.equal(hiddenCheck.during.hiddenResumes, 0, 'zero hidden AudioContext.resume calls');
      t.equal(hiddenCheck.during.barsDelta, 0, 'zero bars scheduled while hidden');
      t.equal(hiddenCheck.during.intensity, 1, 'hidden tab preserves intensity 1');
      // On visible return, game pauses for safety; resume it and confirm next bar stays lifted
      if (await t.page.evaluate(() => TR_APP.App.paused)) {
        await t.page.locator('[data-act="resume"]').click();
        await t.page.waitForFunction(() => !TR_APP.App.paused && TR_APP.App.resumeT <= 0 && window.__audioTimers.count25() === 1, null, { timeout: 8000 });
      }
      const afterHiddenBar = await waitNextBar(t.page);
      t.equal(afterHiddenBar.kit.info.last.lift, true, 'bar scheduled after hidden/resume stays lifted');
      t.equal(afterHiddenBar.kit.info.last.perc2, true, 'bar scheduled after hidden/resume keeps perc2');

      // 3. DQ crossing in Division Final (under 10 gallons) -> whistle, ZERO win/finish cue, Results resets intensity to 0
      const finalDq = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, r = a.race, k = r.karts[r.player], riv = r.karts[1 - r.player], rw = r.row;
        const s = tr.wrapS(rw.s1 - 4), c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 14; k.vl = 0; k.rowStarted = true; k.rowPrev = s; k.rowDist = rw.len - 4;
        k.stopDone = { 0: true, 1: true, 2: true }; k.task = null; k.state = 'run';
        k.water.gal = 6; // under 10 gal -> DQ
        const cue0 = __game.getState().audio.cueN;
        __game.step(35);
        const onCross = { res: __game.getState().audio.resolution };
        const sr = tr.wrapS(rw.s1 - 4), cr = tr.at(sr), pr = tr.point(sr, 2);
        riv.x = pr.x; riv.z = pr.z; riv.y = pr.y; riv.s = sr; riv.d = 2; riv.yaw = Math.atan2(cr.tx, cr.tz);
        riv.vf = 14; riv.vl = 0; riv.rowStarted = true; riv.rowPrev = sr; riv.rowDist = rw.len - 4;
        riv.stopDone = { 0: true, 1: true, 2: true }; riv.task = null; riv.state = 'run';
        for (let i = 0; i < 60 && r.phase !== 'done'; i++) __game.step(1);
        const after = __game.getState().audio, delta = after.cueN - cue0;
        return { phase: r.phase, onCross, after, recent: delta > 0 ? after.cues.slice(-delta) : [] };
      });
      await t.page.waitForSelector('.dq', { timeout: 5000 });
      await t.waitFrames(2);
      const dqText = await t.page.locator('.dq').first().textContent();
      if (t.viewport === 'desktop') await t.shot('w3-b10-final-dq-results');
      t.equal(finalDq.phase, 'done', 'Division Final DQ heat settled');
      t.equal(finalDq.onCross.res, 'dq', 'DQ crossing sets resolution=dq');
      t.expect(finalDq.recent.includes('whistle'), `DQ played whistle (${finalDq.recent})`);
      t.expect(!finalDq.recent.some((c) => c.startsWith('finish') || c === 'cheer'), `DQ never plays win/finish cue (${finalDq.recent})`);
      t.expect(/under 10 gallons/i.test(dqText || ''), `Results displays DQ reason (${dqText})`);
      t.equal(finalDq.after.intensity, 0, 'Final DQ Results resets intensity to 0');
      t.equal(finalDq.after.theme, 'results', 'Final DQ Results plays results theme');

      // 4. Replay Division Final via rowRetry -> restarts bar 0 lifted at intensity 1
      await t.page.locator('[data-act="rowRetry"]').click();
      await t.waitIdle(12000);
      await waitForBar(t.page, 1);
      const replay = await t.page.evaluate(() => ({ t25: window.__audioTimers.count25(), audio: __game.getState().audio }));
      t.equal(replay.t25, 1, 'Final replay keeps single scheduler');
      t.equal(replay.audio.intensity, 1, 'Final replay opens at intensity 1');
      t.equal(replay.audio.phase, 'grid', 'Final replay opens in grid phase');
      t.equal(replay.audio.kit.info.first.bar, 0, 'Final replay starts at bar 0');
      t.equal(replay.audio.kit.info.first.lift, true, 'Final replay bar 0 lifted');
      t.equal(replay.audio.kit.info.first.perc2, true, 'Final replay bar 0 perc2 on');

      // Win replayed Division Final cleanly and screenshot
      await t.game('act', 'skipCountdown');
      await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, r = a.race, k = r.karts[r.player], riv = r.karts[1 - r.player], rw = r.row;
        const s = tr.wrapS(rw.s1 - 4), c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 14; k.vl = 0; k.rowStarted = true; k.rowPrev = s; k.rowDist = rw.len - 4;
        k.stopDone = { 0: true, 1: true, 2: true }; k.task = null; k.state = 'run'; k.water.gal = 32;
        __game.step(35);
        const sr = tr.wrapS(rw.s1 - 4), cr = tr.at(sr), pr = tr.point(sr, 2);
        riv.x = pr.x; riv.z = pr.z; riv.y = pr.y; riv.s = sr; riv.d = 2; riv.yaw = Math.atan2(cr.tx, cr.tz);
        riv.vf = 14; riv.vl = 0; riv.rowStarted = true; riv.rowPrev = sr; riv.rowDist = rw.len - 4;
        riv.stopDone = { 0: true, 1: true, 2: true }; riv.task = null; riv.state = 'run';
        for (let i = 0; i < 60 && r.phase !== 'done'; i++) __game.step(1);
      });
      await t.waitFrames(3);
      if (t.viewport === 'desktop') await t.shot('w3-b10-final-win-results');
      const finalWinAudio = await t.page.evaluate(() => __game.getState().audio);
      t.equal(finalWinAudio.resolution, 'win', 'replayed Final win resolved as win');
      t.equal(finalWinAudio.intensity, 0, 'Final win Results resets intensity to 0');
      t.equal(finalWinAudio.theme, 'results', 'Final win plays results theme');

      // 5. Enter Battle of the Badge -> opens calm (0 stops, intensity 0), holds cleanly, exits cleanly to Title
      await t.game('scene', 'title');
      await t.waitFrames(2);
      const onTitle = await t.page.evaluate(() => __game.getState().audio);
      t.equal(onTitle.theme, 'title', 'Title plays title theme');
      t.equal(onTitle.intensity, 0, 'Title intensity is 0');
      t.equal(onTitle.phase, 'idle', 'Title phase is idle');

      await t.page.locator('[data-act="row"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="teamOk"]').click();
      await t.waitFrames(2);
      if (await t.page.locator('[data-act="cls"][data-id="soak"]').count()) {
        await t.page.locator('[data-act="cls"][data-id="soak"]').click();
        await t.waitFrames(2);
      }
      await t.page.locator('[data-act="badge"]').click();
      await t.waitIdle(12000);
      await waitForBar(t.page, 1);

      const badgeGrid = await t.page.evaluate(() => ({
        t25: window.__audioTimers.count25(),
        audio: __game.getState().audio,
        row: { final: TR_APP.App.race.row.final, exhibition: TR_APP.App.race.row.exhibition, stops: TR_APP.App.race.row.stops.length },
      }));
      t.equal(badgeGrid.row.final, false, 'Badge row.final is false');
      t.equal(badgeGrid.row.exhibition, true, 'Badge row.exhibition is true');
      t.equal(badgeGrid.row.stops, 0, 'Badge has 0 judge stops');
      t.equal(badgeGrid.audio.intensity, 0, 'Badge starts calm');
      t.equal(badgeGrid.audio.kit.info.first.lift, false, 'Badge bar 0 unlifted');
      t.equal(badgeGrid.audio.kit.info.first.perc2, false, 'Badge bar 0 perc2 off');
      t.equal(badgeGrid.t25, 1, 'Badge keeps single scheduler');

      await t.game('act', 'skipCountdown');
      await t.waitFrames(2);
      const badgePr = await pauseAndResume(t);
      t.equal(badgePr.paused.t25, 0, 'Badge Pause stops scheduler');
      t.equal(badgePr.resumed.t25, 1, 'Badge Resume restores single scheduler');
      t.equal(badgePr.resumed.audio.intensity, 0, 'Badge stays calm after resume');

      // Exit Badge to Title -> resets cleanly
      await t.game('scene', 'title');
      await t.waitFrames(2);
      const exitAudio = await t.page.evaluate(() => ({ t25: window.__audioTimers.count25(), audio: __game.getState().audio }));
      t.equal(exitAudio.t25, 1, 'single scheduler on Title exit');
      t.equal(exitAudio.audio.theme, 'title', 'Title restored after Badge exit');
      t.equal(exitAudio.audio.intensity, 0, 'intensity 0 after Badge exit');
      t.equal(exitAudio.audio.phase, 'idle', 'phase idle after Badge exit');
    },
  },
  {
    name: 'W3-B10 W4-S5-01 1-lap sprint (clean launch, single lift on forward crossing, reverse/recross safe, pause) vs 3-lap control',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await instrumentTimers(t.page);
      await t.reload();
      await unlockAudio(t);

      // 1-lap Quick Race on Bathhouse Row
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', laps: 1, count: 4, seed: 5 });
      await t.waitIdle(10000);
      await waitForBar(t.page, 1);

      const g1 = await t.page.evaluate(() => __game.getState().audio);
      t.equal(g1.theme, 'rag', 'Bathhouse Row plays rag');
      t.equal(g1.intensity, 0, '1-lap grid starts calm');
      t.equal(g1.phase, 'grid', '1-lap starts in grid phase');
      t.expect(g1.mix.musicLP >= 2400, `1-lap grid LP ${g1.mix.musicLP} >= 2400 Hz`);

      // SCRUB!: launch cue stays clear (NO finalLap cue, still calm before crossing line)
      await t.game('act', 'skipCountdown');
      const launch = await t.page.evaluate(() => ({
        audio: __game.getState().audio,
        lapMax: TR_APP.App.race.karts[TR_APP.App.race.player].lapMax,
      }));
      t.equal(launch.lapMax, 0, 'still before start line on SCRUB!');
      t.equal(launch.audio.intensity, 0, 'still calm before crossing start line');
      t.equal(launch.audio.phase, 'live', 'SCRUB! opens to live phase');
      t.expect(launch.audio.cues.includes('go'), 'SCRUB! played go cue');
      t.expect(!launch.audio.cues.includes('finalLap'), '1-lap launch has zero finalLap fanfare');

      // Drive forward across start line -> lifts ONCE to intensity 1 & pressure, zero finalLap fanfare
      const crossed = await t.page.evaluate(() => {
        const r = TR_APP.App.race, k = r.karts[r.player];
        const cue0 = __game.getState().audio.cueN;
        __game.act('input', { push: 1, steer: 0, brake: false, hop: false });
        for (let i = 0; i < 240 && k.lapMax < 1; i++) __game.step(1);
        __game.act('input', null);
        return { lap: k.lap, lapMax: k.lapMax, audio: __game.getState().audio, cueDelta: __game.getState().audio.cueN - cue0 };
      });
      t.equal(crossed.lapMax, 1, '1-lap crossed start line forward');
      t.equal(crossed.audio.intensity, 1, '1-lap lifted intensity to 1 on first forward crossing');
      t.equal(crossed.audio.phase, 'pressure', '1-lap entered pressure phase');
      t.expect(!crossed.audio.cues.includes('finalLap'), '1-lap sprint never fires extra finalLap fanfare');

      // Reverse back over start line and recross forward immediately -> zero duplicate cues or phase jitter
      const recross = await t.page.evaluate(() => {
        const r = TR_APP.App.race, k = r.karts[r.player];
        __game.act('input', { push: 0, steer: 0, brake: true, hop: false });
        for (let i = 0; i < 360 && k.lap > 0; i++) __game.step(1);
        const backedLap = k.lap, backedMax = k.lapMax;
        __game.act('input', { push: 1, steer: 0, brake: false, hop: false });
        for (let i = 0; i < 360 && k.lap < 1; i++) __game.step(1);
        __game.act('input', null);
        return { backedLap, backedMax, lap: k.lap, lapMax: k.lapMax, audio: __game.getState().audio };
      });
      t.equal(recross.backedLap, 0, 'reversed across start line');
      t.equal(recross.backedMax, 1, 'lapMax stayed 1 on reverse');
      t.equal(recross.lap, 1, 'recrossed start line forward');
      t.equal(recross.audio.intensity, 1, 'intensity stays 1 on recross');
      t.expect(!recross.audio.cues.includes('finalLap'), 'recross never fires finalLap');

      // Next scheduled bar reflects sprint tempo (+8%) and perc2
      const nextBar = await waitNextBar(t.page);
      t.equal(nextBar.kit.info.last.perc2, true, '1-lap next bar activates perc2');
      t.equal(nextBar.kit.info.last.bpm, +(112 * 1.08).toFixed(2), '1-lap next bar runs +8% faster');

      // Pause & Resume retains intensity 1 & pressure
      const pr1 = await pauseAndResume(t);
      t.equal(pr1.paused.audio.intensity, 1, '1-lap Pause retains intensity 1');
      t.equal(pr1.paused.audio.phase, 'pressure', '1-lap Pause retains pressure phase');
      t.equal(pr1.resumed.audio.intensity, 1, '1-lap Resume retains intensity 1');
      t.equal(pr1.resumed.audio.phase, 'pressure', '1-lap Resume retains pressure phase');

      // Complete 1-lap race -> single finish cue, Results resets intensity to 0
      const fin1 = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, r = a.race, k = r.karts[r.player];
        k.cpNext = tr.cps.length;
        const s = tr.length - 4, c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 16; k.vl = 0;
        const before = __game.getState().audio.cues.filter((x) => x.startsWith('finish')).length;
        for (let i = 0; i < 60 && !k.finished; i++) __game.step(1);
        const onFinish = { finished: k.finished, audio: __game.getState().audio };
        // Let settle finish
        for (const o of r.karts) if (!o.finished) { o.finished = true; o.finishT = r.time + 1; }
        for (let i = 0; i < 30 && r.phase !== 'done'; i++) __game.step(1);
        return { before, onFinish, after: __game.getState().audio, phase: r.phase };
      });
      t.equal(fin1.onFinish.finished, true, '1-lap race finished');
      t.equal(fin1.after.cues.filter((x) => x.startsWith('finish')).length - fin1.before, 1, 'single finish cue on 1-lap finish');
      t.equal(fin1.phase, 'done', '1-lap settled');
      t.equal(fin1.after.intensity, 0, '1-lap Results resets intensity to 0');
      t.equal(fin1.after.theme, 'results', '1-lap Results plays results theme');

      // 2. 3-lap Quick Race control on Bathhouse Row
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', laps: 3, count: 4, seed: 5 });
      await t.waitIdle(10000);
      await t.game('act', 'skipCountdown');
      const ctrl = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, r = a.race, k = r.karts[r.player];
        const snap = () => ({ lap: k.lap, lapMax: k.lapMax, intensity: __game.getState().audio.intensity, phase: __game.getState().audio.phase, finalLaps: __game.getState().audio.cues.filter((c) => c === 'finalLap').length });
        const cross = () => {
          const s = tr.length - 4, c = tr.at(s), p = tr.point(s, 0);
          k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
          k.vf = 16; k.vl = 0;
          __game.step(30);
        };
        // Cross start line (lap 1) -> stays calm
        cross();
        const lap1 = snap();
        // Cross lap 2 -> stays calm
        k.cpNext = tr.cps.length; cross();
        const lap2 = snap();
        // Cross lap 3 (final lap) -> escalates once with finalLap
        k.cpNext = tr.cps.length; cross();
        const lap3 = snap();
        // Reverse & recross lap 3 line -> zero duplicate finalLap
        const sb = 2, cb = tr.at(sb), pb = tr.point(sb, 0);
        k.x = pb.x; k.z = pb.z; k.y = pb.y; k.s = sb; k.d = 0; k.yaw = Math.atan2(cb.tx, cb.tz);
        k.vf = -10; __game.step(20);
        k.cpNext = tr.cps.length; cross();
        const lap3Recross = snap();
        return { lap1, lap2, lap3, lap3Recross };
      });
      t.equal(ctrl.lap1.intensity, 0, '3-lap lap 1 stays calm');
      t.equal(ctrl.lap1.finalLaps, 0, '3-lap lap 1 has 0 finalLap cues');
      t.equal(ctrl.lap2.intensity, 0, '3-lap lap 2 stays calm');
      t.equal(ctrl.lap2.finalLaps, 0, '3-lap lap 2 has 0 finalLap cues');
      t.equal(ctrl.lap3.intensity, 1, '3-lap lap 3 lifts to intensity 1');
      t.equal(ctrl.lap3.phase, 'pressure', '3-lap lap 3 enters pressure phase');
      t.equal(ctrl.lap3.finalLaps, 1, '3-lap lap 3 plays finalLap once');
      t.equal(ctrl.lap3Recross.finalLaps, 1, '3-lap reverse/recross never duplicates finalLap');

      // Pause & Resume on 3-lap final lap retains intensity 1, then finish resets to 0
      const pr3 = await pauseAndResume(t);
      t.equal(pr3.paused.audio.intensity, 1, '3-lap final lap Pause retains intensity 1');
      t.equal(pr3.resumed.audio.intensity, 1, '3-lap final lap Resume retains intensity 1');

      const fin3 = await t.page.evaluate(() => {
        const a = TR_APP.App, tr = a.track, r = a.race, k = r.karts[r.player];
        k.cpNext = tr.cps.length;
        const s = tr.length - 4, c = tr.at(s), p = tr.point(s, 0);
        k.x = p.x; k.z = p.z; k.y = p.y; k.s = s; k.d = 0; k.yaw = Math.atan2(c.tx, c.tz);
        k.vf = 16; k.vl = 0;
        for (let i = 0; i < 60 && !k.finished; i++) __game.step(1);
        for (const o of r.karts) if (!o.finished) { o.finished = true; o.finishT = r.time + 1; }
        for (let i = 0; i < 30 && r.phase !== 'done'; i++) __game.step(1);
        return __game.getState().audio;
      });
      t.equal(fin3.intensity, 0, '3-lap Results resets intensity to 0');
      t.equal(fin3.theme, 'results', '3-lap Results plays results theme');
    },
  },
  {
    name: 'W3-B10 W4-S5-01 Water Fight (2 survivors, <=30s, OUT suppression) + Mute/reload + offline full-volume peak < 0.95',
    viewports: ['desktop'],
    async run(t) {
      await instrumentTimers(t.page);
      await t.reload();
      await unlockAudio(t);

      // A. Water Fight: 2 survivors -> lifts once, next bar lifted, pause/resume retains, win plays finish:1, Results resets 0
      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', team: 'engine-six', count: 8, seed: 11 });
      await t.waitIdle(10000);
      await waitForBar(t.page, 1);
      await t.game('act', 'skipCountdown');

      const bStart = await t.page.evaluate(() => __game.getState().audio);
      t.equal(bStart.theme, 'march', 'Water Fight plays march');
      t.equal(bStart.intensity, 0, 'Water Fight opens calm');
      t.equal(bStart.phase, 'live', 'Water Fight opens to live phase');

      // Eliminate 6 rivals -> 2 survivors left (human + 1 rival)
      const b2 = await t.page.evaluate(() => {
        const r = TR_APP.App.race;
        let drained = 0;
        for (const k of r.karts) if (!k.human && drained < 6) { k.water.gal = 0; drained++; }
        __game.step(3);
        return { alive: r.karts.filter((k) => !k.out).length, audio: __game.getState().audio };
      });
      t.equal(b2.alive, 2, 'Water Fight reduced to 2 survivors');
      t.equal(b2.audio.intensity, 1, 'Water Fight lifts intensity to 1 at 2 survivors');
      t.equal(b2.audio.phase, 'pressure', 'Water Fight enters pressure phase at 2 survivors');

      const bBar = await waitNextBar(t.page);
      t.equal(bBar.kit.info.last.bpm, +(116 * 1.08).toFixed(2), 'Water Fight pressure bar runs +8% faster');
      t.equal(bBar.kit.info.last.perc2, true, 'Water Fight pressure bar enables perc2');
      t.equal(bBar.kit.info.last.lift, true, 'Water Fight pressure bar lifts lead octave');

      const bPr = await pauseAndResume(t);
      t.equal(bPr.paused.audio.intensity, 1, 'Water Fight Pause retains intensity 1');
      t.equal(bPr.resumed.audio.intensity, 1, 'Water Fight Resume retains intensity 1');

      // Drain last rival -> human wins -> single finish:1, Results resets intensity to 0
      const bWin = await t.page.evaluate(() => {
        const r = TR_APP.App.race;
        const cue0 = __game.getState().audio.cueN;
        for (const k of r.karts) if (!k.human && !k.out) k.water.gal = 0;
        for (let i = 0; i < 30 && r.phase !== 'done'; i++) __game.step(1);
        const recent = __game.getState().audio.cues.slice(-Math.max(1, __game.getState().audio.cueN - cue0));
        return { phase: r.phase, recent, audio: __game.getState().audio };
      });
      t.equal(bWin.phase, 'done', 'Water Fight win settled');
      t.equal(bWin.audio.resolution, 'win', 'Water Fight win resolution=win');
      t.equal(bWin.recent.filter((c) => c === 'finish:1').length, 1, 'Water Fight win played finish:1 once');
      t.equal(bWin.audio.intensity, 0, 'Water Fight Results resets intensity to 0');

      // B. Water Fight: final 30 s with >2 survivors -> lifts once; timeout 2nd plays non-win finish:4
      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', team: 'engine-six', count: 8, seed: 12 });
      await t.waitIdle(10000);
      await t.game('act', 'skipCountdown');
      const b30 = await t.page.evaluate(() => {
        const r = TR_APP.App.race, me = r.karts[r.player];
        r.time = r.battle.secs - 31;
        __game.step(2);
        const before30 = __game.getState().audio.intensity;
        r.time = r.battle.secs - 29.8;
        __game.step(2);
        const at30 = __game.getState().audio;
        // Timeout with human behind on water -> finish:4, no win
        me.water.gal = 12;
        for (const k of r.karts) if (!k.human) k.water.gal = 32;
        const cue0 = __game.getState().audio.cueN;
        r.time = r.battle.secs - 0.01;
        for (let i = 0; i < 15 && r.phase !== 'done'; i++) __game.step(1);
        const recent = __game.getState().audio.cues.slice(-Math.max(1, __game.getState().audio.cueN - cue0));
        return { alive: r.karts.filter((k) => !k.out).length, before30, at30, recent, after: __game.getState().audio };
      });
      t.expect(b30.alive > 2, `>2 survivors at 30s mark (${b30.alive})`);
      t.equal(b30.before30, 0, '31s left stays calm');
      t.equal(b30.at30.intensity, 1, '<=30s left lifts intensity to 1');
      t.equal(b30.at30.phase, 'pressure', '<=30s left enters pressure phase');
      t.equal(b30.after.resolution, 'finish', 'timeout 2nd resolves as non-win finish');
      t.expect(b30.recent.includes('finish:4') && !b30.recent.includes('finish:1'), `timeout 2nd played finish:4 without win cue (${b30.recent})`);
      t.equal(b30.after.intensity, 0, 'Water Fight timeout Results resets intensity to 0');

      // C. Water Fight: human eliminated OUT early -> stays calm through 2 survivors & <=30s, ZERO win/finish cue on settle
      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', team: 'engine-six', count: 8, seed: 13 });
      await t.waitIdle(10000);
      await t.game('act', 'skipCountdown');
      const bOut = await t.page.evaluate(() => {
        const r = TR_APP.App.race, me = r.karts[r.player];
        me.water.gal = 0;
        __game.step(3); // human OUT
        const cueAfterOut = __game.getState().audio.cueN;
        // Reduce remaining rivals to 2 AND enter final 30s -> eliminated human must stay calm
        let drained = 0;
        for (const k of r.karts) if (!k.human && !k.out && drained < 5) { k.water.gal = 0; drained++; }
        r.time = r.battle.secs - 20;
        __game.step(5);
        const mid = { out: me.out, alive: r.karts.filter((k) => !k.out).length, audio: __game.getState().audio };
        // Finish battle (1 rival survives)
        for (const k of r.karts) if (!k.human && !k.out) { k.water.gal = 0; break; }
        for (let i = 0; i < 30 && r.phase !== 'done'; i++) __game.step(1);
        const delta = __game.getState().audio.cueN - cueAfterOut;
        const recent = delta > 0 ? __game.getState().audio.cues.slice(-delta) : [];
        return { mid, phase: r.phase, recent, after: __game.getState().audio };
      });
      t.equal(bOut.mid.out, true, 'human eliminated early');
      t.equal(bOut.mid.alive, 2, '2 surviving rivals while human spectates');
      t.equal(bOut.mid.audio.intensity, 0, 'OUT human never escalates intensity on 2 rivals or <=30s');
      t.equal(bOut.phase, 'done', 'Water Fight OUT settled');
      t.equal(bOut.after.resolution, 'out', 'OUT resolution recorded');
      t.expect(!bOut.recent.some((c) => c.startsWith('finish') || c === 'cheer'), `OUT human earns zero win/finish cues (${bOut.recent})`);
      t.equal(bOut.after.intensity, 0, 'OUT Results keeps intensity 0');

      // D. Mute + reload persistence + full-volume offline peak check (< 0.95)
      await t.game('scene', 'title');
      await t.waitFrames(2);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.waitFrames(4);
      const mutedBefore = await t.page.evaluate(() => __game.getState().audio);
      t.equal(mutedBefore.on, false, 'master Sound muted');
      t.expect(mutedBefore.mix.master < 0.01, `master bus silenced (${mutedBefore.mix.master})`);

      await t.reload();
      await unlockAudio(t);
      const mutedAfter = await t.page.evaluate(() => __game.getState().audio);
      t.equal(mutedAfter.on, false, 'mute setting persists across reload');
      t.expect(mutedAfter.mix.master < 0.01, `master bus stays silent after reload (${mutedAfter.mix.master})`);

      // Restore sound & verify full-volume offline peak < 0.95 for march and rag at intensity 1
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'true' });
      const peaks = await t.page.evaluate(async () => ({
        march: (await __game.audioRender('mix:march', 8, false, [1], 1)).peak,
        rag: (await __game.audioRender('mix:rag', 8, false, [1], 1)).peak,
      }));
      t.expect(peaks.march < 0.95, `full-volume mix:march@1 peak ${peaks.march} < 0.95`);
      t.expect(peaks.rag < 0.95, `full-volume mix:rag@1 peak ${peaks.rag} < 0.95`);
    },
  },
];
