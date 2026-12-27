// W3-B02 (W4-S2-03 / tr_motion_landing_edge):
// Fresh human Hop edge buffered for up to 3 active ticks (including origin) near landing
// and 4-gallon fumble-circle exit across desktop keyboard and mobile touch, with pause
// cancellation between edge and landing, zero auto-repeat on continuous hold, zero extra
// heavy-landing cue, immediate KartView pose response, and unasked baseline unchanged.

async function initFixture(t) {
  await t.game('newGame', { track: 'bathhouse-row', mode: 'timetrial', count: 1, seed: 42, paused: true });
  await t.game('act', 'skipCountdown');
  await t.waitFrames(2);
}

async function resetKart(t) {
  await t.page.evaluate(() => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player], tr = a.track;
    a.save.settings.steerAssist = false;
    a.paused = false;
    a.resumeT = 0;
    if (a.screens.cur) a.screens.hide();
    a.held = null;
    const p = tr.point(30, 0), c = tr.at(30);
    Object.assign(k, {
      x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s: 30, safeS: 30,
      vf: 12, vl: 0, yawRate: 0, steer: 0, drift: 0, driftT: 0, charge: 0, stage: 0,
      air: false, airT: 0, vy: 0, vyG: 0, lastHop: false, hopBuf: 0, state: 'run', stateT: 0,
      hitImmune: 0, dropped: null, fumbleWhy: '', boostT: 0, boostKind: '',
      items: { towel: true, mat: true, soap: true, loofah: true },
    });
    k.water.gal = k.water.cap;
    k.events.length = 0;
    a.views[r.player].driftVis = 0;
    a.views[r.player].roll = 0;
    a.prev = r.karts.map((q) => ({ x: q.x, y: q.y, z: q.z, yaw: q.yaw }));
    a.cam.snap();
  });
}

async function stepTrace(t, startTick, count) {
  return t.page.evaluate(({ startTick, count }) => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
    const out = [];
    for (let i = 0; i < count; i++) {
      window.__game.step(1);
      v.update(k, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, groundY: k.y }, 1 / 60, a.motionTime, a.reducedMotion, a.track);
      out.push({
        tick: startTick + i,
        state: k.state,
        air: k.air,
        vy: +k.vy.toFixed(4),
        vf: +k.vf.toFixed(4),
        drift: k.drift,
        hopBuf: k.hopBuf,
        driftVis: +(v.driftVis || 0).toFixed(4),
        events: k.events.map((e) => e.type),
      });
    }
    return out;
  }, { startTick, count });
}

async function getTouchCoords(t) {
  const sb = await t.page.locator('#touch-steer').boundingBox();
  const hb = await t.page.locator('#t-hop').boundingBox();
  const pb = await t.page.locator('#t-push').boundingBox();
  const cx = sb.x + sb.width * 0.5, cy = sb.y + sb.height * 0.5;
  const span = Math.min(sb.width * 0.42, Math.max(60, sb.width * 0.22));
  return {
    pPush: { id: 1, x: pb.x + pb.width * 0.5, y: pb.y + pb.height * 0.5 },
    pSteer0: { id: 2, x: cx, y: cy },
    pSteerR: { id: 2, x: cx + span, y: cy },
    pHop: { id: 3, x: hb.x + hb.width * 0.5, y: hb.y + hb.height * 0.5 },
  };
}

