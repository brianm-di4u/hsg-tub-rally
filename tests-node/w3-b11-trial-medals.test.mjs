import test from 'node:test';
import assert from 'node:assert/strict';
import '../assets/par-ghosts.js';
import { DT } from '../src/js/sim/race.js';
import { medalTimes, medalFor, medalStepFor, medalTargets, medalOutcome, parOf } from '../src/js/sim/medals.js';
import { createSaveWriter } from '../src/js/save.js';
import { raceScore } from '../src/js/scoreboard.js';
import { Hud, fmtTime } from '../src/js/ui/hud.js';
import { Screens } from '../src/js/ui/screens.js';
import { TRACKS } from '../src/js/data/tracks.js';

const COURSES = TRACKS.filter((t) => !t.arena).map((t) => t.id);

function accSteps(n) {
  let t = 0;
  for (let i = 0; i < n; i++) t += DT;
  return t;
}

function makeTrialRace(trackId, finishT, laps, { human = true } = {}) {
  const k = {
    id: 0, team: 'steam-rangers', human, finished: true, finishT,
    lapTimes: laps, water: { gal: 18, spilled: 0, cap: 20 },
  };
  return {
    phase: 'done', mode: 'timetrial', trackId, classId: 'scald', laps: 3, noItems: true,
    player: 0, karts: [k], drivers: [human ? null : {}], finishOrder: [0],
    results: [{ place: 1, kart: 0, team: 'steam-rangers', human, time: finishT, eligible: true, estimated: false, dq: null }],
  };
}

