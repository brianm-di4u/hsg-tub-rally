// W3-B09 (W4-S1-04): tub-pose-slide-and-land
// Browser verification across desktop (Medium tier) and mobile (Low tier) on Bathhouse Row
// Engine Six Soak at 13.63 m/s:
// 1. Straight hop takeoff extension, tucked apex, and immediate ground-contact hip/captain/shoulder
//    compression with zero heavy land burst, sound, or haptic on soft contact.
// 2. Hard landing (>5.5 m/s) preserves heavy burst, sound, and haptic with deeper/longer compression.
// 3. Interrupting a landing with a fumble loss supersedes the landing immediately (landT=0, circle).
// 4. Full 170-tick Hot right slide release eases driftVis continuously with zero reverse-snap frames.

async function stageKart(t, { s = 40, d = 0, vf = 13.63, fillRatio = 1 } = {}) {
  await t.page.evaluate(({ s, d, vf, fillRatio }) => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player], tr = a.track, v = a.views[r.player];
    const p = tr.point(s, d), c = tr.at(s);
    Object.assign(k, {
      x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s, safeS: s, d,
      vf, vl: 0, yawRate: 0, steer: 0, drift: 0, driftT: 0, charge: 0, stage: 0,
      air: false, airT: 0, vy: 0, vyG: 0, lastImpact: 0, lastHop: false, hopBuf: 0,
      runPhase: 0, state: 'run', stateT: 0, boostT: 0, boostKind: null,
      items: { towel: true, mat: true, soap: true, loofah: true },
    });
    k.water.gal = k.water.cap * fillRatio;
    k.events.length = 0;
    v.driftVis = 0; v.roll = 0; v.pitch = 0; v.wasAir = false; v.airVy = 0; v.landT = 0; v.landAmp = 0; v.vPrev = null; v.acc = 0;
    a.prev = r.karts.map((q) => ({ x: q.x, y: q.y, z: q.z, yaw: q.yaw }));
    const h = tr.heightOnly(k.x, k.z, k.s), hs = tr._sd[0];
    const hx = tr.heightOnly(k.x + 1.2, k.z, hs, 8) - tr.heightOnly(k.x - 1.2, k.z, hs, 8);
    const hz = tr.heightOnly(k.x, k.z + 1.2, hs, 8) - tr.heightOnly(k.x, k.z - 1.2, hs, 8);
    const gl = Math.hypot(hx, 2.4, hz) || 1;
    v.update(k, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, groundY: h, gn: [-hx / gl, 2.4 / gl, -hz / gl] }, 0, a.motionTime, a.reducedMotion, tr);
    a.cam.snap();
  }, { s, d, vf, fillRatio });
  await t.waitFrames(2);
}

async function installSpies(t) {
  await t.page.evaluate(() => {
    const a = TR_APP.App;
    window.__b09Spy = { landBursts: 0, landEvents: 0, vibes: [] };
    if (a.fx && !a.fx.__b09Wrapped) {
      const orig = a.fx.burst.bind(a.fx);
      a.fx.burst = function (x, y, z, n, col, opts = {}) {
        if (n === 8 && opts?.kind === 2) window.__b09Spy.landBursts++;
        return orig(x, y, z, n, col, opts);
      };
      a.fx.__b09Wrapped = true;
    }
    if (!navigator.__b09Vibe) {
      navigator.vibrate = (pat) => { window.__b09Spy.vibes.push(pat); return true; };
      navigator.__b09Vibe = true;
    }
    window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
  });
}

async function resetSpies(t) {
  await t.page.evaluate(() => {
    window.__b09Spy.landBursts = 0;
    window.__b09Spy.landEvents = 0;
    window.__b09Spy.vibes.length = 0;
    const st = TR_APP.App.audioState?.();
    window.__b09Spy.landCuesBase = st ? st.cues.filter((c) => c.startsWith('land')).length : 0;
  });
}

