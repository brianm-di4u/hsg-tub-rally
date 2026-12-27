// W3-B01 (W4-S4-08 / W4-S5-03): Common hold boundary across Pause, Resume 3-2-1, hidden/pagehide,
// repeated pageshow, held gamepad, graphics loss, rotation, and hosted score dialog on desktop & mobile.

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
      ids25: () => [...active.entries()].filter(([, ms]) => ms === 25).map(([id]) => id),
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

async function mountHostedParent(page, gameUrl) {
  const parentUrl = new URL('./play/w3b01-host/', gameUrl).href;
  const siblingUrl = new URL('./play/w3b01-sib.html', gameUrl).href;
  await page.route(siblingUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<script>window.spoof=function(d){parent.frames.rally.postMessage(d,location.origin);};</script>',
  }));
  await page.route(parentUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>html,body{margin:0;height:100%}iframe[name=rally]{display:block;border:0;width:100vw;height:100dvh}iframe[name=sibling]{display:none}</style>' +
      '<script>window.received=[];addEventListener("message",e=>{if(e.source===document.querySelector("iframe[name=rally]").contentWindow&&e.origin===location.origin)window.received.push(e.data);});</script>' +
      '<iframe name="rally" src="' + gameUrl + '"></iframe><iframe name="sibling" src="' + siblingUrl + '"></iframe>',
  }));
  await page.goto(parentUrl);
  await page.waitForFunction(() => window.received.some((m) => m.type === 'hello'), null, { timeout: 14000 });
  const f = page.frame({ name: 'rally' });
  await f.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 14000 });
  const send = (type, extra = {}) => page.evaluate(([tp, ex]) => {
    frames.rally.postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: tp, ...ex }, location.origin);
  }, [type, extra]);
  await send('ready');
  return { f, send };
}

