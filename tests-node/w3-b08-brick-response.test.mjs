// W3-B08 (W5-S4-02 & W5-S2-13): unit verification of unified brick press/intent/refuse
// response, interruptible accents, silent Tab traversal, audio intent routing, and fixed
// CSS hit-box rules (zero translateY / border-style:double shifts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { menuIntentKind, playMenuIntent, Screens, SPACE_GRACE } from '../src/js/ui/screens.js';
import { initAudio, wakeAudio, setAudio, suspendAudio, audioState } from '../src/js/ui/audio.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function withAudioEnv(fn) {
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const mkParam = (v = 0) => ({
    value: v,
    setValueAtTime(x) { this.value = x; },
    linearRampToValueAtTime(x) { this.value = x; },
    exponentialRampToValueAtTime(x) { this.value = x; },
    setTargetAtTime(x) { this.value = x; },
    cancelScheduledValues() {},
  });
  const mkNode = () => ({ connect() {}, disconnect() {}, start() {}, stop() {} });
  class FakeAudioContext {
    constructor() { this.sampleRate = 22050; this.state = 'running'; this.destination = {}; this.currentTime = 1; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createGain() { return { ...mkNode(), gain: mkParam(1) }; }
    createBiquadFilter() { return { ...mkNode(), type: 'lowpass', frequency: mkParam(1000), Q: mkParam(1) }; }
    createOscillator() { return { ...mkNode(), type: 'sine', frequency: mkParam(440), detune: mkParam(0) }; }
    createBuffer(ch, len) { const a = Array.from({ length: ch }, () => new Float32Array(len)); return { getChannelData: (i) => a[i] }; }
    createBufferSource() { return { ...mkNode(), buffer: null, loop: false }; }
    createConvolver() { return { ...mkNode(), buffer: null }; }
    createDynamicsCompressor() { return { ...mkNode(), threshold: mkParam(-14), ratio: mkParam(4), knee: mkParam(8), attack: mkParam(0.004), release: mkParam(0.25) }; }
    createWaveShaper() { return { ...mkNode(), curve: null, oversample: 'none' }; }
    createStereoPanner() { return { ...mkNode(), pan: mkParam(0) }; }
    createDelay() { return { ...mkNode(), delayTime: mkParam(0.2) }; }
  }
  const win = { AudioContext: FakeAudioContext, addEventListener() {}, removeEventListener() {} };
  const doc = { hidden: false, addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
  try {
    initAudio({ sound: true, music: false, ambience: false });
    wakeAudio();
    return fn();
  } finally {
    suspendAudio();
    if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
    if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
  }
}

function makeFakeDom() {
  const winListeners = new Map();
  const rootListeners = new Map();
  const add = (m, t, f) => { if (!m.has(t)) m.set(t, []); m.get(t).push(f); };
  const fire = (m, t, ev = {}) => {
    const e = { type: t, preventDefault() { this.defaultPrevented = true; }, ...ev };
    for (const f of (m.get(t) || [])) f(e);
    return e;
  };
  const mkEl = (tag, dataset = {}, attrs = {}, rect = { left: 10, right: 110, top: 20, bottom: 64 }) => {
    const attrMap = new Map(Object.entries(attrs));
    const el = {
      tagName: tag.toUpperCase(),
      dataset: { ...dataset },
      isConnected: true,
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) { attrMap.set(k, String(v)); },
      removeAttribute(k) { attrMap.delete(k); },
      getBoundingClientRect() { return rect; },
      getClientRects() { return [rect]; },
      matches(sel) {
        if (sel.includes('a[data-score]') && this.tagName === 'A' && 'score' in this.dataset) return true;
        if (sel.includes('a[href]') && this.tagName === 'A' && attrMap.has('href')) return true;
        if (sel.includes('button') && this.tagName === 'BUTTON' && !attrMap.has('disabled')) return true;
        return false;
      },
      closest(sel) { return this.matches(sel) ? this : null; },
      focus() { doc.activeElement = this; },
      scrollIntoView() {},
    };
    return el;
  };
  const btns = [
    mkEl('button', { act: 'quick' }, {}),
    mkEl('button', { act: 'locked', id: 'scald' }, { 'aria-disabled': 'true' }, { left: 10, right: 110, top: 80, bottom: 124 }),
    mkEl('button', { act: 'back', back: '' }, {}, { left: 10, right: 110, top: 140, bottom: 184 }),
    mkEl('a', { score: 'open' }, { href: '/scores/?game=tub-rally' }, { left: 130, right: 240, top: 140, bottom: 184 }),
  ];
  const root = {
    contains: (n) => btns.includes(n),
    addEventListener: (t, f) => add(rootListeners, t, f),
    querySelectorAll(sel) {
      if (sel === '[data-ui-resp="refuse"]') return btns.filter((b) => b.dataset.uiResp === 'refuse');
      if (sel.includes('button')) return btns;
      return [];
    },
    querySelector: () => null,
  };
  const win = {
    addEventListener: (t, f) => add(winListeners, t, f),
    removeEventListener() {},
  };
  const doc = { activeElement: btns[0], hidden: false, body: { dataset: {} } };
  return {
    win, doc, root, btns,
    fireWin: (t, e) => fire(winListeners, t, e),
    fireRoot: (t, e) => fire(rootListeners, t, e),
  };
}