async function stepTickWithView(t, inp, { extraVy = 0, fumbleNow = false } = {}) {
  return t.page.evaluate(({ inp, extraVy, fumbleNow }) => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player], tr = a.track, v = a.views[r.player], T = window.THREE;
    if (extraVy) k.vy = extraVy;
    window.__game.act('input', inp);
    window.__game.step(1);
    if (k.events.some((e) => e.type === 'land')) window.__b09Spy.landEvents++;
    if (fumbleNow) window.__game.act('hit', 4);
    a.motionTime += 1 / 60;
    const h = tr.heightOnly(k.x, k.z, k.s), hs = tr._sd[0];
    const hx = tr.heightOnly(k.x + 1.2, k.z, hs, 8) - tr.heightOnly(k.x - 1.2, k.z, hs, 8);
    const hz = tr.heightOnly(k.x, k.z + 1.2, hs, 8) - tr.heightOnly(k.x, k.z - 1.2, hs, 8);
    const gl = Math.hypot(hx, 2.4, hz) || 1;
    const pose = { x: k.x, y: k.y, z: k.z, yaw: k.yaw, groundY: h, gn: [-hx / gl, 2.4 / gl, -hz / gl] };
    v.update(k, pose, 1 / 60, a.motionTime, a.reducedMotion, tr);
    a.footBlobs.set(a.views);
    a.camPose = { k, pose };
    const uP = v.mat.uniforms.uParts.value, uA = v.mat.uniforms.uArm.value, M = v.mesh.matrix;
    const hipW = new T.Vector3(uP[11].elements[12], uP[11].elements[13], uP[11].elements[14]).applyMatrix4(M);
    const eL = new T.Euler().setFromRotationMatrix(uP[12], 'YXZ');
    const eR = new T.Euler().setFromRotationMatrix(uP[13], 'YXZ');
    const ast = a.audioState?.();
    const landCuesNow = ast ? ast.cues.filter((c) => c.startsWith('land')).length : 0;
    return {
      state: k.state, air: k.air, drift: k.drift, stage: k.stage,
      y: +(k.y - h).toFixed(4), vy: +k.vy.toFixed(3), imp: +(k.lastImpact || 0).toFixed(3),
      yaw: +k.yaw.toFixed(5), driftVis: +(v.driftVis || 0).toFixed(5), visYaw: +(k.yaw + (v.driftVis || 0)).toFixed(5),
      landT: +(v.landT || 0).toFixed(4), landDur: +(v.landDur || 0).toFixed(4), landAmp: +(v.landAmp || 0).toFixed(4),
      capY: +uP[7].elements[13].toFixed(4), hipRelY: +(hipW.y - h).toFixed(4),
      rxL: +eL.x.toFixed(4), rxR: +eR.x.toFixed(4), legDiff: +Math.abs(eL.x - eR.x).toFixed(4),
      carryRx: +uA[0].x.toFixed(4),
      wallHit: k.events.some((e) => e.type === 'wall'),
      landBursts: window.__b09Spy.landBursts,
      landEvents: window.__b09Spy.landEvents,
      landCues: landCuesNow - window.__b09Spy.landCuesBase,
      vibes: window.__b09Spy.vibes.slice(),
    };
  }, { inp, extraVy, fumbleNow });
}

