// W3-B07 (W6-P-N01 / CD-WF6-09): Active course/cup class & setup isolation across sibling-tab save merges.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSaveWriter, DEFAULT_SAVE, bestFor } from '../src/js/save.js';
import { Screens, activeSel } from '../src/js/ui/screens.js';
import { raceScore } from '../src/js/scoreboard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal DOM + template stub matching prosecutor.md:12's isolated Screens.show('courses', ...) harness,
// extended with lightweight element queries so both full render and in-place patch execute faithfully.
function makeDomStub() {
  const prevWin = globalThis.window, prevDoc = globalThis.document, prevPerf = globalThis.performance;
  const listeners = new Map();
  const makeEl = (tag = 'div') => {
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      _html: '',
      className: '',
      dataset: {},
      scrollTop: 0,
      inert: false,
      hidden: false,
      style: {},
      children: [],
      firstElementChild: null,
      addEventListener() {},
      removeEventListener() {},
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      matches() { return false; },
      contains() { return false; },
      closest() { return null; },
      focus() {},
      scrollIntoView() {},
      remove() {},
      after() {},
      append() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      get innerHTML() { return this._html; },
      set innerHTML(v) { this._html = String(v); },
    };
    return el;
  };
  const body = makeEl('body');
  const doc = {
    body,
    activeElement: null,
    getElementById: () => null,
    createElement(tag) {
      const el = makeEl(tag);
      if (tag === 'template') {
        el.content = makeEl('fragment');
        Object.defineProperty(el, 'innerHTML', {
          get() { return el.content._html; },
          set(v) { el.content._html = String(v); },
        });
      }
      return el;
    },
  };
  globalThis.window = {
    addEventListener(t, fn) { (listeners.get(t) || listeners.set(t, []).get(t)).push(fn); },
    removeEventListener() {},
    matchMedia: () => ({ matches: false }),
    TR_INFO: {},
  };
  globalThis.document = doc;
  if (!globalThis.performance) globalThis.performance = { now: () => 0 };
  return {
    root: makeEl('div'),
    restore() {
      if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
      if (prevPerf === undefined) delete globalThis.performance; else globalThis.performance = prevPerf;
    },
  };
}

const ROW_COURSE = [{ id: 'bathhouse-row', name: 'Bathhouse Row', length: 1200, blurb: 'Central Ave' }];

