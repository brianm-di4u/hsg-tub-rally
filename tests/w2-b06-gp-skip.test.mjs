// W1-P-N02: GP wait vs skip settles identical rival points, Clean, carried tickets,
// persisted cup table, next grid order, and ticket tiebreaker standings on desktop & mobile.

const RIVALS = ['velvet-mob', 'trail-shredders', 'lather-linen', 'bubble-patrol', 'steam-rangers', 'out-of-towners', 'suds-posse'];
const ORDER = [...RIVALS, 'engine-six'];

async function startSeededGpLeg(t) {
  await t.page.evaluate(() => {
    localStorage.clear();
  });
  await t.reload();
  await t.waitIdle(15000);
  // Enter Grand Prix -> Engine Six -> Soak -> Bathhouse Cup to create real App.gp state
  await t.game('act', 'menu', 'gp');
  await t.waitFrames(2);
  await t.game('act', 'menu', 'teamOk');
  await t.waitFrames(2);
  await t.game('act', 'menu', 'cls', { id: 'soak' });
  await t.waitFrames(2);
  await t.game('act', 'menu', 'cup', { id: 'bathhouse' });
  await t.page.waitForFunction(() => window.__game.getState().scene === 'race' && window.__game.isIdle(), null, { timeout: 15000 });
  // Restart the GP leg with a fixed deterministic seed, rivals, and grid order so Wait and Skip start from identical sim state
  await t.game('newGame', {
    mode: 'gp', track: 'bathhouse-row', team: 'engine-six', classId: 'soak',
    laps: 3, seed: 19, paused: true, rivals: RIVALS, order: ORDER,
  });
  await t.waitIdle(15000);
  await t.page.evaluate(() => {
    const a = window.TR_APP.App;
    const tr = a.track, r = a.race, L = tr.length;
    r.phase = 'race';
    r.time = 158;
    r.tick = 1000;
    const place = (k, s, lap, vf) => {
      const sw = tr.wrapS(s), c = tr.at(sw), p = tr.point(sw, 0);
      Object.assign(k, {
        x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s: sw, safeS: sw,
        lap, lapMax: lap, cpNext: tr.cps.length, vf, vl: 0, yawRate: 0, air: false,
        state: 'run', stateT: 0, boostT: 0, boostKind: '', finished: false, finishT: 0, finishLoad: null,
        dropped: null, hitImmune: 0, held: null, heldN: 0, tickets: 1,
      });
      k.items = { towel: true, mat: true, soap: true, loofah: true };
      k.water.gal = 20; k.water.tf = 0; k.water.tr = 0;
    };
    const byTeam = Object.fromEntries(r.karts.map((k) => [k.team, k]));
    const me = byTeam['engine-six'];
    place(me, 0.2, 3, 18);
    me.s = L - 0.05; me.water.gal = 24; me.tickets = 3;

    // Velvet Mob circling 6 m short of the line with dropped mat, 5 tickets
    const vm = byTeam['velvet-mob'];
    place(vm, L - 6, 3, 0);
    vm.state = 'circle'; vm.stateT = 1.1; vm.dropped = 'mat'; vm.items.mat = false;
    vm.water.gal = 18; vm.tickets = 5;

    // Trail Shredders approaching at speed 26 m short of the line
    const ts = byTeam['trail-shredders'];
    place(ts, L - 26, 3, 18.5);
    ts.water.gal = 19; ts.tickets = 2;

    place(byTeam['lather-linen'], L - 55, 3, 16);
    place(byTeam['bubble-patrol'], L - 80, 3, 16);
    place(byTeam['steam-rangers'], L - 110, 3, 15.5);
    place(byTeam['out-of-towners'], L - 140, 3, 15.5);

    // Suds Posse: unresolved straggler on Lap 2
    const sp = byTeam['suds-posse'];
    place(sp, 180, 2, 12);
    sp.cpNext = 2;

    // Step 1 tick so human crosses the finish line Clean
    window.__game.step(1);
  });
}

