import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  DEFAULT_KEYS,
  I,
  initInput,
  setBindings,
  getBindings,
  readIntent,
  consumeMenu,
  consumePause,
  releaseAllInputs,
  keyName,
  isCodeBound,
  canSkipTipCode,
  READING_SCREENS,
} from '../src/js/ui/input.js';

function makeEnv(screen = '', activeElement = null) {
  const listeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };
  const doc = {
    body: { dataset: screen ? { screen } : {} },
    activeElement,
  };
  const fire = (type, props = {}) => {
    let prevented = false;
    const ev = {
      repeat: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      preventDefault() { prevented = true; },
      ...props,
    };
    for (const fn of listeners.get(type) || []) fn(ev);
    return { ev, prevented };
  };
  return { win, doc, fire };
}

test('W5-S5-02: initInput ignores held Escape/Backspace repeat before latching cancel or pause', () => {
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  const { win, doc, fire } = makeEnv('settings');
  globalThis.window = win;
  globalThis.document = doc;
  try {
    setBindings(DEFAULT_KEYS);
    releaseAllInputs();
    initInput(null);
    // Fresh Escape latches cancel once
    const r1 = fire('keydown', { code: 'Escape', repeat: false });
    assert.equal(r1.prevented, true);
    assert.equal(consumeMenu().cancel, true, 'fresh Escape latches cancel once');
    assert.equal(consumeMenu().cancel, false, 'cancel clears after consume');
    // Repeated Escape frames must never latch cancel or pause
    for (let i = 0; i < 5; i++) {
      const rep = fire('keydown', { code: 'Escape', repeat: true });
      assert.equal(rep.prevented, true);
      assert.equal(consumeMenu().cancel, false, `Escape repeat #${i + 1} never latches cancel`);
      assert.equal(consumePause(), false, `Escape repeat #${i + 1} never latches pause`);
    }
    // Same for Backspace across screens
    doc.body.dataset.screen = 'courses';
    const b1 = fire('keydown', { code: 'Backspace', repeat: false });
    assert.equal(b1.prevented, true);
    assert.equal(consumeMenu().cancel, true, 'fresh Backspace latches cancel once');
    for (let i = 0; i < 5; i++) {
      fire('keydown', { code: 'Backspace', repeat: true });
      assert.equal(consumeMenu().cancel, false, `Backspace repeat #${i + 1} never latches cancel`);
    }
    // Even on pause screen, held Escape/Backspace repeat does not latch pause or cancel
    doc.body.dataset.screen = 'pause';
    fire('keydown', { code: 'Escape', repeat: true });
    assert.equal(consumeMenu().cancel, false);
    assert.equal(consumePause(), false);
  } finally {
    releaseAllInputs();
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  }
});

test('W5-S5-02: reading screens and focused reading regions do not preventDefault or latch menu/drive keys', () => {
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  const { win, doc, fire } = makeEnv('credits');
  globalThis.window = win;
  globalThis.document = doc;
  try {
    setBindings(DEFAULT_KEYS);
    releaseAllInputs();
    initInput(null);
    for (const screen of READING_SCREENS) {
      doc.body.dataset.screen = screen;
      doc.activeElement = null;
      for (const code of ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End']) {
        const res = fire('keydown', { code });
        const m = consumeMenu();
        const intent = readIntent();
        assert.equal(res.prevented, false, `${screen} ${code} must not preventDefault`);
        assert.equal(m.up || m.down, false, `${screen} ${code} must not latch vertical menu nav`);
        assert.equal(intent.push, 0, `${screen} ${code} must not trigger race push`);
        assert.equal(intent.brake, false, `${screen} ${code} must not trigger race brake`);
      }
      // Space and Tab stay native too
      assert.equal(fire('keydown', { code: 'Space' }).prevented, false);
      assert.equal(fire('keydown', { code: 'Tab' }).prevented, false);
    }
    // Non-reading screen (results/teams) when focused directly on a reading region lets native scroll run
    doc.body.dataset.screen = 'results';
    doc.activeElement = { dataset: { readRegion: 'results' }, getAttribute: (k) => (k === 'role' ? 'region' : null) };
    for (const code of ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End']) {
      const res = fire('keydown', { code });
      assert.equal(res.prevented, false, `results reading region ${code} stays native`);
      assert.equal(consumeMenu().down || consumeMenu().up, false);
    }
    // Non-reading screen (courses) with focus on a button routes arrows to menu nav and blocks race keys
    doc.body.dataset.screen = 'courses';
    doc.activeElement = { dataset: { act: 'course' }, getAttribute: () => null };
    assert.equal(fire('keydown', { code: 'ArrowDown' }).prevented, true);
    assert.equal(consumeMenu().down, true, 'courses ArrowDown still navigates cards');
    assert.equal(fire('keydown', { code: 'KeyX' }).prevented, false, 'race item key is not prevented in menus');
    assert.equal(readIntent().item, false, 'race item edge is not latched in menus');
  } finally {
    releaseAllInputs();
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  }
});