test('W5-S4-02 / W5-S2-13: menuIntentKind classifies locked, back, cancel, resume, primary and score controls', () => {
  assert.equal(menuIntentKind({ dataset: { act: 'locked' } }), 'refuse');
  assert.equal(menuIntentKind({ dataset: { act: 'cup' }, getAttribute: (k) => (k === 'aria-disabled' ? 'true' : null) }), 'refuse');
  assert.equal(menuIntentKind({ dataset: { act: 'back', back: '' } }), 'back');
  assert.equal(menuIntentKind({ dataset: { saveCancel: '' } }), 'back');
  assert.equal(menuIntentKind({ dataset: { act: 'quit', back: '' } }), 'back');
  assert.equal(menuIntentKind({ dataset: { act: 'resume', back: '' } }), 'accept', 'Pause Resume stays accept despite data-back Escape shortcut');
  assert.equal(menuIntentKind({ dataset: { act: 'quick' } }), 'accept');
  assert.equal(menuIntentKind({ dataset: { score: 'open' } }), 'accept');
  assert.equal(menuIntentKind(null), 'accept');
});

test('W5-S4-02 / W5-S2-13: playMenuIntent routes nav, accept, back, refuse cues and stays silent on unknown or muted', () => {
  withAudioEnv(() => {
    const before = audioState().cueN;
    playMenuIntent('nav');
    assert.equal(audioState().cueN, before + 1);
    assert.equal(audioState().cues.at(-1), 'tick');

    playMenuIntent('accept');
    assert.equal(audioState().cueN, before + 2);
    assert.equal(audioState().cues.at(-1), 'confirm:false');

    playMenuIntent('back');
    assert.equal(audioState().cueN, before + 3);
    assert.equal(audioState().cues.at(-1), 'confirm:true');

    playMenuIntent('refuse');
    assert.equal(audioState().cueN, before + 4);
    assert.equal(audioState().cues.at(-1), 'refuse');

    playMenuIntent(null);
    playMenuIntent('tab');
    assert.equal(audioState().cueN, before + 4, 'unknown/tab kinds emit zero audio cues');

    setAudio({ sound: false });
    playMenuIntent('accept');
    assert.equal(audioState().cueN, before + 4, 'muted sound setting emits zero cues');
    setAudio({ sound: true });
  });
});

