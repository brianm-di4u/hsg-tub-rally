import { cupFixture } from './cup-fixture.mjs';

const KEY = 'hsg-tub-rally-v1';
const CUP_KEY = 'hsg-tub-rally-cup-v1';

function unlockedSave() {
  return JSON.stringify({
    v: 1,
    settings: { sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1, res: 'native', quality: 'auto', autoPush: false, steerAssist: false, reducedMotion: null, hudScale: 1, keys: null, mirror: false, lefty: false, seenIntro: true, raceLaps: 3, raceItems: true, raceRivals: 7, vibration: false },
    unlocked: { teams: ['gator-gang', 'ozark-steam'], cups: ['bathhouse', 'ouachita'], classes: ['splash', 'soak', 'scald'], mirror: false, rec: 2 },
    best: {}, bests: {}, trial: {}, ghosts: {}, cups: {}, cupReceipts: {}, daily: {}, dailyStreak: { n: 0, last: '' },
    stats: { races: 4, wins: 2, gallonsSpilled: 0, bestStreak: 0 },
    lastTeam: 'engine-six', lastClass: 'soak',
  });
}

function makeGate() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, release: () => resolve() };
}

async function reloadReady(t) {
  await t.page.reload({ waitUntil: 'domcontentloaded' });
  await t.page.waitForFunction(() => window.TR_APP?.App?.ready === true, null, { timeout: 15000 });
  await t.waitIdle(8000);
  await t.waitFrames(3);
}

