// W1-B10 (W5-S5-02 + W5-S1-17) browser verification for both acceptance checks:
// - tub5_read_and_exit: overflowing Credits/Records/Help reading via arrows/Page/Home/End/pad,
//   silent bidirectional modal Tab trap + background inert + full visible focus rings,
//   and held Backspace/Escape single-step return (including Settings from Pause).
// - flow-keys-read: reading panels, reflow-aware crew grid + course nav, late setting edits
//   keeping visible focus, remapping a driving action to T without skipping tips, and
//   Help + first-run tip prompt synchronization.

async function fresh(t) {
  await t.waitIdle(10000);
  await t.page.evaluate(() => localStorage.clear());
  await t.reload();
  await t.waitIdle(10000);
  await t.waitFrames(3);
}

async function wakeAudioDesktop(t) {
  if (t.viewport !== 'desktop') return;
  await t.page.keyboard.press('Shift');
  await t.page.waitForFunction(() => window.__game.getState().audio?.ctx === 'running', null, { timeout: 6000 }).catch(() => {});
}

async function inspectModal(t) {
  return t.page.evaluate(() => {
    const scr = document.getElementById('screens');
    const dlg = scr.querySelector('[role="dialog"],[role="alertdialog"]');
    const bg = ['gl', 'hud', 'touch', 't-pause'].map((id) => {
      const el = document.getElementById(id);
      return { id, inert: !!el?.inert, hasAttr: !!el?.hasAttribute('inert') };
    });
    const sheet = scr.querySelector('.panel > .sheet');
    const ae = document.activeElement;
    const ar = ae?.getBoundingClientRect();
    const pr = scr.firstElementChild?.getBoundingClientRect();
    const cs = ae ? getComputedStyle(ae) : null;
    return {
      screen: document.body.dataset.screen || '',
      role: dlg?.getAttribute('role') || null,
      ariaModal: dlg?.getAttribute('aria-modal') || null,
      ariaLabel: dlg?.getAttribute('aria-label') || null,
      bgAllInert: bg.every((x) => x.inert && x.hasAttr),
      bg,
      sheet: sheet ? {
        tabIndex: sheet.tabIndex,
        role: sheet.getAttribute('role'),
        ariaLabel: sheet.getAttribute('aria-label'),
        scrollTop: Math.round(sheet.scrollTop),
        scrollHeight: Math.round(sheet.scrollHeight),
        clientHeight: Math.round(sheet.clientHeight),
      } : null,
      active: ae ? {
        tag: ae.tagName,
        act: ae.dataset?.act || null,
        k: ae.dataset?.k || null,
        v: ae.dataset?.v || null,
        id: ae.dataset?.id || null,
        readRegion: ae.dataset?.readRegion || null,
        inModal: scr.contains(ae),
        outlineWidth: cs ? parseFloat(cs.outlineWidth) : 0,
        outlineStyle: cs ? cs.outlineStyle : '',
        rect: ar ? { left: Math.round(ar.left), top: Math.round(ar.top), right: Math.round(ar.right), bottom: Math.round(ar.bottom) } : null,
        inViewport: !!ar && ar.left >= -1 && ar.top >= -1 && ar.right <= innerWidth + 1 && ar.bottom <= innerHeight + 1,
        inPanel: !pr || (!!ar && ar.top >= pr.top - 2 && ar.bottom <= pr.bottom + 2 && ar.left >= pr.left - 2 && ar.right <= pr.right + 2),
      } : null,
    };
  });
}

