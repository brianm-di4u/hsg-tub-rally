// W3-B07 (W6-P-N01 / quick-class-through-sibling-write):
// Two real same-origin browser tabs (Tab A framed inside same-origin mock portal parent, Tab B sibling page)
// verifying active Soak course comparison, setup toggle, Mirror unlock + 3-lap standard run, Results class display,
// quick-race score payload, Back return, and survival of Tab B's unrelated class preference and records across keyboard & touch.
import fs from 'node:fs';
import path from 'node:path';

const SAVE_KEY = 'hsg-tub-rally-v1';
const OUT_DIR = process.env.W3_B07_OUT || '';

async function saveShot(page, vp, name) {
  if (!OUT_DIR) return;
  const dir = path.join(OUT_DIR, vp);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

function makeProfile(overrides = {}) {
  return {
    v: 1,
    settings: {
      sound: false, music: false, ambience: false, volume: 0.6, musicVol: 1,
      res: 'native', quality: 'auto', autoPush: true, steerAssist: true,
      reducedMotion: false, hudScale: 1, keys: null, mirror: false, lefty: false,
      seenIntro: true, seenTips: [], raceLaps: 3, raceItems: true, raceRivals: 7, vibration: false,
      ...(overrides.settings || {}),
    },
    unlocked: {
      teams: [], cups: ['bathhouse'], classes: ['splash', 'soak'], mirror: false, rec: 2,
      ...(overrides.unlocked || {}),
    },
    best: {},
    bests: overrides.bests || {},
    trial: {},
    ghosts: {},
    cups: {},
    cupReceipts: {},
    daily: {},
    dailyStreak: { n: 0, last: '' },
    stats: { races: 0, wins: 0, gallonsSpilled: 0, bestStreak: 0 },
    lastTeam: 'engine-six',
    lastClass: 'soak',
    ...(overrides.top || {}),
  };
}

async function mountParent(page, gameUrl) {
  const parentUrl = new URL('./play/tub-rally/', gameUrl).href;
  await page.route(parentUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>html,body{margin:0;height:100%}iframe[name=rally]{display:block;border:0;width:100vw;height:100dvh}</style>' +
      '<script>window.received=[];' +
      'addEventListener("message",e=>{if(e.source===document.querySelector("iframe[name=rally]").contentWindow&&e.origin===location.origin){window.received.push(e.data);}});' +
      '</script><iframe name="rally" src="' + gameUrl + '"></iframe>',
  }));
  await page.goto(parentUrl);
  await page.waitForFunction(() => received.some((x) => x.type === 'hello'), null, { timeout: 15000 });
  const f = page.frame({ name: 'rally' });
  await f.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 15000 });
  const send = (type, extra = {}) => page.evaluate(([tp, ex]) => {
    frames.rally.postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: tp, ...ex }, location.origin);
  }, [type, extra]);
  await send('ready');
  return { f, send };
}

async function activate(page, frame, selector, mobile) {
  const loc = frame.locator(selector).first();
  await loc.waitFor({ state: 'visible', timeout: 10000 });
  if (mobile) {
    await loc.tap();
  } else {
    await loc.focus();
    await page.keyboard.press('Enter');
  }
}

async function waitSaved(frame) {
  await frame.evaluate(async () => { await window.TR_APP.App.saving; });
}

async function finishQuickRace(frame, maxChunks) {
  await frame.waitForFunction(() => window.__game.getState().scene === 'race' && window.__game.isIdle(), null, { timeout: 15000 });
  const liveMeta = await frame.evaluate(() => {
    const a = window.TR_APP.App;
    return {
      classId: a.race.classId,
      laps: a.race.laps,
      noItems: !!a.race.noItems,
      karts: a.race.karts.length,
      mirror: !!a.mirror,
      trackId: a.race.trackId,
    };
  });
  await frame.evaluate((limit) => {
    const a = window.TR_APP.App, g = window.__game;
    g.pause();
    for (let i = 0; i < limit && a.race.phase !== 'done'; i++) g.step(600);
  }, maxChunks);
  await frame.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 15000 });
  await frame.evaluate(async () => { await window.TR_APP.App.settling; });
  return liveMeta;
}

async function readProfile(frameOrPage) {
  return frameOrPage.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), SAVE_KEY);
}

