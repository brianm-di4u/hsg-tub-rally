// W2-B18 (W1-S4-10) Node unit + real-simulation verification for the hosted hsg-scores-v1 bridge.
// Zero network calls, zero storage mutations, repo-local inventory contract (with optional HSG_WORKSPACE cross-check).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { webcrypto } from 'node:crypto';
import { connectScores, raceScore, cupLegOk } from '../src/js/scoreboard.js';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, finishRace, DT } from '../src/js/sim/race.js';
import { makeHeat, BADGE_TEAMS } from '../src/js/sim/rules-real.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { makeDriver, driveAI } from '../src/js/sim/ai.js';
import { makeRng } from '../src/js/rng.js';
import { CUPS } from '../src/js/data/cups.js';
import { TRACKS } from '../src/js/data/tracks.js';
import { CLASSES } from '../src/js/data/teams.js';
import { dailyPlan, betterDaily } from '../src/js/daily.js';

const ENVELOPE = { channel: 'hsg-scores-v1', game: 'tub-rally' };
const HUMAN = 'engine-six';
const INVENTORY = [
  {
    id: 'quick-race', label: 'Quick Race', metric: 'timeMs', min: 10000, max: 1400000,
    dimensions: {
      track: ['bathhouse-row', 'park-avenue', 'whittington-valley', 'bridge-street', 'hs-mountain', 'goat-rock-gulpha', 'west-mountain', 'sunset-ridge'],
      class: ['splash', 'soak', 'scald', 'boil'],
      laps: ['1', '3', '5'],
      items: ['on', 'off'],
      rivals: ['3', '7'],
    },
  },
  {
    id: 'time-trial', label: 'Time Trial', metric: 'timeMs', min: 30000, max: 810000,
    dimensions: { track: ['bathhouse-row', 'park-avenue', 'whittington-valley', 'bridge-street', 'hs-mountain', 'goat-rock-gulpha', 'west-mountain', 'sunset-ridge'] },
  },
  { id: 'daily', label: 'Daily Race', metric: 'timeMs', min: 20000, max: 540000, dimensions: { date: 'date' } },
  {
    id: 'grand-prix', label: 'Grand Prix', metric: 'points', min: 4, max: 44,
    dimensions: { cup: ['bathhouse', 'ouachita'], class: ['splash', 'soak', 'scald', 'boil'] },
  },
  {
    id: 'row', label: 'Rules of the Row', metric: 'timeMs', min: 3000, max: 120100,
    dimensions: { division: ['traditional', 'modified', 'stock'], class: ['splash', 'soak', 'scald', 'boil'] },
  },
  { id: 'badge', label: 'Battle of the Badge', metric: 'timeMs', min: 3000, max: 120100, dimensions: { class: ['splash', 'soak', 'scald', 'boil'] } },
  { id: 'water-fight', label: 'Water Fight', metric: 'points', min: 1, max: 8, dimensions: { class: ['splash', 'soak', 'scald', 'boil'] } },
];

const checkedBoards = new Set();
const course = (id) => new Track(JSON.parse(readFileSync('data/tracks/' + id + '.json', 'utf8')));
const track = course('bathhouse-row');
const hrow = (r) => r.results.find((x) => x.human);

function runSim(r, tr = track) {
  const me = r.karts[r.player], drv = me && makeDriver(me, r.classId, makeRng(42));
  const inputs = [];
  for (let i = 0; r.phase !== 'done' && i < 30000; i++) {
    if (me) {
      const inp = driveAI(me, drv, tr, { race: r, capMul: 1 }, DT);
      if (me.task?.id === 'jacks') { inp.push = i % 2; inp.pushP = i % 2 === 1; }
      if (me.task?.id === 'pushups') inp.steer = i % 2 ? -1 : 1;
      if (me.task?.id === 'yodel') inp.hop = true;
      if (me.task?.id === 'toss') inp.item = me.task.marker > 0.44 && me.task.marker < 0.56;
      inputs[r.player] = inp;
    }
    stepRace(r, tr, inputs);
  }
  assert.equal(r.phase, 'done');
  return r;
}

