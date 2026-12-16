import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, finishRace, DT } from '../src/js/sim/race.js';
import { makeHeat, stepRow, finishHeat } from '../src/js/sim/rules-real.js';

const opts = { seed: 42, mode: 'gp', laps: 1, track: 'bathhouse-row', classId: 'soak', team: 'engine-six', paused: true };
const teams = ['engine-six', 'lather-linen'];

function crossing(row, gal, missing) {
  const tr = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url))));
  const r = row ? makeHeat(tr, { ...opts, teams, human: opts.team })
    : makeRace(tr, { ...opts, count: 2, player: opts.team, rivals: teams.slice(1) });
  r.phase = 'race'; r.time = 60;
  const k = r.karts[r.player];
  k.items.mat = !missing; k.water.gal = gal;
  if (row) {
    k.rowStarted = true; k.rowDist = r.row.len - .02; k.rowPrev = r.row.s1 - .02;
    k.s = r.row.s1 + .01; k.stopDone = { 0: true, 1: true, 2: true };
    stepRow(r, tr, [], DT);
  } else {
    tr.zones = []; // isolate classification from passive refill
    const p = tr.point(.1, 0);
    Object.assign(k, { x: p.x, y: p.y, z: p.z, s: tr.length - .02, lap: 1, lapMax: 1, cpNext: tr.cps.length });
    stepRace(r, tr, r.karts.map(() => ({ push: 0, steer: 0 })), DT);
  }
  if (!k.finished) throw Error('fixture missed line ' + k.s);
  k.water.gal = 38; k.items.mat = !k.items.mat;
  row ? finishHeat(r) : finishRace(r, tr);
  return r.results.find(v => v.human);
}

async function start(t, overrides) {
  await t.waitIdle(12000);
  await t.game('setState', { settings: { sound: false, reducedMotion: true, seenIntro: true } });
  await t.game('newGame', { ...opts, ...overrides });
  await t.game('act', 'skipCountdown');
  await t.page.evaluate(() => {
    TR_APP.App.race.time = 10;
    document.getElementById('hud').style.filter = 'grayscale(1)';
  });
}

export const tests = [{
  name: 'Water and gear freeze on both sides of ten',
  node: true,
  async run(t) {
    for (const row of [false, true]) for (const missing of [false, true]) for (const gal of [10.1, 10.01, 10, 9.99, 9.74, 9.5]) {
      const result = crossing(row, gal, missing);
      t.log('line', JSON.stringify({ row, gal, missing, result }));
      t.equal([result.items, result.dry, result.lost], [missing ? 3 : 4, gal < 10, missing ? ['mat'] : []], 'crossing load');
      t.equal(row ? !result.dq : result.clean, !missing && gal >= 10, 'qualification');
      if (!row) t.equal(result.points, result.clean ? 11 : 10, 'only the bonus changes');
    }
  },
}, {
  name: 'Water line redraws at fixed tilt, including during a spill',
  async run(t) {
    for (const mode of ['gp', 'row', 'battle']) {
      await start(t, { mode, heatTeams: teams, track: mode === 'battle' ? 'hill-wheatley' : opts.track });
      const arena = mode === 'battle';
      const trace = await t.page.evaluate(() => {
        const a = TR_APP.App, r = a.race, k = r.karts[r.player], h = a.hud, w = h.el.water, g = w.getContext('2d');
        const draw = g.fillText.bind(g), log = [];
        let printed;
        g.fillText = (s, ...args) => { if (/GAL|OUT/.test(s)) printed = s; draw(s, ...args); };
        for (const size of [1, 1.15]) for (const spillFx of [0, .8]) for (const gal of [10.1, 10.01, 10, 9.99, 9.8, 9.74, 9.6, 9.5, 10, 9.99]) {
          document.documentElement.style.setProperty('--hud-user', size);
          Object.assign(k.water, { gal, tf: 0, spillFx });
          h.update(r, a.track, k, 0);
          const pixels = g.getImageData(40, 23, 70, 20).data;
          let dark = 0;
          for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 100) dark++;
          log.push([gal, printed, dark, h.el.waterStatus?.textContent, h.el.pips.offsetWidth, h.el.tk.offsetWidth]);
        }
        g.fillText = draw;
        return log;
      });
      t.log(mode, JSON.stringify(trace));
      await t.shot('water-' + mode);
      for (const [gal, printed, dark, status, pips, tickets] of trace) {
        const low = !arena && gal < 10;
        t.equal([/LOW/.test(printed), dark > 250, /Low water/.test(status)], [low, low, low], 'one frame ' + gal);
        t.expect(!low || printed.includes('<10'), 'no rounding across threshold');
        t.equal(pips > 0, !arena, 'gear only for race rules');
        if (arena) t.equal(tickets, 0, 'no tickets');
      }
      if (arena) {
        await t.game('setState', { kart: { gal: .1 } }); await t.game('step', 1); await t.waitFrames(2);
        t.equal(await t.page.locator('.hud-water').getAttribute('aria-label'), 'OUT', 'elimination');
        continue;
      }
      for (const gal of [9.99, 10]) {
        const result = crossing(mode === 'row', gal, false);
        await t.page.evaluate(([row, result]) => TR_APP.App.screens.show(row ? 'rowResult' : 'results',
          { results: [result], title: 'HEAT', next: { act: 'quit', label: 'Title' }, msg: 'Semifinal', laps: 1, mode: 'gp', trackName: 'Bathhouse Row' }), [mode === 'row', result]);
        const water = await t.page.locator('tr.me td:nth-child(4)').textContent();
        t.equal(water.includes('<10'), gal < 10, 'result ' + water);
        if (gal < 10) await t.shot('under-' + mode);
      }
    }
  },
}, {
  name: 'Stock, continuing thrust and defense',
  async run(t) {
    await start(t, { count: 1 });
    for (const gap of [3, 20]) {
      await t.game('setState', { kart: { held: 'jet3' } });
      for (const n of [3, 2, 1, 0]) {
        await t.waitFrames(2);
        const read = await t.page.evaluate(() => {
          const h = TR_APP.App.hud;
          return [h.last.item, h.el.effects?.textContent];
        });
        t.log('burst', gap, n, read);
        t.equal(read[0], n ? 'jet3:' + n : ':0', 'remaining charges');
        if (n !== 3) t.expect(/Jet/.test(read[1]), 'active thrust');
        if (!n) break;
        await t.game('act', 'input', { push: 0, steer: 0, item: true });
        await t.game('step', 1); await t.game('act', 'input', null); await t.game('step', gap - 1);
      }
      await t.shot('spent-' + gap);
      await t.game('step', 95); await t.waitFrames(2);
      t.equal(await t.page.locator('.hud-effects').textContent(), '', 'expired');
    }
    await t.game('setState', { kart: { held: 'loofah' } });
    for (const n of [3, 2, 1, 0]) {
      await t.game('act', 'input', { push: 0, steer: 0, item: true });
      await t.game('step', 1); await t.game('act', 'input', null); await t.game('step', 2); await t.waitFrames(2);
      t.equal(await t.page.locator('.hud-effects').textContent(), n ? 'Guard ×' + n : '', 'guard layers');
    }
  },
}];
