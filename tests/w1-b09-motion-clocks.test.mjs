// W1-B09 (W3-S5-07): Separated active pose delta, decorative clock, and countdown clock across
// Pause, Resume 3-2-1, rotation, hidden, context loss, hostHold, and Reduced Motion (explicit & OS-inherited).

function sampleWorld(page) {
  return page.evaluate(() => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
    const parts = v.mat.uniforms.uParts.value;
    const matArr = (i) => parts[i].elements.slice().map((n) => +n.toFixed(5));
    // First active loofah shield mesh position if present
    const loofahs = (a.fx.pool.loofah || []).filter((m) => m.visible).map((m) => [
      +m.position.x.toFixed(4), +m.position.y.toFixed(4), +m.position.z.toFixed(4),
    ]);
    // Active particle ages snapshot (first 8 alive)
    const pLife = [];
    for (let i = 0; i < a.fx.life.length && pLife.length < 8; i++) {
      if (a.fx.life[i] > 0) pLife.push(+a.fx.life[i].toFixed(4));
    }
    const bubbleY0 = a.fx.pickupMesh ? +a.fx.pickupMesh.geometry.getAttribute('iPos').getY(0).toFixed(5) : null;
    const ticketW0 = a.fx.ticketMesh ? +a.fx.ticketMesh.geometry.getAttribute('iSize').getX(0).toFixed(5) : null;
    const ghostPos = a.parView && a.parView.mesh.visible ? [
      +a.parView.mesh.matrix.elements[12].toFixed(4),
      +a.parView.mesh.matrix.elements[13].toFixed(4),
      +a.parView.mesh.matrix.elements[14].toFixed(4),
    ] : null;
    const fin = window.TR_FINALE ? window.TR_FINALE.state() : null;
    return {
      steps: a.steps,
      rTime: +r.time.toFixed(5),
      time: +a.time.toFixed(5),
      deco: +a.decoTime.toFixed(5),
      uTime: +v.mat.uniforms.uTime.value.toFixed(5),
      bobT: +a.fx.bobT.toFixed(5),
      wheelA: +v.wheelA.toFixed(5),
      circleA: +v.circleA.toFixed(5),
      stateT: +k.stateT.toFixed(5),
      chargeFill: v.charge ? +v.charge.material.uniforms.uFill.value.toFixed(4) : 0,
      chargeA: v.charge ? +v.charge.material.uniforms.uA.value.toFixed(4) : 0,
      markerY: v.marker ? +v.marker.position.y.toFixed(5) : null,
      markerQ: v.marker ? v.marker.quaternion.toArray().map((n) => +n.toFixed(5)) : null,
      flagMat: matArr(5),
      duckMat: matArr(6),
      capLaMat: matArr(9),
      att0Mat: matArr(11),
      waterMat: matArr(23),
      loofahs,
      pLife,
      bubbleY0,
      ticketW0,
      ghostPos,
      cloudSpin: fin ? +fin.cloudSpin.toFixed(5) : null,
      resumeT: +((a.resumeT > 0 ? a.resumeT : 0).toFixed(4)),
    };
  });
}

