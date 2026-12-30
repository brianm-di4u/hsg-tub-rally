// W3-B14 (W4-S4-06, absorbing W4-S5-02 & W4-S5-04):
// 1. Live desktop + mobile UI molded-stud vocabulary, silent Tab, locked refuse + note,
//    hosted score action confirmation, live incoming alert + HUD chevron, Sound Off parity & screenshots.
// 2. Chromium OfflineAudioContext peak bands, mono spectral contour separation across repeats,
//    and full-volume non-clipping (< 0.95).
// 3. Offline & live music ducking (300 ms normal vs 570 ms finish/trophy), panned alert priority,
//    short-overlap deadline protection & no double-counting, nearby rival non-stealing,
//    and Music Off / Sound Off mid-duck safety.
import fs from 'node:fs';
import path from 'node:path';
import { cupFixture } from './cup-fixture.mjs';
import { DEFAULT_SAVE } from '../src/js/save.js';

const SHOT_DIR = process.env.W3_B14_SHOTS || '';
const KEY = 'hsg-tub-rally-v1';

const render = (t, name, secs, wav, args, vol) =>
  t.page.evaluate(([n, s, w, a, v]) => window.__game.audioRender(n, s, w, a, v), [name, secs, !!wav, args || [], vol]);

async function saveShot(t, name) {
  await t.shot(name);
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOT_DIR, `${name}-${t.viewport}.png`) });
}

async function freshBootUnlock(t, settingsPatch = {}) {
  await t.waitIdle(12000);
  const save = { ...DEFAULT_SAVE(), settings: { ...DEFAULT_SAVE().settings, seenIntro: true, ...settingsPatch } };
  await t.page.evaluate(([k, s]) => {
    localStorage.clear();
    localStorage.setItem(k, JSON.stringify(s));
  }, [KEY, save]);
  await t.reload();
  await t.waitIdle(12000);
  if (t.viewport === 'mobile') {
    await t.page.locator('[data-act="settings"]').tap();
    await t.page.waitForFunction(() => document.body.dataset.screen === 'settings', null, { timeout: 5000 });
    await t.page.locator('[data-act="back"]').tap();
  } else {
    await t.page.keyboard.press('Shift');
  }
  await t.page.waitForFunction(() => window.__game.getState().audio.ctx === 'running', null, { timeout: 5000 });
  await t.game('scene', 'title');
  await t.waitFrames(3);
}

// Compute mono FFT spectral centroid (Hz) and RMS over a short window [from, from + N/rate) of a 16-bit stereo WAV.
function wavWindowStats(b64, from, N = 512, rate = 22050) {
  const b = Buffer.from(b64, 'base64');
  const start = Math.floor(from * rate);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let sumSq = 0;
  for (let i = 0; i < N; i++) {
    const j = start + i;
    const v = j * 4 + 46 < b.length ? (b.readInt16LE(44 + j * 4) + b.readInt16LE(46 + j * 4)) / 65536 : 0;
    sumSq += v * v;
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
        re[c] = re[a] - xr; im[c] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const tmp = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = tmp;
      }
    }
  }
  let num = 0, den = 0;
  for (let i = 1; i < N / 2; i++) {
    const m = Math.hypot(re[i], im[i]);
    num += m * ((i * rate) / N);
    den += m;
  }
  return { centroid: num / (den || 1), rms: Math.sqrt(sumSq / N) };
}

async function mountHostedScoreParent(page, gameUrl) {
  const parentUrl = new URL('./play/w3b14-host/', gameUrl).href;
  await page.route(parentUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>html,body{margin:0;height:100%}iframe{display:block;border:0;width:100vw;height:100dvh}</style>' +
      '<script>window.received=[];addEventListener("message",e=>{if(e.source===document.querySelector("iframe").contentWindow&&e.origin===location.origin)window.received.push(e.data);});</script>' +
      '<iframe name="rally" src="' + gameUrl + '"></iframe>',
  }));
  await page.goto(parentUrl);
  await page.waitForFunction(() => window.received.some((m) => m.type === 'hello'), null, { timeout: 14000 });
  const f = page.frame({ name: 'rally' });
  await f.waitForFunction(() => window.__game?.isIdle(), null, { timeout: 14000 });
  const send = (type) => page.evaluate((tp) => {
    frames.rally.postMessage({ channel: 'hsg-scores-v1', game: 'tub-rally', type: tp }, location.origin);
  }, type);
  await send('ready');
  return { f, send };
}

