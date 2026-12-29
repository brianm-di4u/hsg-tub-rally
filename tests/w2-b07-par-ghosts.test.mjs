// W2-B07 (W1-S3-05): Time Trial Stock unit-cap par ghosts, medal/display agreement,
// legacy medal & personal ghost preservation, and Team Select stat bar parity in browser.
import '../assets/par-ghosts.js';
import { medalTimes, medalTargets, medalFor, PAR_TEAM } from '../src/js/sim/medals.js';
import { fmtTime } from '../src/js/ui/hud.js';

const PAR = globalThis.TR_PAR;
const KEY = 'hsg-tub-rally-v1';

const PRIOR_GHOST = {
  v: 1, team: 'engine-six', total: 143.4, n: 2,
  t: 'AAAAAOgDAAA=', x: 'AAAAAAAAAAA=', z: 'AAAAAAAAAAA=', y: 'AAAAAAAAAAA=', yaw: 'AAAAAAAAAAA=',
};

const SEEDED_SAVE = {
  v: 1,
  settings: {
    sound: true, music: true, ambience: true, volume: 0.6, res: 'native', quality: 'auto',
    autoPush: false, steerAssist: false, reducedMotion: null, hudScale: 1, keys: null, brick: true,
  },
  unlocked: { teams: ['gator-gang'], cups: ['bathhouse', 'ouachita'], classes: ['splash', 'soak', 'scald'], mirror: false, rec: 2 },
  best: { 'bathhouse-row': { race: 150.2, lap: 48.1, team: 'engine-six', cls: 'scald' } },
  trial: {
    'bathhouse-row': { race: 143.4, lap: 47.0, medal: 3 },
    'park-avenue': { race: 150.0, lap: 49.0, medal: 2 },
  },
  ghosts: { 'bathhouse-row': PRIOR_GHOST },
  cups: { 'bathhouse:soak': 1 },
  stats: { races: 12, wins: 5, gallonsSpilled: 40 },
  lastTeam: 'steam-rangers',
  lastClass: 'scald',
};

