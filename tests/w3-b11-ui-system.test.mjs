// W3-B11 (W5-S2-04 / s2-system): Unified type, panel, status, and action-priority system
// across normal, pre-font fallback, 125% enlarged text, missing-track boot failure,
// graphics interruption, blocked-storage, byte-exact newer-save, damaged-save, teaching,
// ceremony podium, Credits, and file:// offline fixtures on desktop and mobile.

const SAVE_KEY = 'hsg-tub-rally-v1';

async function inspectHierarchy(page, sel) {
  return page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const cs = getComputedStyle(el);
    const bef = getComputedStyle(el, '::before');
    const r = el.getBoundingClientRect();
    return {
      cls: el.className,
      fontFamily: cs.fontFamily,
      fontWeight: cs.fontWeight,
      beforeContent: bef.content,
      outline: `${cs.outlineWidth} ${cs.outlineStyle}`,
      marginTop: parseFloat(cs.marginTop) || 0,
      w: Math.round(r.width),
      h: Math.round(r.height),
      text: el.textContent.trim(),
    };
  }, sel);
}

export const tests = [
  {
    name: 'W5-S2-04 (s2-system): unified type/panel/action hierarchy across Title, Credits (125% text), Teaching, Pause, and Podium Ceremony',
    viewports: ['desktop', 'mobile'],
    initScript: () => {
      // Observe pre-font-readiness fallback layout on first Title render before document.fonts.ready settles
      window.__preFontFit = null;
      const probe = () => {
        const gp = document.querySelector('[data-act="gp"]');
        const cr = document.querySelector('[data-act="credits"]');
        if (!gp || !cr) return false;
        const r1 = gp.getBoundingClientRect(), r2 = cr.getBoundingClientRect();
        window.__preFontFit = {
          fontsStatus: document.fonts ? document.fonts.status : 'none',
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          gpFont: getComputedStyle(gp).fontFamily,
          gpH: r1.height,
          crH: r2.height,
        };
        return true;
      };
      const mo = new MutationObserver(() => { if (probe()) mo.disconnect(); });
      document.addEventListener('DOMContentLoaded', () => {
        if (!probe()) mo.observe(document.body, { childList: true, subtree: true });
      });
    },
    async run(t) {
      const page = t.page;
      await t.waitIdle(12000);
      await page.evaluate(() => document.fonts.ready);
      await t.waitFrames(3);

      // 1) Pre-font fallback fit + bundled Jost 600 loaded
      const fontAudit = await page.evaluate(() => {
        const loadedJost = [...document.fonts].some((f) => /Jost/i.test(f.family) && f.status === 'loaded');
        const allFams = [...document.querySelectorAll('.screens *')].map((el) => getComputedStyle(el).fontFamily);
        const badFont = allFams.find((f) => /\b(Georgia|system-ui)\b/i.test(f)) || null;
        return {
          preFont: window.__preFontFit,
          loadedJost,
          badFont,
          logoCanvases: document.querySelectorAll('.logo canvas[data-pixel]').length,
          note: document.querySelector('.title-note')?.textContent?.trim() || '',
        };
      });
      t.expect(fontAudit.preFont && !fontAudit.preFont.overflowX && fontAudit.preFont.gpH >= 44 && fontAudit.preFont.crH >= 44,
        'fallback type fits cleanly before/at font readiness: ' + JSON.stringify(fontAudit.preFont));
      t.equal(fontAudit.loadedJost, true, 'bundled Jost SemiBold font loaded');
      t.equal(fontAudit.badFont, null, 'zero Georgia or system-ui on Title');
      t.equal(fontAudit.logoCanvases, 2, 'pixel-font Title logo preserved');
      t.equal(fontAudit.note, 'Inspired by the World Championship Running of the Tubs. Not affiliated with the event.', 'single-line Title disclosure intact');

      // 2) Title action hierarchy: primary play modes studded; utility buttons flat quiet plates without studs
      const gp = await inspectHierarchy(page, '[data-act="gp"]');
      const quick = await inspectHierarchy(page, '[data-act="quick"]');
      const records = await inspectHierarchy(page, '[data-act="records"]');
      const creditsBtn = await inspectHierarchy(page, '[data-act="credits"]');
      t.expect(gp && gp.beforeContent !== 'none', 'Grand Prix retains studded primary brick');
      t.expect(quick && quick.beforeContent !== 'none', 'Quick Race retains studded primary brick');
      t.expect(records && /\bui-util\b/.test(records.cls) && records.beforeContent === 'none', 'Records is flat quiet ui-util without studs');
      t.expect(creditsBtn && /\bui-util\b/.test(creditsBtn.cls) && creditsBtn.beforeContent === 'none', 'Credits is flat quiet ui-util without studs');
      t.expect(/Jost/i.test(gp.fontFamily) && gp.fontWeight === '600', 'Title controls use bundled Jost 600: ' + gp.fontFamily + ' ' + gp.fontWeight);
      await t.shot('w3-b11-title-hierarchy');

      // 3) Credits at enlarged text (125% = 20px root + zoom-equivalent text scale)
      await page.locator('[data-act="credits"]').click();
      await t.waitFrames(3);
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '20px';
        document.body.style.fontSize = '125%';
      });
      await t.waitFrames(3);
      const cred = await page.evaluate(() => {
        const panel = document.querySelector('.panel');
        const txt = panel?.textContent || '';
        const h3 = panel?.querySelector('h3');
        const back = panel?.querySelector('[data-act="back"]');
        return {
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          panelOverflowX: panel ? panel.scrollWidth > panel.clientWidth + 2 : true,
          aiLine: txt.includes('Art: painted with AI image tools for this game.'),
          jostLine: txt.includes('Jost SemiBold, SIL Open Font License.'),
          realRace: txt.includes('World Championship Running of the Tubs') && txt.includes('Visit Hot Springs'),
          h3Font: h3 ? `${getComputedStyle(h3).fontWeight} ${getComputedStyle(h3).fontFamily}` : '',
          backCls: back?.className || '',
          backBefore: back ? getComputedStyle(back, '::before').content : '',
          backRect: back ? { w: back.getBoundingClientRect().width, h: back.getBoundingClientRect().height } : null,
        };
      });
      t.equal(cred.overflowX, false, 'Credits has zero viewport horizontal overflow at 125% text');
      t.equal(cred.panelOverflowX, false, 'Credits panel has zero horizontal overflow at 125% text');
      t.equal(cred.aiLine, true, 'AI-art credit line preserved');
      t.equal(cred.jostLine, true, 'Jost SIL OFL credit line preserved');
      t.equal(cred.realRace, true, 'Real race / Visit Hot Springs credits preserved');
      t.expect(/600.*Jost/i.test(cred.h3Font), 'Credits headings use Jost 600: ' + cred.h3Font);
      t.expect(/\bui-util\b/.test(cred.backCls) && cred.backBefore === 'none', 'Credits Back uses quiet ui-util without studs');
      t.expect(cred.backRect && cred.backRect.w >= 44 && cred.backRect.h >= 44, 'Credits Back meets 44x44 target at 125%');
      await t.shot('w3-b11-credits-125');
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '';
        document.body.style.fontSize = '';
      });
      await page.locator('[data-act="back"]').click();
      await t.waitFrames(2);

      // 4) Teaching surface (.hud-tip) + HUD canvas font single invalidation
      await page.evaluate(() => {
        TR_APP.App.save.settings.seenIntro = false;
        localStorage.setItem('hsg-tub-rally-v1', JSON.stringify(TR_APP.App.save));
      });
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', laps: 1, seed: 7 });
      await t.waitFrames(6);
      const teachInfo = await page.evaluate(() => {
        const tip = document.querySelector('.hud-tip');
        const btn = tip?.querySelector('button');
        return {
          visible: !!(tip && !tip.hidden),
          text: tip?.textContent?.trim() || '',
          tipFont: tip ? `${getComputedStyle(tip).fontWeight} ${getComputedStyle(tip).fontFamily}` : '',
          btnCls: btn?.className || '',
          btnRect: btn ? { w: btn.getBoundingClientRect().width, h: btn.getBoundingClientRect().height } : null,
          hudFontRepaints: TR_APP.App.hud.fontRepaints,
        };
      });
      t.equal(teachInfo.visible, true, 'first-run teaching tip visible during countdown');
      t.expect(/600.*Jost/i.test(teachInfo.tipFont), 'teaching tip plate uses bundled Jost 600: ' + teachInfo.tipFont);
      t.expect(/\bui-util\b/.test(teachInfo.btnCls), 'teaching Skip button uses ui-util: ' + teachInfo.btnCls);
      t.expect(teachInfo.btnRect && teachInfo.btnRect.w >= 44 && teachInfo.btnRect.h >= 44, 'teaching Skip button >= 44x44');
      t.equal(teachInfo.hudFontRepaints, 1, 'HUD canvas fonts invalidated exactly once');
      await t.shot('w3-b11-teach-tip');

      // 5) Real Pause screen action hierarchy (Resume studded primary, utilities flat, destructive exits flat & isolated)
      await t.game('act', 'skipCountdown');
      await t.waitFrames(3);
      if (t.viewport === 'mobile') {
        await page.dispatchEvent('body', 'pointerdown', { pointerType: 'touch', pointerId: 2, bubbles: true });
        await page.locator('#t-pause').click();
      } else {
        await page.keyboard.press('Escape');
      }
      await page.locator('[data-act="resume"]').waitFor({ timeout: 5000 });
      await t.waitFrames(3);
      const pResume = await inspectHierarchy(page, '[data-act="resume"]');
      const pSettings = await inspectHierarchy(page, '[data-act="settings"]');
      const pRestart = await inspectHierarchy(page, '[data-act="restart"]');
      const pQuit = await inspectHierarchy(page, '[data-act="quit"]');
      const pSnap = await page.evaluate(() => document.querySelector('.pause-snap')?.className || '');
      t.expect(pResume && pResume.beforeContent !== 'none', 'Pause Resume keeps studded primary brick');
      t.expect(pSettings && /\bui-util\b/.test(pSettings.cls) && pSettings.beforeContent === 'none', 'Pause Settings is quiet flat ui-util');
      t.expect(pRestart && /\bui-danger\b/.test(pRestart.cls) && pRestart.beforeContent === 'none' && pRestart.marginTop >= 8,
        'Pause Restart race is flat ui-danger isolated below utilities (marginTop=' + pRestart?.marginTop + ')');
      t.expect(pQuit && /\bui-danger\b/.test(pQuit.cls) && pQuit.beforeContent === 'none', 'Pause Quit to title is flat ui-danger');
      t.expect(/\bui-status\b/.test(pSnap), 'Pause snapshot uses shared ui-status plate: ' + pSnap);
      await t.shot('w3-b11-pause-hierarchy');

      // 6) Ceremony podium (Jost 600 podium numerals, single font repaint, Results primary vs quiet Title exit)
      await page.locator('[data-act="resume"]').click();
      await t.waitFrames(2);
      await page.evaluate(async () => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player], p = a.track.point(0.1, 0);
        a.resumeT = 0; a.paused = false; r.phase = 'race'; r.time = 58.5;
        Object.assign(k, { x: p.x, y: p.y, z: p.z, s: a.track.length - 0.02, lap: r.laps, lapMax: r.laps, cpNext: a.track.cps.length, vf: 14 });
        k.water.gal = 16;
        for (const o of r.karts) if (o !== k) { o.finished = true; o.finishT = 60 + o.id * 0.2; r.finishOrder.push(o.id); }
        window.__game.step(5);
        await a.settling;
      });
      await page.waitForSelector('.panel.results', { timeout: 15000 });
      await t.waitFrames(6);
      const cere = await page.evaluate(() => ({
        podium: window.TR_FINALE?.state?.().podium || null,
        againCls: document.querySelector('[data-act="restart"]')?.className || '',
        againBefore: document.querySelector('[data-act="restart"]') ? getComputedStyle(document.querySelector('[data-act="restart"]'), '::before').content : '',
        titleCls: document.querySelector('[data-act="quit"]')?.className || '',
        titleBefore: document.querySelector('[data-act="quit"]') ? getComputedStyle(document.querySelector('[data-act="quit"]'), '::before').content : '',
      }));
      t.expect(cere.podium && /600.*Jost/i.test(cere.podium.numFont) && !/Georgia/i.test(cere.podium.numFont),
        'podium numerals use Jost 600 (zero Georgia): ' + JSON.stringify(cere.podium));
      t.equal(cere.podium?.fontRepaints, 1, 'podium numerals invalidated exactly once');
      t.expect(cere.againBefore !== 'none', 'Results Race again keeps studded primary brick');
      t.expect(/\bui-util\b/.test(cere.titleCls) && cere.titleBefore === 'none', 'Results Title exit is quiet flat ui-util without studs');
      await t.shot('w3-b11-podium-ceremony');
    },
  },
  {
    name: 'W5-S2-04 (s2-system): missing-track boot failure hides raw paths while logging to console, reloads cleanly, and graphics interruption focuses Reload then restores',
    viewports: ['desktop', 'mobile'],
    allowConsoleErrors: true,
    async run(t) {
      const page = t.page;
      await t.waitIdle(12000);
      const seenConsole = [];
      page.on('console', (m) => { if (m.type() === 'error') seenConsole.push(m.text()); });

      let blocked = true;
      await page.route('**/assets/tracks.js', (r) => (blocked ? r.abort() : r.continue()));
      await page.reload();
      await page.waitForFunction(() => {
        const c = document.querySelector('#boot-fail');
        return c && !c.hidden;
      }, null, { timeout: 15000 });
      await t.waitFrames(3);

      const fail = await page.evaluate(() => {
        const c = document.querySelector('#boot-fail');
        const card = c.querySelector('.bf-card');
        const why = c.querySelector('#boot-fail-why');
        const btn = c.querySelector('#boot-reload');
        const cs = getComputedStyle(btn);
        const r = btn.getBoundingClientRect();
        return {
          text: c.innerText.split(/\s+/).join(' '),
          whyText: why.textContent.trim(),
          cardCls: card.className,
          whyCls: why.className,
          btnCls: btn.className,
          btnBefore: getComputedStyle(btn, '::before').content,
          btnFont: `${cs.fontWeight} ${cs.fontFamily}`,
          btnOutline: `${cs.outlineWidth} ${cs.outlineStyle}`,
          w: r.width, h: r.height,
          focusId: document.activeElement?.id || '',
        };
      });
      t.expect(/\bpanel\b/.test(fail.cardCls), 'boot-fail reuses shared .panel plate');
      t.expect(/\bui-status\b/.test(fail.whyCls) && /\bui-danger\b/.test(fail.whyCls), 'boot-fail reason uses .ui-status.ui-danger');
      t.expect(fail.btnBefore !== 'none', 'boot-reload is studded primary action');
      t.expect(/600.*Jost/i.test(fail.btnFont), 'boot-reload uses Jost 600: ' + fail.btnFont);
      t.expect(fail.w >= 44 && fail.h >= 44, 'boot-reload >= 44x44');
      t.equal(fail.focusId, 'boot-reload', 'boot-reload receives initial focus');
      t.expect(/^3px solid/.test(fail.btnOutline), 'boot-reload shows 3px solid focus ring: ' + fail.btnOutline);
      t.expect(/Could not start: a required game file did not finish loading\./.test(fail.whyText), 'plain-language boot failure reason: ' + fail.whyText);
      t.expect(!/\/|\\|\.js\b|assets|vendor/i.test(fail.text), 'zero raw file paths on boot failure screen: ' + fail.text);
      t.expect(seenConsole.some((s) => /tracks\.js|could not load/i.test(s)), 'technical failure kept in console.error: ' + seenConsole.join(' | '));
      await t.shot('w3-b11-boot-fail');

      // Recover via Reload
      blocked = false;
      await page.click('#boot-reload');
      await page.waitForFunction(() => window.TR_APP?.App?.ready === true, null, { timeout: 20000 });
      await t.waitIdle(8000);
      t.equal(await page.evaluate(() => document.querySelector('#boot-fail').hidden), true, 'boot-fail cleared after Reload');

      // Graphics interruption -> shared danger status bar + focused Reload button -> restore returns focus to Pause Resume
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 7 });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(4);
      await page.evaluate(() => {
        const gl = document.querySelector('#gl').getContext('webgl2') || document.querySelector('#gl').getContext('webgl');
        window.__lose = gl.getExtension('WEBGL_lose_context');
        window.__lose.loseContext();
      });
      await page.waitForFunction(() => {
        const e = document.querySelector('#boot-error');
        return e && !e.hidden;
      }, null, { timeout: 5000 });
      await t.waitFrames(3);
      const glLost = await page.evaluate(() => {
        const e = document.querySelector('#boot-error');
        const b = document.querySelector('#boot-error-reload');
        const cs = getComputedStyle(b);
        const r = b.getBoundingClientRect();
        return {
          cls: e.className,
          msg: document.querySelector('#boot-error-msg')?.textContent || '',
          btnCls: b.className,
          btnBefore: getComputedStyle(b, '::before').content,
          btnOutline: `${cs.outlineWidth} ${cs.outlineStyle}`,
          w: r.width, h: r.height,
          focusId: document.activeElement?.id || '',
        };
      });
      t.expect(/\bui-status\b/.test(glLost.cls) && /\bui-danger\b/.test(glLost.cls), 'graphics notice uses .ui-status.ui-danger');
      t.expect(/graphics/i.test(glLost.msg) && !/\/|\.js/i.test(glLost.msg), 'plain-language graphics message: ' + glLost.msg);
      t.expect(/\bui-util\b/.test(glLost.btnCls) && glLost.btnBefore === 'none', 'graphics notice Reload uses quiet ui-util without studs');
      t.expect(glLost.w >= 44 && glLost.h >= 44, 'graphics notice Reload >= 44x44');
      t.equal(glLost.focusId, 'boot-error-reload', 'graphics notice Reload is focused while lost');
      t.expect(/^3px solid/.test(glLost.btnOutline), 'graphics notice Reload shows 3px solid focus ring: ' + glLost.btnOutline);
      await t.shot('w3-b11-gl-lost');

      await page.evaluate(() => window.__lose.restoreContext());
      await page.waitForFunction(() => document.querySelector('#boot-error').hidden, null, { timeout: 5000 });
      await t.waitFrames(4);
      const afterRestore = await page.evaluate(() => ({
        screen: __game.getState().screen,
        focusAct: document.activeElement?.dataset?.act || '',
      }));
      t.equal(afterRestore.screen, 'pause', 'restored race holds on Pause');
      t.equal(afterRestore.focusAct, 'resume', 'focus returns to Pause Resume after graphics restore');
    },
  },
  {
    name: 'W5-S2-04 (s2-system): blocked storage renders shared status plate cleanly at default and 125% text while keeping Title usable',
    viewports: ['desktop', 'mobile'],
    initScript: () => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() { throw new DOMException('Storage disabled in this browser context', 'SecurityError'); },
      });
    },
    async run(t) {
      const page = t.page;
      await t.waitIdle(12000);
      await t.waitFrames(3);
      const blocked = await page.evaluate(() => {
        const s = document.querySelector('[data-save-status]');
        const menu = document.querySelector('.scr-title .menu');
        return {
          inMenu: !!(s && menu && menu.contains(s)),
          cls: s?.className || '',
          text: s?.textContent?.trim() || '',
          buttons: s ? s.querySelectorAll('button').length : -1,
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
        };
      });
      t.equal(blocked.inMenu, true, 'blocked-storage status renders inside the Title menu grid, not floating separately');
      t.expect(/\bui-status\b/.test(blocked.cls) && !/\bui-danger\b/.test(blocked.cls), 'blocked-storage uses non-danger .ui-status plate: ' + blocked.cls);
      t.expect(/not being saved|blocked|this tab/i.test(blocked.text), 'plain-language blocked-storage copy: ' + blocked.text);
      t.equal(blocked.buttons, 0, 'blocked-storage shows no destructive reset button');
      t.equal(blocked.overflowX, false, 'zero horizontal overflow on blocked-storage Title');
      await t.shot('w3-b11-blocked-save');

      // Enlarged text (125%) check and safe local navigation
      await page.evaluate(() => { document.documentElement.style.fontSize = '20px'; });
      await t.waitFrames(2);
      t.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, 'blocked-storage stays within viewport at 125% text');
      await page.locator('[data-act="credits"]').click();
      await t.waitFrames(2);
      t.equal((await t.state()).screen, 'credits', 'safe local navigation to Credits works with blocked storage');
    },
  },
  {
    name: 'W5-S2-04 (s2-system): newer-save stays byte-exact and damaged-save uses shared danger plate and isolated reset controls',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      await t.waitIdle(12000);

      // 1) Newer-save fixture: byte-for-byte preservation across settings changes and reload
      const exactFuture = '{"v":99,"futureToken":"keep-exact-bytes-123","nested":[1,2,3]}';
      await page.evaluate(([k, raw]) => { localStorage.clear(); localStorage.setItem(k, raw); }, [SAVE_KEY, exactFuture]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.TR_APP?.App?.ready === true, null, { timeout: 15000 });
      await t.waitIdle(8000);
      await t.waitFrames(3);
      const newer = await page.evaluate((k) => {
        const s = document.querySelector('[data-save-status]');
        return {
          cls: s?.className || '',
          text: s?.textContent?.trim() || '',
          buttons: s ? s.querySelectorAll('button').length : -1,
          raw: localStorage.getItem(k),
        };
      }, SAVE_KEY);
      t.expect(/\bui-status\b/.test(newer.cls) && !/\bui-danger\b/.test(newer.cls), 'newer-save uses calm .ui-status plate');
      t.expect(/newer version/i.test(newer.text), 'newer-save notice explains preservation');
      t.equal(newer.buttons, 0, 'newer-save never offers Reset saved data');
      t.equal(newer.raw, exactFuture, 'newer-save bytes intact on boot');
      await t.shot('w3-b11-newer-save');

      // Navigate into Settings, change a setting, reload -> bytes MUST remain exact
      await page.locator('[data-act="settings"]').click();
      await t.waitFrames(2);
      await page.locator('[data-act="set"][data-k="volume"][data-v="0.3"]').click();
      await t.waitFrames(2);
      await page.locator('[data-act="back"]').click();
      await t.waitFrames(2);
      t.equal(await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY), exactFuture, 'newer-save bytes remain byte-exact after Settings interaction');

      // 2) Damaged-save fixture: shared .ui-status.ui-danger + flat .ui-danger reset + .ui-util Cancel
      const damaged = '{corrupt-w3b11-save';
      await page.evaluate(([k, raw]) => { localStorage.setItem(k, raw); }, [SAVE_KEY, damaged]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.TR_APP?.App?.ready === true, null, { timeout: 15000 });
      await t.waitIdle(8000);
      await page.waitForSelector('[data-save-status] [data-save-reset]', { timeout: 10000 });
      const dmg0 = await page.evaluate(() => {
        const s = document.querySelector('[data-save-status]');
        const r = document.querySelector('[data-save-reset]');
        return {
          statusCls: s?.className || '',
          resetCls: r?.className || '',
          resetBefore: r ? getComputedStyle(r, '::before').content : '',
        };
      });
      t.expect(/\bui-status\b/.test(dmg0.statusCls) && /\bui-danger\b/.test(dmg0.statusCls), 'damaged-save banner uses .ui-status.ui-danger');
      t.expect(/\bui-danger\b/.test(dmg0.resetCls) && dmg0.resetBefore === 'none', 'Reset saved data uses flat .ui-danger without studs');

      await page.locator('[data-save-reset]').click();
      await t.waitFrames(2);
      const dmgArmed = await page.evaluate(() => {
        const ok = document.querySelector('[data-save-confirm]');
        const cn = document.querySelector('[data-save-cancel]');
        return {
          okCls: ok?.className || '',
          okBefore: ok ? getComputedStyle(ok, '::before').content : '',
          okFocused: document.activeElement === ok,
          cnCls: cn?.className || '',
          cnBefore: cn ? getComputedStyle(cn, '::before').content : '',
        };
      });
      t.expect(/\bui-danger\b/.test(dmgArmed.okCls) && dmgArmed.okBefore === 'none', 'Confirm reset uses flat .ui-danger without studs');
      t.equal(dmgArmed.okFocused, true, 'Confirm reset receives focus when armed');
      t.expect(/\bui-util\b/.test(dmgArmed.cnCls) && dmgArmed.cnBefore === 'none', 'Cancel uses quiet flat .ui-util without studs');
      await t.shot('w3-b11-damaged-save');

      await page.locator('[data-save-cancel]').click();
      await t.waitFrames(2);
      t.equal(await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY), damaged, 'Cancel keeps original damaged bytes untouched');
    },
  },
  {
    name: 'W5-S2-04 (s2-system): file:// offline load boots cleanly on unified type and panel system',
    viewports: ['desktop', 'mobile'],
    fileUrl: true,
    async run(t) {
      const page = t.page;
      await t.waitIdle(12000);
      await page.evaluate(() => document.fonts.ready);
      await t.waitFrames(3);
      const info = await page.evaluate(() => {
        const gp = document.querySelector('[data-act="gp"]');
        const cr = document.querySelector('[data-act="credits"]');
        return {
          protocol: location.protocol,
          ready: window.TR_APP?.App?.ready === true,
          bootFailHidden: document.querySelector('#boot-fail')?.hidden === true,
          loadedJost: [...document.fonts].some((f) => /Jost/i.test(f.family) && f.status === 'loaded'),
          gpFont: gp ? getComputedStyle(gp).fontFamily : '',
          crCls: cr?.className || '',
          crBefore: cr ? getComputedStyle(cr, '::before').content : '',
          logoCount: document.querySelectorAll('.logo canvas[data-pixel]').length,
          hudFontRepaints: window.TR_APP?.App?.hud?.fontRepaints,
        };
      });
      t.equal(info.protocol, 'file:', 'loaded directly from file://');
      t.equal(info.ready, true, 'game boots cleanly from file://');
      t.equal(info.bootFailHidden, true, 'no boot failure over file://');
      t.equal(info.loadedJost, true, 'bundled Jost 600 loads offline over file://');
      t.expect(/Jost/i.test(info.gpFont), 'Title primary uses Jost over file://');
      t.expect(/\bui-util\b/.test(info.crCls) && info.crBefore === 'none', 'Title Credits uses quiet ui-util over file://');
      t.equal(info.logoCount, 2, 'pixel-font Title logo intact over file://');
      t.equal(info.hudFontRepaints, 1, 'HUD font invalidated once over file://');
      await t.shot('w3-b11-file-offline');
    },
  },
];
