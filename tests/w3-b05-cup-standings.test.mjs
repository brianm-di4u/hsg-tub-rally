// W3-B05 (W5-S1-06 / flow-cup-tie): live browser Grand Prix standings verification across
// equal points with different ticket totals, deficits of 4/10/11 with one leg left,
// finishing the last leg with leader on pole, and resuming a tied final cup checkpoint.
import { TEAMS } from '../src/js/data/teams.js';
import { CUP_BY_ID } from '../src/js/data/cups.js';

const CUP_KEY = 'hsg-tub-rally-cup-v1';
const SAVE_KEY = 'hsg-tub-rally-v1';

function buildValidCup(round, legOrders, cleanByTeam = {}, bribesByTeam = {}) {
  const POINTS = [10, 8, 6, 5, 4, 3, 2, 1];
  const team = 'engine-six';
  const rivals = TEAMS.filter((t) => t.id !== team).slice(0, 7).map((t) => t.id);
  const all = [team, ...rivals];
  const table = Object.fromEntries(all.map((id) => [id, { team: id, human: id === team, points: 0, clean: cleanByTeam[id] || 0, bribes: bribesByTeam[id] || 0 }]));
  for (const order of legOrders) {
    order.forEach((id, place) => { table[id].points += POINTS[place]; });
  }
  for (const id of all) table[id].points += table[id].clean;
  return {
    v: 1, cup: 'bathhouse', name: CUP_BY_ID.bathhouse.name,
    tracks: [...CUP_BY_ID.bathhouse.tracks], round, table, rivals, team, classId: 'soak', seed: 9,
  };
}

