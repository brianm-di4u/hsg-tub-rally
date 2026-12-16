import { cupFixture } from './cup-fixture.mjs';
const key = 'hsg-tub-rally-v1', slot = 'hsg-tub-rally-cup-v1';
const setCup = (page, c) => page.evaluate(([slot, c]) => localStorage.setItem(slot, JSON.stringify(c)), [slot, c]);
const state = page => page.evaluate(([k,c]) => ({ profile: JSON.parse(localStorage.getItem(k)), slot: JSON.parse(localStorage.getItem(c)) }), [key,slot]);
const menu = (page, act, opts = {}) => page.evaluate(([a,o]) => __game.act('menu', a, o), [act,opts]);
const idle = page => page.waitForFunction(() => window.__game?.isIdle());
const reload = async page => { await page.reload(); await idle(page); };
const claim = async page => {
  await menu(page, 'trophy');
  return page.locator('.trophy').textContent({ timeout: 5000 });
};
export const tests = [{
  name: 'B03 two continued finals, denied profile, immediate reload and stale claim after a different cup',
  viewports: ['desktop'],
  async run(t) {
    const a = t.page, b = await a.context().newPage();
    try {
      await idle(a);
      await setCup(a, cupFixture());
      await reload(a); await b.goto(a.url()); await idle(b);
      await Promise.all([a,b].map(page => menu(page, 'continueCup')));
      await a.evaluate(key => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function(k,v) { if (k === key) throw Error('quota'); return set.call(this, k, v); };
      }, key);
      await claim(a);
      t.expect((await state(a)).slot?.round === 3, 'failure leaves the final in storage');
      await t.shot('recoverable');
      await reload(a);
      await menu(a, 'continueCup');
      t.expect(/New team unlocked/.test(await claim(a)), 'fresh claim');
      await reload(a);
      const first = await state(a);
      t.equal(first.profile.unlocked.teams, ['gator-gang'], 'one crew after reload');
      t.equal(first.slot, null, 'paid final removed');
      await menu(a, 'gp'); await menu(a, 'teamOk'); await menu(a, 'cls', { id: 'soak' });
      await menu(a, 'cup', { id: 'ouachita' }); await idle(a);
      await a.evaluate(async () => {
        __game.pause();
        const app = TR_APP.App, r = app.race, k = r.karts[r.player], p = app.track.point(.1, 0);
        r.phase = 'race'; r.time = 201;
        Object.assign(k, { x: p.x, y: p.y, z: p.z, s: app.track.length - .02, lap: 3, lapMax: 3, cpNext: app.track.cps.length });
        __game.step(780);
        await app.settling;
      });
      const replacement = await state(a);
      t.equal(replacement.slot?.cup, 'ouachita', 'new checkpoint');
      const staleText = await claim(b);
      t.expect(!/new team unlocked/i.test(staleText), 'stale ceremony makes no award');
      await reload(b);
      const actual = await state(b);
      t.equal(actual.slot, replacement.slot, 'all checkpoint fields preserved');
      t.equal(actual.profile.unlocked.teams, ['gator-gang'], 'no duplicate');
      t.equal(Object.keys(actual.profile.cupReceipts).length, 1, 'one receipt');
      await menu(b, 'continueCup');
      t.equal(await b.locator('.standings tbody tr').count(), 8, 'retained field');
      t.log(JSON.stringify({ staleText, receipts: actual.profile.cupReceipts, replacement: actual.slot }));
    } finally { await b.close(); }
  },
}, {
  name: 'B03 a changed replacement asks again, ticket tie keeps pole after Quit and Continue, invalid slot cannot pay',
  async run(t) {
    const a = t.page;
    await idle(a);
    const c = cupFixture(1), h = c.table[c.team], peer = c.table[c.rivals[0]];
    h.points = peer.points = 18; h.bribes = 3; peer.bribes = 5;
    await setCup(a, c); await reload(a);
    await menu(a, 'continueCup');
    const table = await a.locator('.standings tbody').textContent();
    t.expect(/5 tickets.*3 tickets/s.test(table), 'visible retained tickets ' + table);
    await t.shot('tickets');
    await menu(a, 'nextRace');
    await a.waitForFunction(() => __game.getState().race?.mode === 'gp');
    t.equal((await t.state()).race.karts[0].team, peer.team, 'leader on pole');
    await menu(a, 'quit');
    t.equal((await state(a)).slot, c, 'Quit keeps Continue');
    await menu(a, 'gp'); await menu(a, 'teamOk'); await menu(a, 'cls', { id: 'soak' });
    await menu(a, 'cup', { id: 'bathhouse' });
    t.equal((await t.state()).screen, 'replaceCup', 'first confirmation');
    const later = cupFixture(2);
    await setCup(a, later);
    await menu(a, 'cupNew', { id: 'bathhouse' });
    t.equal((await t.state()).screen, 'replaceCup', 'ask again');
    if ((await t.state()).screen !== 'replaceCup') return;
    t.expect(/race 3 of 4/.test(await a.locator('#rc-msg').textContent()), 'new checkpoint named');
    await menu(a, 'cupNew', { id: 'bathhouse' });
    await a.waitForFunction(() => __game.getState().race?.mode === 'gp');
    await menu(a, 'quit');
    const bad = cupFixture();
    delete bad.table[bad.rivals[1]];
    await setCup(a, bad); await reload(a);
    t.equal(await a.locator('[data-act=continueCup]').count(), 0, 'partial table rejected');
    t.log(JSON.stringify({ table, accepted: later.round, rejected: bad.rivals[1] }));
  },
}];
