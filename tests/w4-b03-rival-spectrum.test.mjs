// W4-B03 (W4-S4-11 / tr_audio_rival_depth):
// Chromium OfflineAudioContext spectral band-energy & stereo balance measurements plus live
// desktop/mobile race verification for distance-dependent rival voice and one-shot event spectrum,
// Mirror pan reversal, 3-voice cap, range bounds, and direct local alert preservation.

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

// Multi-window Hann FFT over mono mix of 16-bit stereo WAV: returns normalized upper/low band energy ratio and centroid.
function bandMetrics(b64, { from = 0, windows = 1, N = 8192, lo = [60, 280], hi = [320, 2400], rate = 22050 } = {}) {
  const b = Buffer.from(b64, 'base64');
  const totalSamples = Math.max(0, Math.floor((b.length - 44) / 4));
  let loE = 0, hiE = 0, cNum = 0, cDen = 0;
  for (let w = 0; w < windows; w++) {
    const start = Math.floor(from * rate) + w * Math.floor(N / 2);
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const j = start + i;
      const v = j < totalSamples ? (b.readInt16LE(44 + j * 4) + b.readInt16LE(46 + j * 4)) / 65536 : 0;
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
    for (let i = 1; i < N / 2; i++) {
      const hz = (i * rate) / N, m = Math.hypot(re[i], im[i]), p = m * m;
      cNum += p * hz; cDen += p;
      if (hz >= lo[0] && hz <= lo[1]) loE += p;
      if (hz >= hi[0] && hz <= hi[1]) hiE += p;
    }
  }
  return {
    ratio: +(hiE / (loE || 1e-12)).toFixed(4),
    centroid: +(cNum / (cDen || 1e-12)).toFixed(1),
  };
}

