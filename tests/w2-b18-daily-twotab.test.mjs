// W2-B18 (W1-S4-10): Two-tab simultaneous hosted Daily Race across local midnight:
// stale slower finish preserves better local result, awards streak once, shares its own
// slower elapsed ms with distinct stable runId, then fresh next-day Daily advances streak to 2.
const SAVE_KEY = 'hsg-tub-rally-v1';

async function waitEval(target, fn, arg, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await target.evaluate(fn, arg)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('waitEval timed out: ' + fn.toString().slice(0, 120));
}

async function mountHosted(page, gameUrl) {
  const host = new URL('./play/tub-rally/', gameUrl).href;
  await page.route(host, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<style>body{margin:0}iframe{border:0;width:100vw;height:100vh}</style>' +
      '<script>window.msg=[];window.addEventListener("message",e=>{' +
      'if(e.source===document.querySelector("iframe").contentWindow&&e.origin===location.origin&&e.data?.channel==="hsg-scores-v1")msg.push(e.data);' +
      '});</script><iframe name="game" src="' + gameUrl + '"></iframe>',
  }));
  await page.bringToFront();
  await page.goto(host);
  const f = page.frame({ name: 'game' });
  await waitEval(f, () => !!window.__game?.isIdle(), undefined, 45000);
  const post = (type) => page.evaluate((t) => frames[0].postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: t }, location.origin), type);
  await waitEval(page, () => window.msg.some((m) => m.type === 'hello'), undefined, 10000);
  await post('ready');
  const setLocalTime = async (stamp) => page.clock.setFixedTime(new Date(await f.evaluate((v) => new Date(v).getTime(), stamp)));
  return { f, post, setLocalTime };
}

async function press(pg, f, sel) {
  await pg.bringToFront();
  await waitEval(f, (s) => !!document.querySelector(s), sel, 10000);
  await f.evaluate((s) => document.querySelector(s).focus(), sel);
  await pg.keyboard.press('Enter');
}

async function driveToFinish(page, f, delayTicks = 0) {
  await page.bringToFront();
  await waitEval(f, () => window.__game.getState().race?.laps === 2, undefined, 20000);
  await f.evaluate((delay) => {
    window.focus();
    const g = window.__game;
    g.pause();
    g.step(195 + delay);
  }, delayTicks);
  const kb = page.keyboard;
  let turn = '';
  await kb.down('ArrowUp');
  try {
    for (let n = 0; n < 3500; n++) {
      const steer = await f.evaluate(() => {
        const g = window.__game;
        if (g.step(6).race.phase === 'done') return null;
        return g.act('aiHint')?.steer || 0;
      });
      if (steer === null) break;
      const nextTurn = steer < -0.25 ? 'ArrowLeft' : steer > 0.25 ? 'ArrowRight' : '';
      if (turn !== nextTurn) {
        if (turn) await kb.up(turn);
        if (nextTurn) await kb.down(nextTurn);
        turn = nextTurn;
      }
    }
  } finally {
    await kb.up('ArrowUp');
    if (turn) await kb.up(turn);
  }
  await waitEval(f, () => window.__game.getState().screen === 'results', undefined, 20000);
}

