// W4-B08 (W6-S2-07 / s2-fact-recall): Live desktop + mobile verification that a first-run
// tip hiding the READY course fact preserves it until actually shown, lets Pause recall both
// the skipped fact and the most recent passed landmark without repeated pauses or Settings
// round-trips consuming unrelated facts or interrupting the race, and keeps urgent race cues
// dominant over .hud-fact and .hud-lm.
import fs from 'node:fs';
import path from 'node:path';
import { factAt, LANDMARK_NAMES } from '../src/js/data/facts.js';

const SHOT_ROOT = process.env.W4_B08_SHOT_DIR || '';
const SAVE_KEY = 'hsg-tub-rally-v1';

async function saveShot(t, name) {
  await t.shot(name, { wait: false });
  if (!SHOT_ROOT) return;
  const dir = path.join(SHOT_ROOT, 'facts', t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function bootFresh(t, savePatch = null) {
  await t.waitIdle(12000);
  await t.page.evaluate(([k, patch]) => {
    localStorage.clear();
    if (patch) localStorage.setItem(k, JSON.stringify(patch));
  }, [SAVE_KEY, savePatch]);
  await t.reload();
  await t.waitIdle(12000);
}

async function pauseByInput(t) {
  if (t.viewport === 'mobile') {
    await t.page.locator('#t-pause').click();
  } else {
    await t.page.keyboard.press('Escape');
  }
  await t.page.waitForFunction(() => document.body.dataset.screen === 'pause', null, { timeout: 6000 });
  await t.waitFrames(2);
}

async function resumeByInput(t) {
  await t.page.locator('.panel.pause [data-act="resume"]').click();
  await t.page.waitForFunction(() => !document.body.dataset.screen, null, { timeout: 6000 });
  await t.waitFrames(2);
}

async function readPauseState(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('.panel.pause');
    const factEl = panel?.querySelector('.fact-line');
    const lmEl = panel?.querySelector('#pause-landmark');
    const pr = panel?.getBoundingClientRect();
    const fr = factEl?.getBoundingClientRect();
    const lr = lmEl?.getBoundingClientRect();
    return {
      screen: document.body.dataset.screen || null,
      activeAct: document.activeElement?.dataset?.act || null,
      fact: factEl?.textContent || '',
      landmark: lmEl?.textContent || '',
      fitsFact: !!(pr && fr && fr.left >= pr.left - 1 && fr.right <= pr.right + 1 && factEl.scrollWidth <= factEl.clientWidth + 1),
      fitsLandmark: !lmEl || !!(pr && lr && lr.left >= pr.left - 1 && lr.right <= pr.right + 1 && lmEl.scrollWidth <= lmEl.clientWidth + 1),
      panelBottomOk: !!(pr && pr.bottom <= innerHeight + 1),
      facts: window.__game.getState().facts,
      raceTime: window.__game.getState().race?.time ?? null,
    };
  });
}

