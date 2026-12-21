// W1-S5-10 (w1s1-space-jets, tr_audio_spent_jet, tub-pose-jet-end, tr_motion_jet_remainder, fx-retrieve-then-jet,
// sonic-burst-remaining, motion-remaining-thrust, inventory-versus-duration, s4-silent-three, rally-jet-tail):
// Full desktop & mobile verification of recovery -> Triple Jet rapid/spaced uses -> pause -> pickup -> expiry -> Hose cancellation -> layout bounds -> audio cues.
const opts = { seed: 42, mode: 'quick', count: 8, laps: 1, track: 'bathhouse-row', classId: 'soak', team: 'engine-six', paused: true };

async function start(t, extraSettings = {}) {
  await t.waitIdle(12000);
  await t.game('setState', { settings: { sound: false, reducedMotion: true, seenIntro: true, lefty: false, hudScale: 1, ...extraSettings } });
  await t.game('newGame', opts);
  await t.game('act', 'skipCountdown');
  await t.page.evaluate(() => {
    TR_APP.App.race.time = 10;
    document.getElementById('hud').style.filter = 'grayscale(1)';
  });
}

async function readHud(t) {
  return t.page.evaluate(() => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player], h = a.hud;
    const eff = h.el.effects;
    const box = (el) => {
      if (!el || el.hidden || getComputedStyle(el).display === 'none' || getComputedStyle(el).visibility === 'hidden') return null;
      const b = el.getBoundingClientRect();
      return b.width > 0 && b.height > 0 ? { x: +b.left.toFixed(1), y: +b.top.toFixed(1), r: +b.right.toFixed(1), b: +b.bottom.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) } : null;
    };
    return {
      held: k.held,
      heldN: k.heldN,
      boostT: +k.boostT.toFixed(3),
      boostKind: k.boostKind,
      hoseT: +k.hoseT.toFixed(3),
      state: k.state,
      mat: k.items.mat,
      itemKey: h.last.item,
      itemName: h.el.iname.textContent,
      effectsText: eff.textContent,
      effectsHidden: eff.hidden,
      thrust: eff.dataset.thrust || '',
      refresh: +(eff.dataset.refresh || 0),
      thrustVar: parseFloat(eff.style.getPropertyValue('--thrust') || '0'),
      itemStatus: h.el.itemStatus.textContent,
      call: h.el.call.textContent,
      cssAnims: document.getAnimations().length,
      cues: a.audioState().cues.slice(-6),
      cueN: a.audioState().cueN,
      boxes: {
        effects: box(eff),
        item: box(h.el.item),
        pips: box(h.el.pips),
        pause: box(document.getElementById('t-pause')),
        map: box(h.el.map),
      },
      vh: window.innerHeight,
      vw: window.innerWidth,
    };
  });
}

function overlaps(a, b) {
  if (!a || !b) return false;
  return a.x < b.r && a.r > b.x && a.y < b.b && a.b > b.y;
}

