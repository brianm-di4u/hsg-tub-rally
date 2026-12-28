import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Hud, threatText, pauseSnapshot } from '../src/js/ui/hud.js';
import { cupCard, cupStanding } from '../src/js/ui/screens.js';

function makeMockHud() {
  const srWrites = [];
  const makeNode = (tag = 'div') => {
    const attrs = new Map();
    const classes = new Set();
    let txt = '';
    const node = {
      tagName: tag.toUpperCase(),
      hidden: false,
      disabled: false,
      style: { setProperty() {} },
      dataset: {},
      width: 150,
      height: 96,
      parentNode: null,
      isConnected: true,
      classList: {
        toggle(c, on) { if (on === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); } else if (on) classes.add(c); else classes.delete(c); },
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      set className(v) { classes.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) classes.add(c); },
      get className() { return [...classes].join(' '); },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      getContext() {
        return new Proxy({}, { get: (_, prop) => (prop === 'canvas' ? node : () => {}) });
      },
      querySelector() { return makeNode('span'); },
      set textContent(v) { txt = String(v); },
      get textContent() { return txt; },
    };
    return node;
  };
  const nodes = {
    '#item-status': makeNode(),
    '.hud-effects': makeNode(),
    '#water-status': makeNode(),
    '.hud-warn': makeNode(),
    '.hud-lap': makeNode('canvas'),
    '.hud-time': makeNode(),
    '.hud-timec': makeNode('canvas'),
    '.hud-place': makeNode('canvas'),
    '.hud-water': makeNode('canvas'),
    '.hud-volume b': makeNode('b'),
    '.hud-pips': makeNode(),
    '.hud-map': makeNode('canvas'),
    '.hud-count': makeNode('canvas'),
    '.hud-call': makeNode(),
    '.hud-fact': makeNode('p'),
    '.hud-start': makeNode('p'),
    '.hud-lm': makeNode('p'),
    '.hud-skip': makeNode('button'),
    '.item-name': makeNode('small'),
    '.item-icon': makeNode('canvas'),
    '.tk-n': makeNode('b'),
    '.tk-l': makeNode('small'),
    '.hud-par': makeNode('small'),
    '#hud-sr': makeNode(),
    '.hud-item': makeNode(),
    '.hud-task': makeNode(),
    '.t-name': makeNode('b'),
    '.t-how': makeNode('span'),
    '.t-time': makeNode('span'),
    '.t-sr': makeNode('span'),
    '.t-meter': makeNode('canvas'),
  };
  for (const k of ['.hud-place', '.hud-par', '.hud-volume b', '.tk-n']) nodes[k].parentNode = makeNode();
  let srVal = '';
  Object.defineProperty(nodes['#hud-sr'], 'textContent', {
    get: () => srVal,
    set: (v) => { srVal = String(v); srWrites.push(srVal); },
  });
  let rawHtml = '';
  const root = {
    classList: makeNode().classList,
    set innerHTML(h) { rawHtml = h; },
    get innerHTML() { return rawHtml; },
    querySelector: (s) => nodes[s] || null,
  };
  globalThis.document = { getElementById: () => null };
  globalThis.window = { innerWidth: 1280 };
  const hud = new Hud(root);
  return { hud, rawHtml, srWrites, nodes };
}

