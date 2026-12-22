// W2-B15 (W1-S1-01): Phase-aware launch timing cues, mode-aware goals, jet spacing & hazard deferral,
// unseen tip survival across finishes and blocked storage, brake-to-reverse, and rear-drop item semantics.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { DEFAULT_KEYS, canSkipTipCode } from '../src/js/ui/input.js';
import { createSaveWriter, DEFAULT_SAVE } from '../src/js/save.js';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { useItem } from '../src/js/sim/items.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function loadTeach() {
  const src = fs.readFileSync(path.join(ROOT, 'assets', 'teach.js'), 'utf8');
  const fakeSpan = { textContent: '', addEventListener() {} };
  const fakeBtn = { textContent: '', addEventListener() {} };
  const fakeTip = { className: '', hidden: true, innerHTML: '', firstChild: fakeSpan, lastChild: fakeBtn, isConnected: true };
  const ctx = { console, document: { createElement: () => fakeTip } };
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);
  return { teach: ctx.TR_TEACH, fakeTip, fakeSpan, fakeBtn };
}

function loadTrack(id = 'bathhouse-row') {
  return new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', `${id}.json`), 'utf8')));
}

test('W1-S1-01: launch tip separates READY wait, SET 0.45 s wait, final 0.45 s Now!, and Auto-push across devices and remaps', () => {
  const { teach, fakeTip, fakeSpan, fakeBtn } = loadTeach();
  const srLog = [];
  const hud = {
    root: { appendChild() {} },
    el: { sr: { set textContent(v) { srLog.push(v); } } },
  };
  const rebound = { ...JSON.parse(JSON.stringify(DEFAULT_KEYS)), push: ['KeyT'], item: ['KeyQ'], hop: ['KeyZ'] };

  // KeyT bound to driving cannot skip tips
  assert.equal(canSkipTipCode('KeyT', DEFAULT_KEYS), true, 'unbound KeyT skips tips');
  assert.equal(canSkipTipCode('KeyT', rebound), false, 'bound KeyT drives without skipping tips');

  teach.tipStart(hud, () => {}, { seen: [], onProgress: () => {} });
  const mk = (phase, time, extra = {}) => ({
    race: { phase, time, mode: extra.mode || 'quick', noItems: !!extra.noItems, battle: false, row: false },
    track: null,
    me: { vf: 0, drift: 0, held: null, task: null, state: 'run', finished: false, water: { gal: 42, cap: 42, refillFx: 0 }, ...(extra.me || {}) },
    steer: extra.steer ?? 0,
    hop: !!extra.hop,
    brake: !!extra.brake,
    dev: extra.dev || 'keyboard',
    auto: !!extra.auto,
    binds: extra.binds || rebound,
    lefty: !!extra.lefty,
    wrongWay: !!extra.wrongWay,
    warn: !!extra.warn,
    daily: !!extra.daily,
  });

  // READY (-2.8 s): waits for SET, names rebound key T, and omits "(T)" from Skip button because T is bound
  teach.tipStep(mk('countdown', -2.8));
  assert.equal(teach.tipVisible(), true);
  assert.match(fakeSpan.textContent, /Wait for SET, then hold T just before SCRUB!/);
  assert.equal(fakeBtn.textContent, 'Skip tips', 'Skip label omits (T) when T is bound to driving');

  // SET (-1.8 s): still warns to WAIT for the final 0.45 s (avoiding the -1.6 s false-start zone)
  teach.tipStep(mk('countdown', -1.8));
  assert.match(fakeSpan.textContent, /^Wait! Hold T in the final 0\.45 s before SCRUB!/);

  // Final 0.45 s window (-0.30 s): flips to explicit Now! cue and announces onset to SR
  teach.tipStep(mk('countdown', -0.30));
  assert.match(fakeSpan.textContent, /^Now! Hold T through SCRUB! for a GREAT START\./);
  assert.equal(srLog.length, 2, 'SR announces launch wait and final 0.45 s Now! onset once each');

  // Gamepad and manual touch final 0.45 s cues
  assert.match(teach.say('launch', 'gamepad', false, rebound, false, { time: -0.3 }), /^Now! Hold A or RT through SCRUB!/);
  assert.match(teach.say('launch', 'touch', false, rebound, false, { time: -0.3 }), /^Now! Hold Push through SCRUB!/);
  // Auto-push never encourages early hold at any countdown tick
  for (const tm of [-2.8, -1.8, -0.3]) {
    assert.match(teach.say('launch', 'touch', true, rebound, false, { time: tm }), /^Wait for SCRUB! Auto-push starts on go/);
  }
  assert.equal(fakeTip.hidden, false);
});

