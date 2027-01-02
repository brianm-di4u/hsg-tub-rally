// W4-B08 (W6-S2-07 / s2-fact-recall): Pure makeFactDeck state machine transitions and
// Hud suppression / onFactShown gating under active/pending tips and urgent race cues.
import test from 'node:test';
import assert from 'node:assert/strict';
import { factAt, makeFactDeck, BATTLE_GOAL, LANDMARK_NAMES } from '../src/js/data/facts.js';
import { Hud } from '../src/js/ui/hud.js';

function makeMockHud() {
  const makeNode = (tag = 'div') => {
    const attrs = new Map();
    const classes = new Set();
    let txt = '';
    const node = {
      tagName: tag.toUpperCase(),
      hidden: tag === 'button',
      disabled: false,
      style: { setProperty() {} },
      dataset: {},
      width: 150, height: 96,
      parentNode: null, isConnected: true,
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
      getContext: () => new Proxy({}, { get: (_, prop) => (prop === 'canvas' ? node : () => {}) }),
      querySelector: () => makeNode('span'),
      set textContent(v) { txt = String(v); },
      get textContent() { return txt; },
    };
    return node;
  };
  const nodes = {};
  for (const [sel, tag] of [
    ['#item-status', 'div'], ['.hud-effects', 'div'], ['#water-status', 'div'], ['.hud-warn', 'div'],
    ['.hud-lap', 'canvas'], ['.hud-time', 'div'], ['.hud-timec', 'canvas'], ['.hud-place', 'canvas'],
    ['.hud-water', 'canvas'], ['.hud-volume b', 'b'], ['.hud-pips', 'div'], ['.hud-map', 'canvas'],
    ['.hud-count', 'canvas'], ['.hud-call', 'div'], ['.hud-fact', 'p'], ['.hud-start', 'p'],
    ['.hud-lm', 'p'], ['.hud-skip', 'button'], ['.item-name', 'small'], ['.item-icon', 'canvas'],
    ['.tk-n', 'b'], ['.tk-l', 'small'], ['.hud-par', 'small'], ['#hud-sr', 'div'],
    ['.hud-item', 'div'], ['.hud-task', 'div'], ['.t-name', 'b'], ['.t-how', 'span'],
    ['.t-time', 'span'], ['.t-sr', 'span'], ['.t-meter', 'canvas'], ['.hud-tip', 'div'],
  ]) nodes[sel] = makeNode(tag);
  nodes['.hud-tip'].hidden = true;
  for (const k of ['.hud-place', '.hud-par', '.hud-volume b', '.tk-n']) nodes[k].parentNode = makeNode();
  const root = {
    classList: makeNode().classList,
    innerHTML: '',
    querySelector: (s) => nodes[s] || null,
  };
  root.classList.add('on');
  globalThis.document = { getElementById: () => null };
  globalThis.window = { innerWidth: 1280 };
  const hud = new Hud(root);
  return { hud, root, nodes };
}

