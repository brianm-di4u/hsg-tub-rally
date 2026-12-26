// W2-B18 (W1-S4-10) Browser verification for hosted hsg-scores-v1 bridge:
// handshake, spoofs, holds, focus return, keyboard & touch, Water Fight, custom Quick Race,
// negative controls, absent portal, standalone HTTP, direct production link, and offline file://.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SAVE_KEY = 'hsg-tub-rally-v1';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

async function mountParent(page, gameUrl, { sendReady = true } = {}) {
  const parentUrl = new URL('./play/tub-rally/', gameUrl).href;
  const siblingUrl = new URL('./play/sibling.html', gameUrl).href;
  await page.route(siblingUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<script>window.spoof=function(d){parent.frames.rally.postMessage(d,location.origin);};</script>',
  }));
  await page.route(parentUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>html,body{margin:0;height:100%}iframe[name=rally]{display:block;border:0;width:100vw;height:100dvh}iframe[name=sibling]{display:none}</style>' +
      '<script>window.received=[];window.origins=[];' +
      'addEventListener("message",e=>{if(e.source===document.querySelector("iframe[name=rally]").contentWindow&&e.origin===location.origin){window.received.push(e.data);window.origins.push(e.origin);}});' +
      '</script><iframe name="rally" src="' + gameUrl + '"></iframe><iframe name="sibling" src="' + siblingUrl + '"></iframe>',
  }));
  await page.goto(parentUrl);
  await page.waitForFunction(() => received.some((x) => x.type === 'hello'), null, { timeout: 14000 });
  const f = page.frame({ name: 'rally' });
  await f.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 14000 });
  const send = (type, extra = {}) => page.evaluate(([tp, ex]) => {
    frames.rally.postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: tp, ...ex }, location.origin);
  }, [type, extra]);
  if (sendReady) await send('ready');
  return { f, send, parentUrl };
}

async function checkRowLayout(t, f, label) {
  const info = await f.evaluate(() => {
    const panel = document.querySelector('.panel');
    const nav = panel?.querySelector('.menu.row');
    if (!panel || !nav) return { ok: false, reason: 'missing panel/nav' };
    const btns = [...nav.querySelectorAll('button,a[data-score]')];
    const pr = panel.getBoundingClientRect();
    const items = btns.map((b) => {
      const r = b.getBoundingClientRect();
      return {
        tag: b.tagName, text: b.textContent.trim().slice(0, 32), score: b.dataset.score || null,
        w: Math.round(r.width), h: Math.round(r.height),
        left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom),
        overflowX: b.scrollWidth - b.clientWidth,
        inPanel: r.left >= pr.left - 1 && r.right <= pr.right + 1 && r.top >= pr.top - 1 && r.bottom <= pr.bottom + 1,
        inViewport: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
      };
    });
    return {
      ok: items.length >= 2 && items.every((x) => x.w >= 44 && x.h >= 44 && x.overflowX <= 1 && x.inPanel && x.inViewport),
      panelOverflow: panel.scrollWidth - panel.clientWidth,
      navOverflow: nav.scrollWidth - nav.clientWidth,
      vw: innerWidth, vh: innerHeight, items,
    };
  });
  t.log(label, JSON.stringify(info));
  t.expect(info.ok && info.panelOverflow <= 1 && info.navOverflow <= 1, `${label} layout clean: ${JSON.stringify(info)}`);
  return info;
}

