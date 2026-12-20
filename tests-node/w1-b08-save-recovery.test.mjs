import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaveWriter, DEFAULT_SAVE } from '../src/js/save.js';

function makeStore(initial = null, initialCup = null) {
  let raw = initial;
  let cupRaw = initialCup;
  let backupRaw = null;
  let writeCount = 0;
  let backupCount = 0;
  let failBackup = false;
  let returnFalseBackup = false;
  let failWrite = false;
  let onBeforeWrite = null;
  let onAfterBackup = null;
  const writer = createSaveWriter({
    read: () => raw,
    cupRead: () => cupRaw,
    write: (v) => {
      if (onBeforeWrite) onBeforeWrite(v);
      if (failWrite) throw new Error('quota write');
      writeCount++;
      raw = v;
    },
    backup: (v) => {
      backupCount++;
      if (failBackup) throw new Error('quota backup');
      if (returnFalseBackup) return false;
      backupRaw = v;
      if (onAfterBackup) onAfterBackup(v);
      return true;
    },
  });
  return {
    writer,
    get raw() { return raw; },
    set raw(v) { raw = v; },
    get cupRaw() { return cupRaw; },
    set cupRaw(v) { cupRaw = v; },
    get backupRaw() { return backupRaw; },
    set backupRaw(v) { backupRaw = v; },
    get writeCount() { return writeCount; },
    get backupCount() { return backupCount; },
    set failBackup(v) { failBackup = v; },
    set returnFalseBackup(v) { returnFalseBackup = v; },
    set failWrite(v) { failWrite = v; },
    set onBeforeWrite(v) { onBeforeWrite = v; },
    set onAfterBackup(v) { onAfterBackup = v; },
  };
}

function validV1({ races = 13, wins = 7, lastTeam = 'engine-six', lastClass = 'scald', extraTeams = [], extraClasses = ['scald'] } = {}) {
  const s = DEFAULT_SAVE();
  s.stats.races = races;
  s.stats.wins = wins;
  s.lastTeam = lastTeam;
  s.lastClass = lastClass;
  for (const t of extraTeams) if (!s.unlocked.teams.includes(t)) s.unlocked.teams.push(t);
  for (const c of extraClasses) if (!s.unlocked.classes.includes(c)) s.unlocked.classes.push(c);
  return JSON.stringify(s);
}

test('W5-S1-01: reset bound to exact damaged bytes refuses repaired, removed, different malformed, and newer saves without writing', () => {
  const dmgA = '{not-json-A';
  const st = makeStore(dmgA);
  const save = st.writer.load();
  assert.equal(st.writer.problem(), 'damaged');
  assert.equal(st.writer.damage(), dmgA);

  // Accumulate pending local progress in this tab while damaged
  const raceTok = {};
  const rPending = st.writer.commit(save, { settings: { volume: 0.42 }, race: { token: raceTok, won: true, spilled: 4 } });
  assert.equal(rPending.stored, false);
  assert.equal(st.writeCount, 0);

  // 1) Another tab repairs storage with valid v1 (13 races, 7 wins, Scald)
  const restored = validV1({ races: 13, wins: 7, lastClass: 'scald', extraTeams: ['gator-gang'] });
  st.raw = restored;
  const resRepaired = st.writer.reset(save, dmgA);
  assert.equal(resRepaired.stored, false);
  assert.equal(resRepaired.reason, 'repaired');
  assert.equal(resRepaired.readable, true);
  assert.equal(resRepaired.problem, null);
  assert.equal(st.raw, restored, 'repaired primary save stays untouched');
  assert.equal(st.backupRaw, null, 'backup not written on stale reset');
  assert.equal(st.writeCount, 0);
  // In-memory profile adopts restored save + pending tab progress
  assert.equal(save.stats.races, 14);
  assert.equal(save.stats.wins, 8);
  assert.equal(save.settings.volume, 0.42);
  assert.ok(save.unlocked.teams.includes('gator-gang'));

  // 2) Storage removed while warning was armed
  const st2 = makeStore(dmgA);
  const save2 = st2.writer.load();
  st2.writer.commit(save2, { settings: { musicVol: 0.25 } });
  st2.raw = null;
  const resRemoved = st2.writer.reset(save2, dmgA);
  assert.equal(resRemoved.stored, false);
  assert.equal(resRemoved.reason, 'removed');
  assert.equal(st2.raw, null);
  assert.equal(st2.backupRaw, null);
  assert.equal(st2.writeCount, 0);
  assert.equal(save2.settings.musicVol, 0.25);

  // 3) Malformed A replaced by malformed B while Reset armed -> reject A, refresh diagnosis to B, accept fresh reset for B
  const dmgB = '{still-broken-B';
  const st3 = makeStore(dmgA);
  const save3 = st3.writer.load();
  st3.writer.commit(save3, { settings: { volume: 0.33 }, race: { token: {}, won: true } });
  st3.raw = dmgB;
  const resChanged = st3.writer.reset(save3, dmgA);
  assert.equal(resChanged.stored, false);
  assert.equal(resChanged.reason, 'changed');
  assert.equal(st3.writer.damage(), dmgB);
  assert.equal(st3.raw, dmgB);
  assert.equal(st3.backupRaw, null);
  assert.equal(st3.writeCount, 0);
  assert.equal(save3.settings.volume, 0.33);
  assert.equal(save3.stats.races, 1);

  // Fresh reset explicitly bound to dmgB succeeds atomically once
  const resFresh = st3.writer.reset(save3, dmgB);
  assert.equal(resFresh.stored, true);
  assert.equal(resFresh.reason, 'reset');
  assert.equal(st3.backupRaw, dmgB);
  assert.equal(st3.writeCount, 1);
  const parsed = JSON.parse(st3.raw);
  assert.equal(parsed.settings.volume, 0.33);
  assert.equal(parsed.stats.races, 1);
  assert.equal(parsed.stats.wins, 1);
});

