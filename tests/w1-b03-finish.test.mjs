const track = 'bathhouse-row';
export const tests = [{
  name: 'B03 Scald clock expires without a win, medal or record, and an actual finish counts once',
  async run(t) {
    await t.waitIdle(15000);
    const setup = { track, team: 'engine-six', classId: 'scald', seed: 7, mode: 'timetrial', count: 1, laps: 3, paused: true };
    for (const valid of [false, true]) {
      await t.game('newGame', setup);
      await t.page.evaluate(valid => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player];
        r.phase = 'race'; r.time = valid ? 175 : r.laps * a.track.length / 4;
        if (valid) {
          const p = a.track.point(.1, 0);
          Object.assign(k, { x: p.x, y: p.y, z: p.z, s: a.track.length - .02, lap: 3, lapMax: 3, cpNext: a.track.cps.length });
        }
        __game.act('input', { push: 0, steer: 0 });
        __game.step(2);
      }, valid);
      await t.page.waitForFunction(() => __game.getState().screen === 'results');
      const before = await t.state();
      const snapshot = await t.game('step', 120), row = snapshot.race.results[0];
      const state = await t.page.evaluate(() => JSON.parse(localStorage.getItem('hsg-tub-rally-v1')));
      t.log(JSON.stringify({ valid, row, stats: state.stats, trial: state.trial, record: state.bests[track] }));
      t.equal(snapshot.race.time, before.race.time, 'no post-result stepping');
      t.equal(state.stats.wins, Number(valid), 'only the finish counts');
      t.equal(Boolean(state.bests[track]), valid, 'actual best');
      t.equal(Boolean(state.trial[track]), valid, 'trial eligibility');
      t.equal(row.estimated, !valid, 'estimate flag');
      t.equal(row.eligible, valid, 'crossing eligibility');
      if (!valid) {
        t.expect(!row.clean && !snapshot.newRecord && !snapshot.trial, 'no false victory');
        t.expect(/estimated time/i.test(await t.page.locator('.results').textContent()), 'plain reason');
        t.expect(await t.page.locator('[data-act=restart]').isVisible(), 'retry still available');
        await t.shot('timeout');
      }
    }
    await t.reload(); await t.waitIdle(15000);
    await t.game('act', 'menu', 'records');
    t.equal(await t.page.evaluate(() => JSON.parse(localStorage.getItem('hsg-tub-rally-v1')).stats.wins), 1, 'reload');
  },
}];
