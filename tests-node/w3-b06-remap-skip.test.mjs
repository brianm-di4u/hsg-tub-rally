import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  DEFAULT_KEYS, setBindings, getBindings, keyName, keyNames, formatKeys,
  isCodeBound, canSkipTipCode, tipSkipHint, TIP_SKIP_CODE,
} from '../src/js/ui/input.js';

function loadTeach({ computedDisplay = 'flex' } = {}) {
  const src = fs.readFileSync(new URL('../assets/teach.js', import.meta.url), 'utf8');
  const fakeBtn = { textContent: '', tabIndex: 0, blurred: 0, blur() { this.blurred++; }, addEventListener() {} };
  const fakeSpan = { textContent: '', addEventListener() {} };
  const fakeEl = {
    nodeType: 1,
    className: '',
    hidden: true,
    isConnected: true,
    firstChild: fakeSpan,
    lastChild: fakeBtn,
    contains(n) { return n === fakeBtn || n === fakeSpan || n === fakeEl; },
    set innerHTML(html) { this._html = html; },
  };
  let disp = computedDisplay;
  const ctx = {
    document: { activeElement: null, createElement: () => fakeEl },
    getComputedStyle: () => ({ display: disp, visibility: 'visible' }),
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);
  const teach = ctx.TR_TEACH;
  let saved = null;
  setBindings(DEFAULT_KEYS);
  teach.api = {
    get: getBindings,
    set: setBindings,
    save: (k) => { saved = JSON.parse(JSON.stringify(k)); },
    keyName,
    formatKeys,
    canSkipTipCode,
    tipSkipHint,
    skipCode: TIP_SKIP_CODE,
  };
  return {
    teach,
    fakeEl,
    fakeBtn,
    ctx,
    getSaved: () => saved,
    setDisplay: (d) => { disp = d; },
  };
}

test('W5-S5-03: unified binding display & conflict resolver across input.js and teach.js', () => {
  setBindings({ ...DEFAULT_KEYS, hop: ['KeyT'] });
  assert.deepEqual(keyNames(['ShiftLeft', 'ShiftRight', 'Space']), ['Shift', 'Space']);
  assert.equal(formatKeys(['ShiftLeft', 'ShiftRight', 'Space'], ' or '), 'Shift or Space');
  assert.equal(formatKeys(['KeyT'], ' or '), 'T');
  assert.equal(isCodeBound('KeyT'), true);
  assert.equal(canSkipTipCode('KeyT'), false, 'saved KeyT binding disables T tip-skip');
  assert.equal(tipSkipHint('keyboard'), 'Skip tips', 'Skip label drops (T) when KeyT is bound');

  setBindings(DEFAULT_KEYS);
  assert.equal(canSkipTipCode('KeyT'), true);
  assert.equal(tipSkipHint('keyboard'), 'Skip tips (T)');
  assert.equal(tipSkipHint('touch'), 'Skip tips');
  assert.equal(tipSkipHint('gamepad'), 'Skip tips');
});

test('W5-S5-03: Controls capture, cancel, and swap keep accessible names, autofocus, and status copy on edited row', () => {
  const { teach, getSaved } = loadTeach();
  setBindings({ ...DEFAULT_KEYS, hop: ['KeyT'] });

  const capHtml = teach.controlsHtml({}, { capture: 'hop' });
  assert.match(capHtml, /<span id="ctrl-hop">Hop and slide<\/span>/, 'row label has stable id');
  assert.match(capHtml, /id="ctrl-b-hop" aria-labelledby="ctrl-hop ctrl-b-hop"[^>]*data-a="hop"[^>]*data-capturing="1"[^>]*autofocus/, 'capturing button exposes action+value aria-labelledby and autofocus');
  assert.match(capHtml, /Press a key for Hop and slide\. Esc cancels\./, 'status line names the action being captured');

  let shown = null;
  teach.capture({ code: 'Escape', repeat: false }, 'hop', (d) => { shown = d; });
  assert.equal(shown.focus, 'hop', 'Escape cancel returns focus to hop row');
  assert.match(shown.msg, /Cancelled\. Hop and slide stays T\./, 'Escape cancel announces action and preserved key');

  // Trade KeyC (Look back) onto Use item -> announces both actions and keeps focus on item
  teach.capture({ code: 'KeyC', repeat: false }, 'item', (d) => { shown = d; });
  assert.equal(shown.focus, 'item', 'swap keeps focus on edited row');
  assert.match(shown.msg, /Use item is now C\./);
  assert.match(shown.msg, /Look back is now X or J\./);
  assert.deepEqual(getSaved().item, ['KeyC']);
  assert.deepEqual(getSaved().back, ['KeyX', 'KeyJ']);

  const afterHtml = teach.controlsHtml({}, { focus: 'item', msg: shown.msg });
  assert.match(afterHtml, /id="ctrl-b-item" aria-labelledby="ctrl-item ctrl-b-item"[^>]*autofocus>C</, 'post-swap html keeps autofocus and updated accessible name on edited row');
  setBindings(DEFAULT_KEYS);
});

test('W5-S5-03: Skip is honored only while a tip is visibly eligible (never when hidden or CSS-suppressed)', () => {
  const { teach, fakeEl, fakeBtn, ctx, setDisplay } = loadTeach();
  let seenCalls = 0;
  const hud = { root: { appendChild() {} }, el: { sr: { textContent: '' } }, say(t) { this.el.sr.textContent = t; } };
  teach.tipStart(hud, () => { seenCalls++; });

  // Before any tip shows: tipVisible false and tipSkip rejected
  assert.equal(teach.tipVisible(), false);
  assert.equal(teach.tipSkip(), false, 'tipSkip must not opt out before a tip is visible');
  assert.equal(seenCalls, 0);

  // Show a tip with KeyT bound to hop
  setBindings({ ...DEFAULT_KEYS, hop: ['KeyT'] });
  const c = {
    race: { phase: 'race', time: 1, mode: 'quick', noItems: false },
    me: { vf: 0, drift: 0, held: null, task: null, state: 'run', finished: false, water: { gal: 42, cap: 42, refillFx: 0 } },
    steer: 0, hop: false, brake: false, dev: 'keyboard', auto: false, binds: getBindings(), lefty: false, wrongWay: false, warn: false,
  };
  teach.tipStep(c);
  assert.equal(teach.tipVisible(), true);
  assert.equal(fakeBtn.textContent, 'Skip tips');

  // CSS suppression (e.g. .hud-warn or .resuming hiding .hud-tip via display:none) -> ineligible for Skip
  setDisplay('none');
  assert.equal(teach.tipVisible(), false, 'CSS-suppressed tip is not visible/eligible');
  assert.equal(teach.tipSkip(), false, 'tipSkip rejects CSS-suppressed tip without saving seenIntro');
  assert.equal(seenCalls, 0);

  // Restore visibility -> explicit Skip succeeds and blurs button if focused
  setDisplay('flex');
  ctx.document.activeElement = fakeBtn;
  assert.equal(teach.tipVisible(), true);
  assert.equal(teach.tipSkip(), true);
  assert.equal(seenCalls, 1);
  assert.equal(fakeEl.hidden, true);
  assert.equal(fakeBtn.blurred, 1, 'hiding/skipping tip blurs focused Skip button');
  setBindings(DEFAULT_KEYS);
});
