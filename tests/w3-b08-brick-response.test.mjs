// W3-B08 (W5-S4-02 & W5-S2-13 / motion-press-interrupt & s2-intent):
// Live desktop + mobile verification of unified brick press/release/intent/refuse response,
// fixed hit boxes across every interactive state, immediate pointer & keyboard compression,
// drag-away/cancel recovery, rapid queued activation + reverse + activation within 140 ms,
// silent native Tab, directional nav tick, accept/back/refuse cues, nearby locked reason,
// hosted score control response, held-Space guard, Reduced Motion static edges, and Muted silence.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_ROOT = process.env.W3_B08_SHOT_DIR || '';
async function saveShot(t, name) {
  await t.shot(name);
  if (!SHOT_ROOT) return;
  const dir = path.join(SHOT_ROOT, 'brick-response', t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function freshLiveBoot(t) {
  await t.waitIdle(12000);
  await t.page.evaluate(() => {
    localStorage.clear();
  });
  await t.reload();
  await t.waitIdle(12000);
  // Leave test mode off so animations, audio, and presentation timestamps run live.
  await t.page.evaluate(() => {
    window.__TEST__ = false;
    window.TR_APP.App.testPaused = false;
  });
  // Real gesture to unlock WebAudio on live page.
  await t.page.locator('[data-act="settings"]').click();
  await t.page.waitForFunction(() => document.body.dataset.screen === 'settings', null, { timeout: 5000 });
  await t.page.locator('[data-act="back"]').click();
  await t.page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 5000 });
}