test('W5-S5-05: threatText names all four bearings and pauseSnapshot reports stable full race/task/threat state', () => {
  assert.equal(threatText('left'), 'Incoming from left');
  assert.equal(threatText('right'), 'Incoming from right');
  assert.equal(threatText('ahead'), 'Incoming ahead');
  assert.equal(threatText('behind'), 'Incoming behind');
  assert.equal(threatText(''), 'Incoming');

  const race = {
    mode: 'quick', phase: 'race', time: 24.5, laps: 3, player: 0, noItems: false,
    karts: [{
      place: 2, lap: 2, out: false, finished: false, state: 'circle', dropped: 'mat',
      water: { gal: 8.4, cap: 42 },
      items: { towel: true, mat: false, soap: true, loofah: true },
      held: 'loofah', shield: 2,
      task: null,
    }],
  };
  const snap = pauseSnapshot(race, {}, 'left');
  assert.match(snap, /2ND · Lap 2\/3/);
  assert.match(snap, /Clock 0:24\.50/);
  assert.match(snap, /Water 8 gal \(LOW\)/);
  assert.match(snap, /Retrieving Bath mat/);
  assert.match(snap, /Item Loofah Shield · Guard ×2/);
  assert.match(snap, /Incoming from left/);

  const rowRace = {
    mode: 'row', phase: 'race', time: 11.2, laps: 1, player: 0, noItems: true,
    row: { label: 'Semifinal', stopsOn: true, stops: [{}, {}, {}] },
    karts: [{
      place: 1, lap: 1, out: false, finished: false, state: 'judge', dropped: null,
      water: { gal: 36, cap: 42 },
      items: { towel: true, mat: true, soap: true, loofah: true },
      held: null, shield: 0,
      task: { id: 'jacks', t: 1.5, n: 2 },
    }],
  };
  const rowSnap = pauseSnapshot(rowRace, {}, '');
  assert.match(rowSnap, /1ST · Semifinal/);
  assert.match(rowSnap, /Gear 4\/4/);
  assert.match(rowSnap, /Task .*left\)/);
});

test('W5-S5-05: Hud exposes exactly one live region (#hud-sr), deduplicates directional threats, water crossings, fumble recovery, and task events without timer chatter', () => {
  const { hud, rawHtml, srWrites } = makeMockHud();
  // Verify live-region hygiene in Hud DOM markup
  const liveMatches = rawHtml.match(/role="status"|aria-live="(?:polite|assertive)"/g) || [];
  // Only #hud-sr has role="status" and aria-live="polite" (2 attributes on that 1 element)
  assert.equal(liveMatches.length, 2, 'only #hud-sr carries status/live attributes: ' + JSON.stringify(liveMatches));
  assert.match(rawHtml, /id="hud-sr"/);
  assert.match(rawHtml, /<div class="hud-time" role="timer" aria-live="off">/, 'timer exposes role=timer aria-live=off outside aria-hidden');
  assert.doesNotMatch(rawHtml, /<div class="hud-volume" aria-hidden="true">/, 'water gauge wrapper is not aria-hidden');
  assert.match(rawHtml, /<canvas class="hud-water"[^>]*role="img"/, 'water canvas carries role=img');

  const me = {
    id: 0, team: 'engine-six', place: 1, lap: 1, x: 0, y: 0, z: 0, yaw: 0,
    out: false, finished: false, state: 'run', dropped: null, fumbleWhy: '',
    water: { gal: 42, cap: 42, tf: 0, spillFx: 0, refillFx: 0 },
    items: { towel: true, mat: true, soap: true, loofah: true },
    held: null, heldN: 0, shield: 0, hitImmune: 0, bubbleT: 0, boostT: 0, hoseT: 0, tickets: 0, task: null,
  };
  const race = {
    mode: 'quick', phase: 'race', time: 5, laps: 3, player: 0, noItems: false,
    karts: [me], items: { live: [] },
  };
  const view = { fx: 0, fz: 1 };

  // Frame 0 baseline: no spurious announcements
  hud.update(race, null, me, 1 / 60, view);
  assert.equal(srWrites.length, 0, 'steady baseline emits zero announcements');

  // Left incoming threat (with view fx=0,fz=1, dx=+6 -> side=-6 -> left) -> announced ONCE even if alert + hud.update both fire
  race.items.live.push({ id: 9, type: 'duck', owner: 1, target: 0, x: 6, y: 0, z: 0.5, vx: -12, vz: 0, dead: false });
  hud.say(threatText('left'));
  hud.update(race, null, me, 1 / 60, view);
  hud.update(race, null, me, 1 / 60, view);
  assert.deepEqual(srWrites, ['Incoming from left'], 'left threat announced once with bearing, deduplicated across ticks');

  // Clear threat, then new right threat (dx=-6 -> side=+6 -> right) -> announces right bearing once via hud.update alone
  race.items.live.length = 0;
  hud.update(race, null, me, 1 / 60, view);
  race.items.live.push({ id: 10, type: 'duck', owner: 1, target: 0, x: -6, y: 0, z: 0.5, vx: 12, vz: 0, dead: false });
  hud.update(race, null, me, 1 / 60, view);
  // Same threat drifting across edge quadrants emits zero repeat announcements
  race.items.live[0].x = 0.2; race.items.live[0].z = -6;
  hud.update(race, null, me, 1 / 60, view);
  assert.deepEqual(srWrites, ['Incoming from left', 'Incoming from right']);
  race.items.live.length = 0;
  hud.update(race, null, me, 1 / 60, view);

  // Critical water crossing < 10 gal and recovery >= 10 gal
  srWrites.length = 0;
  me.water.gal = 9.4;
  hud.update(race, null, me, 1 / 60, view);
  hud.update(race, null, me, 1 / 60, view);
  assert.deepEqual(srWrites, ['Low water, below 10 gallons']);
  me.water.gal = 12;
  hud.update(race, null, me, 1 / 60, view);
  assert.deepEqual(srWrites, ['Low water, below 10 gallons', 'Water recovered above 10 gallons']);

  // Fumble loss and restored control (incoming threat during circle must not clobber retrieval notice)
  srWrites.length = 0;
  me.state = 'circle'; me.dropped = 'mat'; me.items.mat = false;
  hud.update(race, null, me, 1 / 60, view);
  race.items.live.push({ id: 11, type: 'duck', owner: 1, target: 0, x: 6, y: 0, z: 0.5, vx: -12, vz: 0, dead: false });
  hud.update(race, null, me, 1 / 60, view);
  race.items.live.length = 0;
  assert.deepEqual(srWrites, ['Auto circle · retrieving Bath mat']);
  me.state = 'run'; me.dropped = null; me.items.mat = true;
  hud.update(race, null, me, 1 / 60, view);
  assert.deepEqual(srWrites, ['Auto circle · retrieving Bath mat', 'Bath mat restored. Driving resumed.']);

  // Judge task start + 20 ticks of countdown timer -> ZERO per-tick timer chatter; progress announces once
  srWrites.length = 0;
  me.task = { j: 0, id: 'jacks', t: 0, n: 0, misses: 0, hold: 0 };
  hud.update(race, null, me, 1 / 60, view);
  assert.equal(srWrites.length, 1, 'task start announced once');
  assert.match(srWrites[0], /Jumping Jacks/i);
  for (let i = 1; i <= 20; i++) {
    me.task.t = i * 0.1;
    hud.update(race, null, me, 1 / 60, view);
  }
  assert.equal(srWrites.length, 1, 'timer ticks emit zero #hud-sr chatter');
  me.task.n = 1;
  hud.update(race, null, me, 1 / 60, view);
  assert.equal(srWrites.length, 2, 'task progress announces once');
  assert.equal(srWrites[1], '1 of 6');
});