export const tests = [{
  name: 'W1-S5-10 recovery -> Triple Jet rapid/spaced, pause, new pickup, Hose cancel, and 320px/desktop bounds',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    const mobile = t.viewport.width < 600;
    if (mobile) await t.page.setViewportSize({ width: 320, height: 568 });
    await start(t);

    // 1. Force 4-gal mat loss, step 7 ticks, then 106 ticks -> automatic retrieval notice clears on return
    await t.page.evaluate(() => {
      const a = TR_APP.App, r = a.race, k = r.karts[r.player];
      // Deterministically make mat the only dropped item via rng or direct state check
      k.hitImmune = 0; k.shield = 0; k.bubbleT = 0;
    });
    await t.game('act', 'hit', 4);
    await t.game('step', 7); await t.waitFrames(2);
    const duringCircle = await readHud(t);
    t.equal(duringCircle.state, 'circle', 'in fumble circle at tick 7');
    t.expect(/Auto circle · retrieving/i.test(duringCircle.call), 'automatic retrieval notice shown: ' + duringCircle.call);

    await t.game('step', 106); await t.waitFrames(2);
    const afterReturn = await readHud(t);
    t.equal(afterReturn.state, 'run', 'returned to run after 106 ticks');
    t.equal(afterReturn.call, '', 'automatic retrieval notice cleared on restoration');

    // 2. Equip Triple Thermal Jet and spend 3 charges 3 ticks apart
    await t.game('setState', { kart: { held: 'jet3' } });
    await t.waitFrames(2);
    const beforeJet = await readHud(t);
    t.equal(beforeJet.itemKey, 'jet3:3', 'starts with 3 charges');

    const taps = [];
    for (let i = 0; i < 3; i++) {
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, item: true });
      await t.game('step', 1);
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, item: false });
      await t.waitFrames(2);
      const snap = await readHud(t);
      taps.push(snap);
      if (i < 2) await t.game('step', 2); // 3 ticks apart
    }
    t.log('rapid taps', JSON.stringify(taps.map((s) => ({ heldN: s.heldN, itemKey: s.itemKey, boostT: s.boostT, eff: s.effectsText, thrust: s.thrust, refresh: s.refresh, thrustVar: s.thrustVar, cssAnims: s.cssAnims }))));
    t.equal(taps.map((s) => s.heldN), [2, 1, 0], 'charges step 2 -> 1 -> 0');
    t.equal(taps.map((s) => s.itemKey), ['jet3:2', 'jet3:1', ':0'], 'item slot counts down to empty');
    t.equal(taps.map((s) => s.refresh), [1, 2, 3], 'each accepted press increments refresh notch');
    for (const s of taps) {
      t.expect(s.boostT > 1.45 && s.boostT <= 1.5, 'each press refreshes to 1.5 s without stacking: ' + s.boostT);
      t.equal(s.thrust, 'jet', 'steady thrust attribute active');
      t.expect(s.thrustVar > 0.95, 'steady thrust bar near full on refresh: ' + s.thrustVar);
      t.expect(/Jet 1\.5s/.test(s.effectsText), 'numeric duration shown: ' + s.effectsText);
      t.equal(s.cssAnims, 0, 'zero CSS animations in Reduced Motion');
      t.equal(s.call, '', 'no stale loss instruction');
      t.equal(s.cueN, 0, 'zero audio cues when muted');
    }
    await t.shot('w2-b01-jet-spent-empty-slot');

    // Verify bounds at 320px portrait (both standard and lefty, both HUD scales) and desktop
    const checkBounds = (snap, label) => {
      const b = snap.boxes;
      t.expect(!!b.effects, `${label}: effects box visible`);
      t.equal(overlaps(b.effects, b.item), false, `${label}: effects clear of item`);
      t.equal(overlaps(b.effects, b.pips), false, `${label}: effects clear of pips`);
      t.equal(overlaps(b.effects, b.pause), false, `${label}: effects clear of pause`);
      t.equal(overlaps(b.effects, b.map), false, `${label}: effects clear of map`);
      if (snap.vw < 600) {
        // Portrait 28%-68% road sightline corridor must remain clear of effects tile
        const rTop = snap.vh * 0.28, rBot = snap.vh * 0.68;
        t.expect(b.effects.b <= rTop + 1 || b.effects.y >= rBot - 1, `${label}: effects outside 28-68% road corridor (${b.effects.y}..${b.effects.b} vs ${rTop.toFixed(0)}..${rBot.toFixed(0)})`);
      }
    };
    checkBounds(taps[2], mobile ? 'portrait-320-std' : 'desktop-std');

    if (mobile) {
      // Also check lefty + HUD Large + 430px portrait
      await t.page.evaluate(() => {
        document.body.classList.add('lefty');
        document.documentElement.style.setProperty('--hud-user', '1.15');
      });
      await t.waitFrames(2);
      checkBounds(await readHud(t), 'portrait-320-lefty-large');
      await t.page.setViewportSize({ width: 430, height: 932 });
      await t.waitFrames(2);
      checkBounds(await readHud(t), 'portrait-430-lefty-large');
      await t.page.evaluate(() => {
        document.body.classList.remove('lefty');
        document.documentElement.style.setProperty('--hud-user', '1');
      });
      await t.page.setViewportSize({ width: 320, height: 568 });
    }

    // 3. Pause freezes remaining boost & HUD; Resume continues; picking up another item preserves Jet duration; expiry clears it
    const prePause = await readHud(t);
    await t.game('scene', 'pause');
    await t.waitFrames(4);
    const pausedSnap = await readHud(t);
    t.equal(pausedSnap.boostT, prePause.boostT, 'Pause freezes boostT');
    t.equal(pausedSnap.effectsText, prePause.effectsText, 'Pause freezes effects label');
    await t.game('resume');
    await t.game('pause'); // back to testPaused

    await t.game('step', 30); // ~0.5 s elapsed -> ~1.0 s left
    await t.game('setState', { kart: { held: 'duck' } }); // pick up another item while Jet is still running
    await t.waitFrames(2);
    const withDuck = await readHud(t);
    t.equal(withDuck.held, 'duck', 'new item picked up');
    t.expect(withDuck.boostT > 0.8 && withDuck.boostT < 1.1, 'Jet still running after pickup: ' + withDuck.boostT);
    t.expect(/Jet/.test(withDuck.effectsText) && withDuck.thrust === 'jet', 'Jet duration persists through another pickup: ' + withDuck.effectsText);
    t.expect(withDuck.thrustVar > 0.5 && withDuck.thrustVar < 0.75, 'thrust bar reflects remaining fraction: ' + withDuck.thrustVar);

    await t.game('step', 70); // expire Jet
    await t.waitFrames(2);
    const expired = await readHud(t);
    t.equal(expired.boostT, 0, 'Jet expired');
    t.equal(expired.thrust, '', 'thrust attribute cleared on expiry');
    t.equal(expired.effectsText, '', 'effects cleared on expiry');

    // 4. Fire Hose active -> accepted hit cancels Hose immediately; fresh legal Jet during circle works
    await t.game('setState', { kart: { held: 'hose' } });
    await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, item: true });
    await t.game('step', 1);
    await t.game('act', 'input', null);
    await t.waitFrames(2);
    const hoseOn = await readHud(t);
    t.expect(hoseOn.hoseT > 3.5 && /Hose/.test(hoseOn.effectsText) && hoseOn.thrust === 'hose', 'Hose active on HUD: ' + hoseOn.effectsText);

    await t.page.evaluate(() => { const k = TR_APP.App.race.karts[TR_APP.App.race.player]; k.hitImmune = 0; k.shield = 0; k.bubbleT = 0; });
    await t.game('act', 'hit', 4);
    await t.waitFrames(2);
    const hoseCanceled = await readHud(t);
    t.equal(hoseCanceled.hoseT, 0, 'accepted hit cancels Hose immediately');
    t.equal(hoseCanceled.thrust, '', 'Hose indicator cleared on accepted hit');
    t.expect(!/Hose/.test(hoseCanceled.effectsText), 'no Hose label after hit: ' + hoseCanceled.effectsText);

    // Fresh Jet during circle
    await t.game('setState', { kart: { held: 'jet3' } });
    await t.game('act', 'input', { steer: 0, push: 0, brake: false, hop: false, item: true });
    await t.game('step', 1);
    await t.game('act', 'input', null);
    await t.waitFrames(2);
    const circleJet = await readHud(t);
    t.equal(circleJet.state, 'circle', 'still in circle');
    t.expect(circleJet.boostT > 1.45 && /Jet/.test(circleJet.effectsText), 'fresh legal Jet works during circle: ' + circleJet.effectsText);
  },
}, {
  name: 'W1-S5-10 tr_audio_spent_jet & sonic-burst-remaining: sound-on logs exactly one steam cue per accepted Jet press',
  viewports: ['desktop'],
  async run(t) {
    await start(t, { sound: true, reducedMotion: true });
    // Unlock audio via keyboard gesture and ensure sound is on
    await t.page.keyboard.press('Shift');
    await t.page.waitForFunction(() => window.__game.getState().audio.ctx === 'running', null, { timeout: 5000 });
    await t.game('setState', { kart: { held: 'jet3' } });
    await t.waitFrames(2);
    const beforeN = (await readHud(t)).cueN;
    for (let i = 0; i < 3; i++) {
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, item: true });
      await t.game('step', 1);
      await t.game('act', 'input', null);
      if (i < 2) await t.game('step', 2);
    }
    const after = await readHud(t);
    const steamCount = after.cues.slice(-(after.cueN - beforeN)).filter((c) => c === 'steam').length;
    t.log('sound-on Jet cues', JSON.stringify({ delta: after.cueN - beforeN, steamCount, cues: after.cues }));
    t.equal(steamCount, 3, 'exactly one steam use cue per accepted Jet press');
  },
}];
