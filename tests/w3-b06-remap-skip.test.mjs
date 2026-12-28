// W3-B06 (W5-S5-03 / tub5_remap_skip): Saved KeyT -> Hop with unseen lessons, Controls capture/cancel/swap
// focus & accessible action names, Help keyboard + actual touch Steer pad & hand layout sync, pressing T
// performs Hop alone without opting out of tips, explicit focusable Skip persists across reload, and
// 2-press Reset keys restores defaults across reload.
import fs from 'node:fs';
import path from 'node:path';

const SAVE_KEY = 'hsg-tub-rally-v1';
const OUT_DIR = process.env.W3_B06_OUT || '';

async function saveShot(page, vp, name) {
  if (!OUT_DIR) return;
  const dir = path.join(OUT_DIR, vp);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function activeControlInfo(page) {
  return page.evaluate(() => {
    const e = document.activeElement;
    const lblIds = (e?.getAttribute?.('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
    const accName = lblIds.length
      ? lblIds.map((id) => document.getElementById(id)?.textContent?.trim() || '').filter(Boolean).join(' ')
      : (e?.getAttribute?.('aria-label') || e?.textContent?.trim() || '');
    return {
      screen: document.body.dataset.screen || null,
      a: e?.dataset?.a || null,
      act: e?.dataset?.act || null,
      capturing: e?.dataset?.capturing || null,
      text: e?.textContent?.trim() || '',
      accName,
      sub: document.querySelector('.panel.controls .sub')?.textContent?.trim() || '',
    };
  });
}

export const tests = [{
  name: 'W3-B06 tub5_remap_skip: saved T->Hop, Controls capture/cancel/swap accessible names, Help & touch pad sync, T hops without skip, explicit Skip & Reset persist',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(12000);
    // 1) Seed saved KeyT -> Hop binding with unseen lessons (seenIntro: false, autoPush: false) and reload
    await t.page.evaluate((k) => {
      const raw = JSON.parse(localStorage.getItem(k) || '{}');
      raw.v = raw.v || 1;
      raw.settings = { ...(raw.settings || {}), seenIntro: false, seenTips: [], autoPush: false, lefty: false, keys: { hop: ['KeyT'] } };
      localStorage.setItem(k, JSON.stringify(raw));
    }, SAVE_KEY);
    await t.reload();
    await t.waitIdle(12000);

    // 2) Open Settings -> Change keys
    await t.game('scene', 'settings');
    await t.waitFrames(2);
    await t.page.locator('[data-act="controls"]').click();
    await t.page.waitForFunction(() => document.body.dataset.screen === 'controls', null, { timeout: 10000 });
    await t.waitFrames(2);

    // Verify Hop row loaded saved T and exposes action+value accessible name
    const hopInit = await t.page.evaluate(() => {
      const b = document.querySelector('[data-a="hop"]');
      const ids = (b?.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
      return { text: b?.textContent?.trim(), accName: ids.map((id) => document.getElementById(id)?.textContent?.trim()).join(' ') };
    });
    t.equal(hopInit.text, 'T', 'loaded saved hop binding T');
    t.equal(hopInit.accName, 'Hop and slide T', 'Hop button accessible name includes action and key');

    // Click Hop to capture -> focus stays on hop, status names Hop and slide, accessible name updates
    await t.page.locator('[data-a="hop"]').click();
    await t.waitFrames(2);
    const capInfo = await activeControlInfo(t.page);
    t.log('capture-hop ' + JSON.stringify(capInfo));
    t.equal(capInfo.a, 'hop', 'capture keeps focus on hop row');
    t.equal(capInfo.capturing, '1', 'hop button enters capturing state');
    t.equal(capInfo.accName, 'Hop and slide Press a key...', 'accessible name tracks capturing row');
    t.expect(/Hop and slide/.test(capInfo.sub) && /Esc cancels/.test(capInfo.sub), 'status announces action being captured: ' + capInfo.sub);
    await saveShot(t.page, t.viewport, 'w3-b06-controls-capture-hop');

    // Press Escape to cancel -> focus stays on hop, binding stays T, cancellation announced
    await t.page.keyboard.press('Escape');
    await t.waitFrames(2);
    const cancelInfo = await activeControlInfo(t.page);
    t.log('cancel-hop ' + JSON.stringify(cancelInfo));
    t.equal(cancelInfo.a, 'hop', 'cancel keeps focus on hop row');
    t.equal(cancelInfo.capturing, '0', 'cancel exits capturing state');
    t.equal(cancelInfo.accName, 'Hop and slide T', 'accessible name restores saved key after cancel');
    t.expect(/Cancelled\. Hop and slide stays T\./.test(cancelInfo.sub), 'cancel status names action and kept key: ' + cancelInfo.sub);

    // Trade another bound key: capture Use item -> press KeyC (bound to Look back) -> swap announced, focus stays on item
    await t.page.locator('[data-a="item"]').click();
    await t.waitFrames(2);
    await t.page.keyboard.press('KeyC');
    await t.waitFrames(2);
    const swapInfo = await activeControlInfo(t.page);
    t.log('swap-item ' + JSON.stringify(swapInfo));
    t.equal(swapInfo.a, 'item', 'swap keeps focus on Use item row');
    t.equal(swapInfo.accName, 'Use item C', 'swapped Use item accessible name is Use item C');
    t.expect(/Use item is now C\./.test(swapInfo.sub) && /Look back is now X or J\./.test(swapInfo.sub), 'swap announces both actions: ' + swapInfo.sub);
    await saveShot(t.page, t.viewport, 'w3-b06-controls-swapped');

    // 3) Read Help: verify synced keyboard bindings (T hop, C use item, X/J look back) AND actual touch Steer pad & hand layout
    await t.game('scene', 'help');
    await t.waitFrames(2);
    if ((await t.page.locator('[data-act="helpAll"]').getAttribute('aria-expanded')) !== 'true') {
      await t.page.locator('[data-act="helpAll"]').click();
      await t.waitFrames(2);
    }
    const helpStd = await t.page.locator('.panel.help').innerText();
    t.expect(/\bT\b\s*hop\./.test(helpStd), 'Help shows remapped T for hop');
    t.expect(/\bC\b\s*use item/.test(helpStd), 'Help shows swapped C for use item');
    t.expect(/X\/J\s*look back/.test(helpStd), 'Help shows swapped X/J for look back');
    t.expect(helpStd.includes('Drag inside the bottom-left Steer pad (Standard layout) to steer.'), 'Help names actual bottom-left Steer pad and Standard layout');
    await saveShot(t.page, t.viewport, 'w3-b06-help-synced');

    await t.game('setState', { settings: { lefty: true } });
    await t.game('scene', 'help');
    await t.waitFrames(2);
    if ((await t.page.locator('[data-act="helpAll"]').getAttribute('aria-expanded')) !== 'true') {
      await t.page.locator('[data-act="helpAll"]').click();
      await t.waitFrames(2);
    }
    const helpMir = await t.page.locator('.panel.help').innerText();
    t.expect(helpMir.includes('Drag inside the bottom-right Steer pad (Mirrored layout) to steer.'), 'Mirrored Help names bottom-right Steer pad and Mirrored layout');
    await t.game('setState', { settings: { lefty: false } });

    // 4) Start a race with keyboard active -> press T once -> Hop fires WITHOUT opting out of tips
    await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 9, laps: 1, count: 4, paused: true });
    await t.waitIdle(12000);
    await t.game('act', 'skipCountdown');
    // Activate keyboard device and step so the goal tip is visible
    await t.page.keyboard.press('ShiftLeft');
    await t.game('step', 10);
    await t.waitFrames(2);
    const tipBefore = await t.page.evaluate(() => {
      const el = document.querySelector('.hud-tip'), b = el?.querySelector('button');
      return { hidden: el?.hidden, skip: b?.textContent?.trim(), tabIndex: b?.tabIndex, tips: window.__game.getState().tips };
    });
    t.log('tip-before-T ' + JSON.stringify(tipBefore));
    t.equal(tipBefore.hidden, false, 'first-run tip is visible');
    t.equal(tipBefore.skip, 'Skip tips', 'Skip button drops (T) while T is bound to Hop');
    t.equal(tipBefore.tabIndex, 0, 'Skip tips button is keyboard focusable');

    // Press KeyT once -> Hop triggers, tips remain on and seenIntro remains false
    await t.page.keyboard.down('KeyT');
    await t.game('step', 3);
    const duringHop = await t.page.evaluate(() => {
      const st = window.__game.getState(), me = st.race.karts[st.race.player];
      return { air: me.air, y: me.y, vy: me.vy, hopBuf: me.hopBuf, tipsOn: st.tips?.on, seenIntro: st.settings.seenIntro };
    });
    await t.page.keyboard.up('KeyT');
    t.log('during-T-hop ' + JSON.stringify(duringHop));
    t.expect(duringHop.air || duringHop.y > 0.01 || duringHop.vy > 0, 'pressing T performs Hop in race');
    t.equal(duringHop.tipsOn, true, 'pressing T bound to Hop did NOT dismiss tips');
    t.equal(duringHop.seenIntro, false, 'pressing T bound to Hop did NOT opt out of tips');

    // Verify Skip is ignored while tip is suppressed (wrongWay), then explicitly focus & activate Skip tips
    const skipSuppressed = await t.page.evaluate(() => {
      const { App } = window.TR_APP;
      App.hud.wrongWay = true;
      window.TR_TEACH.tipStep({
        race: App.race, track: App.track, me: App.race.karts[App.race.player],
        steer: 0, hop: false, brake: false, dev: 'keyboard', auto: false,
        binds: window.TR_TEACH.api.get(), lefty: false, wrongWay: true, warn: false,
      });
      const res = window.TR_TEACH.tipSkip();
      App.hud.wrongWay = false;
      window.TR_TEACH.tipStep({
        race: App.race, track: App.track, me: App.race.karts[App.race.player],
        steer: 0, hop: false, brake: false, dev: 'keyboard', auto: false,
        binds: window.TR_TEACH.api.get(), lefty: false, wrongWay: false, warn: false,
      });
      return { suppressedSkip: res, visibleAgain: window.TR_TEACH.tipVisible(), seenIntro: App.save.settings.seenIntro };
    });
    t.equal(skipSuppressed.suppressedSkip, false, 'tipSkip rejected while tip is hidden/suppressed');
    t.equal(skipSuppressed.visibleAgain, true, 'tip restores when suppression clears');
    t.equal(skipSuppressed.seenIntro, false, 'suppressed skip did not save seenIntro');

    // Explicitly focus and activate Skip tips via keyboard Enter
    await t.page.evaluate(() => document.querySelector('.hud-tip button')?.focus());
    await t.page.keyboard.press('Enter');
    await t.waitFrames(2);
    const afterSkip = await t.state();
    t.equal(afterSkip.tips.on, false, 'explicit Skip dismisses tips');
    t.equal(afterSkip.settings.seenIntro, true, 'explicit Skip saves seenIntro');

    // 5) Reload and verify saved remaps and seenIntro persisted
    await t.reload();
    await t.waitIdle(12000);
    const persisted = await t.page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), SAVE_KEY);
    t.equal(persisted.settings?.seenIntro, true, 'explicit Skip persisted across reload');
    t.equal(persisted.settings?.keys?.hop?.[0], 'KeyT', 'saved Hop=T persisted across reload');
    t.equal(persisted.settings?.keys?.item?.[0], 'KeyC', 'swapped Item=C persisted across reload');

    // 6) Reset keys (2-press W5-S1-04) and reload -> verify defaults restored
    await t.game('scene', 'settings');
    await t.waitFrames(2);
    await t.page.locator('[data-act="controls"]').click();
    await t.page.waitForFunction(() => document.body.dataset.screen === 'controls', null, { timeout: 10000 });
    await t.waitFrames(2);
    await t.page.locator('[data-act="rebindReset"]').click();
    await t.waitFrames(2);
    await t.page.locator('[data-act="rebindReset"]').click();
    await t.waitFrames(3);
    await t.reload();
    await t.waitIdle(12000);
    const resetSaved = await t.page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), SAVE_KEY);
    t.expect(resetSaved.settings?.keys == null || resetSaved.settings.keys.hop?.includes('Space'), 'Reset keys restored default bindings across reload');
  },
}];
