// W4-B09 (W6-S2-05 / s2-charge-rate): Live desktop + mobile Playwright verification
// that Flamingo Flock's Team Select signature (both locked hint and unlocked team detail)
// accurately states a 20% faster power-slide charge rate (not 20% sooner), fits cleanly
// with K-04 stud clearance across desktop/mobile/320x568, and matches live simulation
// charge deltas (exact 1.2x ratio over fixed eligible ticks with unchanged 0.85/1.9 thresholds).
import fs from 'node:fs';
import path from 'node:path';

const SHOT_ROOT = process.env.W4_B09_SHOT_DIR || '';
const SAVE_KEY = 'hsg-tub-rally-v1';
const EXPECTED_SIG = 'Quick charge: power slides charge to Warm and Hot 20% faster.';

async function saveShot(t, name) {
  await t.shot(name, { wait: false });
  if (!SHOT_ROOT) return;
  const dir = path.join(SHOT_ROOT, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function bootWithSave(t, saveObj = null) {
  await t.waitIdle(12000);
  await t.page.evaluate(([k, obj]) => {
    localStorage.clear();
    if (obj) localStorage.setItem(k, JSON.stringify(obj));
  }, [SAVE_KEY, saveObj]);
  await t.reload();
  await t.waitIdle(12000);
}

async function measureBrowserSlide(t, teamId, { steer = 0.6, ticks = 24 } = {}) {
  await t.game('newGame', {
    mode: 'quick', track: 'bathhouse-row', team: teamId, classId: 'soak',
    seed: 42, laps: 3, count: 1, noItems: true, paused: true,
  });
  await t.waitIdle(12000);
  await t.game('act', 'skipCountdown');

  // Position player identically on Bathhouse Row straight (s=60, d=-2.5) and align speed/steer
  await t.page.evaluate(() => {
    const { App } = window.TR_APP, r = App.race, me = r.karts[r.player], tr = App.track;
    const p = tr.point(60, -2.5), c = tr.at(60);
    Object.assign(me, {
      x: p.x, y: p.y, z: p.z, s: 60, d: -2.5, yaw: Math.atan2(c.tx, c.tz),
      vf: 14, vl: 0, yawRate: 0, steer: 0, air: false, airT: 0,
      drift: 0, driftT: 0, charge: 0, stage: 0, boostT: 0, boostKind: '',
      state: 'run', stateT: 0, lastHop: false, hopBuf: 0,
    });
    App.prev = r.karts.map((k) => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw }));
    App.cam.snap();
  });

  // Run fixed simulation steps directly through the live browser race loop (same stepKart path)
  return t.page.evaluate(({ teamId: tid, steerVal, nTicks }) => {
    const { App } = window.TR_APP, r = App.race, me = r.karts[r.player], v = App.views[r.player];
    const stepWith = (inp) => {
      me.vf = Math.max(me.vf, 14);
      window.__game.act('input', inp);
      window.__game.step(1);
    };

    // Build identical initial steer and trigger rightward hop-slide (dir = +1)
    for (let i = 0; i < 10; i++) stepWith({ steer: 0.8, push: 1, brake: false, hop: false });
    stepWith({ steer: 0.8, push: 1, brake: false, hop: true });

    const hopLaunchCharge = me.charge;
    let airTicks = 0;
    while (me.air && airTicks < 60) {
      stepWith({ steer: steerVal, push: 1, brake: false, hop: true });
      airTicks++;
    }
    const startCharge = me.charge;
    const startDrift = me.drift;

    // Count exact fixed eligible grounded ticks on the live road
    const samples = [];
    for (let i = 1; i <= nTicks; i++) {
      const prev = me.charge;
      stepWith({ steer: steerVal, push: 1, brake: false, hop: true });
      samples.push({
        tick: i,
        delta: me.charge - prev,
        charge: me.charge,
        steer: me.steer,
        stage: me.stage,
        air: me.air,
        drift: me.drift,
        state: me.state,
      });
    }

    // Continue along the long left curve at s=695, d=2.5 (same open corridor as W4-S2-10)
    // to observe exact Warm (0.85) and Hot (1.9) crossing ticks
    const tr = App.track;
    const p2 = tr.point(695, 2.5), c2 = tr.at(695);
    Object.assign(me, {
      x: p2.x, y: p2.y, z: p2.z, s: 695, d: 2.5, yaw: Math.atan2(c2.tx, c2.tz),
      vf: 18, vl: 0, yawRate: 0, steer: 0, air: false, airT: 0,
      drift: 0, driftT: 0, charge: 0, stage: 0, boostT: 0, boostKind: '',
      state: 'run', stateT: 0, lastHop: false, hopBuf: 0,
    });
    stepWith({ asked: true, steer: -1, rawSteer: -1, push: 1, brake: false, hop: true, hopHeld: true, hopP: true });
    let warmTick = null, warmPrev = null, warmCharge = null;
    let hotTick = null, hotPrev = null, hotCharge = null;
    for (let i = 1; i <= 260; i++) {
      const pc = tr.at(me.s + 6);
      const tyaw = Math.atan2(pc.tx, pc.tz);
      const err = Math.atan2(Math.sin(tyaw - me.yaw), Math.cos(tyaw - me.yaw));
      const st = Math.max(-1, Math.min(0.7, -err * 2.5));
      const prevC = me.charge, prevS = me.stage;
      stepWith({ asked: true, steer: st, rawSteer: st, push: 1, brake: false, hop: true, hopHeld: true, hopP: false });
      if (prevS < 1 && me.stage >= 1) { warmTick = i; warmPrev = prevC; warmCharge = me.charge; }
      if (prevS < 2 && me.stage >= 2) { hotTick = i; hotPrev = prevC; hotCharge = me.charge; break; }
    }
    window.__game.act('input', null);

    const endCharge = samples[samples.length - 1]?.charge ?? 0;
    return {
      teamId: tid,
      statCharge: me.stats.charge,
      uWarm: v?.charge?.material?.uniforms?.uWarm?.value ?? null,
      airTicks,
      hopLaunchCharge,
      startCharge,
      startDrift,
      eligibleTicks: samples.length,
      allRunGroundedSlide: samples.every((s) => s.state === 'run' && !s.air && s.drift === 1),
      chargeDelta: endCharge - startCharge,
      totalCharge: endCharge,
      deltas: samples.map((s) => s.delta),
      steers: samples.map((s) => s.steer),
      warmTick, warmPrev, warmCharge,
      hotTick, hotPrev, hotCharge,
    };
  }, { teamId, steerVal: steer, nTicks: ticks });
}

