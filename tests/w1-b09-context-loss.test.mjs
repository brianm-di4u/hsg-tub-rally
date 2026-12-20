// W1-B09 (W3-S5-01): WebGL context-loss suspension, resource/clock refit, deliberate resume,
// overlapping holds (Pause, hidden, hostHold, repeated loss), mid-circle & Row task preservation,
// held-input release, audio hold/zero hidden wakes, and single skip-finish settlement.

async function loseGl(page) {
  await page.evaluate(() => {
    const gl = document.querySelector('#gl').getContext('webgl2') || document.querySelector('#gl').getContext('webgl');
    window.__lose = window.__lose || gl.getExtension('WEBGL_lose_context');
    window.__lose.loseContext();
  });
  await page.waitForFunction(() => {
    const e = document.querySelector('#boot-error');
    return e && !e.hidden && /graphics/i.test(e.textContent);
  }, null, { timeout: 5000 });
}

async function restoreGl(page) {
  await page.evaluate(() => window.__lose && window.__lose.restoreContext());
  await page.waitForFunction(() => document.querySelector('#boot-error').hidden, null, { timeout: 5000 });
}

function canvasVariance(page) {
  return page.evaluate(() => {
    const c = document.querySelector('#gl');
    const tmp = document.createElement('canvas');
    tmp.width = 32; tmp.height = 32;
    const g = tmp.getContext('2d');
    g.drawImage(c, 0, 0, 32, 32);
    const d = g.getImageData(0, 0, 32, 32).data;
    let sum = 0, min = 255, max = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
      sum += l; if (l < min) min = l; if (l > max) max = l;
    }
    return { mean: +(sum / 1024).toFixed(1), span: +(max - min).toFixed(1) };
  });
}

