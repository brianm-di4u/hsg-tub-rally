// W4-B05 (W5-S4-05 / motion-clock-carry, s2-clock, rally-clock):
// Verify live 60 Hz HUD clock carry & constant pixel/CSS bounding boxes across 10/60/70/120/130/1400 s,
// Results / Row / Records display & tabular-nums, raw save preservation, and exact integer ms board payloads.
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SAVE } from '../src/js/save.js';

const SAVE_KEY = 'hsg-tub-rally-v1';
const OUT_DIR = process.env.W4_B05_OUT || '';

async function saveShot(page, vp, name) {
  if (!OUT_DIR) return;
  const dir = path.join(OUT_DIR, vp);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function mountParent(page, gameUrl) {
  const parentUrl = new URL('./play/tub-rally/', gameUrl).href;
  await page.route(parentUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>html,body{margin:0;height:100%}iframe[name=rally]{display:block;border:0;width:100vw;height:100dvh}</style>' +
      '<script>window.received=[];' +
      'addEventListener("message",e=>{if(e.source===document.querySelector("iframe[name=rally]").contentWindow&&e.origin===location.origin)window.received.push(e.data);});' +
      '</script><iframe name="rally" src="' + gameUrl + '"></iframe>',
  }));
  await page.goto(parentUrl);
  await page.waitForFunction(() => received.some((x) => x.type === 'hello'), null, { timeout: 14000 });
  const f = page.frame({ name: 'rally' });
  await f.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 14000 });
  await page.evaluate(() => frames.rally.postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: 'ready' }, location.origin));
  return { f, parentUrl };
}

