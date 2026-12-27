// W3-B01 (W4-S2-02): Reversing into Hop commits the new visible direction across keyboard,
// Mirror, touch drag, and gamepad stick, with crew/tub pose following on the first hop frame,
// neutral start free of drift, and unasked AI path unchanged.

async function stageAtSpeed(t, { mirror = false, steerAssist = false, vf = 12 } = {}) {
  await t.game('newGame', { track: 'bathhouse-row', mode: 'timetrial', count: 1, seed: 42, mirror, paused: true });
  await t.game('act', 'skipCountdown');
  await t.page.evaluate(({ vf, steerAssist }) => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player], tr = a.track;
    a.save.settings.steerAssist = steerAssist;
    const p = tr.point(30, 0), c = tr.at(30);
    Object.assign(k, {
      x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s: 30, safeS: 30,
      vf, vl: 0, yawRate: 0, steer: 0, drift: 0, driftT: 0, charge: 0, stage: 0,
      air: false, airT: 0, vy: 0, lastHop: false, state: 'run', stateT: 0,
    });
    a.views[r.player].driftVis = 0;
    a.views[r.player].roll = 0;
    a.prev = r.karts.map((q) => ({ x: q.x, y: q.y, z: q.z, yaw: q.yaw }));
    a.cam.snap();
  }, { vf, steerAssist });
  await t.waitFrames(2);
}

const sampleKart = (t) => t.page.evaluate(() => {
  const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
  return {
    mirror: !!a.mirror,
    vf: +k.vf.toFixed(3),
    steer: +k.steer.toFixed(4),
    drift: k.drift,
    air: k.air,
    lastInput: k.lastInput ? { steer: +k.lastInput.steer.toFixed(3), hop: !!k.lastInput.hop, asked: !!k.lastInput.asked } : null,
    driftVis: +(v.driftVis || 0).toFixed(4),
    roll: +(v.roll || 0).toFixed(4),
    visDriftSign: k.drift ? (a.mirror ? -k.drift : k.drift) : 0,
  };
});

async function touchDragSteer(cdp, zoneBox, id, startX, curX, y, phase) {
  if (phase === 'start') {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id, x: startX, y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id, x: curX, y }] });
}