export const tests = [
  {
    name: 'W3-B14 W4-S4-06 / W4-S5-02 (tr_audio_contours & sonic-stud-controls): live UI vocabulary, silent Tab, locked refuse, hosted score action, live incoming alert & Sound Off parity',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const mobile = t.viewport === 'mobile';
      const gameUrl = t.page.url();
      await freshBootUnlock(t);

      const recentSince = async (cueN0) => {
        const a = (await t.state()).audio;
        const d = a.cueN - cueN0;
        return d > 0 ? a.cues.slice(-d) : [];
      };

      // 1. Desktop keyboard nav tick + silent native Tab + gamepad d-pad tick
      if (!mobile) {
        let n0 = (await t.state()).audio.cueN;
        await t.page.keyboard.press('ArrowDown');
        await t.waitFrames(2);
        const arrowCues = await recentSince(n0);
        t.expect(arrowCues.includes('tick') && !arrowCues.some((c) => c.startsWith('confirm') || c === 'refuse'),
          'ArrowDown fires neutral tick: ' + JSON.stringify(arrowCues));

        // Native Tab moves focus visibly with ZERO cues
        const beforeTab = await t.page.evaluate(() => document.activeElement?.dataset?.act || document.activeElement?.textContent || '');
        n0 = (await t.state()).audio.cueN;
        await t.page.keyboard.press('Tab');
        await t.waitFrames(2);
        const afterTab = await t.page.evaluate(() => document.activeElement?.dataset?.act || document.activeElement?.textContent || '');
        t.expect(afterTab !== beforeTab, `native Tab moved focus (${beforeTab} -> ${afterTab})`);
        t.equal((await recentSince(n0)).length, 0, 'native Tab stays completely silent');

        // Gamepad d-pad down fires neutral tick through the same intent router
        n0 = (await t.state()).audio.cueN;
        await t.page.evaluate(async () => {
          const orig = navigator.getGamepads?.bind(navigator);
          const mkPad = (down) => [{
            connected: true, index: 0, id: 'W3-B14 Test Pad', mapping: 'standard',
            axes: [0, 0, 0, 0],
            buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 13 && down, value: i === 13 && down ? 1 : 0 })),
          }];
          navigator.getGamepads = () => mkPad(true);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          navigator.getGamepads = () => mkPad(false);
          await new Promise((r) => requestAnimationFrame(r));
          if (orig) navigator.getGamepads = orig;
        });
        const padCues = await recentSince(n0);
        t.expect(padCues.includes('tick'), 'gamepad d-pad navigation fires tick: ' + JSON.stringify(padCues));
      }

      // 2. Accept (Quick Race) -> confirm:false, then locked team card -> refuse, then Back -> confirm:true
      let n0 = (await t.state()).audio.cueN;
      if (mobile) await t.page.locator('[data-act="quick"]').tap();
      else await t.page.locator('[data-act="quick"]').click();
      await t.page.waitForFunction(() => document.body.dataset.screen === 'teams', null, { timeout: 5000 });
      const accCues = await recentSince(n0);
      t.expect(accCues.includes('confirm:false'), 'Accept plays confirm:false: ' + JSON.stringify(accCues));

      // 3. Locked team card -> refuse (never tick/confirm) + visible #menu-note + data-ui-resp="refuse"
      n0 = (await t.state()).audio.cueN;
      const locked = t.page.locator('[data-act="locked"]').first();
      await locked.scrollIntoViewIfNeeded();
      await locked.click({ force: true });
      await t.waitFrames(3);
      const refCues = await recentSince(n0);
      t.expect(refCues.includes('refuse') && !refCues.includes('tick') && !refCues.some((c) => c.startsWith('confirm')),
        'locked card plays refuse only: ' + JSON.stringify(refCues));
      const refuseDom = await t.page.evaluate(() => ({
        note: document.querySelector('#menu-note')?.textContent?.trim() || '',
        resp: document.querySelector('[data-ui-resp="refuse"]')?.dataset?.uiResp || null,
      }));
      t.expect(refuseDom.note.length > 5 && refuseDom.resp === 'refuse',
        'locked refuse shows visible reason & refuse state: ' + JSON.stringify(refuseDom));
      await saveShot(t, 'w3-b14-locked-refuse');

      // Back -> confirm:true
      n0 = (await t.state()).audio.cueN;
      const backBtn = t.page.locator('[data-act="back"], [data-back]').first();
      if (mobile) await backBtn.tap();
      else await backBtn.click();
      await t.page.waitForFunction(() => document.body.dataset.screen === 'title', null, { timeout: 5000 });
      const backCues = await recentSince(n0);
      t.expect(backCues.includes('confirm:true'), 'Back plays confirm:true: ' + JSON.stringify(backCues));

      // 4. Live race incoming threat -> panned alert + visible HUD chevron + ducks music once
      await t.game('newGame', { track: 'bathhouse-row', seed: 12, paused: true });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(3);
      const alertCheck = await t.page.evaluate(() => {
        const A = window.TR_APP.App, r = A.race, me = r.karts[r.player];
        const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;
        const x = me.x - fx * 12 - rx * 6, z = me.z - fz * 12 - rz * 6;
        const dx = me.x - x, dz = me.z - z, l = Math.hypot(dx, dz) || 1;
        r.items.live = [{ id: 801, type: 'soap', owner: 3, x, z, y: me.y, vx: (dx / l) * 20, vz: (dz / l) * 20, t: 5, ttl: 9, s: me.s, bounces: 0 }];
        const before = window.__game.getState().audio;
        window.__game.act('event', { type: 'incoming', by: 'soap', side: -0.65, dist: 14 });
        const after = window.__game.getState().audio;
        return {
          beforeDucks: before.ducks,
          afterDucks: after.ducks,
          duckLeft: after.kit.duckLeft,
          cues: after.cues.slice(-(after.cueN - before.cueN)),
        };
      });
      await t.waitFrames(3);
      t.expect(alertCheck.cues.some((c) => /^alert@-0\.4[56]/.test(c)), 'live incoming alert is panned: ' + JSON.stringify(alertCheck.cues));
      t.equal(alertCheck.afterDucks, alertCheck.beforeDucks + 1, 'live incoming alert ducks music once');
      t.expect(alertCheck.duckLeft > 0.2 && alertCheck.duckLeft <= 0.31, 'live alert duckLeft uses 300 ms window: ' + alertCheck.duckLeft);
      const warnVisible = await t.page.evaluate(() => {
        const w = document.querySelector('.hud-warn');
        return !!w && !w.hidden && /INCOMING/.test(w.textContent || '');
      });
      t.equal(warnVisible, true, 'incoming HUD chevron is visible alongside alert cue');
      await saveShot(t, 'w3-b14-live-alert');

      // 5. Sound Off parity: zero audio cues while visible refusal & navigation stay intact
      await freshBootUnlock(t, { sound: false });
      const offStart = (await t.state()).audio;
      t.equal(offStart.on, false, 'Sound Off setting active');
      t.expect(offStart.mix.master <= 0.01, 'Sound Off master gain muted: ' + offStart.mix.master);
      if (mobile) await t.page.locator('[data-act="quick"]').tap();
      else await t.page.locator('[data-act="quick"]').click();
      await t.page.waitForFunction(() => document.body.dataset.screen === 'teams', null, { timeout: 5000 });
      const lockedOff = t.page.locator('[data-act="locked"]').first();
      await lockedOff.scrollIntoViewIfNeeded();
      await lockedOff.click({ force: true });
      await t.waitFrames(3);
      const offDom = await t.page.evaluate(() => ({
        note: document.querySelector('#menu-note')?.textContent?.trim() || '',
        resp: document.querySelector('[data-ui-resp="refuse"]')?.dataset?.uiResp || null,
        cueN: window.__game.getState().audio.cueN,
      }));
      t.equal(offDom.cueN, offStart.cueN, 'Sound Off emits zero cues across accept and locked refusal');
      t.expect(offDom.note.length > 5 && offDom.resp === 'refuse',
        'Sound Off keeps visible refusal note & state intact: ' + JSON.stringify(offDom));
      await saveShot(t, 'w3-b14-muted-refuse');

      // 6. Real hosted score control (High Scores button on Records from scoreboard.js) uses same accept vocabulary (confirm:false)
      await t.page.evaluate(() => localStorage.clear());
      const { f, send } = await mountHostedScoreParent(t.page, gameUrl);
      // Clicking Records is both a real audio-unlock gesture and opens the screen where scoreboard.js mounts High Scores
      const recBtn = f.locator('[data-act="records"]');
      await recBtn.scrollIntoViewIfNeeded();
      if (mobile) await recBtn.tap(); else await recBtn.click();
      await f.waitForFunction(() => document.body.dataset.screen === 'records' && window.__game.getState().audio.ctx === 'running', null, { timeout: 8000 });
      const scoreBtn = f.locator('[data-score="open"]');
      await scoreBtn.waitFor({ state: 'visible', timeout: 5000 });
      await scoreBtn.scrollIntoViewIfNeeded();
      const scBefore = await f.evaluate(() => window.__game.getState().audio.cueN);
      if (mobile) await scoreBtn.tap(); else await scoreBtn.click();
      await t.page.waitForFunction(() => window.received.some((m) => m.type === 'open'), null, { timeout: 5000 });
      const scCues = await f.evaluate((n) => {
        const a = window.__game.getState().audio;
        return a.cues.slice(-(a.cueN - n));
      }, scBefore);
      t.expect(scCues.includes('confirm:false'), 'hosted High Scores control plays confirm:false: ' + JSON.stringify(scCues));
      await send('closed');
      await t.page.goto(gameUrl);
      await t.waitIdle(12000);
    },
  },
  {
    name: 'W3-B14 W4-S4-06 / W4-S5-02 (tr_audio_contours & sonic-stud-controls): Chromium OfflineAudioContext peak bands, mono contour separation across repeats & full-volume headroom',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(12000);
      const specs = [
        ['menu', [], 0.12, 0.30],
        ['tick', [], 0.12, 0.30],
        ['refuse', [], 0.12, 0.30],
        ['confirm:accept', [false], 0.12, 0.30],
        ['confirm:back', [true], 0.12, 0.30],
        ['alert', [], 0.20, 0.45],
      ];
      const stats = {};
      for (const [label, args, lo, hi] of specs) {
        const cueName = label.startsWith('confirm') ? 'confirm' : label;
        const peaks = [];
        const fullCentroids = [];
        const earlyCentroids = [];
        const lateCentroids = [];
        const earlyRms = [];
        const lateRms = [];
        for (let i = 0; i < 6; i++) {
          const r = await render(t, 'cue:' + cueName, 0.35, true, args, 0.6);
          peaks.push(r.peak);
          fullCentroids.push(wavWindowStats(r.wav, 0.004, 1024).centroid);
          // Measure damped resonant bodies right after each 22 ms contact click decays
          const eWin = cueName === 'alert' ? wavWindowStats(r.wav, 0.012, 512) : wavWindowStats(r.wav, 0.020, 512);
          const lWin = cueName === 'alert' ? wavWindowStats(r.wav, 0.088, 1024) : wavWindowStats(r.wav, 0.072, 512);
          earlyCentroids.push(eWin.centroid);
          lateCentroids.push(lWin.centroid);
          earlyRms.push(eWin.rms);
          lateRms.push(lWin.rms);
        }
        t.expect(peaks.every((p) => p >= lo && p <= hi), `${label} peaks [${peaks.join(', ')}] within [${lo}, ${hi}]`);
        stats[label] = {
          peaks,
          minFull: Math.min(...fullCentroids),
          maxFull: Math.max(...fullCentroids),
          earlyCentroids,
          lateCentroids,
          medEarlyRms: earlyRms.slice().sort((a, b) => a - b)[3],
          medLateRms: lateRms.slice().sort((a, b) => a - b)[3],
        };
      }

      // Mono spectral contour checks across all 6 repeats:
      t.expect(stats.refuse.maxFull < stats.tick.minFull * 0.72,
        `refuse mono centroid max (${Math.round(stats.refuse.maxFull)} Hz) stays far below tick min (${Math.round(stats.tick.minFull)} Hz)`);
      for (let i = 0; i < 6; i++) {
        t.expect(stats['confirm:accept'].lateCentroids[i] > stats['confirm:accept'].earlyCentroids[i] * 1.15,
          `confirm:accept repeat ${i} rises (${Math.round(stats['confirm:accept'].earlyCentroids[i])} -> ${Math.round(stats['confirm:accept'].lateCentroids[i])} Hz)`);
        t.expect(stats['confirm:back'].lateCentroids[i] < stats['confirm:back'].earlyCentroids[i] * 0.85,
          `confirm:back repeat ${i} falls (${Math.round(stats['confirm:back'].earlyCentroids[i])} -> ${Math.round(stats['confirm:back'].lateCentroids[i])} Hz)`);
      }
      const maxUiFull = Math.max(stats.menu.maxFull, stats.tick.maxFull, stats.refuse.maxFull, stats['confirm:accept'].maxFull, stats['confirm:back'].maxFull);
      t.expect(stats.alert.minFull > maxUiFull * 1.25,
        `alert mono centroid min (${Math.round(stats.alert.minFull)} Hz) clears all UI cues max (${Math.round(maxUiFull)} Hz)`);
      for (let i = 0; i < 6; i++) {
        t.expect(stats.alert.lateCentroids[i] < stats.alert.earlyCentroids[i] * 0.85,
          `alert repeat ${i} descends (${Math.round(stats.alert.earlyCentroids[i])} -> ${Math.round(stats.alert.lateCentroids[i])} Hz)`);
      }
      t.expect(stats.alert.medLateRms > stats.alert.medEarlyRms * 0.65,
        `alert carries sustained asymmetric second pulse (late RMS ${stats.alert.medLateRms.toFixed(4)} vs early ${stats.alert.medEarlyRms.toFixed(4)})`);

      // Full-volume (vol = 1) non-clipping check for all 5 cues + stacked mix with finish + boost + alert + hit
      for (const [label, args] of specs) {
        const cueName = label.startsWith('confirm') ? 'confirm' : label;
        const rFull = await render(t, 'cue:' + cueName, 0.5, false, args, 1);
        t.expect(rFull.peak < 0.95, `${label} full volume peak ${rFull.peak} < 0.95`);
      }
      const stackedMix = await render(t, 'mix:rag', 5, false, [1, [['finish', 1.0, 1], ['boost', 1.1, 'hot'], ['alert', 1.2], ['hit', 1.3]], true], 1);
      t.expect(stackedMix.peak < 0.95, `full-volume stacked finish+boost+alert+hit mix peak ${stackedMix.peak} < 0.95`);
    },
  },
  {
    name: 'W3-B14 W4-S4-06 / W4-S5-04 (tr_audio_duck & sonic-duck-duration): offline & live 300ms/570ms ducking, overlap protection, rival non-stealing, and Music Off / Sound Off mid-duck safety',
    viewports: ['desktop'],
    async run(t) {
      await freshBootUnlock(t);

      // 1. Offline Chromium OfflineAudioContext gain-schedule verification
      const offlineDuck = await t.page.evaluate(async () => {
        const OC = window.OfflineAudioContext;
        const origCreateGain = OC.prototype.createGain;
        const probe = async (cues, vol = 0.6) => {
          const logs = [];
          OC.prototype.createGain = function (...a) {
            const g = origCreateGain.apply(this, a);
            const evs = [];
            const origTgt = g.gain.setTargetAtTime.bind(g.gain);
            const origCan = g.gain.cancelScheduledValues.bind(g.gain);
            g.gain.setTargetAtTime = (v, tm, tc) => { evs.push(['tgt', +v.toFixed(4), +tm.toFixed(3), +tc.toFixed(3)]); return origTgt(v, tm, tc); };
            g.gain.cancelScheduledValues = (tm) => { evs.push(['can', +tm.toFixed(3)]); return origCan(tm); };
            logs.push(evs);
            return g;
          };
          try {
            const res = await window.__game.audioRender('mix:rag', 4, false, [0, cues, true], vol);
            const duckLog = logs.find((e) => e.some((x) => x[0] === 'tgt' && x[1] < 0.6 && x[1] > 0.4 && x[3] === 0.02)) || [];
            return { peak: res.peak, duckLog };
          } finally {
            OC.prototype.createGain = origCreateGain;
          }
        };
        return {
          hit: await probe([['hit', 1.0]]),
          alert: await probe([['alert', 1.0]]),
          overlapDefault: await probe([['finish', 1.0, 1], ['boost', 1.1, 'hot']], 0.6),
          overlapFull: await probe([['finish', 1.0, 1], ['boost', 1.1, 'hot']], 1.0),
        };
      });

      const tgts = (log) => log.filter((e) => e[0] === 'tgt');
      const hitT = tgts(offlineDuck.hit.duckLog);
      t.expect(hitT.length === 2 && hitT[0][2] === 1 && Math.abs(hitT[0][1] - 0.5012) < 0.005 && hitT[1][2] === 1.3 && hitT[1][1] === 1,
        'offline hit schedules 6 dB dip at 1.0 and 300 ms restore at 1.30: ' + JSON.stringify(hitT));
      const alertT = tgts(offlineDuck.alert.duckLog);
      t.expect(alertT.length === 2 && alertT[0][2] === 1 && alertT[1][2] === 1.3 && alertT[1][1] === 1,
        'offline alert schedules 6 dB dip at 1.0 and 300 ms restore at 1.30: ' + JSON.stringify(alertT));
      const ovT = tgts(offlineDuck.overlapDefault.duckLog);
      t.expect(ovT.length === 2 && ovT[0][2] === 1 && ovT[1][2] === 1.57 && ovT[1][1] === 1,
        'offline finish@1.0 + boost@1.1 preserves single 570 ms restore at 1.57 (not 1.40): ' + JSON.stringify(ovT));
      t.expect(offlineDuck.overlapDefault.peak < 0.95 && offlineDuck.overlapFull.peak < 0.95,
        `offline finish+boost overlap stays < 0.95 (default ${offlineDuck.overlapDefault.peak}, full ${offlineDuck.overlapFull.peak})`);

      // 2. Live AudioContext race ducking (atomic evaluate reads avoid SwiftShader CPU frame latency between trigger and read)
      await t.game('newGame', { track: 'bathhouse-row', laps: 1, seed: 12, paused: true });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(3);

      // hit -> 300 ms duck
      const liveHit = await t.page.evaluate(() => {
        const before = window.__game.getState().audio.ducks;
        window.__game.act('hit');
        const after = window.__game.getState().audio;
        return { before, ducks: after.ducks, duckLeft: after.kit.duckLeft };
      });
      t.equal(liveHit.ducks, liveHit.before + 1, 'live hit increments ducks once');
      t.expect(liveHit.duckLeft > 0.25 && liveHit.duckLeft <= 0.31, 'live hit duckLeft in 300 ms window: ' + liveHit.duckLeft);
      await t.page.waitForTimeout(360);
      t.equal((await t.state()).audio.kit.duckLeft, 0, 'hit duck expires after 300 ms');

      // panned incoming alert -> 300 ms duck
      const liveAlert = await t.page.evaluate(() => {
        const before = window.__game.getState().audio.ducks;
        window.__game.act('event', { type: 'incoming', by: 'duck', side: -0.7, dist: 16 });
        const after = window.__game.getState().audio;
        return { before, ducks: after.ducks, duckLeft: after.kit.duckLeft };
      });
      t.equal(liveAlert.ducks, liveAlert.before + 1, 'live panned alert increments ducks once');
      t.expect(liveAlert.duckLeft > 0.25 && liveAlert.duckLeft <= 0.31, 'live panned alert duckLeft in 300 ms window: ' + liveAlert.duckLeft);
      await t.page.waitForTimeout(360);
      t.equal((await t.state()).audio.kit.duckLeft, 0, 'alert duck expires after 300 ms');

      // nearby rival hit & boost -> ZERO ducks
      const rivalCheck = await t.page.evaluate(() => {
        const st = window.__game.getState();
        const me = st.race.karts[st.race.player];
        const rival = st.race.karts.find((k) => k.id !== me.id);
        const before = st.audio.ducks;
        window.__game.setState({ kart: { id: rival.id, s: me.s + 6, d: 2 } });
        window.__game.act('event', { type: 'fumble' }, rival.id);
        window.__game.act('event', { type: 'boost', kind: 'hot' }, rival.id);
        const after = window.__game.getState().audio;
        return { before, ducks: after.ducks, duckLeft: after.kit.duckLeft };
      });
      t.equal(rivalCheck.ducks, rivalCheck.before, 'nearby rival hit and boost do not steal music ducking');
      t.equal(rivalCheck.duckLeft, 0, 'nearby rival events leave duckLeft at 0');

      // Real 1-lap finish (570 ms) + boost overlap shortly after (MUST preserve 570 ms deadline and NOT double-count ducks)
      const finishOverlap = await t.page.evaluate(async () => {
        const A = window.TR_APP.App, r = A.race, tr = A.track, k = r.karts[r.player];
        const p = tr.point(tr.length - 0.02, 0);
        Object.assign(k, { x: p.x, y: p.y, z: p.z, s: tr.length - 0.02, lap: 1, lapMax: 1, cpNext: tr.cps.length, vf: 18 });
        const before = window.__game.getState().audio.ducks;
        window.__game.act('input', { push: 1, steer: 0, hop: false, brake: false });
        window.__game.step(8);
        const fin = window.__game.getState().audio;
        // Wait ~80 ms inside the same page context (stays well inside 570 ms while proving later boost never shortens or double-counts)
        await new Promise((res) => setTimeout(res, 80));
        const preBoost = window.__game.getState().audio;
        window.__game.act('event', { type: 'boost', kind: 'hot' });
        const postBoost = window.__game.getState().audio;
        return {
          before,
          finCues: fin.cues.slice(-5),
          finDucks: fin.ducks,
          finDuckLeft: fin.kit.duckLeft,
          preBoostDuckLeft: preBoost.kit.duckLeft,
          postBoostDucks: postBoost.ducks,
          postBoostDuckLeft: postBoost.kit.duckLeft,
        };
      });
      t.expect(finishOverlap.finCues.some((c) => /^finish:/.test(c)), 'crossing line fires finish cue: ' + JSON.stringify(finishOverlap.finCues));
      t.expect(finishOverlap.finDucks >= finishOverlap.before + 1, 'live finish increments ducks');
      t.expect(finishOverlap.finDuckLeft > 0.5 && finishOverlap.finDuckLeft <= 0.58,
        'live finish holds 570 ms duck window: ' + finishOverlap.finDuckLeft);
      if (finishOverlap.preBoostDuckLeft > 0.31) {
        t.equal(finishOverlap.postBoostDucks, finishOverlap.finDucks, 'boost inside finish duck does NOT double-count ducks');
        t.expect(finishOverlap.postBoostDuckLeft > 0.31 && finishOverlap.postBoostDuckLeft <= finishOverlap.preBoostDuckLeft + 0.01,
          `boost inside finish duck preserves remaining 570 ms deadline (${finishOverlap.preBoostDuckLeft} -> ${finishOverlap.postBoostDuckLeft})`);
      }
      await t.page.waitForTimeout(600);

      // Cup trophy -> 570 ms duck + Music Off mid-duck safety (continue cup cleanly from Title)
      await t.game('scene', 'title');
      await t.waitFrames(2);
      await t.page.evaluate((c) => localStorage.setItem('hsg-tub-rally-cup-v1', JSON.stringify(c)), cupFixture(3, 1));
      await t.game('act', 'menu', 'continueCup');
      await t.waitFrames(2);
      const trophyMusicOff = await t.page.evaluate(async () => {
        const before = window.__game.getState().audio.ducks;
        await window.__game.act('menu', 'trophy');
        const atTrophy = window.__game.getState().audio;
        window.__game.act('menu', 'set', { k: 'music', v: 'false' });
        const afterOff = window.__game.getState().audio;
        return {
          before,
          trophyDucks: atTrophy.ducks,
          trophyDuckLeft: atTrophy.kit.duckLeft,
          musicAfterOff: afterOff.music,
          duckLeftAfterOff: afterOff.kit.duckLeft,
        };
      });
      t.equal(trophyMusicOff.trophyDucks, trophyMusicOff.before + 1, 'trophy fanfare ducks music once');
      t.expect(trophyMusicOff.trophyDuckLeft > 0.5 && trophyMusicOff.trophyDuckLeft <= 0.58,
        'trophy holds 570 ms duck window: ' + trophyMusicOff.trophyDuckLeft);
      t.equal(trophyMusicOff.musicAfterOff, false, 'Music switched Off mid-duck');
      t.equal(trophyMusicOff.duckLeftAfterOff, 0, 'Music Off mid-duck clears duckLeft immediately');
      await t.page.waitForTimeout(700);
      const laterMusicOff = (await t.state()).audio;
      t.expect(laterMusicOff.kit.music <= 0.01 && laterMusicOff.kit.duckLeft === 0,
        'Music stays silent past old 570 ms deadline: ' + JSON.stringify(laterMusicOff.kit));

      // Sound Off mid-duck safety
      await t.game('act', 'menu', 'set', { k: 'music', v: 'true' });
      await t.game('newGame', { track: 'bathhouse-row', seed: 12, paused: true });
      await t.game('act', 'skipCountdown');
      await t.waitFrames(3);
      const soundOffMid = await t.page.evaluate(() => {
        window.__game.act('hit');
        const activeLeft = window.__game.getState().audio.kit.duckLeft;
        window.__game.act('menu', 'set', { k: 'sound', v: 'false' });
        const cleared = window.__game.getState().audio;
        return { activeLeft, clearedLeft: cleared.kit.duckLeft, on: cleared.on };
      });
      t.expect(soundOffMid.activeLeft > 0.2, 'fresh hit duck active before Sound Off: ' + soundOffMid.activeLeft);
      t.equal(soundOffMid.clearedLeft, 0, 'Sound Off mid-duck clears duckLeft immediately');
      await t.page.waitForTimeout(500);
      const laterSoundOff = (await t.state()).audio;
      t.equal(laterSoundOff.on, false, 'Sound remains Off');
      t.expect(laterSoundOff.mix.master <= 0.01 && laterSoundOff.kit.duckLeft === 0,
        'Sound Off master gain stays muted past old deadline: ' + JSON.stringify(laterSoundOff.mix));
    },
  },
];
