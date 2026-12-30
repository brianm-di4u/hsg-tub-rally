// W3-B13 (W4-S4-01): Complete 10-item action/cue vocabulary for player and nearby rivals,
// Loofah deploy/throw/block separation, empty-press silence, Mirror & far-rival attenuation,
// mono spectral/envelope pair identity, shipped peak bounds (0.20-0.45), full-volume stacked mix < 0.95,
// independent bus mutes, and muted gameplay parity.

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

// Spectral centroid (Hz), high/low band energy ratio (>1800 Hz), and early/late RMS of mono mix
function analyzeWav(b64, rate = 22050) {
  const b = Buffer.from(b64, 'base64');
  const totalSamples = Math.max(0, Math.floor((b.length - 44) / 4));
  const mono = new Float64Array(totalSamples);
  let peak = 0, peakIdx = 0;
  for (let i = 0; i < totalSamples; i++) {
    const l = b.readInt16LE(44 + i * 4) / 32768;
    const r = b.readInt16LE(46 + i * 4) / 32768;
    const m = (l + r) * 0.5;
    mono[i] = m;
    const a = Math.abs(m);
    if (a > peak) { peak = a; peakIdx = i; }
  }
  const N = 8192, re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const v = i < totalSamples ? mono[i] : 0;
    re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  }
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, c = a + len / 2;
        const xr = re[c] * cr - im[c] * ci, xi = re[c] * ci + im[c] * cr;
        re[c] = re[a] - xr; im[c] = im[a] - xi; re[a] += xr; im[a] += xi;
        const nt = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nt;
      }
    }
  }
  let num = 0, den = 0, loE = 0, hiE = 0;
  for (let i = 1; i < N / 2; i++) {
    const hz = (i * rate) / N, m = Math.hypot(re[i], im[i]);
    num += m * hz; den += m;
    if (hz > 1800) hiE += m * m; else loE += m * m;
  }
  const rmsWin = (s0, s1) => {
    const i0 = Math.min(totalSamples, Math.floor(s0 * rate));
    const i1 = Math.min(totalSamples, Math.floor(s1 * rate));
    let e = 0;
    for (let i = i0; i < i1; i++) e += mono[i] * mono[i];
    return Math.sqrt(e / Math.max(1, i1 - i0));
  };
  return {
    peak,
    peakMs: +(peakIdx * 1000 / rate).toFixed(1),
    centroid: +(num / (den || 1)).toFixed(1),
    hiRatio: +(hiE / (loE + hiE || 1)).toFixed(3),
    earlyRms: +rmsWin(0, 0.08).toFixed(4),
    lateRms: +rmsWin(0.08, 0.30).toFixed(4),
  };
}

