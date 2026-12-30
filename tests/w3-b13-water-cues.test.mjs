// W3-B13 (W4-S4-04): Raw 10-gallon qualifying risk edge (`dip`), chatter suppression independent of live LOW hatch,
// distinct 5-gal (`low`) and empty (`dry`), single paying passage confirmation (`fill`) for refill/ford/moving fountain,
// zero confirmation on full tub / off-lane / passive crowd, coincident priority, Water Fight OUT parity (no Clean dip),
// muted parity with visual captures, and shipped cue peak bounds.
import fs from 'node:fs';
import path from 'node:path';

const EVIDENCE_DIR = process.env.W3_B13_SHOTS || '';
const render = (t, name, secs, wav, args, vol) => t.page.evaluate(
  ([n, s, w, a, v]) => window.__game.audioRender(n, s, w, a, v),
  [name, secs, !!wav, args || [], vol],
);

async function unlockAudio(t) {
  await t.waitIdle(15000);
  if (t.viewport === 'mobile') await t.page.locator('[data-act="gp"]').tap();
  else await t.page.mouse.click(200, 200);
  await t.page.waitForFunction(() => window.__game.getState().audio.started && window.__game.getState().audio.ctx === 'running', null, { timeout: 5000 });
  if (t.viewport === 'mobile') {
    await t.game('scene', 'title');
    await t.waitFrames(2);
  }
}