export const tests = [{
  name: 'W2-B06 W1-P-N02: GP wait vs skip settles identical points, Clean, tickets, estimates, next grid, and tiebreaker advice',
  async run(t) {
    // --- Branch 1: Wait until natural 12 s cutoff ---
    await startSeededGpLeg(t);
    await t.page.evaluate(() => {
      const a = window.TR_APP.App;
      let guard = 0;
      while (a.race.phase !== 'done' && guard++ < 800) window.__game.step(1);
    });
    await t.page.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 10000 });
    const waitSnap = await t.page.evaluate(() => {
      const a = window.TR_APP.App;
      const cup = JSON.parse(localStorage.getItem('hsg-tub-rally-cup-v1') || 'null');
      return {
        tick: a.race.tick,
        results: a.race.results,
        cupRound: cup?.round,
        cupTable: cup?.table,
        recorded: a.gp?.recorded,
      };
    });
    await t.page.locator('[data-act="standingsGo"]').click();
    await t.page.waitForFunction(() => window.__game.getState().screen === 'standings', null, { timeout: 10000 });
    await t.page.locator('[data-act="nextRace"]').click();
    await t.page.waitForFunction(() => window.__game.getState().scene === 'race' && window.__game.isIdle(), null, { timeout: 15000 });
    const waitGrid2 = await t.page.evaluate(() => window.TR_APP.App.race.karts.map((k) => k.team));

    // --- Branch 2: Skip at first available prompt (SKIP_GRACE = 2.0 s) ---
    await startSeededGpLeg(t);
    await t.page.evaluate(() => { window.__game.step(121); });
    await t.waitFrames(3);
    const skipBtn = await t.page.evaluate(() => {
      const el = document.querySelector('.hud-skip');
      return { shown: !!(el && !el.hidden && el.textContent.trim().length > 0), text: el?.textContent?.trim() || '' };
    });
    t.expect(skipBtn.shown, `skip prompt appears after SKIP_GRACE (${JSON.stringify(skipBtn)})`);
    await t.shot('gp-skip-prompt');

    const framesBefore = await t.page.evaluate(() => window.TR_APP.App.drawn);
    if (t.viewport === 'mobile') {
      await t.page.locator('.hud-skip').tap();
    } else {
      await t.page.keyboard.press('Enter');
    }
    await t.page.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 10000 });
    const skipSnap = await t.page.evaluate((f0) => {
      const a = window.TR_APP.App;
      const cup = JSON.parse(localStorage.getItem('hsg-tub-rally-cup-v1') || 'null');
      return {
        tick: a.race.tick,
        framesUsed: a.drawn - f0,
        results: a.race.results,
        cupRound: cup?.round,
        cupTable: cup?.table,
        recorded: a.gp?.recorded,
      };
    }, framesBefore);

    await t.page.locator('[data-act="standingsGo"]').click();
    await t.page.waitForFunction(() => window.__game.getState().screen === 'standings', null, { timeout: 10000 });
    await t.shot('gp-standings-after-skip');
    await t.page.locator('[data-act="nextRace"]').click();
    await t.page.waitForFunction(() => window.__game.getState().scene === 'race' && window.__game.isIdle(), null, { timeout: 15000 });
    const skipGrid2 = await t.page.evaluate(() => window.TR_APP.App.race.karts.map((k) => k.team));

    t.log('wait vs skip', JSON.stringify({
      waitTick: waitSnap.tick, skipTick: skipSnap.tick, skipFrames: skipSnap.framesUsed,
      skipPrompt: skipBtn.text,
      vmWait: waitSnap.results.find((r) => r.team === 'velvet-mob'),
      vmSkip: skipSnap.results.find((r) => r.team === 'velvet-mob'),
      waitGrid2, skipGrid2,
    }));

    t.equal(skipSnap.tick, waitSnap.tick, 'Wait and Skip settle on the exact same tick');
    t.equal(skipSnap.results, waitSnap.results, 'Wait and Skip produce identical Results table');
    t.equal(skipSnap.cupTable, waitSnap.cupTable, 'Persisted cup table matches identically');
    t.equal(skipSnap.cupRound, 0, 'Leg 0 recorded once');
    t.equal(skipSnap.recorded, 0, 'Single leg credit');
    t.equal(skipGrid2, waitGrid2, 'Round 2 starting grid matches identically');
    t.expect(skipSnap.framesUsed < 40, `Skip shortened wait (${skipSnap.framesUsed} frames)`);
    t.expect(skipSnap.results.some((r) => r.estimated && !r.clean), 'Unresolved straggler remains marked estimated');
    const vm = skipSnap.results.find((r) => r.team === 'velvet-mob');
    t.expect(vm && !vm.estimated && vm.clean, 'Circling rival recovered and earned Clean on Skip too');

    // --- Tiebreaker Standings check (ENGINEERING.md tickets.png: 18 pts tied, 5 vs 3 tickets -> Tie, not -0) ---
    await t.page.evaluate(() => {
      const a = window.TR_APP.App;
      const rows = [
        { team: 'velvet-mob', points: 18, clean: 2, human: false, bribes: 5 },
        { team: 'engine-six', points: 18, clean: 2, human: true, bribes: 3 },
        { team: 'trail-shredders', points: 12, clean: 1, human: false, bribes: 2 },
        { team: 'lather-linen', points: 10, clean: 1, human: false, bribes: 1 },
      ];
      a.screens.show('standings', { rows, round: 2, rounds: 4, cupName: 'Bathhouse Cup', final: false, unsaved: false });
    });
    await t.waitFrames(3);
    const tieText = await t.page.locator('.panel.standings').innerText();
    await t.shot('gp-tiebreaker-standings');
    t.expect(!/[−-]0\b/.test(tieText), 'Gap column never prints -0 on a points tie: ' + tieText);
    t.expect(/\bTie\b/.test(tieText), 'Gap column prints Tie on equal points');
    t.expect(/Tied on points\..*Velvet Mob.*on tickets/i.test(tieText), 'Explains who leads on tickets: ' + tieText);
    t.expect(/Finish ahead or win the ticket tie/i.test(tieText), 'Gives actionable tiebreaker advice');
    await t.checkLayout({ allowScrollY: true });
  },
}];
