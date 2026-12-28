// W3-B06 (W5-P-N01 / W6-S5-19): Live Chromium verification for w5p-pause-input-owner and rally-edges.
// Tests Start alone, Start+A, Start+B (fresh and pre-held, Auto-push on/off) in both Quick Race and
// a timed Rules of the Row Jumping Jacks stop, keyboard/touch Pause simultaneous with pad A/B,
// independent hostHold persistence, and multi-touch Push + steer + lost capture + Android Back.
import fs from 'node:fs';
import path from 'node:path';

const ART = process.env.W3_B06_OUT || '';
async function saveShot(t, name) {
  await t.shot(name);
  if (!ART) return;
  const dir = path.join(ART, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function installPad(t) {
  await t.page.evaluate(() => {
    window.__b06Pad = { buttons: [] };
    navigator.getGamepads = () => [{
      index: 0,
      connected: true,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({
        pressed: window.__b06Pad.buttons.includes(i),
        value: window.__b06Pad.buttons.includes(i) ? 1 : 0,
      })),
    }];
  });
}

async function setPad(t, buttons) {
  await t.page.evaluate((b) => { window.__b06Pad.buttons = b; }, buttons);
}

async function cleanupPad(t) {
  await t.page.evaluate(() => { delete window.__b06Pad; navigator.getGamepads = () => []; });
}

async function stageRowJacks(t, autoPush) {
  await t.game('newGame', {
    mode: 'row', track: 'bathhouse-row', team: 'engine-six',
    heatTeams: ['engine-six', 'lather-linen'], tasks: ['jacks', 'toss', 'yodel'],
    label: 'Semifinal', round: 'semifinal', classId: 'soak', seed: 7, paused: false,
  });
  await t.game('setState', { settings: { autoPush } });
  await t.page.evaluate((ap) => {
    const a = TR_APP.App, r = a.race, me = r.karts[r.player];
    a.save.settings.autoPush = ap;
    r.phase = 'race'; r.time = 5;
    const stop = r.row.stops[0];
    const p = a.track.point(stop.s - 0.1, 0), c = a.track.at(stop.s - 0.1);
    Object.assign(me, { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s: stop.s - 0.1, vf: 4, state: 'run' });
    __game.step(5);
  }, autoPush);
  await t.waitFrames(2);
}

export const tests = [
  {
    name: 'W3-B06 w5p-pause-input-owner: Start+A, Start+B, pre-held A/B, and keyboard/touch Pause near pad keep Pause open in Quick Race and timed Row stop',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(10000);
      await installPad(t);
      const mobile = t.viewport === 'mobile';
      try {
        // 1. Live Quick Race: test Start alone, Start+fresh A, Start+fresh B, and pre-held A+Start
        const chords = [
          { name: 'start-alone', pre: [], trig: [9], auto: false },
          { name: 'start-fresh-a', pre: [], trig: [9, 0], auto: false },
          { name: 'start-fresh-b', pre: [], trig: [9, 1], auto: true },
          { name: 'preheld-a-start', pre: [0], trig: [9, 0], auto: false },
        ];
        for (const c of chords) {
          await setPad(t, []);
          await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', laps: 1, seed: 7, paused: false });
          await t.game('act', 'skipCountdown');
          await t.page.evaluate((ap) => {
            TR_APP.App.save.settings.autoPush = ap;
            TR_APP.App.race.karts[TR_APP.App.race.player].held = 'duck';
            TR_APP.App.race.karts[TR_APP.App.race.player].heldN = 1;
          }, c.auto);
          await t.waitFrames(2);
          if (c.pre.length) {
            await setPad(t, c.pre);
            await t.waitFrames(2);
          }
          await setPad(t, c.trig);
          await t.waitFrames(4); // hold chord across multiple live frames
          const held = await t.page.evaluate(() => {
            const s = window.__game.getState(), r = TR_APP.App.race, me = r.karts[r.player];
            return {
              paused: s.paused, screen: s.screen, resumeHold: s.resumeHold,
              focusAct: document.activeElement?.dataset?.act || '',
              time: r.time, heldItem: me.held,
            };
          });
          t.log(`quick ${c.name} held`, JSON.stringify(held));
          t.equal(held.paused, true, `quick ${c.name}: stays paused`);
          t.equal(held.screen, 'pause', `quick ${c.name}: Pause screen open`);
          t.equal(held.resumeHold, 0, `quick ${c.name}: no automatic resume countdown`);
          t.equal(held.focusAct, 'resume', `quick ${c.name}: Resume focused`);
          t.equal(held.heldItem, 'duck', `quick ${c.name}: held item not fired`);
          if (c.name === 'start-fresh-a') await saveShot(t, 'w3-b06-pause-start-a');

          // Hold 3 more frames and verify race time frozen
          await t.waitFrames(3);
          const stillFrozen = await t.page.evaluate(() => TR_APP.App.race.time);
          t.equal(stillFrozen, held.time, `quick ${c.name}: race time stays frozen while chord held`);

          // Release chord -> still paused
          await setPad(t, []);
          await t.waitFrames(2);
          t.equal((await t.state()).screen, 'pause', `quick ${c.name}: remains paused on release`);

          // Independent hostHold blocks Resume until hostHold releases
          if (c.name === 'start-fresh-a') {
            await t.game('act', 'hostHold', true);
            await setPad(t, [0]);
            await t.waitFrames(2);
            const duringHost = await t.state();
            t.equal([duringHost.paused, duringHost.hostHold, duringHost.screen], [true, true, 'pause'], 'hostHold prevents pad Resume');
            await setPad(t, []);
            await t.game('act', 'hostHold', false);
            await t.waitFrames(2);
          }

          // Deliberate fresh A resumes with one 1.05s frozen countdown
          await setPad(t, [0]);
          await t.waitFrames(2);
          await setPad(t, []);
          const res = await t.state();
          t.equal(res.paused, false, `quick ${c.name}: deliberate A resumes`);
          t.equal(res.screen, null, `quick ${c.name}: Pause screen closes`);
          t.expect(res.resumeHold > 0, `quick ${c.name}: frozen resume countdown starts (${res.resumeHold})`);
        }

        // 2. Timed Rules of the Row Jumping Jacks stop: Start + fresh A must pause with task count = 0 & task timer frozen!
        await setPad(t, []);
        await stageRowJacks(t, mobile);
        await t.waitFrames(2);
        const preTask = await t.page.evaluate(() => {
          const me = TR_APP.App.race.karts[TR_APP.App.race.player];
          return { id: me.task?.id || '', n: me.task?.n ?? -1 };
        });
        t.equal(preTask.id, 'jacks', 'staged active Jumping Jacks stop');
        await setPad(t, [9, 0]); // Start + fresh A on timed Jacks stop
        await t.waitFrames(4);
        const rowPaused = await t.page.evaluate(() => {
          const s = window.__game.getState(), r = TR_APP.App.race, me = r.karts[r.player];
          return {
            paused: s.paused, screen: s.screen, resumeHold: s.resumeHold,
            focusAct: document.activeElement?.dataset?.act || '',
            taskN: me.task?.n ?? -1, taskT: me.task?.t ?? -1, time: r.time,
          };
        });
        t.log('row jacks Start+A', JSON.stringify(rowPaused));
        t.equal([rowPaused.paused, rowPaused.screen, rowPaused.resumeHold, rowPaused.focusAct], [true, 'pause', 0, 'resume'], 'Row Jacks Start+A keeps Pause open on Resume');
        t.equal(rowPaused.taskN, 0, 'Row Jacks Start+A does not count A as a Jacks tap');
        await t.waitFrames(3);
        const rowFrozen = await t.page.evaluate(() => {
          const me = TR_APP.App.race.karts[TR_APP.App.race.player];
          return { taskT: me.task?.t ?? -1, time: TR_APP.App.race.time };
        });
        t.equal([rowFrozen.taskT, rowFrozen.time], [rowPaused.taskT, rowPaused.time], 'Row Jacks task timer and race clock stay frozen');
        await saveShot(t, 'w3-b06-pause-row-jacks');

        // 3. Keyboard Escape / Touch #t-pause simultaneous with fresh pad A on the upcoming frame
        await setPad(t, []);
        await t.waitFrames(2);
        // Resume via fresh A
        await setPad(t, [0]);
        await t.waitFrames(2);
        await setPad(t, []);
        await t.page.waitForFunction(() => window.__game.getState().resumeHold === 0, null, { timeout: 5000 });
        await t.waitFrames(2);

        // Trigger keyboard/touch Pause AND set pad A in the same tick before next rAF
        await t.page.evaluate((isMob) => {
          window.__b06Pad.buttons = [0];
          if (isMob) document.getElementById('t-pause').click();
          else window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }));
        }, mobile);
        await t.waitFrames(4);
        const kbNearPad = await t.page.evaluate(() => ({
          paused: TR_APP.App.paused, screen: TR_APP.App.screens.cur, resumeHold: TR_APP.App.resumeT,
          focusAct: document.activeElement?.dataset?.act || '',
        }));
        t.log('kb/touch pause near pad A', JSON.stringify(kbNearPad));
        t.equal([kbNearPad.paused, kbNearPad.screen, kbNearPad.resumeHold, kbNearPad.focusAct], [true, 'pause', 0, 'resume'], 'keyboard/touch Pause near pad A stays open');

        // Release pad A -> fresh A resumes cleanly
        await setPad(t, []);
        await t.waitFrames(2);
        await setPad(t, [0]);
        await t.waitFrames(2);
        await setPad(t, []);
        t.equal((await t.state()).paused, false, 'fresh pad A after release resumes from keyboard/touch Pause');
      } finally {
        await cleanupPad(t);
      }
    },
  },
  {
    name: 'W3-B06 rally-edges: multi-touch two-finger Push + steer + cancel one + lost capture + Android Back leaves zero ghost input',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(10000);
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', laps: 1, seed: 7, paused: true });
      await t.game('act', 'skipCountdown');
      await t.page.evaluate(() => { TR_APP.App.save.settings.autoPush = false; });

      // Steer pointer 1 + Push pointers 2 and 3; cancel Push 2 -> Push 3 survives; lostpointercapture on steer 1 -> steer zeroes
      const mid = await t.page.evaluate(() => {
        const z = document.getElementById('touch-steer'), p = document.getElementById('t-push');
        z.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 80 }));
        z.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, pointerType: 'touch', clientX: 10 }));
        z.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 140 }));
        z.dispatchEvent(new PointerEvent('pointermove', { pointerId: 9, pointerType: 'touch', clientX: 5 }));
        p.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch' }));
        p.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, pointerType: 'touch' }));
        p.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 2, pointerType: 'touch' }));
        const afterCancelOne = { pushOn: p.classList.contains('on'), knob: z.style.getPropertyValue('--steer') };
        z.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, pointerType: 'touch' }));
        const afterLostCap = { pushOn: p.classList.contains('on'), knob: z.style.getPropertyValue('--steer') };
        return { afterCancelOne, afterLostCap };
      });
      t.equal(mid.afterCancelOne.pushOn, true, 'surviving second Push finger stays pressed after first cancels');
      t.expect(parseFloat(mid.afterCancelOne.knob) > 0.2, 'first steer pointer owns steering despite second finger');
      t.equal(mid.afterLostCap.pushOn, true, 'Push finger stays pressed after steer lostpointercapture');
      t.equal(mid.afterLostCap.knob, '0', 'steer zeroes cleanly on lostpointercapture');

      // Android Back interrupts cleanly and clears surviving Push with zero ghost input
      await t.game('backGuard', { android: true, arm: true });
      await t.page.evaluate(() => history.back());
      await t.page.waitForFunction(() => window.__game.getState().screen === 'pause', null, { timeout: 5000 });
      const afterBack = await t.page.evaluate(() => ({
        paused: TR_APP.App.paused, screen: TR_APP.App.screens.cur,
        pushOn: document.getElementById('t-push').classList.contains('on'),
        focusAct: document.activeElement?.dataset?.act || '',
      }));
      t.equal([afterBack.paused, afterBack.screen, afterBack.pushOn, afterBack.focusAct], [true, 'pause', false, 'resume'], 'Android Back pauses, focuses Resume, and clears surviving Push');
      await t.game('backGuard', { android: false });
    },
  },
];
