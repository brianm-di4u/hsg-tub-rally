// W1-B09 (W3-P-N01 & W3-S5-01): Cold-route byte ledger across all public courses & modes,
// lossless model-pack round-trip + determinism + atomic validation, track/check.mjs landmark
// verification, pure-JS inflateRaw edge cases, and input release/rearm.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { TRACKS } from '../src/js/data/tracks.js';
import { inflateRaw, unpackModelPack } from '../src/js/gfx/modelpack.js';
import { buildModelPacks } from '../tools/pack-models.mjs';
import { checkTrack } from '../tools/track/check.mjs';
import { releaseAllInputs, pollGamepads, readIntent, I as INPUT } from '../src/js/ui/input.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const size = (rel) => fs.statSync(path.join(ROOT, rel)).size;
const FIRST_RACE_CAP = Math.floor(2.2 * 1024 * 1024); // 2,306,867 bytes
const WHOLE_GAME_CAP = 5 * 1024 * 1024; // 5,242,880 bytes

test('W3-P-N01: every cold-entry route across all public courses and modes fits <= 2,306,867 bytes and all m5 file caps hold', () => {
  const indexBytes = size('index.html');
  const vendorBytes = size('vendor/three-r186.min.js');
  assert.ok(indexBytes <= 700 * 1024, `index.html ${indexBytes} <= ${700 * 1024}`);
  assert.ok(vendorBytes <= 600 * 1024, `vendor ${vendorBytes} <= ${600 * 1024}`);

  let totalBytes = indexBytes + vendorBytes;
  for (const f of fs.readdirSync(path.join(ROOT, 'assets'))) {
    const s = size('assets/' + f);
    totalBytes += s;
    if (f.startsWith('track-')) assert.ok(s <= 350 * 1024, `${f} ${s} <= ${350 * 1024}`);
    if (f.startsWith('pack-') || f.startsWith('models-') || f.startsWith('crew')) {
      assert.ok(s <= 400 * 1024, `${f} ${s} <= ${400 * 1024}`);
    }
  }
  assert.ok(totalBytes <= WHOLE_GAME_CAP, `whole game ${totalBytes} <= ${WHOLE_GAME_CAP}`);

  // Boot always loads title + first course (bathhouse-row) dependencies
  const bootSet = [
    'index.html',
    'vendor/three-r186.min.js',
    'assets/pack-core.js',
    'assets/tracks.js',
    'assets/crew.js',
    'assets/crew-prints.js',
    'assets/finale.js',
    'assets/track-bathhouse-row.js',
    'assets/pack-row.js',
    'assets/pack-mtn.js',
    'assets/models-row.js',
    'assets/models-downtown.js',
  ];

  const ledger = [];
  for (const t of TRACKS) {
    const modes = t.arena ? ['battle'] : ['quick', 'gp', 'timetrial'];
    if (t.id === 'bathhouse-row') modes.push('row');
    for (const mode of modes) {
      const files = new Set(bootSet);
      files.add(`assets/track-${t.id}.js`);
      if (t.tex) files.add(`assets/pack-${t.tex}.js`);
      if (t.tex2) files.add(`assets/pack-${t.tex2}.js`);
      for (const m of [].concat(t.models || [])) files.add(`assets/models-${m}.js`);
      if (mode === 'timetrial') files.add('assets/par-ghosts.js');
      // Fresh profile with tips enabled loads teach.js on quick, gp, timetrial, daily
      if (mode !== 'row' && mode !== 'battle') files.add('assets/teach.js');
      let bytes = 0;
      for (const f of files) bytes += size(f);
      ledger.push({ track: t.id, mode, bytes, headroom: FIRST_RACE_CAP - bytes });
      assert.ok(bytes <= FIRST_RACE_CAP, `cold route ${t.id} (${mode}): ${bytes} B exceeds cap ${FIRST_RACE_CAP} B`);
    }
  }
  const worst = ledger.reduce((a, b) => (b.bytes > a.bytes ? b : a));
  assert.ok(worst.track === 'hs-mountain' && worst.mode === 'timetrial', `expected worst route hs-mountain timetrial, got ${worst.track} ${worst.mode}`);
  assert.ok(worst.headroom >= 30000, `expected comfortable headroom on worst route, got ${worst.headroom} B`);
});

