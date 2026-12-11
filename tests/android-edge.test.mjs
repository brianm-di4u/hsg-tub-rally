// Android: a touch that starts inside the system Back-gesture strip at either side edge (24 dp, ~32 dp at high sensitivity; a
// CSS px is a dp there) and moves inward is read as Back and leaves the game (REPORT 2026-12-10). Hop and Push sat 10 px from
// the right edge and were pressed all race long. On Android no button and no part of the steering pad may start in that strip,
// and a stray Back during a race is caught once: the race pauses and the pause menu says how to leave.
// The mobile viewport is the one with a coarse pointer, so the touch controls show as on a phone.

const GUARD = 32; // CSS px kept clear at each side edge on Android
const SIZES = [[412, 915], [915, 412], [863, 256]]; // a phone upright, on its side, and the site's landscape player frame
const settle = (t, ms = 150) => t.page.waitForTimeout(ms);
const bg = (t, o) => t.game('backGuard', o);

async function sizeTo(t, w, h) {
  await t.page.setViewportSize({ width: w, height: h });
  await t.waitFrames(3);
}
async function freshProfile(t) {
  await t.waitIdle(8000);
  await t.page.evaluate(() => localStorage.clear());
  await t.reload(); await t.waitIdle(8000);
}
const setLefty = (t, on) => t.game('act', 'menu', 'set', { k: 'lefty', v: String(on) });
const race = async (t, o = {}) => { await t.game('newGame', { track: 'bathhouse-row', seed: 3, ...o }); await t.waitFrames(4); };

// every button on screen, the steering pad, and the touch controls' boxes
const measure = (t) => t.page.evaluate(() => {
  const W = innerWidth, H = innerHeight;
  const box = (e) => {
    if (!e) return null;
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none') return null;
    return { l: r.left, r: W - r.right, t: r.top, b: H - r.bottom, w: r.width, h: r.height, x0: r.left, x1: r.right, y0: r.top, y1: r.bottom };
  };
  const btns = [];
  for (const e of document.querySelectorAll('button')) {
    const b = box(e);
    if (b) btns.push({ id: e.id ? '#' + e.id : (e.textContent || '').trim().slice(0, 24) || e.className, ...b });
  }
  const sel = {};
  for (const s of ['#touch-steer', '.t-btns', '#t-pause', '.hud-map', '.hud-tr', '.hud-item', '.hud-tl', '.hud-bl', '.hud-tip']) sel[s] = box(document.querySelector(s));
  return { W, H, btns, sel };
});
const hit = (a, b) => !!(a && b && a.x0 < b.x1 - 0.5 && a.x1 > b.x0 + 0.5 && a.y0 < b.y1 - 0.5 && a.y1 > b.y0 + 0.5);
const fmt = (b) => `${b.id} (left ${b.l.toFixed(0)}, right ${b.r.toFixed(0)}, ${b.w.toFixed(0)} wide)`;

// small controls clear the strips by GUARD; menu buttons wider than 60% of the screen may sit 12 px in
function checkEdges(t, m, tag) {
  for (const b of m.btns) {
    const need = b.w > 0.6 * m.W ? 12 : GUARD;
    t.expect(b.l >= need - 0.5 && b.r >= need - 0.5, `${tag}: ${fmt(b)} clears both side strips (>= ${need})`);
  }
}

