// W4-B03 (W4-S5-08 / sonic-spill-cadence, tr_motion_spill_cadence, tr_audio_spill):
// Live desktop & mobile browser + Chromium OfflineAudioContext verification of fixed-step spill
// cadence across 30/60/120 Hz and 0.20 s long frames, 0.52 s hit cooldown, mid-spill & mid-circle
// Pause/Resume zero-backlog hold, recovery reset, 4-attendant planted footsteps (including stopped
// fumble circle and Rules of the Row Ring Around the Tub orbit), airborne/judge/out suppression,
// 3x rapid Triple Jet cues, simulation hash determinism, and full-volume peak safety (< 0.95).

const render = (t, name, secs, wav, args, vol) => t.page.evaluate(
  ([n, s, w, a, v]) => window.__game.audioRender(n, s, w, a, v),
  [name, secs, !!wav, args || [], vol],
);

async function unlockAudio(t) {
  await t.waitIdle(15000);
  if (t.viewport === 'mobile') await t.page.locator('[data-act="gp"]').tap();
  else await t.page.mouse.click(200, 200);
  await t.page.waitForFunction(
    () => window.__game.getState().audio.started && window.__game.getState().audio.ctx === 'running',
    null,
    { timeout: 5000 },
  );
  if (t.viewport === 'mobile') {
    await t.game('scene', 'title');
    await t.waitFrames(2);
  }
}

