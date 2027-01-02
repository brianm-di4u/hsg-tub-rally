// W4-B04 (W5-P-N03 / w5p-detail-effective): Verify Detail active render tier vs saved preference,
// immediate Picture updates, Pause/Resume race integrity, single live-region announcements,
// Auto governor reduction, blocked storage truthfulness, reload agreement, and layout on desktop & mobile.
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SAVE } from '../src/js/save.js';

const KEY = 'hsg-tub-rally-v1';
const OUT_DIR = process.env.W4_B04_OUT || '';

async function saveShot(page, vp, name) {
  if (!OUT_DIR) return;
  const dir = path.join(OUT_DIR, vp);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function seedAndReload(t, settings = {}) {
  const sv = DEFAULT_SAVE();
  Object.assign(sv.settings, { sound: false, music: false, seenIntro: true, res: 'native', quality: 'medium', ...settings });
  await t.page.evaluate(([k, v]) => {
    localStorage.clear();
    localStorage.setItem(k, JSON.stringify(v));
  }, [KEY, sv]);
  await t.reload();
  await t.waitIdle(15000);
}

async function activate(t, selector) {
  const loc = t.page.locator(selector).first();
  if (t.viewport === 'mobile') {
    await loc.tap({ timeout: 10000 });
  } else {
    await loc.focus();
    await t.page.keyboard.press('Enter');
  }
  await t.page.evaluate(() => TR_APP.App.saving);
  await t.waitFrames(3);
}

async function snapSettings(page) {
  return page.evaluate(() => {
    const a = window.TR_APP.App;
    const grpOf = (k) => document.querySelector(`[data-k="${k}"]`)?.closest('[role="group"]');
    const resGrp = grpOf('res'), detGrp = grpOf('quality');
    const resNote = document.getElementById('res-note');
    const detNote = document.getElementById('detail-note');
    const chips = (k) => [...document.querySelectorAll(`.panel.settings [data-k="${k}"]`)].map((b) => {
      const ids = (b.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
      const accName = ids.map((id) => document.getElementById(id)?.textContent?.trim() || '').join(' ');
      const r = b.getBoundingClientRect();
      return {
        v: b.dataset.v,
        text: b.textContent.trim(),
        accName,
        pressed: b.getAttribute('aria-pressed'),
        sel: b.classList.contains('sel'),
        live: b.dataset.live || null,
        desc: b.getAttribute('aria-describedby') || null,
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });
    const ae = document.activeElement;
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem('hsg-tub-rally-v1'))?.settings || null; } catch {}
    return {
      screen: document.body.dataset.screen || null,
      liveTier: a.tier,
      builtTier: a.builtTier || a.tier,
      bootQuality: a.bootQuality,
      govStart: a.governor?.start || null,
      govAuto: !!a.governor?.auto,
      resMode: a.renderer?.mode || null,
      prefQuality: a.save.settings.quality,
      prefRes: a.save.settings.res,
      storedQuality: stored?.quality ?? null,
      storedRes: stored?.res ?? null,
      saveProblem: a.saveProblem || null,
      saveStatusVisible: !!document.querySelector('[data-save-status]'),
      resGroupLabel: resGrp?.getAttribute('aria-label') || null,
      resGroupDesc: resGrp?.getAttribute('aria-describedby') || null,
      resNoteInGroup: !!(resGrp && resNote && resGrp.contains(resNote)),
      resNoteText: resNote?.textContent?.trim() || '',
      detGroupLabel: detGrp?.getAttribute('aria-label') || null,
      detGroupDesc: detGrp?.getAttribute('aria-describedby') || null,
      detNoteInGroup: !!(detGrp && detNote && detGrp.contains(detNote)),
      detNoteRole: detNote?.getAttribute('role') || null,
      detNoteText: detNote?.textContent?.trim() || '',
      resChips: chips('res'),
      detChips: chips('quality'),
      focus: ae ? { k: ae.dataset?.k || null, v: ae.dataset?.v || null, act: ae.dataset?.act || null } : null,
      overflowX: document.documentElement.scrollWidth > innerWidth + 1,
    };
  });
}

async function watchDetailNote(page) {
  await page.evaluate(() => {
    window.__w4b04Writes = [];
    const el = document.getElementById('detail-note');
    if (window.__w4b04Obs) window.__w4b04Obs.disconnect();
    const obs = new MutationObserver(() => {
      window.__w4b04Writes.push(el.textContent.trim());
    });
    obs.observe(el, { childList: true, characterData: true, subtree: true });
    window.__w4b04Obs = obs;
  });
}

async function readDetailWrites(page) {
  return page.evaluate(() => {
    if (window.__w4b04Obs) {
      const recs = window.__w4b04Obs.takeRecords();
      if (recs.length) {
        const el = document.getElementById('detail-note');
        window.__w4b04Writes.push(el.textContent.trim());
      }
    }
    return window.__w4b04Writes.slice();
  });
}

export const tests = [
  {
    name: 'W4-B04 w5p-detail-effective: saved Medium -> Title & Pause Settings -> choose Low & Picture 480p -> Resume intact -> reload Low',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      await seedAndReload(t, { quality: 'medium', res: 'native' });

      // 1) Open Settings from Title with saved Medium
      await activate(t, '[data-act="settings"]');
      const sTitle = await snapSettings(t.page);
      t.log('title-settings-medium', JSON.stringify(sTitle));
      t.equal(sTitle.screen, 'settings', 'Settings opened from Title');
      t.equal(sTitle.liveTier, 'medium', 'booted live tier is Medium');
      t.equal(sTitle.bootQuality, 'medium', 'boot quality preference recorded as Medium');
      t.equal(sTitle.resGroupLabel, 'Picture', 'Picture group keeps accessible name');
      t.equal(sTitle.resGroupDesc, 'res-note', 'Picture group described by #res-note');
      t.equal(sTitle.resNoteInGroup, true, '#res-note lives inside Picture group');
      t.equal(sTitle.resNoteText, 'Active now: Sharp · applies immediately.', 'Picture states immediate update');
      t.equal(sTitle.detGroupLabel, 'Detail', 'Detail group keeps accessible name');
      t.equal(sTitle.detGroupDesc, 'detail-note', 'Detail group described by #detail-note');
      t.equal(sTitle.detNoteInGroup, true, '#detail-note lives inside Detail group');
      t.equal(sTitle.detNoteRole, 'status', '#detail-note exposes role=status');
      t.equal(sTitle.detNoteText, 'Active now: Medium · Selected: Medium.', 'settled Medium shows active tier and preference without pending reload');
      t.equal(sTitle.detChips.find((c) => c.v === 'medium')?.live, 'true', 'Medium chip marked live');
      t.equal(sTitle.detChips.find((c) => c.v === 'medium')?.pressed, 'true', 'Medium chip pressed');
      t.expect(sTitle.detChips.every((c) => c.accName === `Detail ${c.text}` && c.w >= 44 && c.h >= 44), 'Detail chips keep accessible names and >=44px targets');
      t.expect(sTitle.resChips.every((c) => c.accName === `Picture ${c.text}` && c.w >= 44 && c.h >= 44), 'Picture chips keep accessible names and >=44px targets');
      t.equal(sTitle.overflowX, false, 'zero horizontal overflow in Title Settings');
      await saveShot(t.page, t.viewport, '01-title-settings-medium');

      // 2) Close Settings, enter a live race, pause, and open Settings from Pause
      await activate(t, '[data-act="back"]');
      t.equal((await t.state()).screen, 'title', 'returned to Title');
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', mode: 'quick', laps: 1, count: 4, seed: 11, paused: false });
      await t.game('act', 'skipCountdown');
      await t.game('step', 12);
      await t.waitFrames(2);

      if (t.viewport === 'mobile') {
        await t.page.locator('#t-pause').tap({ timeout: 10000 });
      } else {
        await t.page.keyboard.press('Escape');
      }
      await t.waitFrames(3);
      const raceAtPause = await t.page.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player];
        return { screen: document.body.dataset.screen, hash: window.__game.act('hash'), time: +r.time.toFixed(4), gal: +k.water.gal.toFixed(3), s: +k.s.toFixed(3), tier: a.tier, mode: a.renderer.mode };
      });
      t.equal(raceAtPause.screen, 'pause', 'paused live race');
      t.equal(raceAtPause.tier, 'medium', 'live race running at Medium');

      await activate(t, '[data-act="settings"]');
      await watchDetailNote(t.page);

      // 3) Choose Low via keyboard (desktop) or touch (mobile)
      if (t.viewport === 'mobile') {
        await t.page.locator('[data-k="quality"][data-v="low"]').tap({ timeout: 10000 });
      } else {
        // From Settings initial focus (Picture Sharp), ArrowDown -> Detail row, navigate to Low, press Enter
        await t.page.keyboard.press('ArrowDown');
        await t.waitFrames(2);
        const target = t.page.locator('[data-k="quality"][data-v="low"]');
        await target.focus();
        await t.page.keyboard.press('Enter');
      }
      await t.page.evaluate(() => TR_APP.App.saving);
      await t.waitFrames(3);

      const writesAfterLow = await readDetailWrites(t.page);
      const sPauseLow = await snapSettings(t.page);
      t.log('pause-settings-low', JSON.stringify({ writesAfterLow, sPauseLow }));
      t.equal(writesAfterLow.length, 1, 'choosing Low announces Detail change exactly once');
      t.equal(sPauseLow.detNoteText, 'Active now: Medium · Saved: Low · Reload to apply.', 'distinguishes live Medium from saved Low with pending reload');
      t.equal(sPauseLow.liveTier, 'medium', 'live render tier remains Medium during paused race (no forced reload)');
      t.equal(sPauseLow.prefQuality, 'low', 'in-memory quality preference updated to Low');
      t.equal(sPauseLow.storedQuality, 'low', 'Low preference persisted to storage');
      t.equal(sPauseLow.detChips.find((c) => c.v === 'low')?.pressed, 'true', 'Low chip marked selected');
      t.equal(sPauseLow.detChips.find((c) => c.v === 'low')?.live, null, 'Low chip is NOT marked live');
      t.equal(sPauseLow.detChips.find((c) => c.v === 'medium')?.live, 'true', 'Medium chip remains marked live');
      t.equal(sPauseLow.detChips.find((c) => c.v === 'medium')?.pressed, 'false', 'Medium chip no longer pressed');
      t.equal(sPauseLow.focus?.k, 'quality', 'focus stays on Detail row');
      t.equal(sPauseLow.focus?.v, 'low', 'focus stays on Low chip');

      // 4) Change Picture to 480p via keyboard/touch -> applies immediately, zero extra Detail announcement
      await activate(t, '[data-k="res"][data-v="crisp"]');
      const writesAfterPic = await readDetailWrites(t.page);
      const sPausePic = await snapSettings(t.page);
      t.log('pause-settings-pic', JSON.stringify({ writesAfterPic, sPausePic }));
      t.equal(sPausePic.resMode, 'crisp', 'Picture 480p applies to renderer immediately');
      t.equal(sPausePic.resNoteText, 'Active now: 480p · applies immediately.', 'Picture note reflects live 480p immediately');
      t.equal(sPausePic.liveTier, 'medium', 'Detail active tier still Medium after Picture change');
      t.equal(sPausePic.detNoteText, 'Active now: Medium · Saved: Low · Reload to apply.', 'Detail pending notice stays accurate');
      t.equal(writesAfterPic.length, 1, 'Picture change emits zero extra Detail status announcements');
      t.equal(sPausePic.focus?.k, 'res', 'focus stays on Picture row');
      t.equal(sPausePic.focus?.v, 'crisp', 'focus stays on 480p chip');
      t.equal(sPausePic.overflowX, false, 'zero horizontal overflow in Pause Settings');
      await saveShot(t.page, t.viewport, '02-pause-settings-pending');

      // Verify held race remained completely untouched while in Settings
      const raceStillHeld = await t.page.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player];
        return { hash: window.__game.act('hash'), time: +r.time.toFixed(4), gal: +k.water.gal.toFixed(3), s: +k.s.toFixed(3) };
      });
      t.equal(raceStillHeld.hash, raceAtPause.hash, 'held race simulation hash unchanged across Settings edits');
      t.equal(raceStillHeld.time, raceAtPause.time, 'held race clock unchanged');

      // 5) Return to Pause -> Resume -> verify race advances cleanly at Medium tier & 480p Picture
      await activate(t, '[data-act="back"]');
      t.equal((await t.state()).screen, 'pause', 'Done returns to Pause');
      await activate(t, '[data-act="resume"]');
      await t.page.waitForFunction(() => window.__game.getState().resumeHold === 0, null, { timeout: 10000 });
      await t.page.waitForFunction((h) => window.__game.act('hash') !== h, raceAtPause.hash, { timeout: 10000 });
      const resumed = await t.state();
      t.equal(resumed.render.tier, 'medium', 'resumed race stays at Medium tier until reload');
      t.equal(resumed.render.mode, 'crisp', 'resumed race renders immediately at 480p');

      // 6) Leave play cleanly, then reload -> active tier and cleared pending notice agree with renderer
      await t.game('scene', 'title');
      await t.reload();
      await t.waitIdle(15000);
      await activate(t, '[data-act="settings"]');
      const sReload = await snapSettings(t.page);
      t.log('reloaded-settings-low', JSON.stringify(sReload));
      t.equal(sReload.liveTier, 'low', 'after reload, active render tier is Low');
      t.equal(sReload.builtTier, 'low', 'after reload, built world tier is Low');
      t.equal(sReload.bootQuality, 'low', 'after reload, bootQuality is Low');
      t.equal(sReload.resMode, 'crisp', 'after reload, Picture stays 480p');
      t.equal(sReload.detNoteText, 'Active now: Low · Selected: Low.', 'after reload, pending notice clears and agrees with renderer');
      t.equal(sReload.detChips.find((c) => c.v === 'low')?.live, 'true', 'Low chip marked live after reload');
      t.equal(sReload.detChips.find((c) => c.v === 'low')?.pressed, 'true', 'Low chip pressed after reload');
      t.equal(sReload.detChips.find((c) => c.v === 'medium')?.live, null, 'Medium chip no longer marked live');
      await saveShot(t.page, t.viewport, '03-reloaded-settings-low');
    },
  },
  {
    name: 'W4-B04 w5p-detail-effective: Auto after governor reduction names reduced live tier and refuses in-race promotion',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      await seedAndReload(t, { quality: 'auto', res: 'native' });

      // Check initial Auto disclosure on both devices (desktop starts Medium, mobile starts Low)
      await activate(t, '[data-act="settings"]');
      const sInit = await snapSettings(t.page);
      t.log('auto-init', JSON.stringify(sInit));
      const expectedStart = t.viewport === 'desktop' ? 'medium' : 'low';
      t.equal(sInit.liveTier, expectedStart, `Auto starts at ${expectedStart} on ${t.viewport}`);
      t.equal(sInit.detNoteText, `Active now: ${expectedStart === 'medium' ? 'Medium' : 'Low'} · Selected: Auto.`, 'Auto names live tier separately from Auto preference');
      t.equal(sInit.detChips.find((c) => c.v === 'auto')?.pressed, 'true', 'Auto chip pressed');
      t.equal(sInit.detChips.find((c) => c.v === expectedStart)?.live, 'true', 'live tier chip marked separately from Auto');
      await activate(t, '[data-act="back"]');

      // On mobile, Auto starts at Low; to also exercise a real Auto governor reduction on mobile,
      // boot Medium with governor.auto enabled (matching w2-b13-tier-variants.test.mjs) so both viewports verify reduction.
      if (t.viewport === 'mobile') {
        await seedAndReload(t, { quality: 'medium', res: 'native' });
        await t.page.evaluate(() => {
          const a = window.TR_APP.App;
          a.bootQuality = 'auto';
          a.save.settings.quality = 'auto';
          a.governor.auto = true;
          a.governor.start = 'medium';
        });
      }

      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', mode: 'quick', laps: 1, count: 4, seed: 12, paused: true });
      await t.game('act', 'skipCountdown');

      // Drive real Governor.frame() slow windows to trigger genuine Auto step-down (Medium -> Low)
      const dropTier = await t.page.evaluate(() => {
        const a = window.TR_APP.App, g = a.governor;
        let down = null;
        for (let i = 0; i < 6 * 30 && !down; i++) down = g.frame(1 / 30, true, 12, true);
        if (down) window.__game.act('governorDown', down);
        return { down, tier: a.tier, start: g.start, auto: g.auto };
      });
      t.log('auto-drop', JSON.stringify(dropTier));
      t.equal(dropTier.down, 'low', 'governor stepped down from Medium to Low');
      t.equal(dropTier.tier, 'low', 'active render tier is now Low');

      // Pause and open Settings -> Auto must distinguish reduced live Low from Auto preference
      await t.game('scene', 'pause');
      await activate(t, '[data-act="settings"]');
      const sRed = await snapSettings(t.page);
      t.log('auto-reduced-settings', JSON.stringify(sRed));
      t.equal(sRed.detNoteText, 'Active now: Low (Auto reduced from Medium) · Selected: Auto.', 'explains Auto governor reduction from Medium to Low');
      t.equal(sRed.detChips.find((c) => c.v === 'auto')?.pressed, 'true', 'Auto chip stays selected');
      t.equal(sRed.detChips.find((c) => c.v === 'low')?.live, 'true', 'Low chip marked live after reduction');
      t.equal(sRed.detChips.find((c) => c.v === 'medium')?.live, null, 'Medium chip no longer live after reduction');
      await saveShot(t.page, t.viewport, '04-auto-governor-reduced');

      // Choosing High while paused under reduced Low MUST NOT promote in-race (CD-WF0-05)
      await watchDetailNote(t.page);
      await activate(t, '[data-k="quality"][data-v="high"]');
      const writesHigh = await readDetailWrites(t.page);
      const sHigh = await snapSettings(t.page);
      t.log('auto-reduced-pick-high', JSON.stringify({ writesHigh, sHigh }));
      t.equal(writesHigh.length, 1, 'choosing High announces once');
      t.equal(sHigh.liveTier, 'low', 'live tier remains Low (zero in-race promotion, CD-WF0-05)');
      t.equal(sHigh.detNoteText, 'Active now: Low (Auto reduced from Medium) · Saved: High · Reload to apply.', 'names reduced live tier, saved High, and pending reload');
    },
  },
  {
    name: 'W4-B04 w5p-detail-effective: blocked storage never promises persistence, updates Picture immediately, and recovers truthfully',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      await seedAndReload(t, { quality: 'medium', res: 'native' });
      await activate(t, '[data-act="settings"]');

      // Fault storage writes before changing Detail
      await t.page.evaluate(() => {
        window.__origSetItem = Storage.prototype.setItem;
        window.__blockWrite = true;
        Storage.prototype.setItem = function (k, v) {
          if (k === 'hsg-tub-rally-v1' && window.__blockWrite) throw new Error('quota blocked');
          return window.__origSetItem.call(this, k, v);
        };
      });

      await watchDetailNote(t.page);
      await activate(t, '[data-k="quality"][data-v="low"]');
      const blockedWrites = await readDetailWrites(t.page);
      const sBlocked = await snapSettings(t.page);
      t.log('blocked-storage-low', JSON.stringify({ blockedWrites, sBlocked }));

      t.equal(blockedWrites.length, 1, 'blocked write announces Detail status exactly once (no transient Saved promise)');
      t.equal(sBlocked.detNoteText, 'Active now: Medium · Selected: Low · Not saved (this tab only; reload will not apply it).', 'truthful unsaved notice under blocked storage');
      t.expect(!/Saved:|Reload to apply/.test(blockedWrites[0]), 'never promises persistence or reload-to-apply when storage fails');
      t.equal(sBlocked.liveTier, 'medium', 'live tier remains Medium');
      t.equal(sBlocked.storedQuality, 'medium', 'blocked write left storage at Medium');
      t.equal(sBlocked.saveProblem, 'blocked', 'App.saveProblem reflects blocked storage');
      t.equal(sBlocked.saveStatusVisible, true, 'panel save status warning visible');
      t.equal(sBlocked.overflowX, false, 'zero horizontal overflow under blocked storage notice');

      // Change Picture while blocked: renderer STILL updates immediately, note stays truthful, zero extra Detail announcements
      await activate(t, '[data-k="res"][data-v="crisp"]');
      const writesAfterBlockedPic = await readDetailWrites(t.page);
      const sBlockedPic = await snapSettings(t.page);
      t.log('blocked-storage-pic', JSON.stringify({ writesAfterBlockedPic, sBlockedPic }));
      t.equal(sBlockedPic.resMode, 'crisp', 'Picture 480p applies immediately even when storage is blocked');
      t.equal(sBlockedPic.resNoteText, 'Active now: 480p · applies immediately. Not saved (this tab only).', 'Picture note shows immediate apply and unsaved status');
      t.equal(writesAfterBlockedPic.length, 1, 'Picture change while blocked emits zero extra Detail announcements');
      await saveShot(t.page, t.viewport, '05-blocked-storage-settings');

      // Restore storage and retry save -> flushes pending Low & 480p and updates Detail note truthfully once
      await t.page.evaluate(() => { window.__blockWrite = false; });
      await activate(t, '[data-k="quality"][data-v="low"]');
      const writesRecovered = await readDetailWrites(t.page);
      const sRec = await snapSettings(t.page);
      t.log('recovered-storage', JSON.stringify({ writesRecovered, sRec }));
      t.equal(writesRecovered.length, 2, 'storage recovery updates Detail note once');
      t.equal(sRec.detNoteText, 'Active now: Medium · Saved: Low · Reload to apply.', 'after recovery, Detail truthfully reports Saved + Reload to apply');
      t.equal(sRec.resNoteText, 'Active now: 480p · applies immediately.', 'after recovery, Picture clears Not saved suffix');
      t.equal(sRec.storedQuality, 'low', 'pending Low flushed to storage on recovery');
      t.equal(sRec.storedRes, 'crisp', 'pending 480p flushed to storage on recovery');
      t.equal(sRec.saveStatusVisible, false, 'save status banner clears on recovery');

      await t.page.evaluate(() => {
        if (window.__origSetItem) Storage.prototype.setItem = window.__origSetItem;
      });
    },
  },
];