export const tests = [{
  name: 'midnight two-tab: stale slower finish keeps better local result, one streak credit, own share ms, then next day',
  viewports: ['desktop'],
  async run(t) {
    const pageA = t.page, gameUrl = pageA.url();
    const pageB = await pageA.context().newPage();
    try {
      const started = '2026-12-31', next = '2027-01-01';
      // Mount BOTH hosted tabs before fixing browser clocks
      const A = await mountHosted(pageA, gameUrl);
      const B = await mountHosted(pageB, gameUrl);

      // Start the 2026-12-31 Daily cleanly in BOTH tabs before midnight
      await pageA.bringToFront();
      await A.setLocalTime(started + 'T23:59:55');
      await press(pageA, A.f, '[data-act=daily]');
      await press(pageA, A.f, '[data-act=dailyGo]');
      await waitEval(A.f, () => window.__game.getState().race?.laps === 2, undefined, 20000);
      await A.f.evaluate(() => window.__game.pause());

      await pageB.bringToFront();
      await B.setLocalTime(started + 'T23:59:55');
      await press(pageB, B.f, '[data-act=daily]');
      await press(pageB, B.f, '[data-act=dailyGo]');
      await waitEval(B.f, () => window.__game.getState().race?.laps === 2, undefined, 20000);
      await B.f.evaluate(() => window.__game.pause());

      // Tab A finishes cleanly first (fast, zero start delay)
      await driveToFinish(pageA, A.f, 0);
      const endA = await A.f.evaluate((k) => ({
        row: window.__game.getState().race.results.find((x) => x.human),
        sv: JSON.parse(localStorage.getItem(k)),
      }), SAVE_KEY);
      await press(pageA, A.f, '[data-score=share]');
      await waitEval(pageA, () => window.msg.filter((m) => m.type === 'share').length === 1, undefined, 8000);
      await A.post('closed');
      await waitEval(A.f, () => !document.querySelector('#screens').inert, undefined, 8000);
      const [shareA] = await pageA.evaluate(() => msg.filter((m) => m.type === 'share'));
      t.equal(shareA.dimensions.date, started, 'tab A shares start date');
      t.equal(shareA.value, Math.round(endA.row.time * 1000), 'tab A shares own time');

      // Cross midnight before Tab B finishes (5s start delay -> Tab B finishes cleanly but slower)
      await A.setLocalTime(next + 'T00:00:10');
      await B.setLocalTime(next + 'T00:00:10');
      await driveToFinish(pageB, B.f, 300);
      const endB = await B.f.evaluate((k) => ({
        d: window.__game.getState().daily,
        row: window.__game.getState().race.results.find((x) => x.human),
        sv: JSON.parse(localStorage.getItem(k)),
      }), SAVE_KEY);
      t.equal(endB.d?.date, started, 'stale tab B keeps original start date');
      t.equal(endB.sv.daily[started].place, endA.sv.daily[started].place, 'better local place preserved');
      t.equal(endB.sv.daily[started].time, endA.sv.daily[started].time, 'better local time preserved');
      t.expect(!endB.sv.daily[next], 'no next-day entry yet');
      t.equal(endB.sv.dailyStreak.n, 1, 'daily prize/streak awarded once across both tabs');
      t.equal(endB.sv.stats.races, 2, 'both completed runs recorded');

      // Tab B shares its OWN elapsed time (never Tab A's) and reuses its own runId on retry
      for (let i = 0; i < 2; i++) {
        await press(pageB, B.f, '[data-score=share]');
        await waitEval(pageB, (idx) => window.msg.filter((m) => m.type === 'share').length === idx + 1, i, 8000);
        await B.post('closed');
        await waitEval(B.f, () => !document.querySelector('#screens').inert, undefined, 8000);
      }
      const [shareB1, shareB2] = await pageB.evaluate(() => msg.filter((m) => m.type === 'share'));
      t.equal(shareB1.dimensions.date, started, 'stale tab B shares original start date');
      t.equal(shareB1.value, Math.round(endB.row.time * 1000), 'stale tab B shares its own elapsed time');
      t.expect(shareB1.value > shareA.value, 'tab B slower time distinct from tab A');
      t.equal(shareB1.runId, shareB2.runId, 'tab B retry keeps original runId');
      t.expect(shareB1.runId !== shareA.runId, 'tab B runId distinct from tab A');
      await pageB.close();

      // Start fresh next-day challenge on Tab A -> gets 2027-01-01 date, streak 2, and brand new runId
      await press(pageA, A.f, '[data-act=quit]');
      await waitEval(A.f, () => window.__game.getState().screen === 'title', undefined, 10000);
      await press(pageA, A.f, '[data-act=daily]');
      await waitEval(A.f, () => window.__game.getState().screen === 'daily', undefined, 10000);
      await press(pageA, A.f, '[data-act=dailyGo]');
      await driveToFinish(pageA, A.f, 0);
      await press(pageA, A.f, '[data-score=share]');
      await waitEval(pageA, () => window.msg.filter((m) => m.type === 'share').length === 2, undefined, 8000);
      await A.post('closed');
      await waitEval(A.f, () => !document.querySelector('#screens').inert, undefined, 8000);
      const shareNext = await pageA.evaluate(() => msg.filter((m) => m.type === 'share')[1]);
      const svFinal = await A.f.evaluate((k) => JSON.parse(localStorage.getItem(k)), SAVE_KEY);
      t.equal(shareNext.dimensions.date, next, 'next-day run uses new local date');
      t.expect(shareNext.runId !== shareA.runId, 'next-day run gets fresh runId');
      t.equal(svFinal.dailyStreak.n, 2, 'consecutive next-day run advances streak to 2');
      t.expect(!!svFinal.daily[started] && !!svFinal.daily[next], 'both days persisted independently');
    } finally {
      if (!pageB.isClosed()) await pageB.close();
    }
  },
}];