export const tests = [
  {
    name: 'W3-S5-01 gl-loss-holds-race: live race holds still during context loss, releases input, refits on restore, and keeps manual pause paused',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('newGame', { track: 'bathhouse-row', seed: 7 });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(6);
      // Hold keyboard steering left while live
      await t.page.keyboard.down('ArrowLeft');
      await t.waitFrames(4);
      await loseGl(t.page);
      const snap0 = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, me = r.karts[r.player];
        return {
          glLost: a.glLost, paused: a.paused, steps: a.steps, drawn: a.drawn,
          rTime: r.time, s: me.s, x: me.x, gal: me.water.gal,
          time: a.time, deco: a.decoTime, bob: a.fx.bobT, uTime: a.views[r.player].mat.uniforms.uTime.value,
        };
      });
      // Wait >10 animation frames while lost
      await t.waitFrames(14);
      const snap1 = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, me = r.karts[r.player];
        return {
          glLost: a.glLost, paused: a.paused, steps: a.steps, drawn: a.drawn,
          rTime: r.time, s: me.s, x: me.x, gal: me.water.gal,
          time: a.time, deco: a.decoTime, bob: a.fx.bobT, uTime: a.views[r.player].mat.uniforms.uTime.value,
        };
      });
      t.equal(snap0.glLost, true, 'glLost flag set during loss');
      t.equal(snap1, snap0, 'steps, draws, position, water, and clocks stay strictly frozen across 14 lost frames');
      // Release the held key before restore (simulating player lifting finger during stall)
      await t.page.keyboard.up('ArrowLeft');

      // Restore context -> notice clears, fresh frame renders, race stays paused until deliberate resume
      await restoreGl(t.page);
      await t.waitFrames(5);
      const afterRestore = await t.state();
      const px = await canvasVariance(t.page);
      t.log('post-restore', JSON.stringify({ drawnBefore: snap0.drawn, drawnAfter: afterRestore.render.drawn, draws: afterRestore.render.draws, steps: afterRestore.steps, screen: afterRestore.screen, px }));
      t.expect(afterRestore.render.drawn > snap0.drawn && afterRestore.render.draws > 0, 'fresh frame rendered after restore');
      t.expect(px.span > 15, `usable non-blank image after restore (span=${px.span})`);
      t.equal(afterRestore.steps, snap0.steps, 'race stays held until deliberate resume');
      t.equal(afterRestore.screen, 'pause', 'Pause screen awaits deliberate resume');
      await t.shot('b09-gl-restored-paused');

      // Deliberate Resume via Pause menu -> 3-2-1 countdown -> advances cleanly on first live frame without catch-up burst
      const resumeTrace = await t.page.evaluate(async () => {
        const a = TR_APP.App;
        const startSteps = a.steps;
        document.querySelector('[data-act="resume"]').click();
        await new Promise(requestAnimationFrame);
        const f1 = { resumeT: a.resumeT, steps: a.steps, acc: a.acc };
        // Wait until the 3-2-1 countdown finishes, then capture the VERY FIRST live frame that steps
        let firstLive = null;
        for (let i = 0; i < 120; i++) {
          await new Promise(requestAnimationFrame);
          if (a.resumeT === 0 && a.steps > startSteps) {
            firstLive = { steps: a.steps, delta: a.steps - startSteps, acc: a.acc };
            break;
          }
        }
        return { startSteps, f1, firstLive };
      });
      t.log('resume trace', JSON.stringify(resumeTrace));
      t.expect(resumeTrace.f1.resumeT > 0, 'deliberate resume enters 3-2-1 hold');
      t.equal(resumeTrace.f1.steps, snap0.steps, 'steps stay frozen during resume countdown');
      t.expect(!!resumeTrace.firstLive && resumeTrace.firstLive.delta >= 1 && resumeTrace.firstLive.delta <= 15, `first live frame advances cleanly without catch-up jump (+${resumeTrace.firstLive?.delta} steps)`);

      // Second case: ALREADY manually paused race -> lose & restore -> stays paused with focus intact
      await t.page.keyboard.press('Escape');
      await t.waitFrames(3);
      const pBefore = await t.state();
      t.equal(pBefore.screen, 'pause', 'manual pause open before second loss');
      await loseGl(t.page);
      await t.waitFrames(8);
      await restoreGl(t.page);
      await t.waitFrames(5);
      const pAfter = await t.state();
      t.equal(pAfter.paused, true, 'previously paused race stays paused after restore');
      t.equal(pAfter.screen, 'pause', 'pause screen preserved');
      t.equal(pAfter.steps, pBefore.steps, 'zero steps during paused context loss/restore');
    },
  },
  {
    name: 'W3-S5-01 context-loss-during-circle & qa6_loss: mid-circle, Row timed task, hostHold, hidden overlap, and repeated loss',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(12000);
      // 1) Rules of the Row: trigger a fumble circle -> lose context -> verify strict stillness across 12 lost frames
      await t.game('newGame', { mode: 'row', track: 'bathhouse-row', heatTeams: ['engine-six', 'lather-linen'], team: 'engine-six', label: 'Semifinal', seed: 9, paused: true });
      await t.game('act', 'skipCountdown');
      await t.game('act', 'hit', 4); // enters circle state
      await t.game('step', 7);
      await t.waitFrames(2);
      await t.page.evaluate(() => {
        // Resume live and immediately trigger context loss in the same turn before any extra frame steps
        __game.resume();
        const gl = document.querySelector('#gl').getContext('webgl2') || document.querySelector('#gl').getContext('webgl');
        window.__lose = window.__lose || gl.getExtension('WEBGL_lose_context');
        window.__lose.loseContext();
      });
      await t.page.waitForFunction(() => {
        const e = document.querySelector('#boot-error');
        return e && !e.hidden && /graphics/i.test(e.textContent);
      }, null, { timeout: 5000 });
      const beforeCircle = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, me = r.karts[r.player], v = a.views[r.player];
        return { steps: a.steps, state: me.state, stateT: me.stateT, circleA: v.circleA, gal: me.water.gal, rTime: r.time };
      });
      t.equal(beforeCircle.state, 'circle', 'tub is mid-circle when context loss fires');
      await t.waitFrames(12);
      const duringCircle = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, me = r.karts[r.player], v = a.views[r.player];
        return { steps: a.steps, state: me.state, stateT: me.stateT, circleA: v.circleA, gal: me.water.gal, rTime: r.time };
      });
      t.equal(duringCircle.stateT, beforeCircle.stateT, 'circle timer holds during loss');
      t.equal(duringCircle.circleA, beforeCircle.circleA, 'circle orbit angle holds during loss');
      t.equal(duringCircle.gal, beforeCircle.gal, 'water holds during loss');

      // 2) Overlapping hidden + context loss: hide while lost, restore GL while still hidden -> stays held
      await t.page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await restoreGl(t.page);
      await t.waitFrames(6);
      const hiddenRestored = await t.state();
      t.equal(hiddenRestored.steps, duringCircle.steps, 'restoring GL while hidden advances zero steps');
      t.equal(hiddenRestored.audio.schedulerRunning, false, 'audio scheduler stays stopped while hidden');
      await t.page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await t.waitFrames(4);
      const shownAgain = await t.state();
      t.equal(shownAgain.paused, true, 'stays paused after showing page until deliberate resume');
      t.equal(shownAgain.steps, duringCircle.steps, 'zero steps until deliberate resume');

      // 3) Overlapping hostHold + repeated context loss: hostHold preserves focus & does not open Pause on top
      await t.game('scene', 'title');
      await t.waitFrames(3);
      const invokerAct = await t.page.evaluate(() => {
        const btn = document.querySelector('[data-act="records"]');
        btn.focus();
        TR_APP.setHostHold(true, btn);
        return btn.dataset.act;
      });
      await loseGl(t.page);
      await t.waitFrames(6);
      await restoreGl(t.page);
      await t.waitFrames(4);
      const stillHostHeld = await t.state();
      t.equal(stillHostHeld.hostHold, true, 'hostHold survives context loss and restore');
      const focusAfterRelease = await t.page.evaluate(() => {
        TR_APP.setHostHold(false);
        return document.activeElement?.dataset?.act || null;
      });
      t.equal(focusAfterRelease, invokerAct, 'releasing hostHold restores focus to invoker');
      const px2 = await canvasVariance(t.page);
      t.expect(px2.span > 10, `repeated context restore still produces valid image (span=${px2.span})`);
    },
  },
  {
    name: 'W3-S5-01 qa6_audio_hold & rally-freeze: zero hidden wake requests, silent mute, and single skip-finish settlement',
    viewports: ['desktop'],
    async run(t) {
      await t.page.addInitScript(() => {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        window.__acResumeHidden = 0;
        window.__acResumeVisible = 0;
        const origResume = AC.prototype.resume;
        AC.prototype.resume = function (...a) {
          if (document.hidden) window.__acResumeHidden++;
          else window.__acResumeVisible++;
          return origResume.apply(this, a);
        };
      });
      await t.reload();
      await t.waitIdle(12000);
      // Unlock audio with a visible click
      await t.page.mouse.click(200, 200);
      await t.waitFrames(2);
      await t.game('newGame', { track: 'bathhouse-row', seed: 7 });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(4);
      t.equal((await t.state()).audio.started, true, 'audio unlocked');

      // Hide page and fire gesture + gamepad wake attempts + cues -> ZERO hidden wakes, ZERO cues, scheduler stopped
      const hiddenCheck = await t.page.evaluate(async () => {
        const beforeCues = __game.getState().audio.cueN;
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('click'));
        window.dispatchEvent(new Event('pointerdown'));
        window.dispatchEvent(new Event('keydown'));
        __game.act('event', { type: 'boost', kind: 'hot' });
        await new Promise((r) => setTimeout(r, 80));
        const a = __game.getState().audio;
        return {
          hiddenResumes: window.__acResumeHidden,
          schedulerRunning: a.schedulerRunning,
          ctx: a.ctx,
          cueDelta: a.cueN - beforeCues,
          held: a.kit?.held,
        };
      });
      t.log('hidden audio check', JSON.stringify(hiddenCheck));
      t.equal(hiddenCheck.hiddenResumes, 0, 'zero AudioContext.resume() calls while hidden');
      t.equal(hiddenCheck.schedulerRunning, false, '25 ms scheduler timer stopped while hidden');
      t.equal(hiddenCheck.cueDelta, 0, 'zero SFX cues scheduled while hidden');

      // Restore visibility -> audio resumes and a fresh cue plays once; mute keeps cues silent
      await t.page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await t.waitFrames(4);
      const beforeCue = (await t.state()).audio.cueN;
      await t.game('act', 'event', { type: 'boost', kind: 'hot' });
      const afterCue = (await t.state()).audio.cueN;
      t.equal(afterCue, beforeCue + 1, 'fresh cue plays once after visibility returns');

      // Mute -> zero cues
      await t.page.evaluate(() => { TR_APP.App.save.settings.sound = false; TR_APP.App.screens.app.onMenu('set', { k: 'sound', v: 'false' }); });
      const beforeMute = (await t.state()).audio.cueN;
      await t.game('act', 'event', { type: 'boost', kind: 'hot' });
      t.equal((await t.state()).audio.cueN, beforeMute, 'muted setting stays silent');

      // Finish via skip with held input -> settles once cleanly, no race steps after done
      await t.game('newGame', { track: 'bathhouse-row', mode: 'quick', laps: 1, seed: 7, paused: true });
      await t.game('act', 'skipCountdown');
      await t.page.evaluate(() => {
        const r = TR_APP.App.race, me = r.karts[r.player];
        me.lap = 2; me.finished = true; me.finishT = 40.5; r.time = 43.0; r.finishOrder.push(me.id);
      });
      await t.game('resume');
      await t.waitFrames(3);
      await t.page.keyboard.down('ArrowRight');
      await t.page.keyboard.press('Enter'); // skip to results
      await t.page.waitForFunction(() => __game.getState().screen === 'results', null, { timeout: 6000 });
      const doneSteps = (await t.state()).steps;
      await t.waitFrames(8);
      await t.page.keyboard.up('ArrowRight');
      const later = await t.state();
      t.equal(later.race.phase, 'done', 'race classified as done');
      t.equal(later.steps, doneSteps, 'zero race steps after classification with input held');
    },
  },
];