export const tests = [{
  name: 'w3-b05 W5-S1-06 flow-cup-tie: ticket totals, tie-break leader, 4/10/11 deficits, pole order, final leg & resumed final',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    const page = t.page, mobile = t.viewport === 'mobile';
    await t.waitIdle(12000);
    if (mobile) await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(([sk, ck]) => { localStorage.removeItem(sk); localStorage.removeItem(ck); }, [SAVE_KEY, CUP_KEY]);
    await t.reload();
    await t.waitIdle(12000);

    const team = 'engine-six';
    const rivals = TEAMS.filter((x) => x.id !== team).slice(0, 7).map((x) => x.id);
    const peer = rivals[0]; // lather-linen
    const rest = rivals.slice(1);

    // 1. One leg left (round=2 -> after race 3 of 4), tied on 24 points: rival leads on tickets (5 vs 3)
    const tieCup = buildValidCup(
      2,
      [
        [peer, team, ...rest],
        [team, peer, ...rest],
        [rest[0], rest[1], peer, team, ...rest.slice(2)],
      ],
      { [team]: 1 },
      { [peer]: 5, [team]: 3, [rest[0]]: 2 },
    );
    await page.evaluate(([ck, c]) => localStorage.setItem(ck, JSON.stringify(c)), [CUP_KEY, tieCup]);
    await t.reload();
    await t.waitIdle(12000);

    // Continue cup -> verify standings tie-break leader, visible ticket counts, no -0, clean layout
    await page.locator('[data-act="continueCup"]').click();
    await page.waitForFunction(() => document.body.dataset.screen === 'standings', null, { timeout: 10000 });
    await t.waitFrames(3);
    const tieView = await page.evaluate(() => ({
      card: document.querySelector('.panel.standings .finish')?.innerText || '',
      tbody: document.querySelector('.panel.standings tbody')?.innerText || '',
      note: document.querySelector('.panel.standings .clean-note')?.innerText || '',
      rows: [...document.querySelectorAll('.panel.standings tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()),
    }));
    await t.shot('w3-b05-standings-tie-1left');
    t.expect(/You #2 · 24 points.*tickets decide the tie/is.test(tieView.card), 'card names rank & ticket tie: ' + tieView.card);
    t.expect(/5 tickets.*3 tickets/s.test(tieView.tbody), 'table lists cumulative retained tickets beside tied scores: ' + tieView.tbody);
    t.expect(tieView.rows.every((r) => /\d+ tickets?/.test(r)), 'every standings row displays cumulative tickets');
    t.expect(!/[−-]0\b|0 points behind/.test(tieView.tbody + ' ' + tieView.note), 'never shows -0 or 0 points behind');
    t.expect(/\bTie\b/.test(tieView.rows[1]), 'Gap column shows Tie on equal points: ' + tieView.rows[1]);
    t.expect(/Tied on points\..*Lather & Linen lead on tickets \(5 vs 3\)/.test(tieView.note), 'advice names tie-break leader and ticket counts: ' + tieView.note);
    await t.checkLayout({ allowScrollY: true });

    // 2. Fixture comparisons with one leg left: gap=4 (human ticket edge), gap=10 (boundary tie), gap=11 (lost chase -> podium/place goal)
    const showStand = (rows, round = 3, final = false) => page.evaluate(([r, rd, fn]) => {
      window.TR_APP.App.screens.show('standings', { rows: r, round: rd, rounds: 4, cupName: 'Bathhouse Cup', final: fn, unsaved: false });
    }, [rows, round, final]);

    // 2a. Gap = 4, human holds ticket edge (6 vs 2) -> distinguishes conditional tie from outright pass
    await showStand([
      { team: 'velvet-mob', points: 24, clean: 1, human: false, bribes: 2 },
      { team: 'engine-six', points: 20, clean: 1, human: true, bribes: 6 },
      { team: 'lather-linen', points: 16, clean: 1, human: false, bribes: 1 },
      { team: 'trail-shredders', points: 12, clean: 0, human: false, bribes: 0 },
    ]);
    await t.waitFrames(2);
    const gap4Note = await page.locator('.panel.standings .clean-note').innerText();
    t.expect(/Outscore The Velvet Mob by 4 points to tie \(you lead tickets 6 vs 2\) or by 5 points to pass outright/.test(gap4Note), 'gap=4 distinguishes tie vs outright pass: ' + gap4Note);
    await t.checkLayout({ allowScrollY: true });

    // 2b. Deficit = 10 (exact max 1-leg swing) -> only a conditional tie on points is in reach
    await showStand([
      { team: 'velvet-mob', points: 30, clean: 2, human: false, bribes: 2 },
      { team: 'lather-linen', points: 24, clean: 1, human: false, bribes: 4 },
      { team: 'engine-six', points: 20, clean: 1, human: true, bribes: 6 },
      { team: 'trail-shredders', points: 14, clean: 0, human: false, bribes: 1 },
    ]);
    await t.waitFrames(2);
    const gap10Note = await page.locator('.panel.standings .clean-note').innerText();
    await t.shot('w3-b05-standings-deficit-10');
    t.expect(/Only a tie on points is in reach \(max 10 points swing\); you lead tickets 6 vs 2, so tickets decide and pass crews ahead\./.test(gap10Note), 'gap=10 names conditional tie & intervening crews: ' + gap10Note);
    await t.checkLayout({ allowScrollY: true });

    // 2c. Deficit = 11 (first impossible) -> gives reachable podium goal (4th chasing 3rd) and reachable place goal (5th when 3rd > 10 away)
    await showStand([
      { team: 'velvet-mob', points: 31, clean: 2, human: false, bribes: 4 },
      { team: 'lather-linen', points: 27, clean: 1, human: false, bribes: 3 },
      { team: 'trail-shredders', points: 26, clean: 1, human: false, bribes: 2 },
      { team: 'engine-six', points: 20, clean: 1, human: true, bribes: 5 },
    ]);
    await t.waitFrames(2);
    const gap11Pod = await page.locator('.panel.standings .clean-note').innerText();
    await t.shot('w3-b05-standings-deficit-11');
    t.expect(/First is out of reach \(max 10 points swing\)\. Aim for top three \(6 points back\)\./.test(gap11Pod), 'gap=11 aims for reachable top three: ' + gap11Pod);
    t.expect(!/Outscore|Only a tie/.test(gap11Pod), 'gap=11 never prescribes chasing first');
    await t.checkLayout({ allowScrollY: true });

    await showStand([
      { team: 'velvet-mob', points: 31, clean: 2, human: false, bribes: 4 },
      { team: 'lather-linen', points: 29, clean: 1, human: false, bribes: 3 },
      { team: 'trail-shredders', points: 28, clean: 1, human: false, bribes: 2 },
      { team: 'bubble-patrol', points: 21, clean: 0, human: false, bribes: 1 },
      { team: 'engine-six', points: 16, clean: 0, human: true, bribes: 3 },
    ]);
    await t.waitFrames(2);
    const gap15Place = await page.locator('.panel.standings .clean-note').innerText();
    t.expect(/First is out of reach \(max 10 points swing\)\. Top three out of reach; aim for 4th \(5 points back\)\./.test(gap15Place), 'unreachable podium falls back to reachable 4th aim: ' + gap15Place);

    // 3. Reload tieCup -> Continue cup -> start final leg 4 -> confirm pole is tie-break leader -> finish leg 4 -> verify final standings & trophy match gpRows
    await t.reload();
    await t.waitIdle(12000);
    await page.locator('[data-act="continueCup"]').click();
    await page.waitForFunction(() => document.body.dataset.screen === 'standings', null, { timeout: 10000 });
    await page.locator('[data-act="nextRace"]').click();
    await page.waitForFunction(() => window.__game.getState().scene === 'race' && window.__game.getState().race?.mode === 'gp' && window.__game.isIdle(), null, { timeout: 15000 });

    const grid0 = await page.evaluate(() => window.TR_APP.App.race.karts.map((k) => k.team));
    t.equal(grid0[0], peer, 'tie-break leader starts on pole in final leg');

    // Finish leg 4 deterministically (human wins 1st Clean; peer finishes 2nd Clean -> human wins cup outright)
    await page.evaluate(([peerId]) => {
      window.__game.pause();
      const a = window.TR_APP.App, r = a.race, tr = a.track, L = tr.length;
      r.phase = 'race'; r.time = 150;
      const p = tr.point(0.1, 0);
      r.karts.forEach((k, idx) => {
        if (k.human) {
          k.water.gal = 20; k.tickets = 2;
          Object.assign(k, { x: p.x, y: p.y, z: p.z, s: L - 0.02, lap: r.laps, lapMax: r.laps, cpNext: tr.cps.length });
        } else {
          k.finished = true;
          k.finishT = k.team === peerId ? 151.0 : 153 + idx;
          k.water.gal = 18;
          k.clean = true;
          k.tickets = 1;
          r.finishOrder.push(k.id);
        }
      });
      window.__game.step(10);
    }, [peer]);
    await page.waitForFunction(() => document.body.dataset.screen === 'results', null, { timeout: 10000 });
    await page.locator('[data-act="standingsGo"]').click();
    await page.waitForFunction(() => document.body.dataset.screen === 'standings', null, { timeout: 10000 });
    await t.waitFrames(2);
    const finStand = await page.evaluate(() => ({
      card: document.querySelector('.panel.standings .finish')?.innerText || '',
      firstRow: document.querySelector('.panel.standings tbody tr')?.innerText || '',
      btn: document.querySelector('.panel.standings [data-act="trophy"]')?.innerText || '',
    }));
    t.expect(/You #1.*Cup winner/is.test(finStand.card), 'final standings show human as Cup winner: ' + finStand.card);
    t.expect(/Engine Six.*5 tickets/is.test(finStand.firstRow), 'final row carries accumulated tickets (3+2=5): ' + finStand.firstRow);
    t.expect(/Trophy ceremony/i.test(finStand.btn), 'Trophy ceremony button shown after leg 4');

    // 4. Resumed tied final (round=3): equal 36 pts, peer 7 tickets vs human 4 tickets -> Continue -> Trophy place matches #2
    const resumedFinal = buildValidCup(
      3,
      [
        [peer, team, ...rest],
        [team, peer, ...rest],
        [peer, team, ...rest],
        [team, peer, ...rest],
      ],
      {},
      { [peer]: 7, [team]: 4 },
    );
    await page.evaluate(([ck, c]) => localStorage.setItem(ck, JSON.stringify(c)), [CUP_KEY, resumedFinal]);
    await t.reload();
    await t.waitIdle(12000);
    await page.locator('[data-act="continueCup"]').click();
    await page.waitForFunction(() => document.body.dataset.screen === 'standings', null, { timeout: 10000 });
    await t.waitFrames(3);
    const resView = await page.evaluate(() => ({
      card: document.querySelector('.panel.standings .finish')?.innerText || '',
      note: document.querySelector('.panel.standings .clean-note')?.innerText || '',
      tbody: document.querySelector('.panel.standings tbody')?.innerText || '',
    }));
    await t.shot('w3-b05-resumed-final-tie');
    t.expect(/You #2 · 36 points.*Faucet trophy · tickets decide the tie/is.test(resView.card), 'resumed final card names #2 & ticket tie: ' + resView.card);
    t.expect(/Final tie on points: Lather & Linen win on tickets \(7 vs 4\)\./.test(resView.note), 'resumed final explains ticket winner: ' + resView.note);
    t.expect(!/to go/i.test(resView.note), 'resumed final omits "to go"');
    t.expect(/7 tickets.*4 tickets/s.test(resView.tbody), 'resumed final table shows 7 vs 4 tickets');
    await t.checkLayout({ allowScrollY: true });

    await page.locator('[data-act="trophy"]').click();
    await page.waitForFunction(() => document.body.dataset.screen === 'trophy', null, { timeout: 10000 });
    const trophyTxt = await page.locator('.panel.trophy').innerText();
    t.expect(/2nd overall/i.test(trophyTxt), 'Trophy ceremony preserves exact #2 tie-break placement: ' + trophyTxt);
  },
}];
