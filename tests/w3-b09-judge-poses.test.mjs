// W3-B09 (W4-S1-03 / W4-S2-08): tub-pose-judge-intent & tr_motion_judge_response
// End-to-end browser verification across desktop (keyboard + gamepad) and mobile (touch + Auto-push),
// muted + reduced motion, Pause/Resume mid-count, irregular 6th rep poses, Push-ups palm/toe grounding
// within 3 cm of the road, Yodel hold/early-release, Toss miss vs hit, and zero driving delay.
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { rowCourse, TOSS_LO, TOSS_HI } from '../src/js/sim/rules-real.js';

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

async function enterStop(t, tasks, idx = 1) {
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

const snapPose = (t) => t.page.evaluate(() => {
  const a = TR_APP.App, r = a.race, k = r.karts[r.player], v = a.views[r.player], tr = a.track, T = window.THREE;
  const mBody = v.mesh.matrix, uP = v.mat.uniforms.uParts.value, uA = v.mat.uniforms.uArm.value;
  const capH = new T.Euler().setFromRotationMatrix(uP[8], 'YXZ').x;
  const att0Lean = new T.Euler().setFromRotationMatrix(uP[11], 'YXZ').x;
  const att2Lean = new T.Euler().setFromRotationMatrix(uP[17], 'YXZ').x;
  const hipY = uP[11].elements[13];
  const pos = v.near.attributes.position.array, part = v.near.attributes.aPart.array;
  const cargo = v.near.userData.cargo || [];
  const isCargo = (idx) => cargo.some((c) => idx * 3 >= c.start && idx * 3 < c.start + c.count);
  const pt = new T.Vector3();
  let maxPalmErr = 0, maxToeErr = 0;
  for (let i = 0; i < 4; i++) {
    let minL = Infinity, minR = Infinity, minTL = Infinity, minTR = Infinity;
    const mT = uP[11 + i * 3], mL = uP[12 + i * 3], mR = uP[13 + i * 3];
    for (let idx = 0; idx < part.length; idx++) {
      if (isCargo(idx)) continue;
      const p = part[idx];
      if (p === 11 + i * 3) {
        const lx = pos[idx * 3], ly = pos[idx * 3 + 1], lz = pos[idx * 3 + 2];
        if (lz < 0.25 || ly < 0.22 || ly > 0.56) continue;
        pt.set(lx, ly, lz).applyMatrix4(mT).applyMatrix4(mBody);
        const gh = tr.heightOnly(pt.x, pt.z, k.s, 8);
        if (lx > 0.19) minL = Math.min(minL, pt.y - gh);
        if (lx < -0.19) minR = Math.min(minR, pt.y - gh);
      } else if (p === 12 + i * 3 || p === 13 + i * 3) {
        pt.set(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2]).applyMatrix4(p === 12 + i * 3 ? mL : mR).applyMatrix4(mBody);
        const gh = tr.heightOnly(pt.x, pt.z, k.s, 8);
        if (p === 12 + i * 3) minTL = Math.min(minTL, pt.y - gh);
        else minTR = Math.min(minTR, pt.y - gh);
      }
    }
    maxPalmErr = Math.max(maxPalmErr, Math.abs(minL), Math.abs(minR));
    maxToeErr = Math.max(maxToeErr, Math.abs(minTL), Math.abs(minTR));
  }
  return {
    state: k.state, vf: +k.vf.toFixed(3), steer: +k.steer.toFixed(3),
    task: k.task ? { id: k.task.id, n: k.task.n, hold: +k.task.hold.toFixed(3), t: +k.task.t.toFixed(3), misses: k.task.misses || 0 } : null,
    taskBeat: k.taskBeat ? { id: k.taskBeat.id, t: +k.taskBeat.t.toFixed(3), last: k.taskBeat.last || 0 } : null,
    hipY: +hipY.toFixed(4), capH: +capH.toFixed(4), att0Lean: +att0Lean.toFixed(4), att2Lean: +att2Lean.toFixed(4),
    arm0x: +uA[0].x.toFixed(4), soapArmX: +uA[4].x.toFixed(4),
    maxPalmErr: +maxPalmErr.toFixed(4), maxToeErr: +maxToeErr.toFixed(4),
    hudTime: document.querySelector('.hud-task .t-time')?.textContent || '',
    hudMiss: !!document.querySelector('.hud-task')?.classList.contains('miss'),
    events: k.events.map((e) => e.type),
  };
});

