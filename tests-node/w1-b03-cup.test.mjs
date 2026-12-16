import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as save from '../src/js/save.js';
import { cupFixture } from '../tests/cup-fixture.mjs';

const key = 'hsg-tub-rally-v1', slot = 'hsg-tub-rally-cup-v1';
const state = new Map();
let block = false;
globalThis.window = { localStorage: {
  getItem: k => state.get(k) ?? null,
  setItem(k, v) { if (block && k === key) throw Error('denied'); state.set(k, v); },
  removeItem: k => state.delete(k),
} };
const read = k => JSON.parse(state.get(k) ?? 'null');
const seed = cup => state.set(slot, JSON.stringify(cup));
const claim = (writer, token) => writer.commit({}, { cup: { token, id: token.id, key: 'bathhouse:soak', place: 1,
  teamOrder: ['gator-gang', 'silks-stirrups', 'ducky-lucky'], soak: true } });

test('legacy field can continue, malformed routes, humans, rivals, awards or point totals cannot', () => {
  for (let n = 0; n < 4; n++) {
    const c = cupFixture(n); seed(c);
    const opened = save.loadCup();
    assert.ok(opened.id && opened.revision && !opened.eligible);
    assert.deepEqual(opened.table, c.table);
    assert.equal(save.loadCup().id, opened.id);
  }
  const corrupt = [
    c => { c.tracks[2] = c.tracks[1]; }, c => { c.tracks.pop(); }, c => { c.rivals[0] = c.rivals[1]; },
    c => { delete c.table[c.rivals[0]]; }, c => { c.table[c.rivals[0]].human = true; },
    c => { c.table[c.team].points = 99; }, c => { c.table[c.team].clean = 5; },
    c => { c.table[c.team].bribes = 41; }, c => { c.table[c.team].points--; },
    c => { c.table[c.team].points--; c.table[c.rivals[0]].points++; },
    c => { c.team = 'suds-posse'; }, c => { c.round = 4; }, c => { c.cup = 'constructor'; },
  ];
  for (const change of corrupt) {
    const c = cupFixture(); change(c); seed(c);
    assert.equal(save.loadCup(), null, String(change));
  }
  console.log('four legacy rounds, rejected', corrupt.length);
});
test('two claims, a failed write, a later cup, an old clear and a genuine second victory', () => {
  const a = save.createSaveWriter(), b = save.createSaveWriter();
  state.delete(key); seed(cupFixture());
  const first = save.loadCup(), other = save.loadCup();
  block = true;
  assert.equal(claim(a, first).stored, false);
  assert.ok(save.loadCup());
  block = false;
  assert.equal(claim(b, other).unlockedTeam, 'gator-gang');
  assert.equal(claim(a, first).unlockedTeam, null);
  assert.equal(save.clearCup(other), true);
  const next = { ...cupFixture(0, 1, 'soak', 'ouachita'), id: 'cup-222', revision: 'rev-222' };
  assert.ok(save.storeCup(next, null));
  assert.equal(claim(b, { ...first }).unlockedTeam, null);
  assert.equal(save.clearCup(first), false);
  assert.deepEqual(read(slot), next);
  assert.deepEqual(read(key).unlocked.teams, ['gator-gang']);
  assert.equal(Object.keys(read(key).cupReceipts).length, 1);
  assert.equal(claim(a, { ...first, id: 'cup-333' }).unlockedTeam, 'silks-stirrups');
  console.log('receipts', read(key).cupReceipts, read(key).unlocked.teams, read(slot).id);
});
test('same cup concurrent legs compare exact revision and protect the confirmed replacement', () => {
  seed(cupFixture(0));
  const old = save.loadCup();
  const leg = { ...cupFixture(1), id: old.id, revision: 'leg-two' };
  assert.ok(save.storeCup(leg, old));
  const contender = { ...leg, revision: 'other-leg' };
  assert.equal(save.storeCup(contender, old), false);
  assert.equal(save.storeCup({ ...cupFixture(0), id: 'new-cup', revision: 'start' }, old), false);
  assert.equal(save.clearCup(old), false);
  assert.deepEqual(read(slot), leg);
  assert.ok(save.storeCup({ ...cupFixture(0), id: 'new-cup', revision: 'start' }, leg));
  console.log('slot changed only after fresh confirmation', read(slot).id);
});
test('stale reset, changed bytes, corrupt backup, newer version and blocked storage', () => {
  for (const repair of ['{"v":1,"extra":1}', '{"v":2}', null, 'different', 'failed', 'changed']) {
    let raw = '{broken', writes = 0, backup;
    const writer = save.createSaveWriter({ read: () => raw, write(v) { writes++; raw = v; },
      backup(v) { if (repair === 'failed') throw Error(); backup = v; if (repair === 'changed') raw = '{"v":2}'; } });
    const model = writer.load();
    writer.commit(model, { settings: { sound: false } });
    if (!['failed', 'changed'].includes(repair)) raw = repair;
    assert.equal(writer.reset(model).stored, false);
    assert.equal(writes, 0);
    if (!['failed', 'changed'].includes(repair)) assert.equal(backup, undefined);
    if (repair === '{"v":2}') { raw = null; assert.equal(writer.commit(model).stored, false); }
  }
  console.log('no replacement over changed, unreadable, repaired or newer data');
});