export const tests = [
  {
    name: 'W2-B07 W1-S3-05: Stock unit-cap par ghosts, HUD/card Gold agreement, Team Select bars, and prior medal/ghost preservation',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(8000);
      await t.page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY, SEEDED_SAVE]);
      await t.reload();
      await t.waitIdle(8000);

      // 1. Open Time Trial -> Team Select and verify loaded stat bar ordering on real DOM
      await t.game('act', 'menu', 'timetrial');
      await t.waitFrames(3);
      const readBars = async (teamId) => {
        await t.game('act', 'menu', 'team', { id: teamId });
        await t.waitFrames(2);
        return t.page.evaluate(() => {
          const out = {};
          for (const el of document.querySelectorAll('.team-info .stat')) {
            const m = (el.getAttribute('aria-label') || '').match(/^([^:]+):\s*(\d+)\s*out of 100/);
            if (m) out[m[1]] = +m[2];
          }
          return out;
        });
      };
      const trad = await readBars('engine-six');
      const stock = await readBars(PAR_TEAM);
      const mod = await readBars('trail-shredders');
      const perkPush = await readBars('suds-posse');
      t.expect(trad['Top speed'] > stock['Top speed'] && stock['Top speed'] > mod['Top speed'],
        `Team Select Top speed bar order: Trad ${trad['Top speed']} > Stock ${stock['Top speed']} > Mod ${mod['Top speed']}`);
      t.expect(mod.Push > stock.Push && stock.Push > trad.Push,
        `Team Select Push bar order: Mod ${mod.Push} > Stock ${stock.Push} > Trad ${trad.Push}`);
      t.expect(perkPush.Push > stock.Push,
        `Team Select shows Suds Posse push perk (${perkPush.Push} > ${stock.Push})`);

      // Select Stock PAR_TEAM and confirm to Course Select
      await t.game('act', 'menu', 'team', { id: PAR_TEAM });
      await t.waitFrames(2);
      await t.game('act', 'menu', 'teamOk');
      await t.page.locator('.courses [data-id="bathhouse-row"]').waitFor({ state: 'visible', timeout: 15000 });
      await t.waitFrames(3);

      // 2. Course cards preserve prior medals AND display new Stock unit-cap medal targets
      const mRow = medalTimes('bathhouse-row');
      const gRow = medalTargets('bathhouse-row');
      const gPark = medalTargets('park-avenue');
      const rowTxt = await t.page.evaluate(() => document.querySelector('.courses [data-id="bathhouse-row"]')?.textContent.replace(/\s+/g, ' ').trim() || '');
      const parkTxt = await t.page.evaluate(() => document.querySelector('.courses [data-id="park-avenue"]')?.textContent.replace(/\s+/g, ' ').trim() || '');
      const expectedRowTgt = `Gold ${fmtTime(gRow.gold)} · Silver ${fmtTime(gRow.silver)} · Bronze ${fmtTime(gRow.bronze)}`;
      const expectedParkTgt = `Gold ${fmtTime(gPark.gold)} · Silver ${fmtTime(gPark.silver)} · Bronze ${fmtTime(gPark.bronze)}`;
      t.expect(rowTxt.includes('Gold') && rowTxt.includes('Best 2:23.40') && rowTxt.includes(expectedRowTgt),
        `Bathhouse Row card keeps prior Gold 2:23.40 and displays new targets "${expectedRowTgt}": ${rowTxt}`);
      t.expect(parkTxt.includes('Silver') && parkTxt.includes('Best 2:30.00') && parkTxt.includes(expectedParkTgt),
        `Park Avenue card keeps prior Silver 2:30.00 and displays new targets "${expectedParkTgt}": ${parkTxt}`);
      await t.shot('w2-b07-courses');
      await t.checkLayout({ allowScrollY: true });

      // 3. Start Time Trial on Bathhouse Row: both Stock par ghost and preserved personal ghost load
      await t.game('newGame', { track: 'bathhouse-row', team: PAR_TEAM, mode: 'timetrial', classId: 'scald', count: 1, paused: true, autoplay: true, seed: 4 });
      let st = await t.state();
      t.equal(st.par?.team, PAR_TEAM, `loaded par ghost uses Stock crew ${PAR_TEAM}`);
      t.equal(st.par?.total, PAR['bathhouse-row'].total, 'loaded par ghost total matches updated TR_PAR');
      t.equal(st.ghost?.team, 'engine-six', 'preserved personal ghost loads alongside Stock par ghost');

      await t.page.waitForFunction(() => {
        const tr = document.querySelector('.hud-tr');
        return tr && !tr.classList.contains('empty');
      }, null, { polling: 'raf', timeout: 5000 }).catch(() => {});
      const hud = await t.page.evaluate(() => ({
        parText: document.querySelector('.hud-par')?.textContent || '',
        parHidden: document.querySelector('.hud-par')?.hidden,
        tileClass: document.querySelector('.hud-tr')?.className || '',
      }));
      t.expect(!hud.parHidden && hud.parText === 'GOLD' && /\bpar\b/.test(hud.tileClass),
        'HUD shows GOLD target tile: ' + JSON.stringify(hud));

      await t.game('act', 'skipCountdown');
      await t.game('step', 60 * 15);
      await t.waitFrames(3);
      await t.shot('w2-b07-race-par');

      // 4. Finish slower autoplay run (seed 4, skill 1.02 -> ~149.50 s = Silver): results match updated par & prior Gold/ghost survive
      await t.stepUntil((s) => s.race && s.race.phase === 'done', { max: 60 * 300, chunk: 600, label: 'time trial finished' });
      st = await t.page.evaluate(async () => { await window.TR_APP.App.settling; return window.__game.getState(); });
      t.equal(st.trial?.medal, medalFor('bathhouse-row', st.trial?.race),
        `run medal (${st.trial?.medal}) matches medalFor(${st.trial?.race}) against updated Stock par`);
      t.equal(st.trial?.medalNew, false, 'slower run does not claim new medal over existing Gold');
      t.equal(st.trial?.trialBest, false, 'slower run does not overwrite faster prior personal best');

      await t.waitFrames(3);
      const lines = await t.page.evaluate(() => (document.querySelector('.trial-lines') || {}).textContent || '');
      t.expect(lines.includes(`staff ghost ${fmtTime(mRow.gold)}`),
        `Results display updated staff ghost time ${fmtTime(mRow.gold)}: ${lines}`);
      await t.shot('w2-b07-results');
      await t.checkLayout({ allowScrollY: true });

      const saved = await t.page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
      t.equal(saved.trial['bathhouse-row'].medal, 3, 'prior Gold medal preserved in localStorage');
      t.equal(saved.trial['bathhouse-row'].race, 143.4, 'prior best time preserved in localStorage');
      t.equal(saved.ghosts['bathhouse-row'].team, 'engine-six', 'prior personal ghost preserved in localStorage');
      t.equal(saved.best['bathhouse-row'].race, 150.2, 'legacy course best preserved in localStorage');
    },
  },
];
