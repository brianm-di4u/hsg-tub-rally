// W3-B05 (W5-S1-04 / flow-arm-commit): live browser verification of inline arm-and-confirm
// guards across paused Grand Prix (with saved prior leg), paused Row Final & active rowResult,
// paused Quick Race, paused solo Time Trial (preserved immediate restart), finished Results,
// GP Standings Quit cup, Controls Reset keys, and replaceCup defaults — desktop + mobile 320x568.
import { TEAMS } from '../src/js/data/teams.js';
import { CUP_BY_ID } from '../src/js/data/cups.js';

const CUP_KEY = 'hsg-tub-rally-cup-v1';
const SAVE_KEY = 'hsg-tub-rally-v1';

function buildSavedLeg1Cup() {
  const POINTS = [10, 8, 6, 5, 4, 3, 2, 1];
  const team = 'engine-six';
  const rivals = TEAMS.filter((t) => t.id !== team).slice(0, 7).map((t) => t.id);
  const all = [team, ...rivals];
  const table = Object.fromEntries(all.map((id, i) => [id, { team: id, human: id === team, points: POINTS[i], clean: i === 0 ? 1 : 0, bribes: i === 0 ? 2 : 1 }]));
  table[team].points += 1;
  return {
    v: 1, id: 'arm-cup-1', revision: 'arm-rev-1', cup: 'bathhouse', name: CUP_BY_ID.bathhouse.name,
    tracks: [...CUP_BY_ID.bathhouse.tracks], round: 0, table, rivals, team, classId: 'soak', seed: 11,
  };
}

async function seedAndBoot(t) {
  const page = t.page, mobile = t.viewport === 'mobile';
  await t.waitIdle(12000);
  if (mobile) await page.setViewportSize({ width: 320, height: 568 });
  const cup = buildSavedLeg1Cup();
  await page.evaluate(([sk, ck, c]) => {
    localStorage.removeItem(sk);
    localStorage.setItem(ck, JSON.stringify(c));
  }, [SAVE_KEY, CUP_KEY, cup]);
  await t.reload();
  await t.waitIdle(12000);
  return page.evaluate((ck) => localStorage.getItem(ck), CUP_KEY);
}

async function pauseNow(t) {
  if (t.viewport === 'mobile') await t.page.locator('#t-pause').click();
  else await t.page.keyboard.press('Escape');
  await t.page.waitForFunction(() => document.body.dataset.screen === 'pause', null, { timeout: 10000 });
}

async function waitRaceFrozen(t) {
  await t.page.waitForFunction(() => {
    if (window.__game.getState().scene !== 'race' || !window.__game.isIdle() || document.body.dataset.screen) return false;
    window.TR_APP.App.testPaused = true;
    return true;
  }, null, { timeout: 20000 });
}

async function armState(page, act) {
  return page.evaluate((a) => {
    const b = document.querySelector(`[data-act="${a}"]`);
    const n = document.querySelector('[data-arm-note]');
    const ae = document.activeElement;
    const br = b?.getBoundingClientRect();
    const nr = n?.getBoundingClientRect();
    return {
      screen: document.body.dataset.screen || null,
      scene: window.__game.getState().scene,
      paused: window.__game.getState().paused,
      armed: b?.dataset?.armed || null,
      label: b?.textContent?.trim() || null,
      describedBy: b?.getAttribute('aria-describedby') || null,
      note: n?.textContent?.trim() || null,
      focusAct: ae?.dataset?.act || null,
      btnRect: br ? { top: br.top, bottom: br.bottom, left: br.left, right: br.right } : null,
      noteRect: nr ? { top: nr.top, bottom: nr.bottom, left: nr.left, right: nr.right } : null,
      vw: window.innerWidth, vh: window.innerHeight,
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    };
  }, act);
}

async function holdEnter(page, act) {
  await page.locator(`[data-act="${act}"]`).focus();
  await page.keyboard.down('Enter');
  await page.evaluate(() => {
    const el = document.activeElement || window;
    for (let i = 0; i < 4; i++) {
      el.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', repeat: true, bubbles: true, cancelable: true }));
    }
  });
}

