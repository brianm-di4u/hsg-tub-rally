import test from 'node:test';
import assert from 'node:assert/strict';
import {
  I,
  DEFAULT_KEYS,
  setBindings,
  initInput,
  initTouch,
  rebaseTouch,
  releaseTouch,
  neutralizeDrive,
  releaseAllInputs,
  pollGamepads,
  readIntent,
  consumeMenu,
  consumePause,
} from '../src/js/ui/input.js';

function makeMockEl(clientWidth = 160) {
  const listeners = new Map();
  const classes = new Set();
  const props = {};
  const captured = new Set();
  const released = [];
  return {
    clientWidth,
    disabled: false,
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); },
    },
    style: {
      setProperty(k, v) { props[k] = String(v); },
      getPropertyValue(k) { return props[k] || ''; },
    },
    setPointerCapture(id) { captured.add(id); },
    releasePointerCapture(id) {
      released.push(id);
      if (captured.delete(id)) this.fire('lostpointercapture', { pointerId: id });
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    fire(type, ev = {}) {
      const e = { type, pointerType: 'touch', preventDefault() {}, ...ev };
      for (const fn of listeners.get(type) || []) fn(e);
    },
    _classes: classes,
    _props: props,
    _captured: captured,
    _released: released,
  };
}

function makeWinEnv() {
  const listeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    fire(type, ev = {}) {
      const e = { type, repeat: false, preventDefault() {}, ...ev };
      for (const fn of listeners.get(type) || []) fn(e);
    },
  };
  const doc = { body: { dataset: {} } };
  return { win, doc };
}

function makePad(index, down = [], axes = [0, 0, 0, 0]) {
  return {
    index,
    connected: true,
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({
      pressed: down.includes(i),
      value: down.includes(i) ? 1 : 0,
    })),
  };
}

test('W4-S2-05 / W5-S5-04: lost steering capture and blur zero steer idempotently without disturbing other controls', () => {
  const prevW = globalThis.window, prevD = globalThis.document;
  const { win, doc } = makeWinEnv();
  globalThis.window = win;
  globalThis.document = doc;
  try {
    setBindings(DEFAULT_KEYS);
    releaseAllInputs();
    initInput(null);
    const zone = makeMockEl(128);
    const push = makeMockEl(60);
    initTouch(zone, { push, brake: null, hop: null, item: null });

    // Drag pointer 1 on 128px steer zone + hold pointer 2 on Push
    zone.fire('pointerdown', { pointerId: 1, clientX: 60 });
    zone.fire('pointermove', { pointerId: 1, clientX: 105 });
    push.fire('pointerdown', { pointerId: 2 });
    const mid = readIntent();
    assert.ok(mid.steer > 0.7, `expected positive steer, got ${mid.steer}`);
    assert.equal(mid.rawPush, 1);

    // Unrelated pointerId lost capture does nothing
    zone.fire('lostpointercapture', { pointerId: 99 });
    assert.ok(I.touch.steer > 0.7 && I.touch.id === 1, 'foreign lostpointercapture ignored');

    // Genuine lost capture on pointer 1 clears ONLY steering and keeps Push active
    zone.fire('lostpointercapture', { pointerId: 1 });
    assert.equal(I.touch.id, null);
    assert.equal(I.touch.steer, 0);
    assert.equal(zone.style.getPropertyValue('--steer'), '0');
    const afterLoss = readIntent();
    assert.equal(afterLoss.steer, 0, 'lost capture zeroes steering');
    assert.equal(afterLoss.rawPush, 1, 'Push pointer 2 survives steering lost capture');

    // Duplicate lostpointercapture / pointerup is idempotent
    zone.fire('lostpointercapture', { pointerId: 1 });
    zone.fire('pointerup', { pointerId: 1 });
    assert.equal(I.touch.steer, 0);

    // New drag followed by blur clears both steering and Push
    zone.fire('pointerdown', { pointerId: 3, clientX: 60 });
    zone.fire('pointermove', { pointerId: 3, clientX: 105 });
    assert.ok(I.touch.steer > 0.7);
    win.fire('blur');
    const afterBlur = readIntent();
    assert.equal(afterBlur.steer, 0, 'blur zeroes steering');
    assert.equal(afterBlur.rawPush, 0, 'blur releases Push');
    assert.equal(push.classList.contains('on'), false, 'blur clears button active class');
    assert.equal(zone.style.getPropertyValue('--steer'), '0', 'blur resets knob CSS var');
  } finally {
    releaseAllInputs();
    if (prevW === undefined) delete globalThis.window; else globalThis.window = prevW;
    if (prevD === undefined) delete globalThis.document; else globalThis.document = prevD;
  }
});