export const tests = [
  {
    name: 'android-01 on Android the race controls and the menus stay out of the Back-gesture strips',
    viewports: ['mobile'],
    async run(t) {
      await freshProfile(t);
      await bg(t, { android: true });
      for (const [w, h] of SIZES) {
        await sizeTo(t, w, h);
        // the menus: title, Settings, team, class and course choice
        const menus = [['title', () => t.game('scene', 'title')], ['settings', () => t.game('act', 'menu', 'settings')],
          ['teams', () => t.game('act', 'menu', 'quick')], ['classes', () => t.game('act', 'menu', 'teamOk')],
          ['courses', () => t.game('act', 'menu', 'cls', { id: 'soak' })]];
        for (const [name, open] of menus) {
          await open(); await t.waitFrames(3);
          t.equal((await t.state()).screen, name, `${w}x${h}: ${name} open`);
          const m = await measure(t);
          t.expect(m.btns.length >= 2, `${w}x${h} ${name}: buttons found (${m.btns.length})`);
          checkEdges(t, m, `${w}x${h} ${name}`);
          await t.checkLayout({ allowScrollY: true });
          if (name === 'title' || (name === 'teams' && w === 863)) await t.shot(`android-${name}-${w}x${h}`);
        }
        await t.game('scene', 'title');
        for (const lefty of [false, true]) {
          await setLefty(t, lefty);
          await race(t, { paused: true });
          const tag = `${w}x${h}${lefty ? ' mirrored' : ''} race`;
          const r = await measure(t);
          const ids = r.btns.map((b) => b.id);
          t.expect(['#t-item', '#t-hop', '#t-brake', '#t-push', '#t-pause'].every((id) => ids.includes(id)), `${tag}: the five touch buttons show (${ids.join(', ')})`);
          checkEdges(t, r, tag);
          for (const b of r.btns) t.expect(b.t >= -0.5 && b.b >= -0.5, `${tag}: ${b.id} inside the viewport (top ${b.t.toFixed(0)}, bottom ${b.b.toFixed(0)})`);
          const z = r.sel['#touch-steer'];
          t.expect(!!z, `${tag}: the steering pad is there`);
          if (z) {
            const outer = lefty ? z.r : z.l;
            t.expect(outer >= GUARD - 0.5, `${tag}: the steering pad starts ${outer.toFixed(0)} px in from the ${lefty ? 'right' : 'left'} edge (>= ${GUARD})`);
            t.expect(z.w >= 0.4 * r.W - GUARD, `${tag}: the steering pad keeps its width (${z.w.toFixed(0)} px)`);
          }
          // the inset puts nothing on top of anything it did not already cover: the pause button and the touch buttons
          // against each other and the HUD blocks beside them, with and without the Android class
          const pairs = (m) => {
            const out = [];
            for (const [a, b] of [['#t-pause', '.t-btns'], ['#t-pause', '.hud-map'], ['#t-pause', '.hud-tr'], ['#t-pause', '.hud-item'], ['#t-pause', '.hud-tip'], ['.t-btns', '.hud-map'], ['.t-btns', '.hud-tip'], ['#touch-steer', '.t-btns']]) if (hit(m.sel[a], m.sel[b])) out.push(a + ' on ' + b);
            return out;
          };
          const withA = pairs(r);
          await t.page.evaluate(() => document.documentElement.classList.remove('android')); await t.waitFrames(2);
          const without = pairs(await measure(t));
          await t.page.evaluate(() => document.documentElement.classList.add('android')); await t.waitFrames(2);
          const added = withA.filter((p) => !without.includes(p));
          t.expect(!added.length, `${tag}: no overlap added by the inset (${added.join(', ') || 'none'}; already there off Android: ${without.join(', ') || 'none'})`);
          if (without.length) t.log(`${tag}: overlaps that are there on every platform: ${without.join(', ')}`);
          t.log(`${tag}: ` + r.btns.filter((b) => /^#t-/.test(b.id)).map(fmt).join('; ') + (z ? `; steer pad ${z.l.toFixed(0)}..${(r.W - z.r).toFixed(0)}` : ''));
          await t.checkLayout({ allowScrollY: true });
          await t.shot(`android-race-${w}x${h}${lefty ? '-mirrored' : ''}`);
          // the pause menu over the race
          await t.game('scene', 'pause'); await t.waitFrames(3);
          if (!lefty) { const pm = await measure(t); checkEdges(t, pm, `${w}x${h} pause menu`); }
          await t.game('scene', 'title');
        }
        await setLefty(t, false);
      }
    },
  },
  {
    name: 'android-05 on a phone on its side no tap target overlaps another, no HUD block covers a touch button, Pause covers no HUD block and the first-run tip stays off the Steer pill and the buttons',
    viewports: ['mobile'],
    async run(t) {
      await freshProfile(t);
      await t.game('act', 'menu', 'set', { k: 'seenIntro', v: 'true' }); // the first-run tips are a separate case (REPORT)
      const TAPS = ['#t-item', '#t-hop', '#t-brake', '#t-push', '#t-pause', '#touch-steer', '.hud-skip'];
      const HUD = ['.hud-map', '.hud-tl', '.hud-bl', '.hud-tr:not(.empty)', '.hud-item'];
      const boxes = () => t.page.evaluate(([taps, hud]) => {
        const box = (e) => {
          if (!e) return null;
          const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
          if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none' || e.closest('[hidden]')) return null;
          return { x0: r.left, x1: r.right, y0: r.top, y1: r.bottom };
        };
        const get = (list) => list.map((s) => [s, box(document.querySelector(s))]).filter(([, b]) => b);
        return { taps: get(taps), hud: get(hud), W: innerWidth, H: innerHeight };
      }, [TAPS, HUD]);
      for (const android of [false, true]) {
        await bg(t, { android });
        // the site's player frame, short phones, and the usual phones on their side (2026-12-11: Pause covered the minimap's top
        // at 291-500 px of height)
        for (const [w, h] of [[587, 275], [660, 360], [783, 304], [863, 256], [844, 300], [844, 340], [740, 360], [844, 390], [896, 414], [915, 412], [932, 430]]) {
          await sizeTo(t, w, h);
          for (const lefty of [false, true]) {
            await setLefty(t, lefty);
            await race(t, { paused: true });
            await t.game('act', 'skipCountdown'); await t.game('step', 30); await t.waitFrames(3); // the place tile fills in
            const tag = `${w}x${h}${lefty ? ' mirrored' : ''}${android ? ' android' : ''}`;
            const b = await boxes();
            t.expect(b.taps.length >= 6, `${tag}: tap targets found (${b.taps.map(([s]) => s).join(', ')})`);
            for (let i = 0; i < b.taps.length; i++) {
              for (let j = i + 1; j < b.taps.length; j++) t.expect(!hit(b.taps[i][1], b.taps[j][1]), `${tag}: ${b.taps[i][0]} and ${b.taps[j][0]} do not overlap`);
              const [s, r] = b.taps[i];
              t.expect(r.x0 >= -0.5 && r.y0 >= -0.5 && r.x1 <= b.W + 0.5 && r.y1 <= b.H + 0.5, `${tag}: ${s} inside the viewport`);
            }
            // the HUD sits above the touch buttons (Pause sits above the HUD), so a HUD block over a button hides it
            for (const [s, r] of b.taps.filter(([s]) => /^#t-(item|hop|brake|push)$/.test(s))) {
              for (const [hs, hr] of b.hud) t.expect(!hit(r, hr), `${tag}: ${hs} does not cover ${s}`);
            }
            // Pause sits above the HUD: it covers no HUD block (the minimap was under it), and no two HUD blocks overlap
            const pause = b.taps.find(([s]) => s === '#t-pause');
            t.expect(!!pause, `${tag}: Pause shows`);
            const map = b.hud.find(([s]) => s === '.hud-map');
            t.expect(!!map && map[1].x0 >= -0.5 && map[1].x1 <= b.W + 0.5 && map[1].y0 >= -0.5 && map[1].y1 <= b.H + 0.5, `${tag}: the minimap shows, inside the viewport`);
            t.expect(b.hud.some(([s]) => s === '.hud-tr:not(.empty)'), `${tag}: the place tile shows`);
            for (const [hs, hr] of b.hud) if (pause) t.expect(!hit(pause[1], hr), `${tag}: #t-pause does not cover ${hs}`);
            for (let i = 0; i < b.hud.length; i++) for (let j = i + 1; j < b.hud.length; j++) t.expect(!hit(b.hud[i][1], b.hud[j][1]), `${tag}: ${b.hud[i][0]} and ${b.hud[j][0]} do not overlap`);
            if (h < 412 || w === 915) await t.shot(`short-${w}x${h}${lefty ? '-mirrored' : ''}${android ? '-android' : ''}`);
          }
          await setLefty(t, false);
        }
      }
      // the first-run tip (tappable, on top of the touch controls): clear of the Steer pill and the four buttons. Mirrored it
      // used to stay at 58 % of the width, over the Steer pill on the right (2026-12-11)
      await t.game('act', 'menu', 'set', { k: 'seenIntro', v: 'false' });
      for (const android of [false, true]) {
        await bg(t, { android });
        for (const [w, h] of [[587, 275], [660, 360], [783, 304], [863, 256], [844, 300], [915, 412]]) {
          await sizeTo(t, w, h);
          for (const lefty of [false, true]) {
            await setLefty(t, lefty);
            await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', count: 8, paused: true }); await t.waitFrames(2);
            await t.game('step', 20); await t.waitFrames(3);
            const tag = `${w}x${h}${lefty ? ' mirrored' : ''}${android ? ' android' : ''} tip`;
            const b = await t.page.evaluate(() => {
              const box = (s) => { const e = document.querySelector(s); if (!e || e.hidden || e.closest('[hidden]')) return null; const r = e.getBoundingClientRect(); return r.width && r.height ? { x0: r.left, x1: r.right, y0: r.top, y1: r.bottom } : null; };
              const o = { W: innerWidth, H: innerHeight };
              for (const s of ['.hud-tip', '.t-steer-knob', '#t-item', '#t-hop', '#t-brake', '#t-push']) o[s] = box(s);
              return o;
            });
            const tip = b['.hud-tip'];
            t.expect(!!tip, `${tag}: the tip shows`);
            if (!tip) continue;
            t.expect(tip.x0 >= -0.5 && tip.x1 <= b.W + 0.5 && tip.y1 <= b.H + 0.5, `${tag}: inside the viewport`);
            t.expect(!!b['.t-steer-knob'] && !hit(tip, b['.t-steer-knob']), `${tag}: clear of the Steer pill (tip ${tip.x0.toFixed(0)}..${tip.x1.toFixed(0)}, pill ${b['.t-steer-knob'] && b['.t-steer-knob'].x0.toFixed(0)}..${b['.t-steer-knob'] && b['.t-steer-knob'].x1.toFixed(0)})`);
            for (const s of ['#t-item', '#t-hop', '#t-brake', '#t-push']) t.expect(!hit(tip, b[s]), `${tag}: clear of ${s}`);
            await t.shot(`tip-${w}x${h}${lefty ? '-mirrored' : ''}${android ? '-android' : ''}`);
            await t.game('scene', 'title'); await t.waitFrames(2);
          }
          await setLefty(t, false);
        }
      }
      await bg(t, { android: false });
    },
  },
  {
    name: 'android-02 off Android the controls keep their places, and none is cut off at the three sizes',
    viewports: ['mobile'],
    async run(t) {
      await freshProfile(t);
      t.expect(!(await bg(t)).android, 'the test browser is not Android');
      t.expect(!(await t.page.evaluate(() => document.documentElement.classList.contains('android'))), 'no android class');
      for (const [w, h] of SIZES) {
        await sizeTo(t, w, h);
        await race(t, { paused: true });
        const r = await measure(t);
        for (const b of r.btns) t.expect(b.l >= -0.5 && b.r >= -0.5 && b.t >= -0.5 && b.b >= -0.5, `${w}x${h}: ${b.id} inside the viewport`);
        const right = r.btns.find((b) => b.id === '#t-push');
        t.expect(right && right.r >= 9.5 && right.r <= 10.5, `${w}x${h}: Push keeps its place 10 px from the edge (${right && right.r.toFixed(1)})`);
        t.expect(r.sel['#touch-steer'] && r.sel['#touch-steer'].l === 0, `${w}x${h}: the steering pad still starts at the edge`);
        await t.checkLayout({ allowScrollY: true });
        await t.game('scene', 'title'); await t.waitFrames(3);
        await t.checkLayout({ allowScrollY: true });
      }
    },
  },
  {
    name: 'android-03 one stray Back during a race pauses it; Back closes Settings; the next Back leaves',
    viewports: ['mobile'],
    async run(t) {
      // a page before the game, so a Back that is not caught has somewhere to go
      const url = t.page.url();
      await t.page.goto('about:blank');
      await t.page.goto(url, { waitUntil: 'load' });
      await t.page.waitForFunction(() => !!window.__game && window.__game.isIdle(), null, { timeout: 15000 });
      await sizeTo(t, 412, 915);
      await race(t);
      await t.game('act', 'skipCountdown');
      const pushAt = async () => t.page.evaluate(() => { const r = document.getElementById('t-push').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });

      t.expect(!(await bg(t)).armed, 'off Android the guard never arms');
      await t.tap(await pushAt()); await settle(t);
      let g = await bg(t);
      t.expect(!g.armed && !g.onEntry, 'off Android a press adds no history entry');

      await bg(t, { android: true });
      t.expect(!(await bg(t)).armed && (await bg(t)).live, 'live in a race, not armed before a press');
      await t.tap(await pushAt()); await settle(t);
      g = await bg(t);
      t.expect(g.armed && g.onEntry && g.arms === 1, `a tap on Push arms the guard ${JSON.stringify(g)}`);
      let s = await t.state();
      t.expect(!s.paused, 'the race is running');
      const lap = s.race.karts[s.race.player].lap;

      await t.page.evaluate(() => history.back());
      await settle(t, 400);
      g = await bg(t); s = await t.state();
      t.expect(g.caught === 1 && !g.armed, `the first Back is caught ${JSON.stringify(g)}`);
      t.equal([s.scene, s.screen, s.paused], ['race', 'pause', true], 'the race paused on its own pause menu');
      t.equal(s.race.karts[s.race.player].lap, lap, 'the race is intact');
      const note = await t.page.evaluate(() => { const e = document.querySelector('#screens [data-menu-note]'); return e ? e.textContent : ''; });
      t.expect(/again to leave/i.test(note), `the pause menu says how to leave ("${note}")`);
      t.expect(await t.page.evaluate(() => !document.querySelector('.touch .tb.on')), 'no touch button is left held');
      await t.shot('android-back-caught');

      // Back from Settings (opened from the pause menu) returns to the pause menu, without the note
      await t.page.click('#screens [data-act="settings"]'); await settle(t, 300);
      t.equal((await t.state()).screen, 'settings', 'Settings open');
      t.expect((await bg(t)).armed, 'the press that opened Settings re-armed the guard');
      await t.page.evaluate(() => history.back()); await settle(t, 400);
      s = await t.state(); g = await bg(t);
      t.equal([s.scene, s.screen, s.paused, g.caught], ['race', 'pause', true, 2], 'Back closed Settings and kept the race paused');
      t.expect(!(await t.page.evaluate(() => document.querySelector('#screens [data-menu-note]'))), 'no note when Back only closed a screen');

      // unarmed, Back leaves as usual
      t.expect(!(await bg(t)).armed, 'not armed again until the next press');
      await t.page.evaluate(() => { setTimeout(() => history.back(), 0); }); // the page goes away under the call, so let it return first
      await t.page.waitForURL('about:blank', { timeout: 5000 });
      t.equal(t.page.url(), 'about:blank', 'the next Back leaves the page');
    },
  },
  {
    name: 'android-04 the guard stays off on the title screen and steps aside on quitting and at the finish',
    viewports: ['mobile'],
    async run(t) {
      await freshProfile(t);
      await bg(t, { android: true });
      await t.game('scene', 'title'); await t.waitFrames(2);
      const len = await t.page.evaluate(() => history.length);
      await t.page.mouse.click(5, 5); await settle(t);
      let g = await bg(t);
      t.expect(!g.armed && !g.live, 'a press on the title screen does not arm');
      t.equal(await t.page.evaluate(() => history.length), len, 'no history entry on the title');

      // quitting from the pause menu
      await race(t, { paused: true });
      g = await bg(t, { arm: true });
      t.expect(g.armed && g.onEntry, 'armed in a race');
      await t.game('act', 'menu', 'quit'); await settle(t, 400);
      g = await bg(t);
      t.expect(!g.armed && !g.onEntry && !g.live, `Quit to title disarms and steps off the entry ${JSON.stringify(g)}`);
      t.equal(g.caught, 0, 'stepping off is not counted as a caught Back');
      t.equal((await t.state()).scene, 'title', 'still on the title');

      // the finish: an autoplay race stepped over the line
      await race(t, { laps: 1, autoplay: true, paused: true });
      await t.game('act', 'skipCountdown');
      g = await bg(t, { arm: true });
      t.expect(g.armed && g.live, 'armed in the race');
      await t.stepUntil((st) => !!(st.race && st.race.karts[st.race.player].finished), { max: 60 * 240, chunk: 30, label: 'player over the line' });
      await t.waitFrames(3); await settle(t, 300);
      g = await bg(t);
      t.expect(!g.armed && !g.onEntry && !g.live, `the finish disarms ${JSON.stringify(g)}`);
      await t.page.mouse.click(5, 5); await settle(t);
      t.expect(!(await bg(t)).armed, 'a press after the finish does not arm');
      t.equal(g.caught, 0, 'no Back was caught');
      await bg(t, { android: false });
    },
  },
];