test('W6-P-N01: course view preserves active Soak selection across sibling Splash merge (both distinct bests and no records)', () => {
  const dom = makeDomStub();
  try {
    // 1) Distinct Splash and Soak Row bests, shared storage, two writers (Tab A and Tab B)
    const init = DEFAULT_SAVE();
    init.unlocked.classes = ['splash', 'soak', 'scald'];
    init.bests = {
      'bathhouse-row': {
        splash: { race: 165.432, lap: 54.1, team: 'engine-six', cls: 'splash' },
        soak: { race: 132.789, lap: 43.2, team: 'engine-six', cls: 'soak' },
      },
    };
    const store = { raw: JSON.stringify(init) };
    const writerA = createSaveWriter({ read: () => store.raw, write: (r) => { store.raw = r; } });
    const writerB = createSaveWriter({ read: () => store.raw, write: (r) => { store.raw = r; } });
    const saveA = writerA.load(), saveB = writerB.load();
    const aliasRef = saveA;

    // Deliberately pass NO app.flow (prosecutor.md:12 stub shape) to verify explicit view selection works independently.
    const screens = new Screens(dom.root, { save: saveA, onMenu: () => {} });

    // Tab A chooses Soak
    writerA.commit(saveA, { lastClass: 'soak' });
    screens.show('courses', { list: ROW_COURSE, trial: false, classId: 'soak', team: 'engine-six', laps: 3, items: true, rivals: 7, mirror: false });
    assert.match(dom.root.innerHTML, /best 2:12\.79 · lap 0:43\.20 \(Soak\)/, 'initial Row card shows Soak best');
    assert.doesNotMatch(dom.root.innerHTML, /2:45\.43|\(Splash\)/, 'initial Row card does not show Splash best');

    // Tab B chooses Splash and writes unrelated preferences
    writerB.commit(saveB, { lastClass: 'splash', settings: { raceItems: false, raceRivals: 3 } });
    assert.equal(JSON.parse(store.raw).lastClass, 'splash', 'Tab B stored Splash');

    // Tab A changes ONLY laps to 1; saveA adopts fresh merge while preserving aliasRef
    writerA.commit(saveA, { settings: { raceLaps: 1 } });
    assert.equal(saveA, aliasRef, 'Screens retains exact original save object alias');
    assert.equal(saveA.lastClass, 'splash', 'save.js still adopts fresh lastClass from sibling merge');
    assert.equal(JSON.parse(store.raw).lastClass, 'splash', 'B lastClass survives in storage');
    assert.equal(JSON.parse(store.raw).settings.raceItems, false, 'B unrelated preference survives in storage');
    assert.equal(JSON.parse(store.raw).settings.raceRivals, 3, 'B unrelated rivals survives in storage');
    assert.equal(JSON.parse(store.raw).bests['bathhouse-row'].splash.race, 165.432, 'B Splash best survives');

    // Re-render courses with Tab A active selection (force fresh render by resetting cur to test full template output)
    screens.cur = null;
    screens.show('courses', { list: ROW_COURSE, trial: false, classId: 'soak', team: 'engine-six', laps: 1, items: true, rivals: 7, mirror: false });
    assert.match(dom.root.innerHTML, /best 2:12\.79 · lap 0:43\.20 \(Soak\)/, 'Row card still shows Soak best after sibling Splash merge');
    assert.doesNotMatch(dom.root.innerHTML, /2:45\.43|\(Splash\)|no Splash time yet/, 'Row card never drifts to Splash');
    assert.match(dom.root.innerHTML, /Engine Six Soakers · Soak · Custom setup/, 'mode note keeps Soak and custom status');
    assert.match(dom.root.innerHTML, /Race setup: 1 lap · Items on · 7 rivals/, 'setup summary keeps pinned items and rivals');

    // 2) Repeat with neither record: absence text stays "no Soak time yet", never "no Splash time yet"
    const empty = DEFAULT_SAVE();
    empty.lastClass = 'splash';
    const store2 = { raw: JSON.stringify(empty) };
    const w2 = createSaveWriter({ read: () => store2.raw, write: (r) => { store2.raw = r; } });
    const s2 = w2.load();
    const screens2 = new Screens(dom.root, { save: s2, onMenu: () => {} });
    screens2.show('courses', { list: ROW_COURSE, trial: false, classId: 'soak', team: 'engine-six', laps: 1, items: true, rivals: 7, mirror: false });
    assert.match(dom.root.innerHTML, /no Soak time yet/, 'empty Row card reports no Soak time yet');
    assert.doesNotMatch(dom.root.innerHTML, /no Splash time yet/, 'empty Row card never reports no Splash time yet');
  } finally {
    dom.restore();
  }
});