test('W4-S2-05 / W5-S5-04: multi-owner Push and Hop holds keep remaining owner alive when one pointer lifts or cancels', () => {
  const prevW = globalThis.window, prevD = globalThis.document;
  const { win, doc } = makeWinEnv();
  globalThis.window = win;
  globalThis.document = doc;
  try {
    releaseAllInputs();
    const zone = makeMockEl(160), push = makeMockEl(64), hop = makeMockEl(64);
    initTouch(zone, { push, brake: null, hop, item: null });

    // Two owners on Push + two owners on Hop
    push.fire('pointerdown', { pointerId: 10 });
    push.fire('pointerdown', { pointerId: 11 });
    hop.fire('pointerdown', { pointerId: 20 });
    hop.fire('pointerdown', { pointerId: 21 });
    const first = readIntent();
    assert.equal(first.rawPush, 1);
    assert.equal(first.pushP, true);
    assert.equal(first.hop, true);
    assert.equal(first.hopHeld, true);
    assert.equal(first.hopP, true);

    // Lift pointer 10 on Push and cancel pointer 20 on Hop -> second owners keep both holds alive
    push.fire('pointerup', { pointerId: 10 });
    push.fire('lostpointercapture', { pointerId: 10 });
    hop.fire('pointercancel', { pointerId: 20 });
    const kept = readIntent();
    assert.equal(kept.rawPush, 1, 'remaining Push owner 11 keeps thrust');
    assert.equal(push.classList.contains('on'), true, 'Push keeps .on while owner 11 held');
    assert.equal(kept.hop, true, 'remaining Hop owner 21 keeps hop held');
    assert.equal(kept.hopHeld, true);
    assert.equal(kept.hopP, false, 'steady hold does not synthesize fresh hop edge');
    assert.equal(hop.classList.contains('on'), true, 'Hop keeps .on while owner 21 held');

    // Lift remaining owners -> both release cleanly
    push.fire('pointerup', { pointerId: 11 });
    hop.fire('pointerup', { pointerId: 21 });
    const done = readIntent();
    assert.equal(done.rawPush, 0);
    assert.equal(done.hop, false);
    assert.equal(done.hopHeld, false);
    assert.equal(push.classList.contains('on'), false);
    assert.equal(hop.classList.contains('on'), false);

    // Quick tap (pointerdown -> pointerup -> lostpointercapture) preserves hopP while separating hopHeld=false
    hop.fire('pointerdown', { pointerId: 30 });
    hop.fire('pointerup', { pointerId: 30 });
    hop.fire('lostpointercapture', { pointerId: 30 });
    const tap = readIntent();
    assert.equal(tap.hop, true, 'quick tap still sets hop for compatibility');
    assert.equal(tap.hopP, true, 'quick tap sets hopP edge');
    assert.equal(tap.hopHeld, false, 'quick tap separates hopHeld=false');
    assert.equal(readIntent().hop, false, 'tap consumes once');

    // Canceled single tap before tick clears hopP
    hop.fire('pointerdown', { pointerId: 31 });
    hop.fire('pointercancel', { pointerId: 31 });
    const canceled = readIntent();
    assert.equal(canceled.hop, false);
    assert.equal(canceled.hopP, false);
  } finally {
    releaseAllInputs();
    if (prevW === undefined) delete globalThis.window; else globalThis.window = prevW;
    if (prevD === undefined) delete globalThis.document; else globalThis.document = prevD;
  }
});

