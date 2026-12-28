// W3-B06 (W5-S3-10 / s3-input-ownership): Directional spatial grid navigation across reflow
// (1280x800, 1366x768, 2-col 680x800, mobile 390x844 & 320x568), centered reveal, native Tab,
// long Help reading scroll, held cancel across a screen change, and two-finger Push + steer +
// lift one + lost capture + hide/return/resume neutrality.
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.env.W3_B06_OUT || '';
async function saveShot(page, vp, name) {
  if (!OUT_DIR) return;
  const dir = path.join(OUT_DIR, vp);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function activeSnap(page) {
  return page.evaluate(() => {
    const e = document.activeElement;
    const r = e?.getBoundingClientRect();
    const sh = e?.closest?.('.sheet, .team-grid, .scr-title .menu');
    const sr = sh?.getBoundingClientRect();
    return {
      screen: document.body.dataset.screen || null,
      act: e?.dataset?.act || null,
      id: e?.dataset?.id || null,
      k: e?.dataset?.k || null,
      v: e?.dataset?.v || null,
      text: e?.textContent?.trim()?.slice(0, 40) || '',
      rect: r ? { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) } : null,
      inViewport: !!r && r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
      inScroller: !sh || !sr || (!!r && r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1),
      scrollTop: sh ? Math.round(sh.scrollTop) : 0,
      overflowX: document.documentElement.scrollWidth > innerWidth + 1,
    };
  });
}

const press = async (t, key) => {
  await t.page.keyboard.press(key);
  await t.waitFrames(2);
  return activeSnap(t.page);
};

