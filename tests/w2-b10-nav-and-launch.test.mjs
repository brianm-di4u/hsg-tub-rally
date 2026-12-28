// W2-B10 (W2-S4-01): Lossless one-step Back stack with scroll/focus/draft restoration,
// Mirror focus, abandoned load cancellation, group/value semantics, capture state,
// distinct locked refuse cue, held-input isolation, and binding-aware launch cues.
import { cupFixture } from './cup-fixture.mjs';

const KEY = 'hsg-tub-rally-v1';
const CUP_KEY = 'hsg-tub-rally-cup-v1';

function unlockedSave(extra = {}) {
  return JSON.stringify({
    v: 1,
    settings: {
      sound: true, music: false, ambience: false, volume: 0.6, musicVol: 1,
      res: 'native', quality: 'auto', autoPush: false, steerAssist: false,
      reducedMotion: false, hudScale: 1, keys: null, mirror: false, lefty: false,
      seenIntro: true, seenTips: [], raceLaps: 3, raceItems: true, raceRivals: 7, vibration: false,
      ...(extra.settings || {}),
    },
    unlocked: {
      teams: ['gator-gang'],
      cups: ['bathhouse'],
      classes: ['splash', 'soak', 'scald'],
      mirror: true,
      rec: 2,
      ...(extra.unlocked || {}),
    },
    best: {}, bests: {}, trial: {}, ghosts: {}, cups: {}, cupReceipts: {},
    daily: {}, dailyStreak: { n: 0, last: '' },
    stats: { races: 4, wins: 2, gallonsSpilled: 0, bestStreak: 0 },
    lastTeam: 'engine-six', lastClass: 'soak',
  });
}

function makeGate() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, release: () => resolve() };
}

async function reloadReady(t) {
  await t.page.reload({ waitUntil: 'domcontentloaded' });
  await t.page.waitForFunction(() => window.TR_APP?.App?.ready === true, null, { timeout: 15000 });
  await t.waitIdle(8000);
  await t.waitFrames(3);
}

const activeInfo = (page) => page.evaluate(() => {
  const e = document.activeElement;
  const r = e ? e.getBoundingClientRect() : null;
  const sh = document.querySelector('#screens .sheet');
  const gr = document.querySelector('#screens .team-grid');
  return {
    screen: document.body.dataset.screen || '',
    scene: document.body.dataset.scene || '',
    act: e?.dataset?.act || '',
    id: e?.dataset?.id || '',
    k: e?.dataset?.k || '',
    v: e?.dataset?.v || '',
    a: e?.dataset?.a || '',
    capturing: e?.dataset?.capturing || '',
    text: (e?.textContent || '').trim(),
    visible: !!(r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth),
    sheetScroll: sh ? Math.round(sh.scrollTop) : 0,
    gridScroll: gr ? Math.round(gr.scrollTop) : 0,
    focusedCount: document.querySelectorAll('#screens :focus').length,
  };
});