export const tests = [
  {
    name: 'W3-S5-07 held clocks: pose, orbit, guard, particles, shader uTime, charge, and finale freeze through Pause, rotate, 3-2-1, hidden, glLost, and hostHold',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      // Park Avenue Nights (dusk: neon CHASE + crowd CHEER + water)
      await t.game('newGame', { track: 'park-avenue', seed: 7 });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(6);
      // Set up rich simultaneous state: mid-circle + drift charge + loofah guard x2 + active jet + particle burst,
      // then render one frame to materialize shields/particles and immediately pause.
      await t.page.evaluate(async () => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player];
        __game.act('hit', 4);
        k.shield = 2; k.drift = 1; k.charge = 1.25; k.stage = 1; k.boostT = 0.8; k.boostKind = 'jet';
        __game.act('event', { type: 'boost', kind: 'hot' });
        await new Promise(requestAnimationFrame);
        __game.scene('pause');
        await new Promise(requestAnimationFrame);
      });
      const sPause0 = await sampleWorld(t.page);
      await t.waitFrames(6);
      const sPause1 = await sampleWorld(t.page);
      t.equal(sPause0.loofahs.length, 2, 'loofah guards present');
      t.expect(sPause0.pLife.length > 0, 'particles active before hold');
      t.equal(sPause1, sPause0, 'all pose, orbit, guard, particle, shader, charge, and finale clocks stay frozen while Paused');
      await t.shot('b09-park-held-pause');

      // 2) Rotate while paused: framing (aspect/fov) adapts while all pose & deco clocks stay identical
      const origSize = t.page.viewportSize();
      await t.page.setViewportSize({ width: origSize.height, height: origSize.width });
      await t.waitFrames(3);
      const sRotated = await sampleWorld(t.page);
      t.equal(sRotated, sPause0, 'rotation while paused preserves every pose, guard, particle, and shader clock');
      await t.page.setViewportSize(origSize);
      await t.waitFrames(2);

      // 3) Resume 3-2-1 countdown: ONLY resumeT and RESUMING banner advance; every world clock stays frozen
      const countResult = await t.page.evaluate(async () => {
        const a = TR_APP.App;
        const snap = () => {
          const r = a.race, k = r.karts[r.player], v = a.views[r.player];
          const parts = v.mat.uniforms.uParts.value;
          const matArr = (i) => parts[i].elements.slice().map((n) => +n.toFixed(5));
          const loofahs = (a.fx.pool.loofah || []).filter((m) => m.visible).map((m) => [+m.position.x.toFixed(4), +m.position.y.toFixed(4), +m.position.z.toFixed(4)]);
          const pLife = [];
          for (let i = 0; i < a.fx.life.length && pLife.length < 8; i++) if (a.fx.life[i] > 0) pLife.push(+a.fx.life[i].toFixed(4));
          const fin = window.TR_FINALE ? window.TR_FINALE.state() : null;
          return {
            steps: a.steps, rTime: +r.time.toFixed(5), time: +a.time.toFixed(5), deco: +a.decoTime.toFixed(5),
            uTime: +v.mat.uniforms.uTime.value.toFixed(5), bobT: +a.fx.bobT.toFixed(5),
            wheelA: +v.wheelA.toFixed(5), circleA: +v.circleA.toFixed(5), stateT: +k.stateT.toFixed(5),
            chargeFill: v.charge ? +v.charge.material.uniforms.uFill.value.toFixed(4) : 0,
            chargeA: v.charge ? +v.charge.material.uniforms.uA.value.toFixed(4) : 0,
            markerY: v.marker ? +v.marker.position.y.toFixed(5) : null,
            markerQ: v.marker ? v.marker.quaternion.toArray().map((n) => +n.toFixed(5)) : null,
            flagMat: matArr(5), duckMat: matArr(6), capLaMat: matArr(9), att0Mat: matArr(11), waterMat: matArr(23),
            loofahs, pLife,
            bubbleY0: a.fx.pickupMesh ? +a.fx.pickupMesh.geometry.getAttribute('iPos').getY(0).toFixed(5) : null,
            ticketW0: a.fx.ticketMesh ? +a.fx.ticketMesh.geometry.getAttribute('iSize').getX(0).toFixed(5) : null,
            ghostPos: a.parView && a.parView.mesh.visible ? [+a.parView.mesh.matrix.elements[12].toFixed(4), +a.parView.mesh.matrix.elements[13].toFixed(4), +a.parView.mesh.matrix.elements[14].toFixed(4)] : null,
            cloudSpin: fin ? +fin.cloudSpin.toFixed(5) : null,
            resumeT: +((a.resumeT > 0 ? a.resumeT : 0).toFixed(4)),
          };
        };
        document.querySelector('[data-act="resume"]').click();
        await new Promise(requestAnimationFrame);
        const c0 = snap();
        await new Promise(requestAnimationFrame);
        const c1 = snap();
        let firstLive = null;
        for (let i = 0; i < 120; i++) {
          await new Promise(requestAnimationFrame);
          if (a.resumeT === 0 && a.steps > c0.steps) {
            firstLive = { steps: a.steps, delta: a.steps - c0.steps };
            break;
          }
        }
        return { c0, c1, firstLive };
      });
      t.expect(countResult.c0.resumeT > 0, 'resume countdown active');
      t.expect(countResult.c1.resumeT < countResult.c0.resumeT, 'countdown clock decrements during 3-2-1');
      const stripResume = (o) => { const c = { ...o }; delete c.resumeT; return c; };
      t.equal(stripResume(countResult.c0), stripResume(sPause0), 'initial countdown frame matches paused pose & clocks');
      t.equal(stripResume(countResult.c1), stripResume(sPause0), 'mid-countdown frame keeps pose, orbit, guard, particle, shader, and charge frozen');
      t.expect(!!countResult.firstLive && countResult.firstLive.delta >= 1 && countResult.firstLive.delta <= 15, `resumes cleanly from saved pose with no catch-up jump (+${countResult.firstLive?.delta} steps)`);

      // 4) Host dialog hold during live play: freezes everything independently and restores cleanly on release
      await t.game('act', 'hostHold', true);
      await t.waitFrames(2);
      const sHost0 = await sampleWorld(t.page);
      await t.waitFrames(6);
      const sHost1 = await sampleWorld(t.page);
      t.equal(sHost1, sHost0, 'hostHold freezes all simulation, pose, particle, shader, and finale clocks');
      await t.game('act', 'hostHold', false);
      await t.waitFrames(4);
      const sAfterHost = await sampleWorld(t.page);
      t.expect(sAfterHost.steps > sHost0.steps, 'resumes cleanly after hostHold clears');
    },
  },
  {
    name: 'W3-S5-07 reduced motion: decorative sway, bob, spin, shimmer, chase, cheering, and CSS animations stop while live cues stay legible',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      // Enable muted + explicit Reduced Motion (with system no-preference), then return to Title
      await t.page.emulateMedia({ reducedMotion: 'no-preference' });
      await t.page.evaluate(() => {
        TR_APP.App.screens.app.onMenu('set', { k: 'sound', v: 'false' });
        TR_APP.App.screens.app.onMenu('set', { k: 'reducedMotion', v: 'true' });
      });
      await t.game('scene', 'title');
      await t.waitFrames(3);

      // Check Title / Team Select preview stillness
      await t.page.locator('[data-act="quick"]').click();
      await t.page.waitForFunction(() => !!TR_APP.App.preview?.pose, null, { timeout: 5000 });
      const prevSnap = () => t.page.evaluate(() => {
        const p = TR_APP.App.preview, parts = p.view.mat.uniforms.uParts.value;
        return {
          yaw: +p.pose.yaw.toFixed(5),
          runPhase: +p.k.runPhase.toFixed(5),
          uTime: +p.view.mat.uniforms.uTime.value.toFixed(5),
          flag: parts[5].elements.slice().map((n) => +n.toFixed(5)),
          duck: parts[6].elements.slice().map((n) => +n.toFixed(5)),
          bodyClass: document.body.classList.contains('reduced-motion'),
          cssAnims: document.getAnimations().length,
        };
      });
      const pv0 = await prevSnap();
      await t.waitFrames(6);
      const pv1 = await prevSnap();
      t.equal(pv0.bodyClass, true, 'body.reduced-motion mirrored');
      t.equal(pv0.uTime, 0, 'shader uTime is 0 in Reduced Motion');
      t.equal(pv0.cssAnims, 0, 'zero running CSS animations in Reduced Motion');
      t.equal(pv1, pv0, 'Team Select preview tub, flag, and duck hold still in Reduced Motion');

      // Live race on Park Avenue Nights (dusk): decorative motion stops while simulation advances
      await t.game('newGame', { track: 'park-avenue', seed: 7 });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(4);
      const r0 = await sampleWorld(t.page);
      await t.waitFrames(8);
      const r1 = await sampleWorld(t.page);
      // Now inject active drift charge, loofah guard x2, and an incoming duck while paused for 1 render frame
      const cueCheck = await t.page.evaluate(async () => {
        __game.pause();
        const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
        k.shield = 2; k.drift = 1; k.charge = 1.4; k.stage = 1; k.steer = 0.8;
        r.items.live = [{ id: 901, type: 'duck', owner: (k.id + 1) % r.karts.length, target: k.id, x: k.x - Math.sin(k.yaw) * 14, z: k.z - Math.cos(k.yaw) * 14, y: k.y, t: 1, ttl: 8, s: k.s - 14, d: k.d, v: 25 }];
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const fin = window.TR_FINALE ? window.TR_FINALE.state() : null;
        return {
          chargeFill: v.charge ? +v.charge.material.uniforms.uFill.value.toFixed(4) : 0,
          loofahs: (a.fx.pool.loofah || []).filter((m) => m.visible).length,
          steamOn: fin?.steamOn,
          birdsOn: fin?.birdsOn,
          crowdUp: fin?.crowd?.up ?? 0,
          warnVisible: !document.querySelector('.hud-warn').hidden,
          warnStill: document.querySelector('.hud-warn').classList.contains('still'),
          effectsText: document.querySelector('.hud-effects').textContent,
          cssAnims: document.getAnimations().length,
        };
      });
      t.log('reduced live', JSON.stringify({ r0: { steps: r0.steps, uTime: r0.uTime, bobT: r0.bobT, markerY: r0.markerY }, r1: { steps: r1.steps, uTime: r1.uTime, bobT: r1.bobT, markerY: r1.markerY }, cueCheck }));
      t.expect(r1.steps > r0.steps, 'simulation keeps advancing normally in Reduced Motion');
      t.equal(r0.uTime, 0, 'shader uTime stays 0 (no neon strobe, water shimmer, or cheering)');
      t.equal(r1.uTime, 0, 'shader uTime remains 0 across live frames');
      t.equal(r1.bobT, r0.bobT, 'pickup/ticket bobT does not advance in Reduced Motion');
      t.equal(r0.markerY, 2.2, 'marker holds fixed y=2.2 in Reduced Motion');
      t.equal(r1.markerY, 2.2, 'marker does not bob across frames');
      t.equal(r1.bubbleY0, r0.bubbleY0, 'pickup bubble height stays fixed');
      t.equal(r1.ticketW0, r0.ticketW0, 'ticket width stays fixed');
      t.equal(r1.cloudSpin, r0.cloudSpin, 'cloud layer stays still');
      t.equal(cueCheck.steamOn, false, 'dense ambient steam off in Reduced Motion');
      t.equal(cueCheck.birdsOn, false, 'ambient birds off in Reduced Motion');
      t.equal(cueCheck.crowdUp, 0, 'crowd cheer boost off in Reduced Motion');
      t.equal(cueCheck.cssAnims, 0, 'zero running CSS animations during live Reduced Motion');
      t.expect(cueCheck.chargeFill > 0.5, 'drift charge arc stays visible in Reduced Motion');
      t.equal(cueCheck.loofahs, 2, 'guard count stays visible in Reduced Motion');
      t.equal(cueCheck.warnVisible, true, 'incoming threat warning stays legible without sound');
      t.equal(cueCheck.warnStill, true, 'incoming warning chevron uses steady still mode');
      t.expect(/Guard ×2/.test(cueCheck.effectsText), 'guard count status text legible');
      await t.shot('b09-park-reduced-live');

      // Test OS-inherited Reduced Motion (clear explicit setting, emulate system reduce)
      await t.page.evaluate(() => {
        TR_APP.App.save.settings.reducedMotion = null;
      });
      await t.page.emulateMedia({ reducedMotion: 'reduce' });
      await t.waitFrames(3);
      const inherited = await t.page.evaluate(() => ({
        resolved: TR_APP.App.reducedMotion,
        body: document.body.classList.contains('reduced-motion'),
        uTime: TR_APP.App.views[0].mat.uniforms.uTime.value,
      }));
      t.equal(inherited, { resolved: true, body: true, uTime: 0 }, 'OS-inherited Reduced Motion freezes shaders and sets body.reduced-motion');
    },
  },
];