async function verifyReadingPanel(t, screen, openAct, label) {
  await t.game('act', 'menu', openAct);
  await t.waitFrames(3);
  if (screen === 'help') {
    const exp = await t.page.locator('[data-act="helpAll"]').getAttribute('aria-expanded');
    if (exp !== 'true') {
      await t.page.locator('[data-act="helpAll"]').click();
      await t.waitFrames(3);
    }
  }
  const initial = await inspectModal(t);
  t.log(`${label} init ${JSON.stringify(initial)}`);
  t.equal(initial.screen, screen, `${label}: screen is ${screen}`);
  t.equal(initial.ariaModal, 'true', `${label}: dialog sets aria-modal="true"`);
  t.expect(initial.bgAllInert, `${label}: background controls are inert`);
  t.expect(initial.sheet && initial.sheet.tabIndex === 0 && initial.sheet.role === 'region' && !!initial.sheet.ariaLabel,
    `${label}: labeled focusable reading region present`);
  t.expect(initial.sheet.scrollHeight > initial.sheet.clientHeight + 20,
    `${label}: reading region overflows (${initial.sheet.scrollHeight} > ${initial.sheet.clientHeight})`);

  // 1. Focus the labeled reading region via silent Tab and read with native Arrow/Page/End/Home keys
  const cue0 = (await t.state()).audio?.cueN ?? 0;
  let reachedRegion = false;
  for (let i = 0; i < 6; i++) {
    await t.page.keyboard.press('Tab');
    await t.waitFrames(2);
    const m = await inspectModal(t);
    t.expect(m.active?.inModal, `${label}: forward Tab #${i + 1} stays inside modal`);
    t.expect(m.active?.inViewport && m.active?.inPanel, `${label}: forward Tab #${i + 1} focus visible`);
    if (m.active?.readRegion === screen) {
      reachedRegion = true;
      t.expect(m.active.outlineStyle === 'solid' && m.active.outlineWidth >= 3, `${label}: reading region has visible focus ring`);
      break;
    }
  }
  t.expect(reachedRegion, `${label}: Tab reaches labeled reading region`);
  const cueAfterTab = (await t.state()).audio?.cueN ?? 0;
  t.equal(cueAfterTab, cue0, `${label}: native Tab produced zero audio cues`);

  // Native keyboard reading on the focused reading region: ArrowDown, PageDown, End -> bottom; ArrowUp, PageUp, Home -> top
  const s0 = await t.page.locator('.panel > .sheet').evaluate((e) => e.scrollTop);
  await t.page.keyboard.press('ArrowDown');
  await t.waitFrames(2);
  const sArrow = await t.page.locator('.panel > .sheet').evaluate((e) => e.scrollTop);
  t.expect(sArrow > s0, `${label}: native ArrowDown scrolled reading region (${s0} -> ${sArrow})`);

  await t.page.keyboard.press('PageDown');
  await t.waitFrames(2);
  const sPage = await t.page.locator('.panel > .sheet').evaluate((e) => e.scrollTop);
  t.expect(sPage > sArrow || sPage + 2 >= (await t.page.locator('.panel > .sheet').evaluate((e) => e.scrollHeight - e.clientHeight)),
    `${label}: native PageDown advanced reading region (${sArrow} -> ${sPage})`);

  await t.page.keyboard.press('End');
  await t.waitFrames(2);
  const sEnd = await t.page.locator('.panel > .sheet').evaluate((e) => ({ top: Math.round(e.scrollTop), max: Math.round(e.scrollHeight - e.clientHeight) }));
  t.expect(sEnd.top >= sEnd.max - 4, `${label}: End reached bottom (${sEnd.top}/${sEnd.max})`);

  await t.page.keyboard.press('ArrowUp');
  await t.waitFrames(2);
  const sUp = await t.page.locator('.panel > .sheet').evaluate((e) => e.scrollTop);
  t.expect(sUp < sEnd.top, `${label}: native ArrowUp scrolled back up (${sEnd.top} -> ${sUp})`);

  await t.page.keyboard.press('Home');
  await t.waitFrames(2);
  const sHome = await t.page.locator('.panel > .sheet').evaluate((e) => e.scrollTop);
  t.expect(sHome <= 2, `${label}: Home returned to top (${sHome})`);

  // 2. Cycle Tab forward & Shift+Tab backward across the whole modal silently
  const cueTabStart = (await t.state()).audio?.cueN ?? 0;
  const fwdVisited = [];
  for (let i = 0; i < 6; i++) {
    await t.page.keyboard.press('Tab');
    await t.waitFrames(1);
    const m = await inspectModal(t);
    t.expect(m.active?.inModal, `${label}: Tab cycle ${i} inside modal`);
    fwdVisited.push(m.active?.act || m.active?.readRegion);
  }
  const revVisited = [];
  for (let i = 0; i < 6; i++) {
    await t.page.keyboard.press('Shift+Tab');
    await t.waitFrames(1);
    const m = await inspectModal(t);
    t.expect(m.active?.inModal, `${label}: Shift+Tab cycle ${i} inside modal`);
    revVisited.push(m.active?.act || m.active?.readRegion);
  }
  t.expect(fwdVisited.includes('back') && fwdVisited.includes(screen), `${label}: forward Tab visits region and Back (${fwdVisited.join(',')})`);
  t.expect(revVisited.includes('back') && revVisited.includes(screen), `${label}: reverse Shift+Tab visits region and Back (${revVisited.join(',')})`);
  t.equal((await t.state()).audio?.cueN ?? 0, cueTabStart, `${label}: bidirectional Tab trap stayed completely silent`);

  // 3. Focus Back, then verify ArrowDown/Pad scroll still reads without wrapping onto Back or beeping
  await t.page.locator('[data-back]').focus();
  await t.waitFrames(2);
  const cuePad0 = (await t.state()).audio?.cueN ?? 0;
  await t.page.evaluate(() => {
    const sh = document.querySelector('.panel > .sheet');
    sh.scrollTop = 0;
  });
  let steps = 0;
  while (steps < 20) {
    const pos = await t.page.evaluate(() => {
      const sh = document.querySelector('.panel > .sheet');
      window.TR_APP.App.screens.nav({ down: true });
      return { top: Math.round(sh.scrollTop), max: Math.round(sh.scrollHeight - sh.clientHeight), act: document.activeElement?.dataset?.act };
    });
    steps++;
    t.equal(pos.act, 'back', `${label}: pad down keeps Back reachable without focus wrap`);
    if (pos.top >= pos.max - 2) break;
  }
  const padBottom = await t.page.locator('.panel > .sheet').evaluate((e) => ({ top: Math.round(e.scrollTop), max: Math.round(e.scrollHeight - e.clientHeight) }));
  t.expect(padBottom.top >= padBottom.max - 4, `${label}: pad down reached bottom (${padBottom.top}/${padBottom.max})`);
  while (steps > 0) {
    await t.page.evaluate(() => window.TR_APP.App.screens.nav({ up: true }));
    steps--;
  }
  const padTop = await t.page.locator('.panel > .sheet').evaluate((e) => Math.round(e.scrollTop));
  t.expect(padTop <= 2, `${label}: pad up returned to top (${padTop})`);
  t.equal((await t.state()).audio?.cueN ?? 0, cuePad0, `${label}: pad reading on ${screen} did not beep on single Back`);

  // Exit back to Title via Back
  await t.page.locator('[data-back]').click();
  await t.waitFrames(3);
  t.equal((await t.state()).screen, 'title', `${label}: Back returned to title`);
}