test('W5-S4-02 / W5-S2-13: Screens handles immediate press, drag-away/cancel, keyboard Space guard, interruptible accents, refuse persistence, and silent Tab', async () => {
  const env = makeFakeDom();
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origGcs = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle');
  Object.defineProperty(globalThis, 'window', { value: env.win, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: env.doc, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'getComputedStyle', { value: () => ({ visibility: 'visible', display: 'block' }), configurable: true, writable: true });
  try {
    const app = { reducedMotion: false, glLost: false, hostHold: false, onMenu() {} };
    const sc = new Screens(env.root, app);
    sc.cur = 'classes';
    sc.shownAt = performance.now() - SPACE_GRACE - 50;
    const [primary, locked, backBtn, scoreLink] = env.btns;

    // 1. Immediate pointer press -> drag away -> drag back -> pointercancel clears cleanly
    let canceledEntrance = 0;
    sc.entrance = { cancel() { canceledEntrance++; } };
    env.fireRoot('pointerdown', { button: 0, pointerId: 7, target: primary });
    assert.equal(primary.dataset.uiResp, 'press', 'pointerdown compresses button on frame 0');
    assert.equal(canceledEntrance, 1, 'pointerdown interrupts running heading entrance immediately');
    assert.equal(sc.entrance, null);

    env.fireWin('pointermove', { pointerId: 7, clientX: 500, clientY: 500 });
    assert.equal(primary.dataset.uiResp, undefined, 'dragging off button releases press synchronously');
    env.fireWin('pointermove', { pointerId: 7, clientX: 50, clientY: 40 });
    assert.equal(primary.dataset.uiResp, 'press', 'dragging back onto button restores press');
    env.fireWin('pointercancel', { pointerId: 7 });
    assert.equal(primary.dataset.uiResp, undefined, 'pointercancel clears press without getting stuck');
    assert.equal(sc.pressed, null);

    // 2. Keyboard Space respects SPACE_GRACE and ignores <a data-score>; Enter compresses link & button
    sc.shownAt = performance.now();
    env.doc.activeElement = primary;
    const blockedSp = env.fireWin('keydown', { code: 'Space', repeat: false });
    assert.equal(blockedSp.defaultPrevented, true, 'Space within SPACE_GRACE is blocked');
    assert.equal(primary.dataset.uiResp, undefined, 'blocked Space does not compress button');
    env.fireWin('keyup', { code: 'Space' });

    sc.shownAt = performance.now() - SPACE_GRACE - 20;
    env.fireWin('keydown', { code: 'Space', repeat: false });
    assert.equal(primary.dataset.uiResp, 'press', 'unblocked Space compresses focused button immediately');
    env.fireWin('keyup', { code: 'Space' });
    assert.equal(primary.dataset.uiResp, undefined, 'keyup releases Space press cleanly');

    env.doc.activeElement = scoreLink;
    env.fireWin('keydown', { code: 'Space', repeat: false });
    assert.equal(scoreLink.dataset.uiResp, undefined, 'Space does not press link control');
    env.fireWin('keyup', { code: 'Space' });
    env.fireWin('keydown', { code: 'Enter', repeat: false });
    assert.equal(scoreLink.dataset.uiResp, 'press', 'Enter compresses hosted score link control');
    env.fireWin('blur');
    assert.equal(scoreLink.dataset.uiResp, undefined, 'window blur clears stuck keyboard press');

    // 3. Refuse state persists on locked control and clears when moving focus or acting elsewhere
    locked.setAttribute('aria-describedby', 'menu-note');
    sc.intent('refuse', locked);
    assert.equal(locked.dataset.uiResp, 'refuse');
    env.fireRoot('focusout', { target: locked, relatedTarget: backBtn });
    assert.equal(locked.dataset.uiResp, undefined, 'leaving refused control clears refuse marker');
    assert.equal(locked.getAttribute('aria-describedby'), null, 'leaving refused control clears aria-describedby');

    // 4. Accept / back edges interrupt each other and settle after 90 ms; empty nav({}) poll does NOT cancel them; native Tab stays silent and cancels accents
    sc.intent('accept', primary);
    assert.equal(primary.dataset.uiResp, 'accept');
    sc.intent('back', backBtn);
    assert.equal(primary.dataset.uiResp, undefined, 'new intent interrupts prior button edge immediately');
    assert.equal(backBtn.dataset.uiResp, 'back');
    sc.entrance = { cancel() { canceledEntrance++; } };
    assert.equal(sc.nav({ up: false, down: false, left: false, right: false, ok: false, cancel: false }), false, 'empty per-frame nav poll returns false');
    assert.equal(canceledEntrance, 1, 'empty per-frame nav poll must NOT cancel running heading entrance');
    assert.equal(backBtn.dataset.uiResp, 'back', 'empty per-frame nav poll must NOT clear 90ms response edge');
    env.doc.activeElement = backBtn;
    env.fireWin('keydown', { code: 'Tab', shiftKey: false });
    assert.equal(canceledEntrance, 2, 'Tab cancels running heading entrance');
    assert.equal(backBtn.dataset.uiResp, undefined, 'Tab clears lingering response edge without sound');
    sc.cancelAccents();
  } finally {
    if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
    if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    if (origGcs) Object.defineProperty(globalThis, 'getComputedStyle', origGcs); else delete globalThis.getComputedStyle;
  }
});

test('W5-S4-02: main.css keeps menu control hit boxes fixed (zero translateY / border-style:double shifts) with 90ms ease-out release', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/styles/main.css'), 'utf8');
  assert.doesNotMatch(css, /\.mbtn:focus[^{]*\{[^}]*translateY/, 'mbtn focus must not shift geometry with translateY');
  assert.doesNotMatch(css, /\.mbtn:active[^{]*\{[^}]*translateY/, 'mbtn active must not shift geometry with translateY');
  assert.doesNotMatch(css, /border-style:\s*double/, 'cards/chips must not swap border-style:double on press');
  assert.match(css, /\.screens :is\(\.mbtn,\.chip,\.ccard,\.tcard\)[^}]*transition:box-shadow 90ms ease-out,border-color 90ms ease-out/);
  assert.match(css, /\[data-ui-resp=press\]/);
  assert.match(css, /\[data-ui-resp=accept\]/);
  assert.match(css, /\[data-ui-resp=back\]/);
  assert.match(css, /\[data-ui-resp=refuse\]/);
});
