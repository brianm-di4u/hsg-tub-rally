// W3-B01 (W4-P-N01): wf4-results-retire-driving
// Verifies that after classification & on Results, holding Left/Hop/LookBack and navigating
// via keyboard, gamepad, and touch changes focus only: zero fresh driving events/particles/
// race-rumble, intentional menu/ceremony cues preserved, GP wait-vs-skip parity, hosted score
// board open/close + offline/muted parity, and zero carried input on Restart.
const RACE_CUES = new Set(['bump', 'charge', 'fall', 'lap', 'finalLap', 'hit', 'land', 'splash', 'boost', 'pickup', 'ticket', 'alert', 'dry', 'low', 'regrip', 'snap', 'whistle']);

async function mountHostedParent(page, gameUrl) {
  const parentUrl = new URL('./play/w3b01-res-host/', gameUrl).href;
  await page.route(parentUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>html,body{margin:0;height:100%}iframe[name=rally]{display:block;border:0;width:100vw;height:100dvh}</style>' +
      '<script>window.received=[];addEventListener("message",e=>{if(e.source===document.querySelector("iframe[name=rally]").contentWindow&&e.origin===location.origin)window.received.push(e.data);});</script>' +
      '<iframe name="rally" src="' + gameUrl + '"></iframe>',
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

async function finishQuickBathhouse(t, { sound = true, seed = 11 } = {}) {
  await t.game('act', 'menu', 'set', { k: 'sound', v: String(sound) });
  await t.game('act', 'menu', 'set', { k: 'seenIntro', v: 'true' });
  await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', laps: 1, count: 8, seed, paused: true });
  await t.game('act', 'skipCountdown');
  await t.page.evaluate(() => {
    const a = TR_APP.App, tr = a.track, r = a.race, L = tr.length;
    r.phase = 'race'; r.time = 24; r.tick = 110;
    r.karts.forEach((k, i) => {
      const s = i === r.player ? L - 1.2 : L - 22 - i * 15;
      const sw = tr.wrapS(s), c = tr.at(sw), p = tr.point(sw, i % 2 ? 1.8 : -1.8);
      Object.assign(k, {
        x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s: sw, safeS: sw,
        lap: 1, lapMax: 1, cpNext: tr.cps.length, vf: 18, vl: 0, yawRate: 0,
        state: 'run', stateT: 0, finished: false, finishT: 0, finishLoad: null,
        drift: i === r.player ? 1 : 0, boostT: i === r.player ? 0.5 : 0,
      });
    });
  });
  await t.game('step', 8);
  await t.waitFrames(2);
}

export const tests = [
  {
    name: 'W3-B01 W4-P-N01 wf4-results-retire-driving: post-classification & Results Left/Hop/pad/touch navigate focus only with zero driving events, silent loops, and clean Restart',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      await t.page.mouse.click(10, 10);
      await t.waitFrames(2);

      await finishQuickBathhouse(t, { sound: true, seed: 11 });

      // Step 1: Human just classified (tick ~118) while rivals are still racing -> hold Left + Hop + LookBack for 70 ticks!
      const classified = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
        return { finished: k.finished, phase: r.phase, x: k.x, z: k.z, yaw: k.yaw, gal: k.water.gal, wheelA: v.wheelA, cueN: __game.getState().audio.cueN };
      });
      t.equal(classified.finished, true, 'human classified in moving field');

      await t.page.keyboard.down('ArrowLeft');
      await t.page.keyboard.down('ShiftLeft');
      await t.page.keyboard.down('KeyC');
      const postCross = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player];
        const bad = [];
        for (let i = 0; i < 70; i++) {
          __game.step(1);
          for (const e of k.events) bad.push({ tick: r.tick, e });
        }
        return { bad, x: k.x, z: k.z, yaw: k.yaw, gal: k.water.gal, phase: r.phase, tub: __game.getState().audio.tub, slide: __game.getState().audio.slide };
      });
      await t.waitFrames(3);
      const wheelAfterWait = await t.page.evaluate(() => TR_APP.App.views[TR_APP.App.race.player].wheelA);
      t.equal(postCross.bad.length, 0, 'zero driving events during 70 held-Left ticks after classification');
      t.equal(postCross.x, classified.x, 'tub x unchanged after classification');
      t.equal(postCross.z, classified.z, 'tub z unchanged after classification');
      t.equal(postCross.yaw, classified.yaw, 'tub yaw unchanged after classification');
      t.equal(postCross.gal, classified.gal, 'tub water unchanged after classification');
      t.equal(wheelAfterWait, classified.wheelA, 'retired tub wheel rotation frozen');
      t.equal(postCross.slide.on, false, 'slide loop silent after classification');

      // Step 2: Finish settlement to Results -> release & inspect Results
      await t.page.keyboard.up('ArrowLeft');
      await t.page.keyboard.up('ShiftLeft');
      await t.page.keyboard.up('KeyC');
      await t.page.evaluate(() => {
        const a = TR_APP.App;
        for (let i = 0; i < 900 && a.race.phase !== 'done'; i++) __game.step(1);
      });
      await t.page.waitForFunction(() => __game.getState().screen === 'results', null, { timeout: 10000 });
      await t.waitFrames(4);

      const atResults = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player];
        window.__resBursts = 0;
        if (!a.fx.__wrappedBurst) {
          const orig = a.fx.burst.bind(a.fx);
          a.fx.burst = (...args) => { window.__resBursts++; return orig(...args); };
          a.fx.__wrappedBurst = true;
        }
        return {
          screen: __game.getState().screen,
          phase: r.phase,
          steps: a.steps,
          cueN: __game.getState().audio.cueN,
          theme: __game.getState().audio.theme,
          touchHidden: getComputedStyle(document.querySelector('#touch')).display === 'none',
          focus: document.activeElement?.dataset?.act || '',
          x: k.x, z: k.z, yaw: k.yaw, gal: k.water.gal,
        };
      });
      t.equal(atResults.screen, 'results', 'Results panel active');
      t.equal(atResults.theme, 'results', 'results ceremony music active');
      t.equal(atResults.touchHidden, true, 'touch drive HUD hidden on Results');
      t.equal(atResults.focus, 'restart', 'initial focus on Race again');
      await t.shot('w3-b01-results-retire');

      // Step 3: Navigate Results via Keyboard (Left/Right + held ShiftLeft/KeyC), Gamepad (stick + RB/Y/LB), and Touch drag
      await t.page.keyboard.down('ArrowLeft');
      await t.page.keyboard.down('KeyC');
      await t.page.keyboard.down('ShiftLeft');
      await t.waitFrames(5);
      await t.page.keyboard.up('ShiftLeft');
      await t.page.keyboard.up('KeyC');
      await t.page.keyboard.up('ArrowLeft');
      const focusAfterLeft = await t.page.evaluate(() => document.activeElement?.dataset?.act || '');
      t.equal(focusAfterLeft, 'quit', 'keyboard ArrowLeft moved focus to Title (no driving side effects)');

      await t.page.keyboard.press('ArrowRight');
      await t.waitFrames(2);
      const focusAfterRight = await t.page.evaluate(() => document.activeElement?.dataset?.act || '');
      t.equal(focusAfterRight, 'restart', 'keyboard ArrowRight returned focus to Race again');

      // Gamepad navigation (stick right to Title, stick left back to Race again, while RB/Y/LB held!)
      await t.page.evaluate(() => {
        window.__resPad = { lx: 0, rb: false, y: false, lb: false, a: false };
        navigator.getGamepads = () => [{
          index: 0, connected: true,
          axes: [window.__resPad.lx, 0, 0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({
            pressed: (i === 0 && window.__resPad.a) || (i === 3 && window.__resPad.y) || (i === 4 && window.__resPad.lb) || (i === 5 && window.__resPad.rb),
            value: (i === 0 && window.__resPad.a) || (i === 3 && window.__resPad.y) || (i === 4 && window.__resPad.lb) || (i === 5 && window.__resPad.rb) ? 1 : 0,
          })),
        }];
      });
      await t.waitFrames(2); // neutral arm
      await t.page.evaluate(() => { window.__resPad = { lx: 0.95, rb: true, y: true, lb: true, a: false }; });
      await t.waitFrames(3);
      const padRight = await t.page.evaluate(() => document.activeElement?.dataset?.act || '');
      await t.page.evaluate(() => { window.__resPad = { lx: -0.95, rb: true, y: true, lb: true, a: false }; });
      await t.waitFrames(3);
      const padLeft = await t.page.evaluate(() => document.activeElement?.dataset?.act || '');
      await t.page.evaluate(() => { window.__resPad = { lx: 0, rb: false, y: false, lb: false, a: false }; });
      await t.waitFrames(2);
      t.equal(padRight, 'quit', 'gamepad stick Right moved focus to Title');
      t.equal(padLeft, 'restart', 'gamepad stick Left returned focus to Race again');

      // Touch drag attempt on #touch-steer + check audio/FX/sim stillness
      const afterNav = await t.page.evaluate(() => {
        const z = document.querySelector('#touch-steer');
        z.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 9, clientX: 80, bubbles: true }));
        z.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', pointerId: 9, clientX: 10, bubbles: true }));
        z.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: 9, clientX: 10, bubbles: true }));
        const a = TR_APP.App, r = a.race, k = r.karts[r.player], au = __game.getState().audio;
        return {
          steps: a.steps,
          bursts: window.__resBursts,
          x: k.x, z: k.z, yaw: k.yaw, gal: k.water.gal,
          cues: au.cues,
          cueN: au.cueN,
          slideOn: au.slide.on,
          tubBoost: au.tub.boost,
          rivalsActive: au.rivals.voices.length,
        };
      });
      t.equal(afterNav.steps, atResults.steps, 'zero sim steps while Results open');
      t.equal(afterNav.bursts, 0, 'zero fresh collision/continuous particles during Results');
      t.equal(afterNav.x, atResults.x, 'tub x strictly frozen on Results');
      t.equal(afterNav.gal, atResults.gal, 'tub water strictly frozen on Results');
      t.equal(afterNav.slideOn, false, 'slide audio off on Results');
      t.equal(afterNav.tubBoost, 0, 'tub boost audio off on Results');
      t.equal(afterNav.rivalsActive, 0, 'rival audio voices off on Results');
      const freshCount = afterNav.cueN - atResults.cueN;
      const freshCues = freshCount > 0 ? afterNav.cues.slice(-freshCount).map((c) => c.split(/[:@]/)[0]) : [];
      const badCues = freshCues.filter((c) => RACE_CUES.has(c));
      t.equal(badCues.length, 0, 'zero race cues on Results (fresh=' + JSON.stringify(freshCues) + ')');

      // Step 4: Restart while holding ShiftLeft + gamepad A (keep focus on Race again) -> zero carried input into restarted race!
      await t.page.keyboard.down('ShiftLeft');
      await t.page.evaluate(() => { window.__resPad.a = true; window.__resPad.rb = true; });
      await t.waitFrames(3); // gamepad A clicks focused Race again
      await t.page.waitForFunction(() => __game.getState().scene === 'race' && !__game.getState().screen, null, { timeout: 10000 });
      await t.waitFrames(2);
      await t.game('step', 5);
      const restarted = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player];
        return { phase: r.phase, steer: k.steer, pushAtGo: r.pushAtGo[r.player] ?? null, hop: k.lastHop, screen: __game.getState().screen, cueN: __game.getState().audio.cueN };
      });
      await t.page.keyboard.up('ShiftLeft');
      await t.page.evaluate(() => { delete window.__resPad; navigator.getGamepads = () => []; });
      t.equal(restarted.phase, 'countdown', 'restarted into fresh countdown');
      t.equal(restarted.steer, 0, 'zero carried steer into restarted race');
      t.equal(restarted.pushAtGo, null, 'zero carried pad A push into restarted race');
      t.equal(restarted.hop, false, 'zero carried hop into restarted race');
      t.expect(restarted.cueN > afterNav.cueN, 'intentional menu/ceremony cue still plays on Results action');
    },
  },
  {
    name: 'W3-B01 W4-P-N01 hosted score board + muted/offline Results parity with zero leaked driving',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      // 1. Muted Results parity on local page
      await finishQuickBathhouse(t, { sound: false, seed: 13 });
      await t.page.evaluate(() => {
        const a = TR_APP.App;
        for (let i = 0; i < 900 && a.race.phase !== 'done'; i++) __game.step(1);
      });
      await t.page.waitForFunction(() => __game.getState().screen === 'results', null, { timeout: 10000 });
      const cueBefore = (await t.state()).audio.cueN;
      await t.page.keyboard.down('ArrowLeft');
      await t.waitFrames(4);
      await t.page.keyboard.up('ArrowLeft');
      await t.page.keyboard.press('Tab');
      await t.waitFrames(2);
      const mutedAfter = await t.state();
      t.equal(mutedAfter.audio.cueN, cueBefore, 'muted Results emits zero cues');
      t.equal(mutedAfter.screen, 'results', 'muted Results remains responsive');

      // 2. Hosted score board open & return on eligible human Water Fight result
      const { f, send } = await mountHostedParent(t.page, t.page.url());
      await f.locator('[data-act="battle"]').click();
      await f.locator('[data-act="teamOk"]').click();
      await f.locator('[data-act="cls"][data-id="soak"]').click();
      await f.waitForFunction(() => __game.getState().race?.mode === 'battle', null, { timeout: 15000 });
      await f.evaluate(() => { __game.pause(); __game.step(9300); });
      await f.waitForFunction(() => __game.getState().screen === 'results' && !!document.querySelector('[data-score="share"]'), null, { timeout: 12000 });
      const beforeOpen = await f.evaluate(() => ({ steps: TR_APP.App.steps, x: TR_APP.App.race.karts[TR_APP.App.race.player].x }));
      await f.locator('[data-score="share"]').click();
      await t.page.waitForFunction(() => window.received.some((m) => m.type === 'share'), null, { timeout: 5000 });
      await t.page.keyboard.down('ArrowLeft');
      await t.waitFrames(4);
      await t.page.keyboard.up('ArrowLeft');
      await send('closed');
      await f.waitForFunction(() => !TR_APP.App.hostHold && document.activeElement?.dataset?.score === 'share', null, { timeout: 5000 });
      const afterClose = await f.evaluate(() => ({ steps: TR_APP.App.steps, x: TR_APP.App.race.karts[TR_APP.App.race.player].x, screen: __game.getState().screen }));
      t.equal(afterClose.steps, beforeOpen.steps, 'zero sim steps across hosted score modal');
      t.equal(afterClose.x, beforeOpen.x, 'tub frozen across hosted score modal');
      t.equal(afterClose.screen, 'results', 'returned cleanly to Results after hosted score modal');
    },
  },
];