export const tests = [
  {
    name: 'W1-B10 tub5_read_and_exit: overflowing Credits/Records/Help reading, silent modal Tab trap, and held Backspace/Escape from Pause Settings',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await fresh(t);
      const mobile = t.viewport === 'mobile';
      // Force overflow on both platforms: 320x568 phone and short desktop 1024x520
      await t.page.setViewportSize(mobile ? { width: 320, height: 568 } : { width: 1024, height: 520 });
      await t.waitFrames(4);
      await wakeAudioDesktop(t);

      await verifyReadingPanel(t, 'credits', 'credits', `${t.viewport}-credits`);
      await t.game('act', 'menu', 'credits');
      await t.waitFrames(2);
      await t.page.locator('.panel > .sheet').focus();
      await t.waitFrames(2);
      await t.shot('b10-credits-region-focus');
      await t.page.locator('[data-back]').click();
      await t.waitFrames(2);

      await verifyReadingPanel(t, 'records', 'records', `${t.viewport}-records`);
      await verifyReadingPanel(t, 'help', 'help', `${t.viewport}-help`);

      // Open Settings from Pause during an active race and hold Backspace & Escape across multiple frames
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', laps: 1, seed: 7 });
      await t.game('act', 'skipCountdown');
      await t.game('step', 10);
      await t.page.keyboard.press('Escape');
      await t.waitFrames(4);
      t.equal((await t.state()).screen, 'pause', 'race paused via Escape');
      const pausedTime = (await t.state()).race.time;

      // Open Settings from Pause
      await t.page.locator('[data-act="settings"]').click();
      await t.waitFrames(3);
      const setModal = await inspectModal(t);
      t.equal(setModal.screen, 'settings', 'Settings opened from Pause');
      t.equal(setModal.ariaModal, 'true', 'Settings modal has aria-modal="true"');
      t.expect(setModal.bgAllInert, 'background HUD/t-pause inert while paused Settings is open');

      // Hold Backspace across 6 frames (1 fresh + 5 repeats): must return ONLY 1 panel (to Pause) with race still paused
      const bsSeq = await t.page.evaluate(async () => {
        const log = [];
        for (let i = 0; i < 6; i++) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backspace', key: 'Backspace', repeat: i > 0, cancelable: true, bubbles: true }));
          await new Promise(requestAnimationFrame);
          const s = window.__game.getState();
          log.push({ i, repeat: i > 0, screen: s.screen, paused: s.paused, t: s.race.time });
        }
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Backspace', key: 'Backspace', bubbles: true }));
        return log;
      });
      t.log('held-backspace-from-paused-settings ' + JSON.stringify(bsSeq));
      t.equal(bsSeq[bsSeq.length - 1].screen, 'pause', 'held Backspace returns one panel to Pause');
      t.equal(bsSeq[bsSeq.length - 1].paused, true, 'race remains paused after held Backspace');
      t.equal(bsSeq[bsSeq.length - 1].t, pausedTime, 'race time unchanged during held Backspace');

      // Re-open Settings from Pause and hold Escape across 6 frames: must return ONLY 1 panel (to Pause) with race still paused
      await t.page.locator('[data-act="settings"]').click();
      await t.waitFrames(3);
      t.equal((await t.state()).screen, 'settings', 'Settings reopened from Pause');
      const escSeq = await t.page.evaluate(async () => {
        const log = [];
        for (let i = 0; i < 6; i++) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', repeat: i > 0, cancelable: true, bubbles: true }));
          await new Promise(requestAnimationFrame);
          const s = window.__game.getState();
          log.push({ i, repeat: i > 0, screen: s.screen, paused: s.paused, t: s.race.time });
        }
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', key: 'Escape', bubbles: true }));
        return log;
      });
      t.log('held-escape-from-paused-settings ' + JSON.stringify(escSeq));
      t.equal(escSeq[escSeq.length - 1].screen, 'pause', 'held Escape returns one panel to Pause');
      t.equal(escSeq[escSeq.length - 1].paused, true, 'race remains paused after held Escape');
      t.equal(escSeq[escSeq.length - 1].t, pausedTime, 'race time unchanged during held Escape');

      // Quit to title (W5-S1-04: armed on live Pause -> second press commits), then verify Courses -> held Escape returns only 1 panel to Classes
      await t.game('act', 'menu', 'quit');
      await t.waitFrames(2);
      t.equal((await t.state()).screen, 'pause', 'first quit on Pause arms inline without leaving');
      await t.game('act', 'menu', 'quit');
      await t.waitFrames(3);
      await t.game('act', 'menu', 'quick');
      await t.waitFrames(2);
      await t.game('act', 'menu', 'teamOk');
      await t.waitFrames(2);
      await t.game('act', 'menu', 'cls', { id: 'soak' });
      await t.waitFrames(3);
      t.equal((await t.state()).screen, 'courses', 'reached Courses');
      const courseEsc = await t.page.evaluate(async () => {
        const screens = [];
        for (let i = 0; i < 6; i++) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', repeat: i > 0, cancelable: true, bubbles: true }));
          await new Promise(requestAnimationFrame);
          screens.push(document.body.dataset.screen);
        }
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', key: 'Escape', bubbles: true }));
        return screens;
      });
      t.log('held-escape-from-courses ' + JSON.stringify(courseEsc));
      t.equal(courseEsc[courseEsc.length - 1], 'classes', 'held Escape on Courses pops exactly one panel to Classes');
    },
  },
  {
    name: 'W1-B10 flow-keys-read: crew grid, late setting focus stability, remap driving key to T without tip skip, Help & first tip sync',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await fresh(t);
      const mobile = t.viewport === 'mobile';
      await t.page.setViewportSize(mobile ? { width: 320, height: 568 } : { width: 1024, height: 540 });
      await t.waitFrames(4);
      await wakeAudioDesktop(t);

      // 1. Crew grid reflow-aware vertical + horizontal navigation
      await t.game('act', 'menu', 'quick');
      await t.waitFrames(3);
      const gridCheck = await t.page.evaluate(async () => {
        const cards = [...document.querySelectorAll('.team-grid .tcard')];
        const row0Top = cards[0].getBoundingClientRect().top;
        const cols = cards.filter((c) => Math.abs(c.getBoundingClientRect().top - row0Top) < 10).length;
        cards[0].focus();
        const step = async (code) => {
          window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, cancelable: true, bubbles: true }));
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          return document.activeElement?.dataset?.id || document.activeElement?.dataset?.act;
        };
        const right1 = await step('ArrowRight');
        const left1 = await step('ArrowLeft');
        const down1 = await step('ArrowDown');
        const up1 = await step('ArrowUp');
        return { cols, id0: cards[0].dataset.id, id1: cards[1].dataset.id, idRow2: cards[cols]?.dataset?.id, right1, left1, down1, up1 };
      });
      t.log('crew-grid ' + JSON.stringify(gridCheck));
      t.equal(gridCheck.right1, gridCheck.id1, 'ArrowRight moves to next crew card');
      t.equal(gridCheck.left1, gridCheck.id0, 'ArrowLeft returns to first crew card');
      t.equal(gridCheck.down1, gridCheck.idRow2, `ArrowDown moves one visual row (${gridCheck.cols} cols)`);
      t.equal(gridCheck.up1, gridCheck.id0, 'ArrowUp returns to first crew card');

      // 2. Late setting edit keeps visible focus inside overflowing Settings
      await t.game('act', 'menu', 'back');
      await t.waitFrames(2);
      await t.game('act', 'menu', 'settings');
      await t.waitFrames(3);
      const lateBtn = t.page.locator('button[data-k="seenIntro"][data-v="true"]');
      await lateBtn.scrollIntoViewIfNeeded();
      await lateBtn.focus();
      await t.waitFrames(2);
      await t.shot('b10-settings-late-before');
      await t.page.keyboard.press('Enter');
      await t.waitFrames(3);
      const afterLate = await inspectModal(t);
      t.log('late-setting-after ' + JSON.stringify(afterLate.active));
      t.equal(afterLate.active?.k, 'seenIntro', 'focus stays on edited late setting');
      t.equal(afterLate.active?.v, 'true', 'focus stays on selected late chip');
      t.expect(afterLate.active?.inViewport && afterLate.active?.inPanel, 'late setting focus stays visible after edit');
      await t.shot('b10-settings-late-after');
      // Restore Race tips -> Show so first-run tip test runs cleanly
      await t.page.locator('button[data-k="seenIntro"][data-v="false"]').click();
      await t.waitFrames(2);

      // Turn off autoPush so desktop & mobile keyboard Push remap test can verify goal tip wording clearly
      await t.page.locator('button[data-k="autoPush"][data-v="false"]').click();
      await t.waitFrames(2);

      // 3. Remap Push to KeyT via Controls screen, check capture focus, Done return focus, Help sync, and first tip non-skip
      await t.page.locator('button[data-act="controls"]').click();
      await t.waitIdle(8000);
      await t.waitFrames(3);
      t.equal((await t.state()).screen, 'controls', 'Controls screen opened');
      await t.page.locator('button[data-a="push"]').click();
      await t.waitFrames(2);
      t.equal(await t.page.evaluate(() => document.activeElement?.dataset?.a), 'push', 'capture keeps focus on Push row');
      await t.page.keyboard.press('KeyT');
      await t.waitFrames(3);
      const afterRebind = await t.page.evaluate(() => ({
        focusA: document.activeElement?.dataset?.a,
        text: document.querySelector('button[data-a="push"]')?.textContent,
        sub: document.querySelector('.controls .sub')?.textContent,
      }));
      t.log('rebind-push-to-T ' + JSON.stringify(afterRebind));
      t.equal(afterRebind.focusA, 'push', 'focus stays on Push row after rebinding to T');
      t.equal(afterRebind.text, 'T', 'Push button displays T');
      t.expect(/Push is now T/.test(afterRebind.sub), 'status announces Push is now T');
      await t.shot('b10-controls-rebound-T');

      // Done returns focus to Change keys in Settings
      await t.page.locator('.controls [data-back]').click();
      await t.waitFrames(3);
      t.equal((await t.state()).screen, 'settings', 'Done returns to Settings');
      t.equal(await t.page.evaluate(() => document.activeElement?.dataset?.act), 'controls', 'focus returns to Change keys');

      // Inspect Help: keyboard section must show T for push (not ↑/W)
      await t.game('act', 'menu', 'back');
      await t.waitFrames(2);
      await t.game('act', 'menu', 'help');
      await t.waitFrames(3);
      if (await t.page.locator('[data-act="helpAll"]').getAttribute('aria-expanded') !== 'true') {
        await t.page.locator('[data-act="helpAll"]').click();
        await t.waitFrames(2);
      }
      const helpTxt = await t.page.locator('.panel.help').innerText();
      t.log('help-rebound ' + helpTxt.slice(0, 260));
      t.expect(/\bT\b\s*push/.test(helpTxt), 'Help shows remapped T for push');
      t.expect(!/↑\/W push/.test(helpTxt), 'Help no longer shows stale ↑/W push');
      await t.shot('b10-help-synced-T');

      // Start a first-run race with keyboard active and verify first tip names T and pressing T drives without skipping
      await t.game('act', 'menu', 'back');
      await t.waitFrames(2);
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', laps: 1, paused: true, seed: 7 });
      // Ensure keyboard is last device for keyboard tip wording
      await t.page.keyboard.press('Shift');
      await t.game('step', 25);
      const tipBefore = await t.page.evaluate(() => {
        const el = document.querySelector('.hud-tip');
        const btn = el?.querySelector('button');
        return {
          hidden: el?.hidden,
          text: el?.firstChild?.textContent || '',
          skipLabel: btn?.textContent || '',
          skipTabIndex: btn?.tabIndex,
          tips: window.__game.getState().tips,
        };
      });
      t.log('tip-with-T-bound ' + JSON.stringify(tipBefore));
      t.equal(tipBefore.hidden, false, 'first tip is visible');
      t.expect(/hold T just before SCRUB!/.test(tipBefore.text), 'first tip agrees with remapped Push=T: ' + tipBefore.text);
      t.equal(tipBefore.skipLabel, 'Skip tips', 'Skip button omits (T) while T is bound to Push');
      t.equal(tipBefore.skipTabIndex, 0, 'Skip button is keyboard focusable when T conflicts');
      await t.shot('b10-tip-with-T-bound');

      // Skip countdown and press KeyT: must drive the tub AND must NOT skip tips or set seenIntro
      await t.game('act', 'skipCountdown');
      await t.page.keyboard.down('KeyT');
      await t.game('step', 10);
      const duringT = await t.page.evaluate(() => {
        const st = window.__game.getState();
        const me = st.race.karts[st.race.player];
        return { vf: me.vf, tipsOn: st.tips?.on, seenIntro: st.settings.seenIntro };
      });
      await t.page.keyboard.up('KeyT');
      t.log('during-KeyT-drive ' + JSON.stringify(duringT));
      t.expect(duringT.vf > 0.5, 'KeyT drives the tub forward (vf=' + duringT.vf + ')');
      t.equal(duringT.tipsOn, true, 'pressing rebound KeyT did NOT skip tips');
      t.equal(duringT.seenIntro, false, 'pressing rebound KeyT did NOT mark seenIntro');

      // Explicit Skip tips button still works and saves seenIntro
      await t.page.locator('.hud-tip button').click();
      await t.waitFrames(2);
      const afterBtnSkip = await t.state();
      t.equal(afterBtnSkip.tips.on, false, 'Skip button dismisses tips');
      t.equal(afterBtnSkip.settings.seenIntro, true, 'Skip button saves seenIntro');
    },
  },
];