export const tests = [
  {
    name: 'w4-b08 W6-S2-07 (s2-fact-recall): fresh heat tip suppresses READY fact, Pause recalls skipped fact and latest passed landmark without repeat burn, urgent cues dominate',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      await bootFresh(t); // seenIntro: false (fresh player -> tips visible at READY)

      // 1. Fresh heat with tips visible at READY on Bathhouse Row
      await t.game('newGame', {
        track: 'bathhouse-row',
        team: 'engine-six',
        classId: 'soak',
        mode: 'quick',
        laps: 2,
        seed: 42,
        paused: true,
      });
      await page.evaluate(async () => {
        window.__game.step(3); // tipStep opens the launch tip at READY
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      });

      const f0 = factAt('bathhouse-row', 0).t;
      const readyState = await page.evaluate(() => {
        const tip = document.querySelector('.hud-tip');
        const fact = document.querySelector('.hud-fact');
        const st = window.__game.getState();
        return {
          tipVisible: !!(tip && !tip.hidden && getComputedStyle(tip).display !== 'none'),
          tipText: tip?.querySelector('span')?.textContent || '',
          factClassShow: !!fact?.classList.contains('show'),
          factDisplay: fact ? getComputedStyle(fact).display : 'none',
          facts: st.facts,
          racePhase: st.race?.phase,
          raceTime: st.race?.time,
        };
      });
      t.equal(readyState.racePhase, 'countdown', 'fresh heat starts in READY countdown');
      t.equal(readyState.tipVisible, true, `first-run launch tip visible at READY (${readyState.tipText})`);
      t.equal(readyState.factClassShow, false, 'HUD fact class suppressed while tip is active');
      t.equal(readyState.factDisplay, 'none', 'HUD fact computed display is none while tip is active');
      t.equal(readyState.facts.current, f0, 'course fact 0 retained as current candidate');
      t.equal(readyState.facts.shown, false, 'suppressed fact not falsely marked shown');
      t.equal(readyState.facts.cursor, 0, 'fact cursor remains at 0 before fact is shown');
      await saveShot(t, 'ready-tip-suppresses-fact');

      // 2. Pause during suppressed fact -> recalls skipped fact f0, focuses Resume, advances cursor once
      await pauseByInput(t);
      const p1 = await readPauseState(page);
      t.equal(p1.screen, 'pause', 'Pause opens during countdown');
      t.equal(p1.activeAct, 'resume', 'focus lands on Resume');
      t.equal(p1.fact, f0, 'Pause recalls the exact suppressed READY course fact');
      t.equal(p1.landmark, '', 'no landmark recalled before passing any landmark');
      t.equal(p1.fitsFact, true, 'recalled fact fits inside Pause panel without overflow');
      t.equal(p1.panelBottomOk, true, 'Pause panel fits viewport height');
      t.equal(p1.facts.cursor, 1, 'recalling suppressed fact advances cursor once to 1');
      t.equal(p1.facts.shown, true, 'recalled fact now marked shown');
      await saveShot(t, 'pause-recalls-suppressed-fact');

      // 3. Settings -> Back and a repeated Pause do NOT consume unrelated facts
      await page.locator('.panel.pause [data-act="settings"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'settings', null, { timeout: 6000 });
      await page.locator('.panel.settings [data-act="back"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'pause', null, { timeout: 6000 });
      await t.waitFrames(2);
      const afterSettings = await readPauseState(page);
      t.equal(afterSettings.fact, f0, 'Settings -> Back preserves recalled fact verbatim');
      t.equal(afterSettings.activeAct, 'settings', 'Settings -> Back restores focus onto Settings trigger');
      t.equal(afterSettings.facts.cursor, 1, 'Settings -> Back consumes zero facts');

      await resumeByInput(t);
      await pauseByInput(t);
      const p2 = await readPauseState(page);
      t.equal(p2.fact, f0, 'repeated Pause keeps the same recalled fact');
      t.equal(p2.activeAct, 'resume', 'repeated Pause focuses Resume');
      t.equal(p2.facts.cursor, 1, 'repeated Pause consumes zero unrelated facts');
      await resumeByInput(t);

      // 4. Advance into race past Fordyce, then past Buckstaff; verify urgent warning dominates .hud-lm
      const driveInfo = await page.evaluate(async () => {
        const a = window.TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
        // Clear resume hold and countdown cleanly so race is live
        a.resumeT = 0;
        r.phase = 'race';
        r.time = 3.2;
        if (window.TR_TEACH?.tipVisible?.()) window.TR_TEACH.tipSkip();
        const lms = (tr.json.landmarks || []).filter((l) => l.id === 'fordyce' || l.id === 'buckstaff').sort((x, y) => x.s - y.s);
        const passLm = (lm) => {
          const p0 = tr.point(lm.s - 3, 0);
          Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: lm.s - 3, lap: 1, lapMax: 1, vf: 15 });
          a.lmS = lm.s - 3;
          for (let step = 0; step < 30 && me.s <= lm.s + 0.5; step++) window.__game.step(1);
        };
        for (const lm of lms) passLm(lm);
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        const lmEl = document.querySelector('.hud-lm');
        const lmOnAfterPass = !!(lmEl?.classList.contains('show') && getComputedStyle(lmEl).display !== 'none');
        const lmTextAfterPass = lmEl?.textContent || '';

        // Urgent race cue dominance: while .hud-warn is visible, .hud-lm must yield (display: none)
        const warnEl = document.querySelector('.hud-warn');
        const prevWarnHidden = warnEl.hidden;
        warnEl.dataset.edge = 'behind';
        warnEl.hidden = false;
        await new Promise(requestAnimationFrame);
        const lmDisplayUnderWarn = getComputedStyle(lmEl).display;
        warnEl.hidden = prevWarnHidden;
        warnEl.dataset.edge = '';
        await new Promise(requestAnimationFrame);

        return {
          lmOrder: lms.map((l) => l.id),
          lmOnAfterPass,
          lmTextAfterPass,
          lmDisplayUnderWarn,
          sBeforePause: +me.s.toFixed(2),
          galBeforePause: +me.water.gal.toFixed(2),
          timeBeforePause: +r.time.toFixed(3),
          facts: window.__game.getState().facts,
        };
      });
      const lastLmId = driveInfo.lmOrder[driveInfo.lmOrder.length - 1];
      const expectedLm = LANDMARK_NAMES[lastLmId];
      t.equal(driveInfo.lmOrder.length, 2, 'crossed both Fordyce and Buckstaff on Bathhouse Row');
      t.equal(driveInfo.lmOnAfterPass, true, 'HUD landmark caption displayed on first pass');
      t.equal(driveInfo.lmTextAfterPass, expectedLm, `HUD landmark named latest landmark (${expectedLm})`);
      t.equal(driveInfo.lmDisplayUnderWarn, 'none', 'urgent incoming warning dominates and hides .hud-lm');
      t.equal(driveInfo.facts.landmark, expectedLm, 'fact deck tracked latest passed landmark');
      await saveShot(t, 'after-landmark-race');

      // 5. Pause just after landmark -> recalls BOTH skipped fact AND latest passed landmark without advancing cursor
      await pauseByInput(t);
      const p3 = await readPauseState(page);
      t.equal(p3.screen, 'pause', 'Pause opens after landmark');
      t.equal(p3.activeAct, 'resume', 'focus on Resume after landmark Pause');
      t.equal(p3.fact, f0, 'skipped fact remains available in Pause after landmark');
      t.equal(p3.landmark, `Last landmark: ${expectedLm}`, 'Pause recalls latest passed landmark');
      t.equal(p3.fitsFact && p3.fitsLandmark && p3.panelBottomOk, true, 'Pause fact + landmark fit cleanly on screen');
      t.equal(p3.facts.cursor, 1, 'post-landmark Pause consumes zero unrelated facts');
      await saveShot(t, 'pause-after-landmark');

      // 6. Resume cleanly without interrupting the race, and verify another repeat Pause still consumes zero facts
      await resumeByInput(t);
      const afterResume = await page.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, me = r.karts[r.player];
        return {
          scene: a.scene,
          paused: a.paused,
          s: +me.s.toFixed(2),
          gal: +me.water.gal.toFixed(2),
          time: +r.time.toFixed(3),
          facts: window.__game.getState().facts,
        };
      });
      t.equal(afterResume.scene, 'race', 'resumed directly into live race');
      t.equal(afterResume.paused, false, 'unpaused cleanly');
      t.expect(Math.abs(afterResume.s - driveInfo.sBeforePause) < 0.05, 'race progress uninterrupted by Pause recall');
      t.expect(Math.abs(afterResume.gal - driveInfo.galBeforePause) < 0.05, 'tub water uninterrupted by Pause recall');
      t.expect(Math.abs(afterResume.time - driveInfo.timeBeforePause) < 0.05, 'race clock uninterrupted by Pause recall');

      await pauseByInput(t);
      const p4 = await readPauseState(page);
      t.equal(p4.fact, f0, 'repeat post-landmark Pause keeps recalled fact');
      t.equal(p4.landmark, `Last landmark: ${expectedLm}`, 'repeat post-landmark Pause keeps latest landmark');
      t.equal(p4.facts.cursor, 1, 'repeat post-landmark Pause consumes zero facts');

      // 7. Parity with S2-25 when tips are hidden (seenIntro: true): HUD shows fact at READY, Pause shows a distinct next fact
      await bootFresh(t, {
        v: 1,
        settings: { sound: false, music: false, ambience: false, seenIntro: true },
      });
      await t.game('newGame', {
        track: 'park-avenue',
        team: 'engine-six',
        classId: 'soak',
        mode: 'quick',
        laps: 1,
        seed: 7,
        paused: true,
      });
      await page.evaluate(async () => {
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      });
      const shownHud = await page.evaluate(() => ({
        text: document.querySelector('.hud-fact')?.textContent || '',
        shown: document.querySelector('.hud-fact')?.classList.contains('show'),
        facts: window.__game.getState().facts,
      }));
      t.equal(shownHud.shown, true, 'with tips OFF, HUD shows course fact at READY');
      t.equal(shownHud.facts.shown, true, 'visible READY fact is marked shown');
      t.equal(shownHud.facts.cursor, 1, 'visible READY fact advances cursor to 1');
      await pauseByInput(t);
      const pShown = await readPauseState(page);
      t.expect(pShown.fact && pShown.fact !== shownHud.text, 'with tips OFF, Pause shows a different fact than already-shown READY fact');
      t.equal(pShown.facts.cursor, 2, 'Pause advances cursor to 2 when READY fact was already shown');

      t.log('w4-b08-fact-recall ' + JSON.stringify({
        viewport: t.viewport,
        recalledFact: f0,
        lastLandmark: expectedLm,
        cursorAfter4Pauses: p4.facts.cursor,
        lmDisplayUnderWarn: driveInfo.lmDisplayUnderWarn,
      }));
    },
  },
];