export const tests = [
  {
    name: 'W3-B13 W4-S4-01: all 10 item cues, Loofah deploy/throw/block, nearby & far rival, Mirror, bus mutes and muted parity',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(15000);
      // Fresh boot before any user gesture must never start WebAudio
      const boot = (await t.state()).audio;
      t.equal(boot.started, false, 'zero audio starts before gesture');
      t.equal(boot.ctx, 'none', 'AudioContext stays none before gesture');

      await unlockAudio(t);
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', laps: 3, seed: 42, paused: true });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(2);

      // Drive every player item through real stepRace -> stepItems -> useItem -> playerFeedback -> sfx
      const playerRes = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        // Clear other karts well away and clear pickups so steps isolate the player's item activations
        for (const k of r.karts) {
          if (k !== me) { k.s = (me.s + 220) % A.track.length; k.x += 200; k.z += 200; k.vf = 0; }
        }
        r.items.bubbles.length = 0;
        r.items.tickets.length = 0;
        const cases = [
          ['duck', false, 'quack'],
          ['soap', false, 'soap'],
          ['soap', true, 'soap'],
          ['bomb', false, 'bomb'],
          ['bomb', true, 'bomb'],
          ['loofah', false, 'loofah'],   // deploy 0 -> 3
          ['loofah', false, 'fling'],    // throw while shield > 0 (3 -> 2)
          ['towel', false, 'snap'],
          ['jet', false, 'steam'],
          ['blaster', false, 'blaster'],
          ['bubble', false, 'bubble'],
          ['hose', false, 'hose'],
        ];
        me.shield = 0;
        const log = [];
        for (const [id, back, want] of cases) {
          __game.act('teleport', 80, 0);
          me.state = 'run'; me.vf = 14; me.boostT = 0; me.sprayT = 0; me.hoseT = 0; me.bubbleT = 0;
          me.held = id; me.heldN = id === 'loofah' && me.shield > 0 ? me.shield : 1;
          r.items.live.length = 0;
          const before = __game.getState().audio.cueN;
          __game.act('input', { push: 1, steer: 0, brake: false, hop: false, item: true, back });
          __game.step(1);
          __game.act('input', null);
          const st = __game.getState().audio;
          const added = st.cueN - before;
          log.push({ id, back, want, delta: added, cues: added > 0 ? st.cues.slice(-added) : [], shield: me.shield, held: me.held });
        }
        // Loofah guard block
        const beforeBlock = __game.getState().audio.cueN;
        __game.act('event', { type: 'blocked' });
        const blockSt = __game.getState().audio;
        // Triple Jet: 3 rapid accepted uses + 4th empty press
        __game.act('teleport', 80, 0);
        me.state = 'run'; me.vf = 14; me.boostT = 0; me.held = 'jet3'; me.heldN = 3;
        const jetCues = [];
        for (let i = 0; i < 4; i++) {
          const before = __game.getState().audio.cueN;
          __game.act('input', { push: 1, steer: 0, brake: false, hop: false, item: true, back: false });
          __game.step(1);
          __game.act('input', null);
          const st = __game.getState().audio;
          const added = st.cueN - before;
          jetCues.push({ i, delta: added, cues: added > 0 ? st.cues.slice(-added) : [], held: me.held, heldN: me.heldN, boostT: +me.boostT.toFixed(2) });
        }
        // Empty press produces zero cues
        me.held = null; me.heldN = 0;
        const beforeEmpty = __game.getState().audio.cueN;
        __game.act('input', { push: 1, steer: 0, brake: false, hop: false, item: true, back: false });
        __game.step(1);
        __game.act('input', null);
        const emptyDelta = __game.getState().audio.cueN - beforeEmpty;
        return { log, blockDelta: blockSt.cueN - beforeBlock, blockCue: blockSt.cues.at(-1), jetCues, emptyDelta };
      });

      for (const row of playerRes.log) {
        t.equal(row.delta, 1, `player ${row.id} (back=${row.back}) plays 1 cue (got ${row.delta}, cues=${row.cues.join(',')})`);
        t.equal(row.cues[0], row.want, `player ${row.id} (back=${row.back}) cue is ${row.want}`);
        t.expect(!row.cues.some((c) => c.startsWith('menu')), `player ${row.id} has no menu fallback`);
      }
      t.equal(playerRes.blockDelta, 1, 'Loofah guard block plays 1 cue');
      t.equal(playerRes.blockCue, 'block', 'Loofah guard block uses block cue (not snap)');
      for (let i = 0; i < 3; i++) {
        t.equal(playerRes.jetCues[i].delta, 1, `jet3 press ${i + 1} plays 1 cue`);
        t.equal(playerRes.jetCues[i].cues[0], 'steam', `jet3 press ${i + 1} plays steam`);
      }
      t.equal(playerRes.jetCues[2].held, null, 'jet3 clears inventory on 3rd press');
      t.equal(playerRes.jetCues[3].delta, 0, '4th empty press fires zero cues');
      t.equal(playerRes.emptyDelta, 0, 'empty item press fires zero cues');

      // Nearby rival (8 m to camera-right) vs far rival (35 m away) + Mirror pan check
      await t.waitFrames(2);
      const rivalRes = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        const near = r.karts.find((k) => k !== me);
        const far = r.karts.find((k) => k !== me && k !== near);
        __game.act('audioFrame', 1 / 60);
        const dir = A.camBearing || { fx: Math.sin(me.yaw), fz: Math.cos(me.yaw) };
        const rx = -dir.fz, rz = dir.fx;
        near.x = me.x + rx * 8; near.z = me.z + rz * 8; near.y = me.y; near.state = 'run';
        far.x = me.x + rx * 35; far.z = me.z + rz * 35; far.y = me.y; far.state = 'run';
        const nearEvs = [
          [{ type: 'use', item: 'duck', action: 'throw' }, 'quack'],
          [{ type: 'use', item: 'soap', action: 'drop' }, 'soap'],
          [{ type: 'use', item: 'bomb', action: 'throw' }, 'bomb'],
          [{ type: 'use', item: 'loofah', action: 'deploy' }, 'loofah'],
          [{ type: 'use', item: 'loofah', action: 'throw' }, 'fling'],
          [{ type: 'use', item: 'towel', action: 'snap' }, 'snap'],
          [{ type: 'use', item: 'jet', action: 'boost' }, 'steam'],
          [{ type: 'use', item: 'blaster', action: 'spray' }, 'blaster'],
          [{ type: 'use', item: 'bubble', action: 'guard' }, 'bubble'],
          [{ type: 'use', item: 'hose', action: 'boost' }, 'hose'],
          [{ type: 'blocked' }, 'block'],
        ];
        const nearLog = [];
        for (const [ev, want] of nearEvs) {
          const before = __game.getState().audio.cueN;
          __game.act('event', ev, near.id);
          const st = __game.getState().audio;
          nearLog.push({ want, delta: st.cueN - before, last: st.cues.at(-1) });
        }
        const beforeFar = __game.getState().audio.cueN;
        for (const [ev] of nearEvs) __game.act('event', ev, far.id);
        const farDelta = __game.getState().audio.cueN - beforeFar;
        return { nearLog, farDelta, nearId: near.id };
      });

      for (const row of rivalRes.nearLog) {
        t.equal(row.delta, 1, `nearby rival ${row.want} plays 1 cue`);
        const m = row.last.match(/^([a-zA-Z]+)@(-?[\d.]+)\*([\d.]+)/);
        t.expect(!!m && m[1] === row.want, `nearby rival cue ${row.last} matches ${row.want}`);
        t.expect(Number(m[2]) > 0.4, `nearby rival right of screen pans right (${m[2]})`);
        t.expect(Number(m[3]) > 0.2 && Number(m[3]) < 0.8, `nearby rival attenuated (${m[3]})`);
      }
      t.equal(rivalRes.farDelta, 0, 'far rival beyond 30 m produces zero cues');

      // Mirror mode flips rival pan to the visible side
      await t.page.evaluate(() => { TR_APP.App.mirror = true; });
      await t.waitFrames(2);
      const mirrorCue = await t.page.evaluate((nearId) => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player], near = r.karts[nearId];
        __game.act('audioFrame', 1 / 60);
        const dir = A.camBearing || { fx: Math.sin(me.yaw), fz: Math.cos(me.yaw) };
        const rx = -dir.fz, rz = dir.fx;
        near.x = me.x + rx * 8; near.z = me.z + rz * 8;
        __game.act('event', { type: 'use', item: 'soap', action: 'drop' }, near.id);
        return __game.getState().audio.cues.at(-1);
      }, rivalRes.nearId);
      const mm = mirrorCue.match(/^soap@(-?[\d.]+)\*/);
      t.expect(!!mm && Number(mm[1]) < -0.4, `Mirror flips same world rival pan left (${mirrorCue})`);
      await t.page.evaluate(() => { TR_APP.App.mirror = false; });

      // Independent bus mutes (Music off, Ambience off) vs Master Sound off parity via real settings actions
      await t.game('act', 'menu', 'set', { k: 'music', v: 'false' });
      await t.page.waitForFunction(() => { const a = window.__game.getState().audio; return a.music === false && a.kit.music <= 0.01; }, null, { timeout: 6000 });
      const musicOff = (await t.state()).audio;
      t.equal(musicOff.music, false, 'Music toggle off recorded');
      t.expect(musicOff.kit.music <= 0.01, `Music off silences music bus (${musicOff.kit.music})`);
      t.expect(musicOff.kit.amb > 0.5, `Ambience stays active when only Music is off (${musicOff.kit.amb})`);

      await t.game('act', 'menu', 'set', { k: 'music', v: 'true' });
      await t.game('act', 'menu', 'set', { k: 'ambience', v: 'false' });
      await t.page.waitForFunction(() => { const a = window.__game.getState().audio; return a.ambience === false && a.kit.amb <= 0.01 && a.kit.music > 0.5; }, null, { timeout: 6000 });
      const ambOff = (await t.state()).audio;
      t.equal(ambOff.ambience, false, 'Ambience toggle off recorded');
      t.expect(ambOff.kit.amb <= 0.01, `Ambience off silences ambience bus (${ambOff.kit.amb})`);
      t.expect(ambOff.kit.music > 0.5, `Music stays active when only Ambience is off (${ambOff.kit.music})`);

      await t.game('act', 'menu', 'set', { k: 'ambience', v: 'true' });
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      await t.page.waitForFunction(() => { const a = window.__game.getState().audio; return a.on === false && a.mix.master <= 0.01; }, null, { timeout: 6000 });
      const muteRes = await t.page.evaluate(() => {
        const A = TR_APP.App, r = A.race, me = r.karts[r.player];
        const beforeMute = __game.getState().audio.cueN;
        __game.act('teleport', 80, 0);
        me.state = 'run'; me.vf = 14; me.shield = 0; me.held = 'loofah'; me.heldN = 1;
        __game.act('input', { push: 1, steer: 0, item: true }); __game.step(1); __game.act('input', null);
        const sDeploy = me.shield;
        __game.act('input', { push: 1, steer: 0, item: true }); __game.step(1); __game.act('input', null);
        const sThrow = me.shield;
        me.held = 'jet3'; me.heldN = 3; me.boostT = 0;
        for (let i = 0; i < 3; i++) {
          __game.act('input', { push: 1, steer: 0, item: true }); __game.step(1); __game.act('input', null);
        }
        const st = __game.getState().audio;
        return { beforeMute, afterMute: st.cueN, on: st.on, sDeploy, sThrow, held: me.held, boostT: me.boostT };
      });
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'true' });
      t.equal(muteRes.on, false, 'Sound off disables master');
      t.equal(muteRes.afterMute, muteRes.beforeMute, 'Sound off fires zero cues');
      t.equal(muteRes.sDeploy, 3, 'Muted Loofah deploy still grants 3 guard layers');
      t.equal(muteRes.sThrow, 2, 'Muted Loofah throw still spends 1 guard layer');
      t.equal(muteRes.held, null, 'Muted Triple Jet still clears inventory on 3rd press');
      t.expect(muteRes.boostT > 1.0, 'Muted Triple Jet still grants boost duration');
    },
  },
  {
    name: 'W3-B13 W4-S4-01: shipped peak bounds (0.20-0.45), mono pair discrimination, and full-volume stacked mix < 0.95',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(15000);
      const newCues = ['soap', 'bomb', 'loofah', 'fling', 'block', 'blaster', 'bubble', 'hose'];
      for (const c of newCues) {
        const peaks = [];
        for (let i = 0; i < 6; i++) {
          const r = await render(t, 'cue:' + c, 1.5, false, []);
          peaks.push(r.peak);
        }
        t.expect(peaks.every((p) => p >= 0.20 && p <= 0.45), `${c} peaks [${peaks.join(', ')}] in [0.20, 0.45]`);
      }

      // Mono envelope & spectral pair discrimination (tr-audio-action-identity)
      const feat = {};
      for (const c of ['pickup', 'bubble', 'loofah', 'fling', 'block', 'snap', 'blaster', 'hose']) {
        const r = await render(t, 'cue:' + c, 0.8, true, []);
        feat[c] = analyzeWav(r.wav);
      }
      // 1. pickup (high sparkly arpeggio) vs bubble (low hollow upward pop)
      t.expect(feat.pickup.centroid - feat.bubble.centroid > 400, `pickup centroid (${feat.pickup.centroid} Hz) clearly brighter than bubble (${feat.bubble.centroid} Hz)`);
      // 2. loofah deploy (two-note spring lasting past 80 ms) vs fling (short single snap)
      t.expect(feat.loofah.lateRms > feat.fling.lateRms * 1.4 || Math.abs(feat.loofah.centroid - feat.fling.centroid) > 250, `loofah deploy (${JSON.stringify(feat.loofah)}) differs from fling (${JSON.stringify(feat.fling)})`);
      // 3. block (muted hollow low-mid click) vs fling (brighter upward snap) and vs snap/towel (sharp high whip)
      t.expect(feat.snap.hiRatio > feat.block.hiRatio + 0.08 || feat.snap.centroid - feat.block.centroid > 350, `towel snap (${JSON.stringify(feat.snap)}) differs from block (${JSON.stringify(feat.block)})`);
      t.expect(feat.fling.centroid - feat.block.centroid > 300 || feat.fling.hiRatio > feat.block.hiRatio + 0.08, `fling (${JSON.stringify(feat.fling)}) differs from block (${JSON.stringify(feat.block)})`);
      // 4. blaster (fine high-pass spray) vs hose (lower broader rush)
      t.expect(feat.blaster.centroid - feat.hose.centroid > 1000, `blaster (${feat.blaster.centroid} Hz) much brighter than hose (${feat.hose.centroid} Hz)`);
      t.expect(feat.blaster.hiRatio > feat.hose.hiRatio + 0.25, `blaster hi-band (${feat.blaster.hiRatio}) > hose (${feat.hose.hiRatio})`);

      // Full-volume (vol = 1) busiest mix + stacked 3x rapid Jet + guard + block + splash + soap + bomb + hose
      const extraStack = [
        ['steam', 2.00], ['steam', 2.05], ['steam', 2.10],
        ['loofah', 2.15], ['block', 2.20], ['splash', 2.25],
        ['soap', 2.35], ['bomb', 2.45], ['hose', 2.55], ['blaster', 2.60], ['bubble', 2.65],
      ];
      for (const piece of ['rag', 'grass', 'swing', 'march']) {
        const r = await render(t, 'mix:' + piece, 6, false, [1, extraStack], 1);
        t.expect(r.peak < 0.95, `full-volume stacked mix:${piece} peaks ${r.peak} (< 0.95, zero clipping)`);
      }
    },
  },
];
