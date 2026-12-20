import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { rowCourse, BADGE_TEAMS, TOSS_LO, TOSS_HI, TOSS_MISS, TASK_LIMIT } from '../src/js/sim/rules-real.js';
import { WHIM_BOOST_T } from '../src/js/sim/race.js';

const track = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8')));
const STOPS = rowCourse(track).stops;

const prefs = async (t, k, v) => {
  await t.game('act', 'menu', 'set', { k, v: String(v) });
  await t.waitFrames(1);
};

async function touchTap(t, sel) {
  const cdp = await t.page.context().newCDPSession(t.page);
  const b = await t.page.locator(sel).boundingBox();
  const pt = { id: 1, x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

async function touchHold(t, sel) {
  const cdp = await t.page.context().newCDPSession(t.page);
  const b = await t.page.locator(sel).boundingBox();
  const pt = { id: 1, x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
  return async () => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  };
}

const inspectTask = (t) => t.page.evaluate(() => {
  const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
  const attY = v?.mat?.uniforms?.uParts?.value?.[11]?.elements?.[13] ?? null;
  const capArm = v?.mat?.uniforms?.uParts?.value?.[9]?.elements?.[6] ?? null;
  const taskEl = document.querySelector('.hud-task');
  const pauseEl = document.querySelector('#t-pause');
  const itemBtn = document.querySelector('#t-item');
  const tr = taskEl?.getBoundingClientRect();
  const pr = pauseEl && getComputedStyle(pauseEl).display !== 'none' ? pauseEl.getBoundingClientRect() : null;
  const overlapPause = !!(tr && pr && tr.width > 0 && pr.width > 0 && tr.left < pr.right && tr.right > pr.left && tr.top < pr.bottom && tr.bottom > pr.top);
  return {
    phase: r.phase, time: +r.time.toFixed(3), state: k.state, vf: +k.vf.toFixed(3),
    gal: +k.water.gal.toFixed(3), items: { ...k.items }, dropped: k.dropped, fumbleWhy: k.fumbleWhy || '',
    stopDone: { ...k.stopDone },
    task: k.task ? { id: k.task.id, j: k.task.j, t: +k.task.t.toFixed(3), phase: +k.task.phase.toFixed(3), n: k.task.n, hold: +k.task.hold.toFixed(3), marker: +k.task.marker.toFixed(4), shownMarker: k.task.shownMarker == null ? null : +k.task.shownMarker.toFixed(4), misses: k.task.misses || 0, actT: +(k.task.actT ?? 99).toFixed(3) } : null,
    lastInput: k.lastInput ? { push: k.lastInput.push, rawPush: k.lastInput.rawPush, pushP: k.lastInput.pushP, brake: k.lastInput.brake } : null,
    circleA: +(v?.circleA ?? 0).toFixed(3),
    attY: attY == null ? null : +attY.toFixed(4),
    capArm: capArm == null ? null : +capArm.toFixed(4),
    hud: {
      show: !!taskEl?.classList.contains('show'),
      miss: !!taskEl?.classList.contains('miss'),
      name: document.querySelector('.hud-task .t-name')?.textContent || '',
      how: document.querySelector('.hud-task .t-how')?.textContent || '',
      time: document.querySelector('.hud-task .t-time')?.textContent || '',
      sr: document.querySelector('.hud-task .t-sr')?.textContent || '',
      call: document.querySelector('.hud-call')?.textContent || '',
      itemDisabled: !!itemBtn?.disabled,
      overlapPause,
    },
    paused: a.paused, resumeT: +a.resumeT.toFixed(3),
    events: k.events.map((e) => ({ ...e })),
  };
});

async function enterStop(t, tasks, stopIdx, opts = {}) {
  await t.game('newGame', {
    mode: 'row', track: 'bathhouse-row', team: 'engine-six',
    heatTeams: ['engine-six', 'lather-linen'], label: opts.label || 'Semifinal',
    tasks, seed: opts.seed ?? 7, paused: true,
  });
  await t.game('act', 'skipCountdown');
  if (stopIdx > 0) {
    await t.page.evaluate((idx) => {
      const r = TR_APP.App.race, k = r.karts[r.player];
      for (let j = 0; j < idx; j++) k.stopDone[j] = true;
    }, stopIdx);
  }
  await t.game('act', 'teleport', STOPS[stopIdx], 0);
}

export const tests = [
  {
    name: 'B07 Jacks: raw Push edges across Auto-push ON/OFF, mirrored touch, rebound keyboard, gamepad A/RT, sub-tick taps, Brake cycling, Pause/Back interruption, and poses',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      const mobile = t.viewport === 'mobile';
      await prefs(t, 'sound', false);
      await prefs(t, 'reducedMotion', false);
      if (mobile) {
        await t.page.setViewportSize({ width: 320, height: 568 });
        await t.game('backGuard', { android: true });
      }

      // 1. Verify Auto-push waits for SCRUB! during READY/SET and engages at SCRUB!
      await prefs(t, 'autoPush', true);
      await t.game('newGame', {
        mode: 'row', track: 'bathhouse-row', team: 'engine-six',
        heatTeams: ['engine-six', 'lather-linen'], label: 'Semifinal', tasks: ['ring', 'toss', 'jacks'], seed: 7, paused: true,
      });
      await t.game('step', 100);
      let st = await inspectTask(t);
      t.equal(st.phase, 'countdown', 'still in countdown during READY/SET');
      t.equal(st.vf, 0, 'zero thrust during READY/SET with Auto-push ON');
      await t.game('act', 'skipCountdown');
      await t.game('step', 15);
      st = await inspectTask(t);
      t.expect(st.phase === 'race' && st.vf > 1, 'Auto-push engages after SCRUB! (vf=' + st.vf + ')');

      // 2. Test Jumping Jacks across Auto-push ON & OFF (and mirrored lefty on mobile; rebound KeyG + gamepad A/RT on desktop)
      const variants = mobile
        ? [{ auto: true, lefty: false }, { auto: true, lefty: true }, { auto: false, lefty: false }]
        : [{ auto: true, dev: 'keyboard' }, { auto: false, dev: 'keyboard' }, { auto: true, dev: 'gamepad' }];

      for (const v of variants) {
        await prefs(t, 'autoPush', v.auto);
        if (mobile) await prefs(t, 'lefty', v.lefty);
        if (!mobile && v.dev === 'keyboard') {
          await t.game('act', 'menu', 'set', { k: 'keys', v: { push: ['KeyG'], item: ['KeyE'] } });
        }

        await enterStop(t, ['ring', 'toss', 'jacks'], 2);

        // Hold Push INTO entry (verify entry + sustained hold give ZERO taps and crew stays at rest!)
        let releaseHold = null;
        let padState = null;
        if (mobile) {
          releaseHold = await touchHold(t, '#t-push');
        } else if (v.dev === 'keyboard') {
          await t.page.keyboard.down('KeyG');
        } else {
          // Install mock gamepad in page and hold A through entry
          await t.page.evaluate(() => {
            window.__b07Pad = { a: false, rt: 0 };
            navigator.getGamepads = () => [{
              index: 0, connected: true, axes: [0, 0, 0, 0],
              buttons: Array.from({ length: 16 }, (_, i) => ({
                pressed: (i === 0 && window.__b07Pad.a) || (i === 7 && window.__b07Pad.rt > 0.5),
                value: i === 0 ? (window.__b07Pad.a ? 1 : 0) : i === 7 ? window.__b07Pad.rt : 0,
              })),
            }];
          });
          await t.waitFrames(2); // neutral arming poll
          await t.page.evaluate(() => { window.__b07Pad.a = true; });
          await t.waitFrames(2);
          padState = true;
        }

        // Step 1: entry while holding Push -> n must be 0
        await t.game('step', 1);
        await t.waitFrames(2);
        const atEntry = await inspectTask(t);
        t.equal(atEntry.task?.id, 'jacks', 'entered Jumping Jacks');
        t.equal(atEntry.task?.n, 0, 'held Push into entry counts 0');
        t.equal(atEntry.hud.overlapPause, false, 'judge card clears Pause button');
        if (!mobile && v.dev === 'keyboard') t.expect(/\bG\b/.test(atEntry.hud.how), 'HUD shows rebound Push key G: ' + atEntry.hud.how);
        if (!mobile && v.dev === 'gamepad') t.expect(/A \/ RT/.test(atEntry.hud.how), 'HUD shows gamepad A / RT: ' + atEntry.hud.how);
        if (mobile) t.expect(/PUSH/.test(atEntry.hud.how), 'mobile HUD shows PUSH: ' + atEntry.hud.how);

        // Hold 20 more ticks -> still n=0 and crew height stays at rest (no idle jumping!)
        const restY = atEntry.attY;
        await t.game('step', 20);
        await t.waitFrames(2);
        const afterHold = await inspectTask(t);
        t.equal(afterHold.task?.n, 0, 'sustained hold gives 0');
        t.expect(Math.abs(afterHold.attY - restY) < 0.01, `idle/held pose stays still (${restY} vs ${afterHold.attY})`);

        // Release held Push
        if (releaseHold) { await releaseHold(); releaseHold = null; }
        else if (!mobile && v.dev === 'keyboard') await t.page.keyboard.up('KeyG');
        else if (padState) { await t.page.evaluate(() => { window.__b07Pad.a = false; }); await t.waitFrames(2); }

        // Cycle Brake 5 times (with Auto-push ON, toggles propulsion 1->0->1!) -> must add 0
        for (let b = 0; b < 5; b++) {
          if (mobile) {
            const rel = await touchHold(t, '#t-brake');
            await t.game('step', 2);
            await rel();
            await t.game('step', 2);
          } else {
            await t.page.keyboard.down('ArrowDown');
            await t.game('step', 2);
            await t.page.keyboard.up('ArrowDown');
            await t.game('step', 2);
          }
        }
        const afterBrake = await inspectTask(t);
        t.equal(afterBrake.task?.n, 0, 'Brake cycling gives 0 (auto=' + v.auto + ')');
        if (v.auto && (!mobile ? v.dev === 'keyboard' : !v.lefty)) await t.shot('jacks-entry');

        // Helper for one fresh deliberate press (including sub-tick tap down+up before step!)
        const pressOnce = async (idx) => {
          if (mobile) {
            await touchTap(t, '#t-push');
          } else if (v.dev === 'keyboard') {
            await t.page.keyboard.down('KeyG');
            if (idx === 2) await t.page.keyboard.up('KeyG'); // sub-tick tap: down+up between steps!
          } else {
            // Alternate A and RT > 0.5 on gamepad
            const useRt = idx % 2 === 0;
            await t.page.evaluate((rt) => { if (rt) window.__b07Pad.rt = 0.85; else window.__b07Pad.a = true; }, useRt);
            await t.waitFrames(2);
          }
          await t.game('step', 1);
          if (!mobile && v.dev === 'keyboard' && idx !== 2) await t.page.keyboard.up('KeyG');
          if (!mobile && v.dev === 'gamepad') {
            await t.page.evaluate(() => { window.__b07Pad.a = false; window.__b07Pad.rt = 0; });
            await t.waitFrames(2);
          }
          await t.waitFrames(2);
        };

        // Deliver 3 fresh presses (tap 2 is sub-tick!) -> verify count + immediate pose extreme on tap 1
        for (let tap = 1; tap <= 3; tap++) {
          await pressOnce(tap);
          const s = await inspectTask(t);
          t.equal(s.task?.n, tap, `tap ${tap} advances n`);
          t.expect(s.hud.time.startsWith(`${tap}/6`), `HUD count ${tap}/6: ${s.hud.time}`);
          t.equal(s.hud.sr, `${tap} of 6`, `live status announces ${tap} of 6`);
          if (tap === 1) t.expect(s.attY > restY + 0.15, `tap 1 triggers immediate jumping-jack pose (${restY} -> ${s.attY})`);
        }
        if (v.auto && (!mobile ? v.dev === 'keyboard' : !v.lefty)) await t.shot('jacks-tap3');

        // Pause mid-task at 3 presses (and test Android Back on mobile lefty), hold Push during pause, release, Resume -> time & count freeze!
        const beforePause = await inspectTask(t);
        if (mobile && v.lefty) {
          // Trigger real Android Back guard interruption while holding Push
          await t.game('backGuard', { android: true, arm: true });
          const rel = await touchHold(t, '#t-push');
          await t.page.goBack();
          await rel();
        } else if (mobile) {
          await t.page.locator('#t-pause').click();
        } else {
          if (v.dev === 'keyboard') await t.page.keyboard.down('KeyG');
          await t.page.keyboard.press('Escape');
          if (v.dev === 'keyboard') await t.page.keyboard.up('KeyG');
        }
        await t.waitFrames(4);
        const whilePaused = await inspectTask(t);
        t.equal(whilePaused.paused, true, 'race paused mid-task');
        t.equal(whilePaused.task?.n, 3, 'count preserved while paused');
        t.equal(whilePaused.task?.t, beforePause.task?.t, 'timer frozen while paused');
        t.equal(whilePaused.attY, beforePause.attY, 'pose frozen while paused');

        // Resume and clear resume countdown -> verify zero phantom presses
        await t.game('act', 'menu', 'resume');
        await t.waitFrames(2);
        await t.page.evaluate(() => { TR_APP.App.resumeT = 0; TR_APP.App.hud.clearCall(); });
        await t.game('step', 2);
        await t.waitFrames(2);
        const afterResume = await inspectTask(t);
        t.equal(afterResume.task?.n, 3, 'resume injects zero presses');

        // Deliver presses 4, 5, and (on first variant) also verify Pause/Back interruption at 5 presses before 6th!
        await pressOnce(4);
        await pressOnce(5);
        if (v.auto && (!mobile ? v.dev === 'keyboard' : !v.lefty)) {
          const atFive = await inspectTask(t);
          t.equal(atFive.task?.n, 5, 'reached 5/6 before second pause');
          if (mobile) {
            await t.game('backGuard', { android: true, arm: true });
            const rel5 = await touchHold(t, '#t-push');
            await t.page.goBack();
            await rel5();
          } else {
            await t.page.keyboard.down('KeyG');
            await t.page.keyboard.press('Escape');
            await t.page.keyboard.up('KeyG');
          }
          await t.waitFrames(2);
          const p5 = await inspectTask(t);
          t.equal(p5.paused, true, 'paused at 5 presses');
          t.equal(p5.task?.n, 5, '5 presses held across pause');
          t.equal(p5.task?.t, atFive.task?.t, 'timer held at 5 presses');
          await t.game('act', 'menu', 'resume');
          await t.page.evaluate(() => { TR_APP.App.resumeT = 0; TR_APP.App.hud.clearCall(); });
          await t.game('step', 1);
          t.equal((await inspectTask(t)).task?.n, 5, 'resume at 5 injects zero presses');
        }
        await pressOnce(6);
        const done = await inspectTask(t);
        t.equal(done.task, null, '6th press clears Jacks');
        t.equal(done.state, 'run', 'control restored to run');
        t.equal(done.stopDone[2], true, 'stop 2 resolved');
        t.equal(Object.values(done.items).every(Boolean), true, 'zero lost items');
        if (v.auto) {
          await t.game('step', 15);
          const rolling = await inspectTask(t);
          t.expect(rolling.vf > 1, 'Auto-push resumes forward travel after Jacks (vf=' + rolling.vf + ')');
        }
        if (padState) {
          await t.page.evaluate(() => { delete window.__b07Pad; navigator.getGamepads = () => []; });
        }
      }

      // Restore default bindings & mobile backGuard
      if (!mobile) {
        await t.game('act', 'menu', 'set', { k: 'keys', v: null });
      } else {
        await prefs(t, 'lefty', false);
        await t.game('backGuard', { android: false });
      }
    },
  },
  {
    name: 'B07 Timeout recovery (muted + reduced motion): Pause at 5 taps then expiry charges 3 gal once, explains fumble, returns gear and qualifies',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      const mobile = t.viewport === 'mobile';
      await prefs(t, 'sound', false);
      await prefs(t, 'reducedMotion', true);
      await prefs(t, 'autoPush', true);

      await enterStop(t, ['ring', 'toss', 'jacks'], 2);
      await t.game('step', 1); // enter Jacks
      await t.waitFrames(2);
      const galStart = (await inspectTask(t)).gal;

      // Deliver 5 fresh taps, pause, resume, then do NOT send the 6th tap -> let timer expire!
      for (let i = 1; i <= 5; i++) {
        if (mobile) await touchTap(t, '#t-push');
        else { await t.page.keyboard.down('ArrowUp'); await t.page.keyboard.up('ArrowUp'); }
        await t.game('step', 1);
      }
      await t.waitFrames(2);
      t.equal((await inspectTask(t)).task?.n, 5, 'at 5/6 before pause');
      if (mobile) await t.page.locator('#t-pause').click();
      else await t.page.keyboard.press('Escape');
      await t.waitFrames(3);
      await t.game('act', 'menu', 'resume');
      await t.page.evaluate(() => { TR_APP.App.resumeT = 0; TR_APP.App.hud.clearCall(); });

      // Step tick-by-tick inside page until timeout (zero missed events, fast under software WebGL)
      const { failCount, fumbleCount } = await t.page.evaluate(() => {
        const r = TR_APP.App.race, k = r.karts[r.player];
        let failCount = 0, fumbleCount = 0;
        for (let i = 0; i < 320; i++) {
          window.__game.step(1);
          failCount += k.events.filter((e) => e.type === 'taskFail').length;
          fumbleCount += k.events.filter((e) => e.type === 'fumble').length;
          if (!k.task) break;
        }
        return { failCount, fumbleCount };
      });
      await t.waitFrames(2);
      const failed = await inspectTask(t);
      t.equal(failCount, 1, 'exactly one taskFail');
      t.equal(fumbleCount, 1, 'exactly one fumble');
      t.expect(Math.abs((galStart - failed.gal) - 3) < 0.05, `3 gal charged once (${galStart} -> ${failed.gal})`);
      t.equal(failed.state, 'circle', 'entered fumble circle');
      t.equal(failed.stopDone[2], true, 'failed stop stays resolved');
      t.expect(/Time up! -3 gal/i.test(failed.hud.call), 'explained timeout fumble callout: ' + failed.hud.call);
      await t.shot('timeout-fumble');

      // Step through 1.4 s circle recovery -> item returns, callout clears, control resumes
      await t.game('step', 90);
      await t.waitFrames(2);
      const recovered = await inspectTask(t);
      t.equal(recovered.state, 'run', 'returned to run after circle');
      t.equal(Object.values(recovered.items).every(Boolean), true, 'dropped item returned');
      t.equal(recovered.hud.call, '', 'fumble callout cleared on recovery');

      // Finish the straight -> qualifies!
      await t.stepUntil((s) => s.race.phase === 'done', { max: 2400, chunk: 30, label: 'finish after timeout' });
      const res = (await t.state()).race.results.find((x) => x.human);
      t.expect(res && res.eligible && !res.dq, 'player qualifies after timeout recovery: ' + JSON.stringify(res));
    },
  },
  {
    name: 'B07 Bath Toss: open (0.4, 0.6) band, last presented shownMarker across grouped steps, -0.5 s miss without phase jump, expiry priority',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      const mobile = t.viewport === 'mobile';
      await prefs(t, 'sound', false);
      await prefs(t, 'reducedMotion', true);
      if (!mobile) {
        await t.game('act', 'menu', 'set', { k: 'keys', v: { push: ['ArrowUp'], item: ['KeyE'] } });
      }

      // 1. Edge misses (0.4 and 0.6) deduct 0.5 s without phase jump; interior (0.405, 0.595) scores across grouped steps
      for (const edge of [TOSS_LO, TOSS_HI]) {
        await enterStop(t, ['ring', 'toss', 'jacks'], 1);
        await t.game('step', 1); // enter Toss
        await t.waitFrames(2);
        const init = await inspectTask(t);
        t.equal(init.task?.id, 'toss', 'entered Toss');
        t.equal(init.hud.time, '6.0 s', 'Toss shows 6.0 s deadline');
        t.equal(init.hud.itemDisabled, false, '#t-item enabled during Toss');
        t.expect(init.hud.how.includes(`-${TOSS_MISS} s miss`), 'prompt displays -0.5 s miss penalty: ' + init.hud.how);
        if (!mobile) t.expect(/\bE\b/.test(init.hud.how), 'desktop Toss prompt displays rebound Item key E: ' + init.hud.how);

        // Force presented marker to exact edge and redraw HUD so shownMarker === edge
        await t.page.evaluate((m) => {
          const a = TR_APP.App, k = a.race.karts[a.race.player];
          k.task.marker = m;
          a.hud.drawTask(k.task);
        }, edge);
        const before = await inspectTask(t);
        t.equal(before.task.shownMarker, edge, 'shownMarker recorded from rendered frame');

        // Tap Item and run 3 grouped steps!
        if (mobile) await touchTap(t, '#t-item');
        else await t.page.keyboard.press('KeyE');
        await t.game('step', 3);
        await t.waitFrames(2);
        const afterMiss = await inspectTask(t);
        t.expect(!!afterMiss.task, `exact edge ${edge} misses (open band)`);
        t.equal(afterMiss.task.misses, 1, 'miss counted');
        t.expect(Math.abs((afterMiss.task.t - before.task.t) - (3 / 60 + TOSS_MISS)) < 0.01, 'miss deducts 0.5 s from timer');
        t.expect(Math.abs((afterMiss.task.phase - before.task.phase) - 3 / 60) < 0.005, 'phase does NOT jump on miss');
        t.equal(afterMiss.hud.miss, true, 'HUD shows miss visual state');
        t.expect(/MISS -0\.5 s/.test(afterMiss.hud.time), 'HUD time displays MISS -0.5 s: ' + afterMiss.hud.time);
        t.expect(/Miss 1, minus 0\.5 s/.test(afterMiss.hud.sr), 'live status announces miss: ' + afterMiss.hud.sr);
        if (edge === TOSS_LO) await t.shot('toss-miss');

        // Now set presented marker just inside the band and tap across 3 grouped steps -> scores!
        const inside = edge === TOSS_LO ? TOSS_LO + 0.005 : TOSS_HI - 0.005;
        await t.page.evaluate((m) => {
          const a = TR_APP.App, k = a.race.karts[a.race.player];
          k.task.marker = m;
          a.hud.drawTask(k.task);
        }, inside);
        if (mobile) await touchTap(t, '#t-item');
        else await t.page.keyboard.press('KeyE');
        await t.game('step', 3);
        await t.waitFrames(2);
        const passed = await inspectTask(t);
        t.equal(passed.task, null, `interior ${inside} resolves Toss`);
        t.equal(passed.hud.itemDisabled, true, '#t-item disables again after Toss');
      }

      // 2. Simultaneous miss at near-expiry prioritizes terminal failure once (3 gal + 1 item, recovery completes)
      await enterStop(t, ['ring', 'toss', 'jacks'], 1);
      await t.game('step', 1);
      await t.waitFrames(2);
      const galBefore = (await inspectTask(t)).gal;
      await t.page.evaluate((lim) => {
        const a = TR_APP.App, k = a.race.karts[a.race.player];
        k.task.t = lim - 0.2;
        k.task.marker = 0.15;
        a.hud.drawTask(k.task);
      }, TASK_LIMIT.timing);
      if (mobile) await touchTap(t, '#t-item');
      else await t.page.keyboard.press('KeyE');
      await t.game('step', 1);
      const exp = await inspectTask(t);
      t.equal(exp.task, null, 'expiry resolves stop');
      t.equal(exp.events.filter((e) => e.type === 'taskMiss').length, 0, 'no taskMiss on terminal failure');
      t.equal(exp.events.filter((e) => e.type === 'taskFail').length, 1, 'one taskFail');
      t.expect(Math.abs((galBefore - exp.gal) - 3) < 0.05, '3 gal charged once on Toss expiry');
      t.equal(exp.state, 'circle');
      await t.game('step', 90);
      t.equal((await inspectTask(t)).state, 'run', 'Toss expiry recovery releases stop');

      if (!mobile) {
        await t.game('act', 'menu', 'set', { k: 'keys', v: null });
      }
    },
  },
  {
    name: 'B07 All five judge tasks (Ring auto circuit, Push-ups alt, Yodel hold), Badge zero stops, and named Semifinal Whim',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      const mobile = t.viewport === 'mobile';
      await prefs(t, 'sound', false);
      await prefs(t, 'reducedMotion', true);

      // 1. Ring Around the Tub: visibly automatic, no input needed, completes full 2*PI circuit at exit
      await enterStop(t, ['ring', 'pushups', 'yodel'], 0);
      await t.game('step', 1);
      await t.waitFrames(2);
      const ringStart = await inspectTask(t);
      t.equal(ringStart.task?.id, 'ring');
      t.expect(/Auto/i.test(ringStart.hud.how), 'Ring explains automatic progress: ' + ringStart.hud.how);
      await t.shot('ring-auto');
      await t.game('step', 94);
      await t.waitFrames(2);
      const ringEnd = await inspectTask(t);
      t.expect(ringEnd.circleA > 6.1 && ringEnd.circleA <= Math.PI * 2 + 0.01, 'Ring completes one circuit at exit (' + ringEnd.circleA + ')');
      await t.game('step', 3);
      t.equal((await inspectTask(t)).state, 'run', 'Ring completes automatically');

      // 2. Push-ups: held Left into entry gives 0; 6 alternations pass within 5 s
      await enterStop(t, ['ring', 'pushups', 'yodel'], 1);
      await t.page.keyboard.down('ArrowLeft');
      await t.game('step', 1); // enter holding Left
      await t.waitFrames(2);
      const puEntry = await inspectTask(t);
      t.expect(puEntry.hud.time.endsWith('5.0 s'), 'Push-ups shows 5.0 s deadline: ' + puEntry.hud.time);
      await t.game('step', 12);
      t.equal((await inspectTask(t)).task?.n, 0, 'held Left across Push-ups entry gives 0');
      await t.page.keyboard.up('ArrowLeft');
      await t.game('step', 1);
      for (let i = 0; i < 6; i++) {
        const key = i % 2 === 0 ? 'ArrowLeft' : 'ArrowRight';
        await t.page.keyboard.down(key);
        await t.game('step', 2);
        await t.page.keyboard.up(key);
      }
      t.equal((await inspectTask(t)).task, null, '6 alternating inputs clear Push-ups');

      // 3. Yodel: held Hop across entry gives 0 until released; fresh 1.3 s hold lifts captain arms and passes
      await enterStop(t, ['ring', 'pushups', 'yodel'], 2);
      const relHop = mobile ? await touchHold(t, '#t-hop') : (await t.page.keyboard.down('Space'), async () => t.page.keyboard.up('Space'));
      await t.game('step', 1); // enter holding Hop
      await t.game('step', 20);
      await t.waitFrames(2);
      const yHeld = await inspectTask(t);
      t.equal(yHeld.task?.hold, 0, 'held Hop across Yodel entry gives 0');
      await relHop();
      await t.game('step', 2);
      const relHop2 = mobile ? await touchHold(t, '#t-hop') : (await t.page.keyboard.down('Space'), async () => t.page.keyboard.up('Space'));
      await t.game('step', 30);
      await t.waitFrames(2);
      const yMid = await inspectTask(t);
      t.expect(yMid.task && yMid.task.hold >= 0.45, 'fresh Hop hold fills Yodel (' + yMid.task?.hold + ')');
      t.expect(Math.abs(yMid.capArm - yHeld.capArm) > 0.1, `Yodel hold lifts captain arm (${yHeld.capArm} -> ${yMid.capArm})`);
      t.equal(yMid.hud.sr, 'Holding', 'live status reports Holding');
      await t.shot('yodel-hold');
      await t.game('step', 55);
      await relHop2();
      t.equal((await inspectTask(t)).task, null, '1.3 s continuous hold clears Yodel');

      // 4. Battle of the Badge: zero stops, zero task prompt, Item disabled
      await t.game('newGame', {
        mode: 'row', track: 'bathhouse-row', team: 'engine-six',
        heatTeams: BADGE_TEAMS, stops: false, exhibition: true, label: 'Battle of the Badge', seed: 7, paused: true,
      });
      await t.game('act', 'skipCountdown');
      for (const s of STOPS) {
        await t.game('act', 'teleport', s, 0);
        await t.game('step', 5);
        await t.waitFrames(1);
        const b = await inspectTask(t);
        t.equal(b.task, null, 'Badge has no task at stop ' + s);
        t.equal(b.hud.show, false, 'Badge has no stop prompt');
        t.equal(b.hud.itemDisabled, true, 'Badge keeps Item disabled');
      }

      // 5. Named Semifinal Judges' Whim (<= 0.55 s) displays JUDGES’ HEAD START!
      await t.game('newGame', {
        mode: 'row', track: 'bathhouse-row', team: 'engine-six',
        heatTeams: ['engine-six', 'lather-linen'], label: 'Semifinal', tasks: ['ring', 'toss', 'jacks'], seed: 7, paused: true,
      });
      await t.page.evaluate(() => { const r = TR_APP.App.race; r.karts[r.player].whim = true; });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(2);
      const whim = await t.page.evaluate(() => {
        const r = TR_APP.App.race, k = r.karts[r.player];
        return { kind: k.boostKind, boostT: +k.boostT.toFixed(3), call: document.querySelector('.hud-call')?.textContent || '' };
      });
      t.equal(whim.kind, 'whim', 'whim boost applied');
      t.expect(whim.boostT <= WHIM_BOOST_T + 0.001, 'whim capped at 0.55 s (' + whim.boostT + ')');
      t.expect(/JUDGES.*HEAD START/i.test(whim.call), 'named whim callout: ' + whim.call);
    },
  },
];
