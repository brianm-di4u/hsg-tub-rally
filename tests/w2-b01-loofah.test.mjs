// W1-S3-09 (loofah-count-exact, tub-shield-budget, loofah_shared_charges, s2-guard, s2-restore, rally-loofah):
// Verify 3D orbit, HUD item icon segments, badge, effects text, accessible item-status, and independent crew gear on desktop and mobile.
const opts = { seed: 42, mode: 'quick', count: 2, laps: 1, track: 'bathhouse-row', classId: 'soak', team: 'engine-six', paused: true };

async function start(t) {
  await t.waitIdle(12000);
  await t.game('setState', { settings: { sound: false, reducedMotion: true, seenIntro: true } });
  await t.game('newGame', opts);
  await t.game('act', 'skipCountdown');
  await t.page.evaluate(() => {
    TR_APP.App.race.time = 10;
    TR_APP.App.race.drivers = TR_APP.App.race.karts.map(() => null);
    document.getElementById('hud').style.filter = 'grayscale(1)';
  });
}

async function readLoofahState(t) {
  return t.page.evaluate(() => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player], h = a.hud;
    const g = h.el.icon.getContext('2d');
    const px = g.getImageData(0, 0, 48, 48).data;
    // Count warm tan pixels (#D9B77A -> r>180, g>150, b<150) inside upper icon region (excluding bottom-right badge)
    let tan = 0;
    for (let y = 0; y < 32; y++) for (let x = 0; x < 48; x++) {
      const i = (y * 48 + x) * 4;
      if (px[i + 3] > 200 && px[i] > 180 && px[i + 1] > 150 && px[i + 2] < 150) tan++;
    }
    const orbit = (a.fx.pool.loofah || []).filter((m) => m.visible && Math.hypot(m.position.x - k.x, m.position.z - k.z) < 2.0).length;
    const lostPips = [...document.querySelectorAll('.hud-pips .pip.lost')].length;
    return {
      held: k.held,
      heldN: k.heldN,
      shield: k.shield,
      orbit,
      effects: h.el.effects.textContent,
      status: h.el.itemStatus.textContent,
      itemKey: h.last.item,
      tan,
      lostPips,
      state: k.state,
      call: h.el.call.textContent,
      hitImmune: +k.hitImmune.toFixed(2),
    };
  });
}