export const tests = [
  {
    name: 'w4-b09 W6-S2-05 (s2-charge-rate): Team Select locked & unlocked Flamingo Flock detail states 20% faster charge rate and matches live 1.2x sim deltas with unchanged Warm/Hot thresholds',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      // 1. Fresh profile (Flamingo Flock locked): verify locked hint displays accurate rate wording
      await bootWithSave(t, { v: 1, settings: { sound: false, seenIntro: true }, unlocked: { classes: ['splash', 'soak'], cups: ['bathhouse'], teams: [] } });
      await t.game('act', 'menu', 'quick');
      await t.page.waitForFunction(() => document.body.dataset.screen === 'teams', null, { timeout: 6000 });
      await t.waitFrames(2);

      const lockedCard = t.page.locator('.tcard[data-id="flamingo-flock"]');
      await lockedCard.click({ force: true });
      await t.page.waitForFunction(() => !!document.querySelector('[data-menu-note]'), null, { timeout: 4000 });
      await t.waitFrames(2);

      const lockedInfo = await t.page.evaluate(() => {
        const card = document.querySelector('.tcard[data-id="flamingo-flock"]');
        const note = document.querySelector('[data-menu-note]');
        const panel = document.querySelector('.panel.teams');
        const nr = note?.getBoundingClientRect();
        const pr = panel?.getBoundingClientRect();
        return {
          act: card?.dataset?.act || '',
          why: card?.dataset?.why || '',
          noteText: note?.textContent?.trim() || '',
          fits: !!(nr && pr && nr.left >= pr.left - 1 && nr.right <= pr.right + 1 && note.scrollWidth <= note.clientWidth + 1),
        };
      });
      t.log('locked-flamingo', JSON.stringify(lockedInfo));
      t.equal(lockedInfo.act, 'locked', 'Flamingo Flock starts locked on fresh profile');
      t.expect(lockedInfo.why.includes(EXPECTED_SIG), 'locked card data-why uses accurate 20% faster charge wording: ' + lockedInfo.why);
      t.expect(lockedInfo.noteText.includes(EXPECTED_SIG), 'locked menu note displays accurate 20% faster charge wording: ' + lockedInfo.noteText);
      t.expect(!/\bsooner\b/i.test(lockedInfo.noteText), 'locked menu note contains no stale "sooner" claim');
      t.expect(lockedInfo.fits, 'locked menu note fits cleanly within Team Select panel');
      await saveShot(t, 'locked-flamingo');

      // 2. Unlocked Flamingo Flock: verify Team Select detail panel, stats, layout, and K-04 stud clearance
      await bootWithSave(t, {
        v: 1,
        settings: { sound: false, seenIntro: true },
        unlocked: {
          classes: ['splash', 'soak', 'scald', 'boil'],
          cups: ['bathhouse', 'ouachita'],
          teams: ['gator-gang', 'silks-stirrups', 'flamingo-flock', 'tub-ninjas'],
          mirror: true,
        },
      });
      await t.game('act', 'menu', 'quick');
      await t.page.waitForFunction(() => document.body.dataset.screen === 'teams', null, { timeout: 6000 });
      await t.waitFrames(2);

      await t.page.locator('.tcard[data-id="flamingo-flock"]').click();
      await t.page.waitForFunction(() => document.querySelector('.team-info h3')?.textContent?.trim() === 'Flamingo Flock', null, { timeout: 4000 });
      await t.waitFrames(3);

      const readTeamDetail = () => t.page.evaluate(() => {
        const panel = document.querySelector('.panel.teams');
        const info = panel?.querySelector('.team-info');
        const sigEl = info?.querySelector('.sig');
        const btn = panel?.querySelector(':scope > .menu.row .mbtn');
        panel.scrollTop = panel.scrollHeight;
        info.scrollTop = info.scrollHeight;
        const ir = info.getBoundingClientRect();
        const sr = sigEl?.getBoundingClientRect();
        const last = [...info.querySelectorAll('p, h3, .stat-note, .stat-basis')].reduce((m, e) => Math.max(m, e.getBoundingClientRect().bottom), 0);
        const stud = parseFloat(getComputedStyle(btn, '::before').height) || 0;
        const bars = [...info.querySelectorAll('.stat')].map((el) => ({
          label: el.getAttribute('aria-label'),
          pct: parseInt((el.querySelector('b')?.style?.width || '0').replace('%', ''), 10),
        }));
        return {
          title: info.querySelector('h3')?.textContent?.trim() || '',
          sigText: sigEl?.textContent?.trim() || '',
          basis: info.querySelector('.stat-basis')?.textContent?.trim() || '',
          cta: btn?.textContent?.trim() || '',
          bars,
          sigFits: !!(sr && sr.left >= ir.left - 1 && sr.right <= ir.right + 1 && sigEl.scrollWidth <= sigEl.clientWidth + 1),
          gapPx: Math.round((btn.getBoundingClientRect().top - stud - last) * 10) / 10,
        };
      });

      const detail = await readTeamDetail();
      t.log('unlocked-flamingo', JSON.stringify(detail));
      t.equal(detail.title, 'Flamingo Flock', 'Flamingo Flock selected');
      t.equal(detail.sigText, `Signature: ${EXPECTED_SIG}`, 'Team Select .sig shows exact 20% faster charge wording');
      t.expect(!/\bsooner\b/i.test(detail.sigText), 'Team Select .sig contains no stale "sooner" claim');
      t.equal(detail.cta, 'Choose Flamingo Flock', 'confirm button reflects Flamingo Flock');
      t.expect(detail.sigFits, 'signature line fits within .team-info without horizontal overflow');
      t.expect(detail.gapPx >= 8, `K-04 stud clearance >= 8 px (got ${detail.gapPx})`);
      await saveShot(t, 'unlocked-flamingo');
      await t.checkLayout({ allowScrollY: true });

      // Parse displayed rate percentage directly from the live DOM text
      const pctMatch = detail.sigText.match(/(\d+(?:\.\d+)?)%\s*faster/i);
      t.expect(!!pctMatch, 'displayed signature specifies numeric "% faster" rate');
      const displayedMul = pctMatch ? 1 + Number(pctMatch[1]) / 100 : NaN;
      t.equal(displayedMul, 1.2, 'displayed rate wording yields 1.2x multiplier');

      // On mobile, also verify narrow 320x568 viewport fits Flamingo Flock signature cleanly with K-04 clearance
      if (t.viewport === 'mobile') {
        await t.page.setViewportSize({ width: 320, height: 568 });
        await t.waitFrames(3);
        const narrow = await readTeamDetail();
        t.log('unlocked-flamingo-320', JSON.stringify({ sigFits: narrow.sigFits, gapPx: narrow.gapPx }));
        t.expect(narrow.sigFits, '320x568: Flamingo Flock signature fits without overflow');
        t.expect(narrow.gapPx >= 8, `320x568: K-04 stud clearance >= 8 px (got ${narrow.gapPx})`);
        await saveShot(t, 'unlocked-flamingo-320');
        await t.page.setViewportSize({ width: 390, height: 844 });
        await t.waitFrames(2);
      }

      // Verify Time Trial Team Select also displays the accurate signature with fixed Scald basis
      await t.game('scene', 'title');
      await t.waitFrames(2);
      await t.game('act', 'menu', 'timetrial');
      await t.page.waitForFunction(() => document.body.dataset.screen === 'teams', null, { timeout: 6000 });
      await t.page.locator('.tcard[data-id="flamingo-flock"]').click();
      await t.page.waitForFunction(() => document.querySelector('.team-info h3')?.textContent?.trim() === 'Flamingo Flock', null, { timeout: 4000 });
      await t.waitFrames(2);
      const ttDetail = await readTeamDetail();
      t.equal(ttDetail.sigText, `Signature: ${EXPECTED_SIG}`, 'Time Trial Team Select shows accurate charge signature');
      t.expect(/Scald/i.test(ttDetail.basis), 'Time Trial keeps Scald comparison basis');

      // 3. Live Chromium simulation comparison under equivalent slide conditions (fixed eligible ticks)
      const baseSlide = await measureBrowserSlide(t, 'steam-rangers', { steer: 0.6, ticks: 24 });
      const flamSlide = await measureBrowserSlide(t, 'flamingo-flock', { steer: 0.6, ticks: 24 });
      const ratio = flamSlide.chargeDelta / baseSlide.chargeDelta;
      const totalRatio = flamSlide.totalCharge / baseSlide.totalCharge;
      t.log('sim-compare', JSON.stringify({
        displayedMul,
        baseStatCharge: baseSlide.statCharge,
        flamStatCharge: flamSlide.statCharge,
        eligibleTicks: flamSlide.eligibleTicks,
        baseDelta: +baseSlide.chargeDelta.toFixed(6),
        flamDelta: +flamSlide.chargeDelta.toFixed(6),
        ratio: +ratio.toFixed(6),
        totalRatio: +totalRatio.toFixed(6),
        uWarmBase: baseSlide.uWarm,
        uWarmFlam: flamSlide.uWarm,
        baseWarm: { tick: baseSlide.warmTick, prev: +(baseSlide.warmPrev ?? 0).toFixed(4), val: +(baseSlide.warmCharge ?? 0).toFixed(4) },
        flamWarm: { tick: flamSlide.warmTick, prev: +(flamSlide.warmPrev ?? 0).toFixed(4), val: +(flamSlide.warmCharge ?? 0).toFixed(4) },
        baseHot: { tick: baseSlide.hotTick, prev: +(baseSlide.hotPrev ?? 0).toFixed(4), val: +(baseSlide.hotCharge ?? 0).toFixed(4) },
        flamHot: { tick: flamSlide.hotTick, prev: +(flamSlide.hotPrev ?? 0).toFixed(4), val: +(flamSlide.hotCharge ?? 0).toFixed(4) },
      }));

      t.equal(baseSlide.statCharge, 1, 'steam-rangers baseline charge multiplier is 1');
      t.equal(flamSlide.statCharge, displayedMul, 'flamingo-flock charge multiplier matches displayed rate');
      t.expect(baseSlide.allRunGroundedSlide && flamSlide.allRunGroundedSlide, 'both teams stayed in grounded slide across all 24 eligible ticks');
      t.equal(baseSlide.startCharge, baseSlide.hopLaunchCharge, 'baseline airborne hop adds zero slide charge');
      t.equal(flamSlide.startCharge, flamSlide.hopLaunchCharge, 'Flamingo Flock airborne hop adds zero slide charge');
      t.expect(Math.abs(ratio - displayedMul) < 1e-6, `24-tick charge delta ratio (${ratio.toFixed(6)}) matches displayed ${displayedMul}x rate`);
      t.expect(Math.abs(totalRatio - displayedMul) < 1e-6, `total charge ratio (${totalRatio.toFixed(6)}) matches displayed ${displayedMul}x rate`);

      for (let i = 0; i < flamSlide.deltas.length; i++) {
        const tr = flamSlide.deltas[i] / baseSlide.deltas[i];
        t.expect(Math.abs(tr - displayedMul) < 1e-6, `tick ${i + 1}: charge delta ratio ${tr.toFixed(6)} === ${displayedMul}`);
      }

      // Thresholds remain unchanged at WARM_T = 0.85, HOT_T = 1.9 and charge arc uWarm = 0.85 / 1.9
      const expUwarm = 0.85 / 1.9;
      t.expect(Math.abs(baseSlide.uWarm - expUwarm) < 1e-6, 'baseline charge arc uWarm stays 0.85/1.9');
      t.expect(Math.abs(flamSlide.uWarm - expUwarm) < 1e-6, 'Flamingo Flock charge arc uWarm stays 0.85/1.9');
      t.expect(baseSlide.warmTick > 0 && flamSlide.warmTick > 0 && flamSlide.warmTick < baseSlide.warmTick, 'Flamingo Flock reaches Warm in fewer ticks');
      t.expect(baseSlide.hotTick > 0 && flamSlide.hotTick > 0 && flamSlide.hotTick < baseSlide.hotTick, 'Flamingo Flock reaches Hot in fewer ticks');
      t.expect(baseSlide.warmPrev < 0.85 && baseSlide.warmCharge >= 0.85, 'baseline Warm crosses exact 0.85 threshold');
      t.expect(flamSlide.warmPrev < 0.85 && flamSlide.warmCharge >= 0.85, 'Flamingo Flock Warm crosses exact 0.85 threshold');
      t.expect(baseSlide.hotPrev < 1.9 && baseSlide.hotCharge >= 1.9, 'baseline Hot crosses exact 1.9 threshold');
      t.expect(flamSlide.hotPrev < 1.9 && flamSlide.hotCharge >= 1.9, 'Flamingo Flock Hot crosses exact 1.9 threshold');
    },
  },
];