test('W1-S1-01: goal tip is mode-aware (Time Trial clock, Daily place-then-time, Pack finish first), item respects noItems & jet3, and warn/circle defer unseen lessons', () => {
  const { teach, fakeTip, fakeSpan } = loadTeach();
  const hud = { root: { appendChild() {} }, el: { sr: { textContent: '' } } };
  const kb = JSON.parse(JSON.stringify(DEFAULT_KEYS));

  // Mode-aware goal wording across keyboard, gamepad, touch (manual & auto)
  assert.match(teach.say('goal', 'keyboard', false, kb, false, { mode: 'timetrial' }), /^Goal: beat the clock\. Hold ↑ to push/);
  assert.match(teach.say('goal', 'touch', true, kb, true, { mode: 'timetrial' }), /^Goal: beat the clock\. Drag the right side to steer\./);
  assert.match(teach.say('goal', 'keyboard', false, kb, false, { mode: 'quick', daily: true }), /^Daily: best place, then time\. Hold ↑ to push/);
  assert.equal(teach.say('goal', 'keyboard', false, kb), 'Goal: finish first. Hold ↑ to push, ← → to steer.');

  // Triple Thermal Jet teaches burst spacing
  assert.match(teach.say('item', 'keyboard', false, kb, false, { held: 'jet3' }), /space the three bursts/i);
  assert.match(teach.say('item', 'touch', true, kb, false, { held: 'jet3' }), /Tap Item.*space the three bursts/i);

  // Solo Time Trial (noItems: true) shows clock goal, never fires item tip, saves only seen lessons on finish
  let optOut = 0, saved = null;
  teach.tipStart(hud, () => { optOut++; }, { seen: [], onProgress: (ids) => { saved = ids; } });
  const step = (c) => teach.tipStep({
    race: { phase: 'race', time: 0.2, mode: 'timetrial', noItems: true, battle: false, row: false, ...(c.race || {}) },
    track: null,
    me: { vf: 0, drift: 0, held: null, task: null, state: 'run', finished: false, water: { gal: 42, cap: 42, refillFx: 0 }, ...(c.me || {}) },
    steer: 0, hop: false, brake: false, dev: 'keyboard', auto: false, binds: kb, lefty: false, wrongWay: false, warn: !!c.warn, daily: false,
  });

  step({ race: { phase: 'countdown', time: -2.5 } });
  step({ race: { phase: 'race', time: 0.05 } }); // launch finishes
  step({ race: { phase: 'race', time: 0.1 } }); // goal starts
  assert.match(fakeSpan.textContent, /^Goal: beat the clock\./, 'Time Trial teaches clock goal');
  step({ race: { phase: 'race', time: 0.5 }, me: { vf: 8 } }); // goal completes
  // Even if held were set while noItems: true, item lesson does not fire
  for (let i = 0; i < 60; i++) step({ race: { phase: 'race', time: 1 + i / 60, noItems: true }, me: { vf: 10, held: 'duck' } });
  assert.equal(teach.tipVisible(), false, 'item lesson gated by !noItems');
  teach.tipFinish();
  assert.equal(optOut, 0, 'finish does not set seenIntro opt-out');
  assert.deepEqual([...saved].sort(), ['goal', 'launch'], 'only actually completed tips saved');

  // Next race (Quick Race with items): already-seen launch/goal skipped; item lesson yields to incoming hazard without burning
  teach.tipStart(hud, () => { optOut++; }, { seen: saved, onProgress: (ids) => { saved = ids; } });
  step({ race: { phase: 'countdown', time: -2.5, mode: 'quick', noItems: false } });
  assert.equal(teach.tipVisible(), false, 'seen launch tip does not repeat');
  step({ race: { phase: 'race', time: 1.0, mode: 'quick', noItems: false }, me: { vf: 10, held: 'jet3' } });
  assert.equal(teach.tipState().tip, 'item');
  assert.match(fakeSpan.textContent, /space the three bursts/);
  // Incoming hazard hides tip without marking item done
  step({ race: { phase: 'race', time: 1.1, mode: 'quick', noItems: false }, me: { vf: 10, held: 'jet3' }, warn: true });
  assert.equal(fakeTip.hidden, true, 'tip yields to active incoming hazard');
  assert.equal(teach.tipState().done.includes('item'), false, 'hazard interruption does not burn item tip');
  // Clears hazard -> item tip resumes
  step({ race: { phase: 'race', time: 1.2, mode: 'quick', noItems: false }, me: { vf: 10, held: 'jet3' }, warn: false });
  assert.equal(teach.tipVisible(), true, 'item tip resumes once hazard clears');
});