export const tests = [{
  name: 'W3-B01 W4-S2-02 tr_motion_reverse_into_hop: reversing into Hop commits new visible direction on keyboard, Mirror, pad, and touch drag',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(15000);
    const mobile = t.viewport === 'mobile';
    await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });

    if (!mobile) {
      // 1. Desktop keyboard: Right 4 ticks -> Left + Hop (and opposite) in Normal and Mirror
      for (const mirror of [false, true]) {
        for (const [kInit, kRev, visTarget] of [['ArrowRight', 'ArrowLeft', -1], ['ArrowLeft', 'ArrowRight', 1]]) {
          await stageAtSpeed(t, { mirror, vf: 12 });
          await t.page.keyboard.down('ArrowUp');
          await t.page.keyboard.down(kInit);
          await t.game('step', 4);
          const before = await sampleKart(t);
          await t.page.keyboard.up(kInit);
          await t.page.keyboard.down(kRev);
          await t.page.keyboard.down('Space');
          await t.game('step', 1);
          await t.page.evaluate(() => {
            const a = TR_APP.App, r = a.race, k = r.karts[r.player];
            a.views[r.player].update(k, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, groundY: k.y }, 1 / 60, a.motionTime, a.reducedMotion, a.track);
          });
          const atHop = await sampleKart(t);
          await t.game('step', 8);
          const later = await sampleKart(t);
          await t.page.keyboard.up('Space');
          await t.page.keyboard.up(kRev);
          await t.page.keyboard.up('ArrowUp');

          const simExpected = mirror ? -visTarget : visTarget;
          t.log(`kb mirror=${mirror} ${kInit}->${kRev}`, JSON.stringify({ before, atHop, later }));
          t.equal(atHop.air, true, 'launched into hop');
          t.equal(atHop.drift, simExpected, `sim drift commits to ${simExpected}`);
          t.equal(atHop.visDriftSign, visTarget, `visible drift commits to ${visTarget}`);
          t.equal(Math.sign(atHop.driftVis), -simExpected, 'first pose driftVis follows new slide direction immediately');
          t.equal(later.drift, simExpected, 'drift stays in new direction 8 ticks later');
          if (!mirror && kInit === 'ArrowRight') await t.shot('w3-b01-reverse-hop-desktop');
        }
      }

      // 2. Desktop gamepad stick right 4 ticks -> stick left + RB
      await stageAtSpeed(t, { mirror: false, vf: 12 });
      await t.page.evaluate(() => {
        window.__b01Pad = { ax: 0, a: false, rb: false };
        navigator.getGamepads = () => [{
          index: 0, connected: true, axes: [window.__b01Pad.ax, 0, 0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({
            pressed: (i === 0 && window.__b01Pad.a) || (i === 5 && window.__b01Pad.rb),
            value: (i === 0 && window.__b01Pad.a) || (i === 5 && window.__b01Pad.rb) ? 1 : 0,
          })),
        }];
      });
      await t.waitFrames(2);
      await t.page.evaluate(() => { window.__b01Pad.a = true; window.__b01Pad.ax = 1; });
      await t.waitFrames(2);
      await t.game('step', 4);
      await t.page.evaluate(() => { window.__b01Pad.ax = -1; window.__b01Pad.rb = true; });
      await t.waitFrames(2);
      await t.game('step', 1);
      const padHop = await sampleKart(t);
      await t.page.evaluate(() => { delete window.__b01Pad; navigator.getGamepads = () => []; });
      t.log('pad reverse-hop', JSON.stringify(padHop));
      t.equal(padHop.air, true, 'pad RB launches hop');
      t.equal(padHop.drift, -1, 'pad stick reversal commits left drift');
    } else {
      // 3. Mobile touch drag: right 4 ticks -> drag left + #t-hop (normal & Mirror)
      for (const mirror of [false, true]) {
        await stageAtSpeed(t, { mirror, vf: 12 });
        const steerBox = await t.page.locator('#touch-steer').boundingBox();
        const hopBox = await t.page.locator('#t-hop').boundingBox();
        const pushBox = await t.page.locator('#t-push').boundingBox();
        const cx = steerBox.x + steerBox.width * 0.5, cy = steerBox.y + steerBox.height * 0.5;
        const dx = Math.min(steerBox.width * 0.42, Math.max(60, steerBox.width * 0.22));
        const cdp = await t.page.context().newCDPSession(t.page);
        try {
          const pPush = { id: 1, x: pushBox.x + pushBox.width / 2, y: pushBox.y + pushBox.height / 2 };
          const pSteerR = { id: 2, x: cx + dx, y: cy };
          const pSteerL = { id: 2, x: cx - dx, y: cy };
          const pHop = { id: 3, x: hopBox.x + hopBox.width / 2, y: hopBox.y + hopBox.height / 2 };
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pPush] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pPush, { id: 2, x: cx, y: cy }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pPush, pSteerR] });
          await t.game('step', 4);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pPush, pSteerL] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pPush, pSteerL, pHop] });
          await t.game('step', 1);
          await t.page.evaluate(() => {
            const a = TR_APP.App, r = a.race, k = r.karts[r.player];
            a.views[r.player].update(k, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, groundY: k.y }, 1 / 60, a.motionTime, a.reducedMotion, a.track);
          });
          const touchHop = await sampleKart(t);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          const simExpected = mirror ? 1 : -1;
          t.log(`touch mirror=${mirror}`, JSON.stringify(touchHop));
          t.equal(touchHop.air, true, 'touch hop launches');
          t.equal(touchHop.drift, simExpected, `touch drag reversal commits sim drift ${simExpected}`);
          t.equal(touchHop.visDriftSign, -1, 'touch drag reversal commits visible left drift');
          t.equal(Math.sign(touchHop.driftVis), -simExpected, 'mobile crew pose follows new slide direction');
          if (!mirror) await t.shot('w3-b01-reverse-hop-mobile');
        } finally {
          await cdp.detach();
        }
      }
    }

    // 4. Neutral start from rest has no drift + unasked comparison retains old gate
    await stageAtSpeed(t, { mirror: false, vf: 0 });
    await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: true, asked: true });
    await t.game('step', 1);
    const restHop = await sampleKart(t);
    t.equal(restHop.air, true, 'neutral rest hop still hops');
    t.equal(restHop.drift, 0, 'neutral rest hop has zero drift');

    await stageAtSpeed(t, { mirror: false, vf: 12 });
    await t.game('act', 'input', { steer: 1, push: 1, brake: false, hop: false, asked: false });
    await t.game('step', 4);
    await t.game('act', 'input', { steer: -1, push: 1, brake: false, hop: true, asked: false });
    await t.game('step', 1);
    const unaskedHop = await sampleKart(t);
    await t.game('act', 'input', null);
    t.equal(unaskedHop.drift, 1, 'unasked path retains legacy smoothed-steer gate');
  },
}];