export const tests = [
  {
    name: 'W4-B05 live 60Hz HUD clock rollover, pixel glyph & CSS bounding-box stability across 10/60/70/120/130/1400s',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page, vp = t.viewport;
      await t.waitIdle(12000);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.game('act', 'menu', 'set', { k: 'seenIntro', v: 'true' });

      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', mode: 'quick', laps: 3, seed: 11, paused: true });
      await t.game('act', 'clock', 0);

      // Step real 60 Hz race timer across 60 s (3599 -> 3600 -> 3601) and 70 s (4199 -> 4200 -> 4201)
      // plus inspect 9.999 s, 59.999 s, 10/60/70/120/130/600/1400 s accumulated boundaries on HUD.
      const probe = async (label, mode, arg) => {
        const res = await page.evaluate(([m, v]) => {
          const a = TR_APP.App, r = a.race, k = r.karts[r.player];
          const acc = (n) => { let s = 0; for (let i = 0; i < n; i++) s += 1 / 60; return s; };
          r.phase = 'race';
          k.finished = false;
          if (m === 'val') {
            r.time = v;
            a.hud.update(r, a.track, k, 0);
          } else if (m === 'acc') {
            r.time = acc(v);
            a.hud.update(r, a.track, k, 0);
          } else if (m === 'liveStep') {
            r.time = acc(v);
            __game.step(1);
            a.hud.update(r, a.track, k, 0);
          }
          const tl = document.querySelector('#hud .hud-tl');
          const tm = document.querySelector('#hud .hud-time');
          const tc = document.querySelector('#hud .hud-timec');
          const tlr = tl.getBoundingClientRect();
          const tcr = tc.getBoundingClientRect();
          return {
            aria: tm.getAttribute('aria-label'),
            rawTime: r.time,
            cw: tc.width,
            ch: tc.height,
            cssW: +tcr.width.toFixed(2),
            cssH: +tcr.height.toFixed(2),
            tlW: +tlr.width.toFixed(2),
            fitsTl: tcr.left >= tlr.left - 1 && tcr.right <= tlr.right + 1 && tcr.top >= tlr.top - 1 && tcr.bottom <= tlr.bottom + 1,
          };
        }, [mode, arg]);
        t.log(label, JSON.stringify(res));
        return res;
      };

      const expected7 = [
        ['val-9.999', 'val', 9.999, '0:10.00'],
        ['val-59.999', 'val', 59.999, '1:00.00'],
        ['acc-599', 'acc', 599, '0:09.98'],
        ['acc-600', 'acc', 600, '0:10.00'],
        ['acc-601', 'acc', 601, '0:10.02'],
        ['live-3599', 'liveStep', 3598, '0:59.98'],
        ['live-3600', 'liveStep', 3599, '1:00.00'],
        ['live-3601', 'liveStep', 3600, '1:00.02'],
        ['live-4199', 'liveStep', 4198, '1:09.98'],
        ['live-4200', 'liveStep', 4199, '1:10.00'],
        ['live-4201', 'liveStep', 4200, '1:10.02'],
        ['acc-7199', 'acc', 7199, '1:59.98'],
        ['acc-7200', 'acc', 7200, '2:00.00'],
        ['acc-7201', 'acc', 7201, '2:00.02'],
        ['acc-7799', 'acc', 7799, '2:09.98'],
        ['acc-7800', 'acc', 7800, '2:10.00'],
        ['acc-7801', 'acc', 7801, '2:10.02'],
      ];

      let baseCssW7 = null;
      for (const [lbl, mode, arg, exp] of expected7) {
        const r = await probe(lbl, mode, arg);
        t.equal(r.aria, exp, `${lbl}: HUD clock displays ${exp}`);
        t.equal(r.cw, 129, `${lbl}: 7-char pixel canvas width fixed at 129`);
        t.equal(r.ch, 30, `${lbl}: pixel canvas height fixed at 30`);
        t.expect(r.fitsTl, `${lbl}: clock canvas fits inside .hud-tl`);
        if (baseCssW7 == null) baseCssW7 = r.cssW;
        t.expect(Math.abs(r.cssW - baseCssW7) <= 0.1, `${lbl}: rendered CSS width stable (${r.cssW} vs ${baseCssW7})`);
        if (lbl === 'live-3600') await saveShot(page, vp, '01-hud-tick-3600');
        if (lbl === 'live-4200') await saveShot(page, vp, '02-hud-tick-4200');
      }

      // Pause snapshot at tick 4200 via real Pause action shows Clock 1:10.00 (never 1:010.00)
      await probe('pause-4200', 'acc', 4200);
      if (vp === 'mobile') await page.locator('#t-pause').tap();
      else await page.keyboard.press('Escape');
      await page.waitForSelector('#pause-snap', { timeout: 6000 });
      const pauseSnap = await page.locator('#pause-snap').textContent();
      t.expect(pauseSnap && pauseSnap.includes('Clock 1:10.00') && !/(:60|:010)/.test(pauseSnap), `Pause snapshot carries 1:10.00: ${pauseSnap}`);
      await page.evaluate(() => { TR_APP.App.paused = false; TR_APP.App.screens.hide(); });
      await t.waitFrames(1);

      // 8-char minute range through the Quick upper limit (1400 s = 23:20.00)
      const expected8 = [
        ['acc-36000', 'acc', 36000, '10:00.00'],
        ['acc-83999', 'acc', 83999, '23:19.98'],
        ['acc-84000', 'acc', 84000, '23:20.00'],
        ['acc-84001', 'acc', 84001, '23:20.02'],
        ['val-1399.999', 'val', 1399.999, '23:20.00'],
      ];
      let baseCssW8 = null;
      for (const [lbl, mode, arg, exp] of expected8) {
        const r = await probe(lbl, mode, arg);
        t.equal(r.aria, exp, `${lbl}: HUD clock displays ${exp}`);
        t.equal(r.cw, 147, `${lbl}: 8-char pixel canvas width fixed at 147`);
        t.equal(r.ch, 30, `${lbl}: pixel canvas height fixed at 30`);
        t.expect(r.fitsTl, `${lbl}: 8-char clock canvas fits inside .hud-tl`);
        if (baseCssW8 == null) baseCssW8 = r.cssW;
        t.expect(Math.abs(r.cssW - baseCssW8) <= 0.1, `${lbl}: 8-char rendered CSS width stable (${r.cssW} vs ${baseCssW8})`);
      }

      // Narrow 320x568 phone check for zero jump and zero clipping
      if (vp === 'mobile') {
        await page.setViewportSize({ width: 320, height: 568 });
        await t.waitFrames(2);
        const r3599 = await probe('320-3599', 'acc', 3599);
        const r3600 = await probe('320-3600', 'acc', 3600);
        const r4200 = await probe('320-4200', 'acc', 4200);
        t.equal(r3599.aria, '0:59.98');
        t.equal(r3600.aria, '1:00.00');
        t.equal(r4200.aria, '1:10.00');
        t.expect(r3600.fitsTl && r4200.fitsTl && Math.abs(r3599.cssW - r3600.cssW) <= 0.1 && Math.abs(r3600.cssW - r4200.cssW) <= 0.1,
          `320px HUD clock stable width: ${r3599.cssW}, ${r3600.cssW}, ${r4200.cssW}`);
        await page.setViewportSize({ width: 390, height: 844 });
      }
    },
  },
  {
    name: 'W4-B05 Results, Row, Records rendered labels + tabular-nums + framed mock board exact integer ms',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page, vp = t.viewport;
      await t.waitIdle(12000);

      // 1) Render Results, Row Result, and Records with accumulated rollover times and inspect visible DOM + tabular-nums + overflow
      const domAudit = await page.evaluate(() => {
        const acc = (n) => { let s = 0; for (let i = 0; i < n; i++) s += 1 / 60; return s; };
        const t10 = 9.999, t60Raw = 59.999, t3600 = acc(3600), t4200 = acc(4200), t7200 = acc(7200), t7800 = acc(7800), tMax = acc(84000);
        const a = TR_APP.App;

        const inspect = (sel) => {
          const panel = document.querySelector(sel);
          const tbl = panel.querySelector('.rtable');
          const finB = panel.querySelector('.finish b');
          const trL = panel.querySelector('.trial-lines');
          return {
            text: panel.innerText,
            overflow: panel.scrollWidth - panel.clientWidth,
            tblTabNum: tbl ? getComputedStyle(tbl).fontVariantNumeric : null,
            finTabNum: finB ? getComputedStyle(finB).fontVariantNumeric : null,
            trialTabNum: trL ? getComputedStyle(trL).fontVariantNumeric : null,
          };
        };

        // Ordinary Results with Daily & Trial sublines
        a.screens.show('results', {
          results: [
            { place: 1, team: 'engine-six', human: true, time: t3600, gal: 20, clean: true, eligible: true, points: 11 },
            { place: 2, team: 'lather-linen', human: false, time: t4200, gal: 18, clean: true, eligible: true, points: 9 },
            { place: 3, team: 'velvet-mob', human: false, time: t7200, gal: 16, clean: true, eligible: true, points: 7 },
            { place: 4, team: 'bubble-patrol', human: false, time: t7800, gal: 14, clean: true, eligible: true, points: 6 },
          ],
          laps: 3, trackName: 'Bathhouse Row', classId: 'soak', mode: 'quick',
          daily: { date: '2026-12-16', place: 1, time: t3600, better: true, streak: 1, local: { place: 1, time: t4200 } },
          trial: { medal: 2, times: { gold: t3600, silver: t4200, bronze: t7200 }, targets: { gold: t3600, silver: t4200, bronze: t7200 }, staffTime: t3600, lap: t10, parLap: t60Raw, laps: [t10, t3600, t4200] },
        });
        const res = inspect('.panel.results');

        // Row Result
        a.screens.show('rowResult', {
          results: [
            { place: 1, team: 'engine-six', human: true, time: t3600, gal: 18, items: 4, dq: null },
            { place: 2, team: 'lather-linen', human: false, time: t4200, gal: 16, items: 4, dq: null },
          ],
          title: 'SEMIFINAL', msg: 'Heat result', next: { act: 'rowFinal', label: 'Race the final' }, stops: 3,
        });
        const row = inspect('.panel.results');

        // Records with accumulated boundary times (opened through real Records menu handler)
        a.save.bests = {
          'bathhouse-row': { soak: { race: t3600, lap: t10, team: 'engine-six', cls: 'soak' }, scald: { race: t4200, lap: t60Raw, team: 'engine-six', cls: 'scald' } },
          'park-avenue': { soak: { race: t7200, lap: t3600, team: 'engine-six', cls: 'soak' } },
          'bridge-street': { soak: { race: t7800, lap: t4200, team: 'engine-six', cls: 'soak' } },
          'hs-mountain': { boil: { race: tMax, lap: t7800, team: 'engine-six', cls: 'boil' } },
        };
        a.save.trial = {
          'bathhouse-row': { race: t7200, lap: t3600, medal: 3 },
          'park-avenue': { race: t7800, lap: t4200, medal: 2 },
        };
        a.screens.app.onMenu('records', {});
        const rec = inspect('.panel.records');

        return { res, row, rec };
      });

      await saveShot(page, vp, '03-records-rollovers');

      // Show Results again for screenshot
      await page.evaluate(() => {
        const acc = (n) => { let s = 0; for (let i = 0; i < n; i++) s += 1 / 60; return s; };
        TR_APP.App.screens.show('results', {
          results: [
            { place: 1, team: 'engine-six', human: true, time: acc(3600), gal: 20, clean: true, eligible: true, points: 11 },
            { place: 2, team: 'lather-linen', human: false, time: acc(4200), gal: 18, clean: true, eligible: true, points: 9 },
            { place: 3, team: 'velvet-mob', human: false, time: acc(7200), gal: 16, clean: true, eligible: true, points: 7 },
            { place: 4, team: 'bubble-patrol', human: false, time: acc(7800), gal: 14, clean: true, eligible: true, points: 6 },
          ],
          laps: 3, trackName: 'Bathhouse Row', classId: 'soak', mode: 'quick',
          daily: { date: '2026-12-16', place: 1, time: acc(3600), better: true, streak: 1, local: { place: 1, time: acc(4200) } },
          trial: { medal: 2, times: { gold: acc(3600), silver: acc(4200), bronze: acc(7200) }, targets: { gold: acc(3600), silver: acc(4200), bronze: acc(7200) }, staffTime: acc(3600), lap: 9.999, parLap: 59.999, laps: [9.999, acc(3600), acc(4200)] },
        });
      });
      await t.waitFrames(2);
      await saveShot(page, vp, '04-results-rollovers');

      for (const [name, d] of [['results', domAudit.res], ['row', domAudit.row], ['records', domAudit.rec]]) {
        t.expect(!/(:60|:010)/.test(d.text), `${name} has zero :60 or :010 strings: ${d.text.slice(0, 200)}`);
        t.expect(d.overflow <= 1, `${name} zero horizontal overflow (${d.overflow})`);
        t.equal(d.tblTabNum, 'tabular-nums', `${name} .rtable uses tabular-nums`);
      }
      t.equal(domAudit.res.finTabNum, 'tabular-nums', 'results .finish b uses tabular-nums');
      t.equal(domAudit.res.trialTabNum, 'tabular-nums', 'results .trial-lines uses tabular-nums');
      for (const exp of ['1:00.000', '1:10.000', '2:00.000', '2:10.000', '0:10.00', '1:00.00', '1:10.00']) {
        t.expect(domAudit.res.text.includes(exp), `Results displays ${exp}`);
      }
      t.expect(domAudit.row.text.includes('1:00.000') && domAudit.row.text.includes('1:10.000'), 'Row Result displays 1:00.000 and 1:10.000');
      for (const exp of ['0:10.00', '1:00.00', '1:10.00', '2:00.00', '2:10.00', '23:20.00']) {
        t.expect(domAudit.rec.text.includes(exp), `Records displays ${exp}`);
      }

      // 2) Same-origin framed mock portal: eligible human finish at rollover boundaries sends exact integer ms
      const sv = DEFAULT_SAVE();
      sv.settings.sound = false;
      sv.settings.seenIntro = true;
      await page.evaluate(([k, v]) => { localStorage.setItem(k, JSON.stringify(v)); }, [SAVE_KEY, sv]);
      const { f } = await mountParent(page, page.url());

      const cases = [
        { label: '59.999s', raw: 59.999, hud: '1:00.00', card: '0:59.999', ms: 59999 },
        { label: 'tick-3600', ticks: 3600, hud: '1:00.00', card: '1:00.000', ms: 60000 },
        { label: 'tick-4200', ticks: 4200, hud: '1:10.00', card: '1:10.000', ms: 70000 },
        { label: 'tick-7200', ticks: 7200, hud: '2:00.00', card: '2:00.000', ms: 120000 },
      ];

      for (const c of cases) {
        const ui = await f.evaluate((spec) => {
          const a = TR_APP.App;
          let tVal = spec.raw;
          if (spec.ticks != null) { tVal = 0; for (let i = 0; i < spec.ticks; i++) tVal += 1 / 60; }
          const karts = Array.from({ length: 8 }, (_, i) => ({
            id: i, team: ['engine-six', 'lather-linen', 'velvet-mob', 'bubble-patrol', 'trail-shredders', 'out-of-towners', 'steam-rangers', 'suds-posse'][i],
            human: i === 0, finished: true, finishT: i === 0 ? tVal : tVal + i + 1, lap: 1, place: i + 1,
            lapTimes: [i === 0 ? tVal : tVal + i + 1], water: { gal: 20, cap: 42, spilled: 0, tf: 0, spillFx: 0 },
            items: { towel: true, mat: true, soap: true, loofah: true }, state: 'run', held: null, heldN: 0, tickets: 0, shield: 0,
          }));
          const race = {
            phase: 'done', mode: 'quick', trackId: 'bathhouse-row', classId: 'soak', laps: 1, noItems: false, time: tVal,
            player: 0, karts, drivers: karts.map((k) => (k.human ? null : {})), finishOrder: karts.map((k) => k.id),
            results: karts.map((k, i) => ({ place: i + 1, kart: k.id, team: k.team, human: k.human, time: k.finishT, gal: 20, clean: true, eligible: true, estimated: false, dq: null, points: 11 - i })),
          };
          a.hud.update(race, a.track, karts[0], 0);
          const hudAria = document.querySelector('#hud .hud-time')?.getAttribute('aria-label');
          a.scores.finish(race, {}, null);
          a.screens.show('results', { results: race.results, laps: 1, trackName: 'Bathhouse Row', classId: 'soak', mode: 'quick', custom: true });
          const summary = document.getElementById('finish-summary')?.innerText || '';
          const shareBtn = document.querySelector('[data-score="share"]');
          return { hudAria, summary, shareText: shareBtn?.innerText || '' };
        }, c);

        t.equal(ui.hudAria, c.hud, `${c.label}: HUD clock shows ${c.hud}`);
        t.expect(ui.summary.includes(c.card), `${c.label}: Results finish card shows ${c.card} (${ui.summary})`);
        t.expect(ui.shareText.includes(`${(c.ms / 1000).toFixed(3)} s`), `${c.label}: Share Score button shows exact ${(c.ms / 1000).toFixed(3)} s (${ui.shareText})`);

        const shareBtn = f.locator('[data-score="share"]');
        const beforeCount = await page.evaluate(() => received.filter((x) => x.type === 'share').length);
        if (vp === 'mobile') await shareBtn.tap();
        else await shareBtn.click();
        await page.waitForFunction((n) => received.filter((x) => x.type === 'share').length > n, beforeCount, { timeout: 6000 });
        const payload = await page.evaluate(() => received.filter((x) => x.type === 'share').at(-1));
        t.equal(payload.board, 'quick-race', `${c.label}: board is quick-race`);
        t.equal(payload.value, c.ms, `${c.label}: hosted board receives exact integer ${c.ms} ms`);
        t.expect(Number.isInteger(payload.value), `${c.label}: value is integer`);

        // Close dialog so next case can share cleanly
        await page.evaluate(() => frames.rally.postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: 'closed' }, location.origin));
        await t.waitFrames(2);
      }
    },
  },
];
