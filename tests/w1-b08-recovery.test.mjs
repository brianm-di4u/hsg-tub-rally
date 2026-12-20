import { cupFixture } from './cup-fixture.mjs';

const KEY = 'hsg-tub-rally-v1';
const BACKUP = 'hsg-tub-rally-v1-corrupt';
const CUP_KEY = 'hsg-tub-rally-cup-v1';

function validSave({ races = 13, wins = 7, lastClass = 'scald', extraTeams = [], extraClasses = ['scald'] } = {}) {
  return JSON.stringify({
    v: 1,
    settings: { sound: true, music: true, ambience: true, volume: 0.6, musicVol: 1, res: 'native', quality: 'auto', autoPush: false, steerAssist: false, reducedMotion: null, hudScale: 1, keys: null, mirror: false, lefty: false, seenIntro: true, raceLaps: 3, raceItems: true, raceRivals: 7, vibration: false },
    unlocked: { teams: extraTeams, cups: ['bathhouse'], classes: ['splash', 'soak', ...extraClasses], mirror: false, rec: 2 },
    best: {}, bests: {}, trial: {}, ghosts: {}, cups: {}, cupReceipts: {}, daily: {}, dailyStreak: { n: 0, last: '' },
    stats: { races, wins, gallonsSpilled: 0, bestStreak: 0 },
    lastTeam: 'engine-six', lastClass,
  });
}

async function reloadReady(t) {
  await t.page.bringToFront();
  await t.page.reload({ waitUntil: 'domcontentloaded' });
  await t.page.waitForFunction(() => window.TR_APP?.App?.ready === true, null, { timeout: 15000 });
  await t.waitIdle(8000);
  await t.waitFrames(3);
}

async function seedDamaged(t, raw) {
  await t.page.evaluate(([k, bk, v]) => {
    localStorage.setItem(k, v);
    localStorage.removeItem(bk);
  }, [KEY, BACKUP, raw]);
  await reloadReady(t);
  await t.page.waitForSelector('[data-save-status] [data-save-reset]', { timeout: 15000 });
}

async function waitSettle(page) {
  await page.evaluate(async () => {
    await window.TR_APP?.App?.saving;
    await window.TR_APP?.App?.settling;
  });
}

