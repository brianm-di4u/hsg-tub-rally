import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../src/js/daily.js';
import * as save from '../src/js/save.js';

function tabs(initial = save.DEFAULT_SAVE()) {
  let raw = JSON.stringify(initial), blocked = false;
  function tab() {
    const writer = save.createSaveWriter({ read: () => raw, write(v) { if (blocked) throw Error('quota'); raw = v; } });
    const model = writer.load();
    const run = (date, place = 2, time = 145, token = {}) => writer.commit(model, {
      race: { token, won: place === 1, daily: { date, track: 'park-avenue', team: 'engine-six', place, time } },
    });
    return { run, flush: () => writer.commit(model), model };
  }
  return { tab, read: () => JSON.parse(raw), block(v) { blocked = v; } };
}
test('adjacent days reconnect in either order, a stale writer loses on place then elapsed time', () => {
  for (const reverse of [false, true]) {
    const f = tabs(), a = f.tab(), b = f.tab();
    a.run('2026-12-12');
    const early = () => b.run('2026-12-13', 2, 153);
    if (reverse) early();
    a.run('2026-12-14');
    if (!reverse) early();
    assert.deepEqual(f.read().dailyStreak, { n: 3, last: '2026-12-14' });
    assert.equal(b.run('2026-12-14', 3, 144).dailyFirst, false);
    assert.equal(f.read().daily['2026-12-14'].time, 145);
    const token = {};
    assert.equal(b.run('2026-12-14', 2, 142, token).dailyBest, true);
    b.run('2026-12-14', 2, 142, token);
    assert.equal(f.tab().model.daily['2026-12-14'].time, 142);
    assert.equal(f.read().stats.races, 5);
    console.log('reload', f.read().daily, f.read().dailyStreak);
  }
});
test('receipts survive compaction, a delayed gap and a legacy hundred-day save', () => {
  const base = save.DEFAULT_SAVE();
  base.extra = { untouched: true };
  for (const skip of [-1, 32]) {
    const f = tabs(base), a = f.tab(), b = f.tab();
    const at = i => addDays('2026-01-01', i);
    for (let n = 0; n < 100; n++) if (n !== skip) assert.ok(a.run(at(n)).dailyFirst);
    assert.equal(f.read().dailyStreak.n, skip < 0 ? 100 : 67);
    if (skip >= 0) assert.ok(b.run(at(skip)).dailyFirst);
    assert.equal(f.read().stats.bestStreak, 100);
    assert.equal(f.tab().run(at(0)).dailyFirst, false);
    assert.ok(a.run(at(100)).dailyFirst);
    assert.equal(b.run(at(0)).dailyFirst, false);
    const state = f.tab().model;
    assert.deepEqual(state.dailyStreak, { n: 101, last: '2026-04-11' });
    assert.equal(state.stats.bestStreak, 101);
    assert.equal(Object.keys(state.daily).length, 60);
    assert.equal(state.daily[at(0)], undefined);
    assert.deepEqual(state.extra, base.extra);
    console.log('compacted', skip, state.dailyRanges, state.dailyStreak, state.stats);
    delete state.dailyRanges;
    const legacy = tabs(state);
    assert.equal(legacy.tab().run(at(0)).dailyFirst, false);
    assert.equal(legacy.tab().run(at(101)).streak, 102);
  }
});
test('retry reads current data and credits the first successful writer once', () => {
  const f = tabs(), a = f.tab(), b = f.tab(), token = {};
  f.block(true);
  const blocked = a.run('2026-12-15', 3, 144, token);
  assert.equal(blocked.stored, false);
  assert.equal(blocked.dailyFirst, false);
  f.block(false);
  assert.ok(b.run('2026-12-15', 2, 145).dailyFirst);
  assert.equal(a.run('2026-12-15', 3, 144, token).dailyFirst, false);
  assert.equal(a.run('2026-12-14', 2, 153).streak, 2);
  assert.equal(b.run('2026-12-15', 2, 143).dailyBest, true);
  a.flush();
  const state = f.tab().model;
  assert.equal(state.daily['2026-12-15'].time, 143);
  assert.deepEqual(state.dailyStreak, { n: 2, last: '2026-12-15' });
  assert.equal(state.stats.races, 4);
  console.log('retry', state.daily, state.stats);
});
test('lock surrounds the actual fresh read, merge and write, errors never repeat the action', async () => {
  let queue = Promise.resolve(), active = false;
  const f = tabs(), players = [f.tab(), f.tab()];
  const locks = { request(name, fn) {
    assert.equal(name, 'hsg-tub-rally-v1');
    const take = queue.then(() => { active = true; try { return fn(); } finally { active = false; } });
    queue = take.catch(() => {});
    return take;
  } };
  const results = await Promise.all(players.map((a, i) => save.withSaveLock(() => {
    assert.ok(active);
    return a.run('2026-12-15', i ? 1 : 6);
  }, locks)));
  assert.deepEqual(results.map(r => r.dailyFirst), [true, false]);
  assert.equal(f.tab().model.daily['2026-12-15'].place, 1);
  let calls = 0;
  await assert.rejects(save.withSaveLock(() => { calls++; throw Error('action'); }, locks), /action/);
  assert.equal(calls, 1);
  for (const unavailable of [null, { request() { throw Error(); } }, { request: () => Promise.reject(Error()) }]) {
    assert.equal(await save.withSaveLock(() => 'played', unavailable), 'played');
  }
});

