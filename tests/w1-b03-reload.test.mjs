// A real reload destroys the lock owner and its still-pending callbacks.
// No wall-clock allowance for a background write or result animation.
const key = 'hsg-tub-rally-v1';
const hold = page => page.evaluate(k => new Promise(ready => {
  navigator.locks.request(k, () => new Promise(() => ready()));
}), key);
const raw = page => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const reload = async t => { await t.reload(); await t.waitIdle(15000); };
export const tests = [{
  name: 'B03 reload in a pending Web Lock retains immediate settings and the earned ghost exactly once',
  viewports: ['desktop'],
  async run(t) {
    const page = t.page;
    await t.waitIdle(15000);
    await page.locator('[data-act="settings"]').click();
    await hold(page);
    await page.locator('[data-k="sound"][data-v="false"]').click();
    await page.locator('[data-k="reducedMotion"][data-v="true"]').click();
    const state = (await t.state()).settings;
    t.equal([state.sound, state.reducedMotion], [false, true], 'two fast presses take effect before storage');
    await reload(t);
    const s = await raw(page);
    t.equal([s?.settings.sound, s?.settings.reducedMotion], [false, true], 'both settings reached storage');
    const track = 'bathhouse-row';
    await t.game('newGame', { track, team: 'steam-rangers', mode: 'timetrial', count: 1, paused: true, autoplay: true, seed: 4 });
    await hold(page);
    const r = await t.stepUntil(st => st.race.phase === 'done', { max: 60 * 240, chunk: 600, label: 'trial over' });
    const earned = +r.race.karts[r.race.player].finishT.toFixed(3);
    t.expect(earned > 0, 'driver crossed');
    t.equal(await page.evaluate(async k => (await navigator.locks.query()).pending.some(l => l.name === k), key), true, 'save still waiting');
    t.equal((await raw(page))?.stats.races || 0, 0, 'lock excludes writes');
    await reload(t);
    const first = await raw(page);
    t.equal(first?.ghosts[track]?.total, earned, 'unmodified earned ghost');
    t.equal(first?.stats.races, 1, 'one race');
    await reload(t);
    const second = await raw(page);
    t.equal(second?.stats.races, 1, 'reopening cannot duplicate that run');
    t.equal(second?.settings.sound, false, 'still muted');
    await t.game('newGame', { track, team: 'bubble-patrol', mode: 'timetrial', count: 1, paused: true, seed: 5 });
    t.expect(!!(await t.state()).ghost, 'recovered ghost can be raced');
    t.log(JSON.stringify({ earned, ghost: first?.ghosts[track]?.total, stats: second?.stats, settings: second?.settings }));
  }
}];