test('W5-S5-02 / W5-S1-17: tip skip conflict check respects driving bindings and syncs assets/teach.js prompts', () => {
  setBindings(DEFAULT_KEYS);
  assert.equal(isCodeBound('KeyT'), false);
  assert.equal(canSkipTipCode('KeyT'), true, 'T skips tips when unbound');
  assert.equal(keyName('Escape'), 'Esc');
  assert.equal(keyName('KeyT'), 'T');

  // Remap Hop to KeyT
  const remapped = { ...JSON.parse(JSON.stringify(DEFAULT_KEYS)), hop: ['KeyT'] };
  setBindings(remapped);
  assert.equal(isCodeBound('KeyT'), true);
  assert.equal(canSkipTipCode('KeyT'), false, 'T bound to Hop cannot skip tips');
  assert.equal(canSkipTipCode('KeyZ'), false, 'other keys do not skip tips');

  // Load assets/teach.js in a sandbox and verify Skip button label, focusability, tipVisible, and capture focus/swap
  const src = fs.readFileSync(path.resolve('assets/teach.js'), 'utf8');
  const fakeBtn = { textContent: '', addEventListener() {} };
  const fakeSpan = { textContent: '', addEventListener() {} };
  const fakeEl = {
    className: '',
    hidden: true,
    isConnected: true,
    firstChild: fakeSpan,
    lastChild: fakeBtn,
    set innerHTML(html) {
      this._html = html;
      assert.ok(!/tabindex="-1"/.test(html), 'Skip tips button must be keyboard focusable (no tabindex=-1)');
    },
  };
  const ctx = {
    document: { createElement: () => fakeEl },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);
  const teach = ctx.TR_TEACH;

  let curBinds = JSON.parse(JSON.stringify(DEFAULT_KEYS));
  let shown = null;
  teach.api = { get: () => curBinds, set: (b) => { curBinds = b; }, save: () => {} };
  assert.ok(/aria-modal="true"/.test(teach.controlsHtml({}, {})), 'Controls dialog sets aria-modal="true"');

  // Capture to KeyT on push, verify focus returned to push row
  teach.capture({ code: 'KeyT', repeat: false }, 'push', (d) => { shown = d; });
  assert.deepEqual(Array.from(curBinds.push), ['KeyT']);
  assert.equal(shown.focus, 'push', 'capture preserves focus on rebound row');
  assert.match(shown.msg, /Push is now T\./);

  // Swap KeyT from push onto hop -> announces both actions and keeps focus on hop
  teach.capture({ code: 'KeyT', repeat: false }, 'hop', (d) => { shown = d; });
  assert.deepEqual(Array.from(curBinds.hop), ['KeyT']);
  assert.equal(shown.focus, 'hop');
  assert.match(shown.msg, /Hop and slide is now T\./);
  assert.match(shown.msg, /Push is now/);

  // Escape cancel keeps focus on the active row
  teach.capture({ code: 'Escape', repeat: false }, 'item', (d) => { shown = d; });
  assert.equal(shown.focus, 'item');

  // Verify tip visibility and Skip label when KeyT is bound vs unbound
  let seenSaved = 0;
  const hud = { root: { appendChild() {} }, el: { sr: { textContent: '' } } };
  teach.tipStart(hud, () => { seenSaved++; });
  assert.equal(teach.tipVisible(), false, 'tipVisible is false before first step shows a tip');
  const frameCtx = (binds) => ({
    race: { time: 0 },
    me: { vf: 0, drift: 0, held: null, task: null, state: 'run', finished: false, water: { gal: 42 } },
    steer: 0,
    hop: false,
    brake: false,
    dev: 'keyboard',
    auto: false,
    binds,
    lefty: false,
  });
  teach.tipStep(frameCtx(curBinds));
  assert.equal(teach.tipVisible(), true, 'tipVisible is true once tip is shown');
  assert.equal(fakeBtn.textContent, 'Skip tips', 'Skip label omits (T) while KeyT is bound to a driving action');
  assert.equal(teach.say('slide', 'keyboard', false, curBinds), 'Hold T and steer to slide; let go for a boost.');

  // Unbind KeyT -> Skip label shows Skip tips (T) again
  teach.tipStep(frameCtx(DEFAULT_KEYS));
  assert.equal(fakeBtn.textContent, 'Skip tips (T)', 'Skip label shows (T) when KeyT is free');
  assert.equal(teach.tipSkip(), true);
  assert.equal(seenSaved, 1);
  assert.equal(teach.tipVisible(), false);
  setBindings(DEFAULT_KEYS);
});
