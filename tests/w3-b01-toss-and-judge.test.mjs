// W3-B01 (W4-S2-04 / W6-S3-17): tr_motion_toss_phase & s3-judge-feedback
// Exercises Bath Toss at 60 Hz & slow grouped frames (muted + rotated) including karts3d poses
// and interruptible completion beat, plus all 5 judge tasks across controller, remapped keys,
// touch, muted reduced motion, mid-task Pause/Resume, Push-ups next required side, unambiguous
// open (0.4, 0.6) band, terminal miss priority, and zero blocked road corridor.
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { rowCourse, TOSS_LO, TOSS_HI, TOSS_MISS, TASK_LIMIT } from '../src/js/sim/rules-real.js';

const track = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8')));
const STOPS = rowCourse(track).stops;

async function touchTap(t, sel) {
  const cdp = await t.page.context().newCDPSession(t.page);
  const b = await t.page.locator(sel).boundingBox();
  const pt = { id: 1, x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

async function enterStop(t, tasks, idx = 0) {
  await t.game('newGame', {
    mode: 'row', track: 'bathhouse-row', team: 'engine-six',
    heatTeams: ['engine-six', 'lather-linen'], label: 'Semifinal',
    tasks, seed: 7, paused: true,
  });
  await t.game('act', 'skipCountdown');
  if (idx > 0) {
    await t.page.evaluate((n) => {
      const r = TR_APP.App.race, k = r.karts[r.player];
      for (let j = 0; j < n; j++) k.stopDone[j] = true;
    }, idx);
  }
  await t.game('act', 'teleport', STOPS[idx], 0);
  await t.game('step', 1);
  await t.waitFrames(2);
}

const snapJudge = (t) => t.page.evaluate(() => {
  const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player];
  const taskEl = document.querySelector('.hud-task');
  const tr = taskEl?.getBoundingClientRect();
  const arm2 = v?.mat?.uniforms?.uArm?.value?.[4];
  // Sample left/right end caps on t-meter canvas to verify Push-ups directional highlight
  const mc = document.querySelector('.hud-task .t-meter');
  let capL = null, capR = null;
  if (mc) {
    const g = mc.getContext('2d');
    capL = [...g.getImageData(6, Math.floor(mc.height / 2), 1, 1).data];
    capR = [...g.getImageData(mc.width - 7, Math.floor(mc.height / 2), 1, 1).data];
  }
  return {
    state: k.state, air: k.air, gal: +k.water.gal.toFixed(3),
    taskBeat: k.taskBeat ? { id: k.taskBeat.id, t: +k.taskBeat.t.toFixed(3) } : null,
    task: k.task ? { id: k.task.id, t: +k.task.t.toFixed(3), phase: +k.task.phase.toFixed(4), n: k.task.n, last: k.task.last, waitSteer: k.task.waitSteer, hold: +k.task.hold.toFixed(3), marker: +k.task.marker.toFixed(4), shownMarker: k.task.shownMarker == null ? null : +k.task.shownMarker.toFixed(4), misses: k.task.misses || 0, missFx: +(k.task.missFx || 0).toFixed(3) } : null,
    soapArm: arm2 ? [+arm2.x.toFixed(3), +arm2.y.toFixed(3), +arm2.z.toFixed(3)] : null,
    hud: {
      show: !!taskEl?.classList.contains('show'),
      miss: !!taskEl?.classList.contains('miss'),
      name: document.querySelector('.hud-task .t-name')?.textContent || '',
      how: document.querySelector('.hud-task .t-how')?.textContent || '',
      time: document.querySelector('.hud-task .t-time')?.textContent || '',
      sr: document.querySelector('.hud-task .t-sr')?.textContent || '',
      topPct: tr ? +(tr.top / innerHeight * 100).toFixed(1) : 0,
      botPct: tr ? +(tr.bottom / innerHeight * 100).toFixed(1) : 0,
      capL, capR,
    },
    events: k.events.map((e) => ({ ...e })),
  };
});

export const tests = [
  {
    name: 'W3-B01 W4-S2-04 tr_motion_toss_phase: 60Hz & slow grouped frames, muted + rotated, unpenalized phase, karts3d poses, and interruptible completion beat',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      const mobile = t.viewport === 'mobile';
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'false' });
      if (!mobile) await t.game('act', 'menu', 'set', { k: 'keys', v: { push: ['ArrowUp'], item: ['KeyE'], left: ['KeyQ'], right: ['KeyD'] } });

      // 1. Bath Toss anticipation + far-edge miss (grouped 3-step slow frame) + phase continuity + distinct miss recoil
      await enterStop(t, ['ring', 'toss', 'pushups'], 1);
      await t.page.evaluate(() => {
        const a = TR_APP.App, k = a.race.karts[a.race.player];
        k.task.marker = 0.15; a.hud.drawTask(k.task);
      });
      await t.waitFrames(2);
      const lowSnap = await snapJudge(t);
      await t.page.evaluate(() => {
        const a = TR_APP.App, k = a.race.karts[a.race.player];
        k.task.marker = 0.85; a.hud.drawTask(k.task);
      });
      await t.waitFrames(2);
      const highSnap = await snapJudge(t);
      t.expect(Math.abs(highSnap.soapArm[1] - lowSnap.soapArm[1]) > 0.35, `karts3d soap arm tracks marker (${lowSnap.soapArm[1]} vs ${highSnap.soapArm[1]})`);

      // Miss on exact boundary TOSS_LO (0.4) across slow 3-step frame
      await t.page.evaluate((m) => {
        const a = TR_APP.App, k = a.race.karts[a.race.player];
        k.task.marker = m; a.hud.drawTask(k.task);
      }, TOSS_LO);
      const beforeMiss = await snapJudge(t);
      if (mobile) await touchTap(t, '#t-item');
      else await t.page.keyboard.press('KeyE');
      await t.game('step', 3); // grouped 3-step slow frame (~20 Hz)
      await t.waitFrames(2);
      const afterMiss = await snapJudge(t);
      t.expect(!!afterMiss.task, 'exact 0.4 boundary misses');
      t.equal(afterMiss.task.misses, 1, '1 miss counted');
      t.expect(Math.abs((afterMiss.task.phase - beforeMiss.task.phase) - 3 / 60) < 0.004, 'phase trajectory unpenalized on miss');
      t.expect(Math.abs((afterMiss.task.t - beforeMiss.task.t) - (3 / 60 + TOSS_MISS)) < 0.01, 'miss spends 0.5 s from deadline once');
      t.equal(afterMiss.hud.miss, true, 'HUD shows miss state');
      t.expect(/MISS -0\.5 s/.test(afterMiss.hud.time), 'HUD shows miss + remaining seconds: ' + afterMiss.hud.time);
      t.expect(afterMiss.soapArm[0] > 0.2, `karts3d shows distinct miss recoil (rx=${afterMiss.soapArm[0]})`);
      await t.shot('w3-b01-toss-miss');

      // Rotate viewport mid-task (mobile landscape / desktop square) -> verify HUD & state survive, then score on last visible inside sample!
      const origVp = t.page.viewportSize();
      await t.page.setViewportSize(mobile ? { width: 568, height: 320 } : { width: 1024, height: 768 });
      await t.waitFrames(2);
      await t.page.evaluate((m) => {
        const a = TR_APP.App, k = a.race.karts[a.race.player];
        k.task.marker = m; a.hud.drawTask(k.task);
      }, TOSS_HI - 0.005);
      await t.waitFrames(1);
      if (mobile) await touchTap(t, '#t-item');
      else await t.page.keyboard.press('KeyE');
      await t.game('step', 1);
      await t.waitFrames(1);
      const afterPass = await snapJudge(t);
      t.equal(afterPass.task, null, 'last visible inside sample resolves Toss once');
      t.equal(afterPass.state, 'run', 'returns immediately to run');
      t.equal(afterPass.taskBeat?.id, 'toss', 'completion beat carries past task removal');
      t.expect(afterPass.soapArm[0] < -0.5, `completion beat holds soap follow-through (rx=${afterPass.soapArm[0]})`);

      // Interrupt completion beat immediately with Hop -> zero input delay!
      if (mobile) {
        const cdp = await t.page.context().newCDPSession(t.page);
        const b = await t.page.locator('#t-hop').boundingBox();
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 2, x: b.x + b.width / 2, y: b.y + b.height / 2 }] });
        await t.game('step', 1);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
      } else {
        await t.page.keyboard.down('Space');
        await t.game('step', 1);
        await t.page.keyboard.up('Space');
      }
      await t.waitFrames(1);
      const afterHop = await snapJudge(t);
      t.equal(afterHop.air, true, 'Hop launches immediately with zero delay');
      t.equal(afterHop.taskBeat, null, 'Hop interrupts completion beat cleanly');
      t.equal(afterHop.soapArm[0], 0, 'carry arm returns immediately to 0 after interrupt');
      await t.page.setViewportSize(origVp);
      if (!mobile) await t.game('act', 'menu', 'set', { k: 'keys', v: null });
    },
  },
  {
    name: 'W3-B01 W6-S3-17 s3-judge-feedback: all 5 judges, Push-ups next side (remapped keys + pad + muted reduced motion), Pause/Resume, terminal miss, and clear road corridor',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      const mobile = t.viewport === 'mobile';
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'true' });
      if (mobile) await t.page.setViewportSize({ width: 320, height: 568 });
      if (!mobile) await t.game('act', 'menu', 'set', { k: 'keys', v: { left: ['KeyQ'], right: ['KeyE'], push: ['KeyG'], hop: ['Space'], item: ['KeyX'] } });

      // 1. Push-ups: verify active remapped binding, next required side (text + sr + canvas cap luminance), Pause/Resume mid-task, and clear road corridor!
      await enterStop(t, ['ring', 'pushups', 'yodel'], 1);
      const pu0 = await snapJudge(t);
      t.equal(pu0.task?.id, 'pushups');
      if (!mobile) t.expect(/\bQ\b/.test(pu0.hud.how) && /\bE\b/.test(pu0.hud.how), 'Push-ups prompt shows remapped Q / E: ' + pu0.hud.how);
      if (mobile) t.expect(pu0.hud.botPct <= 30, `mobile portrait judge card clears 28-68% road corridor (bot=${pu0.hud.botPct}%)`);

      // Press Left (KeyQ / steer -1) -> next required side becomes RIGHT (KeyE / ▶)
      if (mobile) {
        await t.page.evaluate(() => { TR_APP.App.held = { steer: -1, push: 0, brake: false, hop: false }; });
        await t.game('step', 2);
        await t.page.evaluate(() => { TR_APP.App.held = null; });
      } else {
        await t.page.keyboard.down('KeyQ');
        await t.game('step', 2);
        await t.page.keyboard.up('KeyQ');
      }
      await t.waitFrames(2);
      const pu1 = await snapJudge(t);
      t.equal(pu1.task?.n, 1, 'Push-ups step 1 accepted');
      t.expect(/1\/6 · Next .*▶/.test(pu1.hud.time), 'HUD shows next required RIGHT side: ' + pu1.hud.time);
      if (!mobile) t.expect(/Next E ▶/.test(pu1.hud.time), 'HUD uses remapped right key E: ' + pu1.hud.time);
      t.equal(pu1.hud.sr, '1 of 6, next right', 'live status announces next right');
      // Canvas cap luminance: right cap lit (#FFF6C8 -> R>240) and left cap dim (R<60)
      t.expect(pu1.hud.capR[0] > 230 && pu1.hud.capL[0] < 80, `canvas cap highlights right (L=${pu1.hud.capL}, R=${pu1.hud.capR})`);
      await t.shot('w3-b01-pushups-next-side');

      // Pause & Resume mid-Push-ups -> preserves count, timer, and next required side
      if (mobile) await t.page.locator('#t-pause').click();
      else await t.page.keyboard.press('Escape');
      await t.waitFrames(3);
      const puPaused = await snapJudge(t);
      t.equal(puPaused.task?.n, 1, 'count frozen across Pause');
      t.equal(puPaused.task?.t, pu1.task?.t, 'timer frozen across Pause');
      await t.game('act', 'menu', 'resume');
      await t.page.evaluate(() => { TR_APP.App.resumeT = 0; TR_APP.App.hud.clearCall(); });
      await t.waitFrames(2);

      // Press Right (KeyE / steer +1) -> next required side flips to LEFT (◀ Q)
      if (mobile) {
        await t.page.evaluate(() => { TR_APP.App.held = { steer: 1, push: 0, brake: false, hop: false }; });
        await t.game('step', 2);
        await t.page.evaluate(() => { TR_APP.App.held = null; });
      } else {
        await t.page.keyboard.down('KeyE');
        await t.game('step', 2);
        await t.page.keyboard.up('KeyE');
      }
      await t.waitFrames(2);
      const pu2 = await snapJudge(t);
      t.equal(pu2.task?.n, 2, 'Push-ups step 2 accepted');
      t.expect(/2\/6 · Next ◀/.test(pu2.hud.time), 'HUD flips to next required LEFT side: ' + pu2.hud.time);
      if (!mobile) t.expect(/Next ◀ Q/.test(pu2.hud.time), 'HUD uses remapped left key Q: ' + pu2.hud.time);
      t.equal(pu2.hud.sr, '2 of 6, next left', 'live status announces next left');
      t.expect(pu2.hud.capL[0] > 230 && pu2.hud.capR[0] < 80, `canvas cap flips to left (L=${pu2.hud.capL}, R=${pu2.hud.capR})`);

      // 2. Controller prompt agreement across Jacks & Yodel & Ring
      await t.page.evaluate(() => {
        window.__jPad = { a: false, rb: false };
        navigator.getGamepads = () => [{
          index: 0, connected: true, axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: (i === 0 && window.__jPad.a) || (i === 5 && window.__jPad.rb), value: (i === 0 && window.__jPad.a) || (i === 5 && window.__jPad.rb) ? 1 : 0 })),
        }];
      });
      await t.waitFrames(2);
      await t.page.evaluate(() => { window.__jPad.a = true; });
      await t.waitFrames(2);
      await t.page.evaluate(() => { window.__jPad.a = false; });
      await t.waitFrames(2);

      // Ring (auto)
      await enterStop(t, ['ring', 'jacks', 'yodel'], 0);
      const ringS = await snapJudge(t);
      t.expect(/Auto/i.test(ringS.hud.how), 'Ring prompt shows automatic progress');

      // Jacks (controller binding A / RT)
      await enterStop(t, ['ring', 'jacks', 'yodel'], 1);
      const jacksS = await snapJudge(t);
      t.expect(/A \/ RT/.test(jacksS.hud.how), 'Jacks prompt shows active controller A / RT: ' + jacksS.hud.how);

      // Yodel (controller binding RB)
      await enterStop(t, ['ring', 'jacks', 'yodel'], 2);
      const yodelS = await snapJudge(t);
      t.expect(/RB/.test(yodelS.hud.how), 'Yodel prompt shows active controller RB: ' + yodelS.hud.how);
      await t.page.evaluate(() => { window.__jPad.rb = true; });
      await t.waitFrames(2);
      await t.game('step', 30);
      await t.waitFrames(2);
      const yodelMid = await snapJudge(t);
      t.expect(yodelMid.task.hold >= 0.45 && /0\.[56]\/1\.3 s/.test(yodelMid.hud.time), 'Yodel hold readout agrees with sim: ' + yodelMid.hud.time);
      await t.page.evaluate(() => { delete window.__jPad; navigator.getGamepads = () => []; });

      // 3. Terminal Bath Toss miss supersedes ordinary miss with single loss (3 gal + 1 item)
      await enterStop(t, ['ring', 'toss', 'jacks'], 1);
      const gal0 = (await snapJudge(t)).gal;
      await t.page.evaluate((lim) => {
        const a = TR_APP.App, k = a.race.karts[a.race.player];
        k.task.t = lim - 0.15; k.task.marker = 0.1; a.hud.drawTask(k.task);
      }, TASK_LIMIT.timing);
      if (mobile) await touchTap(t, '#t-item');
      else await t.page.keyboard.press('KeyX');
      await t.game('step', 1);
      const term = await snapJudge(t);
      t.equal(term.task, null, 'terminal miss closes Toss');
      t.equal(term.events.filter((e) => e.type === 'taskMiss').length, 0, 'terminal miss emits zero taskMiss');
      t.equal(term.events.filter((e) => e.type === 'taskFail').length, 1, 'terminal miss emits single taskFail');
      t.expect(Math.abs((gal0 - term.gal) - 3) < 0.05, 'single 3 gal loss on terminal miss');

      if (!mobile) await t.game('act', 'menu', 'set', { k: 'keys', v: null });
    },
  },
];