function captureHtml(screenName, app, data) {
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

test('W5-P-N02 (w5p-trial-reachable-goal): Goat Rock 153.683 regression fixture across Gold/Silver/Bronze boundaries, reload, and board ms', () => {
  const prev = globalThis.TR_PAR['goat-rock-gulpha'];
  globalThis.TR_PAR['goat-rock-gulpha'] = { ...prev, total: 153.683, lap: 50.812 };
  try {
    const raw = medalTimes('goat-rock-gulpha');
    const tg = medalTargets('goat-rock-gulpha');
    assert.equal(tg.steps.gold, 9220, 'Goat Rock 153.683 last Gold step is 9220');
    assert.equal(fmtTime(tg.gold), '2:33.67', 'advertised reachable Gold target is 2:33.67 (not unreachable 2:33.68)');
    assert.equal(fmtTime(raw.gold), '2:33.68', 'staff ghost time remains distinct at 2:33.68');

    // Gold boundary: step-1 (9219), step (9220), step+1 (9221)
    assert.equal(medalFor('goat-rock-gulpha', 9219 * DT), 3, '9219 earns Gold');
    assert.equal(medalFor('goat-rock-gulpha', 9220 * DT), 3, '9220 earns Gold');
    assert.equal(medalFor('goat-rock-gulpha', accSteps(9220)), 3, 'accumulated 9220 steps earns Gold');
    assert.equal(medalFor('goat-rock-gulpha', 9221 * DT), 2, '9221 earns Silver');
    assert.equal(medalFor('goat-rock-gulpha', accSteps(9221)), 2, 'accumulated 9221 steps earns Silver');
    assert.equal(Math.round(9221 * DT * 1000), 153683, '9221 retains 153683 ms');

    const missGold = medalOutcome('goat-rock-gulpha', 9221 * DT);
    assert.equal(missGold.medal, 2);
    assert.equal(missGold.nextMedal, 3);
    assert.equal(missGold.missSteps, 1);
    assert.equal(missGold.nextTarget, 9220 * DT);
    assert.equal(missGold.nextLimit, 153.683);

    // Silver and Bronze boundaries for the same 153.683 fixture
    for (const [rank, tier] of [[2, 'silver'], [1, 'bronze']]) {
      const s = tg.steps[tier];
      assert.equal(medalFor('goat-rock-gulpha', (s - 1) * DT), rank, `${tier} step-1 earns rank ${rank}`);
      assert.equal(medalFor('goat-rock-gulpha', s * DT), rank, `${tier} last step earns rank ${rank}`);
      assert.equal(medalFor('goat-rock-gulpha', (s + 1) * DT), rank - 1, `${tier} step+1 drops to ${rank - 1}`);
      const o = medalOutcome('goat-rock-gulpha', (s + 1) * DT);
      assert.equal(o.medal, rank - 1);
      assert.equal(o.nextMedal, rank);
      assert.equal(o.missSteps, 1);
    }

    // Integer board value for eligible human run vs non-submission for fixtures
    const r9221 = makeTrialRace('goat-rock-gulpha', 9221 * DT, [51.233, 51.217, 51.233]);
    assert.deepEqual(raceScore(r9221, {}), { board: 'time-trial', dimensions: { track: 'goat-rock-gulpha' }, value: 153683 });
    assert.equal(raceScore(r9221, { autoplay: true }), null, 'autoplay fixture never submits');
    assert.equal(raceScore(r9221, { localOnly: true }), null, 'localOnly fixture never submits');
    assert.equal(raceScore(r9221, { unranked: true }), null, 'unranked fixture never submits');
    assert.equal(raceScore(makeTrialRace('goat-rock-gulpha', 9221 * DT, [51.233, 51.217, 51.233], { human: false }), {}), null, 'AI run never submits');

    // Reloaded save retains Silver (2) for 153.683 ms and never recomputes it as Gold
    let stored = null;
    const w1 = createSaveWriter({ read: () => stored, write: (v) => { stored = v; }, backup: () => true, cupRead: null });
    const save = w1.load();
    const res = w1.commit(save, {
      race: {
        token: r9221, won: true, spilled: 0,
        record: { track: 'goat-rock-gulpha', finishT: 9221 * DT, value: { race: +(9221 * DT).toFixed(3), lap: 51.217, team: 'steam-rangers', cls: 'scald' } },
        trial: { track: 'goat-rock-gulpha', race: +(9221 * DT).toFixed(3), lap: 51.217, medal: missGold.medal },
      },
    });
    assert.equal(res.stored, true);
    assert.equal(save.trial['goat-rock-gulpha'].race, 153.683);
    assert.equal(save.trial['goat-rock-gulpha'].medal, 2, 'in-memory save holds Silver');

    const w2 = createSaveWriter({ read: () => stored, write: (v) => { stored = v; }, backup: () => true, cupRead: null });
    const reloaded = w2.load();
    assert.equal(reloaded.trial['goat-rock-gulpha'].race, 153.683);
    assert.equal(reloaded.trial['goat-rock-gulpha'].medal, 2, 'reloaded save preserves Silver without recomputing from rounded 153.683');

    // Results screen explains the 1-step miss even though ms matches 2:33.683 and staff ghost rounds to 2:33.68
    const html = captureHtml('results', { save: reloaded, banner: 'FINISH' }, {
      results: r9221.results.map((r) => ({ ...r, gal: 18, dry: false, lost: [], clean: true })),
      laps: 3, trackName: 'Goat Rock', classId: 'scald', mode: 'timetrial',
      trial: { ...missGold, track: 'goat-rock-gulpha', race: 153.683, lap: 51.217, finishT: 9221 * DT, laps: [51.233, 51.217, 51.233], parLap: 50.812 },
    });
    assert.match(html, /Your time · 2:33\.683/, 'finish card retains exact ms total');
    assert.match(html, /Silver · 1 step off Gold \(2:33\.67\)/, 'finish card names Silver and 1-step Gold target');
    assert.match(html, /missed by 1 step: over the 2:33\.683 cutoff; 2:33\.67 is the last Gold step/, 'results explain 1-step cutoff miss');
    assert.match(html, /staff ghost 2:33\.68/, 'staff ghost time stays distinct from Gold target 2:33.67');
  } finally {
    globalThis.TR_PAR['goat-rock-gulpha'] = prev;
  }
});

test('W5-P-N02 (w5p-trial-reachable-goal): every current TR_PAR course x 3 medal boundaries is reachable and exact', () => {
  assert.equal(COURSES.length, 8);
  for (const id of COURSES) {
    const p = parOf(id);
    assert.ok(p, `${id} has par ghost`);
    const tg = medalTargets(id);
    for (const [rank, tier] of [[3, 'gold'], [2, 'silver'], [1, 'bronze']]) {
      const info = medalStepFor(id, rank);
      assert.equal(info.step, tg.steps[tier]);
      assert.equal(info.time, tg[tier]);
      assert.ok(medalFor(id, (info.step - 1) * DT) >= rank, `${id} ${tier} step-1 qualifies`);
      assert.equal(medalFor(id, info.step * DT), rank, `${id} ${tier} last step earns exact rank ${rank}`);
      assert.equal(medalFor(id, accSteps(info.step)), rank, `${id} ${tier} accumulated last step earns exact rank ${rank}`);
      assert.equal(medalFor(id, (info.step + 1) * DT), rank - 1, `${id} ${tier} step+1 misses by 1 tier`);
      assert.equal(medalFor(id, accSteps(info.step + 1)), rank - 1, `${id} ${tier} accumulated step+1 misses by 1 tier`);
      const o = medalOutcome(id, (info.step + 1) * DT);
      assert.equal(o.medal, rank - 1);
      assert.equal(o.nextMedal, rank);
      assert.equal(o.missSteps, 1);
      assert.equal(o.nextTarget, info.time);
    }
  }
});

test('W5-P-N02 (w5p-trial-reachable-goal): HUD setPar exposes reachable Gold target and distinct staff ghost aria-label', () => {
  const attrs = new Map(), classes = new Set();
  const tile = {
    classList: { toggle(c, on) { if (on) classes.add(c); else classes.delete(c); } },
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
  };
  const makeNode = (p = null) => ({
    hidden: false, textContent: '', parentNode: p, style: {}, dataset: {},
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {}, getContext: () => ({}), querySelector: () => makeNode(),
  });
  const nodes = {
    '.hud-par': makeNode(tile), '.hud-place': makeNode(tile), '.hud-volume b': makeNode(makeNode()), '.tk-n': makeNode(makeNode()),
  };
  const root = { innerHTML: '', querySelector: (s) => nodes[s] || makeNode() };
  const prevDoc = globalThis.document;
  globalThis.document = { getElementById: () => null };
  try {
    const hud = new Hud(root);
    hud.setPar(9220 * DT, 153.683);
    assert.equal(attrs.get('role'), 'img');
    assert.equal(attrs.get('aria-label'), 'Gold target 2:33.67, staff ghost 2:33.68');
    hud.setPar(8930 * DT, 148.834);
    assert.equal(attrs.get('aria-label'), 'Gold target 2:28.83');
    hud.setPar(null);
    assert.equal(attrs.has('aria-label'), false);
    assert.equal(attrs.has('role'), false);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('W5-P-N02 (w5p-trial-lap-scope): flying-lap comparison uses min(lap2, lap3) across save, splits, results, Records, and course card', () => {
  let stored = null;
  const w1 = createSaveWriter({ read: () => stored, write: (v) => { stored = v; }, backup: () => true, cupRead: null });
  const save = w1.load();

  // Run 1: Lap 1 is fastest (47.500), Lap 2 is 49.800, Lap 3 is 51.200 -> flying best is 49.800, total is 148.500
  const laps1 = [47.5, 49.8, 51.2], total1 = 148.5;
  const fly1 = Math.min(...laps1.slice(1));
  const r1 = makeTrialRace('bathhouse-row', total1, laps1);
  const mo1 = medalOutcome('bathhouse-row', total1);
  w1.commit(save, {
    race: {
      token: r1, won: true, spilled: 0,
      record: { track: 'bathhouse-row', finishT: total1, value: { race: total1, lap: fly1, team: 'steam-rangers', cls: 'scald' } },
      trial: { track: 'bathhouse-row', race: total1, lap: fly1, medal: mo1.medal },
    },
  });
  assert.equal(save.trial['bathhouse-row'].race, 148.5);
  assert.equal(save.trial['bathhouse-row'].lap, 49.8, 'Lap 1 (47.50) excluded; min(lap2, lap3) = 49.80 stored');

  // Run 2: improve Lap 3 to 48.600 while Lap 1 stays faster (47.900)
  const laps2 = [47.9, 50.1, 48.6], total2 = 146.6;
  const fly2 = Math.min(...laps2.slice(1));
  const r2 = makeTrialRace('bathhouse-row', total2, laps2);
  const mo2 = medalOutcome('bathhouse-row', total2);
  const res2 = w1.commit(save, {
    race: {
      token: r2, won: true, spilled: 0,
      record: { track: 'bathhouse-row', finishT: total2, value: { race: total2, lap: fly2, team: 'steam-rangers', cls: 'scald' } },
      trial: { track: 'bathhouse-row', race: total2, lap: fly2, medal: mo2.medal },
    },
  });
  assert.equal(res2.lapBest, true);
  assert.equal(res2.trialBest, true);

  // Reload and verify save + rendered HTML across Results, Records, and Course Card
  const w2 = createSaveWriter({ read: () => stored, write: (v) => { stored = v; }, backup: () => true, cupRead: null });
  const reloaded = w2.load();
  assert.equal(reloaded.trial['bathhouse-row'].race, 146.6);
  assert.equal(reloaded.trial['bathhouse-row'].lap, 48.6);

  const par = parOf('bathhouse-row');
  const resHtml = captureHtml('results', { save: reloaded, banner: 'FINISH' }, {
    results: r2.results.map((r) => ({ ...r, gal: 18, dry: false, lost: [], clean: true })),
    laps: 3, trackName: 'Bathhouse Row', classId: 'scald', mode: 'timetrial',
    trial: { ...mo2, track: 'bathhouse-row', race: total2, lap: fly2, finishT: total2, laps: laps2, lapBest: true, parLap: par.lap },
  });
  assert.match(resHtml, /Lap 1 0:47\.90 · Lap 2 0:50\.10 · Lap 3 0:48\.60/, 'split list shows all three lap splits');
  assert.match(resHtml, /Fastest lap 0:48\.60 \(laps 2 and 3\)/, 'results identify flying lap as laps 2 and 3');
  assert.match(resHtml, new RegExp(`best lap ${fmtTime(par.lap).replace('.', '\\.')} \\(laps 2 and 3\\)`), 'staff reference identifies laps 2 and 3');

  const recHtml = captureHtml('records', { save: reloaded }, { courses: TRACKS.filter((t) => !t.arena), today: '2026-12-29', streak: 0 });
  assert.match(recHtml, /2:26\.60<small> laps 2–3 0:48\.60<\/small>/, 'Records Time Trial column labels laps 2–3');
  assert.match(recHtml, /Best lap compares flying laps \(laps 2 and 3\)\./, 'Records fineprint explains laps 2 and 3');

  const crsHtml = captureHtml('courses', { save: reloaded, flow: { mode: 'timetrial', team: 'steam-rangers' } }, { list: TRACKS.filter((t) => !t.arena), trial: true });
  assert.match(crsHtml, /Best lap compares flying laps \(laps 2 and 3\)\./, 'Course picker subtitle identifies laps 2 and 3');
  assert.match(crsHtml, /Best 2:26\.60 · lap 0:48\.60 \(laps 2–3\)/, 'Course card player best labels laps 2–3');
  assert.match(crsHtml, new RegExp(`Staff ${fmtTime(par.total).replace('.', '\\.')} \\(laps 2–3 ${fmtTime(par.lap).replace('.', '\\.')}\\)`), 'Course card staff reference labels laps 2–3');
});