test('W6-S2-07 (s2-fact-recall): makeFactDeck retains suppressed fact until shown, recalls fact + latest landmark on Pause, and never burns cursor on repeat pauses', () => {
  const deck = makeFactDeck();
  const f0 = factAt('bathhouse-row', 0);
  const f1 = factAt('bathhouse-row', 1);
  const f2 = factAt('bathhouse-row', 2);

  // 1. start draws candidate without advancing cursor
  const started = deck.start('bathhouse-row', true);
  assert.equal(started.t, f0.t);
  assert.deepEqual(deck.state(), { cursor: 0, current: f0.t, shown: false, pause: '', landmark: '' });

  // 2. Restarting before fact0 was ever shown keeps cursor at 0 (no silent loss)
  const restarted = deck.start('bathhouse-row', true);
  assert.equal(restarted.t, f0.t);
  assert.equal(deck.state().cursor, 0);

  // 3. Pause while suppressed recalls fact0, increments cursor once, and caches pause recall
  const p1 = deck.forPause('bathhouse-row');
  assert.equal(p1.fact.t, f0.t, 'Pause recalls suppressed countdown fact');
  assert.equal(p1.landmark, '', 'no landmark passed yet');
  assert.equal(deck.state().cursor, 1);
  assert.equal(deck.state().shown, true);

  // 4. Repeated pauses reuse cached pause fact without consuming unrelated facts
  for (let i = 0; i < 4; i++) {
    const rep = deck.forPause('bathhouse-row');
    assert.equal(rep.fact.t, f0.t, `repeat pause #${i + 1} keeps recalled fact`);
    assert.equal(deck.state().cursor, 1, `repeat pause #${i + 1} does not advance cursor`);
  }

  // 5. Passing landmarks updates latest passed landmark on Pause without burning cursor
  deck.setLandmark(LANDMARK_NAMES.fordyce);
  assert.deepEqual(deck.forPause('bathhouse-row'), { fact: f0, landmark: LANDMARK_NAMES.fordyce });
  deck.setLandmark(LANDMARK_NAMES.buckstaff);
  assert.deepEqual(deck.forPause('bathhouse-row'), { fact: f0, landmark: LANDMARK_NAMES.buckstaff });
  assert.equal(deck.state().cursor, 1, 'landmark updates and post-landmark pauses consume zero facts');

  // 6. Late markShown after Pause already recalled fact0 is a no-op (no double increment)
  assert.equal(deck.markShown(f0.t), false);
  assert.equal(deck.state().cursor, 1);

  // 7. Results draws the next unseen fact (f1) and clears active race state
  const res1 = deck.forResults('bathhouse-row');
  assert.equal(res1.t, f1.t);
  assert.equal(deck.state().cursor, 2);
  assert.equal(deck.state().current, '');

  // 8. When countdown fact IS actually shown on HUD (S2-25: tips OFF), Pause shows a DIFFERENT fact and Results shows another
  const s2 = deck.start('bathhouse-row', true);
  assert.equal(s2.t, f2.t);
  assert.equal(deck.markShown(BATTLE_GOAL.t), false, 'mismatched text does not mark current fact shown');
  assert.equal(deck.markShown(f2.t), true, 'matching visible HUD fact marks shown and increments cursor');
  assert.equal(deck.state().cursor, 3);
  const p2 = deck.forPause('bathhouse-row');
  assert.equal(p2.fact.t, factAt('bathhouse-row', 3).t, 'Pause shows fresh fact distinct from already-shown HUD fact');
  assert.notEqual(p2.fact.t, f2.t);
  assert.equal(deck.forPause('bathhouse-row').fact.t, p2.fact.t, 'second Pause in same race reuses p2');
  assert.equal(deck.state().cursor, 4);
  const res2 = deck.forResults('bathhouse-row');
  assert.equal(res2.t, factAt('bathhouse-row', 4).t);
  assert.equal(deck.state().cursor, 5);

  // 9. Suppressed fact with zero pauses is still rediscovered on Results instead of skipped
  const f5 = factAt('park-avenue', 5);
  assert.equal(deck.start('park-avenue', true).t, f5.t);
  assert.equal(deck.state().cursor, 5);
  assert.equal(deck.forResults('park-avenue').t, f5.t, 'unshown fact surfaces on Results');
  assert.equal(deck.state().cursor, 6);

  // 10. Inactive race (Water Fight / autoplay) and clear() never advance cursor on start
  assert.equal(deck.start('hill-wheatley', false), null);
  assert.equal(deck.state().cursor, 6);
  deck.start('park-avenue', true);
  deck.clear();
  assert.equal(deck.state().current, '');
  assert.equal(deck.state().cursor, 6);
});