export const tests = [
  {
    name: 'W3-B06 s3-input-ownership: spatial grid across Title, Teams, Courses (3-col & 2-col reflow), Settings, Help scroll, and held Cancel',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);

      // 1) Title 2-col grid: Right -> Quick Race, Down -> Daily Race, Left -> Time Trial, Up -> Grand Prix
      let s = await activeSnap(t.page);
      t.equal(s.screen, 'title', 'starts on title');
      t.equal(s.act, 'gp', 'initial Title focus on Grand Prix');
      s = await press(t, 'ArrowRight');
      t.equal(s.act, 'quick', 'Title ArrowRight -> Quick Race');
      s = await press(t, 'ArrowDown');
      t.equal(s.act, 'daily', 'Title ArrowDown from col 1 -> Daily Race (row 1 col 1)');
      s = await press(t, 'ArrowLeft');
      t.equal(s.act, 'timetrial', 'Title ArrowLeft -> Time Trial (row 1 col 0)');
      s = await press(t, 'ArrowUp');
      t.equal(s.act, 'gp', 'Title ArrowUp -> Grand Prix (row 0 col 0)');
      t.expect(!s.overflowX && s.inViewport && s.inScroller, 'Title focus visible without overflow');

      // 2) Long Help reading scroll + held Escape across screen change returns exactly one level
      await t.game('scene', 'settings');
      await t.waitFrames(2);
      // Verify Settings spatial rows: ArrowRight stays on Picture row, ArrowDown jumps straight to Detail row
      let set0 = await activeSnap(t.page);
      t.equal(set0.k, 'res', 'Settings starts on Picture row');
      let setR = await press(t, 'ArrowRight');
      t.equal(setR.k, 'res', 'Settings ArrowRight moves across Picture chips');
      let setD = await press(t, 'ArrowDown');
      t.equal(setD.k, 'quality', 'Settings ArrowDown jumps directly to Detail row');
      await t.game('act', 'menu', 'back');
      await t.waitFrames(2);

      // Open Help from Title -> scroll static content with ArrowDown & PageDown -> hold Escape -> returns 1 level to Title
      await t.game('act', 'menu', 'help');
      await t.waitFrames(3);
      const helpScroll = await t.page.evaluate(() => {
        const sh = document.querySelector('#screens .panel > .sheet');
        return { y: sh?.scrollTop ?? 0, max: sh ? sh.scrollHeight - sh.clientHeight : 0 };
      });
      await t.page.keyboard.press('ArrowDown');
      await t.waitFrames(2);
      await t.page.keyboard.press('PageDown');
      await t.waitFrames(2);
      const helpAfter = await t.page.evaluate(() => {
        const sh = document.querySelector('#screens .panel > .sheet');
        return { y: sh?.scrollTop ?? 0, act: document.activeElement?.dataset?.act || null };
      });
      if (helpScroll.max > 20) t.expect(helpAfter.y > helpScroll.y, `Help reading sheet scrolls vertically (${helpScroll.y} -> ${helpAfter.y})`);
      // Held Escape (keydown + synthetic repeat) across screen change must return only one level (Help -> Title)
      await t.page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', repeat: false, bubbles: true }));
        for (let i = 0; i < 4; i++) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', repeat: true, bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', key: 'Escape', bubbles: true }));
      });
      await t.waitFrames(2);
      t.equal((await t.state()).screen, 'title', 'held Escape from Help returns one level cleanly to Title');

      // 3) Teams grid (4-col desktop / 3-col mobile) + Course Select (3-col desktop, 2-col 680x800 reflow, 1-col mobile 320x568)
      await t.game('act', 'menu', 'quick');
      await t.waitFrames(3);
      // Move up into Teams grid and test 4 directions
      const teamUp = await press(t, 'ArrowUp');
      t.equal(teamUp.screen, 'teams', 'on teams');
      t.expect(teamUp.act === 'team' || teamUp.act === 'locked', 'ArrowUp from Choose enters team cards');
      const teamPos = await t.page.evaluate(() => {
        const cards = [...document.querySelectorAll('.team-grid .tcard')];
        const r0 = cards[0].getBoundingClientRect().top;
        const cols = cards.filter((c) => Math.abs(c.getBoundingClientRect().top - r0) < 10).length;
        cards[0].focus({ preventScroll: true });
        return { cols, ids: cards.map((c) => c.dataset.id) };
      });
      const tDown = await press(t, 'ArrowDown');
      t.equal(tDown.id, teamPos.ids[teamPos.cols], `Teams (${teamPos.cols}-col) ArrowDown from card 0 lands on row 1 col 0 (${teamPos.ids[teamPos.cols]})`);
      const tRight = await press(t, 'ArrowRight');
      t.equal(tRight.id, teamPos.ids[teamPos.cols + 1], 'Teams ArrowRight moves to row 1 col 1');
      const tUp = await press(t, 'ArrowUp');
      t.equal(tUp.id, teamPos.ids[1], 'Teams ArrowUp returns directly above to row 0 col 1');
      const tLeft = await press(t, 'ArrowLeft');
      t.equal(tLeft.id, teamPos.ids[0], 'Teams ArrowLeft returns to card 0');
      t.expect(tDown.inViewport && tDown.inScroller && !tDown.overflowX, 'Teams focus visible in grid without overflow');

      // Advance to Course Select
      await t.game('act', 'menu', 'teamOk');
      await t.waitFrames(2);
      await t.game('act', 'menu', 'cls', { id: 'splash' });
      await t.waitFrames(3);

      if (t.viewport === 'desktop') {
        // Explicit 1366x768 3-col check
        await t.page.setViewportSize({ width: 1366, height: 768 });
        await t.waitFrames(2);
        let c = await press(t, 'ArrowDown');
        t.equal(c.id, 'bridge-street', 'Courses 1366x768 (3-col) ArrowDown from bathhouse-row -> bridge-street');
        c = await press(t, 'ArrowDown');
        t.equal(c.id, 'west-mountain', 'Courses 1366x768 (3-col) ArrowDown -> west-mountain');
        t.expect(c.inViewport && c.inScroller && !c.overflowX, 'west-mountain centered & visible at 1366x768');
        await saveShot(t.page, 'desktop', 'w3-b06-courses-1366x768');

        // Reflow to 2 columns (680x800) WITHOUT reloading the screen: neighbors must update to 2-col geometry!
        await t.page.setViewportSize({ width: 680, height: 800 });
        await t.waitFrames(2);
        await t.page.evaluate(() => document.querySelector('[data-act="course"][data-id="bathhouse-row"]')?.focus({ preventScroll: true }));
        c = await press(t, 'ArrowDown');
        t.equal(c.id, 'whittington-valley', 'Courses 680x800 (2-col reflow) ArrowDown from bathhouse-row -> whittington-valley');
        c = await press(t, 'ArrowRight');
        t.equal(c.id, 'bridge-street', 'Courses 680x800 (2-col reflow) ArrowRight -> bridge-street');
        c = await press(t, 'ArrowUp');
        t.equal(c.id, 'park-avenue', 'Courses 680x800 (2-col reflow) ArrowUp -> park-avenue');
        t.expect(c.inViewport && c.inScroller && !c.overflowX, '2-col reflow focus visible without overflow');
        await saveShot(t.page, 'desktop', 'w3-b06-courses-2col-reflow');
        await t.page.setViewportSize({ width: 1280, height: 800 });
      } else {
        // Narrow 320x568 mobile 1-col courses check + native Tab to Back
        await t.page.setViewportSize({ width: 320, height: 568 });
        await t.waitFrames(2);
        let c = await press(t, 'ArrowDown');
        t.equal(c.id, 'park-avenue', 'Courses 320x568 (1-col) ArrowDown from bathhouse-row -> park-avenue');
        for (let i = 0; i < 6; i++) c = await press(t, 'ArrowDown');
        t.equal(c.id, 'sunset-ridge', 'Courses 320x568 reaches last course sunset-ridge');
        t.expect(c.inViewport && c.inScroller && !c.overflowX, 'mobile sunset-ridge visible in sheet');
        await saveShot(t.page, 'mobile', 'w3-b06-courses-320x568');
        await t.page.keyboard.press('Tab');
        await t.waitFrames(2);
        const tabBack = await activeSnap(t.page);
        t.equal(tabBack.act, 'back', 'mobile native Tab from last course reaches Back');
        t.expect(tabBack.inViewport, 'mobile Back visible');
      }
    },
  },
  {
    name: 'W3-B06 s3-input-ownership: two-finger Push + steer + lift one + lost capture + visibility hide/return/resume stays neutral until fresh input',
    viewports: ['mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { autoPush: false, seenIntro: true } });
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 11, laps: 1, count: 4 });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.waitFrames(3);

      const res = await t.page.evaluate(() => {
        const pushEl = document.getElementById('t-push');
        const steerEl = document.getElementById('touch-steer');
        const pr = pushEl.getBoundingClientRect();
        const sr = steerEl.getBoundingClientRect();
        const pe = (el, type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, isPrimary: id === 1, bubbles: true, cancelable: true }));
        const log = [];
        // Two fingers hold Push while finger 3 steers right
        pe(pushEl, 'pointerdown', 101, pr.left + 20, pr.top + 20);
        pe(pushEl, 'pointerdown', 102, pr.left + 35, pr.top + 20);
        pe(steerEl, 'pointerdown', 103, sr.left + sr.width * 0.5, sr.top + sr.height * 0.5);
        pe(steerEl, 'pointermove', 103, sr.left + sr.width * 0.5 + 32, sr.top + sr.height * 0.5);
        log.push({ step: '2push+steer', pushOn: pushEl.classList.contains('on'), knob: steerEl.style.getPropertyValue('--steer') });
        // Lift finger 101 -> surviving finger 102 keeps Push active
        pe(pushEl, 'pointerup', 101, pr.left + 20, pr.top + 20);
        log.push({ step: 'lift-101', pushOn: pushEl.classList.contains('on'), knob: steerEl.style.getPropertyValue('--steer') });
        // Force lostpointercapture on surviving Push finger 102 & steer finger 103
        pe(pushEl, 'lostpointercapture', 102, pr.left + 35, pr.top + 20);
        pe(steerEl, 'lostpointercapture', 103, sr.left + sr.width * 0.5 + 32, sr.top + sr.height * 0.5);
        log.push({ step: 'lost-capture', pushOn: pushEl.classList.contains('on'), knob: steerEl.style.getPropertyValue('--steer') });
        // Re-press Push, trigger visibility hide + blur, then return
        pe(pushEl, 'pointerdown', 104, pr.left + 20, pr.top + 20);
        window.dispatchEvent(new Event('blur'));
        log.push({ step: 'after-blur', pushOn: pushEl.classList.contains('on'), paused: window.TR_APP.App.paused, screen: document.body.dataset.screen });
        return log;
      });
      t.log('s3-touch-log ' + JSON.stringify(res));
      t.equal(res[0].pushOn, true, 'two fingers hold Push');
      t.expect(Number(res[0].knob) > 0.25, 'steer finger deflects knob right');
      t.equal(res[1].pushOn, true, 'lifting one Push finger retains thrust on surviving finger');
      t.equal(res[2].pushOn, false, 'lost capture clears Push');
      t.equal(Number(res[2].knob), 0, 'lost capture centers steer knob');
      t.equal(res[3].pushOn, false, 'blur/interruption clears Push');
      t.equal(res[3].paused, true, 'blur pauses race cleanly');
      t.equal(res[3].screen, 'pause', 'Pause screen open after blur');

      // Resume deliberately -> stays neutral through countdown until fresh input
      await t.page.locator('[data-act="resume"]').click();
      await t.waitFrames(2);
      const resumeSt = await t.state();
      t.equal(resumeSt.paused, false, 'resumed cleanly');
      t.expect(resumeSt.resumeHold > 0, 'resume countdown starts');
      await t.page.waitForTimeout(1200);
      await t.waitFrames(2);
      const afterResume = await t.page.evaluate(() => ({
        pushOn: document.getElementById('t-push').classList.contains('on'),
        knob: Number(document.getElementById('touch-steer').style.getPropertyValue('--steer') || 0),
        paused: window.TR_APP.App.paused,
      }));
      t.equal(afterResume.pushOn, false, 'no ghost Push after resume');
      t.equal(afterResume.knob, 0, 'no ghost steer after resume');
    },
  },
];
