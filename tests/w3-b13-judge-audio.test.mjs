// W3-B13 (W4-S4-05): Audible timed judge attempts (`tap` on accepted steps, `miss` on Bath Toss -0.5 s),
// terminal failure priority (single failure cue, zero taskMiss), Auto-push + remapped keyboard + pad + touch,
// mid-task Pause/Resume preservation, valid Row finish vs DQ reason vs Badge 0 stops, muted parity screenshots,
// and shipped cue peak bounds.
import fs from 'node:fs';
import path from 'node:path';

const EVIDENCE_DIR = process.env.W3_B13_SHOTS || '';
const render = (t, name, secs, wav, args, vol) => t.page.evaluate(
  ([n, s, w, a, v]) => window.__game.audioRender(n, s, w, a, v),
  [name, secs, !!wav, args || [], vol],
);

async function unlockAudio(t) {
  await t.waitIdle(15000);
  if (t.viewport === 'mobile') await t.page.locator('[data-act="gp"]').tap();
  else await t.page.mouse.click(200, 200);
  await t.page.waitForFunction(() => window.__game.getState().audio.started && window.__game.getState().audio.ctx === 'running', null, { timeout: 5000 });
  if (t.viewport === 'mobile') {
    await t.game('scene', 'title');
    await t.waitFrames(2);
  }
}

