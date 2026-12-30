// W3-B13 (W4-S4-02): Nearest live threat warning after 0.7 s gap, presentation-time reconciliation,
// grouped-step cancel rollback, Pause/Resume hold safety, rear-view & Mirror camera basis agreement
// across HUD chevron, alert pan, and nearby rival cues, plus muted/reduced-motion parity and visual captures.
import fs from 'node:fs';
import path from 'node:path';

const EVIDENCE_DIR = process.env.W3_B13_SHOTS || '';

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
    name: 'W3-B13 W4-S4-02: two-duck 8m/24m 3-guard fixture, grouped-step cancel rollback, and Pause/Resume hold',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await unlockAudio(t);
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', laps: 3, seed: 42, paused: true });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(2);

      // 1. Live 8 m and 24 m two-duck 3-guard fixture: both alert once across >= 0.7 s gap
      const twoDuck = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, tr = A.track, me = r.karts[r.player];
        __game.act('teleport', 120, 0);
        me.state = 'run'; me.vf = 12; me.shield = 3; me.warnT = -9;
        for (const k of r.karts) if (k !== me) { k.x += 220; k.z += 220; k.vf = 0; }
        r.items.bubbles.length = 0; r.items.tickets.length = 0;
        const mkDuck = (id, backM) => {
          const s = tr.wrapS(me.s - backM), pt = tr.point(s, 0);
          return { id, type: 'duck', owner: 1, target: me.id, s, d: 0, x: pt.x, y: pt.y + 0.4, z: pt.z, v: 28, ttl: 12, t: 0.2 };
        };
        r.items.live = [mkDuck(901, 8), mkDuck(902, 24)];
        const alertLog = [];
        let blockCount = 0;
        for (let i = 0; i < 110; i++) {
          const beforeN = __game.getState().audio.cueN;
          __game.act('input', { push: 1, steer: 0 });
          __game.step(1);
          __game.act('input', null);
          const st = __game.getState().audio;
          const added = st.cueN - beforeN;
          if (added > 0) {
            for (const c of st.cues.slice(-added)) {
              if (c.startsWith('alert')) alertLog.push({ step: i, t: +r.time.toFixed(3), cue: c, live: r.items.live.map((o) => o.id) });
              if (c.startsWith('block')) blockCount++;
            }
          }
        }
        return { alertLog, blockCount, shield: me.shield };
      });
      t.equal(twoDuck.alertLog.length, 2, `two-duck fixture alerts twice (${JSON.stringify(twoDuck.alertLog)})`);
      t.expect(twoDuck.alertLog[1].t - twoDuck.alertLog[0].t >= 0.699, `gap >= 0.7 s (${twoDuck.alertLog[1].t - twoDuck.alertLog[0].t})`);
      t.equal(twoDuck.blockCount, 2, 'two Loofah guards block both ducks with block cue');
      t.equal(twoDuck.shield, 1, '1 of 3 Loofah guard layers remains');

      // 2. Grouped multi-step frame: threat A selected on step 1, canceled on step 2 before display ->
      //    threat A stays silent and surviving threat B on the opposite side is promoted cleanly at draw!
      await t.waitFrames(2);
      const grouped = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        __game.act('teleport', 120, 0);
        me.state = 'run'; me.vf = 0; me.warnT = -9;
        const dir = A.camBearing || { fx: Math.sin(me.yaw), fz: Math.cos(me.yaw) };
        const rx = -dir.fz, rz = dir.fx;
        // Threat 911: closer (10 m right); Threat 912: further (15 m left)
        r.items.live = [
          { id: 911, type: 'soap', owner: 1, x: me.x + rx * 10, y: me.y + 0.3, z: me.z + rz * 10, vx: -rx * 18, vz: -rz * 18, s: me.s, bounces: 0, ttl: 6, t: 0.2 },
          { id: 912, type: 'soap', owner: 2, x: me.x - rx * 15, y: me.y + 0.3, z: me.z - rz * 15, vx: rx * 18, vz: rz * 18, s: me.s, bounces: 0, ttl: 6, t: 0.2 },
        ];
        const before = __game.getState().audio.cueN;
        A._inFrame = true;
        try {
          __game.step(1); // selects 911 into _pendingAlerts
          // Cancel 911 before draw!
          const o = r.items.live.find((x) => x.id === 911);
          if (o) o.dead = true;
          __game.step(1); // removes 911 from S.live while 912 stays alive (warnT still held by 911 until presentation rollback)
        } finally {
          A._inFrame = false;
        }
        const pendingBeforeDraw = A._pendingAlerts.length;
        const deltaBeforeDraw = __game.getState().audio.cueN - before;
        return { pendingBeforeDraw, deltaBeforeDraw, before };
      });
      t.equal(grouped.deltaBeforeDraw, 0, 'alert waits for post-camera presentation');
      t.equal(grouped.pendingBeforeDraw, 1, 'one queued alert pending before draw');

      // Advance 2 frames so drawRace reconciles pending alerts against live threats
      await t.waitFrames(2);
      const afterGrouped = await t.page.evaluate((before) => {
        const st = __game.getState();
        const added = st.audio.cueN - before;
        return { added, cues: added > 0 ? st.audio.cues.slice(-added) : [], warn: st.race.warn };
      }, grouped.before);
      t.equal(afterGrouped.added, 1, `surviving threat 912 promoted once at presentation (${JSON.stringify(afterGrouped)})`);
      t.equal(afterGrouped.warn.id, 912, 'HUD tracks surviving threat 912');
      t.equal(afterGrouped.warn.edge, 'left', 'HUD edge is left for surviving threat 912');
      const gm = afterGrouped.cues[0].match(/^alert@(-?[\d.]+)\*/);
      t.expect(!!gm && Number(gm[1]) < -0.4, `promoted alert pans left to match HUD (${afterGrouped.cues[0]})`);

      // 3. Cancel ALL queued threats before draw -> ZERO alert sounds!
      const cancelAll = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        me.warnT = -9;
        const dir = A.camBearing || { fx: Math.sin(me.yaw), fz: Math.cos(me.yaw) };
        const rx = -dir.fz, rz = dir.fx;
        r.items.live = [
          { id: 920, type: 'soap', owner: 1, x: me.x + rx * 10, y: me.y + 0.3, z: me.z + rz * 10, vx: -rx * 18, vz: -rz * 18, s: me.s, bounces: 0, ttl: 6, t: 0.2 },
        ];
        const before = __game.getState().audio.cueN;
        A._inFrame = true;
        try {
          __game.step(1);
          r.items.live.length = 0;
        } finally {
          A._inFrame = false;
        }
        return before;
      });
      await t.waitFrames(2);
      const afterCancelAll = (await t.state()).audio.cueN - cancelAll;
      t.equal(afterCancelAll, 0, 'canceled lone threat stays completely silent at presentation');

      // 4. Pause/Resume hold: already-sounded threat never replays on resume
      const holdCheck = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        me.warnT = -9;
        const dir = A.camBearing || { fx: Math.sin(me.yaw), fz: Math.cos(me.yaw) };
        const rx = -dir.fz, rz = dir.fx;
        r.items.live = [
          { id: 930, type: 'soap', owner: 1, x: me.x + rx * 18, y: me.y + 0.3, z: me.z + rz * 18, vx: -rx * 6, vz: -rz * 6, s: me.s, bounces: 0, ttl: 10, t: 0.2 },
        ];
        __game.step(1);
        return __game.getState().audio.cueN;
      });
      await t.game('scene', 'pause');
      await t.waitFrames(3);
      await t.game('resume');
      await t.waitFrames(3);
      const afterResume = (await t.state()).audio.cueN;
      t.equal(afterResume, holdCheck, 'already-sounded threat does not replay after Pause/Resume');
    },
  },
  {
    name: 'W3-B13 W4-S4-02: rear view, damped return, Mirror, rival pan parity, urgent caption protection, reduced motion & muted captures',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await unlockAudio(t);
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', laps: 3, seed: 42, paused: true });
      await t.game('act', 'skipCountdown');
      let clk = 1000;
      const tickClock = async (ms, frames = 2) => {
        clk += ms;
        await t.game('act', 'clock', clk);
        await t.waitFrames(frames);
      };
      await t.game('act', 'clock', clk);
      await t.waitFrames(2);

      // Helper: place lateral threat + rival at 10 m to kart-right (-fz, +fx of kart forward),
      // advance damped camera via KeyC + clock, and verify HUD edge, alert pan, and rival pan agree!
      const probeView = async (lookBack, mirror, shotName) => {
        await t.page.evaluate((mir) => {
          const A = TR_APP.App, r = A.race, me = r.karts[r.player];
          A.mirror = mir; A.hud.setMirror(mir);
          __game.act('teleport', 120, 0);
          me.state = 'run'; me.vf = 12; me.warnT = -9;
          for (const k of r.karts) if (k !== me) { k.x += 220; k.z += 220; k.vf = 0; }
          const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;
          const rival = r.karts.find((k) => k !== me);
          rival.x = me.x + rx * 10; rival.y = me.y; rival.z = me.z + rz * 10; rival.out = false;
          r.items.live = [
            { id: 940 + (mir ? 1 : 0), type: 'soap', owner: rival.id, x: me.x + rx * 10, y: me.y + 0.3, z: me.z + rz * 10, vx: -rx * 18, vz: -rz * 18, s: me.s, bounces: 0, ttl: 8, t: 0.2 },
          ];
        }, mirror);
        if (lookBack) await t.page.keyboard.down('KeyC');
        else await t.page.keyboard.up('KeyC');
        // Step damped camera clock cleanly to settle (or reverse)
        for (let i = 0; i < 4; i++) await tickClock(180, 1);
        await t.waitFrames(1);
        // Trigger both alert and rival event inside a frame so both project against the updated camera bearing
        const before = await t.page.evaluate(() => {
          const A = TR_APP.App, r = A.race, me = r.karts[r.player];
          const rival = r.karts.find((k) => k !== me);
          me.warnT = -9;
          const o = r.items.live[0];
          if (o) o.warned = false;
          const beforeN = __game.getState().audio.cueN;
          A._inFrame = true;
          try {
            __game.step(1);
            A._pendingRivals.push({ k: rival, e: { type: 'use', item: 'soap', action: 'drop' }, t: r.time });
          } finally {
            A._inFrame = false;
          }
          return beforeN;
        });
        await tickClock(20, 2);
        if (shotName) await saveShot(t, shotName);
        return t.page.evaluate((beforeN) => {
          const st = __game.getState();
          const added = st.audio.cueN - beforeN;
          const cues = added > 0 ? st.audio.cues.slice(-added) : [];
          const alertCue = cues.find((c) => c.startsWith('alert@')) || '';
          const rivalCue = cues.find((c) => c.startsWith('soap@')) || '';
          const panOf = (s) => { const m = s.match(/@(-?[\d.]+)\*/); return m ? Number(m[1]) : null; };
          const w = document.querySelector('.hud-warn');
          return {
            edge: st.race.warn.edge,
            hudPan: st.race.warn.pan,
            alertPan: panOf(alertCue),
            rivalPan: panOf(rivalCue),
            alertCue,
            rivalCue,
            warnHidden: w?.hidden,
            still: w?.classList.contains('still'),
          };
        }, before);
      };

      const fwd = await probeView(false, false, 'w4-s4-02-forward');
      t.equal(fwd.edge, 'right', `forward HUD edge right (${JSON.stringify(fwd)})`);
      t.expect(fwd.alertPan > 0.45 && fwd.rivalPan > 0.45, `forward alert (${fwd.alertPan}) & rival (${fwd.rivalPan}) pan right`);
      t.expect(Math.abs(fwd.alertPan - fwd.rivalPan) <= 0.08, `forward alert & rival pan agree (${fwd.alertPan} vs ${fwd.rivalPan})`);

      const rear = await probeView(true, false, 'w4-s4-02-rear');
      t.equal(rear.edge, 'left', `rear view HUD edge flips left (${JSON.stringify(rear)})`);
      t.expect(rear.alertPan < -0.45 && rear.rivalPan < -0.45, `rear view alert (${rear.alertPan}) & rival (${rear.rivalPan}) both flip left`);
      t.expect(Math.abs(rear.alertPan - rear.rivalPan) <= 0.08, `rear alert & rival pan agree (${rear.alertPan} vs ${rear.rivalPan})`);

      const fwdMir = await probeView(false, true, 'w4-s4-02-mirror');
      t.equal(fwdMir.edge, 'left', `Mirror forward HUD edge flips left (${JSON.stringify(fwdMir)})`);
      t.expect(fwdMir.alertPan < -0.45 && fwdMir.rivalPan < -0.45, `Mirror forward alert (${fwdMir.alertPan}) & rival (${fwdMir.rivalPan}) pan left`);

      const rearMir = await probeView(true, true, '');
      t.equal(rearMir.edge, 'right', `Mirror rear view flips once back to right (${JSON.stringify(rearMir)})`);
      t.expect(rearMir.alertPan > 0.45 && rearMir.rivalPan > 0.45, `Mirror rear alert (${rearMir.alertPan}) & rival (${rearMir.rivalPan}) pan right`);

      await t.page.keyboard.up('KeyC');
      // Sound off + Reduced motion: zero audio cues, directional HUD warning stays visible with still styling,
      // and urgent auto-retrieval caption is not clobbered by incoming live announcements
      await t.page.evaluate(() => {
        const A = TR_APP.App;
        A.mirror = false; A.hud.setMirror(false);
      });
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'true' });
      await t.page.evaluate(() => { TR_APP.App.screens.hide(); });
      for (let i = 0; i < 4; i++) await tickClock(180, 1);
      const muted = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        __game.act('teleport', 120, 0);
        me.state = 'run'; me.vf = 12; me.warnT = -9; me.hitImmune = 0; me.shield = 0; me.bubbleT = 0;
        for (const k of r.karts) if (k !== me) { k.x += 220; k.z += 220; k.vf = 0; }
        const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;
        // Apply a real hit (retrieval caption) alongside an incoming threat
        __game.act('hit', 3);
        r.items.live = [
          { id: 960, type: 'soap', owner: 1, x: me.x + rx * 10, y: me.y + 0.3, z: me.z + rz * 10, vx: -rx * 18, vz: -rz * 18, s: me.s, bounces: 0, ttl: 8, t: 0.2 },
        ];
        const before = __game.getState().audio.cueN;
        __game.step(1);
        return before;
      });
      await tickClock(20, 2);
      const mutedOut = await t.page.evaluate((before) => {
        const st = __game.getState();
        const w = document.querySelector('.hud-warn');
        return {
          delta: st.audio.cueN - before,
          edge: st.race.warn.edge,
          still: w?.classList.contains('still'),
          call: document.querySelector('.hud-call')?.textContent || '',
          sr: document.querySelector('#hud-sr')?.textContent || '',
        };
      }, muted);
      await t.game('act', 'clock', null);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'true' });
      await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'false' });
      t.equal(mutedOut.delta, 0, 'Sound off produces zero alert cues');
      t.equal(mutedOut.edge, 'right', 'Muted + reduced motion still preserves directional warning edge');
      t.equal(mutedOut.still, true, 'Reduced motion applies steady .still class to warning');
      t.expect(mutedOut.call.includes('retrieving'), `Urgent retrieval callout stays readable alongside threat (${mutedOut.call})`);
      t.expect(!mutedOut.sr.toLowerCase().includes('incoming'), `Incoming threat does not overwrite urgent retrieval SR caption (${mutedOut.sr})`);
    },
  },
];
