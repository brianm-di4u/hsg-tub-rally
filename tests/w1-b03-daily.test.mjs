import { dailyPlan } from '../src/js/daily.js';
import { TRACKS } from '../src/js/data/tracks.js';
import { TEAM_BY_ID } from '../src/js/data/teams.js';
const courses = TRACKS.filter(c => !c.arena).map(c => c.id);
const key = 'hsg-tub-rally-v1';
const loaded = page => page.waitForFunction(() => window.__game?.isIdle());
const menu = (page, act) => page.evaluate(a => __game.act('menu', a), act);
const clock = async (page, date) => page.clock.setFixedTime(new Date(await page.evaluate(v => new Date(v).getTime(), date)));
const grid = async page => {
  await page.waitForFunction(() => window.__game.getState().race?.laps === 2 && __game.isIdle());
  return page.evaluate(() => {
    __game.pause();
    const { race, track } = __game.getState();
    return { date: TR_APP.App.raceOpts.daily, track: track.id, team: race.karts[race.player].team,
      seed: race.seed, rivals: race.karts.map(k => k.team), laps: race.laps, classId: race.classId };
  });
};
// Advance the actual accepted field to the last checkpoint. The arranged
// finish is solely for local storage and classification, never public play.
const finish = (page, place, time) => page.evaluate(([rank, elapsed]) => {
  const a = TR_APP.App, r = a.race, k = r.karts[r.player], p = a.track.point(.1, 0);
  r.phase = 'race'; r.time = elapsed - 1/60;
  for (const peer of r.karts.filter(o => o !== k).slice(0, rank - 1)) {
    peer.finished = true; peer.finishT = elapsed - 1; r.finishOrder.push(peer.id);
  }
  Object.assign(k, { x: p.x, y: p.y, z: p.z, s: a.track.length - .02, lap: 2, lapMax: 2, cpNext: a.track.cps.length });
  __game.step(780);
  if (!k.finished || !r.results) throw Error('no crossing');
  return a.settling;
}, [place, time]);
const result = async page => {
  await page.waitForFunction(() => __game.getState().screen === 'results');
  return page.evaluate(() => __game.getState().daily);
};
export const tests = [{
  name: 'B03 Daily reoffers the changed date and retains an accepted field over midnight on restart',
  async run(t) {
    const page = t.page, start = '2026-12-31', plan = dailyPlan(start, courses);
    const hit = async act => {
      const b = page.locator('[data-act=' + act + ']');
      if (t.viewport === 'mobile') await b.tap();
      else { await b.focus(); await page.keyboard.press('Enter'); }
    };
    await loaded(page);
    await clock(page, '2026-12-30T23:59:59');
    await hit('daily');
    await clock(page, start + 'T00:00:02');
    await hit('dailyGo');
    await loaded(page);
    t.equal((await t.state()).screen, 'daily', 'renew consent before launch');
    if ((await t.state()).screen !== 'daily') return;
    const label = await page.locator('.daily').textContent();
    t.expect(label.includes(TEAM_BY_ID[plan.team].name) && label.includes(TRACKS.find(c => c.id === plan.track).name) && /new day/i.test(label), 'fresh card ' + label);
    await t.shot('fresh');
    await hit('dailyGo');
    const before = await grid(page);
    for (const k of Object.keys(plan)) t.equal(before[k], plan[k], 'accepted ' + k);
    await t.shot('grid');
    await clock(page, '2027-01-01T00:00:01');
    await menu(page, 'restart');
    const resumed = await grid(page);
    t.equal(JSON.stringify(resumed), JSON.stringify(before), 'same field');
    await finish(page, 2, 145);
    const d = await result(page);
    t.equal(d.date, start, 'completed on accepted date');
    await t.shot('daily-result');
    await page.reload(); await loaded(page);
    const stored = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
    t.expect(stored.daily[start] && !stored.daily['2027-01-01'], 'immediate reload');
    t.log(JSON.stringify({ before, resumed, d, rows: stored.daily, streak: stored.dailyStreak }));
  },
}, {
  name: 'B03 actual simultaneous Daily tabs queue behind the same lock then agree on one first credit',
  viewports: ['desktop'],
  async run(t) {
    const a = t.page, b = await a.context().newPage();
    try {
      await b.goto(a.url());
      await Promise.all([a, b].map(async page => {
        await loaded(page);
        await page.evaluate(() => __game.act('date', '2026-12-15'));
        await menu(page, 'daily'); await menu(page, 'dailyGo'); await grid(page);
      }));
      await a.evaluate(k => new Promise(resolve => {
        navigator.locks.request(k, () => new Promise(done => { window.releaseWriter = done; resolve(); }));
      }), key);
      const writes = [finish(a, 2, 145), finish(b, 3, 144)];
      try {
        await a.waitForFunction(async k => (await navigator.locks.query()).pending.filter(s => s.name === k).length >= 2,
          key, { timeout: 5000 });
      } finally { await a.evaluate(() => releaseWriter()); }
      await Promise.all(writes);
      const rows = await Promise.all([result(a), result(b)]);
      t.equal(rows.filter(r => r.first).length, 1, 'only one first credit');
      await b.reload(); await loaded(b);
      const saved = await b.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
      t.equal(saved.daily['2026-12-15'].place, 2, 'best place wins');
      t.equal(saved.stats.races, 2, 'neither run was lost');
      t.equal(saved.dailyStreak.n, 1, 'one date');
      t.log(JSON.stringify({ rows, best: saved.daily, stats: saved.stats, streak: saved.dailyStreak }));
    } finally { await b.close(); }
  },
}];