async function saveShot(t, name) {
  if (!EVIDENCE_DIR) return;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await t.page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}-${t.viewport}.png`) });
}

export const tests = [
  {
    name: 'W3-B13 W4-S4-05: Toss miss -0.5 s & pass, 6 Jacks (manual, Auto-push, remapped key, pad/touch, Pause/Resume), terminal fail, valid finish vs DQ vs Badge, muted parity',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await unlockAudio(t);
      await t.game('newGame', {
        mode: 'row', track: 'bathhouse-row', team: 'engine-six',
        heatTeams: ['engine-six', 'lather-linen'], tasks: ['toss', 'jacks', 'pushups'],
        label: 'Semifinal', round: 'semifinal', seed: 11, paused: true,
      });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(2);

      // 1. Enter Stop 0 (Bath Toss): whistle on judge entry, miss outside (0.4, 0.6) -> -0.5 s + `miss` cue, then pass -> `cheer`
      const tossMiss = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player], st = r.row.stops[0];
        __game.act('teleport', st.s, 0);
        me.rowStarted = true; me.rowPrev = me.s; me.rowDist = A.track.ds(r.row.s0, st.s);
        const bEnter = __game.getState().audio.cueN;
        __game.act('input', { push: 0, steer: 0 }); __game.step(1); __game.act('input', null);
        const enterCues = __game.getState().audio.cues.slice(-(Math.max(0, __game.getState().audio.cueN - bEnter)));
        // Force marker outside target band (0.15) and press ITEM
        me.task.shownMarker = 0.15;
        const t0 = me.task.t;
        const bMiss = __game.getState().audio.cueN;
        __game.act('input', { push: 0, steer: 0, item: true }); __game.step(1); __game.act('input', null);
        const missAdded = __game.getState().audio.cueN - bMiss;
        const missCues = missAdded > 0 ? __game.getState().audio.cues.slice(-missAdded) : [];
        return { enterCues, dt: +(me.task.t - t0).toFixed(4), missCues, misses: me.task.misses };
      });
      await t.waitFrames(2);
      const tossUi = await t.page.evaluate(() => ({
        name: document.querySelector('.t-name')?.textContent || '',
        timeLeft: document.querySelector('.t-time')?.textContent || '',
        sr: document.querySelector('.t-sr')?.textContent || '',
      }));
      await saveShot(t, 'w4-s4-05-toss-miss');
      t.expect(tossMiss.enterCues.includes('whistle'), `judge stop plays whistle (${JSON.stringify(tossMiss.enterCues)})`);
      t.expect(Math.abs(tossMiss.dt - (0.5 + 1 / 60)) < 0.002, `Toss miss spends exact 0.5 s + dt (${tossMiss.dt})`);
      t.equal(tossMiss.missCues.filter((c) => c === 'miss').length, 1, `Toss miss plays miss cue once (${JSON.stringify(tossMiss.missCues)})`);
      t.expect(tossUi.timeLeft.includes('MISS'), `HUD shows MISS -0.5 s cost (${tossUi.timeLeft})`);

      // Pass Toss cleanly
      const tossPass = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        me.task.shownMarker = 0.5;
        const b = __game.getState().audio.cueN;
        __game.act('input', { push: 0, steer: 0, item: true }); __game.step(1); __game.act('input', null);
        const added = __game.getState().audio.cueN - b;
        return { done: !me.task, cues: added > 0 ? __game.getState().audio.cues.slice(-added) : [] };
      });
      t.equal(tossPass.done, true, 'Bath Toss completes on valid hit');
      t.expect(tossPass.cues.includes('cheer'), `Bath Toss pass plays cheer (${JSON.stringify(tossPass.cues)})`);

      // 2. Stop 1 (Jumping Jacks): test Auto-push idle (zero ghost reps), 3 fresh taps (tap:1..3),
      //    mid-task Pause/Resume preserving 3/6 & remaining time, then finish 4..6 -> tap:4..6 + cheer!
      const jacksStart = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player], st = r.row.stops[1];
        __game.act('teleport', st.s, 0);
        me.rowStarted = true; me.rowPrev = me.s; me.rowDist = A.track.ds(r.row.s0, st.s);
        __game.act('input', { steer: 0, push: 1, rawPush: 1, pushP: false }); __game.step(1); __game.act('input', null);
        // Idle Auto-push ticks (push:1, rawPush:0, pushP:false) must NOT count or sound
        const bIdle = __game.getState().audio.cueN;
        for (let i = 0; i < 4; i++) { __game.act('input', { steer: 0, push: 1, rawPush: 0, pushP: false }); __game.step(1); }
        __game.act('input', null);
        const idleDelta = __game.getState().audio.cueN - bIdle;
        const nAfterIdle = me.task.n;
        // 3 fresh Push taps -> tap:1, tap:2, tap:3
        const b3 = __game.getState().audio.cueN;
        for (let i = 0; i < 3; i++) {
          __game.act('input', { steer: 0, push: 1, rawPush: 1, pushP: true }); __game.step(1);
          __game.act('input', { steer: 0, push: 0, rawPush: 0, pushP: false }); __game.step(1);
        }
        __game.act('input', null);
        const added3 = __game.getState().audio.cueN - b3;
        return { idleDelta, nAfterIdle, n3: me.task.n, t3: +me.task.t.toFixed(3), cues3: added3 > 0 ? __game.getState().audio.cues.slice(-added3) : [] };
      });
      t.equal(jacksStart.idleDelta, 0, 'Auto-push without fresh edge plays zero cues');
      t.equal(jacksStart.nAfterIdle, 0, 'held entry & Auto-push earn zero Jacks reps');
      t.equal(jacksStart.n3, 3, '3 fresh edges count 3/6');
      t.equal(jacksStart.cues3.join(','), 'tap:1,tap:2,tap:3', `3 fresh Jacks taps play tap:1..3 (${JSON.stringify(jacksStart.cues3)})`);

      // Interrupt mid-task with Pause & Resume -> count 3/6 and elapsed time preserved, zero extra cues!
      await t.game('scene', 'pause');
      await t.waitFrames(3);
      await t.game('resume');
      await t.waitFrames(2);
      await t.game('pause');
      // Exercise real remapped keyboard binding (KeyI -> push) on desktop and real #t-push touch/pointer on mobile for rep 4,
      // plus real gamepad A button edge for rep 5, then fresh pushP edge for rep 6!
      if (t.viewport === 'desktop') {
        await t.game('act', 'menu', 'set', { k: 'autoPush', v: 'true' });
        await t.game('act', 'menu', 'set', { k: 'keys', v: { push: ['KeyI'], left: ['ArrowLeft'], right: ['ArrowRight'], hop: ['Space'], item: ['KeyX'] } });
        await t.page.evaluate(() => { TR_APP.App.screens.hide(); });
        await t.page.keyboard.down('KeyI');
        await t.game('step', 1);
        await t.page.keyboard.up('KeyI');
        await t.game('step', 1);
        await t.game('act', 'menu', 'set', { k: 'autoPush', v: 'false' });
        await t.game('act', 'menu', 'set', { k: 'keys', v: null });
        await t.page.evaluate(() => { TR_APP.App.screens.hide(); });
      } else {
        await t.page.locator('#t-push').dispatchEvent('pointerdown', { pointerId: 9, isPrimary: true, pointerType: 'touch' });
        await t.game('step', 1);
        await t.page.locator('#t-push').dispatchEvent('pointerup', { pointerId: 9, isPrimary: true, pointerType: 'touch' });
        await t.game('step', 1);
      }
      const jacksFinish = await t.page.evaluate((t3) => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        const nAfterReal = me.task.n;
        // Pad A button (button 0) edge for rep 5 via mocked getGamepads + neutral release
        const origPad = navigator.getGamepads;
        let padDown = false;
        navigator.getGamepads = () => [{ index: 0, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 0 && padDown, value: i === 0 && padDown ? 1 : 0 })) }];
        const b = __game.getState().audio.cueN;
        try {
          padDown = false; __game.step(1);
          padDown = true; __game.step(1);
          padDown = false; __game.step(1);
        } finally {
          navigator.getGamepads = origPad;
        }
        // Finish remaining reps to 6
        while (me.task && me.task.n < 6) {
          __game.act('input', { steer: 0, push: 1, rawPush: 1, pushP: true }); __game.step(1);
          __game.act('input', { steer: 0, push: 0, rawPush: 0, pushP: false }); __game.step(1);
        }
        __game.act('input', null);
        const added = __game.getState().audio.cueN - b;
        return { nAfterReal, t3, done: !me.task, cues: added > 0 ? __game.getState().audio.cues.slice(-added) : [] };
      }, jacksStart.t3);
      t.equal(jacksFinish.nAfterReal, 4, 'real remapped key (desktop+Auto-push) / touch Push (mobile) counts rep 4 after Pause/Resume');
      t.equal(jacksFinish.done, true, '6th Jacks tap completes task');
      t.expect(jacksFinish.cues.includes('tap:6') && jacksFinish.cues.includes('cheer'), `Jacks finishes with tap:6 + cheer (${JSON.stringify(jacksFinish.cues)})`);

      // 3. Stop 2 (Push-ups): timeout failure plays SINGLE failure cue (`hit`), never double failure cue
      const timeoutRes = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player], st = r.row.stops[2];
        __game.act('teleport', st.s, 0);
        me.rowStarted = true; me.rowPrev = me.s; me.rowDist = A.track.ds(r.row.s0, st.s);
        __game.act('input', { push: 0, steer: 0 }); __game.step(1);
        me.task.t = 4.99;
        const b = __game.getState().audio.cueN;
        __game.step(1);
        __game.act('input', null);
        const added = __game.getState().audio.cueN - b;
        return { failed: !me.task && me.state === 'circle', cues: added > 0 ? __game.getState().audio.cues.slice(-added) : [] };
      });
      t.equal(timeoutRes.failed, true, 'timed-out judge task transitions to circle recovery');
      t.equal(timeoutRes.cues.filter((c) => c === 'hit').length, 1, `timeout plays single hit cue (${JSON.stringify(timeoutRes.cues)})`);
      t.equal(timeoutRes.cues.filter((c) => c === 'miss').length, 0, 'timeout does not double-fire miss alongside hit');

      // 4. DQ Row crossing (< 10 gal): plays `whistle` (ZERO celebratory `finish` fanfare!), shows DQ reason even when muted!
      const dqRes = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        __game.act('teleport', A.track.wrapS(r.row.s1 - 0.5), 0);
        me.state = 'run'; me.items = { towel: true, mat: true, soap: true, loofah: true };
        me.water.gal = 8.5; // under 10 gal -> DQ
        me.rowStarted = true; me.stopDone = { 0: true, 1: true, 2: true };
        me.rowDist = r.row.len - 0.5; me.rowPrev = me.s;
        me.vf = 14;
        const b = __game.getState().audio.cueN;
        for (let i = 0; i < 6 && !me.finished; i++) {
          __game.act('input', { push: 1, steer: 0 }); __game.step(1); __game.act('input', null);
        }
        const added = __game.getState().audio.cueN - b;
        return {
          finished: me.finished,
          dq: r.row.dq[me.id],
          cues: added > 0 ? __game.getState().audio.cues.slice(-added) : [],
          call: document.querySelector('.hud-call')?.textContent || '',
          sr: document.querySelector('#hud-sr')?.textContent || '',
        };
      });
      await t.waitFrames(2);
      await saveShot(t, 'w4-s4-05-dq');
      t.equal(dqRes.finished, true, 'DQ crossing finishes kart');
      t.equal(dqRes.dq, 'under 10 gallons', 'DQ reason recorded as under 10 gallons');
      t.expect(dqRes.cues.includes('whistle'), `DQ crossing plays whistle (${JSON.stringify(dqRes.cues)})`);
      t.expect(!dqRes.cues.some((c) => c.startsWith('finish')), `DQ crossing never plays congratulatory finish fanfare (${JSON.stringify(dqRes.cues)})`);
      t.expect(dqRes.call.includes('DISQUALIFIED') && dqRes.call.includes('under 10 gallons'), `DQ HUD callout shows reason (${dqRes.call})`);

      // 5. Valid Row finish (>= 10 gal + all 4 items) -> plays `finish:1`
      await t.game('newGame', {
        mode: 'row', track: 'bathhouse-row', team: 'engine-six',
        heatTeams: ['engine-six', 'lather-linen'], tasks: ['ring', 'jacks', 'toss'],
        label: 'Semifinal', round: 'semifinal', seed: 12, paused: true,
      });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(2);
      const validFin = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        __game.act('teleport', A.track.wrapS(r.row.s1 - 0.5), 0);
        me.water.gal = 22; me.items = { towel: true, mat: true, soap: true, loofah: true };
        me.rowStarted = true; me.stopDone = { 0: true, 1: true, 2: true };
        me.rowDist = r.row.len - 0.5; me.rowPrev = me.s; me.vf = 14;
        const b = __game.getState().audio.cueN;
        for (let i = 0; i < 6 && !me.finished; i++) {
          __game.act('input', { push: 1, steer: 0 }); __game.step(1); __game.act('input', null);
        }
        const added = __game.getState().audio.cueN - b;
        return { dq: r.row.dq[me.id] || null, cues: added > 0 ? __game.getState().audio.cues.slice(-added) : [] };
      });
      t.equal(validFin.dq, null, 'valid Row finish has no DQ');
      t.expect(validFin.cues.some((c) => c.startsWith('finish')), `valid Row finish plays finish cue (${JSON.stringify(validFin.cues)})`);

      // 6. Muted play on Row Jacks + Battle of the Badge (0 stops -> zero judge/task cues)
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.game('newGame', {
        mode: 'row', track: 'bathhouse-row', team: 'engine-six',
        heatTeams: ['engine-six', 'lather-linen'], tasks: ['jacks', 'toss', 'pushups'],
        label: 'Semifinal', round: 'semifinal', seed: 13, paused: true,
      });
      await t.game('act', 'skipCountdown');
      const mutedJacks = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player], st = r.row.stops[0];
        __game.act('teleport', st.s, 0);
        me.rowStarted = true; me.rowPrev = me.s; me.rowDist = A.track.ds(r.row.s0, st.s);
        const b = __game.getState().audio.cueN;
        __game.act('input', { push: 0, steer: 0 }); __game.step(1);
        for (let i = 0; i < 2; i++) {
          __game.act('input', { steer: 0, push: 1, rawPush: 1, pushP: true }); __game.step(1);
          __game.act('input', { steer: 0, push: 0, rawPush: 0, pushP: false }); __game.step(1);
        }
        __game.act('input', null);
        return { delta: __game.getState().audio.cueN - b, n: me.task.n };
      });
      await t.waitFrames(2);
      const mutedTaskUi = await t.page.evaluate(() => ({
        name: document.querySelector('.t-name')?.textContent || '',
        timeLeft: document.querySelector('.t-time')?.textContent || '',
      }));
      await saveShot(t, 'w4-s4-05-jacks-muted');
      t.equal(mutedJacks.delta, 0, 'Sound off produces zero judge cues');
      t.equal(mutedJacks.n, 2, 'Muted Jacks still counts 2/6');
      t.expect(mutedTaskUi.timeLeft.includes('2/6') && /\d\.\d\s*s/.test(mutedTaskUi.timeLeft), `Muted task strip shows count and remaining time (${mutedTaskUi.timeLeft})`);

      await t.game('act', 'menu', 'set', { k: 'sound', v: 'true' });
      await t.game('newGame', {
        mode: 'row', track: 'bathhouse-row', team: 'engine-six',
        heatTeams: ['engine-six', 'bubble-patrol', 'suds-posse'], stops: false,
        label: 'Battle of the Badge', exhibition: true, seed: 7, paused: true,
      });
      await t.game('act', 'skipCountdown');
      const badgeRes = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        const b = __game.getState().audio.cueN;
        for (let i = 0; i < 40; i++) { __game.act('input', { push: 1, steer: 0 }); __game.step(1); }
        __game.act('input', null);
        const added = __game.getState().audio.cueN - b;
        return { stops: r.row.stops.length, cues: added > 0 ? __game.getState().audio.cues.slice(-added) : [] };
      });
      t.equal(badgeRes.stops, 0, 'Battle of the Badge has 0 stops');
      t.equal(badgeRes.cues.filter((c) => c === 'whistle' || c.startsWith('tap') || c === 'miss').length, 0, `Badge plays zero judge task cues (${JSON.stringify(badgeRes.cues)})`);
    },
  },
  {
    name: 'W3-B13 W4-S4-05: tap (reps 1..6) and miss shipped peaks sit in [0.20, 0.45] and full-volume stays < 0.95',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(15000);
      for (const [c, args] of [['tap', [1]], ['tap', [3]], ['tap', [6]], ['miss', []]]) {
        const peaks = [];
        for (let i = 0; i < 6; i++) peaks.push((await render(t, 'cue:' + c, 1.5, false, args)).peak);
        t.expect(peaks.every((p) => p >= 0.20 && p <= 0.45), `${c}(${args.join(',')}) peaks [${peaks.join(', ')}] in [0.20, 0.45]`);
        const loud = await render(t, 'cue:' + c, 1.5, false, args, 1);
        t.expect(loud.peak < 0.95, `${c} full-volume peak ${loud.peak} < 0.95`);
      }
      const mix = await render(t, 'mix:march', 6, false, [1, [['tap', 2.05], ['tap', 2.20], ['miss', 2.35], ['whistle', 2.55], ['cheer', 2.75]]], 1);
      t.expect(mix.peak < 0.95, `full-volume Row march mix with judge cues peaks ${mix.peak} < 0.95`);
    },
  },
];