test('W5-S1-01: backup failure and primary write failure leave primary untouched and preserve pending progress for a single atomic retry', () => {
  const dmg = '{corrupt-primary';
  const st = makeStore(dmg);
  const save = st.writer.load();
  const cupTok = {};
  const raceTok = {};
  st.writer.commit(save, {
    settings: { volume: 0.61 },
    race: { token: raceTok, won: true, spilled: 3 },
    cup: { token: cupTok, id: 'gp-1', key: 'bathhouse:soak', place: 1, soak: true, scald: false, teamOrder: ['gator-gang', 'ozark-steam'] },
  });

  // Backup throws
  st.failBackup = true;
  const rThrow = st.writer.reset(save, dmg);
  assert.equal(rThrow.stored, false);
  assert.equal(rThrow.reason, 'backup');
  assert.equal(st.raw, dmg);
  assert.equal(st.writeCount, 0);

  // Backup returns false
  st.failBackup = false;
  st.returnFalseBackup = true;
  const rFalse = st.writer.reset(save, dmg);
  assert.equal(rFalse.stored, false);
  assert.equal(rFalse.reason, 'backup');
  assert.equal(st.raw, dmg);
  assert.equal(st.writeCount, 0);

  // Primary write fails after backup succeeds
  st.returnFalseBackup = false;
  st.failWrite = true;
  const rWriteFail = st.writer.reset(save, dmg);
  assert.equal(rWriteFail.stored, false);
  assert.equal(rWriteFail.reason, 'write');
  assert.equal(st.raw, dmg);
  assert.equal(st.writeCount, 0);

  // Retry with working storage writes primary ONCE with pending progress + cup awards applied ONCE
  st.failWrite = false;
  const rOk = st.writer.reset(save, dmg);
  assert.equal(rOk.stored, true);
  assert.equal(rOk.reason, 'reset');
  assert.equal(st.backupRaw, dmg);
  assert.equal(st.writeCount, 1);
  const stored = JSON.parse(st.raw);
  assert.equal(stored.settings.volume, 0.61);
  assert.equal(stored.stats.races, 1);
  assert.equal(stored.stats.wins, 1);
  assert.ok(stored.unlocked.teams.includes('gator-gang'));
  assert.ok(stored.unlocked.classes.includes('scald'));
  assert.ok(stored.unlocked.cups.includes('ouachita'));

  // Subsequent commit does NOT duplicate pending race/win/cup stats
  const rNext = st.writer.commit(save, { settings: { musicVol: 0.7 } });
  assert.equal(rNext.stored, true);
  assert.equal(st.writeCount, 2);
  const stored2 = JSON.parse(st.raw);
  assert.equal(stored2.stats.races, 1);
  assert.equal(stored2.stats.wins, 1);
  assert.equal(stored2.settings.musicVol, 0.7);
});

test('W5-S1-01 qa6_future: future version in primary or cup key permanently latches read-only even after removal or mid-reset race', () => {
  // Case A: future version installed in primary between backup and primary write
  const dmg = '{broken-race';
  const st = makeStore(dmg);
  const save = st.writer.load();
  st.onAfterBackup = () => { st.raw = JSON.stringify({ v: 42, future: true }); };
  const rRace = st.writer.reset(save, dmg);
  assert.equal(rRace.stored, false);
  assert.equal(rRace.reason, 'newer');
  assert.equal(st.writer.problem(), 'newer');
  assert.equal(st.writeCount, 0);
  assert.equal(st.raw, JSON.stringify({ v: 42, future: true }));

  // Even after future key is removed, writer stays permanently read-only for the visit
  st.raw = null;
  const rAfterRemove = st.writer.commit(save, { settings: { volume: 0.2 } });
  assert.equal(rAfterRemove.stored, false);
  assert.equal(rAfterRemove.problem, 'newer');
  assert.equal(st.writeCount, 0);
  assert.equal(st.raw, null);
  assert.equal(save.settings.volume, 0.2, 'in-memory play continues');

  // Case B: future version installed in CUP_KEY during commit before write
  const baseV1 = validV1({ races: 4, wins: 2 });
  const stCup = makeStore(baseV1, null);
  const saveCup = stCup.writer.load();
  assert.equal(stCup.writer.problem(), null);
  // Simulate future cup appearing right before write via cupRead
  stCup.cupRaw = JSON.stringify({ v: 2, cup: 'bathhouse' });
  const rCup = stCup.writer.commit(saveCup, { settings: { volume: 0.55 } });
  assert.equal(rCup.stored, false);
  assert.equal(rCup.problem, 'newer');
  assert.equal(stCup.writer.problem(), 'newer');
  assert.equal(stCup.writeCount, 0);
  assert.equal(stCup.raw, baseV1);

  // Removing CUP_KEY still keeps read-only latched
  stCup.cupRaw = null;
  const rCupAfter = stCup.writer.commit(saveCup, { settings: { volume: 0.5 } });
  assert.equal(rCupAfter.stored, false);
  assert.equal(rCupAfter.problem, 'newer');
  assert.equal(stCup.writeCount, 0);
});