export const tests = [{
  name: 'W3-B02 W4-S2-03 tr_motion_landing_edge: buffered fresh Hop near landing & fumble exit, pause cancels, hold never auto-repeats',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(15000);
    const mobile = t.viewport === 'mobile';
    await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
    await initFixture(t);

    // --- 1. 12 m/s hop fixture: press & hold Right + Hop at ticks 17, 18, and 19 on separate runs
    for (const pressTick of [17, 18, 19]) {
      await resetKart(t);
      const trace = [];
      if (!mobile) {
        await t.page.keyboard.down('ArrowUp');
        await t.page.keyboard.down('Space');
        trace.push(...await stepTrace(t, 1, 1));
        await t.page.keyboard.up('Space');
        trace.push(...await stepTrace(t, 2, pressTick - 2));
        await t.page.keyboard.down('ArrowRight');
        await t.page.keyboard.down('Space');
        trace.push(...await stepTrace(t, pressTick, 19 - pressTick + 1));
        if (pressTick === 17) {
          await t.waitFrames(1);
          await t.shot('w3-b02-landing-hop-desktop');
        }
        trace.push(...await stepTrace(t, 20, 3));
        await t.page.keyboard.up('Space');
        await t.page.keyboard.up('ArrowRight');
        await t.page.keyboard.up('ArrowUp');
      } else {
        const cdp = await t.page.context().newCDPSession(t.page);
        try {
          const { pPush, pSteer0, pSteerR, pHop } = await getTouchCoords(t);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pPush, pHop] });
          trace.push(...await stepTrace(t, 1, 1));
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [pHop] });
          trace.push(...await stepTrace(t, 2, pressTick - 2));
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pSteer0, pHop] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pPush, pSteerR, pHop] });
          trace.push(...await stepTrace(t, pressTick, 19 - pressTick + 1));
          if (pressTick === 17) {
            await t.waitFrames(1);
            await t.shot('w3-b02-landing-hop-mobile');
          }
          trace.push(...await stepTrace(t, 20, 3));
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        } finally {
          await cdp.detach();
        }
      }

      const at1 = trace[0], at17 = trace[16], at18 = trace[17], at19 = trace[18];
      t.log(`${t.viewport} pressTick=${pressTick}`, JSON.stringify({ at1, at17, at18, at19 }));
      t.equal(at1.air, true, `press=${pressTick}: tick 1 launches`);
      if (pressTick < 19) {
        t.equal(at17.air, true, `press=${pressTick}: tick 17 stays airborne (no double jump)`);
        t.equal(at18.air, false, `press=${pressTick}: tick 18 lands normally`);
        t.equal(at18.events.includes('land'), false, `press=${pressTick}: no extra heavy-landing cue on tick 18`);
      }
      t.equal(at19.air, true, `press=${pressTick}: triggers on first grounded tick 19`);
      t.expect(at19.vy > 2.9, `press=${pressTick}: tick 19 launches with HOP_V (vy=${at19.vy})`);
      t.equal(at19.drift, 1, `press=${pressTick}: tick 19 commits right drift`);
      t.equal(at19.hopBuf, 0, `press=${pressTick}: hopBuf spent on tick 19`);
      t.equal(Math.sign(at19.driftVis), -1, `press=${pressTick}: KartView pose responds on tick 19`);
      t.equal(trace.some((e) => e.events.includes('land')), false, `press=${pressTick}: zero heavy land events across run`);
    }

    // --- 2. Pause between edge (tick 17) and landing (tick 19) MUST cancel the buffered Hop
    await resetKart(t);
    if (!mobile) {
      await t.page.keyboard.down('ArrowUp');
      await t.page.keyboard.down('Space');
      await stepTrace(t, 1, 1);
      await t.page.keyboard.up('Space');
      await stepTrace(t, 2, 15);
      await t.page.keyboard.down('ArrowRight');
      await t.page.keyboard.down('Space');
      const [armed] = await stepTrace(t, 17, 1);
      t.equal([armed.air, armed.hopBuf], [true, 2], 'desktop pause-cancel: tick 17 arms hopBuf=2 while airborne');
      // Pause via Escape, confirm hopBuf cleared, then resume via Resume button
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction(() => window.__game.getState().screen === 'pause', null, { timeout: 5000 });
      const pausedBuf = await t.page.evaluate(() => TR_APP.App.race.karts[TR_APP.App.race.player].hopBuf);
      t.equal(pausedBuf, 0, 'desktop pause clears hopBuf immediately');
      await t.page.click('[data-act="resume"]');
      await t.page.waitForFunction(() => !window.__game.getState().screen, null, { timeout: 5000 });
      const [t18, t19] = await stepTrace(t, 18, 2);
      t.log('desktop pause-between-edge-and-landing', JSON.stringify({ armed, t18, t19 }));
      t.equal([t18.air, t19.air, t19.drift, t19.hopBuf], [false, false, 0, 0], 'desktop: pause between edge and landing cancels buffered Hop');
      await t.page.keyboard.up('Space');
      await t.page.keyboard.up('ArrowRight');
      await t.page.keyboard.up('ArrowUp');
      // Fresh press works immediately on tick 20
      await t.page.keyboard.down('Space');
      const [fresh] = await stepTrace(t, 20, 1);
      await t.page.keyboard.up('Space');
      t.equal(fresh.air, true, 'desktop: fresh Hop after resume works immediately');
    } else {
      const cdp = await t.page.context().newCDPSession(t.page);
      try {
        const { pPush, pSteer0, pSteerR, pHop } = await getTouchCoords(t);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pPush, pHop] });
        await stepTrace(t, 1, 1);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [pHop] });
        await stepTrace(t, 2, 15);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pSteer0, pHop] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pPush, pSteerR, pHop] });
        const [armed] = await stepTrace(t, 17, 1);
        t.equal([armed.air, armed.hopBuf], [true, 2], 'mobile pause-cancel: tick 17 arms hopBuf=2 while airborne');
        await t.page.click('#t-pause');
        await t.page.waitForFunction(() => window.__game.getState().screen === 'pause', null, { timeout: 5000 });
        const pausedBuf = await t.page.evaluate(() => TR_APP.App.race.karts[TR_APP.App.race.player].hopBuf);
        t.equal(pausedBuf, 0, 'mobile pause clears hopBuf immediately');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await t.page.click('[data-act="resume"]');
        await t.page.waitForFunction(() => !window.__game.getState().screen, null, { timeout: 5000 });
        const [t18, t19] = await stepTrace(t, 18, 2);
        t.log('mobile pause-between-edge-and-landing', JSON.stringify({ armed, t18, t19 }));
        t.equal([t18.air, t19.air, t19.drift, t19.hopBuf], [false, false, 0, 0], 'mobile: pause between edge and landing cancels buffered Hop');
      } finally {
        await cdp.detach();
      }
    }

    // --- 3. Continuous hold from tick 1 through tick 22 NEVER auto-repeats
    await resetKart(t);
    let contTrace = [];
    if (!mobile) {
      await t.page.keyboard.down('ArrowUp');
      await t.page.keyboard.down('Space');
      contTrace.push(...await stepTrace(t, 1, 16));
      await t.page.keyboard.down('ArrowRight');
      contTrace.push(...await stepTrace(t, 17, 6));
      await t.page.keyboard.up('Space');
      await t.page.keyboard.up('ArrowRight');
      await t.page.keyboard.up('ArrowUp');
    } else {
      const cdp = await t.page.context().newCDPSession(t.page);
      try {
        const { pPush, pHop } = await getTouchCoords(t);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pPush, pHop] });
        contTrace = await stepTrace(t, 1, 22);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      } finally {
        await cdp.detach();
      }
    }
    t.equal(contTrace[0].air, true, `${t.viewport} continuous hold: launches on tick 1`);
    t.equal(contTrace[17].air, false, `${t.viewport} continuous hold: lands on tick 18`);
    t.equal(contTrace.slice(18).some((e) => e.air || e.drift !== 0), false, `${t.viewport} continuous hold: zero auto-repeat on ticks 19–22`);

    // --- 4. Unasked baseline (act('input') without asked:true) at tick 17 NEVER buffers
    await resetKart(t);
    await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: true });
    await stepTrace(t, 1, 1);
    await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false });
    await stepTrace(t, 2, 15);
    await t.game('act', 'input', { steer: 1, push: 1, brake: false, hop: true });
    const [u17, u18, u19] = await stepTrace(t, 17, 3);
    await t.game('act', 'input', null);
    t.log(`${t.viewport} unasked-17`, JSON.stringify({ u17, u18, u19 }));
    t.equal([u17.hopBuf, u19.air, u19.drift], [0, false, 0], `${t.viewport}: unasked baseline does not buffer onto landing`);

    // --- 5. Separate 4-gallon fumble recovery: press Hop 1 tick before circle ends (tick 83 -> fires on tick 84)
    await resetKart(t);
    const hitOk = await t.game('act', 'hit', 4);
    t.equal(hitOk, true, `${t.viewport}: 4-gallon fumble accepted`);
    await stepTrace(t, 1, 82);
    const vfBefore83 = await t.page.evaluate(() => TR_APP.App.race.karts[TR_APP.App.race.player].vf);
    let r83, r84;
    if (!mobile) {
      await t.page.keyboard.down('ArrowUp');
      await t.page.keyboard.down('Space');
      [r83, r84] = await stepTrace(t, 83, 2);
      await t.waitFrames(1);
      await t.shot('w3-b02-recovery-hop-desktop');
      await t.page.keyboard.up('Space');
      await t.page.keyboard.up('ArrowUp');
    } else {
      const cdp = await t.page.context().newCDPSession(t.page);
      try {
        const { pPush, pHop } = await getTouchCoords(t);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pPush, pHop] });
        [r83, r84] = await stepTrace(t, 83, 2);
        await t.waitFrames(1);
        await t.shot('w3-b02-recovery-hop-mobile');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      } finally {
        await cdp.detach();
      }
    }
    t.log(`${t.viewport} fumble-recovery`, JSON.stringify({ vfBefore83: +vfBefore83.toFixed(4), r83, r84 }));
    t.equal([r83.state, r83.air, r83.hopBuf], ['circle', false, 2], `${t.viewport}: tick 83 stays in circle with buffered hop`);
    t.expect(r83.vf <= vfBefore83 + 1e-6, `${t.viewport}: zero early thrust during circle tick 83 (${r83.vf} <= ${vfBefore83.toFixed(4)})`);
    t.equal(r84.state, 'run', `${t.viewport}: tick 84 exits circle to run`);
    t.equal(r84.events.includes('regrip'), true, `${t.viewport}: tick 84 emits regrip cue`);
    t.equal(r84.air, true, `${t.viewport}: tick 84 fires buffered Hop immediately on recovery`);
    t.expect(r84.vy > 2.9, `${t.viewport}: tick 84 launches with HOP_V (vy=${r84.vy})`);
    t.equal(r84.hopBuf, 0, `${t.viewport}: hopBuf spent on tick 84`);
  },
}];