export const tests = [
  {
    name: 'w3-b05 W5-S1-04 part 1: paused GP (saved prior leg), replaceCup default, active rowResult & paused Row Final',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      const cupRaw = await seedAndBoot(t);

      // 1. Paused Grand Prix with saved prior leg
      await page.locator('[data-act="continueCup"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'standings', null, { timeout: 10000 });
      await page.locator('[data-act="nextRace"]').click();
      await waitRaceFrozen(t);
      await t.game('act', 'skipCountdown');
      await t.game('step', 30);
      await pauseNow(t);
      const gpTimeBefore = (await t.state()).race.time;

      const gpActs = await page.evaluate(() => [...document.querySelectorAll('.panel.pause [data-act]')].map((b) => b.dataset.act));
      t.equal(gpActs, ['resume', 'help', 'settings', 'restart', 'quit'], 'non-solo Pause separates reversible actions from armed destructive actions');

      // First press of Restart race arms inline without restarting
      await page.locator('[data-act="restart"]').click();
      const gpArm = await armState(page, 'restart');
      t.log('gp-pause-arm-restart ' + JSON.stringify(gpArm));
      t.equal(gpArm.screen, 'pause', 'first press keeps Pause open');
      t.equal(gpArm.armed, '1', 'Restart race is armed');
      t.equal(gpArm.label, 'Restart race? Press again', 'armed button label names second press');
      t.equal(gpArm.describedBy, 'arm-note', 'armed button references inline consequence note');
      t.expect(/restarts race 2.*Earlier cup legs stay saved/i.test(gpArm.note || ''), 'consequence note names leg 2 restart and saved cup legs: ' + gpArm.note);
      t.expect(!gpArm.overflowX && gpArm.noteRect && gpArm.noteRect.top >= 0 && gpArm.noteRect.bottom <= gpArm.vh, 'arm note fits viewport cleanly: ' + JSON.stringify(gpArm.noteRect));
      t.equal((await t.state()).race.time, gpTimeBefore, 'first press does not restart the race');
      await t.shot('w3-b05-arm-pause-gp');
      await t.checkLayout({ allowScrollY: true });

      // Moving focus away disarms cleanly
      await page.locator('[data-act="settings"]').focus();
      const gpDisarmed = await armState(page, 'restart');
      t.equal(gpDisarmed.armed, null, 'focus departure disarms Restart race');
      t.equal(gpDisarmed.label, 'Restart race', 'label restored after focus departure');
      t.equal(gpDisarmed.note, null, 'consequence note removed on disarm');

      // Held Enter (initial keydown + 4 key repeats) arms on initial press and NEVER confirms while held
      await holdEnter(page, 'restart');
      const gpHeld = await armState(page, 'restart');
      t.equal(gpHeld.screen, 'pause', 'held Enter repeat cannot confirm armed Restart race');
      t.equal(gpHeld.armed, '1', 'held Enter leaves button armed');
      t.equal((await t.state()).race.time, gpTimeBefore, 'race time unchanged during held Enter');
      await page.keyboard.up('Enter');
      // Second independent Enter press commits the restart
      await page.keyboard.press('Enter');
      await waitRaceFrozen(t);
      t.expect((await t.state()).race.time < 0, 'second independent Enter commits GP race 2 restart into countdown');
      t.equal(await page.evaluate((ck) => localStorage.getItem(ck), CUP_KEY), cupRaw, 'saved cup slot stays intact after GP leg restart');

      // Re-pause GP -> arm Quit to title -> Escape disarms WITHOUT resuming -> blur & hostHold disarm -> deliberate 2nd press returns to Title with Continue intact
      await t.game('act', 'skipCountdown');
      await t.game('step', 10);
      await pauseNow(t);
      await page.locator('[data-act="quit"]').click();
      const gpQuitArm = await armState(page, 'quit');
      t.expect(gpQuitArm.armed === '1' && /Saved cup stays on Continue/i.test(gpQuitArm.note || ''), 'GP Pause Quit names saved-cup continuity: ' + gpQuitArm.note);
      await page.keyboard.press('Escape');
      const afterEsc = await armState(page, 'quit');
      t.equal(afterEsc.screen, 'pause', 'Escape disarms armed Quit without resuming race');
      t.equal(afterEsc.armed, null, 'Quit disarmed by Escape');
      t.equal(afterEsc.focusAct, 'quit', 'Escape keeps focus on disarmed Quit button');

      // Re-arm -> blur disarms
      await page.locator('[data-act="quit"]').click();
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      t.equal((await armState(page, 'quit')).armed, null, 'window blur disarms armed Quit');

      // Re-arm -> hostHold disarms
      await page.locator('[data-act="quit"]').click();
      t.equal((await armState(page, 'quit')).armed, '1', 'Quit armed before hostHold');
      await t.game('act', 'hostHold', true);
      t.equal((await armState(page, 'quit')).armed, null, 'hostHold disarms armed Quit');
      await t.game('act', 'hostHold', false);

      // Deliberate 2-press Quit to title preserves saved cup & Continue cup
      await page.locator('[data-act="quit"]').click();
      await page.locator('[data-act="quit"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 10000 });
      t.equal(await page.evaluate((ck) => localStorage.getItem(ck), CUP_KEY), cupRaw, 'saved cup preserved on GP Pause Quit');
      t.expect(await page.locator('[data-act="continueCup"]').isVisible(), 'Continue cup stays visible on Title');

      // Verify replaceCup still defaults to Keep my cup
      await t.game('act', 'menu', 'gp');
      await t.game('act', 'menu', 'teamOk');
      await t.game('act', 'menu', 'cls', { id: 'soak' });
      await t.game('act', 'menu', 'cup', { id: 'bathhouse' });
      await page.waitForFunction(() => document.body.dataset.screen === 'replaceCup', null, { timeout: 10000 });
      t.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'Keep my cup', 'replaceCup still focuses Keep my cup by default');
      await page.locator('[data-back]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 10000 });
      t.equal(await page.evaluate(() => document.activeElement?.dataset?.act), 'continueCup', 'Keep my cup returns to Title with Continue cup focused');

      // 2. Rules of the Row: active rowResult (before Final) & paused Final (including pointer switch from armed Restart to Quit)
      await t.game('act', 'menu', 'row');
      await t.game('act', 'menu', 'teamOk');
      await t.game('act', 'menu', 'cls', { id: 'soak' });
      await page.waitForFunction(() => document.body.dataset.screen === 'rowIntro', null, { timeout: 10000 });
      await page.locator('[data-act="rowStart"]').click();
      await waitRaceFrozen(t);
      await page.evaluate(() => {
        const r = window.TR_APP.App.race;
        r.phase = 'race'; r.time = 30;
        r.karts.forEach((o) => { o.stopDone = { 0: true, 1: true, 2: true }; o.finished = true; o.finishT = o.human ? 30 : 32; o.rowStarted = true; o.rowDist = r.row.len + 1; });
        window.__game.step(1);
      });
      await page.waitForFunction(() => document.body.dataset.screen === 'rowResult', null, { timeout: 10000 });
      await page.keyboard.press('Escape');
      t.equal(await page.evaluate(() => document.body.dataset.screen), 'rowResult', 'Escape cannot abandon active Row bracket before Final');
      await page.locator('[data-act="quit"]').click();
      const rrArm = await armState(page, 'quit');
      t.expect(rrArm.armed === '1' && /before the Final/i.test(rrArm.note || ''), 'active rowResult Title arms inline: ' + rrArm.note);
      await page.locator('[data-act="rowFinal"]').focus();
      t.equal((await armState(page, 'quit')).armed, null, 'focusing Race the final disarms rowResult Title');

      // Launch Final -> pause -> arm Restart race -> directly click Quit to title (pointer switch must not drop click) -> confirm 2nd press -> Title
      await page.locator('[data-act="rowFinal"]').click();
      await waitRaceFrozen(t);
      await t.game('act', 'skipCountdown');
      await t.game('step', 15);
      await pauseNow(t);
      await page.locator('[data-act="restart"]').click();
      const rowArm = await armState(page, 'restart');
      t.log('row-final-arm ' + JSON.stringify(rowArm));
      t.expect(rowArm.armed === '1' && /live Final/i.test(rowArm.note || ''), 'Row Final Pause restart names live Final: ' + rowArm.note);
      t.expect(!rowArm.overflowX && rowArm.noteRect && rowArm.noteRect.top >= 0 && rowArm.noteRect.bottom <= rowArm.vh, 'Row Final arm note fits viewport cleanly');
      await t.shot('w3-b05-arm-pause-row-final');
      await t.checkLayout({ allowScrollY: true });
      await page.locator('[data-act="quit"]').click();
      const rowQuitArm = await armState(page, 'quit');
      t.expect(rowQuitArm.armed === '1' && /live Final.*discards the bracket/i.test(rowQuitArm.note || ''), 'direct pointer click switches arm cleanly to Row Final Quit: ' + rowQuitArm.note);
      await page.locator('[data-act="quit"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 10000 });
    },
  },
  {
    name: 'w3-b05 W5-S1-04 part 2: Quick Pause & completed Results, solo Time Trial immediate restart, Standings Quit cup & Controls Reset keys',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      const cupRaw = await seedAndBoot(t);

      // 3. Paused Quick Race: Backspace cancel disarms; completed Results Race again stays immediate (1 press)
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', laps: 1, seed: 14, autoplay: true, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('step', 10);
      await pauseNow(t);
      await page.locator('[data-act="quit"]').click();
      t.expect((await armState(page, 'quit')).armed === '1', 'Quick Race Pause quit arms');
      await page.keyboard.press('Backspace');
      t.equal((await armState(page, 'quit')).armed, null, 'Backspace disarms Quick Race Pause quit');
      t.equal((await t.state()).screen, 'pause', 'Backspace disarm keeps Pause open');
      await page.locator('[data-act="resume"]').click();
      await page.evaluate(() => { window.TR_APP.App.resumeT = 0; window.TR_APP.App.testPaused = true; });
      await t.stepUntil((st) => st.race.phase === 'done', { max: 60 * 300, chunk: 600, label: 'quick finish' });
      await page.waitForFunction(() => document.body.dataset.screen === 'results', null, { timeout: 10000 });
      await page.locator('[data-act="restart"]').click();
      await waitRaceFrozen(t);
      t.expect((await t.state()).race.phase === 'countdown', 'completed Results Race again replays immediately on 1 press');

      // 4. Paused solo Time Trial: Restart race stays immediate (1 press, top of Pause), Quit to title still arms
      await t.game('newGame', { mode: 'timetrial', track: 'bathhouse-row', team: 'engine-six', classId: 'scald', laps: 3, seed: 15, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('step', 20);
      await pauseNow(t);
      const ttTimeBefore = (await t.state()).race.time;
      const ttActs = await page.evaluate(() => [...document.querySelectorAll('.panel.pause [data-act]')].map((b) => b.dataset.act));
      t.equal(ttActs, ['resume', 'restart', 'help', 'settings', 'quit'], 'solo Time Trial keeps immediate Restart race next to Resume');
      await page.locator('[data-act="restart"]').click();
      await waitRaceFrozen(t);
      t.expect((await t.state()).race.time < ttTimeBefore && (await t.state()).race.phase === 'countdown', 'solo Time Trial Pause Restart race commits immediately on 1 press');
      await t.game('act', 'skipCountdown');
      await t.game('step', 5);
      await pauseNow(t);
      await page.locator('[data-act="quit"]').click();
      const ttQuitArm = await armState(page, 'quit');
      t.expect(ttQuitArm.armed === '1' && /Time Trial run/i.test(ttQuitArm.note || ''), 'solo Time Trial Pause Quit still arms inline: ' + ttQuitArm.note);
      await page.locator('[data-act="quit"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 10000 });

      // 5. GP Standings Quit cup: arms inline with consequence note AND disarms on focus departure
      await page.locator('[data-act="continueCup"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'standings', null, { timeout: 10000 });
      await page.locator('[data-act="quitCup"]').click();
      const stArm = await armState(page, 'quitCup');
      t.log('standings-quitcup-arm ' + JSON.stringify(stArm));
      t.expect(stArm.armed === '1' && /Saved cup stays on Continue/i.test(stArm.note || ''), 'Standings Quit cup arms with continuity copy: ' + stArm.note);
      t.expect(!stArm.overflowX && stArm.noteRect && stArm.noteRect.top >= 0 && stArm.noteRect.bottom <= stArm.vh, 'Standings arm note fits viewport cleanly');
      await t.shot('w3-b05-arm-standings-quitcup');
      await t.checkLayout({ allowScrollY: true });
      await page.locator('[data-act="nextRace"]').focus();
      t.equal((await armState(page, 'quitCup')).armed, null, 'moving focus to Next race disarms Quit cup cleanly');
      await page.locator('[data-act="quitCup"]').click();
      await page.locator('[data-act="quitCup"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 10000 });

      // 6. Controls Reset keys: remap Hop -> Z, first press arms without clearing keys, focus leave disarms, held Enter stays armed, 2nd press resets defaults & preserves cup
      await page.locator('[data-act="settings"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'settings', null, { timeout: 10000 });
      await page.locator('[data-act="controls"]').click();
      await t.waitIdle(12000);
      await page.waitForFunction(() => document.body.dataset.screen === 'controls', null, { timeout: 10000 });
      await page.locator('[data-a="hop"]').click();
      await page.keyboard.press('KeyZ');
      t.equal(JSON.stringify((await t.state()).bindings.hop), '["KeyZ"]', 'Hop rebound to Z');

      await page.locator('[data-act="rebindReset"]').click();
      const rkArm = await armState(page, 'rebindReset');
      t.log('controls-reset-arm ' + JSON.stringify(rkArm));
      t.equal(rkArm.armed, '1', 'Reset keys arms on first press');
      t.equal(rkArm.label, 'Reset keys? Press again', 'Reset keys armed label');
      t.expect(/default driving keys.*Saved progress stays/i.test(rkArm.note || ''), 'Reset keys note names default keys and saved progress: ' + rkArm.note);
      t.expect(!rkArm.overflowX && rkArm.noteRect && rkArm.noteRect.top >= 0 && rkArm.noteRect.bottom <= rkArm.vh, 'Controls arm note fits viewport cleanly');
      t.equal(JSON.stringify((await t.state()).bindings.hop), '["KeyZ"]', 'custom binding intact while armed');
      await t.shot('w3-b05-arm-controls-reset');
      await t.checkLayout({ allowScrollY: true });

      // Focus departure disarms Reset keys
      await page.locator('[data-act="settings"]').focus();
      t.equal((await armState(page, 'rebindReset')).armed, null, 'focusing Done disarms Reset keys');

      // Held Enter repeat on Reset keys stays armed without resetting
      await holdEnter(page, 'rebindReset');
      t.equal((await armState(page, 'rebindReset')).armed, '1', 'held Enter repeat leaves Reset keys armed');
      t.equal(JSON.stringify((await t.state()).bindings.hop), '["KeyZ"]', 'custom binding survives held Enter repeat');
      await page.keyboard.up('Enter');
      // Second independent Enter press commits reset
      await page.keyboard.press('Enter');
      await t.waitFrames(1);
      const afterReset = await page.evaluate(([sk, ck]) => ({
        keys: JSON.parse(localStorage.getItem(sk) || '{}').settings?.keys ?? null,
        cup: localStorage.getItem(ck),
        hopText: document.querySelector('[data-a="hop"]')?.textContent?.trim(),
      }), [SAVE_KEY, CUP_KEY]);
      t.equal(afterReset.keys, null, 'second independent Enter restores default key bindings');
      t.expect(/Shift or Space/.test(afterReset.hopText || ''), 'Hop row displays default Shift or Space');
      t.equal(afterReset.cup, cupRaw, 'saved cup intact after Reset keys');
    },
  },
];
