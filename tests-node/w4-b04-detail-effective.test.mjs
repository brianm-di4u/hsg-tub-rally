import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIERS, Governor, CLIMB, detailStatus } from '../src/js/gfx/tiers.js';
import { Screens } from '../src/js/ui/screens.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('W5-P-N03: detailStatus distinguishes live tier, preference, governor reduction, pending reload, and blocked storage', () => {
  // 1) Boot saved Medium, no change yet
  const settledMed = detailStatus({ tier: 'medium', pref: 'medium', bootPref: 'medium', govStart: 'medium', govAuto: false, unsaved: false });
  assert.equal(settledMed.live, 'medium');
  assert.equal(settledMed.chosen, 'medium');
  assert.equal(settledMed.pending, false);
  assert.equal(settledMed.reduced, false);
  assert.equal(settledMed.text, 'Active now: Medium · Selected: Medium.');
  assert.doesNotMatch(settledMed.text, /reload|not saved|system/i);

  // 2) Boot saved Medium, choose Low with working storage -> pending reload
  const pendingLow = detailStatus({ tier: 'medium', pref: 'low', bootPref: 'medium', govStart: 'medium', govAuto: false, unsaved: false });
  assert.equal(pendingLow.live, 'medium');
  assert.equal(pendingLow.chosen, 'low');
  assert.equal(pendingLow.pending, true);
  assert.equal(pendingLow.text, 'Active now: Medium · Saved: Low · Reload to apply.');
  assert.doesNotMatch(pendingLow.text, /not saved|system/i);

  // 3) After reload with saved Low -> active tier and pending notice agree
  const reloadedLow = detailStatus({ tier: 'low', pref: 'low', bootPref: 'low', govStart: 'low', govAuto: false, unsaved: false });
  assert.equal(reloadedLow.live, 'low');
  assert.equal(reloadedLow.pending, false);
  assert.equal(reloadedLow.text, 'Active now: Low · Selected: Low.');
  assert.doesNotMatch(reloadedLow.text, /reload/i);

  // 4) Auto on desktop (starts Medium) vs mobile (starts Low)
  const autoDesk = detailStatus({ tier: 'medium', pref: 'auto', bootPref: 'auto', govStart: 'medium', govAuto: true, unsaved: false });
  assert.equal(autoDesk.pending, false);
  assert.equal(autoDesk.reduced, false);
  assert.equal(autoDesk.text, 'Active now: Medium · Selected: Auto.');

  const autoMob = detailStatus({ tier: 'low', pref: 'auto', bootPref: 'auto', govStart: 'low', govAuto: true, unsaved: false });
  assert.equal(autoMob.pending, false);
  assert.equal(autoMob.reduced, false);
  assert.equal(autoMob.text, 'Active now: Low · Selected: Auto.');

  // 5) Auto after governor step-down (Medium -> Low)
  const autoReduced = detailStatus({ tier: 'low', pref: 'auto', bootPref: 'auto', govStart: 'medium', govAuto: true, unsaved: false });
  assert.equal(autoReduced.reduced, true);
  assert.equal(autoReduced.pending, false);
  assert.equal(autoReduced.text, 'Active now: Low (Auto reduced from Medium) · Selected: Auto.');

  // 6) Auto reduced to Low, then user selects High -> still active Low (no in-race promotion), saved High pending reload
  const reducedPendingHigh = detailStatus({ tier: 'low', pref: 'high', bootPref: 'auto', govStart: 'medium', govAuto: true, unsaved: false });
  assert.equal(reducedPendingHigh.reduced, true);
  assert.equal(reducedPendingHigh.pending, true);
  assert.equal(reducedPendingHigh.text, 'Active now: Low (Auto reduced from Medium) · Saved: High · Reload to apply.');

  // 7) Boot Auto (live Medium), pin Medium -> distinguishes Auto live from saved Medium pending reload
  const pinOverAuto = detailStatus({ tier: 'medium', pref: 'medium', bootPref: 'auto', govStart: 'medium', govAuto: true, unsaved: false });
  assert.equal(pinOverAuto.pending, true);
  assert.equal(pinOverAuto.text, 'Active now: Medium (Auto) · Saved: Medium · Reload to apply.');

  // 8) Blocked storage with pending change -> NEVER promises persistence or "Reload to apply"
  const blockedPending = detailStatus({ tier: 'medium', pref: 'low', bootPref: 'medium', govStart: 'medium', govAuto: false, unsaved: true });
  assert.equal(blockedPending.pending, true);
  assert.equal(blockedPending.unsaved, true);
  assert.equal(blockedPending.text, 'Active now: Medium · Selected: Low · Not saved (this tab only; reload will not apply it).');
  assert.doesNotMatch(blockedPending.text, /Saved:|Reload to apply|system/i);

  // 9) Blocked storage without pending change -> truthful unsaved notice, no persistence promise
  const blockedIdle = detailStatus({ tier: 'medium', pref: 'auto', bootPref: 'auto', govStart: 'medium', govAuto: true, unsaved: true });
  assert.equal(blockedIdle.pending, false);
  assert.equal(blockedIdle.text, 'Active now: Medium · Selected: Auto. Not saved (this tab only).');
  assert.doesNotMatch(blockedIdle.text, /Saved:|Reload to apply|system/i);

  // 10) CD-WF0-05: Governor never promotes during an active race; only climbs between races under Auto
  const g = new Governor('medium', true);
  let drop = null;
  for (let i = 0; i < 6 * 30; i++) drop = g.frame(1 / 30, true, 1, true) || drop;
  assert.equal(drop, 'low', 'slow frames step Auto governor down to Low');
  let midUp = null;
  for (let i = 0; i < CLIMB.windows * 2 * 60 + 30; i++) midUp = g.frame(1 / 60, true, 1, true) || midUp;
  assert.equal(midUp, null, 'governor never steps up during an active race (CD-WF0-05)');
  assert.equal(g.tier, 'low');
  g.endRace();
  assert.equal(g.climb(false), null, 'pinned quality disables between-race climb');
  assert.equal(g.tier, 'low');
  assert.ok(TIERS.low && TIERS.medium && TIERS.high, 'all three render tiers intact');
});