test('W4-S2-05 / W5-S5-04: rebaseTouch preserves valid contacts across rotation without turn jump and distinguishes real cancel', () => {
  const prevW = globalThis.window, prevD = globalThis.document;
  const { win, doc } = makeWinEnv();
  globalThis.window = win;
  globalThis.document = doc;
  try {
    releaseAllInputs();
    const zone = makeMockEl(160), push = makeMockEl(64);
    initTouch(zone, { push, brake: null, hop: null, item: null });

    // Portrait 320x568: zone width 160 -> span = 60, drag +30px => steer = 0.50
    zone.fire('pointerdown', { pointerId: 1, clientX: 80 });
    zone.fire('pointermove', { pointerId: 1, clientX: 110 });
    push.fire('pointerdown', { pointerId: 2 });
    push.fire('pointerdown', { pointerId: 3 });
    const pre = readIntent();
    assert.equal(+pre.steer.toFixed(3), 0.5);
    assert.equal(pre.rawPush, 1);

    // Rotate to landscape 844x390: zone width becomes 422 -> span = 92.84
    zone.clientWidth = 422;
    rebaseTouch();
    const atResize = readIntent();
    assert.equal(+atResize.steer.toFixed(3), 0.5, 'resize itself causes zero steer jump');
    assert.equal(atResize.rawPush, 1, 'valid Push owners survive resize');
    assert.equal(zone.style.getPropertyValue('--steer'), '0.50');

    // First post-resize pointermove arrives at rotated coordinate x=240 -> rebased cleanly with ZERO jump
    zone.fire('pointermove', { pointerId: 1, clientX: 240 });
    assert.equal(+readIntent().steer.toFixed(3), 0.5, 'first post-resize move rebases x0 without turn jump');

    // Subsequent drag +23.21px (0.25 of new span 92.84) moves smoothly to 0.75
    zone.fire('pointermove', { pointerId: 1, clientX: 240 + 422 * 0.22 * 0.25 });
    assert.ok(Math.abs(readIntent().steer - 0.75) < 0.01, `smooth post-rebase drag reaches 0.75, got ${I.touch.steer}`);

    // Real pointercancel on steering releases ONLY steering, keeping Push owners alive
    zone.fire('pointercancel', { pointerId: 1 });
    const afterCancel = readIntent();
    assert.equal(afterCancel.steer, 0, 'canceled steer releases');
    assert.equal(afterCancel.rawPush, 1, 'uncanceled Push owners stay held');
    push.fire('pointerup', { pointerId: 2 });
    assert.equal(readIntent().rawPush, 1, 'second Push owner still held after rotation');
    push.fire('pointerup', { pointerId: 3 });
    assert.equal(readIntent().rawPush, 0, 'releasing last owner stops Push');
  } finally {
    releaseAllInputs();
    if (prevW === undefined) delete globalThis.window; else globalThis.window = prevW;
    if (prevD === undefined) delete globalThis.document; else globalThis.document = prevD;
  }
});

