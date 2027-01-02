// W4-B08 (W6-S1-03 / podium-keeps-crossing-load): Live desktop + mobile verification
// that each podium crew retains its frozen crossing water fill, actual division capacity,
// and accessory mask through ceremony motion, resize, cramped suppression, restore, and
// hostHold return; that Results reason/badge/table agree with the visible crew; and that
// nothing in finale.js writes back into the race.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_ROOT = process.env.W4_B08_SHOT_DIR || '';
const SAVE_KEY = 'hsg-tub-rally-v1';

async function saveShot(t, name) {
  await t.shot(name, { wait: false });
  if (!SHOT_ROOT) return;
  const dir = path.join(SHOT_ROOT, 'podium', t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function bootClean(t) {
  await t.waitIdle(12000);
  await t.page.evaluate((k) => localStorage.clear(), SAVE_KEY);
  await t.reload();
  await t.waitIdle(12000);
}

async function stageQualifiedPodium(t, { humanTeam, humanGal, humanMissing, rival3Team, rival3Gal, rival3Missing }) {
  const pool = ['engine-six', 'bubble-patrol', 'steam-rangers', 'lather-linen', 'velvet-mob', 'gator-gang', 'trail-shredders', 'out-of-towners'].filter((id) => id !== humanTeam);
  await t.game('newGame', {
    track: 'bathhouse-row',
    team: humanTeam,
    rivals: pool,
    classId: 'soak',
    mode: 'quick',
    laps: 1,
    seed: 42,
    paused: true,
  });
  return t.page.evaluate(async (cfg) => {
    const a = window.TR_APP.App, r = a.race, tr = a.track;
    r.phase = 'race';
    r.time = 58.0;
    const human = r.karts[r.player];
    const first = r.karts.find((k) => !k.human && k.team === 'engine-six') || r.karts.find((k) => !k.human);
    const third = r.karts.find((k) => !k.human && k !== first && k.team === cfg.rival3Team) || r.karts.find((k) => !k.human && k !== first);
    const linePos = tr.point(tr.length - 0.15, 0);
    const stageCross = (k, gal, missing) => {
      Object.assign(k, {
        x: linePos.x, y: linePos.y, z: linePos.z,
        s: tr.length - 0.15, lap: 1, lapMax: 1, cpNext: tr.cps.length, vf: 18,
      });
      k.water.gal = gal; k.water.tf = 0; k.water.tr = 0;
      for (const id of ['towel', 'mat', 'soap', 'loofah']) k.items[id] = id !== missing;
    };
    // Cross in order 1st -> 2nd -> 3rd on real sim ticks so finishLoad freezes each line crossing
    stageCross(first, Math.min(first.water.cap - 4, 36.2), null);
    window.__game.step(2);
    stageCross(human, cfg.humanGal, cfg.humanMissing || null);
    window.__game.step(2);
    stageCross(third, cfg.rival3Gal, cfg.rival3Missing || null);
    window.__game.step(2);
    // Mark remaining rivals finished slightly later so finishRace settles cleanly
    let ft = r.time + 1.5;
    for (const o of r.karts) {
      if (o.finished) continue;
      o.finished = true; o.finishT = ft; ft += 0.35; r.finishOrder.push(o.id);
    }
    window.__game.step(3);
    await a.settling;
    // Mutate live race.karts AFTER crossing/settlement to prove podium reads frozen results, never live karts
    const snapBeforeMutate = JSON.stringify(r.results);
    human.water.gal = human.water.cap;
    human.items.mat = true;
    third.items.mat = true;
    third.water.gal = third.water.cap;
    const snapAfterMutate = JSON.stringify({
      results: r.results,
      karts: r.karts.map((k) => ({ id: k.id, team: k.team, gal: k.water.gal, cap: k.water.cap, items: { ...k.items } })),
    });
    a.testPaused = false;
    a.reducedMotion = true;
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    return {
      screen: document.body.dataset.screen || null,
      top3: r.results.slice(0, 3).map((x) => ({
        place: x.place, team: x.team, human: x.human,
        rawGal: x.rawGal, gal: x.gal, cap: x.cap, clean: x.clean, dry: x.dry, lost: x.lost, gear: x.gear,
      })),
      snapBeforeMutate,
      snapAfterMutate,
    };
  }, { humanGal, humanMissing, rival3Team, rival3Gal, rival3Missing });
}

async function inspectPodiumLoads(page) {
  return page.evaluate(() => {
    const a = window.TR_APP.App, g = a.renderer.scene.children.find((o) => o.name === 'podium');
    const st = window.TR_FINALE.state().podium;
    if (!g || !st) return null;
    const casters = g.children.filter((o) => o.isMesh && o.userData.caster === true);
    const cargoState = (geo) => {
      const pos = geo.attributes.position.array;
      const out = { 0: true, 1: true, 2: true, 3: true };
      for (const n of (geo.userData.cargo || [])) {
        let any = false;
        for (let i = n.start; i < n.start + n.count; i++) if (pos[i] !== 0) { any = true; break; }
        if (!any) out[n.slot] = false;
      }
      return out;
    };
    const slots = st.slots.map((sl, i) => {
      const tub = casters[i];
      const waterMesh = tub.children[0];
      const e = tub.material.uniforms.uParts.value[23].elements;
      return {
        place: sl.place,
        team: sl.team,
        gal: sl.gal,
        cap: sl.cap,
        fill: sl.fill,
        gearMask: sl.gearMask,
        cargoMask: sl.cargoMask,
        items: sl.items,
        waterVisible: !!waterMesh?.visible,
        waterY: e[13],
        waterSx: Math.hypot(e[0], e[1], e[2]),
        waterSz: Math.hypot(e[8], e[9], e[10]),
        nearCargo: cargoState(tub.geometry),
        depthCargo: cargoState(tub.userData.depthGeo),
      };
    });
    const rows = [...document.querySelectorAll('.panel.results .rtable tbody tr')].slice(0, 3).map((tr) => ({
      text: tr.textContent.replace(/\s+/g, ' ').trim(),
      hasCleanBadge: !!tr.querySelector('.clean'),
      isMe: tr.classList.contains('me'),
    }));
    const cleanNote = document.querySelector('.panel.results .clean-note')?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const snapNow = JSON.stringify({
      results: a.race.results,
      karts: a.race.karts.map((k) => ({ id: k.id, team: k.team, gal: k.water.gal, cap: k.water.cap, items: { ...k.items } })),
    });
    return { shown: st.shown, suppressed: st.suppressed, slots, rows, cleanNote, snapNow };
  });
}

export const tests = [
  {
    name: 'w4-b08 W6-S1-03 (podium-keeps-crossing-load): podium retains low-water fill, team cap, and missing gear mask across resize, suppression/restore, and hostHold with Results agreement and zero write-back',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const page = t.page;
      const origSize = page.viewportSize();
      await bootClean(t);

      // Scenario A: 1st clean (engine-six 42 cap), 2nd low-water human (bubble-patrol 5/34 gal), 3rd missing bath mat (steam-rangers 28.4/38 gal)
      const staged = await stageQualifiedPodium(t, {
        humanTeam: 'bubble-patrol',
        humanGal: 5.0,
        humanMissing: null,
        rival3Team: 'steam-rangers',
        rival3Gal: 28.4,
        rival3Missing: 'mat',
      });
      t.equal(staged.screen, 'results', 'Results panel opens after qualified finish');
      t.equal(staged.top3[0].clean, true, '1st place row is Clean');
      t.equal(staged.top3[1].human, true, '2nd place row is human bubble-patrol');
      t.equal(staged.top3[1].cap, 34, '2nd place row freezes Modified 34 gal capacity');
      t.equal(staged.top3[1].dry, true, '2nd place row flags dry (<10 gal)');
      t.equal(staged.top3[2].lost.includes('mat'), true, '3rd place row freezes lost bath mat');

      const m = await inspectPodiumLoads(page);
      t.expect(m && m.shown, 'podium visible');
      t.equal(m.slots[0].cap, 42, '1st podium slot uses 42 gal cap');
      t.equal(m.slots[1].cap, 34, '2nd podium slot uses 34 gal cap');
      t.equal(m.slots[2].cap, 38, '3rd podium slot uses 38 gal cap');
      t.expect(Math.abs(m.slots[1].gal - staged.top3[1].rawGal) < 0.01, `2nd podium retains ~5 gal (${m.slots[1].gal.toFixed(2)}) despite post-line kart refill`);
      t.expect(m.slots[1].fill < 0.2, `2nd podium fill ratio low (${m.slots[1].fill.toFixed(3)})`);
      t.expect(m.slots[0].waterY - m.slots[1].waterY > 0.22, `1st water (${m.slots[0].waterY.toFixed(3)}) visibly >22cm higher than 5-gal 2nd (${m.slots[1].waterY.toFixed(3)})`);
      t.expect(m.slots[2].waterY - m.slots[1].waterY > 0.18, `3rd water (${m.slots[2].waterY.toFixed(3)}) visibly >18cm higher than 5-gal 2nd (${m.slots[1].waterY.toFixed(3)})`);

      // Missing bath mat on 3rd place collapsed in BOTH near color & far/depth shadow geometry
      t.equal(m.slots[2].gearMask, 13, '3rd slot gearMask reflects missing mat (0b1101)');
      t.equal(m.slots[2].cargoMask, 2, '3rd slot cargoMask hides mat (bit 1)');
      t.equal(m.slots[2].nearCargo[1], false, '3rd near geometry collapses missing bath mat');
      t.equal(m.slots[2].depthCargo[1], false, '3rd depth/shadow geometry collapses missing bath mat');
      t.equal(m.slots[2].nearCargo[0] && m.slots[2].nearCargo[2] && m.slots[2].nearCargo[3], true, '3rd keeps towel, soap, and loofah');
      t.equal(m.slots[0].cargoMask, 0, '1st keeps all 4 articles');
      t.equal(m.slots[1].cargoMask, 0, '2nd keeps all 4 articles');

      // Results table badges and clean-note agree with visible podium crews
      t.equal(m.rows[0].hasCleanBadge, true, '1st row carries CLEAN badge');
      t.equal(m.rows[1].hasCleanBadge, false, '2nd low-water row has no CLEAN badge');
      t.equal(m.rows[2].hasCleanBadge, false, '3rd missing-gear row has no CLEAN badge');
      t.expect(m.cleanNote.includes('No Clean Finish') && m.cleanNote.includes('under the 10 needed'), `Results reason explains low water: ${m.cleanNote}`);

      // Capture ordinary ceremony camera frame
      await saveShot(t, 'podium-ordinary');

      // Capture elevated/side close-up frame to visually verify 5-gal low bowl water & missing bath mat
      await page.evaluate(async (isMobile) => {
        const a = window.TR_APP.App, cam = a.renderer.camera, tr = a.track;
        const s0 = Math.min(tr.length - 40, 16), c = tr.at(s0), fwd = Math.atan2(c.tx, c.tz);
        const sf = Math.sin(fwd), cf = Math.cos(fwd), dMul = isMobile ? 1.65 : 1;
        const ctr = tr.point(s0, 0), topY = window.TR_FINALE.state().podium.slots[1].topY;
        const panel = document.querySelector('.panel.results');
        if (panel) panel.style.visibility = 'hidden';
        cam.clearViewOffset();
        // Elevated front-three-quarter view looking directly down into all three bowls and across all attendants
        a.camOverride = {
          pos: [ctr.x + (sf * 5.8 + cf * 4.2) * dMul, topY + 4.3 * dMul, ctr.z + (cf * 5.8 - sf * 4.2) * dMul],
          target: [ctr.x, topY + 0.7, ctr.z],
        };
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      }, t.viewport === 'mobile');
      await saveShot(t, 'podium-closeup-side');
      await page.evaluate(async () => {
        const a = window.TR_APP.App;
        const panel = document.querySelector('.panel.results');
        if (panel) panel.style.visibility = '';
        a.camOverride = null;
        window.TR_FINALE.refitPodium(true);
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      });

      // Resize -> cramped suppression -> restore -> hostHold -> return
      await page.setViewportSize({ width: 320, height: 240 });
      await page.evaluate(async () => {
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      });
      const sup = await page.evaluate(() => window.TR_FINALE.state().podium);
      t.equal(sup.suppressed, true, 'cramped viewport suppresses podium cleanly');

      await page.setViewportSize(origSize);
      await page.evaluate(async () => {
        const a = window.TR_APP.App;
        window.TR_APP.setHostHold?.(true);
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        window.TR_APP.setHostHold?.(false);
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      });
      const afterReturn = await inspectPodiumLoads(page);
      t.equal(afterReturn.shown, true, 'podium restores after resize and hostHold return');
      t.expect(Math.abs(afterReturn.slots[1].gal - m.slots[1].gal) < 1e-6, '2nd crossing water survives resize & return');
      t.expect(Math.abs(afterReturn.slots[1].waterY - m.slots[1].waterY) < 0.01, '2nd bowl water height survives resize & return');
      t.equal(afterReturn.slots[2].nearCargo[1], false, '3rd missing bath mat survives resize & return');
      t.equal(afterReturn.slots[2].depthCargo[1], false, '3rd shadow mask survives resize & return');
      t.equal(afterReturn.snapNow, staged.snapAfterMutate, 'zero write-back into race.results or race.karts');

      // Scenario B: Human misses bath mat in 2nd place -> Results clean-note explains lost bath mat AND visible human podium crew drops bath mat
      const stagedB = await stageQualifiedPodium(t, {
        humanTeam: 'steam-rangers',
        humanGal: 26.0,
        humanMissing: 'mat',
        rival3Team: 'bubble-patrol',
        rival3Gal: 4.5,
        rival3Missing: null,
      });
      const mB = await inspectPodiumLoads(page);
      t.expect(mB && mB.shown, 'Scenario B podium shown');
      t.expect(mB.cleanNote.includes('lost the bath mat'), `Scenario B human reason names missing bath mat: ${mB.cleanNote}`);
      t.equal(mB.slots[1].nearCargo[1], false, 'Scenario B human 2nd podium crew hides missing bath mat');
      t.equal(mB.slots[2].cap, 34, 'Scenario B 3rd bubble-patrol uses 34 gal cap');
      t.expect(mB.slots[2].fill < 0.16, `Scenario B 3rd low water fill (${mB.slots[2].fill.toFixed(3)})`);
      t.equal(mB.snapNow, stagedB.snapAfterMutate, 'Scenario B zero race write-back');
      t.log('w4-b08-podium-load ' + JSON.stringify({
        viewport: t.viewport,
        slot1: { team: m.slots[0].team, gal: +m.slots[0].gal.toFixed(2), cap: m.slots[0].cap, waterY: +m.slots[0].waterY.toFixed(3) },
        slot2: { team: m.slots[1].team, gal: +m.slots[1].gal.toFixed(2), cap: m.slots[1].cap, waterY: +m.slots[1].waterY.toFixed(3) },
        slot3: { team: m.slots[2].team, gal: +m.slots[2].gal.toFixed(2), cap: m.slots[2].cap, waterY: +m.slots[2].waterY.toFixed(3), cargoMask: m.slots[2].cargoMask },
      }));
    },
  },
];