test('W1-S1-01: blocked storage keeps partial seenTips, Skip, and Show coherent in-tab', () => {
  const throwErr = () => { throw new Error('SecurityError: storage blocked'); };
  const w = createSaveWriter({ read: throwErr, write: throwErr, backup: throwErr, cupRead: null });
  const sv = w.load();
  assert.equal(sv.settings.seenIntro, false);
  assert.deepEqual(sv.settings.seenTips, []);
  const r1 = w.commit(sv, { settings: { seenTips: ['launch', 'goal'] } });
  assert.equal(r1.stored, false);
  assert.equal(sv.settings.seenIntro, false, 'finish progress keeps seenIntro=false in-tab');
  assert.deepEqual(sv.settings.seenTips, ['launch', 'goal'], 'in-tab seenTips retained under blocked storage');
  w.commit(sv, { settings: { seenIntro: true } });
  assert.equal(sv.settings.seenIntro, true, 'explicit Skip persists in-tab under blocked storage');
  w.commit(sv, { settings: { seenIntro: false, seenTips: [] } });
  assert.equal(sv.settings.seenIntro, false, 'Show tips clears seenIntro in-tab');
  assert.deepEqual(sv.settings.seenTips, [], 'Show tips resets seenTips in-tab');
});

test('W1-S1-01: countdown timing thresholds (-2.0 false start, -1.0 neutral, -0.3 boost), brake-to-reverse, and rear-drop items match documentation', () => {
  const track = loadTrack('bathhouse-row');
  const runLaunch = (holdAt) => {
    const r = makeRace(track, { laps: 1, classId: 'soak', player: 'engine-six', seed: 7, mode: 'quick', count: 2 });
    const me = r.karts[r.player];
    const events = [];
    while (r.phase === 'countdown') {
      const push = holdAt != null && r.time >= holdAt ? 1 : 0;
      const inp = [];
      inp[r.player] = { steer: 0, push, rawPush: push, brake: false, hop: false, item: false, back: false, asked: true };
      stepRace(r, track, inp, DT);
      for (const e of me.events) events.push(e);
    }
    return { state: me.state, stateT: me.stateT, boostKind: me.boostKind, events };
  };

  const early = runLaunch(-2.0);
  assert.equal(early.state, 'swap', '-2.0 s hold incurs false-start swap');
  assert.ok(Math.abs(early.stateT - 0.7) < 0.05, `false-start stumble lasts 0.7 s (got ${early.stateT})`);
  assert.ok(early.events.some((e) => e.type === 'falsestart'));

  const neutral = runLaunch(-1.0);
  assert.equal(neutral.state, 'run', '-1.0 s hold is neutral (no stumble)');
  assert.equal(neutral.boostKind, '', '-1.0 s hold earns no start boost');

  const boost = runLaunch(-0.3);
  assert.equal(boost.state, 'run');
  assert.equal(boost.boostKind, 'start', '-0.3 s hold earns Great Start boost');

  // Brake slows forward motion, then holding Brake past rest reverses (vf < 0)
  const r = makeRace(track, { laps: 1, classId: 'soak', player: 'engine-six', seed: 7, mode: 'quick', count: 2 });
  r.phase = 'race'; r.time = 1;
  const me = r.karts[r.player];
  me.vf = 6;
  const inp = [];
  inp[r.player] = { steer: 0, push: 0, rawPush: 0, brake: true, hop: false, item: false, back: false, asked: true };
  for (let i = 0; i < 15; i++) stepRace(r, track, inp, DT);
  assert.ok(me.vf > 0 && me.vf < 6, `brief brake slows forward speed (${me.vf.toFixed(2)})`);
  for (let i = 0; i < 90; i++) stepRace(r, track, inp, DT);
  assert.ok(me.vf < -1, `holding brake past rest reverses (${me.vf.toFixed(2)})`);

  // Rear-drop items: Soap & Bath Bomb deploy behind with back=true; Duck & Loofah stay forward-only
  const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw);
  for (const [item, expectRear] of [['soap', true], ['bomb', true], ['duck', false], ['loofah', false]]) {
    r.items.live.length = 0;
    me.held = item;
    me.heldN = 1;
    me.shield = item === 'loofah' ? 3 : 0;
    useItem(r, track, me, true);
    const obj = r.items.live[0];
    assert.ok(obj, `${item} spawned live object`);
    const dot = (obj.x - me.x) * fx + (obj.z - me.z) * fz;
    if (expectRear) assert.ok(dot < 0, `${item} deploys behind tub (dot=${dot.toFixed(2)})`);
    else assert.ok(dot > 0, `${item} stays forward-only even when back=true (dot=${dot.toFixed(2)})`);
  }
});
