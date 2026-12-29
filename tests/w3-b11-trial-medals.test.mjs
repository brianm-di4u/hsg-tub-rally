// W3-B11 (W5-P-N02): Time Trial reachable fixed-step medal targets, Goat Rock 153.683
// regression fixture (9220 Gold / 9221 Silver + 153683 ms + reload), mock-parent hsg-scores-v1
// trace (eligible human vs non-submitted fixture), and flying-lap (laps 2 and 3) scope.
import '../assets/par-ghosts.js';
import { DT } from '../src/js/sim/race.js';
import { medalTargets, medalFor, parOf } from '../src/js/sim/medals.js';
import { fmtTime } from '../src/js/ui/hud.js';

const SAVE_KEY = 'hsg-tub-rally-v1';

async function mountParent(page, gameUrl) {
  const parentUrl = new URL('./play/tub-rally/', gameUrl).href;
  await page.route(parentUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>html,body{margin:0;height:100%}iframe[name=rally]{display:block;border:0;width:100vw;height:100dvh}</style>' +
      '<script>window.received=[];addEventListener("message",e=>{if(e.source===document.querySelector("iframe[name=rally]").contentWindow&&e.origin===location.origin)window.received.push(e.data);});</script>' +
      '<iframe name="rally" src="' + gameUrl + '"></iframe>',
  }));
  await page.goto(parentUrl);
  await page.waitForFunction(() => received.some((x) => x.type === 'hello'), null, { timeout: 14000 });
  const f = page.frame({ name: 'rally' });
  await f.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 14000 });
  await page.evaluate(() => {
    frames.rally.postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: 'ready' }, location.origin);
  });
  return { f, parentUrl };
}

async function crossAtExactStep(target, totalSteps, lap1Sec, lap2Sec) {
  await target.evaluate(({ steps, l1, l2, dt }) => {
    const A = window.TR_APP.App, r = A.race, tr = A.track, k = r.karts[r.player];
    r.phase = 'race';
    r.time = (steps - 1) * dt;
    k.lap = 3; k.lapMax = 3; k.cpNext = tr.cps.length;
    k.lapTimes = [l1, l2];
    k.lapStart = l1 + l2;
    k.finished = false; k.finishT = null;
    k.s = tr.length - 0.12; k.d = 0;
    const p = tr.point(k.s, 0), c = tr.at(k.s);
    k.x = p.x; k.y = p.y; k.z = p.z;
    k.yaw = Math.atan2(c.tx, c.tz);
    k.vf = 18; k.vl = 0; k.air = false; k.vyG = 0;
    k.water.gal = Math.min(k.water.cap, 18);
    window.__game.step(1);
  }, { steps: totalSteps, l1: lap1Sec, l2: lap2Sec, dt: DT });
  await target.waitForFunction(() => document.body.dataset.screen === 'results', null, { timeout: 10000 });
  await target.evaluate(async () => { await window.TR_APP.App.settling; });
}

