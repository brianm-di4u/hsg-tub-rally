// W3-B06 (W5-P-N01 / W6-S5-19): View-scoped input ownership, Pause precedence over simultaneous
// face/drive buttons (Start+A, Start+B, keyboard/touch Pause near pad), held-key transition locks,
// and surviving multi-touch pointer ownership.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_KEYS,
  I,
  initInput,
  initTouch,
  setBindings,
  pollGamepads,
  readIntent,
  consumeMenu,
  consumePause,
  onViewChange,
  neutralizeDrive,
  releaseAllInputs,
} from '../src/js/ui/input.js';

function makePad(index, pressed = [], axes = [0, 0, 0, 0]) {
  const s = new Set(pressed);
  return {
    index,
    connected: true,
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: s.has(i), value: s.has(i) ? 1 : 0 })),
  };
}

function makeWinEnv() {
  const listeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    fire(type, props = {}) {
      let prevented = false;
      const ev = { repeat: false, preventDefault() { prevented = true; }, ...props };
      for (const fn of listeners.get(type) || []) fn(ev);
      return { ev, prevented };
    },
  };
  const doc = { body: { dataset: {} }, activeElement: null };
  return { win, doc };
}

function makeMockEl(width = 160) {
  const map = new Map();
  const cls = new Set();
  const released = [];
  return {
    clientWidth: width,
    disabled: false,
    style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
    classList: { add(c) { cls.add(c); }, remove(c) { cls.delete(c); }, has(c) { return cls.has(c); } },
    setPointerCapture() {},
    releasePointerCapture(id) { released.push(id); },
    getClientRects() { return [{ width, height: 48 }]; },
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
    },
    fire(type, props = {}) {
      const ev = { type, pointerType: 'touch', preventDefault() {}, ...props };
      for (const fn of map.get(type) || []) fn(ev);
    },
    _cls: cls,
    _released: released,
  };
}

test('W5-P-N01 (w5p-pause-input-owner): Start alone, Start+A, Start+B, and pre-held A/B keep Pause open without race/menu carryover', () => {
  const prevW = globalThis.window, prevD = globalThis.document;
  const oldNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const { win, doc } = makeWinEnv();
  globalThis.window = win;
  globalThis.document = doc;
  let pads = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, get: () => ({ getGamepads: () => pads }) });
  try {
    setBindings(DEFAULT_KEYS);
    for (const autoPush of [false, true]) {
      for (const chord of [
        { label: 'Start alone', pre: [], trig: [9] },
        { label: 'Start + fresh A', pre: [], trig: [9, 0] },
        { label: 'Start + fresh B', pre: [], trig: [9, 1] },
        { label: 'Start + fresh A + X + RB', pre: [], trig: [9, 0, 2, 5] },
        { label: 'pre-held A + Start', pre: [0], trig: [9, 0] },
        { label: 'pre-held B + Start', pre: [1], trig: [9, 1] },
      ]) {
        I.autoPush = autoPush;
        delete doc.body.dataset.screen;
        releaseAllInputs();
        pads = [makePad(0, [])];
        pollGamepads();
        readIntent(); consumeMenu(''); consumePause('');

        if (chord.pre.length) {
          pads = [makePad(0, chord.pre)];
          pollGamepads();
          readIntent(); consumeMenu(''); consumePause('');
        }

        // Trigger Start (or chord) during live driving
        pads = [makePad(0, chord.trig)];
        pollGamepads();

        // Even if a caller checks consumePause() -> opens Pause -> then reads same-poll intent & consumeMenu('pause') BEFORE onViewChange:
        const paused = consumePause('');
        assert.equal(paused, true, `${chord.label} (auto=${autoPush}): Start triggers Pause`);
        doc.body.dataset.screen = 'pause';
        const intent = readIntent();
        const menuSamePoll = consumeMenu('pause');
        assert.equal(intent.pushP, false, `${chord.label}: zero pushP edge leaked`);
        assert.equal(intent.hopP, false, `${chord.label}: zero hopP edge leaked`);
        assert.equal(intent.item, false, `${chord.label}: zero item edge leaked`);
        assert.equal(intent.rawPush, 0, `${chord.label}: zero rawPush leaked`);
        assert.equal(menuSamePoll.ok, false, `${chord.label}: zero menu.ok on pause open`);
        assert.equal(menuSamePoll.cancel, false, `${chord.label}: zero menu.cancel on pause open`);
        neutralizeDrive();
        onViewChange(false);

        // Keep chord held across 3 frames on Pause -> Pause stays open
        for (let f = 0; f < 3; f++) {
          pads = [makePad(0, chord.trig)];
          pollGamepads();
          const mHold = consumeMenu('pause');
          assert.equal(consumePause('pause'), false, `${chord.label} hold frame ${f}: no Start retrigger`);
          assert.equal(mHold.ok || mHold.cancel, false, `${chord.label} hold frame ${f}: held chord never triggers Resume/Back`);
        }

        // Release to neutral -> Pause still stays open
        pads = [makePad(0, [])];
        pollGamepads();
        const mRel = consumeMenu('pause');
        assert.equal(consumePause('pause') || mRel.ok || mRel.cancel, false, `${chord.label}: release stays paused`);

        // Fresh A on Pause -> confirms Resume cleanly once
        pads = [makePad(0, [0])];
        pollGamepads();
        const mFresh = consumeMenu('pause');
        assert.equal(mFresh.ok, true, `${chord.label}: fresh A after release confirms Resume`);
        assert.equal(consumeMenu('pause').ok, false, `${chord.label}: edge consumed once`);
      }
    }
  } finally {
    I.autoPush = false;
    releaseAllInputs();
    if (prevW === undefined) delete globalThis.window; else globalThis.window = prevW;
    if (prevD === undefined) delete globalThis.document; else globalThis.document = prevD;
    if (oldNav) Object.defineProperty(globalThis, 'navigator', oldNav); else delete globalThis.navigator;
  }
});

