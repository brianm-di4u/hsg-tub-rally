// W2-B18 (W1-S4-10) Browser verification for hosted Time Trial, Battle of the Badge,
// Rules of the Row Semifinal (3 judge stops), and Rules of the Row reverse/DQ exclusion.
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
  name: 'W2-B18 hosted Time Trial, Battle of the Badge, Rules of the Row forward (3 stops), and Row reverse/DQ',
  viewports: ['desktop'],
  async run(t) {
    const page = t.page, gameUrl = page.url();
    const { f: f1, send: send1 } = await mountParent(page, gameUrl);

    // Enable normal human accessibility aids (Auto-push + Steer assist) via Settings UI
    await f1.locator('[data-act=settings]').click();
    await f1.locator('[data-k=autoPush][data-v=true]').click();
    await f1.locator('[data-k=steerAssist][data-v=true]').click();
    await f1.locator('[data-act=back]').click();

    // 1. Solo Scald Time Trial
    await f1.locator('[data-act=timetrial]').click();
    await f1.locator('[data-act=teamOk]').click();
    await f1.locator('[data-act=course][data-id=bathhouse-row]').click();
    await stepAssistedToDone(f1, 'results');
    await f1.locator('[data-score=share]').waitFor({ state: 'visible', timeout: 5000 });
    await f1.locator('[data-score=share]').click();
    await page.waitForFunction(() => received.filter((m) => m.type === 'share').length === 1);
    await send1('closed');
    const ttShare = await page.evaluate(() => received.filter((m) => m.type === 'share')[0]);
    const ttRow = await f1.evaluate(() => window.__game.getState().race.results.find((x) => x.human));
    t.equal(ttShare.board, 'time-trial', 'time-trial board');
    t.equal(ttShare.dimensions, { track: 'bathhouse-row' }, 'time-trial track dimension');
    t.equal(ttShare.value, Math.round(ttRow.time * 1000), 'time-trial raw ms');
    await f1.locator('[data-act=quit]').click();

    // 2. Battle of the Badge (exhibition, no stops)
    await f1.locator('[data-act=row]').click();
    await f1.locator('[data-act=teamOk]').click();
    await f1.locator('[data-act=cls][data-id=soak]').click();
    await f1.waitForFunction(() => window.__game.getState().screen === 'rowIntro');
    await f1.locator('[data-act=badge]').click();
    await stepAssistedToDone(f1, 'rowResult');
    await checkRow(t, f1, 'badge-hosted');
    await t.shot('badge-hosted');
    await f1.locator('[data-score=share]').click();
    await page.waitForFunction(() => received.filter((m) => m.type === 'share').length === 2);
    await send1('closed');
    const badgeShare = await page.evaluate(() => received.filter((m) => m.type === 'share')[1]);
    t.equal(badgeShare.board, 'badge', 'badge board');
    t.equal(badgeShare.dimensions, { class: 'soak' }, 'badge class dimension');
    t.expect(badgeShare.value >= 3000 && badgeShare.value <= 120100, 'badge ms in bounds');
    await f1.locator('[data-act=quit]').click();

    // 3. Rules of the Row Semifinal: forward with all 3 judge stops -> shares to `row` board
    await f1.locator('[data-act=row]').click();
    await f1.locator('[data-act=teamOk]').click();
    await f1.locator('[data-act=cls][data-id=soak]').click();
    await f1.waitForFunction(() => window.__game.getState().screen === 'rowIntro');
    await f1.locator('[data-act=rowStart]').click();
    await f1.waitForFunction(() => window.__game.getState().scene === 'race', null, { timeout: 12000 });
    await f1.evaluate(() => { window.focus(); window.__game.pause(); window.__game.step(195); });
    const kb = page.keyboard;
    for (let guard = 0; guard < 1200; guard++) {
      const info = await f1.evaluate(() => {
        const a = window.TR_APP.App, r = a.race, k = r.karts[r.player];
        if (r.phase === 'done') return { done: true };
        if (!k.task) { window.__game.step(10); return { task: null }; }
        return { task: k.task.id, marker: k.task.shownMarker ?? k.task.marker, n: k.task.n, last: k.task.last };
      });
      if (info.done) break;
      if (info.task === 'ring') { await f1.evaluate(() => window.__game.step(20)); }
      else if (info.task === 'toss') {
        if (info.marker > 0.43 && info.marker < 0.57) {
          await kb.down('KeyX'); await f1.evaluate(() => window.__game.step(2)); await kb.up('KeyX');
        } else { await f1.evaluate(() => window.__game.step(2)); }
      } else if (info.task === 'jacks') {
        await kb.down('ArrowUp'); await f1.evaluate(() => window.__game.step(2)); await kb.up('ArrowUp'); await f1.evaluate(() => window.__game.step(2));
      } else if (info.task === 'pushups') {
        const key = info.last === -1 ? 'ArrowRight' : 'ArrowLeft';
        await kb.down(key); await f1.evaluate(() => window.__game.step(2)); await kb.up(key); await f1.evaluate(() => window.__game.step(2));
      } else if (info.task === 'yodel') {
        await kb.down('ShiftLeft'); await f1.evaluate(() => window.__game.step(20)); await kb.up('ShiftLeft');
      }
    }
    await f1.waitForFunction(() => window.__game.getState().screen === 'rowResult', null, { timeout: 12000 });
    await f1.locator('[data-score=share]').waitFor({ state: 'visible', timeout: 5000 });
    await checkRow(t, f1, 'row-semi-hosted');
    await t.shot('row-semi-hosted');
    await f1.locator('[data-score=share]').click();
    await page.waitForFunction(() => received.filter((m) => m.type === 'share').length === 3);
    await send1('closed');
    const rowShare = await page.evaluate(() => received.filter((m) => m.type === 'share')[2]);
    t.equal(rowShare.board, 'row', 'row board');
    t.equal(rowShare.dimensions, { division: 'traditional', class: 'soak' }, 'row division/class dimensions');
    t.expect(rowShare.value >= 3000 && rowShare.value <= 120100, 'row ms in bounds');

    // 4. Rules of the Row Final (or retry) reverse/timeout DQ -> zero Share Score
    await f1.locator('[data-act=rowFinal],[data-act=rowRetry]').first().click();
    await f1.waitForFunction(() => window.__game.getState().scene === 'race', null, { timeout: 12000 });
    await f1.evaluate(() => { window.focus(); window.__game.pause(); });
    await kb.down('ArrowDown');
    try {
      await f1.evaluate(() => {
        const a = window.TR_APP.App, g = window.__game;
        for (let i = 0; i < 40 && a.race.phase !== 'done'; i++) g.step(250);
      });
    } finally {
      await kb.up('ArrowDown');
    }
    await f1.waitForFunction(() => window.__game.getState().screen === 'rowResult', null, { timeout: 12000 });
    t.equal(await f1.locator('[data-score=share]').count(), 0, 'reverse/DQ Row heat has zero Share Score');
  },
}];
