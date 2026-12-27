// W3-B02 (W4-S2-05 / W5-S5-04): Per-owner touch holds, steering rebase across rotation
// without turn jump, idempotent lostpointercapture, and neutral-required gating across
// Pause, 3-2-1 Resume, blur, Android Back, graphics loss, and host holds on desktop & mobile.

async function fresh(t) {
  await t.waitIdle(15000);
  await t.page.evaluate(() => localStorage.clear());
  await t.reload();
  await t.waitIdle(15000);
  await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
  await t.game('act', 'menu', 'set', { k: 'seenIntro', v: 'true' });
  await t.game('act', 'menu', 'set', { k: 'autoPush', v: 'false' });
}

async function hitCheck(t, tag) {
  const res = await t.page.evaluate(() => {
    const ids = ['#touch-steer', '#t-push', '#t-brake', '#t-hop', '#t-item', '#t-pause'];
    const issues = [];
    const boxes = {};
    for (const sel of ids) {
      const el = document.querySelector(sel);
      if (!el) { issues.push(`missing ${sel}`); continue; }
      const r = el.getBoundingClientRect();
      boxes[sel] = { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
      if (r.width < 43.5 || r.height < 43.5) issues.push(`${sel} below 44px (${r.width.toFixed(1)}x${r.height.toFixed(1)})`);
      if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) issues.push(`${sel} clipped`);
      const pts = [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + 8, r.top + 8],
        [r.right - 8, r.bottom - 8],
      ];
      for (const [px, py] of pts) {
        const hit = document.elementFromPoint(px, py);
        if (!hit || (hit !== el && !el.contains(hit))) issues.push(`${sel} blocked at (${px.toFixed(0)},${py.toFixed(0)}) by ${hit?.id || hit?.className || 'none'}`);
      }
    }
    return { issues, boxes };
  });
  t.equal(res.issues, [], `${tag}: all 44px controls & steering reachable at center and inset corners`);
  return res.boxes;
}

const sampleDrive = (t) => t.page.evaluate(() => {
  const a = TR_APP.App, r = a.race, k = r.karts[r.player];
  return {
    paused: a.paused,
    screen: a.screens.cur,
    resumeT: +a.resumeT.toFixed(3),
    steps: a.steps,
    air: k.air,
    steer: +(k.lastInput?.steer ?? 0).toFixed(3),
    rawPush: +(k.lastInput?.rawPush ?? 0).toFixed(3),
    hop: !!(k.lastInput?.hop),
    hopP: !!(k.lastInput?.hopP),
    knob: document.querySelector('#touch-steer')?.style.getPropertyValue('--steer') || '',
    pushOn: !!document.querySelector('#t-push')?.classList.contains('on'),
    hopOn: !!document.querySelector('#t-hop')?.classList.contains('on'),
    taskHold: k.task ? +k.task.hold.toFixed(3) : null,
  };
});

async function stageYodel(t) {
  await t.game('newGame', {
    track: 'bathhouse-row', mode: 'row', team: 'engine-six',
    heatTeams: ['engine-six', 'bubble-patrol'], tasks: ['yodel', 'yodel', 'yodel'],
    stops: true, seed: 42, paused: true,
  });
  await t.game('act', 'skipCountdown');
  await t.page.evaluate(() => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player];
    const s = r.row.stops[0].s;
    const tr = a.track, p = tr.point(s, 0), c = tr.at(s);
    k.x = p.x; k.z = p.z; k.y = p.y; k.yaw = Math.atan2(c.tx, c.tz);
    k.s = s; k.rowPrev = s; k.rowStarted = true;
    k.rowDist = tr.ds(r.row.s0, s);
    k.vf = 0; k.vl = 0;
  });
  await t.game('step', 2);
  const st = await t.page.evaluate(() => TR_APP.App.race.karts[TR_APP.App.race.player].task?.id);
  t.equal(st, 'yodel', 'staged at Yodeling judge stop');
}