async function readRowCourseCard(frame) {
  return frame.evaluate(() => ({
    modeNote: document.querySelector('.panel.courses .mode-note')?.textContent?.trim() || '',
    setupLabel: document.querySelector('.panel.courses .setup-toggle')?.textContent?.trim() || '',
    rowEm: document.querySelector('.panel.courses .ccard[data-id="bathhouse-row"] em')?.textContent?.trim() || '',
    mirrorOn: document.querySelector('.panel.courses [data-act="mirror"][data-v="true"]')?.getAttribute('aria-pressed') || null,
    mirrorOff: document.querySelector('.panel.courses [data-act="mirror"][data-v="false"]')?.getAttribute('aria-pressed') || null,
    aliasOk: window.TR_APP.App.screens.app.save === window.TR_APP.App.save,
    mergedLastClass: window.TR_APP.App.save.lastClass,
  }));
}

async function tabBSelectSplash(tabB, { alsoRivals3 = false } = {}) {
  await tabB.bringToFront();
  await tabB.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 15000 });
  const clickB = async (sel) => {
    const loc = tabB.locator(sel).first();
    await loc.waitFor({ state: 'visible', timeout: 10000 });
    await loc.click();
  };
  const scr = await tabB.evaluate(() => document.body.dataset.screen);
  if (scr === 'courses') {
    await clickB('[data-back]');
    await tabB.waitForFunction(() => document.body.dataset.screen === 'classes');
  } else {
    if (scr !== 'title') {
      await tabB.evaluate(() => window.__game.scene('title'));
      await tabB.waitForFunction(() => document.body.dataset.screen === 'title');
    }
    await clickB('[data-act="quick"]');
    await tabB.waitForFunction(() => document.body.dataset.screen === 'teams');
    await clickB('[data-act="teamOk"]');
    await tabB.waitForFunction(() => document.body.dataset.screen === 'classes');
  }
  await clickB('[data-act="cls"][data-id="splash"]');
  await tabB.waitForFunction(() => document.body.dataset.screen === 'courses');
  await tabB.evaluate(async () => { await window.TR_APP.App.saving; });
  if (alsoRivals3) {
    const tog = tabB.locator('[data-act="raceSetup"]');
    if (await tog.isVisible() && (await tog.getAttribute('aria-expanded')) !== 'true') await clickB('[data-act="raceSetup"]');
    await clickB('[data-act="raceOpt"][data-k="raceRivals"][data-v="3"]');
    await tabB.evaluate(async () => { await window.TR_APP.App.saving; });
  }
}