export const tests = [{
  name: 'W1-S3-09 loofah-count-exact & rally-loofah: deploy -> block -> fling -> pause -> block -> unguarded hit on desktop and mobile',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await start(t);
    await t.game('setState', { kart: { held: 'loofah' } });
    await t.waitFrames(2);

    // 1. Deploy via Item input -> 3 layers
    await t.game('act', 'input', { steer: 0, push: 0, brake: false, hop: false, item: true });
    await t.game('step', 1); await t.game('act', 'input', null); await t.waitFrames(2);
    const s3 = await readLoofahState(t);
    t.log('deploy 3', JSON.stringify(s3));
    t.equal([s3.shield, s3.heldN, s3.orbit, s3.lostPips], [3, 3, 3, 0], '3 layers deployed, orbit=3, crew gear intact');
    t.equal(s3.effects, 'Guard ×3');
    t.expect(s3.status.includes('Loofah Shield ×3') && s3.status.includes('Guard ×3'), 'status at 3: ' + s3.status);
    await t.shot('w2-b01-loofah-3');

    // 2. Block 1 hit -> 2 layers
    const blocked1 = await t.game('act', 'hit', 4);
    await t.waitFrames(2);
    const s2 = await readLoofahState(t);
    t.log('block -> 2', JSON.stringify(s2));
    t.equal(blocked1, false, 'hit absorbed by Loofah');
    t.equal([s2.shield, s2.heldN, s2.orbit, s2.lostPips], [2, 2, 2, 0], '2 layers after block, zero gear lost');
    t.equal(s2.effects, 'Guard ×2');
    t.expect(s2.status.includes('Loofah Shield ×2') && s2.status.includes('Guard ×2'), 'status at 2: ' + s2.status);
    t.expect(s2.tan < s3.tan, `icon tan pixels decreased on 3->2 (${s3.tan} -> ${s2.tan})`);

    // 3. Fling 1 layer -> 1 layer, then pause and verify frozen state
    await t.game('act', 'input', { steer: 0, push: 0, brake: false, hop: false, item: true });
    await t.game('step', 1); await t.game('act', 'input', null); await t.waitFrames(2);
    const s1 = await readLoofahState(t);
    t.log('fling -> 1', JSON.stringify(s1));
    t.equal([s1.shield, s1.heldN, s1.orbit, s1.lostPips], [1, 1, 1, 0], '1 layer after fling');
    t.equal(s1.effects, 'Guard ×1');
    t.expect(s1.status.includes('Loofah Shield ×1') && s1.status.includes('Guard ×1'), 'status at 1: ' + s1.status);
    t.expect(s1.tan < s2.tan, `icon tan pixels decreased on 2->1 (${s2.tan} -> ${s1.tan})`);
    await t.shot('w2-b01-loofah-1');

    // Pause and resume preserves 1 layer
    await t.game('scene', 'pause');
    await t.waitFrames(2);
    const s1Paused = await readLoofahState(t);
    t.equal([s1Paused.shield, s1Paused.heldN, s1Paused.effects], [1, 1, 'Guard ×1'], 'pause holds 1 layer');
    await t.game('resume');
    await t.game('pause'); // back to testPaused

    // 4. Block final layer -> 0 (empty)
    const blocked3 = await t.game('act', 'hit', 4);
    await t.waitFrames(2);
    const s0 = await readLoofahState(t);
    t.log('block -> 0', JSON.stringify(s0));
    t.equal(blocked3, false, 'final layer blocks hit');
    t.equal([s0.shield, s0.heldN, s0.held, s0.orbit, s0.lostPips], [0, 0, null, 0, 0], 'empty at 0, crew gear still intact');
    t.equal(s0.effects, '', 'effects cleared at 0');

    // 5. Fourth hit (unprotected) -> drops gear & enters circle; recovery restores & shows Protected; restart clears prompt (s2-restore)
    const hit4 = await t.game('act', 'hit', 4);
    await t.game('step', 7); await t.waitFrames(2);
    const sHit = await readLoofahState(t);
    t.log('unprotected hit', JSON.stringify(sHit));
    t.equal(hit4, true, 'fourth hit lands');
    t.equal(sHit.state, 'circle');
    t.equal(sHit.lostPips, 1, 'one pip marked lost');
    t.expect(/Auto circle · retrieving/i.test(sHit.call), 'retrieval prompt shown: ' + sHit.call);

    // Finish circle -> restores gear, clears prompt, shows Protected
    await t.game('step', 100); await t.waitFrames(2);
    const sRec = await readLoofahState(t);
    t.log('restored', JSON.stringify(sRec));
    t.equal(sRec.state, 'run');
    t.equal(sRec.lostPips, 0, 'pip restored');
    t.equal(sRec.call, '', 'retrieval prompt cleared immediately on restoration');
    t.expect(sRec.hitImmune > 0 && /Protected/.test(sRec.effects), 'protection window visible after return: ' + sRec.effects);

    // Separate loss followed by restart clears stale prompt
    await t.page.evaluate(() => { TR_APP.App.race.karts[TR_APP.App.race.player].hitImmune = 0; });
    await t.game('act', 'hit', 4);
    await t.game('step', 5); await t.waitFrames(2);
    await t.game('act', 'menu', 'restart');
    await t.waitIdle(12000);
    await t.waitFrames(2);
    const afterRestart = await t.page.evaluate(() => TR_APP.App.hud.el.call.textContent);
    t.equal(afterRestart, '', 'restart clears stale retrieval prompt');
  },
}];