export const tests = [
  {
    name: 'W3-B11 (w5p-trial-reachable-goal): Goat Rock 153.683 boundary, HUD/Pause/Results, reload retention, and mock-parent ms trace',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      const { f } = await mountParent(page, page.url());
      await f.evaluate((k) => { localStorage.removeItem(k); }, SAVE_KEY);

      // Navigate into Time Trial via real UI clicks so par-ghosts.js loads and eligible human flow is active
      await f.locator('[data-act="timetrial"]').click();
      await f.locator('[data-act="team"][data-id="steam-rangers"]').click();
      await f.locator('[data-act="teamOk"]').click();
      await f.locator('.courses [data-id="goat-rock-gulpha"]').waitFor({ state: 'visible', timeout: 15000 });

      // Apply the reviewed Goat Rock 153.683 regression reference in-memory and re-open courses
      await f.evaluate(() => {
        window.TR_PAR['goat-rock-gulpha'] = { ...window.TR_PAR['goat-rock-gulpha'], total: 153.683, lap: 50.812 };
      });
      await f.locator('[data-act="back"]').click();
      await f.locator('[data-act="teamOk"]').click();
      await f.locator('.courses [data-id="goat-rock-gulpha"]').waitFor({ state: 'visible', timeout: 15000 });

      // 1. Course card advertises reachable targets (Gold 2:33.67) and distinct Staff 2:33.68 (laps 2–3 0:50.81)
      const cardTxt = await f.locator('.courses [data-id="goat-rock-gulpha"]').innerText();
      t.expect(cardTxt.includes('Gold 2:33.67'), 'Goat Rock 153.683 course card advertises reachable Gold 2:33.67: ' + cardTxt);
      t.expect(cardTxt.includes('Silver 2:39.82') && cardTxt.includes('Bronze 2:49.05'),
        'Goat Rock 153.683 course card advertises reachable Silver 2:39.82 & Bronze 2:49.05: ' + cardTxt);
      t.expect(cardTxt.includes('Staff 2:33.68 (laps 2–3 0:50.81)'),
        'Course card keeps staff ghost distinct with laps 2–3 label: ' + cardTxt);

      // Also check Bathhouse Row & HS Mountain reachable Bronze/Silver targets on current TR_PAR
      const gRow = medalTargets('bathhouse-row'), gMtn = medalTargets('hs-mountain');
      const mtnTxt = await f.locator('.courses [data-id="hs-mountain"]').innerText();
      t.expect(mtnTxt.includes(`Bronze ${fmtTime(gMtn.bronze)}`), `HS Mountain card shows reachable Bronze ${fmtTime(gMtn.bronze)}: ${mtnTxt}`);
      const rowTxt = await f.locator('.courses [data-id="bathhouse-row"]').innerText();
      t.expect(rowTxt.includes(`Silver ${fmtTime(gRow.silver)}`), `Bathhouse Row card shows reachable Silver ${fmtTime(gRow.silver)}: ${rowTxt}`);

      // 2. Launch Goat Rock Time Trial as an eligible human run, verify HUD GOLD tile & Pause accessible labels
      await f.locator('.courses [data-id="goat-rock-gulpha"]').click();
      await f.waitForFunction(() => window.__game?.getState()?.scene === 'race', null, { timeout: 20000 });
      await f.evaluate(() => window.__game.pause());
      await f.waitForFunction(() => !document.querySelector('.hud-tr')?.classList.contains('empty'), null, { timeout: 5000 });
      const hudInfo = await f.evaluate(() => ({
        parText: document.querySelector('.hud-par')?.textContent || '',
        tileRole: document.querySelector('.hud-tr')?.getAttribute('role') || '',
        tileAria: document.querySelector('.hud-tr')?.getAttribute('aria-label') || '',
      }));
      t.equal(hudInfo.parText, 'GOLD', 'HUD displays GOLD header');
      t.equal(hudInfo.tileRole, 'img', 'HUD GOLD tile exposes role=img');
      t.equal(hudInfo.tileAria, 'Gold target 2:33.67, staff ghost 2:33.68',
        'HUD GOLD accessible label separates reachable Gold target from staff ghost');

      // Check Pause goal via real Escape / Pause tap shows reachable Gold 2:33.67 AND distinct staff ghost 2:33.68 + laps 2–3
      if (t.viewport === 'mobile') await f.locator('#t-pause').click();
      else { await f.locator('#gl').click({ force: true }); await page.keyboard.press('Escape'); }
      await f.waitForFunction(() => document.body.dataset.screen === 'pause', null, { timeout: 6000 });
      const pauseGoal = await f.locator('#pause-goal').innerText();
      t.expect(pauseGoal.includes('Gold 2:33.67') && pauseGoal.includes('staff ghost 2:33.68') && pauseGoal.includes('laps 2–3'),
        'Pause goal shows reachable Gold 2:33.67, distinct staff ghost 2:33.68, and laps 2–3: ' + pauseGoal);
      await f.locator('[data-act="resume"]').click();
      await f.evaluate(() => window.__game.pause());

      // 3. Finish at step 9221 (153.683333 s -> Silver, 153683 ms, 1 step over 153.683 cutoff)
      await crossAtExactStep(f, 9221, 51.233, 51.217);
      const res9221 = await f.evaluate(() => ({
        finish: document.querySelector('#finish-summary')?.textContent.replace(/\s+/g, ' ').trim() || '',
        lines: document.querySelector('.trial-lines')?.textContent.replace(/\s+/g, ' ').trim() || '',
        shareText: document.querySelector('[data-score="share"]')?.textContent.replace(/\s+/g, ' ').trim() || '',
        trial: window.__game.getState().trial,
        saved: JSON.parse(localStorage.getItem('hsg-tub-rally-v1') || '{}').trial?.['goat-rock-gulpha'] || null,
      }));
      t.equal(res9221.trial?.medal, 2, 'step 9221 awards Silver (medal 2)');
      t.equal(res9221.saved?.medal, 2, 'localStorage stores Silver (2)');
      t.equal(res9221.saved?.race, 153.683, 'localStorage stores 153.683 s');
      t.expect(res9221.finish.includes('Your time · 2:33.683') && res9221.finish.includes('Silver · 1 step off Gold (2:33.67)'),
        'Finish card shows 2:33.683 and Silver 1 step off Gold (2:33.67): ' + res9221.finish);
      t.expect(res9221.lines.includes('missed by 1 step: over the 2:33.683 cutoff; 2:33.67 is the last Gold step'),
        'Results explain the 1-step cutoff miss: ' + res9221.lines);
      t.expect(res9221.lines.includes('staff ghost 2:33.68'), 'Results keep staff ghost time distinct: ' + res9221.lines);
      t.expect(res9221.shareText.includes('Share Score') && res9221.shareText.includes('153.683 s'),
        'Eligible human run exposes Share Score with exact 153.683 s: ' + res9221.shareText);
      await t.shot('w3-b11-goat-9221-silver');

      // Verify zero auto-submit before click, then explicit click posts exact 153683 ms
      const preShare = await page.evaluate(() => received.filter((m) => m.type === 'share').length);
      t.equal(preShare, 0, 'eligible run never auto-submits before explicit Share click');
      await f.locator('[data-score="share"]').click();
      await page.waitForFunction(() => received.some((m) => m.type === 'share'), null, { timeout: 5000 });
      const shareMsg = await page.evaluate(() => received.find((m) => m.type === 'share'));
      t.equal(shareMsg.board, 'time-trial', 'board is time-trial');
      t.equal(shareMsg.dimensions?.track, 'goat-rock-gulpha', 'track dimension is goat-rock-gulpha');
      t.equal(shareMsg.value, 153683, 'integer board value is exact 153683 ms');
      await page.evaluate(() => {
        frames.rally.postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: 'closed' }, location.origin);
      });

      // 4. Reload iframe and verify saved Silver (2) persists without recomputation to Gold
      await page.reload();
      await page.waitForFunction(() => received.some((x) => x.type === 'hello'), null, { timeout: 14000 });
      const f2 = page.frame({ name: 'rally' });
      await f2.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 14000 });
      await page.evaluate(() => {
        frames.rally.postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: 'ready' }, location.origin);
      });
      const afterReload = await f2.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}').trial?.['goat-rock-gulpha'] || null, SAVE_KEY);
      t.equal(afterReload?.medal, 2, 'reloaded record retains Silver (2)');
      t.equal(afterReload?.race, 153.683, 'reloaded record retains 153.683 s');

      // 5. Fixture runs (newGame unranked/autoplay) at step 9220 and step-1 (9219) earn Gold AND NEVER submit
      for (const stp of [9220, 9219]) {
        await f2.evaluate(async () => {
          await window.__game.newGame({ track: 'goat-rock-gulpha', team: 'steam-rangers', mode: 'timetrial', classId: 'scald', count: 1, paused: true, autoplay: true, seed: 4 });
          window.TR_PAR['goat-rock-gulpha'] = { ...window.TR_PAR['goat-rock-gulpha'], total: 153.683, lap: 50.812 };
        });
        await crossAtExactStep(f2, stp, 51.200, 51.200);
        const res = await f2.evaluate(() => ({
          finish: document.querySelector('#finish-summary')?.textContent.replace(/\s+/g, ' ').trim() || '',
          hasShare: !!document.querySelector('[data-score="share"]'),
          trial: window.__game.getState().trial,
          saved: JSON.parse(localStorage.getItem('hsg-tub-rally-v1') || '{}').trial?.['goat-rock-gulpha'] || null,
        }));
        t.equal(res.trial?.medal, 3, `step ${stp} earns Gold (medal 3)`);
        t.equal(res.saved?.medal, 3, `step ${stp} stores Gold`);
        t.equal(res.hasShare, false, `fixture step ${stp} NEVER renders Share Score button`);
        t.expect(res.finish.includes('Gold · beat staff ghost'), `step ${stp} finish card awards Gold: ` + res.finish);
      }
      const shareCountAfterFixture = await page.evaluate(() => received.filter((m) => m.type === 'share').length);
      t.equal(shareCountAfterFixture, 0, 'fixture runs NEVER submit a score message');
    },
  },
  {
    name: 'W3-B11 (w5p-trial-lap-scope): flying-lap scope (laps 2 and 3) across splits, Results, Records, and course card after reload',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      await page.evaluate((k) => { localStorage.removeItem(k); }, SAVE_KEY);
      await page.reload();
      await page.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 14000 });

      // Run 1: Lap 1 fastest (47.500), Lap 2 (49.800), Lap 3 (51.200) -> total 148.500 (8910 steps), flying min = 49.800
      await t.game('newGame', { track: 'bathhouse-row', team: 'steam-rangers', mode: 'timetrial', classId: 'scald', count: 1, paused: true, seed: 4 });
      await crossAtExactStep(page, 8910, 47.5, 49.8);
      const r1 = await page.evaluate((k) => ({
        lines: document.querySelector('.trial-lines')?.textContent.replace(/\s+/g, ' ').trim() || '',
        saved: JSON.parse(localStorage.getItem(k) || '{}').trial?.['bathhouse-row'] || null,
      }), SAVE_KEY);
      t.equal(r1.saved?.race, 148.5, 'Run 1 preserves exact total 148.500');
      t.equal(r1.saved?.lap, 49.8, 'Run 1 stores min(lap2, lap3) = 49.800 (excludes faster Lap 1 47.500)');
      t.expect(r1.lines.includes('Lap 1 0:47.50 · Lap 2 0:49.80 · Lap 3 0:51.20'), 'Run 1 split list displays all 3 laps: ' + r1.lines);
      t.expect(r1.lines.includes('Fastest lap 0:49.80 (laps 2 and 3)'), 'Run 1 identifies laps 2 and 3: ' + r1.lines);

      // Run 2: improve Lap 3 to 48.600 while Lap 1 stays faster (47.900); total = 146.600 (8796 steps)
      await t.game('newGame', { track: 'bathhouse-row', team: 'steam-rangers', mode: 'timetrial', classId: 'scald', count: 1, paused: true, seed: 4 });
      await crossAtExactStep(page, 8796, 47.9, 50.1);
      const r2 = await page.evaluate((k) => ({
        finish: document.querySelector('#finish-summary')?.textContent.replace(/\s+/g, ' ').trim() || '',
        lines: document.querySelector('.trial-lines')?.textContent.replace(/\s+/g, ' ').trim() || '',
        saved: JSON.parse(localStorage.getItem(k) || '{}').trial?.['bathhouse-row'] || null,
      }), SAVE_KEY);
      const par = parOf('bathhouse-row');
      t.equal(r2.saved?.race, 146.6, 'Run 2 preserves exact total 146.600');
      t.equal(r2.saved?.lap, 48.6, 'Run 2 updates flying lap to improved Lap 3 = 48.600');
      t.expect(r2.finish.includes('2:26.600'), 'Run 2 finish card shows exact total 2:26.600: ' + r2.finish);
      t.expect(r2.lines.includes('Lap 1 0:47.90 · Lap 2 0:50.10 · Lap 3 0:48.60'), 'Run 2 split list shows all 3 laps: ' + r2.lines);
      t.expect(r2.lines.includes('Fastest lap 0:48.60 (laps 2 and 3)'), 'Run 2 Results names laps 2 and 3: ' + r2.lines);
      t.expect(r2.lines.includes(`best lap ${fmtTime(par.lap)} (laps 2 and 3)`), 'Run 2 staff reference names laps 2 and 3: ' + r2.lines);
      await t.shot('w3-b11-lap-scope-results');
      await t.checkLayout({ allowScrollY: true });

      // Reload page and check Records + Course Card
      await page.reload();
      await page.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 14000 });

      await page.locator('[data-act="records"]').click();
      await page.locator('.panel.records').waitFor({ state: 'visible', timeout: 8000 });
      const recTxt = await page.locator('.panel.records').innerText();
      t.expect(recTxt.includes('2:26.60') && recTxt.includes('laps 2–3 0:48.60'),
        'Records shows Time Trial total 2:26.60 and flying lap laps 2–3 0:48.60: ' + recTxt);
      t.expect(recTxt.includes('Best lap compares flying laps (laps 2 and 3).'),
        'Records fineprint identifies laps 2 and 3');
      await t.shot('w3-b11-lap-scope-records');
      await t.checkLayout({ allowScrollY: true });

      await page.locator('[data-act="back"]').click();
      await page.locator('[data-act="timetrial"]').click();
      await page.locator('[data-act="teamOk"]').click();
      await page.locator('.courses [data-id="bathhouse-row"]').waitFor({ state: 'visible', timeout: 15000 });
      const subTxt = await page.locator('.panel.courses .mode-note').innerText();
      const crsTxt = await page.locator('.courses [data-id="bathhouse-row"]').innerText();
      t.expect(subTxt.includes('laps 2 and 3'), 'Course picker subtitle names laps 2 and 3: ' + subTxt);
      t.expect(crsTxt.includes('Best 2:26.60 · lap 0:48.60 (laps 2–3)'), 'Course card player best names laps 2–3: ' + crsTxt);
      t.expect(crsTxt.includes(`Staff ${fmtTime(par.total)} (laps 2–3 ${fmtTime(par.lap)})`),
        'Course card staff reference names laps 2–3: ' + crsTxt);
      await t.shot('w3-b11-lap-scope-courses');
      await t.checkLayout({ allowScrollY: true });
    },
  },
];