test('W3-P-N01: pure-JS inflateRaw matches zlib.inflateRawSync across block types and all 3 packed model files', () => {
  // Stored block (level 0), fixed Huffman (short), dynamic Huffman (large)
  const samples = [
    zlib.deflateRawSync(Buffer.from('Bathhouse Row 1900'), { level: 0 }),
    zlib.deflateRawSync(Buffer.from('Spa City Tub Rally! '.repeat(4)), { level: 1 }),
    zlib.deflateRawSync(Buffer.from(Array.from({ length: 40000 }, (_, i) => (i * 37 + (i >> 3)) & 255)), { level: 9 }),
  ];
  for (const s of samples) {
    const expected = zlib.inflateRawSync(s);
    const actual = Buffer.from(inflateRaw(new Uint8Array(s)));
    assert.ok(actual.equals(expected), 'inflateRaw must match zlib.inflateRawSync byte-for-byte');
  }

  const expectedModels = [
    'fordyce', 'superior', 'hale', 'maurice', 'quapaw', 'ozark', 'buckstaff', 'lamar', 'admin', 'arlington',
    'hs-tower', 'pagoda', 'wm-shelter', 'balanced-rock', 'goat-rock',
    'medical-arts', 'army-navy', 'vapors',
  ];
  const found = {};
  for (const pack of ['row', 'mountain', 'downtown']) {
    const win = {};
    new Function('window', fs.readFileSync(path.join(ROOT, 'assets', `models-${pack}.js`), 'utf8'))(win);
    assert.ok(win.TR_MODEL_PACKS && typeof win.TR_MODEL_PACKS[pack] === 'string', `models-${pack}.js registers TR_MODEL_PACKS.${pack}`);
    const decoded = unpackModelPack(win.TR_MODEL_PACKS[pack]);
    for (const [name, slots] of Object.entries(decoded)) {
      found[name] = slots;
      assert.ok(Object.keys(slots).length > 0, `${name} has slots`);
      for (const [slot, d] of Object.entries(slots)) {
        assert.ok(d.n > 0, `${name}.${slot} has vertices`);
        assert.ok(d.p instanceof Int16Array && d.p.length === d.n * 3);
        assert.ok(d.uv instanceof Int16Array && d.uv.length === d.n * 2);
        assert.ok(d.c instanceof Uint8Array && d.c.length === d.n * 3);
      }
    }
  }
  for (const name of expectedModels) assert.ok(found[name], `model ${name} decoded cleanly`);
  assert.equal(Object.keys(found).length, expectedModels.length);
});

test('W3-P-N01: buildModelPacks is deterministic across repeated builds and rejects missing/duplicate inputs without partial writes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pack-models-'));
  try {
    fs.symlinkSync(path.join(ROOT, 'art-src'), path.join(tmp, 'art-src'));
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'art-src', 'models.json'), 'utf8'));
    buildModelPacks(tmp, manifest);
    const snap1 = {};
    for (const p of ['row', 'mountain', 'downtown']) {
      snap1[p] = fs.readFileSync(path.join(tmp, 'assets', `models-${p}.js`), 'utf8');
      assert.equal(snap1[p], fs.readFileSync(path.join(ROOT, 'assets', `models-${p}.js`), 'utf8'), `models-${p}.js matches committed asset`);
    }
    buildModelPacks(tmp, manifest);
    for (const p of ['row', 'mountain', 'downtown']) {
      assert.equal(fs.readFileSync(path.join(tmp, 'assets', `models-${p}.js`), 'utf8'), snap1[p], `models-${p}.js deterministic on rebuild`);
    }
    // Missing model input must throw and leave existing packs untouched
    const missingManifest = { items: manifest.items.map((it) => (it.name === 'maurice' ? { ...it, src: 'blender/export/missing-maurice.glb' } : it)) };
    assert.throws(() => buildModelPacks(tmp, missingManifest), /missing/);
    for (const p of ['row', 'mountain', 'downtown']) {
      assert.equal(fs.readFileSync(path.join(tmp, 'assets', `models-${p}.js`), 'utf8'), snap1[p], 'existing packs untouched after missing-file error');
    }
    // Duplicate ID must throw without overwriting
    const dupManifest = { items: [...manifest.items, { ...manifest.items[0] }] };
    assert.throws(() => buildModelPacks(tmp, dupManifest), /duplicate model id/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('W3-P-N01: tools/track/check.mjs decodes compressed model packs and verifies every course landmarks', () => {
  const trackIds = fs.readdirSync(path.join(ROOT, 'data', 'tracks')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  for (const id of trackIds) {
    const r = checkTrack(id, { quick: true });
    assert.equal(r.pass, true, `checkTrack(${id}) failed: ${JSON.stringify(r.res.filter((c) => !c.pass))}`);
    const packed = r.res.find((c) => c.name === 'all landmark models packed');
    assert.ok(packed && packed.pass, `${id} has passing 'all landmark models packed' check`);
  }
});

test('W3-S5-01: releaseAllInputs clears held controls and requires gamepad neutral before accepting input again', () => {
  const prevNav = globalThis.navigator;
  let padState = { index: 0, connected: true, axes: [-0.9, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 })) };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { getGamepads: () => [padState] } });
  try {
    // First establish neutral, then engage steering + push
    padState = { index: 0, connected: true, axes: [0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })) };
    pollGamepads();
    padState = { index: 0, connected: true, axes: [-0.9, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 })) };
    pollGamepads();
    let intent = readIntent();
    assert.ok(intent.steer < -0.5 && intent.push === 1, 'live pad input reads before interruption');

    // Context loss / blur / host hold releases all inputs
    releaseAllInputs();
    assert.equal(INPUT.steer, 0);
    assert.equal(INPUT.push, 0);
    assert.equal(INPUT.pad.steer, 0);
    assert.equal(INPUT.pad.push, false);

    // Polling while the pad is STILL held down after interruption must ignore stale hold until neutral
    pollGamepads();
    intent = readIntent();
    assert.equal(intent.steer, 0, 'held pad steering ignored until returned to neutral');
    assert.equal(intent.push, 0, 'held pad push ignored until returned to neutral');

    // Returning to neutral rearms the pad, then fresh input works
    padState = { index: 0, connected: true, axes: [0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })) };
    pollGamepads();
    padState = { index: 0, connected: true, axes: [0.85, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 })) };
    pollGamepads();
    intent = readIntent();
    assert.ok(intent.steer > 0.5 && intent.push === 1 && intent.pushP === true, 'fresh pad input works after neutral rearm');
  } finally {
    releaseAllInputs();
    if (prevNav === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
  }
});