test('W5-S5-05: Results/Standings keep a single role=status (#finish-summary) and Settings/Mirror/RaceSetup wire aria-labelledby', () => {
  const rows = [
    { team: 'engine-six', human: true, points: 24, bribes: 5, clean: 2 },
    { team: 'lather-linen', human: false, points: 24, bribes: 3, clean: 1 },
  ];
  const card = cupCard(rows, false, 2);
  const standing = cupStanding(rows, 2, 4);
  assert.match(card, /id="finish-summary" role="status"/, 'cupCard carries single #finish-summary role=status');
  assert.doesNotMatch(standing, /role="status"/, 'cupStanding does not compete with #finish-summary role=status');

  const scrSrc = fs.readFileSync(new URL('../src/js/ui/screens.js', import.meta.url), 'utf8');
  assert.match(scrSrc, /aria-labelledby="s-\$\{k\} \$\{id\}"/, 'Settings chips reference group span + chip id');
  assert.match(scrSrc, /aria-labelledby="s-mirror m-\$\{v\}"/, 'Mirror chips reference group span + chip id');
  assert.match(scrSrc, /aria-labelledby="ro-\$\{k\} ro-\$\{k\}-\$\{v\}"/, 'Race setup chips reference group label + chip id');
  assert.match(scrSrc, /aria-describedby="pause-goal\$\{app\.pauseSnap \? ' pause-snap' : ''\}"/, 'Pause dialog describes itself via pause-goal and pause-snap');
  assert.doesNotMatch(scrSrc, /class="trial-lines" role="status"/, 'trialLines/dailyLines do not add competing status regions');
});