export const tests = [
  {
    name: 'w1-b08 flow-reset-stale: stale reset blocked when sibling restores valid v1 or future build',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const dmg = '{broken-save-A';
      await seedDamaged(t, dmg);
      t.expect(await t.page.locator('[data-save-status] [data-save-reset]').count() === 1, 'starts with single Reset saved data button');

      // Open Tab B on the same origin seeing the same damaged save, then restore valid v1 in Tab B
      const pageB = await t.page.context().newPage();
      try {
        await pageB.goto(t.page.url(), { waitUntil: 'domcontentloaded' });
        await pageB.waitForFunction(() => window.TR_APP?.App?.ready === true, null, { timeout: 15000 });
        const restored = validSave({ races: 13, wins: 7, lastClass: 'scald' });
        await pageB.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, restored]);
        await t.page.bringToFront();

        // Tab A: arm & confirm via click/tap
        await t.page.locator('[data-save-status] [data-save-reset]').click();
        await t.waitFrames(2);
        t.expect(await t.page.locator('[data-save-status] [data-save-confirm]').count() === 1, 'inline confirm armed');
        t.expect(await t.page.locator('[data-save-status] [data-save-cancel]').count() === 1, 'inline cancel shown');
        await t.page.locator('[data-save-status] [data-save-confirm]').click();
        await waitSettle(t.page);
        await t.waitFrames(3);

        const afterClick = await t.page.evaluate(([k, bk]) => ({
          raw: localStorage.getItem(k),
          backup: localStorage.getItem(bk),
          buttons: document.querySelectorAll('[data-save-status] button').length,
          notice: document.querySelector('[data-save-status]')?.textContent || '',
          focusTag: document.activeElement?.tagName || '',
          focusInStatus: !!document.activeElement?.closest?.('[data-save-status]'),
          races: window.TR_APP.App.save.stats.races,
          wins: window.TR_APP.App.save.stats.wins,
          classes: window.TR_APP.App.save.unlocked.classes,
        }), [KEY, BACKUP]);
        t.equal(afterClick.raw, restored, 'restored v1 primary save untouched after click confirm');
        t.equal(afterClick.backup, null, 'backup key untouched on stale reset');
        t.equal(afterClick.buttons, 0, 'obsolete reset button retired');
        t.expect(/restored/i.test(afterClick.notice), 'recovery notice shown: ' + afterClick.notice);
        t.equal(afterClick.focusTag, 'BUTTON', 'focus restored to live panel button');
        t.equal(afterClick.focusInStatus, false, 'focus moved out of retired status banner');
        t.equal(afterClick.races, 13, 'in-memory save adopted restored races');
        t.equal(afterClick.wins, 7, 'in-memory save adopted restored wins');
        t.expect(afterClick.classes.includes('scald'), 'in-memory save adopted Scald');
        await t.shot('b08-reset-stale-restored');

        // Repeat with keyboard activation (Enter) when another tab upgrades storage to a future version
        await seedDamaged(t, dmg);
        const future = JSON.stringify({ v: 42, future: 'keep-me' });
        await pageB.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, future]);
        await t.page.locator('[data-save-status] [data-save-reset]').focus();
        await t.page.keyboard.press('Enter');
        await t.waitFrames(2);
        // Confirm button receives focus on arming; press Enter to confirm
        t.expect(await t.page.evaluate(() => document.activeElement?.hasAttribute('data-save-confirm')), 'confirm focused on keyboard arm');
        await t.page.keyboard.press('Enter');
        await waitSettle(t.page);
        await t.waitFrames(3);

        const afterFuture = await t.page.evaluate(([k, bk]) => ({
          raw: localStorage.getItem(k),
          backup: localStorage.getItem(bk),
          buttons: document.querySelectorAll('[data-save-status] button').length,
          notice: document.querySelector('[data-save-status]')?.textContent || '',
          problem: window.TR_APP.App.saveProblem,
        }), [KEY, BACKUP]);
        t.equal(afterFuture.raw, future, 'future-version primary save untouched');
        t.equal(afterFuture.backup, null, 'backup key untouched on future-version refusal');
        t.equal(afterFuture.buttons, 0, 'zero reset buttons for future version');
        t.equal(afterFuture.problem, 'newer', 'read-only newer problem latched');
        t.expect(/newer version/i.test(afterFuture.notice), 'newer-version notice shown');
      } finally {
        await pageB.close();
      }
    },
  },
  {
    name: 'w1-b08 flow-reset-backup: inline cancel/disarm, backup/write fault recovery, single atomic reset preserving pending progress',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const dmg = '{damaged-with-pending';
      await seedDamaged(t, dmg);

      // Accumulate pending local progress in this tab while damaged
      await t.page.locator('[data-act="settings"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="set"][data-k="volume"][data-v="0.3"]').click();
      await waitSettle(t.page);
      await t.waitFrames(2);
      t.equal(await t.page.evaluate((k) => localStorage.getItem(k), KEY), dmg, 'pending preference left damaged raw intact');

      // 1) Arm then Cancel -> writes nothing, returns focus to Reset button
      await t.page.locator('[data-save-status] [data-save-reset]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-save-status] [data-save-cancel]').click();
      await t.waitFrames(2);
      t.equal(await t.page.locator('[data-save-status] [data-save-reset]').count(), 1, 'Cancel disarms back to idle Reset');
      t.expect(await t.page.evaluate(() => document.activeElement?.hasAttribute('data-save-reset')), 'Cancel restores focus to Reset button');

      // 2) Arm then Escape disarms; arm then focusout disarms; arm then blur disarms
      await t.page.locator('[data-save-status] [data-save-reset]').click();
      await t.waitFrames(1);
      await t.page.keyboard.press('Escape');
      await t.waitFrames(1);
      t.equal(await t.page.locator('[data-save-status] [data-save-confirm]').count(), 0, 'Escape disarms reset');

      await t.page.locator('[data-save-status] [data-save-reset]').click();
      await t.waitFrames(1);
      await t.page.locator('[data-act="back"]').focus();
      await t.waitFrames(1);
      t.equal(await t.page.locator('[data-save-status] [data-save-confirm]').count(), 0, 'focusout leaving status disarms reset');

      await t.page.locator('[data-save-status] [data-save-reset]').click();
      await t.waitFrames(1);
      await t.page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await t.waitFrames(1);
      t.equal(await t.page.locator('[data-save-status] [data-save-confirm]').count(), 0, 'window blur disarms reset');

      // Instrument localStorage.setItem to inject backup fault, then primary write fault, then count atomic writes
      await t.page.evaluate(([k, bk]) => {
        const origSet = Storage.prototype.setItem;
        window.__b08Fault = { failBackup: true, failPrimary: false, primaryWrites: 0, origSet };
        Storage.prototype.setItem = function (key, val) {
          if (key === bk && window.__b08Fault.failBackup) throw new Error('quota backup');
          if (key === k) {
            if (window.__b08Fault.failPrimary) throw new Error('quota primary');
            window.__b08Fault.primaryWrites++;
          }
          return origSet.call(this, key, val);
        };
      }, [KEY, BACKUP]);

      try {
        // 3) Confirm with backup write fault -> primary untouched, backup failure explained, retry button focused
        await t.page.locator('[data-save-status] [data-save-reset]').click();
        await t.waitFrames(1);
        await t.page.locator('[data-save-status] [data-save-confirm]').click();
        await waitSettle(t.page);
        await t.waitFrames(2);
        const afterBackupFail = await t.page.evaluate(([k, bk]) => ({
          raw: localStorage.getItem(k),
          backup: localStorage.getItem(bk),
          text: document.querySelector('[data-save-status]')?.textContent || '',
          focusReset: !!document.activeElement?.hasAttribute('data-save-reset'),
          writes: window.__b08Fault.primaryWrites,
        }), [KEY, BACKUP]);
        t.equal(afterBackupFail.raw, dmg, 'primary untouched when backup fails');
        t.equal(afterBackupFail.backup, null, 'backup empty when backup fails');
        t.equal(afterBackupFail.writes, 0, 'zero primary writes when backup fails');
        t.expect(/backup failed/i.test(afterBackupFail.text), 'explains backup failure: ' + afterBackupFail.text);
        t.equal(afterBackupFail.focusReset, true, 'retry Reset button focused after backup failure');
        await t.shot('b08-reset-backup-fail');

        // 4) Confirm with primary write fault -> primary untouched, pending progress preserved
        await t.page.evaluate(() => { window.__b08Fault.failBackup = false; window.__b08Fault.failPrimary = true; });
        await t.page.locator('[data-save-status] [data-save-reset]').click();
        await t.waitFrames(1);
        await t.page.locator('[data-save-status] [data-save-confirm]').click();
        await waitSettle(t.page);
        await t.waitFrames(2);
        const afterWriteFail = await t.page.evaluate((k) => ({
          raw: localStorage.getItem(k),
          vol: window.TR_APP.App.save.settings.volume,
          writes: window.__b08Fault.primaryWrites,
        }), KEY);
        t.equal(afterWriteFail.raw, dmg, 'primary untouched when primary write fails');
        t.equal(afterWriteFail.vol, 0.3, 'pending volume kept after write failure');
        t.equal(afterWriteFail.writes, 0, 'zero committed primary writes');

        // 5) Retry with working storage -> ONE atomic primary write with original damaged bytes in backup and pending progress applied once
        await t.page.evaluate(() => { window.__b08Fault.failPrimary = false; });
        await t.page.locator('[data-save-status] [data-save-reset]').click();
        await t.waitFrames(1);
        await t.page.locator('[data-save-status] [data-save-confirm]').click();
        await waitSettle(t.page);
        await t.waitFrames(3);
        const afterOk = await t.page.evaluate(([k, bk]) => ({
          parsed: JSON.parse(localStorage.getItem(k)),
          backup: localStorage.getItem(bk),
          writes: window.__b08Fault.primaryWrites,
          statusCount: document.querySelectorAll('[data-save-status]').length,
        }), [KEY, BACKUP]);
        t.equal(afterOk.backup, dmg, 'original damaged bytes preserved in backup');
        t.equal(afterOk.writes, 1, 'single atomic primary write on reset');
        t.equal(afterOk.parsed.settings.volume, 0.3, 'pending local volume persisted');
        t.equal(afterOk.statusCount, 0, 'damaged status banner cleared after successful reset');
      } finally {
        await t.page.evaluate(() => { if (window.__b08Fault?.origSet) Storage.prototype.setItem = window.__b08Fault.origSet; });
      }
    },
  },
  {
    name: 'w1-b08 w5-reset-changed-damage: rejects changed malformed value or removal while armed, then allows fresh reset bound to B',
    viewports: ['desktop'],
    async run(t) {
      const dmgA = '{malformed-A';
      const dmgB = '{malformed-B';
      await seedDamaged(t, dmgA);

      // Pending tab progress
      await t.page.locator('[data-act="settings"]').click();
      await t.waitFrames(2);
      await t.page.locator('[data-act="set"][data-k="musicVol"][data-v="0.4"]').click();
      await waitSettle(t.page);

      // Arm for A, substitute B before confirming
      await t.page.locator('[data-save-status] [data-save-reset]').click();
      await t.waitFrames(1);
      await t.page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, dmgB]);
      await t.page.locator('[data-save-status] [data-save-confirm]').click();
      await waitSettle(t.page);
      await t.waitFrames(2);

      const afterStaleB = await t.page.evaluate(([k, bk]) => ({
        raw: localStorage.getItem(k),
        backup: localStorage.getItem(bk),
        expected: document.querySelector('[data-save-status]')?.dataset.saveExpected || null,
        text: document.querySelector('[data-save-status]')?.textContent || '',
        musicVol: window.TR_APP.App.save.settings.musicVol,
      }), [KEY, BACKUP]);
      t.equal(afterStaleB.raw, dmgB, 'malformed B untouched on stale confirm for A');
      t.equal(afterStaleB.backup, null, 'no backup written on stale confirm');
      t.equal(afterStaleB.expected, dmgB, 'fresh warning rebound to malformed B');
      t.equal(afterStaleB.musicVol, 0.4, 'pending progress preserved');
      t.expect(/changed/i.test(afterStaleB.text), 'explains changed damage: ' + afterStaleB.text);

      // Confirm fresh diagnosis bound to B -> backs up B and writes fresh save with pending progress
      await t.page.locator('[data-save-status] [data-save-reset]').click();
      await t.waitFrames(1);
      await t.page.locator('[data-save-status] [data-save-confirm]').click();
      await waitSettle(t.page);
      await t.waitFrames(2);
      const afterFreshB = await t.page.evaluate(([k, bk]) => ({
        parsed: JSON.parse(localStorage.getItem(k)),
        backup: localStorage.getItem(bk),
      }), [KEY, BACKUP]);
      t.equal(afterFreshB.backup, dmgB, 'backup contains malformed B');
      t.equal(afterFreshB.parsed.settings.musicVol, 0.4, 'pending progress applied on fresh reset');

      // Separately test removal while Reset is armed
      await seedDamaged(t, dmgA);
      await t.page.locator('[data-save-status] [data-save-reset]').click();
      await t.waitFrames(1);
      await t.page.evaluate((k) => localStorage.removeItem(k), KEY);
      await t.page.locator('[data-save-status] [data-save-confirm]').click();
      await waitSettle(t.page);
      await t.waitFrames(2);
      const afterRemove = await t.page.evaluate(([k, bk]) => ({
        raw: localStorage.getItem(k),
        backup: localStorage.getItem(bk),
        buttons: document.querySelectorAll('[data-save-status] button').length,
      }), [KEY, BACKUP]);
      t.equal(afterRemove.raw, null, 'removed primary not overwritten by stale reset');
      t.equal(afterRemove.backup, null, 'no backup written when primary removed');
      t.equal(afterRemove.buttons, 0, 'reset button retired when primary removed');
    },
  },
  {
    name: 'w1-b08 qa6_repair: two-tab repair with unlocked team, changed corruption, backup quota failure, and reload check',
    viewports: ['desktop'],
    async run(t) {
      const dmg1 = '{corrupt-qa6-1';
      await seedDamaged(t, dmg1);
      const pageB = await t.page.context().newPage();
      try {
        await pageB.goto(t.page.url(), { waitUntil: 'domcontentloaded' });
        await pageB.waitForFunction(() => window.TR_APP?.App?.ready === true, null, { timeout: 15000 });

        // Repair in B and unlock gator-gang
        const repairedWithTeam = validSave({ races: 6, wins: 4, extraTeams: ['gator-gang'] });
        await pageB.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, repairedWithTeam]);
        await t.page.bringToFront();

        // Accept A's stale reset -> must not overwrite B's repaired save
        await t.page.locator('[data-save-status] [data-save-reset]').click();
        await t.waitFrames(1);
        await t.page.locator('[data-save-status] [data-save-confirm]').click();
        await waitSettle(t.page);
        await t.waitFrames(2);

        const afterA = await t.page.evaluate(([k, bk]) => ({ raw: localStorage.getItem(k), bk: localStorage.getItem(bk) }), [KEY, BACKUP]);
        t.equal(afterA.raw, repairedWithTeam, 'Tab B repaired save + unlocked team intact');
        t.equal(afterA.bk, null, 'no corrupt backup written over repaired save');

        // Reload and verify visible unlocked team persists cleanly with zero save warnings
        await reloadReady(t);
        const reloaded = await t.page.evaluate(() => ({
          teams: window.TR_APP.App.save.unlocked.teams,
          warn: document.querySelectorAll('[data-save-status]').length,
        }));
        t.expect(reloaded.teams.includes('gator-gang'), 'gator-gang survives reload');
        t.equal(reloaded.warn, 0, 'no save warning after clean reload');
      } finally {
        await pageB.close();
      }
    },
  },
  {
    name: 'w1-b08 qa6_future: zero storage writes after future version appears in KEY or CUP_KEY, even after removal',
    viewports: ['desktop'],
    async run(t) {
      // Seed clean v1 save + valid cup checkpoint
      const base = validSave({ races: 2, wins: 1 });
      const cup = { ...cupFixture(0, 1, 'soak', 'bathhouse'), id: 'gp-fut-1', revision: 'rev-fut-1', eligible: true, runId: 'run-fut-1' };
      await t.page.evaluate(([k, ck, bk, v, c]) => {
        localStorage.setItem(k, v);
        localStorage.setItem(ck, JSON.stringify(c));
        localStorage.removeItem(bk);
      }, [KEY, CUP_KEY, BACKUP, base, cup]);
      await reloadReady(t);

      // Install write/remove logger on Storage.prototype
      await t.page.evaluate(() => {
        const origSet = Storage.prototype.setItem, origRem = Storage.prototype.removeItem;
        window.__futLog = { calls: [], origSet, origRem };
        Storage.prototype.setItem = function (k, v) { window.__futLog.calls.push(['set', k, v]); return origSet.call(this, k, v); };
        Storage.prototype.removeItem = function (k) { window.__futLog.calls.push(['rem', k]); return origRem.call(this, k); };
      });

      try {
        // Install future version in CUP_KEY bypassing logger, then trigger preference save + race finish
        await t.page.evaluate(([ck]) => {
          window.__futLog.origSet.call(localStorage, ck, JSON.stringify({ v: 2, futureCup: true }));
        }, [CUP_KEY]);

        await t.page.locator('[data-act="settings"]').click();
        await t.waitFrames(2);
        await t.page.locator('[data-act="set"][data-k="volume"][data-v="0.3"]').click();
        await waitSettle(t.page);
        await t.waitFrames(2);

        const afterCupFuture = await t.page.evaluate(() => ({
          calls: window.__futLog.calls.slice(),
          problem: window.TR_APP.App.saveProblem,
          vol: window.TR_APP.App.save.settings.volume,
        }));
        t.equal(afterCupFuture.calls.length, 0, 'zero storage writes when future CUP_KEY detected');
        t.equal(afterCupFuture.problem, 'newer', 'newer problem latched from CUP_KEY');
        t.equal(afterCupFuture.vol, 0.3, 'in-memory preference change still works');

        // Remove future CUP_KEY AND primary KEY, then run another preference write AND a race finish -> still ZERO writes
        await t.page.evaluate(([k, ck]) => {
          window.__futLog.origRem.call(localStorage, ck);
          window.__futLog.origRem.call(localStorage, k);
        }, [KEY, CUP_KEY]);

        await t.page.locator('[data-act="set"][data-k="musicVol"][data-v="0.4"]').click();
        await waitSettle(t.page);
        await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', mode: 'timetrial', count: 1, laps: 1, paused: true, autoplay: true, seed: 4 });
        await t.stepUntil((s) => s.race.phase === 'done', { max: 60 * 240, chunk: 600, label: 'future latch finish' });
        await waitSettle(t.page);

        const afterRemoveAndFinish = await t.page.evaluate(() => ({
          calls: window.__futLog.calls.slice(),
          problem: window.TR_APP.App.saveProblem,
          musicVol: window.TR_APP.App.save.settings.musicVol,
          races: window.TR_APP.App.save.stats.races,
        }));
        t.equal(afterRemoveAndFinish.calls.length, 0, 'zero setItem/removeItem calls even after future key removed and race finished');
        t.equal(afterRemoveAndFinish.problem, 'newer', 'newer latch stays permanent for visit');
        t.equal(afterRemoveAndFinish.musicVol, 0.4, 'in-memory setting applied');
        t.expect(afterRemoveAndFinish.races >= 3, 'in-memory race progress kept');
      } finally {
        await t.page.evaluate(() => {
          if (window.__futLog) {
            Storage.prototype.setItem = window.__futLog.origSet;
            Storage.prototype.removeItem = window.__futLog.origRem;
          }
        });
      }
    },
  },
];