const quickRun = () => runSim(makeRace(track, { player: HUMAN, mode: 'quick', laps: 1, count: 4, noItems: true, seed: 5 }));

function checkScore(s, board, dimensions, value) {
  assert.ok(s, `expected eligible score for ${board}`);
  assert.deepEqual({ board: s.board, dimensions: s.dimensions, value: s.value }, { board, dimensions, value });
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.dimensions), 'score object and dimensions frozen');
  const def = INVENTORY.find((b) => b.id === board);
  assert.ok(def, `unknown board ${board}`);
  assert.ok(Number.isInteger(value) && value >= def.min && value <= def.max, `${board} value ${value} in [${def.min}, ${def.max}]`);
  assert.deepEqual(Object.keys(dimensions).sort(), Object.keys(def.dimensions).sort());
  for (const [k, v] of Object.entries(dimensions)) {
    assert.equal(typeof v, 'string');
    const allowed = def.dimensions[k];
    if (allowed === 'date') assert.match(v, /^\d{4}-\d{2}-\d{2}$/);
    else assert.ok(allowed.includes(v), `${board}.${k}=${v} allowed`);
  }
  checkedBoards.add(board);
}

function mockHost(url = 'https://www.hsargames.com/g/tub-rally/', embedded = true, crypto = webcrypto, hooks = {}) {
  let btn = null, focused = null, holds = [];
  const listeners = [], posts = [], targets = [];
  const win = {
    location: new URL(url),
    crypto,
    document: {
      createElement(tag) {
        return {
          tag, dataset: {}, children: [], isConnected: true,
          addEventListener(name, fn) { this[name] = fn; },
          append(...nodes) { this.children.push(...nodes); this.unit = nodes.find((n) => n && typeof n === 'object'); },
          focus() { focused = this; },
        };
      },
    },
    addEventListener(type, fn) { assert.equal(type, 'message'); listeners.push(fn); },
  };
  win.parent = embedded
    ? {
        postMessage(data, origin) {
          targets.push(origin);
          assert.equal(origin, win.location.origin);
          assert.notEqual(origin, '*');
          posts.push(structuredClone(data));
        },
      }
    : win;
  const root = {
    inert: false,
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    querySelector(s) {
      if (s === '.menu.row') return { append(b) { btn = b; } };
      if (s === '[data-score]') return btn;
      return null;
    },
    contains(b) { return b === btn; },
  };
  const screens = { root, cur: 'title' };
  const api = connectScores(win, screens, {
    ...hooks,
    hold: hooks.hold === false ? undefined : (on, invoker) => {
      holds.push({ on, invoker });
      if (!on && invoker == null && focused == null) focused = btn;
      hooks.hold?.(on, invoker);
    },
  });
  assert.equal(api, connectScores(win, screens), 'idempotent connectScores attaches listener once');
  function send(type, attrs = {}, overrides = {}) {
    for (const fn of listeners) {
      fn({ source: win.parent, origin: win.location.origin, data: { ...ENVELOPE, type, ...attrs }, ...overrides });
    }
  }
  return {
    api, send, root, win, posts, targets, listeners, holds,
    get btn() { return btn; },
    get focus() { return focused; },
    clearFocus() { focused = null; },
    show(name) { btn = null; screens.cur = name; api.show(); return btn; },
  };
}

test('inventory matches portfolio boards/tub-rally.json when HSG_WORKSPACE is set', () => {
  if (!process.env.HSG_WORKSPACE) return;
  const boardPath = join(process.env.HSG_WORKSPACE, '_game_pipeline/runs/_portfolio-2026-12-12/boards/tub-rally.json');
  if (existsSync(boardPath)) {
    const campaign = JSON.parse(readFileSync(boardPath, 'utf8'));
    assert.deepEqual(INVENTORY, campaign);
  }
});

