// W3-B11 (W5-S2-04 / s2-system): Unified type, panel, status, and action-priority system
// across main.css, src/index.html, hud.js, screens.js, scoreboard.js, main.js, finale.js, and teach.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Hud } from '../src/js/ui/hud.js';
import { Screens } from '../src/js/ui/screens.js';
import { DEFAULT_SAVE } from '../src/js/save.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function walkFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

test('W5-S2-04 (s2-system): zero legacy font leaks (--font-deco, Georgia, system-ui) or runtime <style> injections across src/, assets/finale.js, assets/teach.js, and built index.html', () => {
  const files = [
    ...walkFiles(path.join(ROOT, 'src')),
    path.join(ROOT, 'assets', 'finale.js'),
    path.join(ROOT, 'assets', 'teach.js'),
  ];
  for (const f of files) {
    const rel = path.relative(ROOT, f);
    const text = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /--font-deco/, `${rel} must not reference --font-deco`);
    assert.doesNotMatch(text, /\bGeorgia\b/, `${rel} must not reference Georgia`);
    assert.doesNotMatch(text, /\bsystem-ui\b/, `${rel} must not reference system-ui`);
    if (rel.endsWith('.js') || rel.endsWith('.mjs')) {
      assert.doesNotMatch(text, /createElement\s*\(\s*['"]style['"]\s*\)/, `${rel} must not inject runtime <style>`);
      assert.doesNotMatch(text, /<style\b/i, `${rel} must not embed <style> tags`);
    }
  }
  const css = read('src/styles/main.css');
  assert.match(css, /--font-ui:\s*"Trebuchet MS"/, 'main.css locks Trebuchet MS prose fallback stack');
  assert.match(css, /--font-head:\s*"Jost",\s*var\(--font-ui\)/, 'main.css locks bundled Jost head stack');
  assert.match(css, /\.ui-status\s*\{/, 'main.css defines shared .ui-status surface');
  assert.match(css, /\.ui-status\.ui-danger\s*\{/, 'main.css defines danger status plate');
  assert.match(css, /\.mbtn:is\(\.ui-util,\.ui-danger\)::before\s*\{\s*content:\s*none/, 'utility and destructive buttons omit top studs');
  assert.match(css, /\.mbtn\.ui-util\s*\{/, 'main.css defines quiet flat .ui-util action');
  assert.match(css, /\.mbtn\.ui-danger\s*\{/, 'main.css defines isolated flat .ui-danger action');

  const html = read('src/index.html');
  assert.match(html, /id="boot-error"[^>]*ui-status ui-danger/, 'boot-error uses shared danger status plate');
  assert.match(html, /id="boot-error-reload"[^>]*mbtn ui-util/, 'boot-error includes focusable Reload utility button');
  assert.match(html, /id="boot-fail"[\s\S]*class="panel bf-card"/, 'boot-fail reuses studded .panel plate');
  assert.match(html, /id="boot-fail-why"[^>]*ui-status ui-danger/, 'boot-fail reason uses shared danger status plate');
  assert.match(html, /id="boot-reload"[^>]*mbtn ui-primary/, 'boot-reload uses primary studded brick');
  assert.match(html, /<noscript><div class="boot-fail"><div class="panel bf-card">/, 'noscript reuses shared boot-fail plate');

  const built = read('index.html');
  assert.doesNotMatch(built, /--font-deco|\bGeorgia\b|\bsystem-ui\b/, 'built index.html has zero legacy font leaks');
});

test('W5-S2-04 (s2-system): bootReason hides raw file paths while bootFailed preserves full error in console.error', () => {
  const src = read('src/js/main.js');
  const m = src.match(/export function bootReason\s*\(([^)]*)\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m, 'main.js exports bootReason(e)');
  const bootReason = new Function(m[1], m[2]);
  const failedMatch = src.match(/function bootFailed\s*\(e\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(failedMatch, 'main.js defines bootFailed(e)');
  assert.match(failedMatch[1], /console\.error\(e\)/, 'bootFailed keeps technical error in console.error');
  assert.match(failedMatch[1], /bootReason\(e\)/, 'bootFailed renders plain-language bootReason(e) on screen');

  const cases = [
    new Error('could not load assets/tracks.js'),
    new Error('could not load vendor/three-r186.min.js'),
    new Error('Failed to fetch file:///C:/games/assets/pack-core.js'),
    new Error('WebGL context could not be created'),
    new Error('ReferenceError in /app/src/js/main.js:42'),
    'could not load assets/track-bathhouse-row.js',
  ];
  for (const err of cases) {
    const out = bootReason(err);
    assert.ok(typeof out === 'string' && out.length > 10, `plain reason returned for ${err}`);
    assert.doesNotMatch(out, /\/|\\|\.js\b|assets|vendor|file:|http/i, `no raw path leaked for "${err}" -> "${out}"`);
  }
  assert.match(bootReason(new Error('could not load assets/tracks.js')), /required game file/i);
  assert.match(bootReason(new Error('WebGL renderer failed')), /graphics/i);
});

test('W5-S2-04 (s2-system): HUD canvas labels bind bundled Jost 600 and invalidate/repaint exactly once on document.fonts.ready', async () => {
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let resolveFonts;
  const ready = new Promise((r) => { resolveFonts = r; });
  const recordedFonts = [];
  const makeCtx = () => {
    let font = '';
    return {
      get font() { return font; },
      set font(v) { font = v; recordedFonts.push(v); },
      clearRect() {}, fillRect() {}, strokeRect() {}, beginPath() {}, roundRect() {},
      rect() {}, clip() {}, save() {}, restore() {}, moveTo() {}, lineTo() {}, closePath() {},
      fill() {}, stroke() {}, setLineDash() {}, arc() {}, ellipse() {}, quadraticCurveTo() {},
      translate() {}, rotate() {}, scale() {},
      createLinearGradient() { return { addColorStop() {} }; },
      fillText() {}, strokeText() {},
    };
  };
  const makeNode = (w = 120, h = 64) => ({
    width: w, height: h, innerHTML: '', textContent: '', hidden: false,
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    style: {},
    setAttribute() {}, removeAttribute() {},
    getContext: () => makeCtx(),
    querySelector: () => makeNode(),
  });
  const nodes = {};
  const root = {
    innerHTML: '',
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    style: { setProperty() {} },
    querySelector(sel) { return (nodes[sel] ||= makeNode(sel === '.hud-icon' ? 48 : 136, sel === '.hud-icon' ? 48 : 76)); },
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true, writable: true,
    value: {
      fonts: { ready },
      getElementById: () => makeNode(),
    },
  });
  try {
    const hud = new Hud(root);
    assert.equal(hud.fontRepaints, 0, 'starts with 0 font repaints before readiness');
    hud.drawWater({ gal: 14, cap: 20 }, 0, true, false, false, '14 gal', false);
    hud.drawWater({ gal: 14, cap: 20 }, 0, false, false, false, '14 gal', true);
    hud.drawItem('jet3', 3, 0);
    const beforeCount = recordedFonts.length;
    assert.ok(beforeCount >= 5, 'initial canvas draws recorded fonts');
    for (const f of recordedFonts) {
      assert.match(f, /^600 \d+px "Jost", "Trebuchet MS", sans-serif$/, `HUD canvas uses bundled Jost 600: ${f}`);
      assert.doesNotMatch(f, /system-ui|Georgia/i);
    }
    resolveFonts();
    await ready;
    await Promise.resolve();
    assert.equal(hud.fontRepaints, 1, 'document.fonts.ready invalidates and repaints HUD canvases once');
    assert.ok(recordedFonts.length > beforeCount, 'repaint actually re-rendered cached water/item canvases');
    const afterReadyCount = recordedFonts.length;
    hud.invalidateFonts();
    hud.invalidateFonts();
    assert.equal(hud.fontRepaints, 1, 'subsequent invalidateFonts calls are no-ops');
    assert.equal(recordedFonts.length, afterReadyCount, 'no extra repaints after single invalidation');
  } finally {
    if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
  }
});

test('W5-S2-04 (s2-system): podium numerals in assets/finale.js bind Jost 600 (zero Georgia) and repaint once on document.fonts.ready', async () => {
  let resolveFonts;
  const ready = new Promise((r) => { resolveFonts = r; });
  const fontWrites = [];
  const texList = [];

  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { return this.set(v.x, v.y, v.z); }
    clone() { return new Vec3(this.x, this.y, this.z); }
    negate() { return this; } cross() { return this; } normalize() { return this; }
    multiplyScalar() { return this; } addScaledVector() { return this; }
  }
  class Obj3 {
    constructor() { this.children = []; this.position = new Vec3(); this.rotation = { x: 0, y: 0, z: 0 }; this.userData = {}; this.visible = true; }
    add(o) { this.children.push(o); }
    remove(o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); }
    traverse(fn) { fn(this); for (const c of this.children) c.traverse?.(fn); }
  }
  class BufGeo {
    constructor() { this.attributes = { position: { count: 4, needsUpdate: false }, normal: { getY: () => 1, getZ: () => 0 } }; }
    setAttribute(k, v) { this.attributes[k] = v; }
    translate() {}
    dispose() {}
  }
  const T = {
    Group: Obj3, Object3D: Obj3, Vector3: Vec3, Color: class { set() { return this; } multiplyScalar() { return this; } },
    BufferGeometry: BufGeo, BoxGeometry: BufGeo, PlaneGeometry: BufGeo,
    BufferAttribute: class { constructor(a) { this.array = a; } setUsage() { return this; } },
    Float32BufferAttribute: class {},
    InstancedBufferAttribute: class { setUsage() { return this; } },
    DynamicDrawUsage: 1, DoubleSide: 2, NoColorSpace: 0,
    ShaderMaterial: class { constructor(o) { this.uniforms = o?.uniforms || {}; } dispose() {} },
    MeshLambertMaterial: class { dispose() {} },
    MeshBasicMaterial: class { constructor(o) { Object.assign(this, o); } dispose() {} },
    Points: class extends Obj3 { constructor(g, m) { super(); this.geometry = g; this.material = m; } },
    Mesh: class extends Obj3 { constructor(g, m) { super(); this.geometry = g; this.material = m; } },
    CanvasTexture: class { constructor(c) { this.image = c; this.needsUpdate = false; texList.push(this); } dispose() {} },
    Box3: class { setFromObject() { return this; } getSize(v) { return v.set(4, 4, 4); } getCenter(v) { return v.set(0, 2, 0); } max = { y: 4 }; },
  };
  const makeCanvas = () => {
    let font = '';
    return {
      width: 0, height: 0,
      getContext() {
        return {
          get font() { return font; },
          set font(v) { font = v; fontWrites.push(v); },
          clearRect() {}, strokeText() {}, fillText() {},
        };
      },
    };
  };
  const cam = {
    position: new Vec3(), quaternion: { clone: () => ({}), copy() {}, slerp() {} },
    fov: 50, aspect: 16 / 9, near: 0.1, far: 500,
    lookAt() {}, getWorldDirection: (v) => v.set(0, 0, -1),
    setViewOffset() {}, clearViewOffset() {}, updateProjectionMatrix() {},
  };
  const app = {
    reducedMotion: true, tier: 'medium',
    race: { phase: 'done' }, views: [],
    track: { length: 400, surface: () => ({ h: 0 }), at: () => ({ x: 0, y: 0, z: 0, tx: 0, tz: 1, wl: 6, wr: 6 }), point: () => ({ x: 0, y: 0, z: 0 }), heightAt: () => 0 },
    renderer: { scene: new Obj3(), camera: cam, baseFov: 50, size: { w: 1280, h: 720 }, render() {} },
    screens: { app: null, root: { querySelector: () => null }, show() {}, hide() {} },
    fx: { burst() {}, clearRace() {} },
    world: { visible: true },
  };
  app.screens.app = app;
  class FakeKartView { constructor(T_, team) { this.team = team; this.mesh = new Obj3(); this.shadow = new Obj3(); this.geo = { dispose() {} }; } update() {} }
  const sandbox = {
    window: null,
    innerWidth: 1280, innerHeight: 720,
    addEventListener() {}, removeEventListener() {},
    document: {
      body: { dataset: {} },
      fonts: { ready },
      createElement: () => makeCanvas(),
      querySelector: () => ({ isConnected: true, getBoundingClientRect: () => ({ left: 16, right: 560, top: 80, bottom: 680, width: 544, height: 600 }) }),
    },
    THREE: T,
    TR_APP: { App: app, KartView: FakeKartView },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(read('assets/finale.js'), sandbox);
  app.screens.show('results', {
    mode: 'quick',
    results: [
      { team: 'engine-six', place: 1, human: true },
      { team: 'lather-linen', place: 2 },
      { team: 'crystal-ridge', place: 3 },
    ],
  });
  const st0 = sandbox.TR_FINALE.state().podium;
  assert.ok(st0, 'podium built on podium finish');
  assert.equal(st0.fontRepaints, 0, '0 font repaints before readiness');
  assert.match(st0.numFont, /^600 \d+px "Jost", "Trebuchet MS", sans-serif$/, `podium numeral font is bundled Jost 600: ${st0.numFont}`);
  assert.equal(fontWrites.length, 3, 'initial paint writes 3 podium numerals');
  for (const f of fontWrites) {
    assert.match(f, /^600 \d+px "Jost", "Trebuchet MS", sans-serif$/);
    assert.doesNotMatch(f, /Georgia/i);
  }
  resolveFonts();
  await ready;
  await Promise.resolve();
  const st1 = sandbox.TR_FINALE.state().podium;
  assert.equal(st1.fontRepaints, 1, 'podium numerals repaint exactly once after document.fonts.ready');
  assert.equal(fontWrites.length, 6, 'all 3 podium numeral textures repainted once');
  assert.ok(texList.every((t) => t.needsUpdate === true), 'all 3 CanvasTextures flagged needsUpdate');
  sandbox.TR_FINALE.endPodium();
});

test('W5-S2-04 (s2-system): Screens, teach.js, and scoreboard.js apply consistent primary / ui-util / ui-danger hierarchy and preserve Credits verbatim', () => {
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let html = '';
  const root = {
    className: '',
    get innerHTML() { return html; },
    set innerHTML(v) { html = String(v); },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    contains: () => false,
    scrollTop: 0,
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true, writable: true,
    value: {
      body: { dataset: {} },
      activeElement: null,
      getElementById: () => null,
      addEventListener() {}, removeEventListener() {},
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true, writable: true,
    value: { TR_INFO: {}, TR_PAR: {}, addEventListener() {}, removeEventListener() {} },
  });
  try {
    const app = { save: DEFAULT_SAVE(), reducedMotion: false, pauseSnap: 'Lap 1/3 · 1st', flow: {} };
    const scr = new Screens(root, app, () => {});

    scr.show('title');
    assert.match(html, /class="mbtn" data-act="gp"/, 'Grand Prix stays primary studded brick');
    assert.match(html, /class="mbtn ui-util" data-act="records"/, 'Records is quiet ui-util');
    assert.match(html, /class="mbtn ui-util" data-act="help"/, 'How to Play is quiet ui-util');
    assert.match(html, /class="mbtn ui-util" data-act="settings"/, 'Settings is quiet ui-util');
    assert.match(html, /class="mbtn ui-util" data-act="credits"/, 'Credits is quiet ui-util');
    assert.match(html, /Inspired by the World Championship Running of the Tubs\. Not affiliated with the event\./, 'Title single-line disclosure preserved');

    scr.show('pause', {});
    assert.match(html, /class="pause-snap ui-status"/, 'Pause snapshot uses shared ui-status plate');
    assert.match(html, /class="mbtn" data-act="resume"/, 'Pause Resume stays primary brick');
    assert.match(html, /class="mbtn ui-util" data-act="help"/, 'Pause How to play is ui-util');
    assert.match(html, /class="mbtn ui-util" data-act="settings"/, 'Pause Settings is ui-util');
    assert.match(html, /class="mbtn ui-danger" data-act="restart"/, 'Non-solo Pause Restart race is ui-danger');
    assert.match(html, /class="mbtn ui-danger" data-act="quit"/, 'Pause Quit to title is ui-danger');

    scr.show('results', { results: [{ place: 1, team: 'engine-six', human: true, time: 60, gal: 14 }], laps: 3, trackName: 'Bathhouse Row', classId: 'soak', mode: 'quick' });
    assert.match(html, /class="mbtn" data-act="restart"/, 'Results Race again stays primary brick');
    assert.match(html, /class="mbtn ui-util" data-act="quit"/, 'Non-GP Results Title is quiet ui-util');

    scr.show('results', { results: [{ place: 1, team: 'engine-six', human: true, time: 60, gal: 14, points: 11 }], laps: 3, trackName: 'Bathhouse Row', classId: 'soak', mode: 'gp', gp: true });
    assert.match(html, /class="mbtn" data-act="standingsGo"/, 'GP Results Standings stays primary brick');
    assert.match(html, /class="mbtn ui-danger" data-act="quitCup"/, 'GP Results Quit cup is ui-danger');

    scr.show('replaceCup', { id: 'mountain', keptName: 'Bathhouse Cup', done: 2, of: 4, newName: 'Mountain Cup' });
    assert.match(html, /class="mbtn" data-act="back"/, 'ReplaceCup Keep my cup stays safe primary brick');
    assert.match(html, /class="mbtn ui-danger" data-act="cupNew"/, 'ReplaceCup Start new cup is ui-danger');

    scr.show('credits');
    assert.match(html, /Art: painted with AI image tools for this game\./, 'AI-art credit line preserved');
    assert.match(html, /Jost SemiBold, SIL Open Font License\./, 'Bundled Jost font credit preserved');
    assert.match(html, /class="mbtn ui-util" data-act="back"/, 'Credits Back is quiet ui-util');

    const teachSrc = read('assets/teach.js');
    assert.match(teachSrc, /<button type="button" class="ui-util">Skip tips<\/button>/, 'teach.js tip Skip button uses ui-util');
    assert.match(teachSrc, /class="mbtn ui-danger" data-act="rebindReset"/, 'teach.js Reset keys uses ui-danger');
    assert.match(teachSrc, /class="mbtn ui-util" data-act="settings" data-back>Done/, 'teach.js Done uses ui-util');

    const sbSrc = read('src/js/scoreboard.js');
    assert.match(sbSrc, /className = 'mbtn ui-util'/, 'scoreboard.js host bridge button uses ui-util');
  } finally {
    if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
  }
});