test('W5-P-N03: Screens.setDetail defers announcement until save settles, announces once, and stays truthful under blocked storage', () => {
  function makeChip(k, v) {
    const attrs = { 'aria-pressed': 'false' }, classes = new Set(['chip']);
    return {
      dataset: { k, v },
      classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), has: (c) => classes.has(c) },
      setAttribute: (a, val) => { attrs[a] = String(val); },
      getAttribute: (a) => attrs[a] ?? null,
    };
  }
  function makeNote(initial = '') {
    let val = initial;
    const writes = [];
    return {
      writes,
      get textContent() { return val; },
      set textContent(next) { val = String(next); writes.push(val); },
    };
  }
  const qChips = ['auto', 'low', 'medium', 'high'].map((v) => makeChip('quality', v));
  const rChips = ['native', 'crisp', 'authentic'].map((v) => makeChip('res', v));
  const rn = makeNote('Active now: Sharp · applies immediately.');
  const dn = makeNote('Active now: Medium · Selected: Medium.');

  const model = { tier: 'medium', pref: 'medium', bootPref: 'medium', govStart: 'medium', govAuto: false, res: 'native', unsaved: false, pend: 0 };
  const scr = {
    cur: 'settings',
    app: { save: { settings: { quality: 'medium', res: 'native' } }, detail: () => ({ ...model }) },
    root: {
      querySelector: (sel) => (sel === '#res-note' ? rn : sel === '#detail-note' ? dn : null),
      querySelectorAll: (sel) => (sel === '[data-k="quality"]' ? qChips : sel === '[data-k="res"]' ? rChips : []),
    },
  };

  // Initial sync with matching text writes zero times
  Screens.prototype.setDetail.call(scr);
  assert.equal(dn.writes.length, 0, 'no redundant live announcement when state unchanged');
  assert.equal(qChips[2].dataset.live, 'true', 'Medium chip marked live');
  assert.equal(qChips[2].getAttribute('aria-pressed'), 'true', 'Medium chip pressed');

  // Click Low while save is still in-flight (pend: 1): chip updates immediately, #detail-note waits for save result
  model.pref = 'low';
  scr.app.save.settings.quality = 'low';
  model.pend = 1;
  Screens.prototype.setDetail.call(scr);
  assert.equal(qChips[1].getAttribute('aria-pressed'), 'true', 'Low chip immediately pressed');
  assert.equal(qChips[1].classList.has('sel'), true, 'Low chip immediately selected');
  assert.equal(qChips[2].dataset.live, 'true', 'Medium chip remains live tier');
  assert.equal(qChips[1].dataset.live, undefined, 'pending Low chip is NOT marked live tier');
  assert.equal(dn.writes.length, 0, 'in-flight save does not announce premature persistence promise');

  // Storage fails -> pend: 0, unsaved: true -> announces ONCE with truthful unsaved message
  model.pend = 0;
  model.unsaved = true;
  Screens.prototype.setDetail.call(scr);
  assert.equal(dn.writes.length, 1, 'announces exactly once when blocked write settles');
  assert.equal(dn.writes[0], 'Active now: Medium · Selected: Low · Not saved (this tab only; reload will not apply it).');
  assert.doesNotMatch(dn.writes[0], /Saved:|Reload to apply/);

  // Picture changes immediately even while storage blocked; Detail live region emits zero extra writes
  model.res = 'crisp';
  scr.app.save.settings.res = 'crisp';
  Screens.prototype.setDetail.call(scr);
  assert.equal(rChips[1].getAttribute('aria-pressed'), 'true', '480p chip immediately pressed');
  assert.equal(rn.textContent, 'Active now: 480p · applies immediately. Not saved (this tab only).');
  assert.equal(dn.writes.length, 1, 'Picture change does not re-announce Detail status');

  // Storage recovers -> pend: 0, unsaved: false -> updates truthfully once to Saved + Reload to apply
  model.unsaved = false;
  Screens.prototype.setDetail.call(scr);
  assert.equal(dn.writes.length, 2, 'recovery updates Detail status once');
  assert.equal(dn.writes[1], 'Active now: Medium · Saved: Low · Reload to apply.');
  assert.equal(rn.textContent, 'Active now: 480p · applies immediately.');

  // Repeated sync with same state emits zero extra writes
  Screens.prototype.setDetail.call(scr);
  assert.equal(dn.writes.length, 2, 'idempotent sync emits zero extra announcements');
});