export const tests = [
  {
    name: 'W3-B02 W4-S2-05 tr_motion_capture_interrupt + tub5_contact_owners: multi-owner touch, rotation rebase, lost capture, blur, Back, and pad/key resume neutrality',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await fresh(t);
      const mobile = t.viewport === 'mobile';

      if (mobile) {
        await t.game('backGuard', { android: true });
        await t.game('newGame', { track: 'bathhouse-row', mode: 'quick', seed: 42, paused: true });
        await t.game('act', 'skipCountdown');
        await t.game('setState', { kart: { held: 'jet3' } });

        // 1. Reachability + multi-owner Push + steering rebase across 320-430 portrait & landscape, both hands & Mirror
        for (const [w, h, lefty, mirror] of [
          [320, 568, false, false],
          [390, 844, true, false],
          [430, 932, false, true],
        ]) {
          await t.page.setViewportSize({ width: w, height: h });
          await t.page.evaluate(([l, m]) => {
            document.body.classList.toggle('lefty', l);
            TR_APP.App.mirror = m;
            TR_APP.App.hud.setMirror(m);
          }, [lefty, mirror]);
          await t.waitFrames(2);
          const boxes = await hitCheck(t, `${w}x${h} lefty=${lefty} mirror=${mirror}`);

          const cdp = await t.page.context().newCDPSession(t.page);
          try {
            const sb = boxes['#touch-steer'], pb = boxes['#t-push'];
            const sy = sb.y + sb.h * 0.5, sx0 = sb.x + sb.w * 0.5;
            const span = Math.min(sb.w * 0.42, Math.max(60, sb.w * 0.22));
            const sx1 = sx0 + (lefty ? -span * 0.5 : span * 0.5);
            const pSteer0 = { id: 1, x: sx0, y: sy };
            const pSteer1 = { id: 1, x: sx1, y: sy };
            const pPushA = { id: 2, x: pb.x + pb.w * 0.35, y: pb.y + pb.h * 0.5 };
            const pPushB = { id: 3, x: pb.x + pb.w * 0.65, y: pb.y + pb.h * 0.5 };

            // Record the real Chromium PointerEvent.pointerId assigned to the steering touch
            await t.page.evaluate(() => {
              window.__steerPid = null;
              const z = document.querySelector('#touch-steer');
              z.addEventListener('pointerdown', (e) => { window.__steerPid = e.pointerId; }, { once: true });
            });
            // Hold steering (~0.5) + TWO Push contacts
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pSteer0, pPushA, pPushB] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pSteer1, pPushA, pPushB] });
            await t.waitFrames(1);
            await t.game('step', 1);
            const pre = await sampleDrive(t);
            const expectedVis = lefty ? -0.5 : 0.5;
            const expectedSim = mirror ? -expectedVis : expectedVis;
            t.expect(Math.abs(pre.steer - expectedSim) < 0.08, `${w}x${h}: initial steer ~${expectedSim} (got ${pre.steer})`);
            t.equal([pre.rawPush, pre.pushOn], [1, true], `${w}x${h}: both Push contacts active`);

            // Release ONLY Push contact A (id 2) -> second Push contact B (id 3) AND steering (id 1) MUST stay active
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [pPushA] });
            await t.game('step', 1);
            const oneUp = await sampleDrive(t);
            t.equal([oneUp.rawPush, oneUp.pushOn, oneUp.knob], [1, true, pre.knob], `${w}x${h}: releasing one Push contact keeps second owner and steer active`);

            // Rotate to 844x390 landscape while steering (id 1) + Push (id 3) remain held
            await t.page.setViewportSize({ width: 844, height: 390 });
            await t.waitFrames(2);
            const rotBoxes = await hitCheck(t, `rotated 844x390 from ${w}x${h} lefty=${lefty}`);
            await t.game('step', 1);
            const atRot = await sampleDrive(t);
            t.equal(atRot.knob, pre.knob, `${w}x${h}->844x390: knob stays steady across rotation (no turn jump)`);
            t.equal([atRot.rawPush, atRot.pushOn], [1, true], `${w}x${h}->844x390: Push owner 3 survives rotation`);

            // First pointermove after rotation at new rotated X rebases anchor with ZERO jump
            const rsb = rotBoxes['#touch-steer'], rpb = rotBoxes['#t-push'];
            const pSteerRot = { id: 1, x: rsb.x + rsb.w * 0.5, y: rsb.y + rsb.h * 0.5 };
            const pPushRot = { id: 3, x: rpb.x + rpb.w * 0.5, y: rpb.y + rpb.h * 0.5 };
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pSteerRot, pPushRot] });
            await t.game('step', 1);
            const afterRebase = await sampleDrive(t);
            t.equal(afterRebase.knob, pre.knob, `${w}x${h}->844x390: post-rotation move rebases cleanly with zero jump`);
            if (w === 320 && !lefty) await t.shot('w3-b02-rotated-rebase-mobile');

            // Trigger genuine browser lostpointercapture ONLY on the real steering pointerId -> Push owner 3 MUST survive!
            await t.page.evaluate(() => {
              const z = document.querySelector('#touch-steer'), pid = window.__steerPid;
              try { z.releasePointerCapture(pid); } catch {}
              z.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: pid, pointerType: 'touch' }));
              z.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: pid, pointerType: 'touch' }));
            });
            await t.waitFrames(1);
            await t.game('step', 1);
            const afterLost = await sampleDrive(t);
            t.equal([afterLost.steer, afterLost.knob], [0, '0'], `${w}x${h}: lostpointercapture zeroes steering`);
            t.equal([afterLost.rawPush, afterLost.pushOn], [1, true], `${w}x${h}: steering lost capture does not release Push owner`);

            // Release remaining Push owner 3 cleanly
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
            await t.game('step', 1);
            const cleared = await sampleDrive(t);
            t.equal([cleared.steer, cleared.rawPush, cleared.pushOn], [0, 0, false], `${w}x${h}: touchCancel leaves zero orphaned input`);
          } finally {
            await cdp.detach();
          }
        }

        // Restore portrait 390x844 standard layout & test blur + Android Back + Pause/Resume neutrality with touch & pad RB
        await t.page.setViewportSize({ width: 390, height: 844 });
        await t.page.evaluate(() => {
          document.body.classList.remove('lefty');
          TR_APP.App.mirror = false;
          TR_APP.App.hud.setMirror(false);
        });
        await t.waitFrames(2);

        // 2. Blur & Android Back clear active drag and pause cleanly; Resume requires neutral on pad RB
        await t.game('newGame', { track: 'bathhouse-row', mode: 'quick', seed: 42, paused: false });
        await t.game('act', 'skipCountdown');
        await t.game('backGuard', { android: true, arm: true });
        await t.waitFrames(2);
        const cdp2 = await t.page.context().newCDPSession(t.page);
        try {
          const b = await hitCheck(t, '390x844 pre-back');
          const sb = b['#touch-steer'], hb = b['#t-hop'];
          await cdp2.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
            { id: 10, x: sb.x + sb.w * 0.5, y: sb.y + sb.h * 0.5 },
            { id: 11, x: hb.x + hb.w * 0.5, y: hb.y + hb.h * 0.5 },
          ] });
          await cdp2.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [
            { id: 10, x: sb.x + sb.w * 0.8, y: sb.y + sb.h * 0.5 },
            { id: 11, x: hb.x + hb.w * 0.5, y: hb.y + hb.h * 0.5 },
          ] });
          await t.waitFrames(2);
          // Trigger Android Back (popstate) while dragging steer + holding Hop
          await t.page.evaluate(() => history.back());
          await t.page.waitForFunction(() => window.__game.getState().screen === 'pause', null, { timeout: 5000 });
          const onBack = await sampleDrive(t);
          t.equal([onBack.paused, onBack.screen, onBack.knob, onBack.hopOn], [true, 'pause', '0', false], 'Android Back pauses and releases all touch holds');
          await t.shot('w3-b02-android-back-pause-mobile');
          await cdp2.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        } finally {
          await cdp2.detach();
        }
        await t.game('backGuard', { android: false });
      } else {
        // Desktop: 1. Touch-laptop manual Push two-owner hold + lost capture + blur
        await t.game('newGame', { track: 'bathhouse-row', mode: 'quick', seed: 42, paused: true });
        await t.game('act', 'skipCountdown');
        await t.page.evaluate(() => {
          const push = document.querySelector('#t-push');
          const zone = document.querySelector('#touch-steer');
          zone.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 80 }));
          zone.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 130 }));
          push.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch' }));
          push.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, pointerType: 'touch' }));
        });
        await t.game('step', 1);
        const dPre = await sampleDrive(t);
        t.expect(dPre.steer > 0.3 && dPre.rawPush === 1 && dPre.pushOn, 'touch-laptop steer + two Push contacts active');
        await t.page.evaluate(() => {
          document.querySelector('#t-push').dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, pointerType: 'touch' }));
          document.querySelector('#touch-steer').dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, pointerType: 'touch' }));
        });
        await t.game('step', 1);
        const dMid = await sampleDrive(t);
        t.equal([dMid.steer, dMid.rawPush, dMid.pushOn], [0, 1, true], 'touch-laptop: lost steer capture zeroes steer while second Push owner stays active');
        await t.page.evaluate(() => { window.dispatchEvent(new Event('blur')); });
        await t.waitFrames(2);
        const dBlur = await sampleDrive(t);
        t.equal([dBlur.paused, dBlur.screen, dBlur.pushOn], [true, 'pause', false], 'blur pauses race and clears remaining Push owner');
        // Step once after blur-induced pause clears to confirm zero carried Push thrust
        await t.game('step', 1);
        const dAfterBlurStep = await sampleDrive(t);
        t.equal([dAfterBlurStep.steer, dAfterBlurStep.rawPush], [0, 0], 'post-blur step receives zero orphaned steer or Push');
        await t.shot('w3-b02-blur-pause-desktop');
      }

      // 3. BOTH desktop and mobile: Gamepad RB held through Pause + 3-2-1 Resume produces NO stale hop AND NO Yodeling task progress; first fresh press works!
      await stageYodel(t);
      await t.page.evaluate(() => {
        window.__b02Pad = { rb: false, a: false };
        navigator.getGamepads = () => [{
          index: 0, connected: true, axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 17 }, (_, i) => ({
            pressed: (i === 5 && window.__b02Pad.rb) || (i === 0 && window.__b02Pad.a),
            value: (i === 5 && window.__b02Pad.rb) || (i === 0 && window.__b02Pad.a) ? 1 : 0,
          })),
        }];
      });
      await t.waitFrames(2); // establish pad at neutral
      await t.page.evaluate(() => { window.__b02Pad.rb = true; });
      await t.waitFrames(2);
      // Pause via Escape (or #t-pause) while RB is held
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction(() => window.__game.getState().screen === 'pause', null, { timeout: 5000 });
      // Click Resume while RB stays held through the full 3-2-1 resume countdown
      await t.page.evaluate(() => { TR_APP.App.testPaused = false; document.querySelector('[data-act="resume"]').click(); });
      await t.page.waitForFunction(() => window.__game.getState().resumeHold > 0, null, { timeout: 5000 });
      await t.page.waitForFunction(() => window.__game.getState().resumeHold === 0, null, { timeout: 5000 });
      await t.waitFrames(4);
      await t.game('pause');
      const staleYodel = await sampleDrive(t);
      t.log(`${t.viewport} stale RB through resume on Yodel`, JSON.stringify(staleYodel));
      t.equal(staleYodel.hop, false, 'held RB through 3-2-1 Resume produces no hop');
      t.equal(staleYodel.taskHold, 0, 'held RB through 3-2-1 Resume produces zero Yodeling task progress');

      // Release RB to neutral, then press RB fresh -> Yodeling advances immediately
      await t.page.evaluate(() => { window.__b02Pad.rb = false; });
      await t.waitFrames(2);
      await t.page.evaluate(() => { window.__b02Pad.rb = true; });
      await t.waitFrames(2);
      await t.game('step', 4);
      const freshYodel = await sampleDrive(t);
      t.log(`${t.viewport} fresh RB after neutral on Yodel`, JSON.stringify(freshYodel));
      t.expect(freshYodel.hop && freshYodel.taskHold > 0.04, `first fresh RB press advances Yodeling (hold=${freshYodel.taskHold})`);

      // Also test held RB through Pause + 3-2-1 Resume in normal grounded driving -> no stale Hop, first fresh press hops!
      await t.game('newGame', { track: 'bathhouse-row', mode: 'timetrial', count: 1, seed: 42, paused: false });
      await t.game('act', 'skipCountdown');
      await t.page.evaluate(() => { window.__b02Pad.rb = false; });
      await t.waitFrames(2);
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction(() => window.__game.getState().screen === 'pause', null, { timeout: 5000 });
      // Start holding RB on Pause and keep holding through 3-2-1 Resume
      await t.page.evaluate(() => { window.__b02Pad.rb = true; });
      await t.waitFrames(2);
      await t.page.evaluate(() => { document.querySelector('[data-act="resume"]').click(); });
      await t.page.waitForFunction(() => window.__game.getState().resumeHold === 0, null, { timeout: 5000 });
      await t.waitFrames(4);
      await t.game('pause');
      const staleDrive = await sampleDrive(t);
      t.equal([staleDrive.air, staleDrive.hop], [false, false], 'held RB through Pause + 3-2-1 produces zero stale hop in driving');

      // Release RB to neutral, press fresh RB -> hops immediately!
      await t.page.evaluate(() => { window.__b02Pad.rb = false; });
      await t.waitFrames(2);
      await t.page.evaluate(() => { window.__b02Pad.rb = true; });
      await t.waitFrames(2);
      await t.game('step', 1);
      const freshDrive = await sampleDrive(t);
      t.equal([freshDrive.air, freshDrive.hop], [true, true], 'first fresh RB press after neutral hops immediately');
      if (!mobile) await t.shot('w3-b02-fresh-hop-after-resume-desktop');

      // Clean up mock gamepad & verify held keyboard Space through Pause + Resume
      await t.page.evaluate(() => { delete window.__b02Pad; navigator.getGamepads = () => []; });
      await t.game('newGame', { track: 'bathhouse-row', mode: 'timetrial', count: 1, seed: 42, paused: false });
      await t.game('act', 'skipCountdown');
      await t.page.keyboard.down('Space');
      await t.waitFrames(2);
      await t.page.keyboard.press('KeyP');
      await t.page.waitForFunction(() => window.__game.getState().screen === 'pause', null, { timeout: 5000 });
      await t.page.evaluate(() => { document.querySelector('[data-act="resume"]').click(); });
      await t.page.waitForFunction(() => window.__game.getState().resumeHold === 0, null, { timeout: 5000 });
      await t.waitFrames(3);
      await t.game('pause');
      const kbStale = await sampleDrive(t);
      t.equal(kbStale.hop, false, 'held Space through Pause + 3-2-1 produces no stale hop');
      await t.page.keyboard.up('Space');
      await t.page.keyboard.down('Space');
      await t.game('step', 1);
      const kbFresh = await sampleDrive(t);
      await t.page.keyboard.up('Space');
      t.equal(kbFresh.hop, true, 'fresh Space press after neutral works immediately');
    },
  },
];