test('unloading a queued write cannot replay an old preference, race or a handoff over newer data', async () => {
  const key = 'hsg-tub-rally-v1', base = save.DEFAULT_SAVE();
  let deny = false;
  class Store {
    getItem(k) { return this[k] ?? null; }
    setItem(k, v) { if (deny && k === key) throw Error(); this[k] = v; }
    removeItem(k) { delete this[k]; }
  }
  const ls = new Store();
  const requests = [];
  const orig = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: {
    request: (_, fn) => new Promise(resolve => requests.push(() => resolve(fn()))),
  } } });
  globalThis.window = { localStorage: ls };
  const resume = async () => {
    const job = save.resumeSaves();
    requests.shift()?.();
    await job;
  };
  const handoff = async () => {
    const jobs = [{ settings: { volume: .2, reducedMotion: true } },
      { race: { token: {}, won: false, daily: { date: '2026-12-15', track: 'park-avenue', team: 'engine-six', place: 4, time: 145 } } }]
        .map(intent => save.queueSave(intent, () => assert.fail('a handed-off write must not run twice')));
    save.leaveSave();
    while (requests.length) requests.shift()();
    await Promise.all(jobs);
  };
  try {
    ls[key] = JSON.stringify(base);
    await handoff();
    base.settings.volume = .9;
    base.stats.races = 7;
    base.daily['2026-12-15'] = { place: 1, time: 120, team: 'engine-six', track: 'park-avenue' };
    ls[key] = JSON.stringify(base);
    deny = true;
    await resume();
    assert.equal(ls[key], JSON.stringify(base));
    deny = false;
    const a = save.resumeSaves(), b = save.resumeSaves();
    while (requests.length) requests.shift()();
    await Promise.all([a,b]);
    const s = JSON.parse(ls[key]);
    assert.equal(s.settings.volume, .9);
    assert.equal(s.settings.reducedMotion, true);
    assert.equal(s.daily['2026-12-15'].place, 1);
    assert.equal(s.stats.races, 8);
    assert.deepEqual(Object.keys(ls), [key]);
    await handoff();
    ls[key] = '{"v":2}';
    await resume();
    assert.equal(ls[key], '{"v":2}');
    console.log('queued reload', s.settings.volume, s.stats.races, s.daily, ls[key]);
  } finally {
    if (orig) Object.defineProperty(globalThis, 'navigator', orig); else delete globalThis.navigator;
    delete globalThis.window;
  }
});
