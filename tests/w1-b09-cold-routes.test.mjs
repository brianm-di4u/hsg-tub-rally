// W1-B09 (W3-P-N01): Cold-entry route byte verification (HTTP & file://) including hs-mountain Time Trial,
// zero external requests, lossless landmark placement, and offline pure-JS decoding without DecompressionStream.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CAP = Math.floor(2.2 * 1024 * 1024); // 2,306,867 bytes

function urlToLocalBytes(u) {
  let pathname = '';
  try {
    pathname = new URL(u).pathname;
  } catch { return null; }
  const clean = decodeURIComponent(pathname).replace(/^\/+/, '');
  const rel = clean === '' ? 'index.html' : clean;
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return { rel, bytes: fs.statSync(full).size };
}

export const tests = [
  {
    name: 'W3-P-N01: cold-entry routes stay <= 2,306,867 raw bytes with landmarks, tips, and par intact',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const routes = [
        { label: 'hs-mountain-timetrial', opts: { mode: 'timetrial', track: 'hs-mountain', count: 1, classId: 'scald' }, wantLandmarks: ['tower', 'pagoda'], wantPar: true },
        { label: 'park-avenue-quick', opts: { mode: 'quick', track: 'park-avenue' }, wantLandmarks: ['arlington', 'vapors'], wantPar: false },
        { label: 'bathhouse-row-row', opts: { mode: 'row', track: 'bathhouse-row', heatTeams: ['engine-six', 'lather-linen'], team: 'engine-six', label: 'Semifinal' }, wantLandmarks: ['fordyce', 'maurice'], wantPar: false },
        { label: 'hill-wheatley-battle', opts: { mode: 'battle', track: 'hill-wheatley' }, wantLandmarks: [], wantPar: false },
      ];
      for (const route of routes) {
        const seen = new Map();
        const external = [];
        const onReq = (req) => {
          const u = req.url();
          if (u.startsWith('data:') || u.startsWith('blob:')) return;
          const info = urlToLocalBytes(u);
          if (!info) { external.push(u); return; }
          seen.set(info.rel, info.bytes);
        };
        t.page.on('request', onReq);
        try {
          await t.reload();
          await t.waitIdle(12000);
          // Fresh profile with tips enabled
          await t.page.evaluate(() => { try { localStorage.clear(); } catch {} });
          await t.game('newGame', { ...route.opts, seed: 7, paused: true });
          await t.waitIdle(12000);
          await t.game('step', 210);
          await t.waitFrames(3);
          const s = await t.state();
          const placed = await t.game('act', 'landmarks');
          let rawTotal = 0;
          for (const b of seen.values()) rawTotal += b;
          t.log(`${route.label}: ${rawTotal} B (${seen.size} unique files, cap ${CAP} B), placed=${JSON.stringify(placed)}`);
          t.equal(external, [], `${route.label}: zero external requests`);
          t.expect(rawTotal > 1500000 && rawTotal <= CAP, `${route.label} cold unique raw bytes ${rawTotal} <= ${CAP}`);
          t.equal(s.race.phase, 'race', `${route.label} reached playable race phase`);
          for (const lm of route.wantLandmarks) {
            t.expect(placed.some((id) => id.includes(lm)), `${route.label} placed landmark ${lm}`);
          }
          if (route.wantPar) t.expect(!!s.par && s.par.total > 0, `${route.label} loaded real par ghost`);
          if (route.label === 'hs-mountain-timetrial' || route.label === 'park-avenue-quick') {
            await t.shot('b09-cold-' + route.label);
          }
        } finally {
          t.page.off('request', onReq);
        }
      }
    },
  },
  {
    name: 'W3-P-N01: file:// offline launch decodes compressed model packs without DecompressionStream',
    fileUrl: true,
    viewports: ['desktop'],
    async run(t) {
      await t.page.addInitScript(() => {
        try { delete window.DecompressionStream; } catch {}
        try { Object.defineProperty(window, 'DecompressionStream', { configurable: true, value: undefined }); } catch {}
      });
      await t.reload();
      await t.waitIdle(12000);
      const hasDS = await t.page.evaluate(() => typeof window.DecompressionStream);
      t.equal(hasDS, 'undefined', 'native DecompressionStream disabled to exercise pure-JS fallback');
      for (const entry of [
        { opts: { mode: 'timetrial', track: 'hs-mountain', count: 1, classId: 'scald' }, want: ['tower', 'pagoda'], par: true },
        { opts: { mode: 'quick', track: 'bathhouse-row' }, want: ['fordyce', 'maurice', 'quapaw', 'arlington'], par: false },
        { opts: { mode: 'quick', track: 'park-avenue' }, want: ['arlington', 'vapors'], par: false },
      ]) {
        await t.game('newGame', { ...entry.opts, paused: true, seed: 4 });
        await t.waitIdle(12000);
        await t.game('step', 210);
        await t.waitFrames(2);
        const s = await t.state();
        const placed = await t.game('act', 'landmarks');
        t.equal(s.race.phase, 'race', `file:// ${entry.opts.track} runs cleanly`);
        for (const lm of entry.want) {
          t.expect(placed.some((id) => id.includes(lm)), `file:// ${entry.opts.track} placed ${lm}`);
        }
        if (entry.par) t.expect(!!s.par && s.par.total > 0, `file:// ${entry.opts.track} loaded par ghost`);
      }
      await t.shot('b09-fileurl-no-ds-mountain');
    },
  },
];