test('embedded handshake, spoof rejection, duplicate ready, untrusted clicks, hold/focus, and error recovery', () => {
  const m = mockHost('https://player.invalid/g/tub-rally/', true, webcrypto, { hold: false });
  assert.equal(m.listeners.length, 1);
  assert.deepEqual(m.posts, [{ ...ENVELOPE, type: 'hello' }]);
  assert.deepEqual(m.targets, ['https://player.invalid']);
  assert.equal(m.show('records'), null);
  const sibling = {};
  const spoofs = (type) => {
    m.send(type, {}, { source: m.win });
    m.send(type, {}, { source: null });
    m.send(type, {}, { source: sibling });
    m.send(type, {}, { origin: 'https://different.invalid' });
    m.send(type, {}, { origin: 'http://player.invalid' });
    m.send(type, {}, { origin: 'null' });
    m.send(type, { game: 'other' });
    m.send(type, { channel: 'other' });
    m.send(type, {}, { data: null });
    m.send(type, {}, { data: 'ready' });
    m.send('open'); m.send('share'); m.send('hello'); m.send('unknown');
  };
  spoofs('ready');
  assert.equal(m.btn, null);
  assert.equal(m.api.ready, false);

  m.send('ready');
  const b = m.btn;
  assert.ok(b && b.textContent === 'High Scores' && b.dataset.score === 'open');
  m.send('ready');
  assert.equal(m.btn, b, 'duplicate ready does not replace or duplicate button');

  b.click({ isTrusted: false });
  assert.equal(m.posts.length, 1, 'untrusted click rejected');

  b.click({ isTrusted: true });
  b.click({ isTrusted: true });
  assert.deepEqual(m.posts.slice(1), [{ ...ENVELOPE, type: 'open' }]);
  assert.equal(Object.keys(m.posts[1]).sort().join(','), 'channel,game,type');
  assert.ok(m.api.busy && m.root.inert && m.root.attrs.inert === '');

  spoofs('closed');
  assert.ok(m.api.busy && m.root.inert && m.focus === null, 'spoofed closed cannot release hold');

  m.send('closed');
  assert.ok(!m.api.busy && !m.root.inert && !('inert' in m.root.attrs) && m.focus === b);

  // Duplicate closed is a safe no-op
  m.clearFocus();
  m.send('closed');
  assert.equal(m.focus, null);

  // postMessage throw recovers cleanly
  m.win.parent.postMessage = () => { throw new Error('detached'); };
  m.api.activate(b);
  assert.ok(!m.api.busy && !m.root.inert);
});

test('offline file://, opaque origin, absent parent, standalone HTTP, and direct production link only', () => {
  for (const [url, embedded] of [
    ['file:///g/tub-rally/', true],
    ['file:///game.html', false],
    ['http://localhost/g/tub-rally/', false],
    ['https://www.hsargames.com/g/else/', false],
    ['https://www.hsargames.com.fake.invalid/g/tub-rally/', false],
    ['about:blank', true],
  ]) {
    const m = mockHost(url, embedded);
    assert.equal(m.posts.length + m.listeners.length, 0, `${url} (embedded=${embedded}) sends nothing`);
    m.send('ready');
    assert.equal(m.show('records'), null);
    m.api.finish(quickRun(), {});
    assert.equal(m.show('results'), null);
  }

  // Absent portal (framed HTTP that never responds ready)
  const silent = mockHost('http://localhost/g/tub-rally/', true);
  assert.equal(silent.posts.length, 1);
  assert.equal(silent.show('records'), null);
  silent.api.finish(quickRun(), {});
  assert.equal(silent.show('results'), null);

  // Direct production routes on www.hsargames.com
  for (const path of ['/g/tub-rally', '/g/tub-rally/', '/g/tub-rally/index.html']) {
    const m = mockHost('https://www.hsargames.com' + path, false);
    assert.equal(m.listeners.length + m.posts.length, 0);
    const a = m.show('records');
    assert.equal(a.tag, 'a');
    assert.equal(a.href, '/scores/?game=tub-rally');
    assert.equal(a.target, '_blank');
    assert.equal(a.rel, 'noopener');
    assert.equal(a.textContent, 'High Scores');
    m.api.finish(quickRun(), {});
    assert.equal(m.show('results'), null, 'no Share Score on direct production route');
  }
});