test('W6-S2-07: Hud suppresses .hud-fact and withholds onFactShown while tips are pending/open or urgent cues dominate', () => {
  const { hud, root, nodes } = makeMockHud();
  const deck = makeFactDeck();
  const f0 = deck.start('bathhouse-row', true);
  hud.fact = f0.t;
  hud.onFactShown = (text) => deck.markShown(text);

  const makeRaceState = (overrides = {}) => ({
    mode: 'quick', phase: 'countdown', time: -3.0, laps: 3, player: 0, noItems: false,
    items: { live: [] },
    karts: [{
      id: 0, human: true, place: 1, lap: 1, out: false, finished: false, state: 'run', dropped: null,
      water: { gal: 38, cap: 38, tf: 0, tr: 0 },
      items: { towel: true, mat: true, soap: true, loofah: true },
      held: null, heldN: 0, shield: 0, tickets: 0, task: null,
    }],
    ...overrides,
  });

  // 1. Frame 0 with launch tip pending (tip element still hidden before first tipStep) -> suppressed, NOT marked shown!
  globalThis.TR_TEACH = { tipState: () => ({ on: true, tip: null, done: [] }) };
  let race = makeRaceState();
  hud.update(race, null, race.karts[0], 1 / 60, null);
  assert.equal(nodes['.hud-fact'].classList.contains('show'), false, 'fact hidden while launch tip pending on frame 0');
  assert.equal(deck.state().shown, false, 'pending tip does not mark fact shown');
  assert.equal(deck.state().cursor, 0);

  // 2. Tip element actively open -> suppressed, NOT marked shown
  nodes['.hud-tip'].hidden = false;
  globalThis.TR_TEACH = { tipState: () => ({ on: true, tip: 'launch', done: [] }) };
  hud.update(race, null, race.karts[0], 1 / 60, null);
  assert.equal(nodes['.hud-fact'].classList.contains('show'), false);
  assert.equal(deck.state().shown, false);

  // 3. SCRUB! handoff tick where launch just finished and goal tip is about to open -> still suppressed, zero flicker!
  nodes['.hud-tip'].hidden = true;
  globalThis.TR_TEACH = { tipState: () => ({ on: true, tip: null, done: ['launch'] }) };
  race = makeRaceState({ phase: 'race', time: 0.05 });
  hud.update(race, null, race.karts[0], 1 / 60, null);
  assert.equal(nodes['.hud-fact'].classList.contains('show'), false, 'fact stays suppressed across launch->goal handoff');
  assert.equal(deck.state().shown, false);

  // 4. Urgent race cue (fumble / judge task / wrongWay) suppresses fact even with tips OFF
  globalThis.TR_TEACH = { tipState: () => ({ on: false, tip: null, done: ['launch', 'goal'] }) };
  race = makeRaceState({ phase: 'countdown', time: -3.0 });
  race.karts[0].state = 'circle'; race.karts[0].dropped = 'mat'; race.karts[0].items.mat = false;
  hud.update(race, null, race.karts[0], 1 / 60, null);
  assert.equal(nodes['.hud-fact'].classList.contains('show'), false, 'urgent recovery suppresses fact');
  assert.equal(deck.state().shown, false);

  // 5. Held HUD or startHint overlapping at SET suppresses onFactShown
  race.karts[0].state = 'run'; race.karts[0].dropped = null; race.karts[0].items.mat = true;
  root.classList.add('held');
  hud.update(race, null, race.karts[0], 1 / 60, null);
  assert.equal(deck.state().shown, false, 'held HUD does not mark fact shown');
  root.classList.remove('held');

  hud.startHint = 'Hold Push right before SCRUB!';
  race.time = -1.5;
  hud.update(race, null, race.karts[0], 1 / 60, null);
  assert.equal(deck.state().shown, false, 'startHint dominating .hud-fact does not mark fact shown');

  // 6. Clean READY frame with tips OFF and zero competing cues -> .hud-fact shows and marks deck shown!
  hud.startHint = '';
  race.time = -3.0;
  hud.update(race, null, race.karts[0], 1 / 60, null);
  assert.equal(nodes['.hud-fact'].classList.contains('show'), true, 'fact shows cleanly when unobstructed');
  assert.equal(nodes['.hud-fact'].textContent, f0.t);
  assert.equal(deck.state().shown, true, 'visible HUD fact marks deck shown');
  assert.equal(deck.state().cursor, 1);

  delete globalThis.TR_TEACH;
});