async function saveShot(t, name) {
  if (!EVIDENCE_DIR) return;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await t.page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}-${t.viewport}.png`) });
}

export const tests = [
  {
    name: 'W3-B13 W4-S4-04: raw 10-gal dip, chatter gate vs live LOW hatch, paying refill/crowd/full/ford/arena, coincident priority & muted parity',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await unlockAudio(t);
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', laps: 3, seed: 42, paused: true });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(2);

      // Helper: inspect HUD water readout, aria-label, refill dataset, and cue deltas after a single fixed-tilt step
      const stepWaterAt = async (gal, s = 400, d = 0, vf = 0) => {
        const res = await t.page.evaluate(({ gal, s, d, vf }) => {
          const A = TR_APP.App, r = A.race, me = r.karts[r.player];
          for (const k of r.karts) if (k !== me) { k.x += 220; k.z += 220; k.vf = 0; }
          __game.act('teleport', s, d);
          me.state = 'run'; me.vf = vf; me.vl = 0;
          me.water.tf = 0; me.water.tr = 0; me.water.vf = 0; me.water.vr = 0;
          me.water.gal = gal;
          const before = __game.getState().audio.cueN;
          __game.step(1);
          const st = __game.getState().audio;
          const added = st.cueN - before;
          return {
            gal: +me.water.gal.toFixed(3),
            gain: { ...me.water.gain },
            delta: added,
            cues: added > 0 ? st.cues.slice(-added) : [],
          };
        }, { gal, s, d, vf });
        await t.waitFrames(2);
        const ui = await t.page.evaluate(() => ({
          amount: document.querySelector('.hud-volume b')?.textContent || '',
          aria: document.querySelector('.hud-water')?.getAttribute('aria-label') || '',
          refill: document.querySelector('.hud-volume')?.dataset?.refill || '0',
          status: document.querySelector('#water-status')?.textContent || '',
        }));
        return { ...res, ui };
      };

      // 1. Raw boundary 10.01 -> 10.00 -> 9.99 at fixed tilt (s = 400 clear road, zero crowd/refill)
      const g1001 = await stepWaterAt(10.01, 400, 0);
      t.equal(g1001.cues.filter((c) => c === 'dip').length, 0, '10.01 gal fires zero dip');
      t.expect(!g1001.ui.amount.includes('LOW'), `10.01 gal is not LOW (${g1001.ui.amount})`);

      const g1000 = await stepWaterAt(10.00, 400, 0);
      t.equal(g1000.cues.filter((c) => c === 'dip').length, 0, '10.00 gal qualifies cleanly with zero dip');
      t.expect(!g1000.ui.amount.includes('LOW'), `10.00 gal is not LOW (${g1000.ui.amount})`);

      const g999 = await stepWaterAt(9.99, 400, 0);
      t.equal(g999.cues.filter((c) => c === 'dip').length, 1, `9.99 gal fires exactly one dip cue (${JSON.stringify(g999.cues)})`);
      t.expect(g999.ui.amount.includes('LOW') && g999.ui.amount.includes('<10'), `9.99 gal immediately shows LOW <10 (${g999.ui.amount})`);
      t.equal(g999.ui.aria, 'LOW <10 GAL', '9.99 gal updates aria-label at fixed tilt');
      await saveShot(t, 'w4-s4-04-below10');

      // 2. Rapid threshold chatter (< 1.2 s) stays quiet in audio while HUD LOW hatch tracks live!
      const bounceUp = await stepWaterAt(10.05, 400, 0);
      t.expect(!bounceUp.ui.amount.includes('LOW'), `bouncing to 10.05 immediately clears LOW hatch (${bounceUp.ui.amount})`);
      const bounceDown = await stepWaterAt(9.98, 400, 0);
      t.equal(bounceDown.cues.filter((c) => c === 'dip').length, 0, 'rapid bounce below 10 within 1.2 s suppresses dip chatter');
      t.expect(bounceDown.ui.amount.includes('LOW'), `HUD LOW hatch still tracks live during audio cooldown (${bounceDown.ui.amount})`);

      // Advance > 1.2 s, bounce above 10 then drop below 10 again -> fires dip once more
      await t.page.evaluate(() => { TR_APP.App.race.time += 1.5; });
      await stepWaterAt(10.05, 400, 0);
      const redip = await stepWaterAt(9.97, 400, 0);
      t.equal(redip.cues.filter((c) => c === 'dip').length, 1, 'after 1.2 s cooldown, crossing below 10 fires dip once again');

      // 3. Separate 5-gal (`low`) and empty (`dry`) cues, plus coincident priority (10.05 -> 4.9 emits ONLY `low`, not both)
      await t.page.evaluate(() => { TR_APP.App.race.time += 1.5; });
      await stepWaterAt(10.05, 400, 0);
      const coinc = await stepWaterAt(4.9, 400, 0);
      t.equal(coinc.cues.filter((c) => c === 'low').length, 1, `10.05 -> 4.9 prioritizes low (${JSON.stringify(coinc.cues)})`);
      t.equal(coinc.cues.filter((c) => c === 'dip').length, 0, 'coincident drop across 10 and 5 does not stack dip with low');

      const dryStep = await stepWaterAt(0.0, 400, 0);
      t.equal(dryStep.cues.filter((c) => c === 'dry').length, 1, `0 gal fires dry (${JSON.stringify(dryStep.cues)})`);

      // 4. Paying refill lane (Bathhouse Row s=521..547, d=-7..-1):
      //    partial tub confirms ONCE across passage, full tub / off-lane / passive crowd confirm ZERO times!
      const refillPass = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        __game.act('teleport', 400, 0); __game.step(1); // ensure outside zone
        __game.act('teleport', 525, -4);
        me.state = 'run'; me.vf = 6; me.water.gal = 20; me.water.refillFx = 0;
        const before = __game.getState().audio.cueN;
        for (let i = 0; i < 12; i++) __game.step(1);
        const st = __game.getState().audio;
        const added = st.cueN - before;
        return { cues: added > 0 ? st.cues.slice(-added) : [], gal: me.water.gal, refillFx: me.water.refillFx };
      });
      await t.waitFrames(2);
      const refillUi = await t.page.evaluate(() => ({
        refill: document.querySelector('.hud-volume')?.dataset?.refill || '0',
      }));
      t.equal(refillPass.cues.filter((c) => c === 'fill').length, 1, `paying refill passage plays fill exactly once (${JSON.stringify(refillPass.cues)})`);
      t.expect(refillPass.gal > 20.5, `paying refill added water (${refillPass.gal})`);
      t.equal(refillUi.refill, '1', 'paying refill shows +WATER visual indicator');
      await saveShot(t, 'w4-s4-04-refill');

      // Full tub in refill lane -> ZERO fill cue (hold neutral input so mobile Auto-push doesn't accelerate & slosh out water)
      const fullPass = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        __game.act('teleport', 400, 0); __game.act('input', { push: 0, steer: 0 }); __game.step(1);
        __game.act('teleport', 525, -4);
        me.state = 'run'; me.vf = 2; me.vl = 0; me.water.tf = me.water.tr = me.water.vf = me.water.vr = 0;
        me.water.gal = me.water.cap; me.water.refillFx = 0;
        const before = __game.getState().audio.cueN;
        for (let i = 0; i < 8; i++) __game.step(1);
        __game.act('input', null);
        const st = __game.getState().audio;
        return { cues: st.cueN > before ? st.cues.slice(-(st.cueN - before)) : [], refillFx: me.water.refillFx };
      });
      t.equal(fullPass.cues.filter((c) => c === 'fill').length, 0, 'full tub crossing refill lane plays zero fill cue');
      t.equal(fullPass.refillFx, 0, 'full tub crossing refill lane leaves refillFx at 0');

      // Outside lane (d = +4) -> ZERO fill cue; passive crowd (s = 100, d = 0) -> ZERO fill cue
      const offAndCrowd = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        __game.act('input', { push: 0, steer: 0 });
        __game.act('teleport', 525, 4);
        me.state = 'run'; me.vf = 4; me.water.gal = 20; me.water.refillFx = 0;
        const b1 = __game.getState().audio.cueN;
        for (let i = 0; i < 6; i++) __game.step(1);
        const offCues = __game.getState().audio.cueN - b1;
        __game.act('teleport', 100, 0);
        me.state = 'run'; me.vf = 4; me.water.gal = 20; me.water.refillFx = 0;
        const g0 = me.water.gal;
        const b2 = __game.getState().audio.cueN;
        for (let i = 0; i < 12; i++) __game.step(1);
        __game.act('input', null);
        const crowdCues = __game.getState().audio.cueN - b2;
        return { offCues, crowdCues, crowdGained: me.water.gal - g0, crowdRefillFx: me.water.refillFx };
      });
      t.equal(offAndCrowd.offCues, 0, 'driving outside refill lane plays zero fill cue');
      t.equal(offAndCrowd.crowdCues, 0, 'passive crowd trickle plays zero fill cue');
      t.expect(offAndCrowd.crowdGained > 0.01, `passive crowd still adds trickle water (${offAndCrowd.crowdGained})`);
      t.equal(offAndCrowd.crowdRefillFx, 0, 'passive crowd leaves refillFx at 0');

      // 5. Muted parity: crossing below 10 and paying refill show exact same HUD LOW hatch and +WATER badge with zero cues
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.page.evaluate(() => { TR_APP.App.screens.hide(); });
      await t.page.evaluate(() => { TR_APP.App.race.time += 2.0; });
      await stepWaterAt(10.05, 400, 0);
      const mutedLow = await stepWaterAt(9.99, 400, 0);
      t.equal(mutedLow.delta, 0, 'Sound off fires zero dip cue at 9.99');
      t.expect(mutedLow.ui.amount.includes('LOW') && mutedLow.ui.amount.includes('<10'), `Muted 9.99 still shows LOW <10 (${mutedLow.ui.amount})`);
      await saveShot(t, 'w4-s4-04-muted-low');

      const mutedFill = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        __game.act('teleport', 400, 0); __game.step(1);
        __game.act('teleport', 525, -4);
        me.state = 'run'; me.vf = 6; me.water.gal = 20; me.water.refillFx = 0;
        const b = __game.getState().audio.cueN;
        for (let i = 0; i < 6; i++) __game.step(1);
        return { delta: __game.getState().audio.cueN - b, gal: me.water.gal };
      });
      await t.waitFrames(2);
      const mutedRefillUi = await t.page.evaluate(() => document.querySelector('.hud-volume')?.dataset?.refill || '0');
      t.equal(mutedFill.delta, 0, 'Sound off fires zero fill cue');
      t.equal(mutedRefillUi, '1', 'Muted paying refill still shows +WATER badge');
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'true' });

      // 6. Water Fight (hill-wheatley): NO Clean 10-gal dip warning, moving fountain plays `fill`, OUT threshold intact
      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', seed: 42, paused: true });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(2);
      const arenaRes = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        for (const k of r.karts) if (k !== me) { k.x += 220; k.z += 220; k.vf = 0; }
        __game.act('teleport', 42, 0);
        me.state = 'run'; me.vf = 0; me.water.gal = 10.05;
        __game.act('input', { push: 0, steer: 0 });
        __game.step(1);
        me.water.gal = 9.95;
        const bDip = __game.getState().audio.cueN;
        __game.step(1);
        __game.act('input', null);
        const dipAdded = __game.getState().audio.cueN - bDip;
        const dipCues = dipAdded > 0 ? __game.getState().audio.cues.slice(-dipAdded) : [];
        // Moving fountain pass (s=10..30, d=-13..-9)
        __game.act('teleport', 12, -11);
        me.state = 'run'; me.vf = 9; me.water.gal = 15; me.jug = null;
        const bJug = __game.getState().audio.cueN;
        for (let i = 0; i < 40; i++) {
          me.vf = 9;
          __game.act('input', { push: 1, steer: 0 });
          __game.step(1);
          __game.act('input', null);
        }
        const jugAdded = __game.getState().audio.cueN - bJug;
        const jugCues = jugAdded > 0 ? __game.getState().audio.cues.slice(-jugAdded) : [];
        return { dipCues, jugCues, galAfterJug: me.water.gal };
      });
      await t.waitFrames(2);
      const arenaAmt = await t.page.evaluate(() => document.querySelector('.hud-volume b')?.textContent || '');
      t.equal(arenaRes.dipCues.filter((c) => c === 'dip').length, 0, `Water Fight never plays Clean dip at 9.95 gal (${JSON.stringify(arenaRes.dipCues)})`);
      t.equal(arenaRes.jugCues.filter((c) => c === 'fill').length, 1, `Water Fight moving fountain plays fill once (${JSON.stringify(arenaRes.jugCues)})`);
      t.expect(arenaRes.galAfterJug > 17.0, `Water Fight moving fountain added water (${arenaRes.galAfterJug})`);
      t.expect(!arenaAmt.includes('LOW'), `Water Fight above 1.5 gal is not LOW (${arenaAmt})`);
    },
  },
  {
    name: 'W3-B13 W4-S4-04: dip and fill shipped peaks sit in [0.20, 0.45] and full-volume stays < 0.95',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(15000);
      for (const c of ['dip', 'fill', 'low', 'dry']) {
        const peaks = [];
        for (let i = 0; i < 6; i++) peaks.push((await render(t, 'cue:' + c, 1.5, false, [])).peak);
        t.expect(peaks.every((p) => p >= 0.20 && p <= 0.45), `${c} peaks [${peaks.join(', ')}] in [0.20, 0.45]`);
        const loud = await render(t, 'cue:' + c, 1.5, false, [], 1);
        t.expect(loud.peak < 0.95, `${c} full-volume peak ${loud.peak} < 0.95`);
      }
      const mix = await render(t, 'mix:rag', 6, false, [1, [['dip', 2.05], ['fill', 2.35], ['low', 2.55], ['dry', 2.75]]], 1);
      t.expect(mix.peak < 0.95, `full-volume stacked water cues mix peaks ${mix.peak} < 0.95`);
    },
  },
];