test('W5-P-N01: keyboard/touch Pause drains simultaneous pad A/B press until release and blocks carried ArrowUp repeat', () => {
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

    // Establish neutral pad + hold ArrowUp while driving
    pads = [makePad(0, [])];
    pollGamepads();
    win.fire('keydown', { code: 'ArrowUp', repeat: false });
    assert.equal(readIntent().rawPush, 1);

    // Keyboard or touch Pause fires BEFORE the next rAF pollGamepads(), while pad A/B arrives in that same frame
    doc.body.dataset.screen = 'pause';
    neutralizeDrive();
    onViewChange(true);

    // Repeated ArrowUp from driving must NOT move Pause focus off Resume
    win.fire('keydown', { code: 'ArrowUp', repeat: true });
    assert.equal(consumeMenu('pause').up, false, 'held ArrowUp repeat from driving does not move Pause focus');

    // Simultaneous fresh pad A + B on the very next poll after keyboard/touch Pause -> drained & locked
    pads = [makePad(0, [0, 1])];
    pollGamepads();
    const drained = consumeMenu('pause');
    assert.equal(drained.ok, false, 'simultaneous pad A drained on keyboard/touch Pause');
    assert.equal(drained.cancel, false, 'simultaneous pad B drained on keyboard/touch Pause');

    // Still held -> still locked
    pads = [makePad(0, [0, 1])];
    pollGamepads();
    const held = consumeMenu('pause');
    assert.equal(held.ok || held.cancel, false, 'held pad A/B stays locked until released');

    // Release -> fresh B cancels/resumes cleanly
    pads = [makePad(0, [])];
    pollGamepads();
    pads = [makePad(0, [1])];
    pollGamepads();
    assert.equal(consumeMenu('pause').cancel, true, 'fresh pad B works after release');

    // Driving A sets skip (not menu.ok) for finish skip-to-results
    delete doc.body.dataset.screen;
    onViewChange(false);
    pads = [makePad(0, [])];
    pollGamepads();
    pads = [makePad(0, [0])];
    pollGamepads();
    const drvMenu = consumeMenu('');
    assert.equal(drvMenu.ok, false, 'driving A never sets menu.ok');
    assert.equal(drvMenu.skip, true, 'driving A sets skip for skipReady()');
  } finally {
    releaseAllInputs();
    if (prevW === undefined) delete globalThis.window; else globalThis.window = prevW;
    if (prevD === undefined) delete globalThis.document; else globalThis.document = prevD;
    if (oldNav) Object.defineProperty(globalThis, 'navigator', oldNav); else delete globalThis.navigator;
  }
});

test('W5-P-N01 / W6-S5-19 (rally-edges): two touch Push contacts + steer ownership + lost capture leave surviving hold intact and zero ghosts on cancel', () => {
  const prevW = globalThis.window, prevD = globalThis.document;
  const { win, doc } = makeWinEnv();
  globalThis.window = win;
  globalThis.document = doc;
  try {
    releaseAllInputs();
    const zone = makeMockEl(200), push = makeMockEl(60);
    initTouch(zone, { push, brake: null, hop: null, item: null });

    // Steer finger 10 + second steer attempt 11 (ignored) + two Push fingers 20 and 21
    zone.fire('pointerdown', { pointerId: 10, clientX: 80 });
    zone.fire('pointerdown', { pointerId: 11, clientX: 20 });
    zone.fire('pointermove', { pointerId: 10, clientX: 130 });
    zone.fire('pointermove', { pointerId: 11, clientX: 10 });
    push.fire('pointerdown', { pointerId: 20 });
    push.fire('pointerdown', { pointerId: 21 });
    let it = readIntent();
    assert.ok(it.steer > 0.5 && it.rawPush === 1, 'first steer owner and dual Push contacts active');

    // Cancel Push finger 20 while finger 21 stays down -> Push stays pressed
    push.fire('pointercancel', { pointerId: 20 });
    it = readIntent();
    assert.ok(it.steer > 0.5 && it.rawPush === 1 && push._cls.has('on'), 'surviving Push contact remains pressed');

    // Lost steer capture on finger 10 -> steer zeroes, Push finger 21 still pressed
    zone.fire('lostpointercapture', { pointerId: 10 });
    it = readIntent();
    assert.equal(it.steer, 0, 'lost steer capture zeroes steer');
    assert.equal(it.rawPush, 1, 'Push finger 21 survives steer lost capture');

    // Interrupt via releaseAllInputs (Android Back / blur) -> zero ghost input
    releaseAllInputs();
    it = readIntent();
    assert.equal(it.steer, 0);
    assert.equal(it.rawPush, 0);
    assert.equal(push._cls.has('on'), false);
    assert.ok(push._released.includes(21), 'surviving pointer capture released on interruption');
  } finally {
    releaseAllInputs();
    if (prevW === undefined) delete globalThis.window; else globalThis.window = prevW;
    if (prevD === undefined) delete globalThis.document; else globalThis.document = prevD;
  }
});