export const tests = [
  {
    name: 'W4-B03 W4-S4-11 (tr_audio_rival_depth): OfflineAudioContext upper-to-low energy ratio falls across 4/12/22 m, >30 m silent, Mirror flips balance, local alert stays direct',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(15000);

      // 1. Continuous rival footstep loop at 4, 12, 22, 26, 32 m on right (+0.7) and Mirror left (-0.7)
      const measureLoop = async (pan, dist, reps = 3) => {
        let ratio = 0, centroid = 0, peak = 0, rmsDb = 0, balance = 0;
        for (let i = 0; i < reps; i++) {
          const r = await render(t, `loop:rivals:${pan}:${dist}`, 2.5, true);
          const m = bandMetrics(r.wav, { from: 0.35, windows: 4, N: 8192, lo: [60, 280], hi: [320, 2400] });
          ratio += m.ratio; centroid += m.centroid; peak += r.peak; rmsDb += r.rmsDb; balance += r.balance;
        }
        return {
          ratio: +(ratio / reps).toFixed(4),
          centroid: +(centroid / reps).toFixed(1),
          peak: +(peak / reps).toFixed(4),
          rmsDb: +(rmsDb / reps).toFixed(1),
          balance: +(balance / reps).toFixed(3),
        };
      };

      const v4 = await measureLoop(0.7, 4);
      const v12 = await measureLoop(0.7, 12);
      const v22 = await measureLoop(0.7, 22);
      const v4Mir = await measureLoop(-0.7, 4);
      const v22Mir = await measureLoop(-0.7, 22);
      const v26 = await render(t, 'loop:rivals:0.7:26', 1.5, false);
      const v32 = await render(t, 'loop:rivals:0.7:32', 1.5, false);
      t.log('rival loop metrics', JSON.stringify({ v4, v12, v22, v4Mir, v22Mir, v26: v26.peak, v32: v32.peak }));

      // Close footsteps stay warm (energy centroid well below 520 Hz, within existing peak/rmsDb range)
      t.expect(v4.peak >= 0.05 && v4.peak <= 0.20, `4 m loop peak ${v4.peak} in [0.05, 0.20]`);
      t.expect(v4.rmsDb >= -44 && v4.rmsDb <= -28, `4 m loop rmsDb ${v4.rmsDb} in [-44, -28]`);
      t.expect(v4.centroid < 480, `4 m close footsteps stay warm (energy centroid ${v4.centroid} Hz < 480 Hz)`);
      // Upper-to-low energy ratio and energy centroid fall monotonically with distance
      t.expect(v4.ratio > v12.ratio * 1.5 && v12.ratio > v22.ratio * 1.8,
        `rival loop upper/low ratio falls strictly: 4m=${v4.ratio} > 12m=${v12.ratio} > 22m=${v22.ratio}`);
      t.expect(v4.centroid > v12.centroid + 35 && v12.centroid > v22.centroid + 35,
        `rival loop energy centroid falls strictly: 4m=${v4.centroid} > 12m=${v12.centroid} > 22m=${v22.centroid} Hz`);
      // Range silence past 25 m and 30 m
      t.expect(v26.peak < 0.001 && v32.peak < 0.001, `beyond range silent: 26m=${v26.peak}, 32m=${v32.peak}`);
      // Stereo pan reversal on Mirror while keeping depth rolloff intact
      t.expect(v4.balance >= 0.4 && v4Mir.balance <= -0.4, `4 m Mirror flips balance: ${v4.balance} -> ${v4Mir.balance}`);
      t.expect(v22.balance >= 0.4 && v22Mir.balance <= -0.4, `22 m Mirror flips balance: ${v22.balance} -> ${v22Mir.balance}`);
      t.expect(v4Mir.ratio > v22Mir.ratio * 2.5, `Mirrored loop preserves depth falloff: ${v4Mir.ratio} > ${v22Mir.ratio}`);

      // 2. Repeatable one-shot rival cue ('splash' and 'hit') at 4, 12, 22, and 32 m + Mirror
      const measureEvent = async (cue, pan, dist, reps = 6) => {
        let ratio = 0, centroid = 0, peak = 0, balance = 0;
        for (let i = 0; i < reps; i++) {
          const r = await render(t, `cue:${cue}@${pan}:${dist}`, 1.2, true);
          const m = bandMetrics(r.wav, { from: 0.0, windows: 2, N: 8192, lo: [200, 1500], hi: [2000, 8000] });
          ratio += m.ratio; centroid += m.centroid; peak += r.peak; balance += r.balance;
        }
        return {
          ratio: +(ratio / reps).toFixed(4),
          centroid: +(centroid / reps).toFixed(1),
          peak: +(peak / reps).toFixed(4),
          balance: +(balance / reps).toFixed(3),
        };
      };

      const s4 = await measureEvent('splash', 0.7, 4);
      const s12 = await measureEvent('splash', 0.7, 12);
      const s22 = await measureEvent('splash', 0.7, 22);
      const s12Mir = await measureEvent('splash', -0.7, 12);
      const s32 = await render(t, 'cue:splash@0.7:32', 1.2, false);
      const h4 = await measureEvent('hit', 0.7, 4);
      const h22 = await measureEvent('hit', 0.7, 22);
      t.log('rival event metrics', JSON.stringify({ s4, s12, s22, s12Mir, s32: s32.peak, h4, h22 }));

      t.expect(s4.ratio > s12.ratio * 1.15 && s12.ratio > s22.ratio * 4.0,
        `rival splash upper/low ratio falls strictly: 4m=${s4.ratio} > 12m=${s12.ratio} > 22m=${s22.ratio}`);
      t.expect(s4.centroid > s12.centroid + 200 && s12.centroid > s22.centroid + 300,
        `rival splash centroid falls strictly: 4m=${s4.centroid} > 12m=${s12.centroid} > 22m=${s22.centroid} Hz`);
      t.expect(s4.peak > s12.peak && s12.peak > s22.peak && s22.peak > 0.01,
        `rival splash peak attenuates monotonically: 4m=${s4.peak} > 12m=${s12.peak} > 22m=${s22.peak}`);
      t.expect(s32.peak === 0, `rival splash beyond 30 m is silent (${s32.peak})`);
      t.expect(s12.balance >= 0.25 && s12Mir.balance <= -0.25, `rival splash Mirror flips balance: ${s12.balance} -> ${s12Mir.balance}`);
      t.expect(h4.ratio > h22.ratio * 3.0, `rival hit upper/low ratio falls sharply: 4m=${h4.ratio} > 22m=${h22.ratio}`);

      // 3. Local alert keeps direct level, crisp unfiltered upper spectrum, and Stereo pan
      const al0 = await render(t, 'cue:alert', 0.6, true);
      const alR = await render(t, 'cue:alert@0.7', 0.6, true);
      const alL = await render(t, 'cue:alert@-0.7', 0.6, true);
      const alM0 = bandMetrics(al0.wav, { from: 0.0, windows: 1, N: 4096, lo: [200, 1000], hi: [1000, 5000] });
      const alMR = bandMetrics(alR.wav, { from: 0.0, windows: 1, N: 4096, lo: [200, 1000], hi: [1000, 5000] });
      t.expect(alR.peak >= 0.20 && alR.peak <= 0.45 && alL.peak >= 0.20 && alL.peak <= 0.45,
        `local panned alert keeps direct peak in [0.20, 0.45]: R=${alR.peak}, L=${alL.peak}`);
      t.expect(alR.balance >= 0.4 && alL.balance <= -0.4, `local alert pans cleanly: R=${alR.balance}, L=${alL.balance}`);
      t.expect(alMR.centroid > 1200 && alMR.ratio > 10 && Math.abs(alMR.centroid - alM0.centroid) < 350,
        `local panned alert stays bright and direct like center alert (R=${alMR.centroid} Hz / ratio=${alMR.ratio}, C=${alM0.centroid} Hz)`);

      // 4. Full-volume (vol = 1) busiest mix remains strictly below 0.95 (zero clipping)
      const fullMix = await render(t, 'mix:rag', 6, false, [1, [['splash', 2.1], ['hit', 2.35], ['alert', 2.45]]], 1);
      t.expect(fullMix.peak < 0.95, `full-volume mix peak ${fullMix.peak} < 0.95`);
    },
  },
  {
    name: 'W4-B03 W4-S4-11 (tr_audio_rival_depth): live race 4/12/22/32 m voice cutoffs, 3-voice limit, Mirror reversal, and direct local alert',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await unlockAudio(t);
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', laps: 3, seed: 42, paused: true });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(3);
      await t.game('act', 'camSnap');
      await t.waitFrames(2);

      const res = await t.page.evaluate(() => {
        const A = window.TR_APP.App, r = A.race, me = r.karts[r.player];
        const rivals = r.karts.filter((k) => k !== me);
        // Park all rivals far away first
        const parkAll = () => {
          for (const k of rivals) { k.x = me.x + 150; k.z = me.z + 150; k.vf = 0; }
        };
        const dir = A.camBearing || { fx: Math.sin(me.yaw), fz: Math.cos(me.yaw) };
        const rx = -dir.fz, rz = dir.fx;
        const placeSide = (k, dist, side = 1, vf = 16) => {
          k.x = me.x + rx * side * dist;
          k.z = me.z + rz * side * dist;
          k.y = me.y;
          k.vf = vf;
        };

        // 1. Single fixed-speed rival on right side at 4, 12, 22, 32 m
        parkAll();
        const byDist = {};
        for (const d of [4, 12, 22, 32]) {
          placeSide(rivals[0], d, 1, 16);
          window.__game.act('audioFrame', 0.05);
          const v = window.__game.getState().audio.rivals.voices.find((x) => x.id === rivals[0].id) || null;
          const n0 = window.__game.getState().audio.cueN;
          window.__game.act('event', { type: 'fall' }, rivals[0].id);
          const st = window.__game.getState().audio;
          byDist[d] = { voice: v, eventDelta: st.cueN - n0, cue: st.cueN > n0 ? st.cues.at(-1) : null };
        }

        // 2. Five rivals inside 25 m -> strictly 3 nearest voices
        parkAll();
        [4, 10, 18, 21, 23].forEach((d, idx) => placeSide(rivals[idx], d, idx % 2 ? -1 : 1, 16));
        window.__game.act('audioFrame', 0.05);
        const packVoices = window.__game.getState().audio.rivals.voices;

        // 3. Switch to Mirror -> pan flips sign for both continuous voice and rival event while hz/gain stay equal
        parkAll();
        placeSide(rivals[0], 12, 1, 16);
        window.TR_APP.setMirror(true);
        window.__game.act('audioFrame', 0.05);
        const mirVoice = window.__game.getState().audio.rivals.voices.find((x) => x.id === rivals[0].id) || null;
        window.__game.act('event', { type: 'fall' }, rivals[0].id);
        const mirCue = window.__game.getState().audio.cues.at(-1);
        window.TR_APP.setMirror(false);
        window.__game.act('audioFrame', 0.05);

        // 4. Local incoming alert keeps direct 1.00 gain and ducks music once (while rival event does not)
        const ducksBeforeRival = window.__game.getState().audio.ducks;
        window.__game.act('event', { type: 'fumble' }, rivals[0].id);
        const ducksAfterRival = window.__game.getState().audio.ducks;
        window.__game.act('event', { type: 'incoming', by: 'duck', side: -0.6, dist: 14 });
        const afterAlert = window.__game.getState().audio;

        return {
          byDist,
          packCount: packVoices.length,
          packIds: packVoices.map((v) => v.id).sort((a, b) => a - b),
          nearestIds: rivals.slice(0, 3).map((k) => k.id).sort((a, b) => a - b),
          mirVoice,
          mirCue,
          ducksBeforeRival,
          ducksAfterRival,
          ducksAfterAlert: afterAlert.ducks,
          alertCue: afterAlert.cues.at(-1),
        };
      });

      t.expect(res.byDist[4].voice && res.byDist[12].voice && res.byDist[22].voice, 'voiced at 4, 12, and 22 m');
      t.expect(res.byDist[4].voice.hz <= 520 && res.byDist[4].voice.hz > res.byDist[12].voice.hz && res.byDist[12].voice.hz > res.byDist[22].voice.hz,
        `live voice hz falls with distance: 4m=${res.byDist[4].voice.hz}, 12m=${res.byDist[12].voice.hz}, 22m=${res.byDist[22].voice.hz}`);
      t.expect(res.byDist[4].voice.gain > res.byDist[12].voice.gain && res.byDist[12].voice.gain > res.byDist[22].voice.gain,
        'live voice gain falls with distance');
      t.equal(res.byDist[32].voice, null, 'beyond 30 m rival voice is silent');
      t.equal(res.byDist[32].eventDelta, 0, 'beyond 30 m rival event is silent');
      t.equal(res.byDist[4].eventDelta, 1, '4 m rival splash fires');
      t.equal(res.byDist[12].eventDelta, 1, '12 m rival splash fires');
      t.equal(res.byDist[22].eventDelta, 1, '22 m rival splash fires');

      t.equal(res.packCount, 3, 'three-voice limit holds with 5 nearby rivals');
      t.equal(JSON.stringify(res.packIds), JSON.stringify(res.nearestIds), 'nearest three rivals occupy the 3 voices');

      t.expect(res.byDist[12].voice.pan > 0.4 && res.mirVoice && res.mirVoice.pan < -0.4,
        `Mirror flips live voice pan: ${res.byDist[12].voice.pan} -> ${res.mirVoice?.pan}`);
      t.equal(res.mirVoice.hz, res.byDist[12].voice.hz, 'Mirror preserves exact live voice cutoff');
      t.equal(res.mirVoice.gain, res.byDist[12].voice.gain, 'Mirror preserves exact live voice gain');
      t.expect(/^splash@-0\./.test(res.mirCue), `Mirror flips live rival event pan left (${res.mirCue})`);

      t.equal(res.ducksAfterRival, res.ducksBeforeRival, 'rival fumble does not steal music ducking');
      t.equal(res.ducksAfterAlert, res.ducksBeforeRival + 1, 'local incoming alert ducks music once');
      t.expect(/^alert@-?0\.\d+\*1\.00$/.test(res.alertCue), `local alert preserves direct 1.00 gain (${res.alertCue})`);
    },
  },
];