export const tests = [{
  name: 'W3-B07 W6-P-N01: two-tab Quick Race Soak survives sibling Splash writes across distinct bests, no records, Mirror 3-lap, Results, and quick-race score',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    const page = t.page, mobile = t.viewport === 'mobile';
    const gameUrl = page.url();
    const tabB = await page.context().newPage();
    try {
      await tabB.setViewportSize({ width: 320, height: 568 });
      const seedStorage = async (target, profile) => {
        await target.evaluate(([k, v]) => { localStorage.clear(); localStorage.setItem(k, JSON.stringify(v)); }, [SAVE_KEY, profile]);
      };
      const shareCount = () => page.evaluate(() => received.filter((m) => m.type === 'share').length);
      const lastShare = () => page.evaluate(() => received.filter((m) => m.type === 'share').slice(-1)[0]);
      const shareAndClose = async (f, prevN) => {
        await activate(page, f, '[data-score="share"]', mobile);
        await page.waitForFunction((want) => received.filter((m) => m.type === 'share').length === want, prevN + 1);
        await send('closed');
        await f.waitForFunction(() => document.activeElement?.matches('[data-score="share"]'));
        return lastShare();
      };

      // =====================================================================
      // SCENARIO 1: Distinct Splash & Soak Row bests + custom 1-lap run + Back return
      // =====================================================================
      await t.waitIdle(15000);
      await seedStorage(page, makeProfile({
        bests: {
          'bathhouse-row': {
            splash: { race: 165.432, lap: 54.1, team: 'engine-six', cls: 'splash' },
            soak: { race: 132.789, lap: 43.2, team: 'engine-six', cls: 'soak' },
          },
        },
      }));
      const { f, send } = await mountParent(page, gameUrl);
      await tabB.goto(gameUrl);
      await tabB.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 15000 });
      await page.bringToFront();

      // Tab A chooses Quick Race -> Engine Six -> Soak
      await activate(page, f, '[data-act="quick"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'teams');
      await activate(page, f, '[data-act="teamOk"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'classes');
      await activate(page, f, '[data-act="cls"][data-id="soak"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'courses');

      const s1Init = await readRowCourseCard(f);
      t.expect(/best 2:12\.79.*\(Soak\)/.test(s1Init.rowEm), 'S1 initial Row card shows Soak best: ' + s1Init.rowEm);

      // Tab B chooses Splash + writes unrelated raceRivals=3
      await tabBSelectSplash(tabB, { alsoRivals3: true });
      await page.bringToFront();
      const bSnap1 = await readProfile(tabB);
      t.equal(bSnap1.lastClass, 'splash', 'S1 Tab B wrote lastClass=splash');
      t.equal(bSnap1.settings.raceRivals, 3, 'S1 Tab B wrote unrelated raceRivals=3');

      // Tab A changes ONLY laps to 1 and toggles setup (narrow desktop exercises keyboard setup toggle too)
      if (!mobile) await page.setViewportSize({ width: 680, height: 620 });
      const tog1 = f.locator('[data-act="raceSetup"]');
      if (await tog1.isVisible() && (await tog1.getAttribute('aria-expanded')) !== 'true') {
        await activate(page, f, '[data-act="raceSetup"]', mobile);
        await f.waitForFunction(() => document.querySelector('[data-act="raceSetup"]')?.getAttribute('aria-expanded') === 'true');
      }
      await activate(page, f, '[data-act="raceOpt"][data-k="raceLaps"][data-v="1"]', mobile);
      await waitSaved(f);
      if (await tog1.isVisible()) {
        const was1 = (await tog1.getAttribute('aria-expanded')) === 'true';
        await activate(page, f, '[data-act="raceSetup"]', mobile);
        await f.waitForFunction((want) => document.querySelector('[data-act="raceSetup"]')?.getAttribute('aria-expanded') === String(want), !was1);
        await activate(page, f, '[data-act="raceSetup"]', mobile);
        await f.waitForFunction((want) => document.querySelector('[data-act="raceSetup"]')?.getAttribute('aria-expanded') === String(want), was1);
      }
      if (!mobile) {
        await page.setViewportSize({ width: 1280, height: 800 });
        await f.evaluate(() => { const s = document.querySelector('.panel.courses .sheet'); if (s) s.scrollTop = 0; });
      }

      const s1After = await readRowCourseCard(f);
      t.log('S1 courses after sibling Splash + 1-lap', JSON.stringify(s1After));
      t.equal(s1After.aliasOk, true, 'S1 Screens preserves original App.save alias');
      t.equal(s1After.mergedLastClass, 'splash', 'S1 save.js adopted fresh lastClass=splash');
      t.expect(/best 2:12\.79.*\(Soak\)/.test(s1After.rowEm), 'S1 Row card keeps Soak best (never Splash): ' + s1After.rowEm);
      t.expect(!/2:45\.43|\(Splash\)|no Splash time yet/.test(s1After.rowEm), 'S1 Row card has zero Splash leakage');
      t.expect(/Soak · Custom setup/.test(s1After.modeNote), 'S1 mode note keeps Soak + custom: ' + s1After.modeNote);
      t.equal(s1After.setupLabel, 'Race setup: 1 lap · Items on · 7 rivals', 'S1 setup keeps pinned 7 rivals');
      await saveShot(page, t.viewport, 'w3-b07-courses-distinct-bests');

      // Back navigation check: courses -> Back to classes -> focus returns to Soak -> re-enter courses keeps Soak best & 1-lap
      await activate(page, f, '[data-back]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'classes');
      t.equal(await f.evaluate(() => document.activeElement?.dataset?.id), 'soak', 'Back from courses after sibling Splash keeps focus on Soak');
      await activate(page, f, '[data-act="cls"][data-id="soak"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'courses');
      // Re-assert Tab A keeps Soak & 1-lap, and re-apply Tab B Splash so launch also runs with merged lastClass=splash
      const backCard = await readRowCourseCard(f);
      t.expect(/best 2:12\.79.*\(Soak\)/.test(backCard.rowEm) && /1 lap/.test(backCard.setupLabel), 'Returning to courses keeps Soak record and 1-lap setup: ' + JSON.stringify(backCard));
      await tabBSelectSplash(tabB, { alsoRivals3: true });
      await page.bringToFront();

      // Enter Bathhouse Row, finish 1-lap run, verify Results & quick-race score payload
      await activate(page, f, '[data-act="course"][data-id="bathhouse-row"]', mobile);
      const live1 = await finishQuickRace(f, 35);
      t.equal(live1, { classId: 'soak', laps: 1, noItems: false, karts: 8, mirror: false, trackId: 'bathhouse-row' }, 'S1 live race starts pinned Soak 1-lap 7-rival');

      const res1 = await f.evaluate(() => ({
        sub: document.querySelector('.panel.results .sub')?.textContent?.trim() || '',
        summary: document.getElementById('finish-summary')?.textContent?.trim() || '',
        human: window.__game.getState().race.results.find((x) => x.human),
      }));
      t.log('S1 results', JSON.stringify(res1));
      t.expect(/Bathhouse Row · Soak · 1 lap.*custom setup, not kept as a record/.test(res1.sub), 'S1 Results subtitle names Soak + 1 lap + custom: ' + res1.sub);
      t.expect(/Custom · no local record/.test(res1.summary), 'S1 finish summary names Custom · no local record: ' + res1.summary);
      await saveShot(page, t.viewport, 'w3-b07-results-custom-1lap');

      const share1 = await shareAndClose(f, await shareCount());
      t.equal(share1.board, 'quick-race', 'S1 board is quick-race');
      t.equal(share1.dimensions, { track: 'bathhouse-row', class: 'soak', laps: '1', items: 'on', rivals: '7' }, 'S1 quick-race dimensions keep soak + pinned setup');
      t.equal(share1.value, Math.round(res1.human.time * 1000), 'S1 share value matches raw finish ms');

      const aSnap1 = await readProfile(f), bSnap1After = await readProfile(tabB);
      t.equal(aSnap1, bSnap1After, 'S1 Tab A and Tab B see identical shared profile');
      t.equal(aSnap1.bests['bathhouse-row'].soak.race, 132.789, 'S1 custom 1-lap left local standard Soak record intact');
      t.equal(aSnap1.bests['bathhouse-row'].splash.race, 165.432, 'S1 B Splash record survived');
      t.equal(aSnap1.lastClass, 'splash', 'S1 B lastClass=splash survived');
      t.equal(aSnap1.settings.raceRivals, 3, 'S1 B raceRivals=3 survived in storage');
      t.equal(aSnap1.settings.raceLaps, 1, 'S1 A raceLaps=1 persisted');

      // =====================================================================
      // SCENARIO 2: Neither record -> absence text stays "no Soak time yet"
      // =====================================================================
      await activate(page, f, '[data-act="quit"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'title');
      await seedStorage(tabB, makeProfile({ bests: {} }));

      await activate(page, f, '[data-act="quick"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'teams');
      await activate(page, f, '[data-act="teamOk"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'classes');
      await activate(page, f, '[data-act="cls"][data-id="soak"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'courses');
      t.expect(/no Soak time yet/.test((await readRowCourseCard(f)).rowEm), 'S2 initial Row card reports no Soak time yet');

      await tabBSelectSplash(tabB);
      await page.bringToFront();

      const tog2 = f.locator('[data-act="raceSetup"]');
      if (await tog2.isVisible() && (await tog2.getAttribute('aria-expanded')) !== 'true') {
        await activate(page, f, '[data-act="raceSetup"]', mobile);
        await f.waitForFunction(() => document.querySelector('[data-act="raceSetup"]')?.getAttribute('aria-expanded') === 'true');
      }
      await activate(page, f, '[data-act="raceOpt"][data-k="raceLaps"][data-v="1"]', mobile);
      await waitSaved(f);

      const s2After = await readRowCourseCard(f);
      t.log('S2 courses after sibling Splash + 1-lap (empty)', JSON.stringify(s2After));
      t.equal(s2After.mergedLastClass, 'splash', 'S2 save.js adopted fresh lastClass=splash');
      t.expect(/no Soak time yet/.test(s2After.rowEm), 'S2 Row card keeps no Soak time yet: ' + s2After.rowEm);
      t.expect(!/no Splash time yet/.test(s2After.rowEm), 'S2 Row card never says no Splash time yet');
      await saveShot(page, t.viewport, 'w3-b07-courses-no-records');

      await activate(page, f, '[data-act="course"][data-id="bathhouse-row"]', mobile);
      const live2 = await finishQuickRace(f, 35);
      t.equal(live2.classId, 'soak', 'S2 live race keeps Soak');
      t.equal(live2.laps, 1, 'S2 live race keeps 1 lap');
      const share2 = await shareAndClose(f, await shareCount());
      t.equal(share2.dimensions, { track: 'bathhouse-row', class: 'soak', laps: '1', items: 'on', rivals: '7' }, 'S2 quick-race dimensions keep soak');
      const aSnap2 = await readProfile(f);
      t.expect(!aSnap2.bests?.['bathhouse-row'], 'S2 custom 1-lap keeps local standard record empty');
      t.equal(aSnap2.lastClass, 'splash', 'S2 B lastClass=splash survived');

      // =====================================================================
      // SCENARIO 3: Valid Mirror unlock + Mirror edit + 3-lap standard run
      // =====================================================================
      await activate(page, f, '[data-act="quit"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'title');
      await seedStorage(tabB, makeProfile({
        unlocked: { teams: [], cups: ['bathhouse', 'ouachita'], classes: ['splash', 'soak', 'scald', 'boil'], mirror: true, rec: 2 },
        settings: { mirror: false, raceLaps: 3, raceItems: true, raceRivals: 7 },
        bests: {
          'bathhouse-row': {
            splash: { race: 165.432, lap: 54.1, team: 'engine-six', cls: 'splash' },
            soak: { race: 300.0, lap: 99.0, team: 'engine-six', cls: 'soak' },
          },
        },
      }));

      await activate(page, f, '[data-act="quick"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'teams');
      await activate(page, f, '[data-act="teamOk"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'classes');
      await activate(page, f, '[data-act="cls"][data-id="soak"]', mobile);
      await f.waitForFunction(() => document.body.dataset.screen === 'courses');

      await tabBSelectSplash(tabB);
      await page.bringToFront();

      await activate(page, f, '[data-act="mirror"][data-v="true"]', mobile);
      await waitSaved(f);
      const s3After = await readRowCourseCard(f);
      t.log('S3 courses after Mirror On + sibling Splash', JSON.stringify(s3After));
      t.equal(s3After.mirrorOn, 'true', 'S3 Mirror On selected');
      t.equal(s3After.mergedLastClass, 'splash', 'S3 save.js adopted fresh lastClass=splash');
      t.expect(/best 5:00\.00.*\(Soak\)/.test(s3After.rowEm), 'S3 Row card keeps Soak best after Mirror edit: ' + s3After.rowEm);
      t.expect(/Standard race \(counts for Soak records\)/.test(s3After.modeNote), 'S3 mode note keeps Standard Soak: ' + s3After.modeNote);
      await saveShot(page, t.viewport, 'w3-b07-courses-mirror-3lap');

      await activate(page, f, '[data-act="course"][data-id="bathhouse-row"]', mobile);
      const live3 = await finishQuickRace(f, 80);
      t.equal(live3, { classId: 'soak', laps: 3, noItems: false, karts: 8, mirror: true, trackId: 'bathhouse-row' }, 'S3 live race runs Soak 3-lap Mirror On');

      const res3 = await f.evaluate(() => ({
        sub: document.querySelector('.panel.results .sub')?.textContent?.trim() || '',
        summary: document.getElementById('finish-summary')?.textContent?.trim() || '',
        human: window.__game.getState().race.results.find((x) => x.human),
      }));
      t.log('S3 results', JSON.stringify(res3));
      t.expect(/Bathhouse Row · Soak · 3 laps/.test(res3.sub) && !/custom/i.test(res3.sub), 'S3 Results shows standard Soak 3-lap: ' + res3.sub);
      t.expect(/NEW RECORD/.test(res3.sub) && /New record/.test(res3.summary), 'S3 standard 3-lap sets new Soak record');
      await saveShot(page, t.viewport, 'w3-b07-results-standard-3lap');

      const share3 = await shareAndClose(f, await shareCount());
      t.equal(share3.board, 'quick-race', 'S3 board is quick-race');
      t.equal(share3.dimensions, { track: 'bathhouse-row', class: 'soak', laps: '3', items: 'on', rivals: '7' }, 'S3 quick-race dimensions keep soak + 3 laps');
      t.equal(share3.value, Math.round(res3.human.time * 1000), 'S3 share value matches raw finish ms');

      const aSnap3 = await readProfile(f), bSnap3 = await readProfile(tabB);
      t.equal(aSnap3, bSnap3, 'S3 Tab A and Tab B share identical profile');
      t.equal(aSnap3.bests['bathhouse-row'].soak.race, +res3.human.time.toFixed(3), 'S3 standard 3-lap updated Soak best');
      t.equal(aSnap3.bests['bathhouse-row'].soak.cls, 'soak', 'S3 updated best stored under soak');
      t.equal(aSnap3.bests['bathhouse-row'].splash.race, 165.432, 'S3 B Splash record survived untouched');
      t.equal(aSnap3.lastClass, 'splash', 'S3 B lastClass=splash survived untouched');
      t.equal(aSnap3.settings.mirror, true, 'S3 A explicit Mirror=true persisted');
    } finally {
      await tabB.close().catch(() => {});
    }
  },
}];