export const tests = [
  {
    name: 'W3-B01 W4-S4-08 tr_audio_hold & sonic-scheduler-holds: live shield/Jet/circle held across Pause, double hide/pagehide, held pad, rotate, glLost, and 3-2-1 resume',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await instrumentTimers(t.page);
      await t.reload();
      await t.waitIdle(15000);
      const mobile = t.viewport === 'mobile';

      // Gesture unlock with music enabled
      if (mobile) await t.page.locator('[data-act="gp"]').tap();
      else await t.page.mouse.click(200, 200);
      await t.page.waitForFunction(() => window.__game.getState().audio.started && window.__game.getState().audio.ctx === 'running', null, { timeout: 5000 });

      await t.game('newGame', { track: 'bathhouse-row', seed: 7 });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(4);

      // Stage live shield (2), active Jet (1.2 s), and mid-circle fumble
      await t.page.evaluate(async () => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player];
        __game.act('hit', 4);
        k.shield = 2; k.boostT = 2.4; k.boostKind = 'jet';
        await new Promise(requestAnimationFrame);
      });
      const liveInfo = await t.page.evaluate(() => ({
        t25: window.__audioTimers.count25(),
        a: __game.getState().audio,
      }));
      t.equal(liveInfo.t25, 1, 'exactly one 25 ms scheduler while racing');
      t.equal(liveInfo.a.schedulerRunning, true, 'audioState reports schedulerRunning=true');

      // 1) Pause race -> 0 intervals, kit held, paused Settings still works and plays UI cue
      if (mobile) await t.page.locator('#t-pause').click();
      else await t.page.keyboard.press('Escape');
      await t.waitFrames(3);
      const snapPaused = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
        return {
          t25: window.__audioTimers.count25(),
          sched: __game.getState().audio.schedulerRunning,
          held: __game.getState().audio.kit?.held,
          bars: __game.getState().audio.kit?.info?.bars ?? 0,
          steps: a.steps, stateT: +k.stateT.toFixed(4), boostT: +k.boostT.toFixed(4), shield: k.shield, circleA: +v.circleA.toFixed(4),
          cueN: __game.getState().audio.cueN,
        };
      });
      t.equal(snapPaused.t25, 0, 'Pause stops 25 ms scheduler interval');
      t.equal(snapPaused.sched, false, 'schedulerRunning=false on Pause');
      t.equal(snapPaused.held, true, 'kit held on Pause');

      // Open paused Settings and verify visible UI feedback still works
      await t.page.locator('[data-act="settings"]').click();
      await t.waitFrames(2);
      const cueInSettings = (await t.state()).audio.cueN;
      t.expect(cueInSettings > snapPaused.cueN, 'intentional UI feedback plays while paused & visible');
      await t.page.locator('[data-act="back"]').click();
      await t.waitFrames(2);

      // 2) Hide & restore TWICE (visibilitychange + pagehide + held pad + hidden pageshow) + rotate + glLost
      const hiddenTrace = await t.page.evaluate(async () => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player];
        const bars0 = __game.getState().audio.kit?.info?.bars ?? 0;
        const steps0 = a.steps;
        // Simulate held gamepad button
        navigator.getGamepads = () => [{
          index: 0, connected: true, axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 })),
        }];
        const checks = [];
        for (let cycle = 0; cycle < 2; cycle++) {
          Object.defineProperty(document, 'hidden', { configurable: true, value: true });
          document.dispatchEvent(new Event('visibilitychange'));
          window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
          // Spurious pageshow & gesture while still hidden
          window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
          window.dispatchEvent(new Event('click'));
          await new Promise((res) => setTimeout(res, 60));
          checks.push({
            cycle,
            t25: window.__audioTimers.count25(),
            hiddenResumes: window.__audioTimers.hiddenResumes,
            ctx: __game.getState().audio.ctx,
            barsDelta: (__game.getState().audio.kit?.info?.bars ?? 0) - bars0,
            stepsDelta: a.steps - steps0,
          });
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
          window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
          await new Promise((res) => setTimeout(res, 40));
        }
        navigator.getGamepads = () => [];
        return {
          checks,
          stillPaused: a.paused,
          t25After: window.__audioTimers.count25(),
          stateT: +k.stateT.toFixed(4), boostT: +k.boostT.toFixed(4), shield: k.shield,
        };
      });
      t.log('hidden cycles', JSON.stringify(hiddenTrace));
      for (const c of hiddenTrace.checks) {
        t.equal(c.t25, 0, `cycle ${c.cycle}: zero 25 ms intervals while hidden`);
        t.equal(c.hiddenResumes, 0, `cycle ${c.cycle}: zero hidden AudioContext.resume calls`);
        t.equal(c.barsDelta, 0, `cycle ${c.cycle}: zero new bars scheduled while hidden`);
        t.equal(c.stepsDelta, 0, `cycle ${c.cycle}: zero race steps while hidden`);
      }
      t.equal(hiddenTrace.stillPaused, true, 'Pause survives hide/show cycles');
      t.equal(hiddenTrace.t25After, 0, 'scheduler stays stopped while Pause still holds');

      // Rotate viewport + simulate WebGL context loss/restore during held return
      const origVp = t.page.viewportSize();
      await t.page.setViewportSize({ width: origVp.height, height: origVp.width });
      await t.waitFrames(2);
      await t.page.evaluate(() => {
        const gl = document.querySelector('#gl').getContext('webgl2') || document.querySelector('#gl').getContext('webgl');
        window.__loseH = window.__loseH || gl.getExtension('WEBGL_lose_context');
        window.__loseH.loseContext();
      });
      await t.page.waitForFunction(() => !document.querySelector('#boot-error').hidden, null, { timeout: 5000 });
      t.equal(await t.page.evaluate(() => window.__audioTimers.count25()), 0, 'zero intervals during glLost');
      await t.page.evaluate(() => window.__loseH.restoreContext());
      await t.page.waitForFunction(() => document.querySelector('#boot-error').hidden, null, { timeout: 5000 });
      await t.page.setViewportSize(origVp);
      await t.waitFrames(2);
      await t.shot('w3-b01-audio-hold-paused');

      // 3) Deliberate Resume: during 3-2-1 countdown, scheduler MUST STAY STOPPED & held;
      //    once countdown ends, EXACTLY ONE scheduler wakes and active shield/Jet/circle continue unchanged!
      const resumeCheck = await t.page.evaluate(async () => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
        const before = { steps: a.steps, stateT: +k.stateT.toFixed(4), boostT: +k.boostT.toFixed(4), shield: k.shield, circleA: +v.circleA.toFixed(4), bars: __game.getState().audio.kit?.info?.bars ?? 0 };
        document.querySelector('[data-act="resume"]').click();
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const midCount = {
          resumeT: +a.resumeT.toFixed(3),
          t25: window.__audioTimers.count25(),
          held: __game.getState().audio.kit?.held,
          muffled: __game.getState().audio.muffled,
          steps: a.steps,
          stateT: +k.stateT.toFixed(4),
          boostT: +k.boostT.toFixed(4),
          circleA: +v.circleA.toFixed(4),
          bars: __game.getState().audio.kit?.info?.bars ?? 0,
        };
        // Wait for 3-2-1 countdown to complete naturally
        let live = null;
        for (let i = 0; i < 160; i++) {
          await new Promise(requestAnimationFrame);
          if (a.resumeT === 0 && a.steps > before.steps) {
            await new Promise((res) => setTimeout(res, 60));
            live = {
              t25: window.__audioTimers.count25(),
              ids: window.__audioTimers.ids25(),
              held: __game.getState().audio.kit?.held,
              sched: __game.getState().audio.schedulerRunning,
              bars: __game.getState().audio.kit?.info?.bars ?? 0,
              steps: a.steps,
              shield: k.shield,
              boostT: +k.boostT.toFixed(3),
            };
            break;
          }
        }
        return { before, midCount, live };
      });
      t.log('resume check', JSON.stringify(resumeCheck));
      t.expect(resumeCheck.midCount.resumeT > 0, 'entered 3-2-1 resume countdown');
      t.equal(resumeCheck.midCount.t25, 0, 'scheduler stays stopped during 3-2-1 resume hold');
      t.equal(resumeCheck.midCount.held, true, 'kit stays held during 3-2-1 resume hold');
      t.equal(resumeCheck.midCount.steps, resumeCheck.before.steps, 'steps frozen during 3-2-1');
      t.equal(resumeCheck.midCount.stateT, resumeCheck.before.stateT, 'circle timer frozen during 3-2-1');
      t.equal(resumeCheck.midCount.boostT, resumeCheck.before.boostT, 'Jet timer frozen during 3-2-1');
      t.equal(resumeCheck.midCount.circleA, resumeCheck.before.circleA, 'crew orbit frozen during 3-2-1');
      t.equal(resumeCheck.midCount.bars, resumeCheck.before.bars, 'zero new bars during 3-2-1');
      t.expect(!!resumeCheck.live, 'resumed cleanly after 3-2-1');
      t.equal(resumeCheck.live.t25, 1, 'EXACTLY ONE 25 ms scheduler after resume');
      t.equal(resumeCheck.live.held, false, 'kit released after 3-2-1');
      t.equal(resumeCheck.live.shield, 2, 'shield preserved through holds');
      const dtSteps = (resumeCheck.live.steps - resumeCheck.before.steps) / 60;
      t.expect(resumeCheck.live.boostT > 0 && Math.abs((resumeCheck.before.boostT - resumeCheck.live.boostT) - dtSteps) < 0.02, `Jet timer continues by exact sim dt (${resumeCheck.before.boostT} -> ${resumeCheck.live.boostT}, steps=${resumeCheck.live.steps - resumeCheck.before.steps})`);
      t.expect(resumeCheck.live.bars - resumeCheck.before.bars <= 2, `no catch-up bar burst (${resumeCheck.before.bars} -> ${resumeCheck.live.bars})`);

      // 4) Muted + Reduced Motion check: zero output gain and zero cues across resume
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'true' });
      await t.waitFrames(3);
      const muted = await t.page.evaluate(() => {
        const c0 = __game.getState().audio.cueN;
        __game.act('event', { type: 'boost', kind: 'hot' });
        return { on: __game.getState().audio.on, master: __game.getState().audio.mix?.master, cueDelta: __game.getState().audio.cueN - c0, reduced: document.body.classList.contains('reduced-motion') };
      });
      t.equal(muted.on, false, 'muted state active');
      t.equal(muted.cueDelta, 0, 'zero cues when muted');
      t.equal(muted.reduced, true, 'reduced motion mirrored');
    },
  },
  {
    name: 'W3-B01 W4-S4-08 tr_audio_host & sonic-scheduler-holds: hosted score dialog holds scheduler/focus/runId across spoofs & hide, restores single scheduler on trusted close',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const mobile = t.viewport === 'mobile';
      await instrumentTimers(t.page);
      const { f, send } = await mountHostedParent(t.page, t.page.url());

      // Unlock audio inside hosted frame with music on
      await f.locator('[data-act="records"]').click();
      await f.waitForFunction(() => window.__game.getState().screen === 'records' && window.__game.getState().audio.started, null, { timeout: 6000 });
      await f.locator('[data-score="open"]').waitFor({ state: 'visible', timeout: 5000 });
      t.equal(await f.evaluate(() => window.__audioTimers.count25()), 1, 'one scheduler running on Records');

      // Open High Scores -> 0 intervals, hostHold=true, context suspended
      const scoreBtn = f.locator('[data-score="open"]');
      if (mobile) await scoreBtn.tap();
      else { await scoreBtn.focus(); await t.page.keyboard.press('Enter'); }
      await t.page.waitForFunction(() => window.received.filter((m) => m.type === 'open').length === 1, null, { timeout: 5000 });
      const duringOpen = await f.evaluate(() => ({
        t25: window.__audioTimers.count25(),
        hostHold: __game.getState().hostHold,
        audioHost: __game.getState().audio.hostHold,
        sched: __game.getState().audio.schedulerRunning,
        inert: document.querySelector('#screens').inert,
      }));
      t.equal(duringOpen, { t25: 0, hostHold: true, audioHost: true, sched: false, inert: true }, 'High Scores stops scheduler and holds mounted game');

      // Hide + show + spoofed closed cannot release host hold or wake scheduler
      await f.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await f.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await t.page.evaluate(() => frames.sibling.spoof({ channel: 'hsg-scores-v1', game: 'tub-rally', type: 'closed' }));
      await send('closed', { game: 'wrong-game' });
      const afterSpoof = await f.evaluate(() => ({ t25: window.__audioTimers.count25(), hostHold: __game.getState().hostHold, inert: document.querySelector('#screens').inert }));
      t.equal(afterSpoof, { t25: 0, hostHold: true, inert: true }, 'hide/show and spoofed closed keep hostHold and zero intervals');

      // Trusted closed restores invoker focus and exactly ONE scheduler
      await send('closed');
      await f.waitForFunction(() => !document.querySelector('#screens').inert && document.activeElement?.matches('[data-score="open"]'), null, { timeout: 5000 });
      t.equal(await f.evaluate(() => window.__audioTimers.count25()), 1, 'trusted closed restores exactly one scheduler');
      await f.locator('[data-act="back"]').click();
      await f.waitForFunction(() => window.__game.getState().screen === 'title', null, { timeout: 5000 });

      // Eligible finished result (Water Fight): Share twice -> same runId, 0 intervals during dialog, focus & 1 scheduler restored
      await f.locator('[data-act="battle"]').click();
      await f.locator('[data-act="teamOk"]').click();
      await f.locator('[data-act="cls"][data-id="soak"]').click();
      await f.waitForFunction(() => window.__game.getState().race?.mode === 'battle', null, { timeout: 10000 });
      await f.evaluate(() => { window.__game.pause(); window.__game.step(9300); });
      await f.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 8000 });
      const shareBtn = f.locator('[data-score="share"]');
      await shareBtn.waitFor({ state: 'visible', timeout: 5000 });
      await t.shot('w3-b01-audio-host-results');

      for (let rep = 1; rep <= 2; rep++) {
        if (mobile) await shareBtn.tap();
        else { await shareBtn.focus(); await t.page.keyboard.press('Enter'); }
        await t.page.waitForFunction((n) => window.received.filter((m) => m.type === 'share').length === n, rep, { timeout: 5000 });
        t.equal(await f.evaluate(() => window.__audioTimers.count25()), 0, `share #${rep}: zero intervals during share dialog`);
        await send('closed');
        await f.waitForFunction(() => !document.querySelector('#screens').inert && document.activeElement?.matches('[data-score="share"]'), null, { timeout: 5000 });
        t.equal(await f.evaluate(() => window.__audioTimers.count25()), 1, `share #${rep}: single scheduler restored on trusted close`);
      }
      const shares = await t.page.evaluate(() => window.received.filter((m) => m.type === 'share'));
      t.equal(shares[0].runId, shares[1].runId, 'repeated share reuses identical runId');
      t.equal(shares[0].board, 'water-fight', 'eligible result board preserved');
    },
  },
];
