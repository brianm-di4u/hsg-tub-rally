import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { DEFAULT_KEYS } from '../src/js/ui/input.js';
import { createSaveWriter, DEFAULT_SAVE } from '../src/js/save.js';
import { SFX } from '../src/js/ui/audio.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function loadTeach() {
  const src = fs.readFileSync(path.join(ROOT, 'assets', 'teach.js'), 'utf8');
  const fakeSpan = { textContent: '', addEventListener() {} };
  const fakeBtn = { textContent: '', addEventListener() {} };
  const fakeTip = { className: '', hidden: true, innerHTML: '', firstChild: fakeSpan, lastChild: fakeBtn, isConnected: true };
  const ctx = {
    console,
    document: { createElement: () => fakeTip },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);
  return { teach: ctx.TR_TEACH, fakeTip, fakeSpan, fakeBtn };
}

test('W2-S4-01 / motion-launch-cue: teach.js shows binding-aware launch timing during countdown, introduces Push at SCRUB!, and preserves unseen lessons across interruptions & finish', () => {
  const { teach, fakeTip, fakeSpan } = loadTeach();
  const hud = { root: { appendChild() {} }, el: { sr: { textContent: '' } } };
  let seenOptOut = 0;
  let savedProgress = null;
  const rebound = { ...JSON.parse(JSON.stringify(DEFAULT_KEYS)), push: ['KeyI'], hop: ['KeyZ'] };

  teach.tipStart(hud, () => { seenOptOut++; }, { seen: [], onProgress: (ids) => { savedProgress = ids; } });

  const mkCtx = (phase, time, extra = {}) => ({
    race: { phase, time, battle: false, row: false },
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
  });

  // During READY / SET countdown: launch timing cue is shown (rebound key I), NOT "Goal: finish first. Hold I to push"
  teach.tipStep(mkCtx('countdown', -2.8));
  assert.equal(teach.tipVisible(), true, 'launch tip visible during READY');
  assert.match(fakeSpan.textContent, /Wait for SET, then hold I just before SCRUB! for a boost\./);
  assert.doesNotMatch(fakeSpan.textContent, /^Goal:/, 'sustained Push goal tip does not fire during countdown');

  // Auto-push wording during countdown waits for SCRUB!
  assert.match(teach.say('launch', 'touch', true, rebound, false), /Wait for SCRUB! Auto-push starts on go; drag the left side to steer\./);
  assert.match(teach.say('launch', 'touch', true, rebound, true), /drag the right side to steer\./);
  assert.match(teach.say('launch', 'gamepad', false, rebound, false), /Wait for SET, then hold A just before SCRUB!/);

  // At SCRUB! (phase === 'race'): launch finishes with gap=0 and goal starts immediately
  teach.tipStep(mkCtx('race', 0.02));
  assert.equal(teach.tipState().done.includes('launch'), true, 'launch marked done at SCRUB!');
  teach.tipStep(mkCtx('race', 0.04));
  assert.equal(teach.tipVisible(), true, 'sustained Push goal tip appears at SCRUB!');
  assert.match(fakeSpan.textContent, /Goal: finish first\. Hold I to push/);

  // Reaching speed dismisses goal
  teach.tipStep(mkCtx('race', 0.5, { me: { vf: 8 } }));
  assert.equal(teach.tipState().done.includes('goal'), true, 'goal dismissed once moving');

  // Trigger item tip, then interrupt it with fumble circle -> unseen item lesson is NOT burned!
  for (let i = 0; i < 60; i++) teach.tipStep(mkCtx('race', 2 + i / 60, { me: { vf: 10, held: 'duck' } }));
  assert.equal(teach.tipState().tip, 'item', 'item lesson active');
  teach.tipStep(mkCtx('race', 3.1, { me: { vf: 2, held: 'duck', state: 'circle' } }));
  assert.equal(fakeTip.hidden, true, 'tip hidden during fumble circle interruption');
  assert.equal(teach.tipState().done.includes('item'), false, 'interrupted item tip not marked done');

  // Resume after interruption -> item tip resumes cleanly
  teach.tipStep(mkCtx('race', 4.6, { me: { vf: 10, held: 'duck', state: 'run' } }));
  assert.equal(teach.tipVisible(), true, 'item tip resumes after interruption');

  // Finish Race 1 -> saves completed tips WITHOUT setting seenIntro (unseen tips survive!)
  teach.tipFinish();
  assert.equal(seenOptOut, 0, 'tipFinish does not opt out via seenIntro=true when unseen tips remain');
  assert.ok(Array.isArray(savedProgress) && savedProgress.includes('launch') && savedProgress.includes('goal'), 'completed tips saved');
  assert.equal(savedProgress.includes('item'), false, 'unseen item tip kept unseen');
  assert.equal(savedProgress.includes('slide'), false, 'unseen slide tip kept unseen');

  // Race 2 starts with savedProgress -> skips launch & goal, still shows unseen item tip!
  teach.tipStart(hud, () => { seenOptOut++; }, { seen: savedProgress, onProgress: (ids) => { savedProgress = ids; } });
  teach.tipStep(mkCtx('countdown', -2.5));
  assert.equal(teach.tipVisible(), false, 'already-seen launch tip does not repeat in Race 2');
  teach.tipStep(mkCtx('race', 1.0, { me: { vf: 10, held: 'duck' } }));
  assert.equal(teach.tipVisible(), true, 'unseen item tip appears in Race 2');
  assert.equal(teach.tipState().tip, 'item');
});

