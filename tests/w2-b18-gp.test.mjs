// W2-B18 (W1-S4-10) Browser verification for hosted 4-leg continued Grand Prix
// (real reload after leg 2, Continue cup, trophy runId reuse, and legacy cup exclusion).
import { cupFixture } from './cup-fixture.mjs';

const CUP_KEY = 'hsg-tub-rally-cup-v1';

async function mountParent(page, gameUrl) {
  const parentUrl = new URL('./play/tub-rally/', gameUrl).href;
  await page.route(parentUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>html,body{margin:0;height:100%}iframe{display:block;border:0;width:100vw;height:100dvh}</style>' +
      '<script>window.received=[];addEventListener("message",e=>{if(e.source===document.querySelector("iframe").contentWindow&&e.origin===location.origin)window.received.push(e.data);});</script>' +
      '<iframe name="rally" src="' + gameUrl + '"></iframe>',
  }));
  await page.goto(parentUrl);
  await page.waitForFunction(() => received.some((x) => x.type === 'hello'), null, { timeout: 14000 });
  const f = page.frame({ name: 'rally' });
  await f.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 14000 });
  const send = (type) => page.evaluate((tp) => frames.rally.postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: tp }, location.origin), type);
  await send('ready');
  return { f, send };
}

async function stepAssistedToDone(f, waitScreen = 'results') {
  await f.waitForFunction(() => window.__game.getState().scene === 'race', null, { timeout: 12000 });
  await f.evaluate(() => {
    const a = window.TR_APP.App, g = window.__game;
    g.pause();
    for (let i = 0; i < 80 && a.race.phase !== 'done'; i++) g.step(300);
  });
  await f.waitForFunction((scr) => window.__game.getState().screen === scr, waitScreen, { timeout: 12000 });
}

async function checkRow(t, f, label) {
  const info = await f.evaluate(() => {
    const panel = document.querySelector('.panel'), nav = panel?.querySelector('.menu.row');
    const btns = [...(nav?.querySelectorAll('button') || [])].map((b) => {
      const r = b.getBoundingClientRect();
      return { text: b.textContent.trim().slice(0, 28), w: Math.round(r.width), h: Math.round(r.height), ov: b.scrollWidth - b.clientWidth };
    });
    return { btns, panelOv: panel.scrollWidth - panel.clientWidth, navOv: nav.scrollWidth - nav.clientWidth };
  });
  t.log(label, JSON.stringify(info));
  t.expect(info.panelOv <= 1 && info.navOv <= 1 && info.btns.every((b) => b.w >= 44 && b.h >= 44 && b.ov <= 1), label + ' ' + JSON.stringify(info));
}

export const tests = [{
  name: 'W2-B18 hosted 4-leg continued Grand Prix (reload, trophy runId reuse, and legacy cup exclusion)',
  viewports: ['desktop'],
  async run(t) {
    const page = t.page, gameUrl = page.url();
    const { f: f1 } = await mountParent(page, gameUrl);

    // Enable normal human accessibility aids (Auto-push + Steer assist) via Settings UI
    await f1.locator('[data-act=settings]').click();
    await f1.locator('[data-k=autoPush][data-v=true]').click();
    await f1.locator('[data-k=steerAssist][data-v=true]').click();
    await f1.locator('[data-act=back]').click();

    // 1. 4-leg Grand Prix with real reload + Continue cup after leg 2
    await f1.locator('[data-act=gp]').click();
    await f1.locator('[data-act=teamOk]').click();
    await f1.locator('[data-act=cls][data-id=splash]').click();
    await f1.locator('[data-act=cup][data-id=bathhouse]').click();
    for (let leg = 0; leg < 2; leg++) {
      await stepAssistedToDone(f1, 'results');
      t.equal(await f1.locator('[data-score=share]').count(), 0, `GP leg ${leg + 1} results never shares`);
      await f1.locator('[data-act=standingsGo]').click();
      t.equal(await f1.locator('[data-score=share]').count(), 0, `GP leg ${leg + 1} standings never shares`);
      if (leg === 0) await f1.locator('[data-act=nextRace]').click();
    }
    const midSlot = await f1.evaluate((k) => JSON.parse(localStorage.getItem(k)), CUP_KEY);
    t.equal(midSlot.round, 1, 'saved after leg 2');
    t.equal(midSlot.eligible, true, 'genuine checkpoint marked eligible');
    t.expect(!!midSlot.runId, 'genuine checkpoint carries runId');

    // Reload into fresh hosted parent -> Continue cup -> finish legs 3 & 4
    const { f: f2, send: send2 } = await mountParent(page, gameUrl);
    await f2.locator('[data-act=continueCup]').click();
    t.equal(await f2.locator('[data-score=share]').count(), 0, 'continued leg 2 standings never shares');
    await f2.locator('[data-act=nextRace]').click();
    await stepAssistedToDone(f2, 'results');
    await f2.locator('[data-act=standingsGo]').click();
    t.equal(await f2.locator('[data-score=share]').count(), 0, 'leg 3 standings never shares');
    await f2.locator('[data-act=nextRace]').click();
    await stepAssistedToDone(f2, 'results');
    t.equal(await f2.locator('[data-score=share]').count(), 0, 'leg 4 single-race results never shares');
    await f2.locator('[data-act=standingsGo]').click();
    await f2.locator('[data-score=share]').waitFor({ state: 'visible', timeout: 5000 });
    await checkRow(t, f2, 'gp-standings-hosted');
    await t.shot('gp-standings-hosted');
    await f2.locator('[data-score=share]').click();
    await page.waitForFunction(() => received.filter((m) => m.type === 'share').length === 1);
    await send2('closed');

    // Trophy ceremony reuses the EXACT same runId
    await f2.locator('[data-act=trophy]').click();
    await f2.locator('[data-score=share]').waitFor({ state: 'visible', timeout: 5000 });
    await checkRow(t, f2, 'gp-trophy-hosted');
    await t.shot('gp-trophy-hosted');
    await f2.locator('[data-score=share]').click();
    await page.waitForFunction(() => received.filter((m) => m.type === 'share').length === 2);
    await send2('closed');
    const [gp1, gp2] = await page.evaluate(() => received.filter((m) => m.type === 'share'));
    t.equal(gp1.board, 'grand-prix', 'grand-prix board');
    t.equal(gp1.dimensions, { cup: 'bathhouse', class: 'splash' }, 'grand-prix cup/class dimensions');
    t.expect(Number.isInteger(gp1.value) && gp1.value >= 4 && gp1.value <= 44, `GP points ${gp1.value} in 4..44`);
    t.equal(gp1.runId, midSlot.runId, 'continued cup preserves persisted runId');
    t.equal(gp2, gp1, 'trophy ceremony reuses exact same GP share payload and runId');

    // 2. Legacy cup checkpoint (cupFixture) can continue locally but NEVER shares
    await f2.evaluate(([k, c]) => localStorage.setItem(k, JSON.stringify(c)), [CUP_KEY, cupFixture(2, 1, 'soak', 'bathhouse')]);
    const { f: f3 } = await mountParent(page, gameUrl);
    await f3.locator('[data-act=continueCup]').click();
    await f3.locator('[data-act=nextRace]').click();
    await stepAssistedToDone(f3, 'results');
    await f3.locator('[data-act=standingsGo]').click();
    t.equal(await f3.locator('[data-score=share]').count(), 0, 'legacy cup final standings has no Share Score');
    await f3.locator('[data-act=trophy]').click();
    t.equal(await f3.locator('[data-score=share]').count(), 0, 'legacy cup trophy has no Share Score');
  },
}];