test('quick-race setup, delayed ready, UUID fallback, stable runId on retries, fresh runId on rematch', () => {
  const m = mockHost('http://localhost/g/tub-rally/', true, { getRandomValues: (a) => webcrypto.getRandomValues(a) });
  const r = quickRun();
  const dim = { track: track.id, class: 'soak', laps: '1', items: 'off', rivals: '3' };
  const expected = raceScore(r, { mirror: true }); // mirror is cosmetic
  checkScore(expected, 'quick-race', dim, Math.round(hrow(r).time * 1000));
  m.api.finish(r, { mirror: true });
  assert.equal(m.show('results'), null, 'hidden before ready');
  m.send('ready');
  assert.equal(m.posts.length, 1, 'ready never auto-submits');
  assert.equal(m.btn.textContent, 'Share Score');
  assert.equal(m.btn.unit.textContent, (expected.value / 1000).toFixed(3) + ' s');
  m.btn.click({ isTrusted: true });
  const sent = m.posts.at(-1);
  assert.match(sent.runId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(Object.keys(sent).sort().join(','), 'board,channel,dimensions,game,runId,type,value');
  assert.deepEqual(sent, { ...ENVELOPE, type: 'share', ...expected, runId: sent.runId });
  m.send('closed');

  // Re-calling finish on same race and re-rendering results reuses exact runId
  m.api.finish(r, {});
  m.api.activate(m.show('results'));
  assert.deepEqual(m.posts.at(-1), sent);
  m.send('closed');

  // Clear + fresh finish gets distinct runId
  m.api.clear();
  assert.equal(m.show('results'), null);
  m.api.finish(quickRun(), {});
  m.api.activate(m.show('results'));
  assert.notEqual(m.posts.at(-1).runId, sent.runId);
});

test('all 384 Quick Race setups match inventory and enforce 10,000 ms/lap floor and 1,400,000 ms ceiling', () => {
  const d = INVENTORY.find((b) => b.id === 'quick-race').dimensions;
  const base = quickRun();
  let count = 0;
  for (const id of d.track) for (const cls of d.class) for (const lap of d.laps)
    for (const items of d.items) for (const rivals of d.rivals) {
      const laps = Number(lap);
      const r = {
        ...base, trackId: id, classId: cls, laps, noItems: items === 'off',
        karts: Array.from({ length: Number(rivals) + 1 }, (_, i) => base.karts[i] || base.karts[0]),
      };
      const k = r.karts[r.player] = { ...base.karts[base.player], lapTimes: Array(laps).fill(50), finishT: 50 * laps };
      r.results = base.results.map((x) => (x.human ? { ...x, time: k.finishT } : x));
      checkScore(raceScore(r, {}), 'quick-race', { track: id, class: cls, laps: lap, items, rivals }, 50000 * laps);
      // Exact floor boundary
      k.finishT = hrow(r).time = laps * 10;
      assert.ok(raceScore(r, {}), 'exact floor accepted');
      k.finishT = hrow(r).time = laps * 10 - 0.001;
      assert.equal(raceScore(r, {}), null, 'below lap floor rejected');
      // Exact ceiling boundary
      k.finishT = hrow(r).time = 1400;
      assert.ok(raceScore(r, {}), 'exact ceiling accepted');
      k.finishT = hrow(r).time = 1400.001;
      assert.equal(raceScore(r, {}), null, 'above ceiling rejected');
      count++;
    }
  assert.equal(count, 384);
});

test('solo Scald Time Trial and start-date Daily Race match plan and reject invalid dates/classes', () => {
  const tt = runSim(makeRace(track, { player: HUMAN, mode: 'timetrial', count: 1, classId: 'scald', noItems: true }));
  checkScore(raceScore(tt, {}), 'time-trial', { track: track.id }, Math.round(hrow(tt).time * 1000));
  assert.equal(raceScore({ ...tt, classId: 'soak' }, {}), null);
  assert.equal(raceScore({ ...tt, noItems: false }, {}), null);
  assert.equal(raceScore({ ...tt, laps: 2 }, {}), null);

  const courses = TRACKS.filter((t) => !t.arena).map((t) => t.id);
  const plan = dailyPlan('2026-12-31', courses);
  const tr = course(plan.track);
  const d = runSim(makeRace(tr, { ...plan, player: plan.team, mode: 'quick' }), tr);
  checkScore(raceScore(d, { daily: plan.date }), 'daily', { date: plan.date }, Math.round(hrow(d).time * 1000));
  // Place-first local comparison stays independent of timed board eligibility
  const localBest = betterDaily({ place: 1, time: 95 }, { place: 2, time: 90 });
  assert.equal(localBest.place, 1);
  // Invalid / mismatched daily dates or mirror flag never fall through to quick-race
  for (const o of [{ daily: '2027-01-01' }, { daily: '2026-02-31' }, { daily: 'bad' }, { daily: '' }, { daily: plan.date, mirror: true }]) {
    assert.equal(raceScore(d, o), null, JSON.stringify(o));
  }
});

test('Rules of the Row divisions and Battle of the Badge require forward crossing and reject reverse/DQ', () => {
  for (const [div, teams] of [
    ['traditional', [HUMAN, 'lather-linen']],
    ['stock', ['suds-posse', 'steam-rangers']],
    ['modified', ['bubble-patrol', 'trail-shredders']],
  ]) {
    const r = runSim(makeHeat(track, { teams, human: teams[0], classId: 'splash', seed: 5 }));
    checkScore(raceScore(r, {}), 'row', { division: div, class: 'splash' }, Math.round(hrow(r).time * 1000));
    // Reject missing stop, reverse crossing, exhibition flag, mixed division, and DQ
    assert.equal(raceScore(r, { exhibition: true }), null);
    const cloneKart = (mut) => {
      const karts = r.karts.map((k, idx) => (idx === r.player ? { ...k, stopDone: { ...k.stopDone } } : k));
      mut(karts[r.player]);
      return { ...r, karts };
    };
    assert.equal(raceScore(cloneKart((k) => { delete k.stopDone[2]; }), {}), null);
    assert.equal(raceScore(cloneKart((k) => { k.rowStarted = false; }), {}), null);
    assert.equal(raceScore(cloneKart((k) => { k.rowDist = r.row.len - 1; }), {}), null);
    hrow(r).dq = 'under 10 gallons';
    assert.equal(raceScore(r, {}), null);
  }
  const badge = runSim(makeHeat(track, { teams: BADGE_TEAMS, human: HUMAN, stops: false, seed: 5 }));
  checkScore(raceScore(badge, { exhibition: true }), 'badge', { class: 'soak' }, Math.round(hrow(badge).time * 1000));
  assert.equal(raceScore(badge, {}), null, 'badge requires exhibition flag');

  // Verify 0 reverse wins across all 4 classes x Row/Badge x 4 seeds (matches row-replay.mjs --verify)
  for (const cls of Object.keys(CLASSES)) {
    for (const isBadge of [false, true]) {
      for (const seed of [7, 17, 27, 37]) {
        const teams = isBadge ? BADGE_TEAMS : [HUMAN, 'lather-linen'];
        const rev = makeHeat(track, { teams, classId: cls, seed, human: HUMAN, stops: !isBadge, label: isBadge ? 'Battle of the Badge' : 'Semifinal' });
        const inputs = [];
        for (let i = 0; i < 7700 && rev.phase !== 'done'; i++) {
          inputs[rev.player] = { push: 0, brake: true, steer: isBadge && rev.time >= 0 && rev.time < 8 / 60 ? -1 : 0, hop: false };
          stepRace(rev, track, inputs, DT);
        }
        assert.equal(rev.phase, 'done');
        assert.ok(hrow(rev).dq && hrow(rev).time === null && !hrow(rev).eligible);
        assert.equal(raceScore(rev, { exhibition: isBadge }), null);
      }
    }
  }
});

test('Water Fight scores survivor, time-up, and eliminated human only after resolution', () => {
  const plaza = course('hill-wheatley');
  for (const which of ['survived', 'timeout', 'out']) {
    const r = makeBattle(plaza, { human: HUMAN, seed: 17, classId: 'boil' });
    r.phase = 'race';
    // Unresolved battle never shares
    assert.equal(raceScore(r, {}), null);
    r.time = which === 'timeout' ? 150 : 40;
    for (const k of r.karts) k.water.gal = which === 'timeout' ? 17 + k.id : (which === 'out' ? k.human : !k.human) ? 0 : 7;
    r.stepExtra(r, plaza, [], DT);
    if (which === 'out') {
      assert.equal(r.phase, 'race', 'eliminated human waits for battle resolution');
      assert.equal(raceScore(r, {}), null);
      r.time = 150;
      r.stepExtra(r, plaza, [], DT);
    }
    if (which !== 'out') assert.equal(r.karts[r.player].finished, false);
    checkScore(raceScore(r, {}), 'water-fight', { class: 'boil' }, which === 'out' ? 1 : 8);
  }
});

test('rejects debug, localOnly, unranked, autoplay, AI, estimated, DQ, unfinished, invalid crypto, and out-of-range', () => {
  const r = quickRun();
  for (const o of [{ localOnly: true }, { unranked: true }, { autoplay: true }]) assert.equal(raceScore(r, o), null);
  for (const edit of [
    { phase: 'race' }, { player: -1 }, { trackId: 'graybox' }, { classId: 'unranked' },
    { laps: 2 }, { finishOrder: [] }, { drivers: r.karts.map(() => ({})) }, { mode: 'practice' },
  ]) assert.equal(raceScore({ ...r, ...edit }, {}), null);
  for (const edit of [{ estimated: true }, { dq: 'under 10 gallons' }, { eligible: false }, { human: false }, { time: NaN }]) {
    assert.equal(raceScore({ ...r, results: r.results.map((h) => (h.human ? { ...h, ...edit } : h)) }, {}), null);
  }
  const m = mockHost('http://localhost/g/tub-rally/', true);
  m.send('ready');
  m.api.finish(r, { localOnly: true });
  assert.equal(m.show('results'), null);
  assert.equal(m.posts.length, 1);

  // Crypto unavailable fails closed without throwing
  const noCrypto = mockHost('http://localhost/g/tub-rally/', true, null);
  noCrypto.send('ready');
  noCrypto.api.finish(r, {});
  assert.equal(noCrypto.show('results'), null);
});

test('Grand Prix 4-leg provenance: continued cup, trophy reuse, legacy exclusion, estimated rejection, no fresh-tab retroactive share', () => {
  const cup = CUPS[0];
  let g = { id: 'cup-live-1', runId: webcrypto.randomUUID(), eligible: true, cup: cup.id, tracks: cup.tracks, table: {} };
  let m = mockHost('http://localhost/g/tub-rally/', true);
  const estHost = mockHost('http://localhost/g/tub-rally/', true);
  const legHost = mockHost('http://localhost/g/tub-rally/', true);
  m.send('ready'); estHost.send('ready'); legHost.send('ready');
  const opts = { team: HUMAN, classId: 'splash', seed: 51 };
  let rivals;

  for (let i = 0; i < 4; i++) {
    const tr = course(cup.tracks[i]);
    g.round = g.recorded = i;
    opts.seed += 17;
    const r = runSim(makeRace(tr, { player: HUMAN, mode: 'gp', classId: opts.classId, seed: opts.seed, rivals }), tr);
    rivals ??= r.karts.filter((k) => !k.human).map((k) => k.team);
    for (const res of r.results) {
      const row = g.table[res.team] ??= { team: res.team, human: res.human, points: 0, clean: 0, bribes: 0 };
      row.points += res.points; row.clean += +res.clean; row.bribes += res.tickets;
    }
    assert.equal(cupLegOk(g, r, opts), true);
    m.api.finish(r, opts, g);
    const badR = { ...r, results: r.results.map((x) => (x.human && i === 0 ? { ...x, estimated: true, eligible: false } : x)) };
    estHost.api.finish(badR, opts, g);
    const legacyG = { ...structuredClone(g), id: 'legacy-bathhouse-splash-51', eligible: false };
    legHost.api.finish(r, opts, legacyG);

    assert.equal(m.show('results'), null, 'GP race results never offer cup share');
    assert.equal(estHost.show('standings'), null);
    assert.equal(estHost.show('trophy'), null);
    assert.equal(legHost.show('standings'), null);
    assert.equal(legHost.show('trophy'), null);
    if (i < 3) assert.equal(m.show('standings'), null, 'intermediate standings never share');

    // Simulate page reload + Continue cup after leg 2
    if (i === 1) {
      m = mockHost('http://localhost/g/tub-rally/', true);
      m.send('ready');
      g = structuredClone(g);
      m.api.resume(g, opts);
      estHost.api.resume(structuredClone(g), opts);
      legHost.api.resume({ ...structuredClone(g), id: 'legacy-bathhouse-splash-51', eligible: false }, opts);
      assert.equal(m.show('standings'), null);
    }
  }

  assert.equal(m.posts.length, 1);
  const standBtn = m.show('standings');
  assert.ok(standBtn && standBtn.textContent === 'Share Score');
  assert.match(standBtn.unit.textContent, /^\d+ points?$/);
  m.api.activate(standBtn);
  const msg = m.posts.at(-1);
  checkScore(Object.freeze({ board: msg.board, dimensions: Object.freeze(msg.dimensions), value: msg.value }),
    'grand-prix', { cup: g.cup, class: opts.classId }, g.table[HUMAN].points);
  assert.equal(msg.runId, g.runId, 'preserves cup runId across continued reload');
  m.send('closed');

  // Trophy ceremony and same-tab revisit preserve exact same runId
  const trophyBtn = m.show('trophy');
  m.api.activate(trophyBtn);
  assert.deepEqual(m.posts.at(-1), msg);
  m.send('closed');
  m.api.clear();
  m.api.resume(structuredClone(g), opts);
  m.api.activate(m.show('standings'));
  assert.deepEqual(m.posts.at(-1), msg);
  m.send('closed');

  // Fresh tab loading already-completed round 3 checkpoint cannot share retroactively
  const freshTab = mockHost('http://localhost/g/tub-rally/', true);
  freshTab.send('ready');
  freshTab.api.resume(structuredClone(g), opts);
  assert.equal(freshTab.show('standings'), null);
  assert.equal(freshTab.show('trophy'), null);
});

test('all 7 boards verified, zero runtime network calls in bridge/build, valid compiled scripts, and byte budgets hold', () => {
  assert.deepEqual([...checkedBoards].sort(), INVENTORY.map((b) => b.id).sort());
  const bridgeSrc = readFileSync('src/js/scoreboard.js', 'utf8');
  for (const bad of [/\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bsendBeacon\b/, /postMessage\([^)]*['"]\*['"]/, /localStorage/]) {
    assert.doesNotMatch(bridgeSrc, bad, `scoreboard.js must not match ${bad}`);
  }
  const html = readFileSync('index.html', 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length > 0);
  scripts.forEach(([, src]) => new Script(src));
  const sz = (f) => statSync(f).size;
  const idx = sz('index.html'), vendor = sz('vendor/three-r186.min.js');
  const first = idx + vendor + ['pack-core', 'tracks', 'track-bathhouse-row', 'pack-row', 'pack-mtn', 'models-row', 'models-downtown', 'crew', 'crew-prints', 'finale', 'teach'].reduce((s, f) => s + sz('assets/' + f + '.js'), 0);
  const total = idx + vendor + readdirSync('assets').reduce((s, f) => s + sz('assets/' + f), 0);
  assert.ok(idx <= 700 * 1024, `index.html ${idx} <= 716800`);
  assert.ok(first <= Math.floor(2.2 * 1024 * 1024), `first race ${first} <= 2306867`);
  assert.ok(total <= 5 * 1024 * 1024, `total ${total} <= 5242880`);
});
