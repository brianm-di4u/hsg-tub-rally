// W3-B08 (W5-S4-04 / motion-settled-once):
// Live desktop + mobile verification OUTSIDE test mode (window.__TEST__ = false) that:
//  - Quick, GP, Rules of the Row, Time Trial, and Water Fight settle and open immediately
//    (zero 1200ms/1500ms/300ms production setTimeout holds),
//  - Results panel & controls stay fixed while 3D podium runs beside them with zero per-frame
//    layout reads, immediate resize/rotation & hostHold refit,
//  - Unqualified outcomes (Water Fight eliminated OUT at rank 2, Row DQ) emit zero victory
//    banner, zero confetti, and zero podium,
//  - Departing immediately cancels ceremony, podium, and active/scheduled record/finish audio,
//  - Reduced Motion shows static settled podium & personal-row edge with zero podium confetti.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_ROOT = process.env.W3_B08_SHOT_DIR || '';
async function saveShot(t, name) {
  await t.shot(name, { wait: false });
  if (!SHOT_ROOT) return;
  const dir = path.join(SHOT_ROOT, 'settled-ceremony', t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function bootLive(t) {
  await t.waitIdle(12000);
  await t.page.evaluate(() => localStorage.clear());
  await t.reload();
  await t.waitIdle(12000);
  // Real click unlocks WebAudio; then turn __TEST__ off so production settlement runs live.
  await t.page.locator('[data-act="settings"]').click();
  await t.page.waitForFunction(() => document.body.dataset.screen === 'settings', null, { timeout: 5000 });
  await t.page.locator('[data-act="back"]').click();
  await t.page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 5000 });
  await t.page.evaluate(() => { window.__TEST__ = false; });
}