function sameRect(a, b) {
  return Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5
    && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

export const tests = [
  {
    name: 'w3-b08 W5-S4-02 / W5-S2-13: fixed hit boxes, 0ms press + drag-away/cancel, rapid <140ms interrupt, locked refuse, audio intent & score controls',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      await freshLiveBoot(t);

      // 1. Fixed hit box across focus -> press -> drag-away -> drag-back -> release outside (zero navigate/audio)
      const pressProbe = await page.evaluate(async () => {
        const b = document.querySelector('[data-act="quick"]');
        const rectOf = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; };
        const styleOf = (el) => { const cs = getComputedStyle(el); return { tr: cs.transform, td: cs.transitionDuration, sh: cs.boxShadow, ol: cs.outlineColor }; };
        b.blur();
        const rIdle = rectOf(b);
        const sIdle = styleOf(b);
        b.focus({ preventScroll: true });
        const rFocus = rectOf(b);
        const sFocus = styleOf(b);
        const cuesBefore = window.__game.getState().audio.cueN;
        const cx = rFocus.left + rFocus.width / 2, cy = rFocus.top + rFocus.height / 2;
        b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: cx, clientY: cy }));
        const respDown = b.dataset.uiResp || null;
        const rDown = rectOf(b);
        const sDown = styleOf(b);
        // Drag outside button bounds: must release press synchronously without invoking.
        window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 11, clientX: rFocus.left + rFocus.width + 120, clientY: rFocus.top + rFocus.height + 120 }));
        const respOut = b.dataset.uiResp || null;
        const sOut = styleOf(b);
        // Drag back in, then pointercancel: must re-press and clear cleanly with zero stuck state.
        window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 11, clientX: cx, clientY: cy }));
        const respBackIn = b.dataset.uiResp || null;
        window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 11, clientX: cx, clientY: cy }));
        const respCancel = b.dataset.uiResp || null;
        const cuesAfter = window.__game.getState().audio.cueN;
        return {
          rIdle, rFocus, rDown, sIdle, sFocus, sDown, sOut,
          respDown, respOut, respBackIn, respCancel,
          cuesDelta: cuesAfter - cuesBefore,
          screen: document.body.dataset.screen,
        };
      });
      t.log('press-probe ' + JSON.stringify({ respDown: pressProbe.respDown, respOut: pressProbe.respOut, respBackIn: pressProbe.respBackIn, respCancel: pressProbe.respCancel, tdDown: pressProbe.sDown.td, tdOut: pressProbe.sOut.td }));
      t.expect(sameRect(pressProbe.rIdle, pressProbe.rFocus), 'focus does not move button hit box');
      t.expect(sameRect(pressProbe.rIdle, pressProbe.rDown), 'press does not move button hit box');
      t.equal(pressProbe.sFocus.tr, 'none', 'focus applies zero transform');
      t.equal(pressProbe.sDown.tr, 'none', 'press applies zero transform');
      t.equal(pressProbe.respDown, 'press', 'pointerdown marks press on frame 0');
      t.expect(/^0s(?:, 0s)*$/.test(pressProbe.sDown.td), 'press compresses immediately (0ms): ' + pressProbe.sDown.td);
      t.expect(pressProbe.sDown.sh !== pressProbe.sFocus.sh, 'press changes inner bevel shadow cleanly');
      t.equal(pressProbe.sDown.ol, 'rgb(255, 255, 255)', 'white focus ring stays intact during press');
      t.equal(pressProbe.respOut, null, 'dragging off clears press synchronously');
      t.equal(pressProbe.sOut.td, '0.09s, 0.09s', 'release eases back over 90ms');
      t.equal(pressProbe.respBackIn, 'press', 'dragging back onto control restores press');
      t.equal(pressProbe.respCancel, null, 'pointercancel clears press with no stuck state');
      t.equal(pressProbe.cuesDelta, 0, 'canceled/dragged-off press emits zero audio cues');
      t.equal(pressProbe.screen, 'title', 'canceled press stays on Title');

      // Capture visual frame during held press on Title
      await page.evaluate(() => {
        const b = document.querySelector('[data-act="quick"]');
        b.focus({ preventScroll: true });
        const r = b.getBoundingClientRect();
        b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 12, clientX: r.left + 20, clientY: r.top + 20 }));
      });
      await saveShot(t, 'title-press');
      await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 12 })));

      // 2. Live rapid queued sequence within 140 ms: activate Settings -> mid-entrance Back -> mid-entrance GP
      // Tests real running->interrupted heading entrance (proving empty per-frame nav polls never cancel it) + <50 ms ack.
      const seq = await page.evaluate(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const raf = () => new Promise(requestAnimationFrame);
        const steps = [];
        const fire = async (sel) => {
          const btn = document.querySelector(sel);
          const t0 = performance.now();
          btn.click();
          const tSync = performance.now() - t0;
          const scr = document.body.dataset.screen;
          const heading = document.querySelector('.panel > canvas[data-pixel]:first-child, .logo');
          const anim = heading?.getAnimations?.()[0];
          const kf = anim?.effect?.getKeyframes?.()?.[0]?.transform || 'none';
          const dur = anim?.effect?.getTiming?.()?.duration || 0;
          const cue = window.__game.getState().audio.cues.at(-1);
          await raf();
          const tPaint = performance.now() - t0;
          steps.push({ sel, scr, tSync, tPaint, kf, dur, cue, animState: anim?.playState || 'none' });
        };
        await fire('[data-act="settings"]');
        await wait(20); // still well inside 140 ms heading entrance
        const prevAnim = window.TR_APP.App.screens.entrance;
        const prevWasRunning = prevAnim?.playState === 'running';
        await fire('[data-act="back"]');
        const prevCanceled = !!prevAnim && prevAnim.playState === 'idle';
        await wait(20); // still inside 140 ms Back heading entrance
        const backAnim = window.TR_APP.App.screens.entrance;
        const backWasRunning = backAnim?.playState === 'running';
        await fire('[data-act="gp"]');
        const backCanceled = !!backAnim && backAnim.playState === 'idle';
        return { steps, prevWasRunning, prevCanceled, backWasRunning, backCanceled };
      });
      t.log('rapid-seq ' + JSON.stringify(seq));
      t.equal(seq.steps.map((s) => s.scr), ['settings', 'title', 'teams'], 'every queued command executes cleanly with zero drops');
      t.equal(seq.steps.map((s) => s.kf), ['translateX(8px)', 'translateX(-8px)', 'translateX(8px)'], 'heading direction reverses on Back');
      t.equal(seq.steps.map((s) => s.dur), [140, 140, 140], 'heading entrance runs at 140 ms');
      t.equal(seq.steps.map((s) => s.cue), ['confirm:false', 'confirm:true', 'confirm:false'], 'accept/back cues match command direction');
      t.equal(seq.prevWasRunning, true, 'forward heading entrance stays running across animation frames until interrupted');
      t.equal(seq.prevCanceled, true, 'interrupting Back command cancels forward heading animation immediately');
      t.equal(seq.backWasRunning, true, 'Back heading entrance stays running across animation frames until interrupted');
      t.equal(seq.backCanceled, true, 'interrupting forward command cancels Back heading animation immediately');
      for (const s of seq.steps.slice(0, 2)) {
        t.expect(s.tSync < 35, `synchronous command ack ${s.sel} ${s.tSync.toFixed(1)}ms < 35ms`);
        t.expect(s.tPaint < 80, `live paint ack ${s.sel} ${s.tPaint.toFixed(1)}ms < 80ms`);
      }

      // 3. Held-Space guard (C4-09): Space within 500ms of screen arrival neither presses nor activates
      const spaceGuard = await page.evaluate(() => {
        const sc = window.TR_APP.App.screens;
        sc.shownAt = performance.now();
        const b = document.querySelector('[data-act="teamOk"]');
        b.focus({ preventScroll: true });
        const ev = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true });
        window.dispatchEvent(ev);
        const resp = b.dataset.uiResp || null;
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
        return { prevented: ev.defaultPrevented, resp, screen: document.body.dataset.screen };
      });
      t.equal(spaceGuard.prevented, true, 'held-Space guard blocks early Space');
      t.equal(spaceGuard.resp, null, 'blocked Space does not compress button');
      t.equal(spaceGuard.screen, 'teams', 'blocked Space does not leave Teams');

      // 4. Native Tab silent vs Arrow nav tick on Teams, plus locked team refusal (gator-gang)
      const navAudit = await page.evaluate(async () => {
        const cues = () => window.__game.getState().audio;
        const beforeTab = cues().cueN;
        const t0 = document.activeElement;
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab', key: 'Tab', bubbles: true, cancelable: true }));
        const afterTab = cues().cueN;
        // Arrow navigation triggers tick
        const sc = window.TR_APP.App.screens;
        const moved = sc.nav({ right: true });
        const afterArrow = cues();
        return { tabDelta: afterTab - beforeTab, moved, arrowDelta: afterArrow.cueN - afterTab, arrowCue: afterArrow.cues.at(-1), hadFocus: !!t0 };
      });
      t.equal(navAudit.tabDelta, 0, 'native Tab traversal emits zero audio cues');
      t.equal(navAudit.moved, true, 'directional arrow moves focus');
      t.equal(navAudit.arrowDelta, 1, 'directional arrow emits one cue');
      t.equal(navAudit.arrowCue, 'tick', 'directional arrow plays tick');

      // Locked team refusal on Teams
      const teamRefuse = await page.evaluate(() => {
        const b = document.querySelector('.tcard[data-act="locked"]');
        const rBefore = b.getBoundingClientRect();
        const nBefore = window.__game.getState().audio.cueN;
        b.click();
        const rAfter = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        const note = document.querySelector('[data-menu-note]');
        const a = window.__game.getState().audio;
        return {
          resp: b.dataset.uiResp || null,
          border: cs.borderColor,
          outline: cs.outlineColor,
          focused: document.activeElement === b,
          describedBy: b.getAttribute('aria-describedby'),
          noteId: note?.id || null,
          noteText: note?.textContent || '',
          noteParent: note?.parentElement?.className || '',
          cueDelta: a.cueN - nBefore,
          cue: a.cues.at(-1),
          sameBox: Math.abs(rBefore.width - rAfter.width) < 0.5 && Math.abs(rBefore.height - rAfter.height) < 0.5,
        };
      });
      t.log('team-refuse ' + JSON.stringify(teamRefuse));
      t.equal(teamRefuse.resp, 'refuse', 'locked team shows refuse state');
      t.equal(teamRefuse.border, 'rgb(255, 138, 122)', 'locked team gets distinct warm stopped edge');
      t.equal(teamRefuse.outline, 'rgb(255, 255, 255)', 'white focus ring remains unbroken on refused card');
      t.equal(teamRefuse.focused, true, 'refused card keeps focus');
      t.equal(teamRefuse.describedBy, 'menu-note', 'refused card wires aria-describedby to nearby note');
      t.expect(/unlock/i.test(teamRefuse.noteText), 'locked team explains unlock condition');
      t.equal(teamRefuse.cue, 'refuse', 'locked team emits refuse cue');
      t.equal(teamRefuse.sameBox, true, 'refused team hit box stays fixed');
      await saveShot(t, 'locked-team-refuse');
      await t.checkLayout({ allowScrollY: true });

      // 5. Locked class on Water Temperature -> note placed right after chosen locked class button
      await page.locator('[data-act="teamOk"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'classes', null, { timeout: 5000 });
      const clsRefuse = await page.evaluate(() => {
        const b = document.querySelector('[data-act="locked"][data-id="scald"]');
        b.click();
        const note = document.querySelector('[data-menu-note]');
        const br = b.getBoundingClientRect(), nr = note.getBoundingClientRect();
        return {
          resp: b.dataset.uiResp,
          nextSiblingIsNote: b.nextElementSibling === note,
          gapY: Math.round(nr.top - br.bottom),
          focused: document.activeElement === b,
          cue: window.__game.getState().audio.cues.at(-1),
        };
      });
      t.log('class-refuse ' + JSON.stringify(clsRefuse));
      t.equal(clsRefuse.resp, 'refuse', 'locked class marks refuse');
      t.equal(clsRefuse.nextSiblingIsNote, true, 'class refusal note sits immediately after chosen button');
      t.expect(clsRefuse.gapY >= -2 && clsRefuse.gapY <= 36, 'class refusal note sits right beneath chosen button: ' + clsRefuse.gapY);
      t.equal(clsRefuse.focused, true, 'locked class keeps focus');
      t.equal(clsRefuse.cue, 'refuse', 'locked class plays refuse cue');
      await saveShot(t, 'locked-class-refuse');

      // Moving focus off refused button clears refuse edge + aria-describedby
      const cleared = await page.evaluate(() => {
        const b = document.querySelector('[data-act="locked"][data-id="scald"]');
        document.querySelector('[data-act="back"]').focus({ preventScroll: true });
        return { resp: b.dataset.uiResp || null, desc: b.getAttribute('aria-describedby') };
      });
      t.equal(cleared.resp, null, 'moving focus clears refuse visual state');
      t.equal(cleared.desc, null, 'moving focus clears aria-describedby');

      // 6. Locked cup & Mirror on Grand Prix Cup Select
      await page.locator('[data-act="cls"][data-id="soak"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'cups', null, { timeout: 5000 });
      const cupRefuse = await page.evaluate(() => {
        const c = document.querySelector('.ccard[data-id="ouachita"]');
        c.click();
        const note1 = document.querySelector('[data-menu-note]');
        const afterCardRow = document.querySelector('.card-row').nextElementSibling === note1;
        const m = document.querySelector('.mirror-row [data-act="locked"]');
        m.click();
        const note2 = document.querySelector('[data-menu-note]');
        const afterMirrorRow = document.querySelector('.mirror-row').nextElementSibling === note2;
        return {
          afterCardRow, afterMirrorRow,
          cupRespAfterMirror: c.dataset.uiResp || null,
          mirrorResp: m.dataset.uiResp || null,
          cue: window.__game.getState().audio.cues.at(-1),
        };
      });
      t.equal(cupRefuse.afterCardRow, true, 'locked cup note sits immediately after card row');
      t.equal(cupRefuse.afterMirrorRow, true, 'locked Mirror note sits immediately after mirror row');
      t.equal(cupRefuse.cupRespAfterMirror, null, 'second refusal clears prior card refuse edge');
      t.equal(cupRefuse.mirrorResp, 'refuse', 'locked Mirror marks refuse');
      t.equal(cupRefuse.cue, 'refuse', 'locked Mirror emits refuse cue');
      await saveShot(t, 'locked-cup-refuse');

      // 7. Settings chip accept edge + fixed hit box + hosted score link response
      await page.locator('[data-act="back"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'classes', null, { timeout: 5000 });
      await page.locator('[data-act="back"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'teams', null, { timeout: 5000 });
      await page.locator('[data-act="back"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 5000 });
      await page.locator('[data-act="settings"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'settings', null, { timeout: 5000 });

      const chipCheck = await page.evaluate(async () => {
        const b = document.querySelector('[data-k="music"][data-v="false"]');
        const r0 = b.getBoundingClientRect();
        b.click();
        const respImmediate = b.dataset.uiResp || null;
        const r1 = b.getBoundingClientRect();
        const cue = window.__game.getState().audio.cues.at(-1);
        await new Promise((r) => setTimeout(r, 130));
        const respSettled = b.dataset.uiResp || null;
        return { respImmediate, respSettled, cue, sameBox: Math.abs(r0.width - r1.width) < 0.5 && Math.abs(r0.height - r1.height) < 0.5 };
      });
      t.equal(chipCheck.respImmediate, 'accept', 'Settings chip shows immediate accept edge');
      t.equal(chipCheck.respSettled, null, 'Settings chip accept edge settles cleanly after 90ms');
      t.equal(chipCheck.cue, 'confirm:false', 'Settings chip plays accept cue');
      t.equal(chipCheck.sameBox, true, 'Settings chip hit box stays fixed');
      await saveShot(t, 'settings-chip-accept');

      // Hosted score link response
      await page.locator('[data-act="back"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 5000 });
      const scoreLinkCheck = await page.evaluate(() => {
        const nav = document.querySelector('.scr-title .menu');
        const a = document.createElement('a');
        a.className = 'mbtn';
        a.dataset.score = 'open';
        a.href = '#score-test';
        a.textContent = 'High Scores';
        a.addEventListener('click', (e) => { e.preventDefault(); window.TR_APP.App.screens.intent('accept', a); });
        nav.append(a);
        const r0 = a.getBoundingClientRect();
        a.focus({ preventScroll: true });
        a.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 21, clientX: r0.left + 10, clientY: r0.top + 10 }));
        const downResp = a.dataset.uiResp || null;
        const r1 = a.getBoundingClientRect();
        const ol = getComputedStyle(a).outlineColor;
        window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 21 }));
        const before = window.__game.getState().audio.cueN;
        a.click();
        const acceptResp = a.dataset.uiResp || null;
        const after = window.__game.getState().audio;
        a.remove();
        return { downResp, acceptResp, ol, sameBox: Math.abs(r0.left - r1.left) < 0.5 && Math.abs(r0.top - r1.top) < 0.5, cueDelta: after.cueN - before, cue: after.cues.at(-1) };
      });
      t.equal(scoreLinkCheck.downResp, 'press', 'hosted score link compresses on pointerdown');
      t.equal(scoreLinkCheck.acceptResp, 'accept', 'hosted score link shows accept edge on activation');
      t.equal(scoreLinkCheck.ol, 'rgb(255, 255, 255)', 'hosted score link carries full white focus ring');
      t.equal(scoreLinkCheck.sameBox, true, 'hosted score link hit box stays fixed');
      t.equal(scoreLinkCheck.cueDelta, 1, 'hosted score link emits single accept cue');
      t.equal(scoreLinkCheck.cue, 'confirm:false', 'hosted score link plays confirm:false');
    },
  },
  {
    name: 'w3-b08 W5-S4-02 / W5-S2-13: Reduced Motion static edges (zero animations) and Muted silence across all intents',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      await freshLiveBoot(t);
      await page.locator('[data-act="settings"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'settings', null, { timeout: 5000 });
      await page.locator('[data-k="reducedMotion"][data-v="true"]').click();
      await page.locator('[data-k="sound"][data-v="false"]').click();
      await page.locator('[data-act="back"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 5000 });

      const reduced = await page.evaluate(() => {
        const before = window.__game.getState().audio.cueN;
        const quick = document.querySelector('[data-act="quick"]');
        const td = getComputedStyle(quick).transitionDuration;
        quick.click();
        const heading = document.querySelector('.panel > canvas[data-pixel]:first-child, .logo');
        const animCount = (heading?.getAnimations?.() || []).length;
        window.TR_APP.App.screens.nav({ right: true });
        const locked = document.querySelector('.tcard[data-act="locked"]');
        locked.click();
        const resp = locked.dataset.uiResp || null;
        const border = getComputedStyle(locked).borderColor;
        const note = document.querySelector('[data-menu-note]')?.textContent || '';
        const after = window.__game.getState().audio.cueN;
        return { reducedClass: document.body.classList.contains('reduced-motion'), td, animCount, resp, border, note, cueDelta: after - before };
      });
      t.log('reduced-muted ' + JSON.stringify(reduced));
      t.equal(reduced.reducedClass, true, 'reduced-motion class is active');
      t.equal(reduced.td, '0s', 'Reduced Motion uses static instant edges (0s transition)');
      t.equal(reduced.animCount, 0, 'Reduced Motion creates zero heading animations');
      t.equal(reduced.resp, 'refuse', 'Reduced Motion still shows crisp static refuse edge');
      t.equal(reduced.border, 'rgb(255, 138, 122)', 'Reduced Motion refuse edge retains #FF8A7A');
      t.expect(/unlock/i.test(reduced.note), 'Reduced Motion keeps readable nearby refusal note');
      t.equal(reduced.cueDelta, 0, 'Muted sound setting emits zero menu audio cues');
      await saveShot(t, 'reduced-refuse');
    },
  },
];