test('W5-P-N03: source wiring preserves Settings group semantics, .set-note isolation, and CSS guardrails', () => {
  const mainSrc = read('src/js/main.js');
  const scrSrc = read('src/js/ui/screens.js');
  const cssSrc = read('src/styles/main.css');

  assert.match(mainSrc, /A\.bootQuality\s*=\s*cfg\(\)\.quality\s*\|\|\s*'auto'/, 'main.js records bootQuality before pickTier/Governor');
  assert.match(mainSrc, /detail:\s*\(\)\s*=>\s*\(\{\s*tier:\s*A\.tier,\s*pref:\s*cfg\(\)\.quality,\s*bootPref:\s*A\.bootQuality/, 'main.js passes live tier and boot preference into Settings model');
  assert.match(mainSrc, /A\.screens\?\.setDetail\?\.\(\)/, 'applyTier syncs Settings Detail view when governor shifts tier');
  assert.match(mainSrc, /A\.savePend\s*=/, 'setPreferences defers Detail status announcement until storage settles');

  assert.match(scrSrc, /id="res-note"/, 'Picture row includes inline #res-note inside Picture group');
  assert.match(scrSrc, /id="detail-note"\s+role="status"/, 'Detail row includes role=status #detail-note inside Detail group');
  assert.match(scrSrc, /aria-describedby="detail-note"/, 'Detail group and chips reference #detail-note');
  assert.match(scrSrc, /aria-describedby="res-note"/, 'Picture group and chips reference #res-note');
  assert.match(scrSrc, /aria-labelledby="s-\$\{k\} \$\{id\}"/, 'Settings chips keep group + value aria-labelledby');
  assert.equal((scrSrc.match(/class="set-note"/g) || []).length, 1, 'only Sound-Off note uses .set-note (preserves council-w3-b)');

  assert.match(cssSrc, /\.set-sub\s*\{/, 'main.css styles .set-sub inside Settings groups');
  assert.match(cssSrc, /\.screens\s+\.chip\[data-live="true"\]:not\(\.sel\):not\(:focus\)\s*\{[^}]*border-style:\s*dashed/, 'active tier chip uses dashed cool border when unselected (no gold, no box shift)');
});