test('W6-P-N01: activeSel prioritizes explicit view data & flow over merged save, respects Mirror unlock, and pins quick-race score/results', () => {
  const dom = makeDomStub();
  try {
    const save = DEFAULT_SAVE();
    save.lastClass = 'splash';
    save.unlocked.mirror = true;
    save.settings.mirror = false;
    save.settings.raceLaps = 5;
    save.settings.raceItems = false;
    save.settings.raceRivals = 3;

    // Explicit view data wins over merged save preferences
    const sel = activeSel({ save }, { classId: 'soak', team: 'engine-six', laps: 3, items: true, rivals: 7, mirror: true }, false);
    assert.deepEqual(sel, { cid: 'soak', team: 'engine-six', laps: 3, items: true, rivals: 7, mirror: true });

    // Live app.flow also wins when view data omits fields
    const selFlow = activeSel({ save, flow: { classId: 'soak', team: 'engine-six', laps: 1, items: true, rivals: 7, mirror: false } }, {}, false);
    assert.deepEqual(selFlow, { cid: 'soak', team: 'engine-six', laps: 1, items: true, rivals: 7, mirror: false });

    // Time Trial always locks to scald
    const selTrial = activeSel({ save, flow: { classId: 'soak', mirror: true } }, { classId: 'splash' }, true);
    assert.equal(selTrial.cid, 'scald');
    assert.equal(selTrial.mirror, true);

    // Course template renders unlocked Mirror On when pinned true and Results renders confirmed Soak class
    const screens = new Screens(dom.root, { save, onMenu: () => {} });
    screens.show('courses', { list: ROW_COURSE, trial: false, classId: 'soak', team: 'engine-six', laps: 3, items: true, rivals: 7, mirror: true });
    assert.match(dom.root.innerHTML, /id="m-true"[^>]*aria-pressed="true"/, 'Mirror On reflects pinned flow state');
    assert.match(dom.root.innerHTML, /Standard race \(counts for Soak records\)/, 'Standard 3-lap note keeps Soak');

    screens.show('results', {
      results: [{ place: 1, kart: 0, team: 'engine-six', human: true, time: 118.456, gal: 32, items: 4, lost: [], dry: false, clean: true, points: 11 }],
      laps: 3, trackName: 'Bathhouse Row', classId: 'soak', gp: false, newRecord: true, mode: 'quick', custom: false,
    });
    assert.match(dom.root.innerHTML, /Bathhouse Row · Soak · 3 laps/, 'Results subtitle displays confirmed Soak class');

    // Quick Race score payload uses realized race classId/laps/items/rivals (mirror cosmetic)
    const mkRace = (laps) => ({
      phase: 'done', mode: 'quick', trackId: 'bathhouse-row', classId: 'soak', laps, noItems: false,
      player: 0, drivers: [null, {}, {}, {}, {}, {}, {}, {}], finishOrder: [0],
      karts: Array.from({ length: 8 }, (_, i) => ({
        id: i, team: i === 0 ? 'engine-six' : 'velvet-mob', human: i === 0,
        finished: true, finishT: laps === 1 ? 58.321 : 174.963,
        lapTimes: Array.from({ length: laps }, () => 58.321),
      })),
      results: [{ kart: 0, team: 'engine-six', human: true, place: 1, time: laps === 1 ? 58.321 : 174.963, eligible: true, estimated: false, dq: null }],
    });
    assert.deepEqual(raceScore(mkRace(1), { mirror: false }), {
      board: 'quick-race',
      dimensions: { track: 'bathhouse-row', class: 'soak', laps: '1', items: 'on', rivals: '7' },
      value: 58321,
    });
    assert.deepEqual(raceScore(mkRace(3), { mirror: true }), {
      board: 'quick-race',
      dimensions: { track: 'bathhouse-row', class: 'soak', laps: '3', items: 'on', rivals: '7' },
      value: 174963,
    });

    // Save writer keeps B's Splash record & lastClass intact when A saves a 3-lap Soak record
    const base = DEFAULT_SAVE();
    base.lastClass = 'splash';
    base.bests = { 'bathhouse-row': { splash: { race: 165.432, lap: 54.1, team: 'engine-six', cls: 'splash' } } };
    const box = { raw: JSON.stringify(base) };
    const w = createSaveWriter({ read: () => box.raw, write: (r) => { box.raw = r; } });
    const live = w.load();
    w.commit(live, {
      race: {
        token: {}, won: true, spilled: 4.2, trial: null, daily: null,
        record: { track: 'bathhouse-row', finishT: 174.963, value: { race: 174.963, lap: 57.1, team: 'engine-six', cls: 'soak' }, ghost: null },
      },
    });
    const after = JSON.parse(box.raw);
    assert.equal(after.lastClass, 'splash', '3-lap Soak finish preserves B lastClass=splash');
    assert.equal(bestFor(after, 'bathhouse-row', 'splash').race, 165.432, '3-lap Soak finish preserves B Splash best');
    assert.equal(bestFor(after, 'bathhouse-row', 'soak').race, 174.963, '3-lap Soak finish stores Soak best under soak');
  } finally {
    dom.restore();
  }
});

test('W6-P-N01: main.js passes active selection on entry, option/mirror edits, return, post-merge refresh, launch, and results', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/js/main.js'), 'utf8');
  const scrSrc = fs.readFileSync(path.join(ROOT, 'src/js/ui/screens.js'), 'utf8');
  assert.match(mainSrc, /get flow\(\)\s*\{\s*return A\.flow;\s*\}/, 'scrApp exposes live App.flow getter');
  assert.match(mainSrc, /show\('courses',\s*courseView\(/, 'main.js passes courseView active selection to courses');
  assert.match(mainSrc, /if \(fr\.screen === 'courses'\)\s*\{\s*show\('courses',\s*courseView\(/, 'popNav restores courses with active selection');
  assert.match(mainSrc, /case 'course':[\s\S]{0,400}activeFlow\(F\)[\s\S]{0,300}mirror:\s*q\.mirror/, 'course launch uses pinned activeFlow including mirror');
  assert.match(mainSrc, /show\('results',\s*\{[^}]*classId:\s*r\.classId/, 'settleRace passes realized r.classId into Results');
  assert.match(scrSrc, /oc\.querySelector\('em'\)/, 'Screens.show in-place patch updates course card record/absence text');
});
