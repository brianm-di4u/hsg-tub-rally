// W3-B06 (W5-S5-05 / tub5_announce_once): Mute, traverse Settings by keyboard inspecting group+value
// accessible names, assert single #hud-sr live region in HUD, stage left threat, critical water,
// fumble loss + Pause mid-event stable snapshot + restored control, Row judge task without timer chatter,
// and Results personal rank/metric with single role="status".
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.env.W3_B06_OUT || '';
async function saveShot(page, vp, name) {
  if (!OUT_DIR) return;
  const dir = path.join(OUT_DIR, vp);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const tests = [{
  name: 'W3-B06 tub5_announce_once: Settings group+value names, single #hud-sr live channel, directional threat/water/loss/task/recovery announcements, Pause snapshot, and Results summary',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(12000);
    // 1) Mute and open Settings; verify every button exposes unique group+value accessible name
    await t.game('setState', { settings: { sound: false, seenIntro: true, autoPush: false } });
    await t.game('scene', 'settings');
    await t.waitFrames(3);

    const setNames = await t.page.evaluate(() => {
      const btns = [...document.querySelectorAll('.panel.settings .set-row button')].filter((b) => b.getClientRects().length > 0);
      return btns.map((b) => {
        const ids = (b.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
        const computed = ids.map((id) => document.getElementById(id)?.textContent?.trim() || '').filter(Boolean).join(' ');
        const grp = b.closest('[role="group"]')?.getAttribute('aria-label') || '';
        return { text: b.textContent.trim(), grp, computed };
      });
    });
    t.log('settings-names-count ' + setNames.length);
    t.expect(setNames.length >= 28, 'Settings exposes all setting buttons');
    for (const item of setNames) {
      t.expect(item.computed.includes(item.grp) && item.computed.includes(item.text), `Setting button exposes group + value: "${item.computed}"`);
    }
    const bareOnOff = setNames.filter((x) => x.computed === 'On' || x.computed === 'Off');
    t.equal(bareOnOff.length, 0, 'zero Settings buttons expose bare On/Off without group name');
    const uniqueNames = new Set(setNames.map((x) => x.computed));
    t.equal(uniqueNames.size, setNames.length, 'every Settings button accessible name is unique');

    // Keyboard traversal across Settings confirms group+value on focused controls
    await t.page.keyboard.press('ArrowDown');
    await t.waitFrames(2);
    const focSet = await t.page.evaluate(() => {
      const e = document.activeElement;
      const ids = (e?.getAttribute?.('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
      return ids.map((id) => document.getElementById(id)?.textContent?.trim() || '').join(' ');
    });
    t.expect(/^Detail\s+/.test(focSet), 'keyboard ArrowDown in Settings lands on Detail group with accessible name: ' + focSet);
    await saveShot(t.page, t.viewport, 'w3-b06-settings-a11y');

    // Check Course Select Mirror & Race Setup accessible names
    await t.game('act', 'menu', 'back');
    await t.waitFrames(2);
    await t.game('act', 'menu', 'quick');
    await t.waitFrames(2);
    await t.game('act', 'menu', 'teamOk');
    await t.waitFrames(2);
    await t.game('act', 'menu', 'cls', { id: 'soak' });
    await t.waitFrames(3);
    const setupNames = await t.page.evaluate(() => {
      const btns = [...document.querySelectorAll('.panel.courses .mirror-row button, .panel.courses .opt-grp button')];
      return btns.map((b) => {
        const ids = (b.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
        return ids.map((id) => document.getElementById(id)?.textContent?.trim() || '').join(' ');
      });
    });
    t.expect(setupNames.some((n) => /^Mirror\s+/.test(n)), 'Mirror button includes Mirror group name');
    t.expect(setupNames.includes('Laps 3') && setupNames.includes('Items On') && setupNames.includes('Rivals 7'), 'Race setup chips expose Laps/Items/Rivals + value: ' + JSON.stringify(setupNames));

    // 2) Start Quick Race and verify single live region + event log vs MutationObserver on #hud-sr
    await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 14, laps: 1, count: 4, paused: true });
    await t.waitIdle(12000);
    await t.game('act', 'skipCountdown');
    await t.game('step', 5);
    await t.waitFrames(2);

    const hudAudit = await t.page.evaluate(() => {
      const live = [...document.querySelectorAll('#hud [role="status"], #hud [role="alert"], #hud [aria-live]:not([aria-live="off"])')];
      const timeEl = document.querySelector('#hud .hud-time');
      const waterEl = document.querySelector('#hud .hud-water');
      return {
        liveIds: live.map((e) => e.id || e.className),
        timeHidden: !!timeEl?.closest('[aria-hidden="true"]'),
        timeRole: timeEl?.getAttribute('role'),
        timeLive: timeEl?.getAttribute('aria-live'),
        timeLabel: timeEl?.getAttribute('aria-label'),
        waterHidden: !!waterEl?.closest('[aria-hidden="true"]'),
        waterRole: waterEl?.getAttribute('role'),
        waterLabel: waterEl?.getAttribute('aria-label'),
      };
    });
    t.log('hud-audit ' + JSON.stringify(hudAudit));
    t.equal(JSON.stringify(hudAudit.liveIds), JSON.stringify(['hud-sr']), 'exactly one live region (#hud-sr) inside #hud');
    t.equal(hudAudit.timeHidden, false, 'race clock is not wrapped inside aria-hidden');
    t.equal(hudAudit.timeRole, 'timer', 'race clock exposes role=timer');
    t.equal(hudAudit.timeLive, 'off', 'race clock sets aria-live=off (zero timer chatter)');
    t.equal(hudAudit.waterHidden, false, 'water gauge is not wrapped inside aria-hidden');
    t.equal(hudAudit.waterRole, 'img', 'water gauge exposes role=img');
    t.expect(/GAL/.test(hudAudit.waterLabel || ''), 'water gauge exposes readable aria-label');

    // Attach MutationObserver to #hud-sr and stage: left threat, critical water, fumble loss + Pause mid-event + recovery
    const eventLog = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, tr = App.track, me = r.karts[r.player];
      const srEl = document.getElementById('hud-sr');
      const log = [];
      const mo = new MutationObserver(() => { const t = srEl.textContent.trim(); if (t) log.push(t); });
      mo.observe(srEl, { childList: true, characterData: true, subtree: true });
      const drain = () => { mo.takeRecords().forEach(() => { const t = srEl.textContent.trim(); if (t) log.push(t); }); };

      // Pin karts away so only our staged events fire
      r.drivers = r.karts.map(() => null);
      r.items.live.length = 0; r.items.bubbles.length = 0;
      const p0 = tr.point(140, 0);
      me.x = p0.x; me.z = p0.z; me.yaw = 0; me.vf = 0; me.vl = 0; me.state = 'run'; me.water.gal = 30;
      for (const k of r.karts) if (k !== me) { k.x = p0.x + 80; k.z = p0.z + 80; k.vf = 0; }
      App.hud.update(r, tr, me, 1 / 60, { fx: 0, fz: 1 });
      drain(); log.length = 0;

      // (a) Stage left threat -> both visual .hud-warn[data-edge="left"] and #hud-sr announce 'Incoming from left' ONCE
      r.items.live.push({ id: 701, type: 'duck', owner: 1, target: me.id, x: me.x + 6, y: me.y, z: me.z + 0.5, vx: -12, vz: 0, dead: false });
      for (let i = 0; i < 10; i++) App.hud.update(r, tr, me, 1 / 60, { fx: 0, fz: 1 });
      drain();
      const leftEdge = document.querySelector('.hud-warn')?.dataset?.edge || '';
      const leftEvents = log.slice();

      // Clear threat
      r.items.live.length = 0;
      App.hud.update(r, tr, me, 1 / 60, { fx: 0, fz: 1 });
      drain(); log.length = 0;

      // (b) Stage critical water crossings: <10 gal and <=5 gal
      me.water.gal = 9.2;
      App.hud.update(r, tr, me, 1 / 60, { fx: 0, fz: 1 });
      App.hud.update(r, tr, me, 1 / 60, { fx: 0, fz: 1 });
      drain();
      const low10 = log.slice(); log.length = 0;

      me.water.gal = 4.6;
      window.__game.step(1);
      App.hud.update(r, tr, me, 1 / 60, { fx: 0, fz: 1 });
      drain();
      const low5 = log.slice(); log.length = 0;

      // (c) Stage fumble loss -> hold state ready for Pause mid-event
      me.state = 'circle'; me.dropped = 'mat'; me.items.mat = false; me.fumbleWhy = ''; me.held = 'loofah'; me.shield = 2;
      App.hud.update(r, tr, me, 1 / 60, { fx: 0, fz: 1 });
      App.hud.update(r, tr, me, 1 / 60, { fx: 0, fz: 1 });
      drain();
      const lossEvents = log.slice(); log.length = 0;

      mo.disconnect();
      return { leftEdge, leftEvents, low10, low5, lossEvents };
    });
    t.log('stage-events ' + JSON.stringify(eventLog));
    t.equal(eventLog.leftEdge, 'left', 'visual incoming chevron points from left edge');
    t.equal(JSON.stringify(eventLog.leftEvents), JSON.stringify(['Incoming from left']), 'left threat announces once with left bearing');
    t.equal(JSON.stringify(eventLog.low10), JSON.stringify(['Low water, below 10 gallons']), '<10 gal crossing announces once');
    t.expect(eventLog.low5.includes('Critical water, 5 gallons or less'), '<=5 gal crossing announces critical water: ' + JSON.stringify(eventLog.low5));
    t.equal(JSON.stringify(eventLog.lossEvents), JSON.stringify(['Auto circle · retrieving Bath mat']), 'fumble loss announces once');

    // (d) Pause mid-event -> verify stable accessible snapshot via aria-describedby without mutations
    await t.page.keyboard.press('Escape');
    await t.waitFrames(3);
    const pauseInfo = await t.page.evaluate(() => {
      const dlg = document.querySelector('.panel.pause');
      const snap = document.getElementById('pause-snap');
      return {
        screen: document.body.dataset.screen,
        describedBy: dlg?.getAttribute('aria-describedby') || '',
        snapText: snap?.textContent?.trim() || '',
      };
    });
    await t.waitFrames(6);
    const pauseSnapLater = await t.page.evaluate(() => document.getElementById('pause-snap')?.textContent?.trim() || '');
    t.log('pause-snapshot ' + JSON.stringify(pauseInfo));
    t.equal(pauseInfo.screen, 'pause', 'Pause opened mid-event');
    t.expect(pauseInfo.describedBy.includes('pause-snap'), 'Pause dialog aria-describedby includes pause-snap');
    t.expect(/Clock \d+:\d\d\.\d\d/.test(pauseInfo.snapText) && /Water .*LOW/.test(pauseInfo.snapText) && /Retrieving Bath mat/.test(pauseInfo.snapText), 'Pause snapshot exposes clock, low water, and retrieving gear: ' + pauseInfo.snapText);
    t.equal(pauseSnapLater, pauseInfo.snapText, 'Pause snapshot stays completely stable while paused');
    await saveShot(t.page, t.viewport, 'w3-b06-pause-snapshot');

    // Close Pause and verify restored control announcement when fumble recovery completes
    await t.page.locator('[data-act="resume"]').click();
    await t.waitFrames(2);
    const recoverySr = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, tr = App.track, me = r.karts[r.player];
      App.resumeT = 0; App.hud.clearCall(true);
      me.state = 'circle'; me.dropped = 'mat'; me.items.mat = false;
      App.hud.update(r, tr, me, 1 / 60, { fx: 0, fz: 1 });
      me.state = 'run'; me.dropped = null; me.items.mat = true;
      App.hud.update(r, tr, me, 1 / 60, { fx: 0, fz: 1 });
      return document.getElementById('hud-sr').textContent.trim();
    });
    t.equal(recoverySr, 'Bath mat restored. Driving resumed.', 'fumble recovery announces restored control once');

    // 3) Stage Row judge task and verify ZERO per-tick timer chatter + task complete announcement
    await t.game('newGame', { mode: 'row', track: 'bathhouse-row', team: 'engine-six', heatTeams: ['engine-six', 'lather-linen'], tasks: ['jacks', 'toss', 'yodel'], label: 'Semifinal', round: 'semifinal', classId: 'soak', seed: 11, paused: true });
    await t.waitIdle(12000);
    await t.game('act', 'skipCountdown');
    const taskAudit = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, tr = App.track, me = r.karts[r.player];
      const srEl = document.getElementById('hud-sr');
      const writes = [];
      const mo = new MutationObserver(() => { const t = srEl.textContent.trim(); if (t) writes.push(t); });
      mo.observe(srEl, { childList: true, characterData: true, subtree: true });
      const drain = () => { mo.takeRecords().forEach(() => { const t = srEl.textContent.trim(); if (t) writes.push(t); }); };
      me.task = { j: 0, id: 'jacks', t: 0, n: 0, misses: 0, hold: 0 };
      me.state = 'judge';
      App.hud.update(r, tr, me, 1 / 60, null);
      drain();
      const afterStart = writes.slice();
      // Advance task timer 30 ticks without changing progress -> MUST emit 0 #hud-sr mutations
      for (let i = 1; i <= 30; i++) {
        me.task.t = i * 0.1;
        App.hud.update(r, tr, me, 1 / 60, null);
      }
      drain();
      const afterTimerTicks = writes.slice();
      me.task.n = 1;
      App.hud.update(r, tr, me, 1 / 60, null);
      drain();
      const afterStep = writes.slice();
      mo.disconnect();
      return { afterStart, afterTimerTicks, afterStep };
    });
    t.log('task-audit ' + JSON.stringify(taskAudit));
    t.equal(taskAudit.afterStart.length, 1, 'judge task start emits 1 announcement');
    t.equal(taskAudit.afterTimerTicks.length, 1, '30 ticks of task timer emit 0 live-region chatter');
    t.equal(taskAudit.afterStep.length, 2, 'task progress emits 1 clean update');
    t.equal(taskAudit.afterStep[1], '1 of 6', 'task progress states exact count');

    // 4) Finish race & inspect Results: single role="status" (#finish-summary) with personal rank & metric, zero chatter
    await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 4, laps: 1, count: 4, paused: true });
    await t.waitIdle(12000);
    await t.page.evaluate(() => {
      const a = window.TR_APP.App, r = a.race, k = r.karts[r.player], p = a.track.point(0.1, 0);
      r.phase = 'race'; r.time = 61.234 - 1 / 60;
      const firstRival = r.karts.find((o) => o !== k);
      firstRival.finished = true; firstRival.finishT = 54.0; r.finishOrder.push(firstRival.id);
      Object.assign(k, { x: p.x, y: p.y, z: p.z, s: a.track.length - 0.02, lap: 1, lapMax: 1, cpNext: a.track.cps.length });
      k.items.mat = false;
      window.__game.step(780);
    });
    await t.page.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 15000 });
    await t.waitFrames(3);

    const resAudit = await t.page.evaluate(() => {
      const panel = document.querySelector('.panel.results');
      const statuses = [...panel.querySelectorAll('[role="status"], [aria-live]:not([aria-live="off"])')];
      const summary = document.getElementById('finish-summary');
      return {
        describedBy: panel.getAttribute('aria-describedby'),
        statusCount: statuses.length,
        statusId: statuses[0]?.id || '',
        summaryText: summary?.textContent?.trim() || '',
      };
    });
    t.log('results-audit ' + JSON.stringify(resAudit));
    t.equal(resAudit.statusCount, 1, 'Results has exactly one role=status announcement (no competing cleanLine/trialLines status)');
    t.equal(resAudit.statusId, 'finish-summary', 'Results status element is #finish-summary');
    t.equal(resAudit.describedBy, 'finish-summary', 'Results dialog aria-describedby references #finish-summary');
    t.expect(/You #2/.test(resAudit.summaryText) && /1:01\.234/.test(resAudit.summaryText), 'Results summary identifies personal rank and time: ' + resAudit.summaryText);
    await saveShot(t.page, t.viewport, 'w3-b06-results-summary');
  },
}];