export const tests = [{
  name: 'W3-B09 W4-S1-04 tub-pose-slide-and-land: Hot slide easing without reverse-snap, takeoff/apex/landing compression, soft vs hard feedback, and loss cancel',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(15000);
    await t.game('act', 'menu', 'set', { k: 'sound', v: 'true' });
    await t.game('act', 'menu', 'set', { k: 'vibration', v: 'true' });
    await t.game('newGame', {
      mode: 'timetrial', track: 'bathhouse-row', team: 'engine-six', classId: 'soak',
      count: 1, seed: 7, paused: true,
    });
    await t.game('act', 'skipCountdown');
    // Unlock audio context so sfx('land') is logged cleanly
    await t.page.mouse.click(10, 10);
    await t.waitFrames(2);
    await installSpies(t);

    // --- 1. Straight hop (soft landing at 13.63 m/s) ---
    await stageKart(t, { s: 40, d: 0, vf: 13.63, fillRatio: 1 });
    const base = await t.page.evaluate(() => {
      const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player], tr = a.track, T = window.THREE;
      const h = tr.heightOnly(k.x, k.z, k.s), uP = v.mat.uniforms.uParts.value;
      const hipW = new T.Vector3(uP[11].elements[12], uP[11].elements[13], uP[11].elements[14]).applyMatrix4(v.mesh.matrix);
      return { capY: +uP[7].elements[13].toFixed(4), hipRelY: +(hipW.y - h).toFixed(4) };
    });
    await resetSpies(t);
    const takeoff = await stepTickWithView(t, { push: 1, brake: false, steer: 0, hop: true, asked: true });
    await t.page.evaluate(() => TR_APP.App.cam.snap());
    await t.waitFrames(1);
    await t.shot('w3-b09-takeoff');

    let apex = null, softLand = null;
    for (let tick = 2; tick <= 26; tick++) {
      const s = await stepTickWithView(t, { push: 1, brake: false, steer: 0, hop: false, asked: true });
      if (tick === 9) {
        apex = s;
        await t.page.evaluate(() => TR_APP.App.cam.snap());
        await t.waitFrames(1);
        await t.shot('w3-b09-apex');
      }
      if (!softLand && tick > 3 && !s.air) {
        softLand = { tick, ...s };
        await t.page.evaluate(() => TR_APP.App.cam.snap());
        await t.waitFrames(1);
        await t.shot('w3-b09-land');
        break;
      }
    }
    let postSoft = null;
    for (let k = 0; k < 7; k++) postSoft = await stepTickWithView(t, { push: 1, brake: false, steer: 0, hop: false, asked: true });

    t.log('soft hop', JSON.stringify({ base, takeoff, apex, softLand, postSoft }));
    t.equal(takeoff.air, true, 'straight hop launches on tick 1');
    t.expect(takeoff.rxL > 0.15 && takeoff.rxR > 0.10, `immediate takeoff extension (${takeoff.rxL}, ${takeoff.rxR})`);
    t.expect(takeoff.capY > base.capY + 0.01, `captain lifts on takeoff (${takeoff.capY} > ${base.capY})`);
    t.expect(apex && apex.y > 0.20, `apex reaches expected hop height (${apex?.y})`);
    t.expect(apex.rxL < -0.20 && apex.rxR < -0.20 && apex.legDiff < 0.12, `apex gathers feet symmetrically (diff=${apex.legDiff})`);
    t.expect(!!softLand, 'soft hop lands on road');
    t.expect(softLand.landT > 0.06, `contact compression starts on landing tick (landT=${softLand.landT})`);
    t.expect(softLand.capY < base.capY - 0.015, `captain compresses on soft contact (${softLand.capY} < ${base.capY})`);
    t.expect(softLand.hipRelY < base.hipRelY - 0.01, `attendant hip compresses on soft contact (${softLand.hipRelY} < ${base.hipRelY})`);
    t.expect(softLand.carryRx > 0.05, `shoulder braces on soft contact (${softLand.carryRx})`);
    t.equal(softLand.landEvents, 0, 'soft contact emits zero heavy land sim events');
    const softBurstsAfterFrame = await t.page.evaluate(() => window.__b09Spy.landBursts);
    t.equal(softBurstsAfterFrame, 0, 'soft contact emits zero heavy land FX chip bursts');
    t.equal(softLand.landCues, 0, 'soft contact plays zero heavy land audio cues');
    t.equal(softLand.vibes.length, 0, 'soft contact fires zero land haptics');
    t.equal(postSoft.landT, 0, 'soft landing tail settles cleanly within 7 ticks');

    // --- 2. Hard landing (>5.5 m/s) preserves heavy feedback & scales deeper/longer ---
    await stageKart(t, { s: 40, d: 0, vf: 13.63, fillRatio: 1 });
    await resetSpies(t);
    await stepTickWithView(t, { push: 1, brake: false, steer: 0, hop: true, asked: true });
    let hardLand = null;
    for (let tick = 2; tick <= 55; tick++) {
      const s = await stepTickWithView(t, { push: 1, brake: false, steer: 0, hop: false, asked: true }, { extraVy: tick === 2 ? 7.5 : 0 });
      if (tick > 4 && !s.air) { hardLand = { tick, ...s }; break; }
    }
    await t.waitFrames(2);
    const hardBursts = await t.page.evaluate(() => window.__b09Spy.landBursts);
    t.log('hard hop', JSON.stringify({ ...hardLand, landBursts: hardBursts }));
    t.expect(!!hardLand && hardLand.imp > 5.5, `hard drop exceeds 5.5 m/s threshold (imp=${hardLand?.imp})`);
    t.equal(hardLand.landEvents, 1, 'hard landing emits heavy land sim event');
    t.equal(hardBursts, 1, 'hard landing emits heavy land FX chip burst');
    t.expect(hardLand.landCues >= 1, `hard landing logs heavy land audio cue (${hardLand.landCues})`);
    t.expect(hardLand.vibes.includes(20), `hard landing triggers 20ms land haptic (${JSON.stringify(hardLand.vibes)})`);
    t.expect(hardLand.landAmp > softLand.landAmp * 1.4, `hard landing scales amplitude deeper (${hardLand.landAmp} > ${softLand.landAmp})`);
    t.expect(hardLand.landDur > softLand.landDur, `hard landing extends settling tail (${hardLand.landDur} > ${softLand.landDur})`);
    t.expect(hardLand.capY < softLand.capY - 0.01, `hard landing compresses captain deeper (${hardLand.capY} < ${softLand.capY})`);
    t.expect(hardLand.hipRelY < softLand.hipRelY - 0.01, `hard landing compresses hip deeper (${hardLand.hipRelY} < ${softLand.hipRelY})`);
    t.expect(hardLand.carryRx > softLand.carryRx + 0.04, `hard landing increases shoulder brace (${hardLand.carryRx} > ${softLand.carryRx})`);

    // --- 3. Loss supersedes landing on contact tick and mid-tail ---
    for (const offset of [0, 2]) {
      await stageKart(t, { s: 40, d: 0, vf: 13.63, fillRatio: 1 });
      await stepTickWithView(t, { push: 1, brake: false, steer: 0, hop: true, asked: true });
      let landedAt = -1, interrupted = null;
      for (let tick = 2; tick <= 55; tick++) {
        const s = await stepTickWithView(t, { push: 1, brake: false, steer: 0, hop: false, asked: true }, {
          extraVy: tick === 2 ? 7.5 : 0,
          fumbleNow: false,
        });
        if (landedAt < 0 && tick > 4 && !s.air) landedAt = tick;
        if (landedAt > 0 && tick === landedAt + offset) {
          interrupted = await t.page.evaluate(() => {
            const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player], tr = a.track;
            window.__game.act('hit', 4);
            const h = tr.heightOnly(k.x, k.z, k.s);
            v.update(k, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, groundY: h, gn: [0, 1, 0] }, 1 / 60, a.motionTime + 1 / 60, a.reducedMotion, tr);
            const uP = v.mat.uniforms.uParts.value, uA = v.mat.uniforms.uArm.value;
            return { state: k.state, landT: +(v.landT || 0), landAmp: +(v.landAmp || 0), capY: +uP[7].elements[13].toFixed(4), carryRx: +uA[0].x.toFixed(4) };
          });
          break;
        }
      }
      t.log(`interrupt offset=${offset}`, JSON.stringify(interrupted));
      t.equal(interrupted.state, 'circle', `offset=${offset}: hit enters circle loss state`);
      t.equal(interrupted.landT, 0, `offset=${offset}: loss cancels landT immediately`);
      t.equal(interrupted.landAmp, 0, `offset=${offset}: loss cancels landAmp immediately`);
      t.expect(Math.abs(interrupted.capY - base.capY) < 1e-3, `offset=${offset}: captain compression clears on loss`);
      t.equal(interrupted.carryRx, 0, `offset=${offset}: shoulder landing brace clears on loss`);
    }

    // --- 4. Full right slide for 170 ticks & Hot release without reverse snap ---
    await stageKart(t, { s: 60, d: -8.5, vf: 13.63, fillRatio: 1 });
    let prevSim = await t.page.evaluate(() => TR_APP.App.race.karts[0].yaw);
    let prevVis = prevSim;
    let entryTicks = 0, reverseSnaps = 0, settleTicks = 0, wallHits = 0, stage170 = 0, firstTick = null;
    const releaseLog = [];
    for (let tick = 1; tick <= 185; tick++) {
      const s = await stepTickWithView(t, { push: 1, brake: false, steer: 1, hop: tick <= 170, asked: true });
      if (s.wallHit) wallHits++;
      const dSim = Math.atan2(Math.sin(s.yaw - prevSim), Math.cos(s.yaw - prevSim));
      const dVis = Math.atan2(Math.sin(s.visYaw - prevVis), Math.cos(s.visYaw - prevVis));
      if (tick === 1) firstTick = s;
      if (tick <= 15 && Math.abs(s.driftVis) < 0.1919) entryTicks++;
      if (tick === 170) stage170 = s.stage;
      if (tick >= 171) {
        if (Math.abs(s.driftVis) > 1e-5) settleTicks++;
        if (Math.abs(dSim) > 1e-4 && Math.sign(dVis) !== Math.sign(dSim)) reverseSnaps++;
        if (tick <= 180) releaseLog.push({ tick, dv: s.driftVis, dSim: +dSim.toFixed(4), dVis: +dVis.toFixed(4) });
        if (tick === 172) {
          await t.page.evaluate(() => TR_APP.App.cam.snap());
          await t.waitFrames(1);
          await t.shot('w3-b09-release');
        }
      }
      prevSim = s.yaw; prevVis = s.visYaw;
    }
    const gfx = await t.game('act', 'gfx');
    t.log('slide release', JSON.stringify({ firstTick, wallHits, stage170, entryTicks, settleTicks, reverseSnaps, releaseLog, gfx }));
    t.equal(wallHits, 0, '170-tick full right slide stays clear of walls');
    t.equal(firstTick.air, true, 'Hop+Steer launches hop on tick 1');
    t.equal(firstTick.drift, 1, 'Hop+Steer commits right slide on tick 1');
    t.expect(firstTick.driftVis < 0 && Math.abs(firstTick.driftVis) < 0.06, `slide angle eases in instead of binary snap (${firstTick.driftVis})`);
    t.expect(entryTicks >= 4 && entryTicks <= 6, `slide entry eases over 4-6 active ticks (${entryTicks})`);
    t.equal(stage170, 2, 'reaches Hot charge stage 2 at tick 170');
    t.equal(reverseSnaps, 0, 'Hot slide release has zero reverse-snap frames against ongoing turn');
    t.expect(settleTicks >= 4 && settleTicks <= 10, `slide offset settles smoothly (${settleTicks} ticks)`);

    // Verify draw/tri budgets on live tier
    const isLow = t.viewport === 'mobile';
    t.expect(gfx.calls <= (isLow ? 120 : 200), `live draws within budget (${gfx.calls})`);
    t.expect(gfx.tris <= (isLow ? 120000 : 450000), `live tris within budget (${gfx.tris})`);
  },
}];