test('W2-S4-01 / s2-focus & tub5_single_step_return: Controls groups/capture state, save seenTips compatibility, and distinct refuse cue', () => {
  const { teach } = loadTeach();
  let curBinds = JSON.parse(JSON.stringify(DEFAULT_KEYS));
  teach.api = { get: () => curBinds, set: (b) => { curBinds = b; }, save: () => {} };

  const html = teach.controlsHtml({}, { capture: 'hop' });
  assert.match(html, /role="group" aria-label="Hop and slide"/, 'controls row exposes role="group" and accessible label');
  assert.match(html, /data-a="hop" data-capturing="1" aria-pressed="true"/, 'captured row exposes distinct data-capturing="1" and aria-pressed="true"');
  assert.match(html, /data-a="push" data-capturing="0" aria-pressed="false"/, 'non-captured row exposes data-capturing="0" and aria-pressed="false"');

  // Save compatibility: seenTips persists and sanitizes cleanly without breaking older v1 saves
  let raw = null;
  const w = createSaveWriter({ read: () => raw, write: (v) => { raw = v; } });
  const init = w.load();
  assert.deepEqual(init.settings.seenTips, [], 'fresh save defaults seenTips to []');
  w.commit(init, { settings: { seenTips: ['launch', 'goal', 'launch'] } });
  const reloaded = w.load();
  assert.deepEqual(reloaded.settings.seenTips, ['launch', 'goal'], 'seenTips deduplicated and persisted');

  // Older save without seenTips loads cleanly with seenIntro=true and seenTips=[]
  const legacy = DEFAULT_SAVE();
  delete legacy.settings.seenIntro;
  delete legacy.settings.seenTips;
  raw = JSON.stringify(legacy);
  const legLoaded = w.load();
  assert.equal(legLoaded.settings.seenIntro, true, 'older save keeps seenIntro=true');
  assert.deepEqual(legLoaded.settings.seenTips, [], 'older save defaults seenTips=[]');

  // Audio: distinct refuse cue exists and differs from tick and confirm
  assert.equal(typeof SFX.refuse, 'function', 'SFX.refuse exists');
  assert.notEqual(SFX.refuse, SFX.tick, 'SFX.refuse differs from SFX.tick');
  assert.notEqual(SFX.refuse, SFX.confirm, 'SFX.refuse differs from SFX.confirm');
});