export const tests = [{
  name: 'W2-B18 hosted handshake, spoofs, holds, focus return, Water Fight, custom Quick, and 320px layout',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    const page = t.page, mobile = t.viewport === 'mobile';
    const external = [];
    const onReq = (req) => {
      const u = req.url();
      if (!u.startsWith('http://127.0.0.1:') && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u);
    };
    page.on('request', onReq);
    try {
      if (mobile) await page.setViewportSize({ width: 320, height: 568 });
      const { f, send } = await mountParent(page, page.url(), { sendReady: false });

      // Exactly one startup hello from exact same origin
      const hellos = await page.evaluate(() => ({ msgs: received.slice(), origins: origins.slice(), origin: location.origin }));
      t.equal(hellos.msgs.length, 1, 'exactly one hello on startup');
      t.equal(Object.keys(hellos.msgs[0]).sort().join(','), 'channel,game,type', 'hello allowlisted keys');
      t.equal(hellos.msgs[0].type, 'hello', 'hello type');
      t.equal(hellos.origins, [hellos.origin], 'hello matches exact same-origin parent');

      const scoreLoc = f.locator('[data-score]');
      const activate = async () => {
        await scoreLoc.waitFor({ state: 'visible', timeout: 5000 });
        await scoreLoc.scrollIntoViewIfNeeded();
        const box = await scoreLoc.boundingBox();
        t.expect(box.width >= 44 && box.height >= 44, `score target >= 44px (${Math.round(box.width)}x${Math.round(box.height)})`);
        if (mobile) await scoreLoc.tap();
        else { await scoreLoc.focus(); await page.keyboard.press('Enter'); }
      };

      // Open Records before ready -> all spoof attempts ignored
      const recBtn = f.locator('[data-act=records]');
      await recBtn.waitFor({ state: 'visible', timeout: 15000 });
      if (mobile) await recBtn.tap(); else await recBtn.click();
      await f.waitForFunction(() => window.__game.getState().screen === 'records');
      await f.evaluate(() => {
        const data = { channel: 'hsg-scores-v1', game: 'tub-rally', type: 'ready' };
        window.postMessage(data, location.origin);
        window.dispatchEvent(new MessageEvent('message', { data, origin: 'https://evil.invalid', source: parent }));
      });
      await page.evaluate(() => {
        frames.sibling.spoof({ channel: 'hsg-scores-v1', game: 'tub-rally', type: 'ready' });
      });
      await send('ready', { game: 'other-game' });
      await send('ready', { channel: 'other-channel' });
      await f.waitForTimeout(100);
      t.equal(await scoreLoc.count(), 0, 'all spoofed ready messages ignored');

      // Duplicate valid ready mounts exactly one High Scores control without stealing focus from Back
      await send('ready');
      await send('ready');
      await scoreLoc.waitFor({ state: 'visible', timeout: 5000 });
      t.equal(await scoreLoc.count(), 1, 'duplicate ready produces single High Scores button');
      t.equal(await f.evaluate(() => document.activeElement?.dataset?.act), 'back', 'local Back retains initial focus');
      await checkRowLayout(t, f, 'records-hosted');
      await t.shot('records-hosted');

      // Open High Scores -> holds mounted scene/clocks/audio, blocks Escape & spoofed closed, survives hide/show, returns focus
      await activate();
      await page.waitForFunction(() => received.filter((m) => m.type === 'open').length === 1);
      const decoDuring0 = await f.evaluate(() => window.__game.getState().clocks.deco);
      // Repeated untrusted/duplicate activation while busy sends nothing
      await f.evaluate(() => document.querySelector('[data-score]')?.click());
      t.equal(await page.evaluate(() => received.filter((m) => m.type === 'open').length), 1, 'single open per activation');
      const heldState = await f.evaluate(() => ({
        inert: document.querySelector('#screens').inert,
        hostHold: window.__game.getState().hostHold,
        audioHold: window.__game.getState().audio?.hostHold,
      }));
      t.equal(heldState, { inert: true, hostHold: true, audioHold: true }, 'dialog engages inert + hostHold + audio hold');

      await f.waitForTimeout(200);
      t.equal(await f.evaluate(() => window.__game.getState().clocks.deco), decoDuring0, 'deco clock frozen during dialog');

      // Spoofed closed + Escape + visibility event cannot dismiss dialog
      await page.evaluate(() => frames.sibling.spoof({ channel: 'hsg-scores-v1', game: 'tub-rally', type: 'closed' }));
      await send('closed', { game: 'wrong' });
      await send('closed', { channel: 'wrong' });
      await page.keyboard.press('Escape');
      await f.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
      t.equal(await f.evaluate(() => document.querySelector('#screens').inert && window.__game.getState().hostHold), true, 'spoofs/Escape/visibility cannot clear dialog');

      // Trusted closed restores visible focus to High Scores, then Escape/Back leaves Records cleanly
      await send('closed');
      await f.waitForFunction(() => document.activeElement?.matches('[data-score=open]') && !document.querySelector('#screens').inert, null, { timeout: 5000 });
      const ringW = await f.evaluate(() => parseFloat(getComputedStyle(document.activeElement).outlineWidth));
      t.expect(ringW >= 3, `restored focus ring visible (${ringW}px)`);
      if (mobile) await f.locator('[data-act=back]').tap(); else await page.keyboard.press('Escape');
      await f.waitForFunction(() => window.__game.getState().screen === 'title');

      // Start Water Fight through real menu clicks
      await f.locator('[data-act=battle]').click();
      await f.locator('[data-act=teamOk]').click();
      await f.locator('[data-act=cls][data-id=soak]').click();
      await f.waitForFunction(() => window.__game.getState().race?.mode === 'battle', null, { timeout: 10000 });
      await f.evaluate(() => { window.__game.pause(); window.__game.step(9300); });
      await f.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 8000 });
      await scoreLoc.waitFor({ state: 'visible', timeout: 5000 });
      t.equal(await f.evaluate(() => document.activeElement?.dataset?.act), 'restart', 'Race again focused first');
      t.equal(await f.evaluate(() => /pts/i.test(document.querySelector('.rtable thead')?.innerText || '')), false, 'no Pts column in Water Fight');
      t.expect(await f.evaluate(() => /placement point/i.test(document.querySelector('.finish')?.innerText || '')), 'personal placement points shown');
      t.equal(await page.evaluate(() => received.filter((m) => m.type === 'share').length), 0, 'zero automatic submission on finish');
      await checkRowLayout(t, f, 'water-fight-hosted');
      await t.shot('water-fight-hosted');

      const saveBeforeShare = await f.evaluate((k) => localStorage.getItem(k), SAVE_KEY);
      await activate();
      await page.waitForFunction(() => received.filter((m) => m.type === 'share').length === 1);
      const stepsDuring = await f.evaluate(() => window.__game.getState().steps);
      await f.waitForTimeout(150);
      t.equal(await f.evaluate(() => window.__game.getState().steps), stepsDuring, 'sim stays stopped under dialog');
      // Closed preserves pre-existing testPaused hold
      await send('closed');
      await f.waitForFunction(() => document.activeElement?.matches('[data-score=share]'), null, { timeout: 5000 });
      t.equal(await f.evaluate(() => window.__game.getState().paused), true, 'closing portal dialog preserves pre-existing pause hold');
      // Retry via gamepad nav({ ok: true }) also works and reuses exact runId
      await f.evaluate(() => TR_APP.App.screens.nav({ ok: true }));
      await page.waitForFunction(() => received.filter((m) => m.type === 'share').length === 2);
      await send('closed');
      await f.waitForFunction(() => !document.querySelector('#screens').inert);

      const wfShares = await page.evaluate(() => received.filter((m) => m.type === 'share'));
      const wfHuman = await f.evaluate(() => window.__game.getState().race.results.find((x) => x.human));
      t.equal(wfShares[0].board, 'water-fight', 'water-fight board');
      t.equal(wfShares[0].dimensions, { class: 'soak' }, 'water-fight class dimension');
      t.equal(wfShares[0].value, wfHuman.points, 'water-fight exact placement points');
      t.equal(Object.keys(wfShares[0]).sort().join(','), 'board,channel,dimensions,game,runId,type,value', 'allowlisted share fields only');
      t.equal(wfShares[0].runId, wfShares[1].runId, 'retry reuses exact runId');
      t.equal(await f.evaluate((k) => localStorage.getItem(k), SAVE_KEY), saveBeforeShare, 'sharing leaves local save untouched');

      // Rematch gets a fresh runId
      await f.locator('[data-act=restart]').click();
      await f.waitForFunction(() => window.__game.getState().race?.phase === 'countdown');
      await f.evaluate(() => { window.__game.pause(); window.__game.step(9300); });
      await f.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 8000 });
      await activate();
      await page.waitForFunction(() => received.filter((m) => m.type === 'share').length === 3);
      await send('closed');
      const wf3 = await page.evaluate(() => received.filter((m) => m.type === 'share')[2]);
      t.expect(wf3.runId !== wfShares[0].runId, 'new Water Fight finish gets fresh runId');

      // Custom Quick Race (1 lap, items off, 3 rivals) via real menu clicks + normal Settings aids -> shares quick-race while keeping local standard best empty
      await f.locator('[data-act=quit]').click();
      await f.locator('[data-act=settings]').click();
      await f.locator('[data-k=autoPush][data-v=true]').click();
      await f.locator('[data-k=steerAssist][data-v=true]').click();
      await f.locator('[data-act=back]').click();
      await f.locator('[data-act=quick]').click();
      await f.locator('[data-act=teamOk]').click();
      await f.locator('[data-act=cls][data-id=soak]').click();
      const setupBtn = f.locator('[data-act=raceSetup]');
      if (await setupBtn.isVisible() && (await setupBtn.getAttribute('aria-expanded')) !== 'true') await setupBtn.click();
      await f.locator('[data-act=raceOpt][data-k=raceLaps][data-v="1"]').click();
      await f.locator('[data-act=raceOpt][data-k=raceItems][data-v="false"]').click();
      await f.locator('[data-act=raceOpt][data-k=raceRivals][data-v="3"]').click();
      await f.locator('[data-act=course][data-id=bathhouse-row]').click();
      await f.waitForFunction(() => window.__game.getState().scene === 'race', null, { timeout: 12000 });
      await f.evaluate(() => {
        const a = window.TR_APP.App, g = window.__game;
        g.pause();
        for (let i = 0; i < 120 && a.race.phase !== 'done'; i++) g.step(120);
      });
      await f.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 12000 });
      await scoreLoc.waitFor({ state: 'visible', timeout: 5000 });
      await checkRowLayout(t, f, 'quick-custom-hosted');
      await t.shot('quick-custom-hosted');
      await activate();
      await page.waitForFunction(() => received.filter((m) => m.type === 'share').length === 4);
      await send('closed');
      const qShare = await page.evaluate(() => received.filter((m) => m.type === 'share')[3]);
      const qEnd = await f.evaluate((k) => ({
        row: window.__game.getState().race.results.find((x) => x.human),
        sv: JSON.parse(localStorage.getItem(k)),
      }), SAVE_KEY);
      t.equal(qShare.board, 'quick-race', 'custom Quick shares to quick-race board');
      t.equal(qShare.dimensions, { track: 'bathhouse-row', class: 'soak', laps: '1', items: 'off', rivals: '3' }, 'exact string dimensions');
      t.equal(qShare.value, Math.round(qEnd.row.time * 1000), 'exact raw finish ms');
      t.expect(!qEnd.sv?.bests?.['bathhouse-row'], 'custom Quick stays excluded from local standard bests');

      // Negative control: genuine UI start mutated by act('teleport') cannot share
      await f.locator('[data-act=restart]').click();
      await f.waitForFunction(() => window.__game.getState().race?.phase === 'countdown', null, { timeout: 10000 });
      await f.evaluate(() => {
        const a = window.TR_APP.App, g = window.__game;
        g.pause();
        g.act('teleport', 10, 0);
        for (let i = 0; i < 120 && a.race.phase !== 'done'; i++) g.step(120);
      });
      await f.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 12000 });
      t.equal(await scoreLoc.count(), 0, 'teleported run has no Share Score');

      // Negative control: __game.newGame (debug/unranked) cannot share
      await f.evaluate(() => window.__game.newGame({ mode: 'row', track: 'bathhouse-row', stops: false, exhibition: true, heatTeams: ['engine-six', 'bubble-patrol', 'suds-posse'], seed: 9, autoplay: true, paused: true }));
      await f.evaluate(() => {
        const a = window.TR_APP.App, g = window.__game;
        for (let i = 0; i < 60 && a.race.phase !== 'done'; i++) g.step(120);
      });
      await f.waitForFunction(() => window.__game.getState().screen === 'rowResult', null, { timeout: 12000 });
      t.equal(await scoreLoc.count(), 0, 'newGame debug run has no Share Score');

      t.equal(external, [], 'zero external network requests during hosted flow');
    } finally {
      page.off('request', onReq);
    }
  },
}, {
  name: 'W2-B18 standalone HTTP, absent portal, and direct production https://www.hsargames.com/g/tub-rally/ link',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    const page = t.page, mobile = t.viewport === 'mobile';
    await t.waitIdle(12000);
    if (mobile) await page.setViewportSize({ width: 320, height: 568 });

    // 1. Standalone localhost HTTP: zero score controls
    await page.locator('[data-act=records]').click();
    t.equal(await page.locator('[data-score]').count(), 0, 'standalone HTTP Records has no score button');
    await page.locator('[data-act=back]').click();

    // 2. Absent portal (framed HTTP with no ready): hello sent, zero controls, local play unaffected
    const { f: silentF } = await mountParent(page, page.url(), { sendReady: false });
    await silentF.locator('[data-act=records]').click();
    t.equal(await silentF.locator('[data-score]').count(), 0, 'absent portal hides High Scores');
    await silentF.locator('[data-act=back]').click();

    // 3. Direct production route served locally (ZERO external network requests)
    const prodRoot = 'https://www.hsargames.com/g/tub-rally/';
    const scoresHits = [];
    await page.route('https://www.hsargames.com/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/scores/')) { scoresHits.push(url.href); return route.abort(); }
      let rel = url.pathname.replace(/^\/g\/tub-rally\/?/, '') || 'index.html';
      const full = path.join(ROOT, rel);
      if (!full.startsWith(ROOT) || !fs.existsSync(full)) return route.fulfill({ status: 404, body: 'not found' });
      return route.fulfill({
        status: 200,
        contentType: MIME[path.extname(full)] || 'application/octet-stream',
        body: fs.readFileSync(full),
      });
    });
    await page.goto(prodRoot);
    await page.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 14000 });
    await page.locator('[data-act=records]').click();
    const link = page.locator('a[data-score=open]');
    await link.waitFor({ state: 'visible', timeout: 5000 });
    const linkAttrs = await link.evaluate((a) => ({
      href: a.getAttribute('href'), target: a.target, rel: a.rel, text: a.textContent.trim(),
    }));
    t.equal(linkAttrs, { href: '/scores/?game=tub-rally', target: '_blank', rel: 'noopener', text: 'High Scores' }, 'direct production link attributes');
    t.equal(scoresHits, [], 'direct production link never auto-fetches /scores/');
    await checkRowLayout(t, page.mainFrame(), 'records-direct-prod');
    await link.focus();
    const ring = await link.evaluate((a) => parseFloat(getComputedStyle(a).outlineWidth));
    t.expect(ring >= 3, `direct link focus ring visible (${ring}px)`);
    await t.shot('records-direct-prod');

    // Direct production route never offers Share Score on results
    await page.locator('[data-act=back]').click();
    await page.locator('[data-act=battle]').click();
    await page.locator('[data-act=teamOk]').click();
    await page.locator('[data-act=cls][data-id=soak]').click();
    await page.waitForFunction(() => window.__game.getState().race?.mode === 'battle');
    await page.evaluate(() => { window.__game.pause(); window.__game.step(9300); });
    await page.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 8000 });
    t.equal(await page.locator('[data-score]').count(), 0, 'direct production results has no Share Score');
    t.equal(scoresHits, [], 'zero network requests to /scores/ during gameplay');
  },
}, {
  name: 'W2-B18 offline file:// launch stays fully playable with zero hosted score controls',
  fileUrl: true,
  viewports: ['desktop'],
  async run(t) {
    const page = t.page;
    await t.waitIdle(14000);
    await page.locator('[data-act=records]').click();
    t.equal(await page.locator('[data-score]').count(), 0, 'file:// Records has no portal controls');
    await page.locator('[data-act=back]').click();
    await page.locator('[data-act=battle]').click();
    await page.locator('[data-act=teamOk]').click();
    await page.locator('[data-act=cls][data-id=soak]').click();
    await page.waitForFunction(() => window.__game.getState().race?.mode === 'battle');
    await page.evaluate(() => { window.__game.pause(); window.__game.step(9300); });
    await page.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 8000 });
    t.equal(await page.locator('[data-score]').count(), 0, 'file:// results has no Share Score');
    await page.locator('[data-act=restart]').click();
    await page.waitForFunction(() => window.__game.getState().race?.phase === 'countdown');
    await t.shot('fileurl-offline-clean');
  },
}];