export const tests = [
  {
    name: 'w2-b10 W2-S4-01 part 1: one-step Back stack, held repeat guard, Mirror focus, draft preservation, Trial/GP/Row/Badge/Pause/Android Back, and locked refuse cue',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const cup = { ...cupFixture(1, 1, 'soak', 'bathhouse'), id: 'gp-b10-keep', revision: 'rev-1', eligible: true, runId: 'run-b10' };
      const cupRaw = JSON.stringify(cup);
      await t.page.evaluate(([k, ck, s, c]) => {
        localStorage.setItem(k, s);
        localStorage.setItem(ck, c);
      }, [KEY, CUP_KEY, unlockedSave(), cupRaw]);
      await reloadReady(t);
      await t.page.keyboard.press('Shift'); // unlock audio

      // 1) Quick Race: choose non-default crew (lather-linen), Splash, 1 lap, Mirror On, scroll to last course
      await t.page.locator('[data-act="quick"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="team"][data-id="lather-linen"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="teamOk"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="cls"][data-id="splash"]').click();
      await t.waitFrames(2);

      // Expand setup on mobile if folded, pick 1 lap, toggle Mirror On
      const setupBtn = t.page.locator('[data-act="raceSetup"]');
      if (await setupBtn.isVisible()) {
        if ((await setupBtn.getAttribute('aria-expanded')) !== 'true') {
          await setupBtn.click();
          await t.waitFrames(2);
        }
      }
      await t.page.locator('[data-act="raceOpt"][data-k="raceLaps"][data-v="1"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="mirror"][data-v="true"]').click();
      await t.waitFrames(2);
      const afterMirror = await activeInfo(t.page);
      t.equal(afterMirror.act, 'mirror', 'Mirror toggle keeps focus on Mirror');
      t.equal(afterMirror.v, 'true', 'Mirror toggle keeps focus on activated chip');
      t.equal(afterMirror.visible, true, 'Mirror chip visible');

      // Scroll course sheet to last course
      await t.page.evaluate(() => {
        const last = document.querySelector('[data-act="course"][data-id="sunset-ridge"]');
        last?.scrollIntoView({ block: 'end' });
      });
      await t.waitFrames(2);

      // Single Escape + held Escape repeats -> retreats EXACTLY ONE step to classes (Splash focused)
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', repeat: false, bubbles: true, cancelable: true }));
        for (let i = 0; i < 5; i++) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', repeat: true, bubbles: true, cancelable: true }));
        }
      });
      await t.waitFrames(3);
      let ai = await activeInfo(t.page);
      t.equal(ai.screen, 'classes', 'Escape retreats exactly one step from courses to classes (no repeat cascade)');
      t.equal(ai.id, 'splash', 'prior class selection (splash) restored to focus');
      t.equal(ai.visible, true, 'restored class button visible');

      // Re-enter courses -> draft (1 lap, Mirror On) survived!
      await t.page.locator('[data-act="cls"][data-id="splash"]').click();
      await t.waitFrames(2);
      const draftOk = await t.page.evaluate(() => ({
        laps: document.querySelector('[data-act="raceOpt"][data-k="raceLaps"][data-v="1"]')?.getAttribute('aria-pressed'),
        mirror: document.querySelector('[data-act="mirror"][data-v="true"]')?.getAttribute('aria-pressed'),
      }));
      t.equal(draftOk.laps, 'true', '1-lap draft survived Back and re-entry');
      t.equal(draftOk.mirror, 'true', 'Mirror On draft survived Back and re-entry');

      // Step Back via Backspace (with repeats) -> classes -> touch Back -> teams -> pad B -> title
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backspace', key: 'Backspace', repeat: false, bubbles: true, cancelable: true }));
        for (let i = 0; i < 4; i++) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backspace', key: 'Backspace', repeat: true, bubbles: true, cancelable: true }));
        }
      });
      await t.waitFrames(3);
      ai = await activeInfo(t.page);
      t.equal(ai.screen, 'classes', 'Backspace retreats one step to classes');

      await t.page.locator('[data-back]').click();
      await t.waitFrames(3);
      ai = await activeInfo(t.page);
      t.equal(ai.screen, 'teams', 'Back from classes restores teams');
      t.equal(ai.id, 'lather-linen', 'selected crew lather-linen restored to focus');
      t.equal(ai.visible, true, 'selected crew visible');

      // Pad B (nav cancel) -> title with Quick Race trigger focused!
      await t.page.evaluate(() => window.TR_APP.App.screens.nav({ cancel: true }));
      await t.waitFrames(3);
      ai = await activeInfo(t.page);
      t.equal(ai.screen, 'title', 'pad B returns from teams to title');
      t.equal(ai.act, 'quick', 'title restores focus to Quick Race trigger');

      // 2) Time Trial skips classes -> Back from courses goes straight to teams
      await t.page.locator('[data-act="timetrial"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="teamOk"]').click();
      await t.page.waitForFunction(() => document.body.dataset.screen === 'courses', null, { timeout: 10000 });
      await t.waitFrames(2);
      await t.page.locator('[data-back]').click();
      await t.waitFrames(3);
      ai = await activeInfo(t.page);
      t.equal(ai.screen, 'teams', 'Trial Back skips class and restores teams');
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);
      ai = await activeInfo(t.page);
      t.equal(ai.screen, 'title', 'Trial teams Back returns to title');
      t.equal(ai.act, 'timetrial', 'title restores Time Trial trigger');

      // 3) GP cups + locked refusal sound + declining cup replacement preserves saved cup
      await t.page.locator('[data-act="gp"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="teamOk"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="cls"][data-id="soak"]').click();
      await t.waitFrames(2);
      t.equal((await activeInfo(t.page)).screen, 'cups', 'GP opens cups');

      // Locked Ouachita Cup -> distinct refuse audio cue + visible lock reason
      const beforeCueN = (await t.state()).audio.cueN;
      await t.page.locator('.ccard[data-act="locked"]').click({ force: true });
      await t.waitFrames(2);
      const lockCheck = await t.page.evaluate((bn) => {
        const a = window.TR_APP.App.audioState();
        const played = a.cues.slice(-(a.cueN - bn));
        return {
          played,
          note: document.querySelector('[data-menu-note]')?.textContent || '',
        };
      }, beforeCueN);
      t.expect(/Ouachita/i.test(lockCheck.note), 'locked cup shows clear reason: ' + lockCheck.note);
      t.expect(lockCheck.played.includes('refuse') && !lockCheck.played.includes('tick'), 'locked choice plays distinct refuse cue: ' + lockCheck.played.join(','));

      // Back from cups -> classes (soak focused), then re-enter cups and decline cup replacement
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);
      ai = await activeInfo(t.page);
      t.equal(ai.screen, 'classes', 'cups Back returns to classes');
      t.equal(ai.id, 'soak', 'classes restores soak focus');
      await t.page.locator('[data-act="cls"][data-id="soak"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="cup"][data-id="bathhouse"]').click();
      await t.waitFrames(2);
      t.equal((await activeInfo(t.page)).screen, 'replaceCup', 'existing cup asks before replacing');
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);
      ai = await activeInfo(t.page);
      t.equal(ai.screen, 'title', 'Keep my cup returns to title');
      t.equal(ai.act, 'continueCup', 'Continue cup is focused');
      t.equal(await t.page.evaluate((ck) => localStorage.getItem(ck), CUP_KEY), cupRaw, 'saved cup remains untouched');

      // 4) Rules of the Row: exposes class, explains Badge crew & zero stops, Back returns to classes
      await t.page.locator('[data-act="row"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="teamOk"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="cls"][data-id="scald"]').click();
      await t.page.waitForFunction(() => document.body.dataset.screen === 'rowIntro', null, { timeout: 10000 });
      await t.waitFrames(2);
      const rowTxt = await t.page.locator('.panel.rowintro').innerText();
      t.expect(/Scald/i.test(rowTxt) && /Battle of the Badge/i.test(rowTxt) && /no judge stops/i.test(rowTxt), 'rowIntro exposes class and Badge exhibition details');
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);
      ai = await activeInfo(t.page);
      t.equal(ai.screen, 'classes', 'rowIntro Back returns to classes');
      t.equal(ai.id, 'scald', 'classes restores scald focus');
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);

      // 5) Paused Settings -> Controls -> Back returns to Settings (scroll preserved) -> Back returns to Pause (still paused!)
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', classId: 'soak', team: 'engine-six', count: 8, laps: 1, seed: 7, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      // Simulate Android Back while steering held -> releases held input & pauses race
      await t.game('backGuard', { android: true, arm: true });
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', key: 'ArrowRight', bubbles: true }));
      });
      await t.page.evaluate(() => history.back());
      await t.page.waitForTimeout(350);
      await t.waitFrames(2);
      const afterAndroidBack = await t.state();
      t.equal(afterAndroidBack.screen, 'pause', 'Android Back pauses ongoing race');
      t.equal(afterAndroidBack.paused, true, 'race is paused after Android Back');
      await t.game('backGuard', { android: false });

      await t.page.locator('[data-act="settings"]').click();
      await t.waitFrames(2);
      await t.page.evaluate(() => {
        const sh = document.querySelector('#screens .sheet');
        if (sh) sh.scrollTop = sh.scrollHeight;
      });
      await t.waitFrames(2);
      const preCtrlScroll = (await activeInfo(t.page)).sheetScroll;
      await t.page.locator('[data-act="controls"]').click();
      await t.page.waitForFunction(() => document.body.dataset.screen === 'controls', null, { timeout: 10000 });
      await t.waitFrames(2);
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);
      ai = await activeInfo(t.page);
      t.equal(ai.screen, 'settings', 'Controls Done returns to Settings');
      t.equal(ai.act, 'controls', 'Settings restores focus to Change keys');
      if (preCtrlScroll > 0) t.expect(ai.sheetScroll >= preCtrlScroll - 24, `Settings scroll preserved (${ai.sheetScroll} vs ${preCtrlScroll})`);
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);
      ai = await activeInfo(t.page);
      t.equal(ai.screen, 'pause', 'Settings Done returns to Pause');
      t.equal(ai.act, 'settings', 'Pause restores focus to Settings trigger');
      t.equal((await t.state()).paused, true, 'paused play stays stopped until explicit Resume or Quit');
    },
  },
  {
    name: 'w2-b10 W2-S4-01 part 2: delayed Row load cancellation, scrolled Settings groups/focus, Controls capture & reset preserves cup, held confirm guard',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const cdp = await t.page.context().newCDPSession(t.page);
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      const cup = { ...cupFixture(1, 1, 'soak', 'bathhouse'), id: 'gp-b10-s2', revision: 'rev-1', eligible: true, runId: 'run-b10-s2' };
      const cupRaw = JSON.stringify(cup);
      await t.page.evaluate(([k, ck, s, c]) => {
        localStorage.setItem(k, s);
        localStorage.setItem(ck, c);
      }, [KEY, CUP_KEY, unlockedSave(), cupRaw]);
      await reloadReady(t);

      // 1) Delay Row load, leave setup via Back before load settles, release -> abandoned callback cannot replace chosen screen
      const seen = makeGate(), release = makeGate();
      await t.page.route('**/assets/track-bathhouse-row.js', async (route) => {
        seen.release();
        await release.promise;
        await route.continue();
      });
      try {
        await t.page.locator('[data-act="row"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="teamOk"]').click();
        await t.waitFrames(2);
        await t.page.evaluate(() => { delete window.TR_PACKS['track-bathhouse-row']; });
        await t.page.locator('[data-act="cls"][data-id="soak"]').click();
        await seen.promise;
        // Leave setup before load settles
        await t.page.locator('[data-back]').click();
        await t.waitFrames(2);
        t.equal((await activeInfo(t.page)).screen, 'teams', 'Back left classes while Row load pending');
        release.release();
        await t.waitFrames(6);
        t.equal((await activeInfo(t.page)).screen, 'teams', 'abandoned Row load did not hijack teams screen');
      } finally {
        await t.page.unroute('**/assets/track-bathhouse-row.js');
      }
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);

      // 2) Scrolled Settings: group roles, bottom chip retains scroll & focus, Controls rebind Hop->Z, reserved/duplicate/Esc/Reset preserves cup
      await t.page.locator('[data-act="settings"]').click();
      await t.waitFrames(2);
      const groupInfo = await t.page.evaluate(() => {
        const rows = [...document.querySelectorAll('.settings .set-row')];
        return {
          total: rows.length,
          grouped: rows.filter((r) => r.getAttribute('role') === 'group' && r.getAttribute('aria-label')).length,
        };
      });
      t.equal(groupInfo.grouped, groupInfo.total, `every Settings row exposes role="group" + aria-label (${groupInfo.grouped}/${groupInfo.total})`);

      await t.page.evaluate(() => {
        const sh = document.querySelector('#screens .sheet');
        if (sh) sh.scrollTop = sh.scrollHeight;
      });
      await t.waitFrames(2);
      const scrollBefore = (await activeInfo(t.page)).sheetScroll;
      await t.page.locator('[data-k="seenIntro"][data-v="false"]').click();
      await t.waitFrames(2);
      const afterChip = await activeInfo(t.page);
      t.equal(afterChip.k, 'seenIntro', 'bottom chip retains focus');
      t.equal(afterChip.v, 'false', 'activated bottom chip value retains focus');
      t.equal(afterChip.focusedCount, 1, 'only one visible control owns focus');
      if (scrollBefore > 0) t.expect(Math.abs(afterChip.sheetScroll - scrollBefore) <= 24, `scroll retained on chip edit (${afterChip.sheetScroll} vs ${scrollBefore})`);
      await t.shot('w2-b10-settings-scrolled');

      // Open Controls -> capture Hop -> verify distinct capturing state -> test reserved Enter -> rebind to Z -> test Esc cancel -> Reset keys preserves cup
      await t.page.locator('[data-act="controls"]').click();
      await t.page.waitForFunction(() => document.body.dataset.screen === 'controls', null, { timeout: 10000 });
      await t.waitFrames(2);
      await t.page.locator('[data-a="hop"]').click();
      await t.waitFrames(2);
      let cap = await activeInfo(t.page);
      t.equal(cap.a, 'hop', 'focus stays on Hop row during capture');
      t.equal(cap.capturing, '1', 'captured control exposes data-capturing="1"');
      t.equal(cap.focusedCount, 1, 'only one control focused during capture');
      await t.shot('w2-b10-controls-capture');

      // Reserved key Enter refused, stays capturing on hop
      await t.page.keyboard.press('Enter');
      await t.waitFrames(2);
      cap = await activeInfo(t.page);
      t.equal(cap.capturing, '1', 'reserved key keeps capture active on hop');

      // Rebind Hop to Z
      await t.page.keyboard.press('KeyZ');
      await t.waitFrames(2);
      cap = await activeInfo(t.page);
      t.equal(cap.a, 'hop', 'focus stays on Hop after rebinding to Z');
      t.equal(cap.capturing, '0', 'capture cleared after rebind');
      t.equal(cap.text, 'Z', 'Hop now shows Z');

      // Capture Push, cancel with Escape -> stays on Controls with Push focused
      await t.page.locator('[data-a="push"]').click();
      await t.waitFrames(2);
      await t.page.keyboard.press('Escape');
      await t.waitFrames(2);
      cap = await activeInfo(t.page);
      t.equal(cap.screen, 'controls', 'Escape cancels capture without leaving Controls');
      t.equal(cap.a, 'push', 'Escape cancel restores focus to Push row');
      t.equal(cap.capturing, '0', 'capture cleared on Escape');

      // Reset keys arms inline on first press and commits on second while preserving saved cup (W5-S1-04)
      await t.page.locator('[data-act="rebindReset"]').click();
      await t.waitFrames(2);
      t.equal(await t.page.locator('[data-act="rebindReset"]').getAttribute('data-armed'), '1', 'Reset keys arms on first press');
      await t.page.locator('[data-act="rebindReset"]').click();
      await t.waitFrames(2);
      t.equal(await t.page.evaluate((ck) => localStorage.getItem(ck), CUP_KEY), cupRaw, 'Reset keys preserves saved cup');

      // Done returns to Settings with scroll & Change keys focus; Done returns to Title with Settings focused
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);
      t.equal((await activeInfo(t.page)).act, 'controls', 'Done from Controls restores Change keys focus');
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);
      t.equal((await activeInfo(t.page)).act, 'settings', 'Done from Settings restores Settings trigger on Title');

      // 3) Held confirm (Enter repeats) across transition cannot trigger next screen
      await t.page.locator('[data-act="quick"]').focus();
      await t.page.evaluate(() => {
        const b = document.activeElement;
        b.click();
        for (let i = 0; i < 4; i++) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', repeat: true, bubbles: true, cancelable: true }));
        }
      });
      await t.waitFrames(3);
      t.equal((await activeInfo(t.page)).screen, 'teams', 'held Enter repeat cannot skip past teams');
    },
  },
  {
    name: 'w2-b10 W2-S4-01 part 3 (motion-launch-cue): READY/SET timed cue with rebound Push, 0.45 s boost vs 0.7 s early hold, Auto-push at SCRUB!, and unseen lessons survive interruption',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const touch = t.viewport === 'mobile';
      // Fresh profile with rebound Push = KeyI on desktop (manual), Auto-push on mobile
      await t.page.evaluate(([k, ck, touchMode]) => {
        localStorage.removeItem(ck);
        localStorage.setItem(k, JSON.stringify({
          v: 1,
          settings: {
            sound: false, music: false, ambience: false, volume: 0.6, musicVol: 1,
            res: 'native', quality: 'auto', autoPush: touchMode, steerAssist: false,
            reducedMotion: false, hudScale: 1, keys: touchMode ? null : { push: ['KeyI'] },
            mirror: false, lefty: false, seenIntro: false, seenTips: [],
            raceLaps: 1, raceItems: true, raceRivals: 7, vibration: false,
          },
          unlocked: { teams: [], cups: ['bathhouse'], classes: ['splash', 'soak'], mirror: false, rec: 2 },
          best: {}, bests: {}, trial: {}, ghosts: {}, cups: {}, cupReceipts: {},
          daily: {}, dailyStreak: { n: 0, last: '' },
          stats: { races: 0, wins: 0, gallonsSpilled: 0, bestStreak: 0 },
          lastTeam: 'engine-six', lastClass: 'soak',
        }));
      }, [KEY, CUP_KEY, touch]);
      await reloadReady(t);

      // Start Race 1 (paused for deterministic stepping)
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', classId: 'soak', team: 'engine-six', count: 8, laps: 1, seed: 42, paused: true });
      await t.waitIdle(12000);

      // READY (t ~ -2.87 s)
      await t.game('step', 20);
      await t.waitFrames(2);
      const readyTip = await t.page.evaluate(() => document.querySelector('.hud-tip:not([hidden]) span')?.textContent || '');
      if (touch) t.expect(/Wait for SCRUB! Auto-push starts on go/i.test(readyTip), 'mobile READY cue waits for SCRUB!: ' + readyTip);
      else t.expect(/Wait for SET, then hold I just before SCRUB!/i.test(readyTip), 'desktop READY cue names rebound Push key I: ' + readyTip);
      await t.shot('w2-b10-launch-ready');

      // SET (t ~ -1.87 s)
      await t.game('step', 60);
      await t.waitFrames(2);
      await t.shot('w2-b10-launch-set');

      // Follow displayed cue:
      // - Desktop manual: press Push in final 0.45 s before SCRUB! -> earns GREAT START!
      // - Mobile Auto-push: hands off during countdown -> waits for SCRUB!, zero false start, drives on go!
      await t.game('step', 90); // now at t ~ -0.37 s (inside final 0.45 s window)
      if (!touch) await t.page.keyboard.down('KeyI');
      await t.game('step', 25); // crosses SCRUB! into live race
      await t.waitFrames(2);
      const atScrub = await t.state();
      const meScrub = atScrub.race.karts[atScrub.race.player];
      if (!touch) {
        t.equal(meScrub.boostKind, 'start', 'valid final 0.45 s press with rebound KeyI earns GREAT START');
        await t.page.keyboard.up('KeyI');
      } else {
        t.equal(meScrub.state, 'run', 'Auto-push waits for SCRUB! with zero false start');
        t.expect(meScrub.vf > 0.2, 'Auto-push begins pushing after SCRUB!');
      }
      await t.shot('w2-b10-launch-scrub');

      // Compare deliberate early hold from READY -> incurs 0.7 s false-start swap penalty
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', classId: 'soak', team: 'engine-six', count: 8, laps: 1, seed: 42, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, back: false, item: false });
      await t.game('step', 193); // entire 3.2 s countdown held from READY
      await t.game('act', 'input', null);
      const earlySt = await t.state();
      const meEarly = earlySt.race.karts[earlySt.race.player];
      t.equal(meEarly.state, 'swap', 'deliberate early hold from READY incurs false-start penalty');
      t.expect(meEarly.boostKind !== 'start', 'early hold earns no start boost');

      // Unseen lesson survives interruption (item lesson interrupted by fumble circle)
      await t.game('step', touch ? 480 : 90);
      await t.game('setState', { kart: { held: 'duck', vf: 10 } });
      await t.game('step', 60);
      const beforeInt = await t.state();
      t.equal(beforeInt.tips.tip, 'item', 'item lesson active before interruption');
      await t.game('act', 'hit', 4); // fumble circle interrupts lesson
      await t.game('step', 5);
      const duringInt = await t.state();
      t.equal(duringInt.tips.done.includes('item'), false, 'interrupted item lesson not burned');
    },
  },
];