export const tests = [{
  name: 'W3-B09 W4-S1-03 tub-pose-judge-intent & tr_motion_judge_response: Jacks, Push-ups, Yodel, Toss across keyboard/touch/pad, Pause, and muted reduced motion',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(15000);
    const mobile = t.viewport === 'mobile';
    await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
    await t.game('act', 'menu', 'set', { k: 'autoPush', v: 'true' });

    // 1. Row Jacks with Auto-push: idle produces 0 reps, irregular taps + Pause mid-count + 6th tap pose + immediate drive yield
    await enterStop(t, ['ring', 'jacks', 'pushups'], 1);
    await t.game('step', 30);
    await t.waitFrames(2);
    const jIdle = await snapPose(t);
    t.equal(jIdle.task?.n, 0, 'Auto-push idle produces zero completed Jacks reps');
    t.expect(Math.abs(jIdle.arm0x - 0.72) < 0.02, `idle Jacks stays braced (${jIdle.arm0x})`);

    const tapPush = async () => {
      if (mobile) await touchTap(t, '#t-push');
      else await t.page.keyboard.press('ArrowUp');
      await t.game('step', 1);
      await t.waitFrames(1);
    };
    await tapPush();
    const j1 = await snapPose(t);
    t.equal(j1.task?.n, 1, '1st tap counted immediately');
    t.expect(j1.arm0x < -1.2 && j1.hipY > jIdle.hipY + 0.18, `1st tap opens immediately (arm=${j1.arm0x}, hip=${j1.hipY})`);
    await t.game('step', 18); // wait for close
    await tapPush();
    await t.game('step', 6);
    await tapPush();
    const j3 = await snapPose(t);
    t.equal(j3.task?.n, 3, '3 irregular taps counted');
    t.expect(/3\/6/.test(j3.hudTime), 'HUD meter matches 3/6: ' + j3.hudTime);

    // Pause mid-count -> count & timer survive
    if (mobile) await t.page.locator('#t-pause').click();
    else await t.page.keyboard.press('Escape');
    await t.waitFrames(3);
    const jPaused = await snapPose(t);
    t.equal(jPaused.task?.n, 3, 'Jacks count survives Pause');
    t.equal(jPaused.task?.t, j3.task?.t, 'Jacks timer frozen on Pause');
    await t.game('act', 'menu', 'resume');
    await t.page.evaluate(() => { TR_APP.App.resumeT = 0; TR_APP.App.hud.clearCall(); });
    await t.waitFrames(2);

    // Finish taps 4, 5, 6 -> 6th tap resolves immediately AND holds open-jack pose on completion tick
    await tapPush(); await t.game('step', 5);
    await tapPush(); await t.game('step', 7);
    await tapPush();
    const j6 = await snapPose(t);
    t.equal(j6.task, null, '6th Jack resolves immediately');
    t.equal(j6.state, 'run', '6th Jack enters run immediately');
    t.equal(j6.taskBeat?.id, 'jacks', '6th Jack carries completion beat');
    t.expect(j6.arm0x < -1.2 && j6.hipY > jIdle.hipY + 0.18, `6th Jack poses open on completion tick (arm=${j6.arm0x}, hip=${j6.hipY})`);
    await t.shot('w3-b09-jacks-rep6');

    // Steer on first legal tick -> tub advances & steers with zero wait on animation
    if (mobile) {
      await t.page.evaluate(() => { TR_APP.App.held = { steer: 1, push: 1, brake: false, hop: false }; });
      await t.game('step', 1);
      await t.page.evaluate(() => { TR_APP.App.held = null; });
    } else {
      await t.page.keyboard.down('ArrowRight');
      await t.game('step', 1);
      await t.page.keyboard.up('ArrowRight');
    }
    await t.waitFrames(1);
    const jDrive = await snapPose(t);
    t.equal(jDrive.taskBeat, null, 'steering immediately yields Jacks beat');
    t.expect(jDrive.vf > 0.1 && jDrive.steer > 0.1, `tub drives immediately (vf=${jDrive.vf}, steer=${jDrive.steer})`);

    // 2. Push-ups: grounded palms & toes <= 3 cm, repeat direction ignored, 6th rep poses & yields
    await enterStop(t, ['ring', 'pushups', 'yodel'], 1);
    const pu0 = await snapPose(t);
    t.expect(pu0.maxPalmErr <= 0.03 && pu0.maxToeErr <= 0.03, `Push-ups idle palms (${pu0.maxPalmErr}) & toes (${pu0.maxToeErr}) <= 3 cm`);
    const doDir = async (s) => {
      await t.page.evaluate((st) => { TR_APP.App.held = { steer: st, push: 0, brake: false, hop: false }; }, s);
      await t.game('step', 1);
      await t.page.evaluate(() => { TR_APP.App.held = null; });
      await t.waitFrames(1);
    };
    await doDir(-1);
    const pu1 = await snapPose(t);
    t.equal(pu1.task?.n, 1, 'Push-ups 1st side accepted');
    await t.game('step', 18);
    await doDir(-1); // repeat same direction!
    const puRep = await snapPose(t);
    t.equal(puRep.task?.n, 1, 'repeated Push-ups direction rejected');
    for (const s of [1, -1, 1, -1, 1]) { await doDir(s); }
    const pu6 = await snapPose(t);
    t.equal(pu6.task, null, '6th Push-up resolves immediately');
    t.equal(pu6.taskBeat?.id, 'pushups', '6th Push-up preserves grounded beat');
    t.expect(pu6.maxPalmErr <= 0.03 && pu6.maxToeErr <= 0.03, `6th Push-up palms (${pu6.maxPalmErr}) & toes (${pu6.maxToeErr}) <= 3 cm`);
    await t.shot('w3-b09-pushups-rep6');

    // 3. Yodel (muted + reduced motion) + gamepad check on desktop
    await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'true' });
    await enterStop(t, ['ring', 'yodel', 'toss'], 1);
    const y0 = await snapPose(t);
    t.equal(y0.task?.hold, 0);
    if (!mobile) {
      await t.page.evaluate(() => {
        window.__b09Pad = { rb: false };
        navigator.getGamepads = () => [{
          index: 0, connected: true, axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 5 && window.__b09Pad.rb, value: i === 5 && window.__b09Pad.rb ? 1 : 0 })),
        }];
      });
      await t.waitFrames(2);
      await t.page.evaluate(() => { window.__b09Pad.rb = true; });
      await t.waitFrames(2);
      await t.game('step', 24);
    } else {
      await t.page.evaluate(() => { TR_APP.App.held = { steer: 0, push: 0, brake: false, hop: true }; });
      await t.game('step', 24);
    }
    await t.waitFrames(1);
    const yMid = await snapPose(t);
    t.expect(yMid.task?.hold >= 0.35, `Yodel holds cleanly (${yMid.task?.hold})`);
    t.expect(yMid.arm0x < y0.arm0x - 0.3 && yMid.capH < y0.capH - 0.08, `reduced Yodel lifts monotonically (arm ${y0.arm0x}->${yMid.arm0x}, capH ${y0.capH}->${yMid.capH})`);
    // Early release -> drops back immediately
    if (!mobile) { await t.page.evaluate(() => { window.__b09Pad.rb = false; }); await t.waitFrames(2); }
    else { await t.page.evaluate(() => { TR_APP.App.held = null; }); }
    await t.game('step', 1);
    await t.waitFrames(1);
    const yRel = await snapPose(t);
    t.equal(yRel.task?.hold, 0, 'early Yodel release resets hold');
    t.expect(Math.abs(yRel.arm0x - y0.arm0x) < 0.01 && Math.abs(yRel.capH) < 0.01, 'early Yodel release drops back to ready stance');
    if (!mobile) await t.page.evaluate(() => { delete window.__b09Pad; navigator.getGamepads = () => []; });

    // 4. Bath Toss miss cannot produce success pose; hit poses release immediately
    await enterStop(t, ['ring', 'toss', 'jacks'], 1);
    await t.page.evaluate((m) => { const a = TR_APP.App, k = a.race.karts[a.race.player]; k.task.marker = m; a.hud.drawTask(k.task); }, TOSS_LO);
    if (mobile) await touchTap(t, '#t-item');
    else await t.page.keyboard.press('KeyX');
    await t.game('step', 1);
    await t.waitFrames(1);
    const tMiss = await snapPose(t);
    t.equal(tMiss.task?.misses, 1, 'Toss miss counted');
    t.equal(tMiss.taskBeat, null, 'Toss miss produces no success beat');
    t.expect(tMiss.soapArmX > 0.2 && tMiss.att2Lean < -0.08, `Toss miss recoils cleanly (arm=${tMiss.soapArmX}, lean=${tMiss.att2Lean})`);

    await t.page.evaluate((m) => { const a = TR_APP.App, k = a.race.karts[a.race.player]; k.task.marker = m; a.hud.drawTask(k.task); }, (TOSS_LO + TOSS_HI) / 2);
    if (mobile) await touchTap(t, '#t-item');
    else await t.page.keyboard.press('KeyX');
    await t.game('step', 1);
    await t.waitFrames(1);
    const tHit = await snapPose(t);
    t.equal(tHit.task, null, 'Toss hit resolves immediately');
    t.equal(tHit.taskBeat?.id, 'toss', 'Toss hit carries release beat');
    t.expect(tHit.soapArmX < -0.8, `Toss hit raises soap arm (${tHit.soapArmX})`);

    await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'false' });
  },
}];