export const tests = [
  {
    name: 'w1-b08 flow-one-leg: single-flight Next race across click/held-Enter/gamepad, failure preserves round 0 & cup slot, retry starts race 2 once',
    viewports: ['desktop', 'mobile'],
    allowConsoleErrors: true,
    async run(t) {
      const cup = { ...cupFixture(0, 1, 'soak', 'bathhouse'), id: 'gp-leg-1', revision: 'rev-leg-1', eligible: true, runId: 'run-leg-1' };
      const cupRaw = JSON.stringify(cup);
      await t.page.evaluate(([k, ck, s, c]) => {
        localStorage.setItem(k, s);
        localStorage.setItem(ck, c);
      }, [KEY, CUP_KEY, unlockedSave(), cupRaw]);
      await reloadReady(t);

      // Resume saved cup from round 0 -> lands on standings after race 1 of 4
      await t.page.locator('[data-act="continueCup"]').click();
      await t.waitFrames(3);
      const before = await t.page.evaluate(() => ({ screen: document.body.dataset.screen, round: window.TR_APP.App.gp?.round, recorded: window.TR_APP.App.gp?.recorded }));
      t.equal(before.screen, 'standings', 'resumed cup opens standings');
      t.equal(before.round, 0, 'starts at round 0');
      t.equal(before.recorded, 0, 'round 0 recorded');

      // Intercept race 2 pack (track-park-avenue.js): hold 1st request, then abort; allow 2nd request
      let hits = 0;
      const firstGate = makeGate();
      const firstSeen = makeGate();
      await t.page.route('**/assets/track-park-avenue.js', async (route) => {
        hits++;
        if (hits === 1) {
          firstSeen.release();
          await firstGate.promise;
          await route.abort();
        } else {
          await route.continue();
        }
      });

      try {
        // Trigger Next race, then spam click, held Enter repeat, and gamepad A while pending
        await t.page.locator('[data-act="nextRace"]').click();
        await firstSeen.promise;

        // Repeat activations while in flight must all be ignored
        await t.page.locator('[data-act="nextRace"]').click({ force: true });
        await t.page.evaluate(() => {
          const b = document.querySelector('[data-act="nextRace"]');
          if (b) {
            b.focus();
            for (let i = 0; i < 4; i++) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', repeat: true, bubbles: true, cancelable: true }));
          }
          // Gamepad A while busy
          window.TR_APP.App.screens.nav({ ok: true });
        });
        await t.waitFrames(3);

        const duringPending = await t.page.evaluate(() => ({
          round: window.TR_APP.App.gp?.round,
          screen: document.body.dataset.screen,
          busy: document.querySelector('#screens')?.firstElementChild?.getAttribute('aria-busy'),
        }));
        t.equal(duringPending.round, 0, 'round stays 0 while race 2 pack is loading');
        t.equal(duringPending.screen, 'standings', 'stays on standings while loading');
        t.equal(duringPending.busy, 'true', 'panel marks aria-busy while pending');
        t.equal(hits, 1, 'only one network request issued despite repeated activations');

        // Reject first load -> round remains 0, cup checkpoint intact, Retry focused
        firstGate.release();
        await t.page.waitForSelector('[data-load-error] [data-load-retry]', { timeout: 10000 });
        await t.waitFrames(2);
        const afterFail = await t.page.evaluate((ck) => ({
          round: window.TR_APP.App.gp?.round,
          recorded: window.TR_APP.App.gp?.recorded,
          cupRaw: localStorage.getItem(ck),
          screen: document.body.dataset.screen,
          errText: document.querySelector('[data-load-error]')?.textContent || '',
          retryFocused: !!document.activeElement?.hasAttribute('data-load-retry'),
        }), CUP_KEY);
        t.equal(afterFail.round, 0, 'failed load keeps round at 0');
        t.equal(afterFail.recorded, 0, 'failed load keeps recorded at 0');
        t.equal(afterFail.cupRaw, cupRaw, 'saved round-1 cup checkpoint remains intact');
        t.equal(afterFail.screen, 'standings', 'remains on standings after failure');
        t.equal(afterFail.retryFocused, true, 'Retry button focused after failure');
        t.expect(/Park Avenue/i.test(afterFail.errText), 'error names failed course: ' + afterFail.errText);
        await t.shot('b08-one-leg-fail-retry');

        // Retry with working pack -> starts race 2 (park-avenue, round === 1) with standings grid and seed + 17
        await t.page.locator('[data-load-retry]').click();
        await t.page.waitForFunction(() => document.body.dataset.scene === 'race' && window.TR_APP.App.raceOpts?.track === 'park-avenue', null, { timeout: 15000 });
        await t.waitIdle(8000);
        const leg2 = await t.page.evaluate(() => ({
          round: window.TR_APP.App.gp?.round,
          recorded: window.TR_APP.App.gp?.recorded,
          track: window.TR_APP.App.raceOpts?.track,
          seed: window.TR_APP.App.raceOpts?.seed,
          gridOrder: window.TR_APP.App.race?.karts?.map((k) => k.team),
          expectedOrder: Object.values(window.TR_APP.App.gp.table).sort((a, b) => b.points - a.points || b.bribes - a.bribes).map((r) => r.team),
          errGone: document.querySelectorAll('[data-load-error]').length,
        }));
        t.equal(leg2.round, 1, 'committed to round 1 only after load succeeded');
        t.equal(leg2.recorded, 0, 'leg 2 not yet recorded before finish');
        t.equal(leg2.track, 'park-avenue', 'loaded race 2 course park-avenue');
        t.equal(leg2.seed, cup.seed + 17, 'seed advanced by +17 once');
        t.equal(JSON.stringify(leg2.gridOrder), JSON.stringify(leg2.expectedOrder), 'grid follows standings order');
        t.equal(leg2.errGone, 0, 'load error cleared after retry succeeds');
        t.equal(hits, 2, 'retry fetched pack once more (2 total)');

        // Finish race 2 -> advances once to round 1, partial cup does NOT qualify for trophy
        await t.page.evaluate(async () => {
          __game.pause();
          const app = TR_APP.App, r = app.race, k = r.karts[r.player], p = app.track.point(0.1, 0);
          r.phase = 'race'; r.time = 201;
          Object.assign(k, { x: p.x, y: p.y, z: p.z, s: app.track.length - 0.02, lap: 3, lapMax: 3, cpNext: app.track.cps.length });
          __game.step(780);
          await app.settling;
        });
        await t.page.waitForSelector('[data-act="standingsGo"]', { timeout: 10000 });
        await t.page.locator('[data-act="standingsGo"]').click();
        await t.waitFrames(2);
        const afterLeg2 = await t.page.evaluate((ck) => {
          const saved = JSON.parse(localStorage.getItem(ck));
          return {
            round: window.TR_APP.App.gp?.round,
            recorded: window.TR_APP.App.gp?.recorded,
            savedRound: saved?.round,
            hasTrophyBtn: !!document.querySelector('[data-act="trophy"]'),
            hasNextBtn: !!document.querySelector('[data-act="nextRace"]'),
          };
        }, CUP_KEY);
        t.equal(afterLeg2.round, 1, 'round is 1 after race 2');
        t.equal(afterLeg2.recorded, 1, 'recorded advanced once to 1');
        t.equal(afterLeg2.savedRound, 1, 'saved checkpoint advanced once to round 1');
        t.equal(afterLeg2.hasTrophyBtn, false, 'partial cup (2 of 4) never offers trophy');
        t.equal(afterLeg2.hasNextBtn, true, 'offers Next race for leg 3');
      } finally {
        await t.page.unroute('**/assets/track-park-avenue.js');
      }
    },
  },
  {
    name: 'w1-b08 flow-cancel-load: leaving via Back cancels pending Row, Trial, Controls, and Course loads without stale screen or focus theft',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      // Ensure track-bathhouse-row.js is never served from HTTP memory cache when re-fetched for Row cancel test
      const cdp = await t.page.context().newCDPSession(t.page);
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      try {
        await t.page.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, unlockedSave()]);
        await reloadReady(t);

        // Helper: hold a script URL, trigger action, go Back + navigate to quick/teams, release script, verify no stale navigation or focus theft
        const checkCancel = async (label, urlPattern, setupAndTrigger, afterBack) => {
          const seen = makeGate();
          const release = makeGate();
          await t.page.route(urlPattern, async (route) => {
            seen.release();
            await release.promise;
            await route.continue();
          });
          try {
            await setupAndTrigger();
            await seen.promise;
            await afterBack();
            const beforeRelease = await t.page.evaluate(() => ({
              scene: document.body.dataset.scene,
              screen: document.body.dataset.screen,
              mode: window.TR_APP.App.flow?.mode || null,
              activeAct: document.activeElement?.dataset?.act || document.activeElement?.tagName || '',
            }));
            release.release();
            await t.waitFrames(6);
            const afterRelease = await t.page.evaluate(() => ({
              scene: document.body.dataset.scene,
              screen: document.body.dataset.screen,
              mode: window.TR_APP.App.flow?.mode || null,
              activeAct: document.activeElement?.dataset?.act || document.activeElement?.tagName || '',
            }));
            t.equal(afterRelease.scene, beforeRelease.scene, `${label}: late completion did not change scene`);
            t.equal(afterRelease.screen, beforeRelease.screen, `${label}: late completion did not hijack screen`);
            t.equal(afterRelease.mode, beforeRelease.mode, `${label}: late completion did not alter flow mode`);
            t.equal(afterRelease.activeAct, beforeRelease.activeAct, `${label}: late completion did not steal focus`);
          } finally {
            await t.page.unroute(urlPattern);
          }
        };

        // 1) Row load cancelled on Back -> re-enter teams in quick mode
        await checkCancel('Row', '**/assets/track-bathhouse-row.js', async () => {
          await t.page.locator('[data-act="row"]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-act="teamOk"]').click();
          await t.waitFrames(2);
          await t.page.evaluate(() => { delete window.TR_PACKS['track-bathhouse-row']; });
          await t.page.locator('[data-act="cls"][data-id="soak"]').click();
        }, async () => {
          await t.page.locator('[data-back]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-back]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-act="quick"]').click();
          await t.waitFrames(2);
        });

        // 2) Time Trial par load cancelled on Back -> re-enter teams in quick mode
        await checkCancel('Time Trial par', '**/assets/par-ghosts.js', async () => {
          await t.page.locator('[data-back]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-act="timetrial"]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-act="teamOk"]').click();
        }, async () => {
          await t.page.locator('[data-back]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-act="quick"]').click();
          await t.waitFrames(2);
        });

        // 3) Controls teach.js load cancelled on Done/Back -> return to title
        await checkCancel('Controls', '**/assets/teach.js', async () => {
          await t.page.locator('[data-back]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-act="settings"]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-act="controls"]').click();
        }, async () => {
          await t.page.locator('[data-back]').click();
          await t.waitFrames(2);
        });

        // 4) Course start cancelled on Back -> return to classes
        await checkCancel('Course start', '**/assets/track-park-avenue.js', async () => {
          await t.page.locator('[data-act="quick"]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-act="teamOk"]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-act="cls"][data-id="soak"]').click();
          await t.waitFrames(2);
          await t.page.locator('[data-act="course"][data-id="park-avenue"]').click();
        }, async () => {
          await t.page.locator('[data-back]').click();
          await t.waitFrames(2);
        });
      } finally {
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
        await cdp.detach().catch(() => {});
      }
    },
  },
  {
    name: 'w1-b08 w5-feature-retry: teach.js & par-ghosts.js failures recover via single-flight Retry without reload while Quick Race stays playable',
    viewports: ['desktop', 'mobile'],
    allowConsoleErrors: true,
    async run(t) {
      await t.page.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, unlockedSave()]);
      await reloadReady(t);

      // Part A: Controls (assets/teach.js) — 1st request aborts, 2nd returns 200 empty JS, 3rd held & double-retried (1 req), then succeeds
      let teachHits = 0;
      const teachHold = makeGate();
      const teachSeen = makeGate();
      await t.page.route('**/assets/teach.js', async (route) => {
        teachHits++;
        if (teachHits === 1) return route.abort();
        if (teachHits === 2) return route.fulfill({ status: 200, contentType: 'application/javascript', body: '// empty invalid teach' });
        if (teachHits === 3) {
          teachSeen.release();
          await teachHold.promise;
          return route.continue();
        }
        return route.continue();
      });

      try {
        await t.page.locator('[data-act="settings"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="controls"]').click();
        await t.page.waitForSelector('[data-load-error] [data-load-retry]', { timeout: 5000 });
        await t.waitFrames(2);
        const err1 = await t.page.evaluate(() => ({
          text: document.querySelector('[data-load-error]')?.textContent || '',
          retryFocused: !!document.activeElement?.hasAttribute('data-load-retry'),
          screen: document.body.dataset.screen,
        }));
        t.expect(/Controls/i.test(err1.text), 'Controls failure names feature: ' + err1.text);
        t.equal(err1.retryFocused, true, 'Controls Retry focused');
        t.equal(err1.screen, 'settings', 'stays on settings');

        // 2nd attempt: 200 empty script must NOT be cached as success
        await t.page.locator('[data-load-retry]').click();
        await t.page.waitForSelector('[data-load-error] [data-load-retry]', { timeout: 5000 });
        await t.waitFrames(2);
        t.equal(teachHits, 2, '200 empty teach.js rejected and released promise');
        t.equal(await t.page.evaluate(() => document.body.dataset.screen), 'settings', 'still on settings after empty teach.js');

        // 3rd attempt: hold pending, click Retry twice -> only 1 request, then allow valid file -> Controls opens once
        await t.page.locator('[data-load-retry]').click();
        await teachSeen.promise;
        await t.page.locator('[data-load-retry]').click({ force: true });
        await t.waitFrames(2);
        t.equal(teachHits, 3, 'double-activating Retry shares single in-flight teach.js request');
        teachHold.release();
        await t.page.waitForFunction(() => document.body.dataset.screen === 'controls', null, { timeout: 5000 });
        t.equal(teachHits, 3, 'Controls opened without extra fetch or reload');
        await t.page.locator('[data-back]').click();
        await t.waitFrames(2);
      } finally {
        await t.page.unroute('**/assets/teach.js');
      }

      // Part B: Time Trial par (assets/par-ghosts.js) — abort, then 200 empty, verify Quick Race still works, then Retry succeeds once
      let parHits = 0;
      const parHold = makeGate();
      const parSeen = makeGate();
      await t.page.route('**/assets/par-ghosts.js', async (route) => {
        parHits++;
        if (parHits === 1) return route.abort();
        if (parHits === 2) return route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.TR_PAR = {};' });
        if (parHits === 3) {
          parSeen.release();
          await parHold.promise;
          return route.continue();
        }
        return route.continue();
      });

      try {
        await t.page.locator('[data-back]').click(); // settings -> title
        await t.waitFrames(2);
        await t.page.locator('[data-act="timetrial"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="teamOk"]').click();
        await t.page.waitForSelector('[data-load-error] [data-load-retry]', { timeout: 5000 });
        await t.waitFrames(2);
        const parErr = await t.page.evaluate(() => ({
          text: document.querySelector('[data-load-error]')?.textContent || '',
          retryFocused: !!document.activeElement?.hasAttribute('data-load-retry'),
          screen: document.body.dataset.screen,
          hasMedalTargets: document.querySelectorAll('.tgt').length,
        }));
        t.expect(/Time Trial/i.test(parErr.text) && /Medals unavailable/i.test(parErr.text), 'Time Trial error explains medals unavailable: ' + parErr.text);
        t.equal(parErr.retryFocused, true, 'Time Trial Retry focused');
        t.equal(parErr.screen, 'teams', 'stays on teams without advertising unavailable medals');
        t.equal(parErr.hasMedalTargets, 0, 'no unavailable medal targets shown');
        await t.shot('b08-feature-retry-par');

        // 2nd attempt: 200 empty TR_PAR rejected
        await t.page.locator('[data-load-retry]').click();
        await t.page.waitForSelector('[data-load-error] [data-load-retry]', { timeout: 5000 });
        t.equal(parHits, 2, 'empty TR_PAR rejected and released');

        // Verify unrelated Quick Race remains playable via Back
        await t.page.locator('[data-back]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="quick"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="teamOk"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="cls"][data-id="soak"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="course"][data-id="bathhouse-row"]').click();
        await t.page.waitForFunction(() => document.body.dataset.scene === 'race', null, { timeout: 8000 });
        await t.game('scene', 'title');
        await t.waitFrames(2);

        // Return to Time Trial -> hold 3rd request, double-activate teamOk -> single request -> release -> Trial courses opens with real Gold/Silver/Bronze
        await t.page.locator('[data-act="timetrial"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="teamOk"]').click();
        await parSeen.promise;
        await t.page.locator('[data-act="teamOk"]').click({ force: true });
        await t.waitFrames(2);
        t.equal(parHits, 3, 'double-activation shares single par-ghosts.js request');
        parHold.release();
        await t.page.waitForFunction(() => document.body.dataset.screen === 'courses', null, { timeout: 5000 });
        t.expect(await t.page.locator('.tgt').count() >= 8, 'Time Trial courses screen shows valid medal targets once loaded');
      } finally {
        await t.page.unroute('**/assets/par-ghosts.js');
      }
    },
  },
  {
    name: 'w1-b08 qa6_defer: delayed course & model loads with existing Continue cup, Back + crew switch, failure preserves slot, retry succeeds cleanly',
    viewports: ['desktop'],
    allowConsoleErrors: true,
    async run(t) {
      const cdp = await t.page.context().newCDPSession(t.page);
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      const existingCup = { ...cupFixture(1, 1, 'soak', 'bathhouse'), id: 'gp-keep-1', revision: 'rev-keep-1', eligible: true, runId: 'run-keep-1' };
      const existingRaw = JSON.stringify(existingCup);
      await t.page.evaluate(([k, ck, s, c]) => {
        localStorage.setItem(k, s);
        localStorage.setItem(ck, c);
      }, [KEY, CUP_KEY, unlockedSave(), existingRaw]);
      await reloadReady(t);

      let trkHits = 0, failModel = false;
      const trkGate1 = makeGate(), trkSeen1 = makeGate();
      await t.page.route('**/assets/track-hs-mountain.js', async (route) => {
        trkHits++;
        if (trkHits === 1) { trkSeen1.release(); await trkGate1.promise; return route.continue(); }
        return route.continue();
      });
      await t.page.route('**/assets/models-mountain.js', async (route) => {
        if (failModel) { failModel = false; return route.abort(); }
        return route.continue();
      });

      try {
        // Choose crew A (engine-six), enter Ouachita Cup -> replaceCup prompt -> Start new cup (delays track-hs-mountain.js)
        await t.page.locator('[data-act="gp"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="teamOk"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="cls"][data-id="soak"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="cup"][data-id="ouachita"]').click();
        await t.waitFrames(2);
        t.equal(await t.page.evaluate(() => document.body.dataset.screen), 'replaceCup', 'replaceCup shown when Continue slot exists');

        await t.page.locator('[data-act="cupNew"][data-id="ouachita"]').click();
        await trkSeen1.promise;
        // Double-activate cupNew while pending
        await t.page.locator('[data-act="cupNew"][data-id="ouachita"]').click({ force: true });
        await t.waitFrames(2);
        t.equal(trkHits, 1, 'double-activate cupNew did not start second request');

        // Go Back during pending load, re-enter GP with DIFFERENT crew (gator-gang), release old request LAST
        await t.page.locator('[data-back]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="gp"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="team"][data-id="gator-gang"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="teamOk"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="cls"][data-id="soak"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="cup"][data-id="ouachita"]').click();
        await t.waitFrames(2);

        // Release old track request while sitting on replaceCup -> must NOT hijack screen or start old crew's race
        trkGate1.release();
        await t.waitFrames(5);
        t.equal(await t.page.evaluate(() => document.body.dataset.screen), 'replaceCup', 'old request completion did not hijack replaceCup');
        t.equal(await t.page.evaluate(() => document.body.dataset.scene), 'title', 'old request did not start a race');

        // Clear any mountain model loaded by the abandoned request and arm a one-shot failure on models-mountain.js
        await t.page.evaluate(() => { if (window.TR_MODELS2) delete window.TR_MODELS2['hs-tower']; });
        failModel = true;

        // Confirm Start new cup with gator-gang -> models-mountain.js fails ONCE -> old Continue slot must survive!
        await t.page.locator('[data-act="cupNew"][data-id="ouachita"]').click();
        await t.page.waitForSelector('[data-load-error] [data-load-retry]', { timeout: 10000 });
        await t.waitFrames(2);
        const afterModelFail = await t.page.evaluate((ck) => ({
          cupRaw: localStorage.getItem(ck),
          gp: window.TR_APP.App.gp ?? null,
          scene: document.body.dataset.scene,
          screen: document.body.dataset.screen,
        }), CUP_KEY);
        t.equal(afterModelFail.cupRaw, existingRaw, 'existing Continue slot survives failed new cup load');
        t.equal(afterModelFail.gp, null, 'App.gp not committed on failure');
        t.equal(afterModelFail.scene, 'title', 'did not enter race scene on model pack failure');

        // Retry -> models-mountain.js succeeds -> race starts with latest crew (gator-gang) and single active loop
        await t.page.locator('[data-load-retry]').click();
        await t.page.waitForFunction(() => document.body.dataset.scene === 'race' && window.TR_APP.App.raceOpts?.track === 'hs-mountain', null, { timeout: 10000 });
        await t.waitIdle(8000);
        const started = await t.page.evaluate(() => ({
          team: window.TR_APP.App.raceOpts?.team,
          track: window.TR_APP.App.raceOpts?.track,
          gpCup: window.TR_APP.App.gp?.cup,
          gpRound: window.TR_APP.App.gp?.round,
          karts: window.TR_APP.App.race?.karts?.length,
        }));
        t.equal(started.team, 'gator-gang', 'retry launches with latest chosen crew gator-gang');
        t.equal(started.track, 'hs-mountain', 'launched Ouachita leg 1');
        t.equal(started.gpCup, 'ouachita', 'App.gp committed for ouachita');
        t.equal(started.gpRound, 0, 'starts at round 0');
        t.equal(started.karts, 8, 'single valid 8-kart race active');
        await t.shot('b08-qa6-defer-retry-ok');
      } finally {
        await t.page.unroute('**/assets/track-hs-mountain.js');
        await t.page.unroute('**/assets/models-mountain.js');
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
        await cdp.detach().catch(() => {});
      }
    },
  },
];