export const tests = [
  {
    name: 'W4-B03 W4-S5-08 (tr_audio_spill): full-volume stacked mix with hit, spill splashes, and 3x rapid Triple Jet stays below 0.95 peak',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(15000);
      const stacked = [
        ['hit', 1.60],
        ['steam', 2.00],
        ['steam', 2.05],
        ['steam', 2.10],
        ['splash', 2.18],
        ['splash', 2.60],
      ];
      const rag = await render(t, 'mix:rag', 5, false, [1, stacked], 1);
      const march = await render(t, 'mix:march', 5, false, [1, stacked], 1);
      const soloHit = await render(t, 'cue:hit', 1.2, false, [], 0.6);
      const soloSplash = await render(t, 'cue:splash', 1.0, false, [], 0.6);
      const soloSteam = await render(t, 'cue:steam', 1.0, false, [], 0.6);
      t.log('stacked mix & solo peaks', JSON.stringify({
        ragPeak: rag.peak, marchPeak: march.peak,
        hitPeak: soloHit.peak, splashPeak: soloSplash.peak, steamPeak: soloSteam.peak,
      }));
      t.expect(rag.peak < 0.95 && rag.peak > 0.4, `full-volume stacked mix:rag peak ${rag.peak} in (0.4, 0.95)`);
      t.expect(march.peak < 0.95 && march.peak > 0.4, `full-volume stacked mix:march peak ${march.peak} in (0.4, 0.95)`);
      t.expect(soloHit.peak >= 0.20 && soloHit.peak <= 0.50, `solo hit peak ${soloHit.peak} in [0.20, 0.50]`);
      t.expect(soloSplash.peak >= 0.20 && soloSplash.peak <= 0.50, `solo splash peak ${soloSplash.peak} in [0.20, 0.50]`);
      t.expect(soloSteam.peak >= 0.20 && soloSteam.peak <= 0.50, `solo steam peak ${soloSteam.peak} in [0.20, 0.50]`);
    },
  },
  {
    name: 'W4-B03 W4-S5-08 (sonic-spill-cadence, tr_motion_spill_cadence, tr_audio_spill): live 30/60/120 Hz + long-frame replay, Pause/Resume holds, orbit footsteps, and 3x Jet',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await unlockAudio(t);

      // Helper: run identical 240-tick (4.0 s) seeded sequence on a fresh race at given render cadence
      const runCadence = async (fps, longAt = -1) => {
        await t.game('seed', 23);
        await t.game('newGame', { mode: 'quick', track: 'park-avenue', classId: 'soak' });
        await t.game('act', 'skipCountdown');
        await t.game('pause');
        await t.waitFrames(1);
        return t.page.evaluate(([rate, lAt]) => {
          const g = window.__game, app = window.TR_APP.App, r = app.race, me = r.karts[r.player];
          const DT = 1 / 60;
          const baseFeet = g.getState().audio.tub.feet;
          const baseSpills = g.getState().audio.tub.spills;
          let simT = 0;
          const splashTimes = [];
          let hitTime = -1;
          let circleSlowFeet = 0, airFeet = 0, airSpills = 0;
          let pauseFeet = 0, pauseSpills = 0, resumeFeet = 0, resumeSpills = 0;
          let longFeet = 0, maxFeet = 0;
          let ep1Spills = 0, recoverySpills = 0, ep2FirstAt = -1, ep2Start = -1;
          const jetCues = [];

          const audioTick = (dt, tag = '') => {
            const b = g.getState().audio.tub;
            if (tag === 'pause') {
              g.act('hostHold', true);
              g.act('audioFrame', 1 / 60);
            } else if (tag === 'resume') {
              g.act('hostHold', false);
              g.act('audioFrame', 1e-6);
            } else {
              g.act('audioFrame', dt);
            }
            const a = g.getState().audio.tub;
            const df = a.feet - b.feet, ds = a.spills - b.spills;
            if (df > maxFeet) maxFeet = df;
            if (ds > 0) for (let j = 0; j < ds; j++) splashTimes.push(+simT.toFixed(4));
            if (tag === 'pause') { pauseFeet += df; pauseSpills += ds; }
            if (tag === 'resume') { resumeFeet += df; resumeSpills += ds; }
            if (tag === 'long') longFeet = df;
            if (tag === '' && me.state === 'circle' && Math.abs(me.vf) < 0.8) circleSlowFeet += df;
            if (tag === '' && me.air) { airFeet += df; airSpills += ds; }
            if (ep2Start >= 0 && ep2FirstAt < 0 && ds > 0) ep2FirstAt = +(simT - ep2Start).toFixed(4);
          };

          const simTick = (tick) => {
            const steer = tick >= 12 && tick < 96 ? (Math.floor((tick - 12) / 18) % 2 === 0 ? 1 : -1) : 0;
            g.act('input', { push: 1, steer, brake: false, hop: false, item: false });
            g.step(1);
            simT += DT;
            // Episode 1 sustained spill (ticks 12..89)
            if (tick >= 12 && tick < 90) me.water.spillFx = 0.75;
            // Recovery window (ticks 90..125 = 0.60 s quiet spillFx)
            if (tick >= 90 && tick < 126) me.water.spillFx = 0.05;
            // Separate spill episode 2 (ticks 126..149 = 0.40 s)
            if (tick === 126) ep2Start = simT;
            if (tick >= 126 && tick < 150) me.water.spillFx = 0.75;
            // Real fumble hit at tick 150 (2.50 s) -> circle with v -> 0, spillFx held high for 0.50 s to verify cooldown
            if (tick === 150) {
              g.act('hit', 3);
              hitTime = +simT.toFixed(4);
            }
            if (tick >= 150 && tick < 180) me.water.spillFx = 0.85;
            // Airborne interval at tick 210 (3.50 s, after circle ends)
            if (tick === 210) {
              me.state = 'run';
              me.vf = 14;
              me.air = true;
              me.vy = 4.4;
              me.y += 0.08;
            }
            // Three rapid Triple Jet uses at ticks 234, 237, 240
            if (tick === 234) { me.held = 'jet3'; me.heldN = 3; }
            if (tick === 234 || tick === 237 || tick === 240) {
              const beforeN = g.getState().audio.cueN;
              g.act('event', { type: 'use', item: 'jet3', action: 'boost' });
              const st = g.getState().audio;
              if (st.cueN > beforeN) jetCues.push(st.cues[st.cues.length - 1]);
            }
          };

          const TOTAL = 246;
          let tick = 0;
          let didMidSpillPause = false, didMidCirclePause = false;
          while (tick < TOTAL) {
            if (tick === 90) ep1Spills = g.getState().audio.tub.spills - baseSpills;
            if (tick === 126) recoverySpills = (g.getState().audio.tub.spills - baseSpills) - ep1Spills;

            // Mid-spill hold at tick 42 (0.70 s) via real setAudioHold('host', true) -> qLoop()
            if (!didMidSpillPause && tick === 42) {
              didMidSpillPause = true;
              for (let p = 0; p < 5; p++) audioTick(1 / 60, 'pause');
              audioTick(1e-6, 'resume');
            }
            // Mid-circle hold at tick 180 (3.00 s, while circling at v < 0.8)
            if (!didMidCirclePause && tick === 180) {
              didMidCirclePause = true;
              for (let p = 0; p < 5; p++) audioTick(1 / 60, 'pause');
              audioTick(1e-6, 'resume');
            }

            if (lAt >= 0 && tick === lAt) {
              for (let j = 0; j < 12; j++) { simTick(tick); tick++; }
              audioTick(12 * DT, 'long');
            } else if (rate === 30) {
              for (let j = 0; j < 2 && tick < TOTAL; j++) { simTick(tick); tick++; }
              audioTick(2 * DT);
            } else if (rate === 60) {
              simTick(tick); tick++;
              audioTick(DT);
            } else if (rate === 120) {
              audioTick(DT / 2);
              simTick(tick); tick++;
              audioTick(DT / 2);
            }
          }

          g.act('input', null);
          const end = g.getState();
          return {
            hash: g.act('hash'),
            pos: [+me.x.toFixed(4), +me.z.toFixed(4), +me.vf.toFixed(4), +me.water.gal.toFixed(4)],
            feet: end.audio.tub.feet - baseFeet,
            spills: end.audio.tub.spills - baseSpills,
            ep1Spills,
            recoverySpills,
            ep2FirstAt,
            splashTimes,
            hitTime,
            circleSlowFeet,
            airFeet,
            airSpills,
            pauseFeet,
            pauseSpills,
            resumeFeet,
            resumeSpills,
            longFeet,
            maxFeet,
            jetCues,
          };
        }, [fps, longAt]);
      };

      const r30 = await runCadence(30);
      const r60 = await runCadence(60);
      const r120 = await runCadence(120);
      const rLongSpill = await runCadence(60, 48); // 0.20 s long frame mid-spill
      const rLongCircle = await runCadence(60, 162); // 0.20 s long frame mid-circle (9 rad/s = 4-5 planted crossings)
      t.log(`${t.viewport} cadences`, JSON.stringify({
        hashMatch: r30.hash === r60.hash && r120.hash === r60.hash && rLongSpill.hash === r60.hash && rLongCircle.hash === r60.hash,
        spills: [r30.spills, r60.spills, r120.spills, rLongSpill.spills, rLongCircle.spills],
        feet: [r30.feet, r60.feet, r120.feet, rLongSpill.feet, rLongCircle.feet],
        circleSlowFeet: [r30.circleSlowFeet, r60.circleSlowFeet, r120.circleSlowFeet],
        longFeet: [rLongSpill.longFeet, rLongCircle.longFeet],
        ep2FirstAt: [r30.ep2FirstAt, r60.ep2FirstAt, r120.ep2FirstAt],
        jetCues: r60.jetCues,
      }));

      // Determinism across 30/60/120 Hz and long frames
      t.equal(r30.hash, r60.hash, '30 Hz hashRace matches 60 Hz');
      t.equal(r120.hash, r60.hash, '120 Hz hashRace matches 60 Hz');
      t.equal(rLongSpill.hash, r60.hash, 'mid-spill long-frame hashRace matches 60 Hz');
      t.equal(rLongCircle.hash, r60.hash, 'mid-circle long-frame hashRace matches 60 Hz');
      t.equal(JSON.stringify(r30.pos), JSON.stringify(r60.pos), '30 Hz kart state matches 60 Hz');
      t.equal(JSON.stringify(r120.pos), JSON.stringify(r60.pos), '120 Hz kart state matches 60 Hz');

      // Spill cadence equivalence across 30/60/120 Hz and long frames
      t.expect(r60.spills >= 3 && r60.spills <= 7, `bounded incidental spill splashes (${r60.spills})`);
      t.equal(r30.spills, r60.spills, `30 Hz (${r30.spills}) == 60 Hz (${r60.spills}) spills`);
      t.equal(r120.spills, r60.spills, `120 Hz (${r120.spills}) == 60 Hz (${r60.spills}) spills`);
      t.equal(rLongSpill.spills, r60.spills, `mid-spill 0.20 s long frame (${rLongSpill.spills}) == 60 Hz (${r60.spills}) spills`);
      t.equal(rLongCircle.spills, r60.spills, `mid-circle 0.20 s long frame (${rLongCircle.spills}) == 60 Hz (${r60.spills}) spills`);
      t.equal(r60.recoverySpills, 0, 'zero splashes during recovery window');
      t.expect(r60.ep2FirstAt >= 0 && r60.ep2FirstAt <= 0.04, `episode 2 clean onset after recovery (${r60.ep2FirstAt}s)`);

      // Zero immediate duplicate splash during 0.52 s hit impact envelope
      for (const [lbl, res] of [['30Hz', r30], ['60Hz', r60], ['120Hz', r120], ['longSpill', rLongSpill], ['longCircle', rLongCircle]]) {
        const dup = res.splashTimes.filter((ts) => ts >= res.hitTime && ts < res.hitTime + 0.50);
        t.equal(dup.length, 0, `${lbl}: zero immediate duplicate splash after hit (${dup})`);
        t.equal(res.pauseFeet, 0, `${lbl}: zero footsteps on hold`);
        t.equal(res.pauseSpills, 0, `${lbl}: zero spills on hold`);
        t.equal(res.resumeFeet, 0, `${lbl}: zero resume backlog footsteps`);
        t.equal(res.resumeSpills, 0, `${lbl}: zero resume backlog spills`);
        t.equal(res.airFeet, 0, `${lbl}: zero footsteps while airborne`);
        t.equal(res.airSpills, 0, `${lbl}: zero spills while airborne`);
        t.expect(res.maxFeet <= 2, `${lbl}: <= 2 clustered taps per frame (got ${res.maxFeet})`);
        t.equal(JSON.stringify(res.jetCues), JSON.stringify(['steam', 'steam', 'steam']), `${lbl}: 3 distinct Jet steam cues`);
      }

      // Footsteps match across 30/60/120 Hz, continue while circling at v < 0.8, and cap on long frames
      t.expect(Math.abs(r30.feet - r60.feet) <= 1, `30 Hz (${r30.feet}) matches 60 Hz (${r60.feet}) footsteps`);
      t.expect(Math.abs(r120.feet - r60.feet) <= 1, `120 Hz (${r120.feet}) matches 60 Hz (${r60.feet}) footsteps`);
      t.expect(r60.circleSlowFeet >= 4, `fumble circle keeps stepping below 0.8 m/s (${r60.circleSlowFeet})`);
      t.expect(rLongCircle.longFeet === 2 && rLongCircle.feet < r60.feet, `0.20 s long frame caps taps at 2 without replaying missed strides (long=${rLongCircle.longFeet}, total=${rLongCircle.feet} < ${r60.feet})`);

      // Real Rules of the Row 'ring' orbit vs 'jacks' stop + OUT suppression
      await t.game('newGame', {
        mode: 'row', track: 'bathhouse-row', team: 'engine-six',
        heatTeams: ['engine-six', 'lather-linen'], tasks: ['ring', 'jacks', 'pushups'],
        label: 'Semifinal', round: 'semifinal', seed: 11, paused: true,
      });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(1);

      const rowCheck = await t.page.evaluate(() => {
        const g = window.__game, app = window.TR_APP.App, r = app.race, me = r.karts[r.player];
        // 1. Ring Around the Tub orbit while stopped (vf = 0) emits planted footsteps
        me.state = 'judge'; me.vf = 0; me.air = false; me.water.spillFx = 0.8;
        me.task = { id: 'ring', t: 0 };
        g.act('audioFrame', 1 / 60);
        const f0 = g.getState().audio.tub.feet, s0 = g.getState().audio.tub.spills;
        for (let i = 0; i < 60; i++) { me.task.t += 1 / 60; g.act('audioFrame', 1 / 60); }
        const ringFeet = g.getState().audio.tub.feet - f0;
        const ringSpills = g.getState().audio.tub.spills - s0;

        // 2. Non-ring judge stop ('jacks') emits zero footsteps & zero spills
        me.task = { id: 'jacks', t: 0 };
        const f1 = g.getState().audio.tub.feet, s1 = g.getState().audio.tub.spills;
        for (let i = 0; i < 30; i++) { me.task.t += 1 / 60; g.act('audioFrame', 1 / 60); }
        const jacksFeet = g.getState().audio.tub.feet - f1;
        const jacksSpills = g.getState().audio.tub.spills - s1;

        // 3. Battle/OUT state emits zero footsteps & zero spills
        me.state = 'run'; me.task = null; me.vf = 14; me.out = true;
        const f2 = g.getState().audio.tub.feet, s2 = g.getState().audio.tub.spills;
        for (let i = 0; i < 30; i++) { me.runPhase += 0.2; g.act('audioFrame', 1 / 60); }
        const outFeet = g.getState().audio.tub.feet - f2;
        const outSpills = g.getState().audio.tub.spills - s2;
        return { ringFeet, ringSpills, jacksFeet, jacksSpills, outFeet, outSpills };
      });
      t.expect(rowCheck.ringFeet >= 8, `Rules of the Row Ring orbit emits planted footsteps at v=0 (${rowCheck.ringFeet})`);
      t.equal(rowCheck.ringSpills, 0, 'judge stop emits zero incidental spills');
      t.equal(rowCheck.jacksFeet, 0, 'non-ring judge (jacks) emits zero footsteps');
      t.equal(rowCheck.jacksSpills, 0, 'non-ring judge (jacks) emits zero spills');
      t.equal(rowCheck.outFeet, 0, 'OUT kart emits zero footsteps');
      t.equal(rowCheck.outSpills, 0, 'OUT kart emits zero spills');

      // Real UI Pause -> Resume 3-2-1 hold mid-spill produces zero catch-up splash
      await t.game('seed', 23);
      await t.game('newGame', { mode: 'quick', track: 'park-avenue', classId: 'soak' });
      await t.game('act', 'skipCountdown');
      await t.page.evaluate(() => {
        const k = window.TR_APP.App.race.karts[window.TR_APP.App.race.player];
        k.vf = 14; k.water.spillFx = 0.8;
        window.__game.act('audioFrame', 1 / 60);
      });
      if (t.viewport === 'mobile') await t.page.locator('#t-pause').click();
      else await t.page.keyboard.press('Escape');
      await t.page.waitForFunction(() => window.__game.getState().screen === 'pause' && window.__game.getState().audio.muffled === true, null, { timeout: 5000 });
      const pauseCheck = await t.page.evaluate(async () => {
        const a = window.TR_APP.App, k = a.race.karts[a.race.player];
        k.water.spillFx = 0.85;
        const start = { spills: window.__game.getState().audio.tub.spills, feet: window.__game.getState().audio.tub.feet };
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
        const paused = { spills: window.__game.getState().audio.tub.spills, feet: window.__game.getState().audio.tub.feet, muffled: window.__game.getState().audio.muffled };
        document.querySelector('[data-act="resume"]').click();
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const midResume = {
          resumeT: +a.resumeT.toFixed(3),
          muffled: window.__game.getState().audio.muffled,
          spills: window.__game.getState().audio.tub.spills,
          feet: window.__game.getState().audio.tub.feet,
        };
        return { start, paused, midResume };
      });
      t.equal(pauseCheck.paused.muffled, true, 'real UI Pause holds muffle');
      t.equal(pauseCheck.paused.spills, pauseCheck.start.spills, 'real UI Pause emits zero spills');
      t.equal(pauseCheck.paused.feet, pauseCheck.start.feet, 'real UI Pause emits zero footsteps');
      t.expect(pauseCheck.midResume.resumeT > 0, `entered 3-2-1 Resume hold (resumeT=${pauseCheck.midResume.resumeT})`);
      t.equal(pauseCheck.midResume.muffled, true, '3-2-1 Resume hold stays muffled');
      t.equal(pauseCheck.midResume.spills, pauseCheck.start.spills, '3-2-1 Resume hold emits zero catch-up spills');
      t.equal(pauseCheck.midResume.feet, pauseCheck.start.feet, '3-2-1 Resume hold emits zero catch-up footsteps');
    },
  },
];
