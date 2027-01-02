import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../assets/par-ghosts.js';
import { DT } from '../src/js/sim/race.js';
import { fmtTime, pauseSnapshot } from '../src/js/ui/hud.js';
import { pixelText } from '../src/js/ui/pixelfont.js';
import { Screens, finishTime } from '../src/js/ui/screens.js';
import { raceScore } from '../src/js/scoreboard.js';
import { createSaveWriter, DEFAULT_SAVE } from '../src/js/save.js';
import { TRACKS } from '../src/js/data/tracks.js';
import { medalTimes, medalTargets, parOf } from '../src/js/sim/medals.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COURSES = TRACKS.filter((t) => !t.arena);

function acc(n) {
  let t = 0;
  for (let i = 0; i < n; i++) t += DT;
  return t;
}

function renderScreenHtml(screenName, app, data) {
  let html = '';
  const cls = new Set();
  const stub = () => ({
    className: '', style: {}, dataset: {}, hidden: false,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, focus() {}, scrollIntoView() {}, after() {}, append() {},
  });
  const root = {
    ...stub(),
    get firstElementChild() { return null; },
    set innerHTML(v) { html = v; },
    get innerHTML() { return html; },
    set className(v) { cls.clear(); String(v).split(/\s+/).forEach((c) => cls.add(c)); },
    get className() { return [...cls].join(' '); },
  };
  const prevDoc = globalThis.document, prevWin = globalThis.window;
  globalThis.document = { body: { dataset: {} }, getElementById: () => null, createElement: () => stub(), activeElement: null };
  globalThis.window = { addEventListener() {}, matchMedia: () => ({ matches: false }) };
  try {
    const sc = new Screens(root, app);
    sc.show(screenName, data);
    return html;
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
}

test('W5-S4-05 (motion-clock-carry & s2-clock): fmtTime and finishTime carry centiseconds/ms before splitting across 0..84005 60Hz ticks and edge inputs', () => {
  // Unknown / invalid / negative handling preserved
  for (const bad of [null, undefined, NaN, Infinity, -Infinity, '', 'abc']) {
    assert.equal(fmtTime(bad), '-:--.--', `fmtTime(${String(bad)})`);
    assert.equal(finishTime(bad), '–', `finishTime(${String(bad)})`);
  }
  for (const z of [-5, -0.01, -0, 0]) {
    assert.equal(fmtTime(z), '0:00.00', `fmtTime(${z})`);
    assert.equal(finishTime(z), '0:00.000', `finishTime(${z})`);
  }

  // Exact rollover boundary values (including 9.999 s, 59.999 s, 119.999 s, 599.999 s, 1399.999 s)
  const boundaryCases = [
    [9.994, '0:09.99', '0:09.994'],
    [9.999, '0:10.00', '0:09.999'],
    [9.9999, '0:10.00', '0:10.000'],
    [59.994, '0:59.99', '0:59.994'],
    [59.995, '1:00.00', '0:59.995'],
    [59.999, '1:00.00', '0:59.999'],
    [59.9999, '1:00.00', '1:00.000'],
    [69.999, '1:10.00', '1:09.999'],
    [119.999, '2:00.00', '1:59.999'],
    [129.999, '2:10.00', '2:09.999'],
    [599.999, '10:00.00', '9:59.999'],
    [1399.999, '23:20.00', '23:19.999'],
    [1400, '23:20.00', '23:20.000'],
  ];
  for (const [val, expFmt, expFin] of boundaryCases) {
    assert.equal(fmtTime(val), expFmt, `fmtTime(${val})`);
    assert.equal(finishTime(val), expFin, `finishTime(${val})`);
  }

  // Exhaustive 60 Hz accumulation from tick 0 through 84,005 (past 1,400,000 ms Quick upper limit)
  const reFmt = /^\d+:[0-5]\d\.\d\d$/;
  const reFin = /^\d+:[0-5]\d\.\d\d\d$/;
  let t = 0;
  let prevMin = 0;
  let prevCs = 0;
  const minTransitions = [];
  for (let i = 0; i <= 84005; i++) {
    const f = fmtTime(t);
    const fin = finishTime(t);
    assert.match(f, reFmt, `tick ${i} (${t}): invalid fmtTime ${f}`);
    assert.match(fin, reFin, `tick ${i} (${t}): invalid finishTime ${fin}`);
    assert.ok(!f.includes(':60') && !f.includes(':010'), `tick ${i}: bad rollover ${f}`);
    assert.ok(!fin.includes(':60') && !fin.includes(':010'), `tick ${i}: bad finish rollover ${fin}`);
    const [mStr, secStr] = f.split(':');
    const [sStr, csStr] = secStr.split('.');
    const m = Number(mStr), cs = (m * 60 + Number(sStr)) * 100 + Number(csStr);
    assert.ok(cs >= prevCs, `tick ${i}: centiseconds must not go backwards (${cs} < ${prevCs})`);
    if (m !== prevMin) {
      assert.equal(m, prevMin + 1, `tick ${i}: minute increments by +1 once (${prevMin} -> ${m})`);
      minTransitions.push([i, m]);
      prevMin = m;
    }
    prevCs = cs;
    t += DT;
  }
  assert.equal(minTransitions.length, 23, '23 exact minute rollovers in 0..84005 ticks');
  for (let k = 1; k <= 23; k++) {
    assert.deepEqual(minTransitions[k - 1], [3600 * k, k], `minute ${k} occurs exactly at tick ${3600 * k}`);
  }

  // Previous / boundary / next accumulated steps near 10, 60, 70, 120, 130, 600, 1380, 1390, 1400 s
  const stepChecks = [
    [599, '0:09.98', '0:09.983'], [600, '0:10.00', '0:10.000'], [601, '0:10.02', '0:10.017'],
    [3599, '0:59.98', '0:59.983'], [3600, '1:00.00', '1:00.000'], [3601, '1:00.02', '1:00.017'],
    [4199, '1:09.98', '1:09.983'], [4200, '1:10.00', '1:10.000'], [4201, '1:10.02', '1:10.017'],
    [7199, '1:59.98', '1:59.983'], [7200, '2:00.00', '2:00.000'], [7201, '2:00.02', '2:00.017'],
    [7799, '2:09.98', '2:09.983'], [7800, '2:10.00', '2:10.000'], [7801, '2:10.02', '2:10.017'],
    [35999, '9:59.98', '9:59.983'], [36000, '10:00.00', '10:00.000'], [36001, '10:00.02', '10:00.017'],
    [82799, '22:59.98', '22:59.983'], [82800, '23:00.00', '23:00.000'], [82801, '23:00.02', '23:00.017'],
    [83399, '23:09.98', '23:09.983'], [83400, '23:10.00', '23:10.000'], [83401, '23:10.02', '23:10.017'],
    [83999, '23:19.98', '23:19.983'], [84000, '23:20.00', '23:20.000'], [84001, '23:20.02', '23:20.017'],
  ];
  for (const [n, expFmt, expFin] of stepChecks) {
    const val = acc(n);
    assert.equal(fmtTime(val), expFmt, `acc(${n}) fmtTime`);
    assert.equal(finishTime(val), expFin, `acc(${n}) finishTime`);
  }

  // Water Fight countdown (150 - acc(i)) never emits :60 or :010
  for (const [elapsedTicks, exp] of [[0, '2:30.00'], [1200, '2:10.00'], [1800, '2:00.00'], [4800, '1:10.00'], [5400, '1:00.00'], [8400, '0:10.00'], [9000, '0:00.00']]) {
    assert.equal(fmtTime(Math.max(0, 150 - acc(elapsedTicks))), exp, `Water Fight countdown at ${elapsedTicks}`);
  }
});

test('W5-S4-05 (rally-clock & s2-clock): Results, Row, Records, Daily, Courses, Pause snapshot, pixelText widths, saves, and exact board ms', () => {
  const t10 = 9.999, t60Raw = 59.999, t3600 = acc(3600), t4200 = acc(4200), t7200 = acc(7200), t7800 = acc(7800), tMax = acc(84000);

  // 1) Pixel-font canvas widths stay strictly constant across all 7-char rollovers (and all 8-char rollovers)
  const makeCanvas = () => ({ width: 0, height: 0, getContext: () => ({ clearRect() {}, fillRect() {}, fillStyle: '' }) });
  const w7 = new Set();
  for (const v of [0, t10, t60Raw, acc(599), acc(600), acc(601), acc(3599), t3600, acc(3601), acc(4199), t4200, acc(4201), acc(7199), t7200, acc(7201), acc(7799), t7800, acc(7801), acc(35999)]) {
    const c = pixelText(fmtTime(v), { scale: 3, canvas: makeCanvas() });
    w7.add(`${c.width}x${c.height}`);
  }
  assert.deepEqual([...w7], ['129x30'], 'every 0:00.00..9:59.98 time keeps exact 129x30 pixel canvas (zero extra-digit width jump)');
  const w8 = new Set();
  for (const v of [acc(36000), acc(82800), acc(83400), acc(83999), tMax, acc(84001), 1399.999]) {
    const c = pixelText(fmtTime(v), { scale: 3, canvas: makeCanvas() });
    w8.add(`${c.width}x${c.height}`);
  }
  assert.deepEqual([...w8], ['147x30'], 'every 10:00.00..23:20.02 time keeps exact 147x30 pixel canvas');

  // 2) Pause snapshot uses carried fmtTime
  for (const [val, exp] of [[t10, '0:10.00'], [t60Raw, '1:00.00'], [t3600, '1:00.00'], [t4200, '1:10.00'], [t7200, '2:00.00'], [t7800, '2:10.00'], [tMax, '23:20.00']]) {
    const race = {
      mode: 'quick', phase: 'race', time: val, laps: 3, player: 0, noItems: false,
      karts: [{ place: 1, lap: 2, finished: false, finishT: null, water: { gal: 20 }, items: { towel: true, mat: true, soap: true, loofah: true }, state: 'run', held: null, shield: 0, task: null }],
    };
    const snap = pauseSnapshot(race, {});
    assert.ok(snap.includes(`Clock ${exp}`), `pauseSnapshot(${val}) includes Clock ${exp}: ${snap}`);
    assert.ok(!snap.includes(':60') && !snap.includes(':010'), `pauseSnapshot has no bad rollover: ${snap}`);
  }

  // 3) Screens HTML: Results (ordinary + Daily + Trial), Row Result, Records, Daily, Courses
  const sv = DEFAULT_SAVE();
  sv.bests = {
    'bathhouse-row': { soak: { race: t3600, lap: t10, team: 'engine-six', cls: 'soak' }, scald: { race: t4200, lap: t60Raw, team: 'engine-six', cls: 'scald' } },
    'park-avenue': { soak: { race: t7200, lap: t3600, team: 'engine-six', cls: 'soak' } },
    'bridge-street': { soak: { race: t7800, lap: t4200, team: 'engine-six', cls: 'soak' } },
    'hs-mountain': { boil: { race: tMax, lap: t7800, team: 'engine-six', cls: 'boil' } },
  };
  sv.trial = {
    'bathhouse-row': { race: t7200, lap: t3600, medal: 3 },
    'park-avenue': { race: t7800, lap: t4200, medal: 2 },
  };
  sv.daily = { '2026-12-16': { track: 'bathhouse-row', team: 'engine-six', place: 1, time: t4200 } };
  const app = { save: sv, flow: { mode: 'quick', classId: 'soak', team: 'engine-six' }, reducedMotion: false };

  const recHtml = renderScreenHtml('records', app, { courses: COURSES, today: '2026-12-16', streak: 1 });
  for (const exp of ['0:10.00', '1:00.00', '1:10.00', '2:00.00', '2:10.00', '23:20.00']) {
    assert.ok(recHtml.includes(exp), `Records renders ${exp}`);
  }
  assert.ok(!recHtml.includes(':60') && !recHtml.includes(':010'), 'Records has zero :60 or :010 rollovers');

  const resHtml = renderScreenHtml('results', app, {
    results: [
      { place: 1, team: 'engine-six', human: true, time: t3600, gal: 20, clean: true, eligible: true, points: 11 },
      { place: 2, team: 'lather-linen', human: false, time: t4200, gal: 18, clean: true, eligible: true, points: 9 },
      { place: 3, team: 'velvet-mob', human: false, time: t7200, gal: 16, clean: true, eligible: true, points: 7 },
      { place: 4, team: 'bubble-patrol', human: false, time: t7800, gal: 14, clean: true, eligible: true, points: 6 },
    ],
    laps: 3, trackName: 'Bathhouse Row', classId: 'soak', mode: 'quick',
    daily: { date: '2026-12-16', place: 1, time: t3600, better: true, streak: 1, local: { place: 1, time: t4200 } },
    trial: { medal: 2, times: { gold: t3600, silver: t4200, bronze: t7200 }, targets: { gold: t3600, silver: t4200, bronze: t7200 }, staffTime: t3600, lap: t10, parLap: t60Raw, laps: [t10, t3600, t4200] },
  });
  for (const exp of ['1:00.000', '1:10.000', '2:00.000', '2:10.000', '0:10.00', '1:00.00', '1:10.00']) {
    assert.ok(resHtml.includes(exp), `Results renders ${exp}`);
  }
  assert.ok(!resHtml.includes(':60') && !resHtml.includes(':010'), 'Results has zero :60 or :010 rollovers');

  const rowHtml = renderScreenHtml('rowResult', app, {
    results: [
      { place: 1, team: 'engine-six', human: true, time: t3600, gal: 18, items: 4, dq: null },
      { place: 2, team: 'lather-linen', human: false, time: t4200, gal: 16, items: 4, dq: null },
    ],
    title: 'SEMIFINAL', msg: 'Heat result', next: { act: 'rowFinal', label: 'Race the final' }, stops: 3,
  });
  assert.ok(rowHtml.includes('1:00.000') && rowHtml.includes('1:10.000'), 'Row result renders 1:00.000 and 1:10.000');
  assert.ok(!rowHtml.includes(':60') && !rowHtml.includes(':010'), 'Row result has zero :60 or :010 rollovers');

  // 4) Scoreboard exact integer ms untouched across every boundary (59.999 -> 59999, acc(3600) -> 60000, acc(4200) -> 70000, acc(7200) -> 120000, acc(7800) -> 130000, acc(84000) -> 1400000)
  const makeQuick = (finishT, laps = 1) => {
    const karts = Array.from({ length: 8 }, (_, i) => ({
      id: i, team: ['engine-six', 'lather-linen', 'velvet-mob', 'bubble-patrol', 'trail-shredders', 'out-of-towners', 'steam-rangers', 'suds-posse'][i],
      human: i === 0, finished: true, finishT: i === 0 ? finishT : finishT + i + 1,
      lapTimes: Array(laps).fill(finishT / laps), water: { gal: 20, spilled: 0, cap: 42 },
    }));
    return {
      phase: 'done', mode: 'quick', trackId: 'bathhouse-row', classId: 'soak', laps, noItems: false,
      player: 0, karts, drivers: karts.map((k) => (k.human ? null : {})), finishOrder: karts.map((k) => k.id),
      results: karts.map((k, i) => ({ place: i + 1, kart: k.id, team: k.team, human: k.human, time: k.finishT, eligible: true, estimated: false, dq: null })),
    };
  };
  for (const [val, expMs] of [[t60Raw, 59999], [t3600, 60000], [t4200, 70000], [t7200, 120000], [t7800, 130000], [1399.999, 1399999], [tMax, 1400000]]) {
    const sc = raceScore(makeQuick(val, 1), {});
    assert.equal(sc?.board, 'quick-race');
    assert.equal(sc?.value, expMs, `quick-race ms for ${val} stays exact integer ${expMs}`);
  }
  assert.equal(raceScore(makeQuick(acc(84001), 1), {}), null, 'quick-race rejects > 1,400,000 ms');

  const makeRow = (finishT) => {
    const karts = [
      { id: 0, team: 'engine-six', human: true, finished: true, finishT, rowStarted: true, rowDist: 305, stopDone: { 0: true, 1: true, 2: true } },
      { id: 1, team: 'lather-linen', human: false, finished: true, finishT: finishT + 1, rowStarted: true, rowDist: 305, stopDone: { 0: true, 1: true, 2: true } },
    ];
    return {
      phase: 'done', mode: 'row', trackId: 'bathhouse-row', classId: 'soak', laps: 1, noItems: true,
      player: 0, karts, drivers: [null, {}], finishOrder: [0, 1],
      row: { stopsOn: true, len: 300.4, stops: [{}, {}, {}] },
      results: karts.map((k, i) => ({ place: i + 1, kart: k.id, team: k.team, human: k.human, time: k.finishT, eligible: true, estimated: false, dq: null })),
    };
  };
  for (const [val, expMs] of [[t10, 9999], [t60Raw, 59999], [t3600, 60000], [t4200, 70000], [t7200, 120000]]) {
    const sc = raceScore(makeRow(val), {});
    assert.equal(sc?.board, 'row');
    assert.equal(sc?.value, expMs, `row ms for ${val} stays exact integer ${expMs}`);
  }

  // 5) Raw stored record comparison preserved (59.999 still beats 60.000 even though both format to 1:00.00 in fmtTime)
  let stored = null;
  const w = createSaveWriter({ read: () => stored, write: (v) => { stored = v; }, backup: () => true, cupRead: null });
  const save = w.load();
  const r1 = w.commit(save, {
    race: {
      token: {}, won: true, spilled: 0,
      record: { track: 'bathhouse-row', finishT: t3600, value: { race: +t3600.toFixed(3), lap: 20, team: 'engine-six', cls: 'soak' } },
    },
  });
  assert.equal(r1.stored, true);
  assert.equal(save.bests['bathhouse-row'].soak.race, 60);
  const r2 = w.commit(save, {
    race: {
      token: {}, won: true, spilled: 0,
      record: { track: 'bathhouse-row', finishT: t60Raw, value: { race: +t60Raw.toFixed(3), lap: 19.999, team: 'engine-six', cls: 'soak' } },
    },
  });
  assert.equal(r2.stored, true);
  assert.equal(r2.recordAccepted, true, '59.999 s still beats 60.000 s by raw time despite identical 1:00.00 fmtTime display');
  assert.equal(save.bests['bathhouse-row'].soak.race, 59.999);

  // 6) Every par ghost and reachable medal target formats cleanly without :60 or :010
  for (const c of COURSES) {
    const par = parOf(c.id), mt = medalTimes(c.id), tg = medalTargets(c.id);
    for (const v of [par.total, par.lap, mt.gold, mt.silver, mt.bronze, tg.gold, tg.silver, tg.bronze]) {
      assert.match(fmtTime(v), /^\d+:[0-5]\d\.\d\d$/, `${c.id} par/medal ${v}`);
    }
  }

  // 7) CSS tabular-nums covers Results, Row, Records, Trial lines, Daily card, Course cards, and HUD effects
  const css = fs.readFileSync(path.join(ROOT, 'src/styles/main.css'), 'utf8');
  assert.match(css, /\.finish b,\.rtable,\.trial-lines,\.daily-card,\.ccard \.tt,\.hud-effects\s*\{\s*font-variant-numeric:tabular-nums\s*\}/);
});