export const tests = [
  {
    name: 'w3-b08 W5-S4-04 part 1: Quick Race immediate settle beside podium (zero per-frame reads, rotation + hostHold refit, departure cancel) & Time Trial record audio cancel',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page, mobile = t.viewport === 'mobile';
      await bootLive(t);

      // 1. Quick Race winner outside test mode -> immediate settled Results beside 3D podium
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', mode: 'quick', laps: 1, seed: 41, paused: true });
      await page.evaluate(() => { window.__TEST__ = false; });
      const quickTiming = await page.evaluate(async () => {
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player], p = a.track.point(0.1, 0);
        r.phase = 'race'; r.time = 58.5;
        Object.assign(k, { x: p.x, y: p.y, z: p.z, s: a.track.length - 0.02, lap: 1, lapMax: 1, cpNext: a.track.cps.length, vf: 12 });
        for (const o of r.karts) if (o !== k) { o.finished = true; o.finishT = 60 + o.id * 0.2; r.finishOrder.push(o.id); }
        window.__game.step(5);
        // Right when App.settling finishes persistSave(), Results MUST already be open (0 ms extra delay, zero 1500ms/300ms setTimeout!).
        const tAfterSave0 = performance.now();
        await a.settling;
        const postSaveMs = performance.now() - tAfterSave0;
        const screenImmediate = document.body.dataset.screen || null;
        const panel = document.querySelector('.panel.results');
        const btn = document.querySelector('.panel.results [data-act="restart"]');
        const meCell = document.querySelector('.results .rtable tr.me td:first-child');
        const meAnimName = meCell ? getComputedStyle(meCell).animationName : '';
        const meShadow0 = meCell ? getComputedStyle(meCell).boxShadow : '';
        a.testPaused = false;
        await new Promise(requestAnimationFrame);
        if (meCell) await Promise.all(meCell.getAnimations().map((anim) => anim.finished.catch(() => {})));
        await new Promise(requestAnimationFrame);
        const meShadowSettled = meCell ? getComputedStyle(meCell).boxShadow : '';
        return {
          phase: r.phase,
          screen: screenImmediate,
          postSaveMs,
          podiumAttr: document.body.dataset.podium || null,
          banner: panel?.querySelector('canvas')?.dataset?.pixel || null,
          panelTransform: panel ? getComputedStyle(panel).transform : null,
          meAnimName,
          meShadow0,
          meShadowSettled,
          reads0: window.TR_FINALE.state().podium?.rectReads ?? -1,
        };
      });
      t.log('quick-settle ' + JSON.stringify({ postSaveMs: +quickTiming.postSaveMs.toFixed(1), banner: quickTiming.banner, reads0: quickTiming.reads0, meAnimName: quickTiming.meAnimName, meShadowSettled: quickTiming.meShadowSettled }));
      t.equal(quickTiming.phase, 'done', 'Quick Race finished');
      t.equal(quickTiming.screen, 'results', 'Quick Race opened Results synchronously inside App.settling outside test mode (zero 1500ms/300ms hold)');
      t.equal(quickTiming.podiumAttr, '1', '3D podium active beside Results');
      t.equal(quickTiming.banner, 'WINNER!', 'winner gets WINNER! banner');
      t.equal(quickTiming.panelTransform, 'none', 'Results panel does not translate or scale');
      t.equal(quickTiming.meAnimName, 'me-edge', 'Full Motion personal row plays short me-edge accent');
      t.expect(quickTiming.meShadow0.includes('inset') && quickTiming.meShadowSettled.includes('242, 165, 65'), 'personal row carries settled gold edge accent: ' + quickTiming.meShadowSettled);
      await saveShot(t, 'quick-results-podium');

      // Steady frames: zero per-frame layout reads + fixed panel & button rect
      const steady = await page.evaluate(async () => {
        const before = window.TR_FINALE.state().podium.rectReads;
        const p0 = document.querySelector('.panel.results').getBoundingClientRect();
        const b0 = document.querySelector('.panel.results [data-act="restart"]').getBoundingClientRect();
        for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame);
        const after = window.TR_FINALE.state().podium.rectReads;
        const p1 = document.querySelector('.panel.results').getBoundingClientRect();
        const b1 = document.querySelector('.panel.results [data-act="restart"]').getBoundingClientRect();
        return {
          before, after,
          panelFixed: Math.abs(p0.left - p1.left) < 0.5 && Math.abs(p0.top - p1.top) < 0.5 && Math.abs(p0.width - p1.width) < 0.5,
          btnFixed: Math.abs(b0.left - b1.left) < 0.5 && Math.abs(b0.top - b1.top) < 0.5,
        };
      });
      t.equal(steady.after, steady.before, `zero per-frame getBoundingClientRect() reads across 12 steady podium frames (${steady.before} -> ${steady.after})`);
      t.equal(steady.panelFixed, true, 'Results panel rect stays fixed across podium frames');
      t.equal(steady.btnFixed, true, 'Results action button hit box stays fixed across podium frames');

      // Viewport rotation / resize refits podium immediately & keeps all 3 tubs clear of panel
      const prevReads = steady.after;
      await page.setViewportSize(mobile ? { width: 844, height: 390 } : { width: 900, height: 760 });
      await t.waitFrames(3);
      const rotated = await page.evaluate(() => {
        const A = window.TR_APP.App, cam = A.renderer.camera;
        const g = A.renderer.scene.children.find((o) => o.name === 'podium');
        const pr = document.querySelector('.panel.results').getBoundingClientRect();
        cam.updateMatrixWorld(); cam.updateProjectionMatrix();
        const V = cam.position.constructor, pts = [];
        for (const m of g.children) {
          if (!m.isMesh || m.userData.caster !== true) continue;
          const mt = m.matrix.elements, v = new V(mt[12], mt[13] + 1.4, mt[14]).project(cam);
          pts.push({ x: (v.x * 0.5 + 0.5) * innerWidth, y: (0.5 - v.y * 0.5) * innerHeight });
        }
        const wide = innerWidth > innerHeight;
        const allClear = pts.length === 3 && pts.every((p) => p.x >= 0 && p.x <= innerWidth && p.y >= 0 && p.y <= innerHeight && (wide ? p.x > pr.right - 20 : p.y < pr.top + 20));
        return { reads: window.TR_FINALE.state().podium.rectReads, pts, allClear, wide, pr: { r: Math.round(pr.right), t: Math.round(pr.top) } };
      });
      t.log('rotated-podium ' + JSON.stringify({ reads: rotated.reads, allClear: rotated.allClear, wide: rotated.wide, pr: rotated.pr }));
      t.expect(rotated.reads > prevReads, 'viewport rotation/resize immediately refits cached panel rect');
      t.equal(rotated.allClear, true, 'all 3 podium tubs project inside viewport clear of panel after rotation');
      await saveShot(t, 'quick-results-rotated');
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 });
      await t.waitFrames(2);

      // HostHold freezes podium clock and refits cleanly on release
      const hostCheck = await page.evaluate(async () => {
        const t0 = window.TR_FINALE.state().podium.t;
        const r0 = window.TR_FINALE.state().podium.rectReads;
        window.TR_APP.App.hostHold = true;
        const tHeld0 = window.TR_FINALE.state().podium.t;
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
        const tHeld1 = window.TR_FINALE.state().podium.t;
        window.TR_APP.App.hostHold = false;
        window.TR_FINALE.refitPodium();
        const r1 = window.TR_FINALE.state().podium.rectReads;
        return { t0, tHeld0, tHeld1, r0, r1 };
      });
      t.equal(hostCheck.tHeld1, hostCheck.tHeld0, 'podium clock freezes cleanly under hostHold');
      t.expect(hostCheck.r1 > hostCheck.r0, 'returning from hostHold refits podium immediately');

      // Immediate Race again cancels podium + ceremony + ceremony audio synchronously on click
      const syncRestart = await page.evaluate(() => {
        document.querySelector('.panel.results [data-act="restart"]').click();
        return {
          podium: window.TR_FINALE.state().podium,
          ceremony: window.TR_FINALE.state().ceremony,
          podiumAttr: document.body.dataset.podium || null,
          cereLive: window.__game.getState().audio.cereLive,
        };
      });
      t.equal(syncRestart.podium, null, 'Race again tears down podium synchronously on click');
      t.equal(syncRestart.ceremony, null, 'Race again clears finish ceremony synchronously on click');
      t.equal(syncRestart.podiumAttr, null, 'data-podium attribute cleared synchronously');
      t.equal(syncRestart.cereLive, 0, 'ceremony audio stopped synchronously on click');
      await page.waitForFunction(() => !document.body.dataset.screen && window.__game.getState().race?.phase === 'countdown', null, { timeout: 10000 });

      // 2. Time Trial new record -> immediate Results + record chime canceled synchronously on immediate Race again
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'scald', mode: 'timetrial', laps: 3, seed: 9, paused: true });
      await page.evaluate(() => { window.__TEST__ = false; });
      const ttCheck = await page.evaluate(async () => {
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player], p = a.track.point(0.1, 0);
        r.phase = 'race'; r.time = 115.2;
        Object.assign(k, { x: p.x, y: p.y, z: p.z, s: a.track.length - 0.02, lap: 3, lapMax: 3, cpNext: a.track.cps.length, vf: 12 });
        window.__game.step(5);
        await a.settling;
        const screenImmediate = document.body.dataset.screen || null;
        const audioAtOpen = window.__game.getState().audio;
        const stopsBefore = audioAtOpen.cereStops;
        const liveAtOpen = audioAtOpen.cereLive;
        const cuesAtOpen = audioAtOpen.cues.slice(-4);
        // Immediately leave via Race again before record chime finishes -> MUST cancel synchronously!
        document.querySelector('.panel.results [data-act="restart"]').click();
        const audioAfterLeave = window.__game.getState().audio;
        return {
          screenImmediate,
          newRecord: window.__game.getState().newRecord,
          liveAtOpen,
          cuesAtOpen,
          liveAfterLeave: audioAfterLeave.cereLive,
          stopsDelta: audioAfterLeave.cereStops - stopsBefore,
          ceremonyAfterLeave: window.TR_FINALE.state().ceremony,
        };
      });
      t.log('tt-record ' + JSON.stringify(ttCheck));
      t.equal(ttCheck.screenImmediate, 'results', 'Time Trial opened Results synchronously inside App.settling outside test mode');
      t.equal(ttCheck.newRecord, true, 'fresh Time Trial records a new best');
      t.expect(ttCheck.cuesAtOpen.includes('record'), 'record chime played with immediate Results: ' + JSON.stringify(ttCheck.cuesAtOpen));
      t.expect(ttCheck.liveAtOpen > 0, 'record/finish audio voices were live at Results open: ' + ttCheck.liveAtOpen);
      t.equal(ttCheck.liveAfterLeave, 0, 'leaving Time Trial Results immediately cancels scheduled record audio synchronously');
      t.expect(ttCheck.stopsDelta >= 1, 'stopCeremonyAudio recorded cancellation on departure');
      t.equal(ttCheck.ceremonyAfterLeave, null, 'leaving Time Trial Results cancels finish ceremony');
    },
  },
  {
    name: 'w3-b08 W5-S4-04 part 2: Rules of the Row (zero 1200ms hold), Water Fight eliminated OUT (zero victory ceremony/podium), and Reduced Motion GP (zero podium confetti)',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      await bootLive(t);

      // 1. Rules of the Row heat launched via real menu flow -> immediate rowResult (zero 1200ms hold), zero podium/ceremony
      await t.game('act', 'menu', 'row');
      await page.waitForFunction(() => document.body.dataset.screen === 'teams', null, { timeout: 10000 });
      await t.game('act', 'menu', 'teamOk');
      await page.waitForFunction(() => document.body.dataset.screen === 'classes', null, { timeout: 10000 });
      await t.game('act', 'menu', 'cls', { id: 'soak' });
      await page.waitForFunction(() => document.body.dataset.screen === 'rowIntro', null, { timeout: 15000 });
      await t.game('act', 'menu', 'rowStart');
      await page.waitForFunction(() => window.__game.getState().scene === 'race' && !document.body.dataset.screen, null, { timeout: 20000 });
      const rowCheck = await page.evaluate(async () => {
        window.__TEST__ = false;
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player];
        a.testPaused = true;
        r.phase = 'race'; r.time = 29.4;
        // Put human just before finish with all judge stops cleared & under 10 gal (DQ) to verify both zero-delay rowResult and DQ handling.
        k.water.gal = 6;
        const s0 = r.row.s1 - 0.15, c = a.track.at(s0), p = a.track.point(s0, 0);
        k.stopDone = {};
        for (let j = 0; j < r.row.stops.length; j++) k.stopDone[j] = true;
        Object.assign(k, { x: p.x, y: p.y, z: p.z, s: s0, yaw: Math.atan2(c.tx, c.tz), rowStarted: true, rowPrev: s0, rowDist: r.row.len - 0.15, task: null, vf: 14 });
        for (const o of r.karts) if (o !== k) { o.finished = true; o.finishT = 28; r.finishOrder.push(o.id); }
        window.__game.step(5);
        await a.settling;
        const hr = r.results?.find((x) => x.human);
        return {
          phase: r.phase,
          dq: hr?.dq || null,
          eligible: hr?.eligible,
          screen: document.body.dataset.screen || null,
          podium: window.TR_FINALE.state().podium,
          ceremony: window.TR_FINALE.state().ceremony,
        };
      });
      t.log('row-settle ' + JSON.stringify(rowCheck));
      t.equal(rowCheck.phase, 'done', 'Row heat finished');
      t.equal(rowCheck.dq, 'under 10 gallons', 'Row DQ recorded cleanly');
      t.equal(rowCheck.eligible, false, 'Row DQ marked ineligible');
      t.equal(rowCheck.screen, 'rowResult', 'Rules of the Row opens rowResult synchronously inside App.settling (zero 1200ms hold)');
      t.equal(rowCheck.podium, null, 'Row heat never builds circuit podium');
      t.equal(rowCheck.ceremony, null, 'Row heat never launches circuit finish ceremony');

      // 2. Water Fight eliminated OUT at rank 2 -> immediate Results, plain RESULTS heading, zero podium/ceremony/confetti
      await t.game('newGame', { track: 'hill-wheatley', team: 'engine-six', classId: 'soak', mode: 'battle', laps: 1, seed: 12, paused: true });
      await page.evaluate(() => { window.__TEST__ = false; });
      const battleOut = await page.evaluate(async () => {
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player];
        r.phase = 'race'; r.time = 45;
        const rivals = r.karts.filter((o) => o !== k);
        // Drain all rivals except rivals[0] first so stepBattle populates r.battle.out cleanly.
        for (let i = 1; i < rivals.length; i++) rivals[i].water.gal = 0;
        window.__game.step(1);
        a.fx.clearRace();
        // Now eliminate the human tub so human finishes 2nd (OUT) behind surviving rivals[0].
        k.water.gal = 0;
        window.__game.step(5);
        await a.settling;
        const screenImmediate = document.body.dataset.screen || null;
        a.testPaused = false;
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const hr = r.results.find((x) => x.human);
        return {
          screen: screenImmediate,
          place: hr?.place,
          out: hr?.out,
          banner: document.querySelector('.panel.results canvas')?.dataset?.pixel || null,
          podium: window.TR_FINALE.state().podium,
          ceremony: window.TR_FINALE.state().ceremony,
          fxCount: window.__game.act('fxCount'),
        };
      });
      t.log('battle-out ' + JSON.stringify(battleOut));
      t.equal(battleOut.screen, 'results', 'Water Fight OUT opens Results synchronously inside App.settling');
      t.equal(battleOut.place, 2, 'eliminated human placed 2nd');
      t.equal(battleOut.out, true, 'eliminated human marked OUT');
      t.equal(battleOut.banner, 'RESULTS', 'eliminated 2nd-place human gets plain RESULTS (no victory/podium banner)');
      t.equal(battleOut.podium, null, 'eliminated human gets zero podium');
      t.equal(battleOut.ceremony, null, 'eliminated human gets zero finish ceremony');
      t.equal(battleOut.fxCount, 0, 'eliminated human spawns zero confetti');
      await saveShot(t, 'battle-out-results');

      // 3. Reduced Motion Grand Prix -> immediate Results beside static podium with ZERO podium confetti, then immediate Standings
      await t.game('scene', 'settings');
      await page.locator('[data-k="reducedMotion"][data-v="true"]').click();
      await t.game('scene', 'title');
      await t.game('act', 'menu', 'gp');
      await page.waitForFunction(() => document.body.dataset.screen === 'teams', null, { timeout: 10000 });
      await t.game('act', 'menu', 'teamOk');
      await page.waitForFunction(() => document.body.dataset.screen === 'classes', null, { timeout: 10000 });
      await t.game('act', 'menu', 'cls', { id: 'soak' });
      await page.waitForFunction(() => document.body.dataset.screen === 'cups', null, { timeout: 10000 });
      await t.game('act', 'menu', 'cup', { id: 'bathhouse' });
      await page.waitForFunction(() => window.__game.getState().scene === 'race' && !document.body.dataset.screen, null, { timeout: 20000 });
      const gpReduced = await page.evaluate(async () => {
        window.__TEST__ = false;
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player], p = a.track.point(0.1, 0);
        a.testPaused = true;
        r.phase = 'race'; r.time = 120;
        a.fx.clearRace();
        Object.assign(k, { x: p.x, y: p.y, z: p.z, s: a.track.length - 0.02, lap: r.laps, lapMax: r.laps, cpNext: a.track.cps.length, vf: 12 });
        for (const o of r.karts) if (o !== k) { o.finished = true; o.finishT = 122 + o.id * 0.2; r.finishOrder.push(o.id); }
        window.__game.step(5);
        await a.settling;
        const screenImmediate = document.body.dataset.screen || null;
        a.testPaused = false;
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const meCell = document.querySelector('.results .rtable tr.me td:first-child');
        const animName = meCell ? getComputedStyle(meCell).animationName : '';
        const podAtOpen = window.TR_FINALE.state().podium;
        const fxAtOpen = window.__game.act('fxCount');
        const cupSaved = !!localStorage.getItem('hsg-tub-rally-cup-v1');
        return { animName, podAtOpen: !!podAtOpen, fxAtOpen, cupSaved, screen: screenImmediate };
      });
      t.log('gp-reduced ' + JSON.stringify(gpReduced));
      t.equal(gpReduced.screen, 'results', 'GP opens Results synchronously inside App.settling in Reduced Motion');
      t.equal(gpReduced.podAtOpen, true, 'Reduced Motion GP still presents static podium');
      t.equal(gpReduced.fxAtOpen, 0, 'Reduced Motion podium spawns ZERO confetti');
      t.equal(gpReduced.animName, 'none', 'Reduced Motion personal-row edge is static (no animation)');
      t.equal(gpReduced.cupSaved, true, 'GP leg persisted once at settlement boundary');
      await saveShot(t, 'gp-reduced-podium');

      // Moving to Standings clears podium immediately
      await page.locator('.panel.results [data-act="standingsGo"]').click();
      await page.waitForFunction(() => document.body.dataset.screen === 'standings', null, { timeout: 5000 });
      t.equal(await page.evaluate(() => window.TR_FINALE.state().podium), null, 'Standings clears podium immediately');
    },
  },
];
