// W2-B18 (W1-S4-10): Daily Race across local midnight in a same-origin mock parent:
// stale preview refresh, start-date Daily plan/best/streak/share runId across midnight,
// and debug act('date') local-only rejection. Zero external network calls.
import { dailyPlan } from '../src/js/daily.js';
import { TRACKS } from '../src/js/data/tracks.js';

const COURSES = TRACKS.filter((r) => !r.arena).map((r) => r.id);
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

async function driveToFinish(page, f) {
  await waitEval(f, () => window.__game.getState().race?.laps === 2, undefined, 15000);
  const startState = await f.evaluate(() => {
    window.focus();
    const g = window.__game;
    g.pause();
    g.step(195);
    return g.getState();
  });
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
  await waitEval(f, () => window.__game.getState().screen === 'results', undefined, 15000);
  return startState;
}

export const tests = [{
  name: 'midnight: stale preview refresh, daily plan/best/streak/share ID across midnight, and debug act(date) rejection',
  viewports: ['desktop'],
  async run(t) {
    const page = t.page, prev = '2026-12-30', started = '2026-12-31', next = '2027-01-01';
    const plan = dailyPlan(started, COURSES);
    const { f, post, setLocalTime } = await mountHosted(page, page.url());

    // 1. Stale preview opened before midnight refreshes to the new day before starting
    await setLocalTime(prev + 'T23:59:59');
    await f.locator('[data-act=daily]').click();
    await setLocalTime(started + 'T00:00:02');
    await f.locator('[data-act=dailyGo]').click();
    await waitEval(f, () => window.__game.getState().screen === 'daily');
    const refreshedText = await f.locator('.daily').textContent();
    t.expect(/new day/i.test(refreshedText), 'stale Daily preview refreshes with New day notice');

    // 2. Start 2026-12-31 Daily at 23:59:59, cross midnight to 2027-01-01, finish cleanly
    await setLocalTime(started + 'T23:59:59');
    await f.locator('[data-act=dailyGo]').click();
    await waitEval(f, () => window.__game.getState().race?.laps === 2, undefined, 15000);
    const s = await f.evaluate(() => { window.focus(); const g = window.__game; g.pause(); g.step(195); return g.getState(); });
    await setLocalTime(next + 'T00:00:02');
    t.equal(s.race.seed, plan.seed, 'original daily seed set at the start');
    t.equal(s.track.id, plan.track, 'original daily track');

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
    await waitEval(f, () => window.__game.getState().screen === 'results', undefined, 15000);
    const end = await f.evaluate((k) => ({
      d: window.__game.getState().daily,
      row: window.__game.getState().race.results.find((x) => x.human),
      sv: JSON.parse(localStorage.getItem(k)),
    }), SAVE_KEY);
    t.equal(end.d?.date, started, 'race result dated at start');
    t.expect(end.sv.daily[started] && !end.sv.daily[next], 'late finish stored for original date only');
    t.equal(end.sv.dailyStreak.n, 1, 'one streak entry');

    const share = f.locator('button[data-score=share]').filter({ hasText: /^share score/i });
    await share.waitFor({ state: 'visible', timeout: 5000 });
    for (let i = 0; i < 2; i++) {
      await share.click({ timeout: 5000 });
      await waitEval(page, (idx) => window.msg.filter((m) => m.type === 'share').length === idx + 1, i, 8000);
      await post('closed');
      await waitEval(f, () => !!document.activeElement?.matches('[data-score=share]'), undefined, 8000);
    }
    const [a, b] = await page.evaluate(() => msg.filter((m) => m.type === 'share'));
    t.equal(a.board, 'daily', 'dedicated daily board');
    t.equal(a.dimensions.date, started, 'original date preserved after midnight');
    t.equal(a.value, Math.round(end.row.time * 1000), 'exact raw classified elapsed ms');
    t.equal(Object.keys(a).sort().join(','), 'board,channel,dimensions,game,runId,type,value', 'allowlisted fields only');
    t.expect(a.runId && a.runId === b.runId, 'same runId reused on retry');
    t.equal(await f.evaluate((k) => JSON.parse(localStorage.getItem(k)).dailyStreak.n, SAVE_KEY), 1, 'sharing does not advance streak');
    await t.shot('daily-midnight-hosted');

    // 3. Debug act('date') override keeps Daily local-only (public sharing disabled)
    await f.locator('[data-act=quit]').click();
    await waitEval(f, () => window.__game.getState().screen === 'title');
    await f.evaluate((d) => window.__game.act('date', d), started);
    await f.locator('[data-act=daily]').click();
    await f.locator('[data-act=dailyGo]').click();
    await driveToFinish(page, f);
    t.equal(await f.locator('[data-score=share]').count(), 0, 'act(date) debug run cannot share publicly');
  },
}];