test('W4-S2-05 / W5-S5-04: neutralizeDrive blocks stale keyboard, touch, and pad RB holds through resume until neutral then accepts fresh press', () => {
  const prevW = globalThis.window, prevD = globalThis.document;
  const oldNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const { win, doc } = makeWinEnv();
  globalThis.window = win;
  globalThis.document = doc;
  let pads = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, get: () => ({ getGamepads: () => pads }) });
  try {
    setBindings(DEFAULT_KEYS);
    releaseAllInputs();
    initInput(null);
    const zone = makeMockEl(160), hopBtn = makeMockEl(64);
    initTouch(zone, { push: null, brake: null, hop: hopBtn, item: null });

    // 1. Pad RB + A held before Pause -> neutralizeDrive locks RB & A while Pause menu A/Start still work
    pads = [makePad(0, [])];
    pollGamepads(); // establish connected pad at neutral
    pads = [makePad(0, [5, 0], [0.8, 0, 0, 0])]; // RB + A + right stick
    pollGamepads();
    const live = readIntent();
    assert.equal(live.hop, true);
    assert.equal(live.hopP, true);
    assert.equal(live.rawPush, 1);
    assert.ok(live.steer > 0);

    // Pause opens while RB stays held
    doc.body.dataset.screen = 'pause';
    neutralizeDrive();
    // Simulate Start or fresh B/cancel while RB is still held on pause menu
    pads = [makePad(0, [5, 9], [0.8, 0, 0, 0])]; // RB held, Start freshly pressed
    pollGamepads();
    assert.equal(consumePause(), true, 'Start still resumes Pause while RB is held');

    // Resume starts 3-2-1 countdown (screen clears, RB stays held across countdown frames)
    delete doc.body.dataset.screen;
    neutralizeDrive();
    for (let f = 0; f < 5; f++) {
      pads = [makePad(0, [5], [0.8, 0, 0, 0])];
      pollGamepads();
      neutralizeDrive();
    }

    // Resume countdown ends -> RB and stick are STILL held without going neutral
    pads = [makePad(0, [5], [0.8, 0, 0, 0])];
    pollGamepads();
    const stale = readIntent();
    assert.equal(stale.hop, false, 'stale held RB produces no hop after resume');
    assert.equal(stale.hopHeld, false, 'stale held RB produces no hopHeld after resume');
    assert.equal(stale.hopP, false, 'stale held RB produces no hopP after resume');
    assert.equal(stale.steer, 0, 'stale held stick produces no steer after resume');

    // Meanwhile an UNLOCKED control (fresh LB item press) works immediately even while RB is still locked
    pads = [makePad(0, [5, 4], [0.8, 0, 0, 0])];
    pollGamepads();
    const other = readIntent();
    assert.equal(other.item, true, 'fresh unheld LB works immediately');
    assert.equal(other.hop, false, 'RB stays locked until released');

    // Release RB to neutral -> then press RB fresh -> works immediately
    pads = [makePad(0, [], [0, 0, 0, 0])];
    pollGamepads();
    assert.equal(readIntent().hop, false);
    pads = [makePad(0, [5], [0, 0, 0, 0])];
    pollGamepads();
    const fresh = readIntent();
    assert.equal(fresh.hop, true, 'first fresh RB press after neutral works');
    assert.equal(fresh.hopHeld, true);
    assert.equal(fresh.hopP, true);

    // 2. Keyboard Space + touch Hop held through neutralizeDrive -> stale hold cleared, repeat ignored, fresh press works
    pads = [];
    pollGamepads();
    win.fire('keydown', { code: 'Space' });
    hopBtn.fire('pointerdown', { pointerId: 40 });
    neutralizeDrive();
    assert.equal(hopBtn._released.includes(40), true, 'neutralizeDrive releases active touch pointer capture');
    win.fire('keydown', { code: 'Space', repeat: true });
    const afterNeut = readIntent();
    assert.equal(afterNeut.hop, false, 'keyboard/touch stale hold neutralized');
    assert.equal(afterNeut.hopP, false);
    win.fire('keyup', { code: 'Space' });
    win.fire('keydown', { code: 'Space', repeat: false });
    const kbFresh = readIntent();
    assert.equal(kbFresh.hop, true);
    assert.equal(kbFresh.hopP, true);
    win.fire('keyup', { code: 'Space' });
    assert.equal(consumeMenu().ok, false);
  } finally {
    releaseAllInputs();
    if (prevW === undefined) delete globalThis.window; else globalThis.window = prevW;
    if (prevD === undefined) delete globalThis.document; else globalThis.document = prevD;
    if (oldNav) Object.defineProperty(globalThis, 'navigator', oldNav); else delete globalThis.navigator;
  }
});
