import { BADGE_TEAMS } from '../src/js/sim/rules-real.js';
const mode = badge => ({ mode: 'row', classId: 'soak', team: 'engine-six', seed: 7, paused: true, track: 'bathhouse-row',
  heatTeams: badge ? BADGE_TEAMS : ['engine-six','lather-linen'], stops: !badge, label: badge ? 'Battle of the Badge' : 'Final' });
const settle = t => t.page.waitForFunction(() => __game.getState().screen === 'rowResult', null, { timeout: 6000 });
export const tests = [{
  name: 'B03 real Brake backs away from the line, no time, win or final can be earned by reversing',
  async run(t) {
    await t.waitIdle(15000);
    const mobile = t.viewport === 'mobile';
    for (const badge of [false, true]) {
      await t.game('newGame', mode(badge)); await t.waitFrames(2);
      const page = t.page;
      let cdp;
      if (mobile) {
        cdp = await page.context().newCDPSession(page);
        const b = await page.locator('#t-brake').boundingBox();
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x: b.x + b.width/2, y: b.y + b.height/2 }] });
      } else await page.keyboard.down('ArrowDown');
      try {
        await t.game('act', 'skipCountdown');
        if (badge) {
          await page.keyboard.down('ArrowLeft'); await t.game('step', 8); await page.keyboard.up('ArrowLeft');
        }
        await t.game('step', 700);
        const at = await page.evaluate(() => { const r = TR_APP.App.race, k = r.karts[r.player]; return [k.rowDist,k.finished,k.lastInput?.brake]; });
        t.log('reverse', badge, JSON.stringify(at));
        t.expect(at[0] < -49 && !at[1] && at[2], 'Brake drives behind the grid');
        await t.shot(badge ? 'badge-reverse' : 'row-reverse');
        await t.stepUntil(s => s.race.phase === 'done', { max: 7400, chunk: 300 });
      } finally {
        if (cdp) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await cdp.detach(); }
        else await page.keyboard.up('ArrowDown');
      }
      await settle(t);
      const state = await t.state(), human = state.race.results.find(x => x.human);
      t.log('judgment', JSON.stringify(human));
      t.expect(human.dq === 'did not finish' && human.time === null && !human.eligible, 'timeout');
      t.equal(await page.locator('[data-act=rowFinal],[data-act=share]').count(), 0, 'no advancement or share');
      t.equal(await page.locator('[data-act=rowRetry]').count(), 1, 'retry');
      t.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('hsg-tub-rally-v1')).stats.wins), 0, 'no win');
      await t.shot(badge ? 'badge-dq' : 'row-dq');
      if (!badge) {
        await t.game('act', 'menu', 'rowAwards');
        const vote = page.locator('[data-act=fanVote][data-id=engine-six]');
        if (await vote.count()) {
          if (mobile) await vote.tap(); else await vote.click();
          t.expect(/Engine Six/.test(await page.locator('.award-list li').last().textContent()), 'the vote counts');
          await t.shot('vote');
        } else t.fail('Fan Favorite choice missing');
      }
    }
  },
}, {
  name: 'B03 the forward field completes on the straight after three judgments, Badge requires none',
  async run(t) {
    await t.waitIdle(15000);
    for (const badge of [false, true]) {
      await t.game('newGame', { ...mode(badge), autoplay: true });
      const state = await t.stepUntil(s => s.race.phase === 'done', { max: 7600, chunk: 180 });
      await settle(t);
      const row = state.race.results.find(x => x.human);
      t.expect(row.eligible && row.time > 3 && !row.dq, 'qualified');
      t.equal(row.stops, badge ? 0 : 3, 'all judgments');
      t.log('forward', JSON.stringify(row));
      await t.shot(badge ? 'badge-finish' : 'row-finish');
    }
  },
}];
