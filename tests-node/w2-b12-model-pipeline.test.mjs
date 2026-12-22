// W2-B12 (W3-P-N04 / W6-S6-11): All-or-none model generation, track-reference & orphan preflight,
// rollback on failed promotion, pack-scoped course validation, and deterministic double rebuilds.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildModelPacks, encodeModelPack } from '../tools/pack-models.mjs';
import { checkTrack } from '../tools/track/check.mjs';
import { unpackModelPack } from '../src/js/gfx/modelpack.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKS = ['row', 'mountain', 'downtown'];
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function makeFixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-w2-b12-models-'));
  fs.symlinkSync(path.join(ROOT, 'art-src'), path.join(tmp, 'art-src'));
  fs.symlinkSync(path.join(ROOT, 'data'), path.join(tmp, 'data'));
  fs.symlinkSync(path.join(ROOT, 'tracks'), path.join(tmp, 'tracks'));
  return tmp;
}

function hashPacks(root) {
  const out = {};
  for (const p of PACKS) {
    const f = path.join(root, 'assets', `models-${p}.js`);
    out[p] = sha256(fs.readFileSync(f));
  }
  return out;
}

test('W3-P-N04: all-or-none model generation, preflight failures, failed-promotion rollback, and deterministic rebuilds', () => {
  const tmp = makeFixture();
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'art-src', 'models.json'), 'utf8'));
    assert.equal(manifest.items.length, 18, 'all 18 authored models declared');

    // Clean generation #1
    const t0 = performance.now();
    const staged1 = buildModelPacks(tmp, manifest);
    const ms1 = performance.now() - t0;
    assert.equal(staged1.length, 3);
    assert.ok(ms1 >= 0 && Number.isFinite(ms1));
    const goodHashes = hashPacks(tmp);
    const repoHashes = hashPacks(ROOT);
    assert.deepEqual(goodHashes, repoHashes, 'clean fixture hashes match committed packs');

    // 1. Missing Maurice export fails before modifying any pack
    const missingMaurice = {
      items: manifest.items.map((it) => (it.name === 'maurice' ? { ...it, src: 'blender/export/maurice-missing.glb' } : it)),
    };
    assert.throws(() => buildModelPacks(tmp, missingMaurice), /maurice-missing\.glb/);
    assert.deepEqual(hashPacks(tmp), goodHashes, 'missing source leaves prior packs intact');

    // 2. Duplicate model identifier fails before modifying any pack
    const dupId = { items: [...manifest.items, { ...manifest.items.find((it) => it.name === 'maurice') }] };
    assert.throws(() => buildModelPacks(tmp, dupId), /duplicate model id "maurice"/);
    assert.deepEqual(hashPacks(tmp), goodHashes, 'duplicate id leaves prior packs intact');

    // 3. Omitting a track-referenced model (maurice) from manifest fails with track path
    const omittedMaurice = { items: manifest.items.filter((it) => it.name !== 'maurice') };
    assert.throws(() => buildModelPacks(tmp, omittedMaurice), /bathhouse-row\.json.*maurice/);
    assert.deepEqual(hashPacks(tmp), goodHashes, 'omitted referenced model leaves prior packs intact');

    // 4. Moving maurice to the wrong pack fails preflight with track path and expected packs
    const wrongPack = {
      items: manifest.items.map((it) => (it.name === 'maurice' ? { ...it, pack: 'mountain' } : it)),
    };
    assert.throws(() => buildModelPacks(tmp, wrongPack), /bathhouse-row\.json.*maurice.*mountain/);
    assert.deepEqual(hashPacks(tmp), goodHashes, 'wrong pack leaves prior packs intact');

    // 5. Unmarked orphan model fails preflight unless explicitly declared optional
    const unmarkedOrphan = {
      items: manifest.items.map((it) => (it.name === 'balanced-rock' ? { name: it.name, src: it.src, pack: it.pack } : it)),
    };
    assert.throws(() => buildModelPacks(tmp, unmarkedOrphan), /orphan model "balanced-rock"/);
    assert.deepEqual(hashPacks(tmp), goodHashes, 'unmarked orphan leaves prior packs intact');

    // 6. Simulated failed promotion on 2nd pack rolls back pack #1 and cleans up staging/backup files
    const sentinel = '// sentinel-prior-row-pack\n';
    fs.writeFileSync(path.join(tmp, 'assets', 'models-row.js'), sentinel);
    const beforeFailHashes = hashPacks(tmp);
    let renameCalls = 0;
    assert.throws(() => {
      buildModelPacks(tmp, manifest, {
        rename(src, dst, pack) {
          renameCalls++;
          if (renameCalls === 2) throw new Error(`simulated promotion failure on ${dst} (${pack})`);
          fs.renameSync(src, dst);
        },
      });
    }, /simulated promotion failure/);
    assert.equal(renameCalls, 2);
    assert.deepEqual(hashPacks(tmp), beforeFailHashes, 'failed promotion rolls back already-promoted packs');
    assert.equal(fs.readFileSync(path.join(tmp, 'assets', 'models-row.js'), 'utf8'), sentinel, 'rolled-back pack retains exact prior bytes');
    const leftovers = fs.readdirSync(path.join(tmp, 'assets')).filter((f) => /\.tmp-|\.bak-/.test(f));
    assert.deepEqual(leftovers, [], 'no leftover .tmp or .bak files after rollback');

    // 7. Restore clean inputs and regenerate twice: outputs match byte-for-byte
    const stagedA = buildModelPacks(tmp, manifest);
    const hashesA = hashPacks(tmp);
    const stagedB = buildModelPacks(tmp, manifest);
    const hashesB = hashPacks(tmp);
    assert.equal(stagedA.length, 3);
    assert.equal(stagedB.length, 3);
    assert.deepEqual(hashesA, hashesB, 'repeated clean builds are byte-identical');
    assert.deepEqual(hashesA, repoHashes, 'rebuilt packs match committed assets');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('W3-P-N04: tools/track/check.mjs fails by name when a referenced model is missing, mis-packed, or corrupt', () => {
  const tmp = makeFixture();
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'art-src', 'models.json'), 'utf8'));
    buildModelPacks(tmp, manifest);

    // Clean check passes across all 9 courses
    const trackIds = fs.readdirSync(path.join(ROOT, 'data', 'tracks')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
    for (const id of trackIds) {
      const r = checkTrack(id, { quick: true, root: tmp });
      assert.equal(r.pass, true, `clean checkTrack(${id}) passed`);
      const packed = r.res.find((c) => c.name === 'all landmark models packed');
      const clear = r.res.find((c) => c.name === 'no landmark in the drivable band');
      assert.ok(packed?.pass && clear?.pass, `${id} packed and clearance checks pass`);
    }

    // Remove maurice from models-row.js only (9 models instead of 10)
    const rowPath = path.join(tmp, 'assets', 'models-row.js');
    const rowOrig = fs.readFileSync(rowPath, 'utf8');
    const win = {};
    new Function('window', rowOrig)(win);
    const decodedRow = unpackModelPack(win.TR_MODEL_PACKS.row);
    const mauriceData = decodedRow.maurice;
    delete decodedRow.maurice;
    assert.equal(Object.keys(decodedRow).length, 9);
    const b64NoMaurice = encodeModelPack(decodedRow);
    fs.writeFileSync(
      rowPath,
      `(function(){var P=window.TR_MODEL_PACKS=window.TR_MODEL_PACKS||{};P["row"]=${JSON.stringify(b64NoMaurice)};})();\n`,
    );

    // Even if maurice were placed in models-mountain.js, bathhouse-row only loads [row, downtown] and must fail by name!
    const mtnPath = path.join(tmp, 'assets', 'models-mountain.js');
    const mtnOrig = fs.readFileSync(mtnPath, 'utf8');
    const mtnWin = {};
    new Function('window', mtnOrig)(mtnWin);
    const decodedMtn = unpackModelPack(mtnWin.TR_MODEL_PACKS.mountain);
    decodedMtn.maurice = mauriceData;
    fs.writeFileSync(
      mtnPath,
      `(function(){var P=window.TR_MODEL_PACKS=window.TR_MODEL_PACKS||{};P["mountain"]=${JSON.stringify(encodeModelPack(decodedMtn))};})();\n`,
    );

    const missingRes = checkTrack('bathhouse-row', { quick: true, root: tmp });
    assert.equal(missingRes.pass, false, 'checkTrack fails when maurice is absent from row pack');
    const missingCheck = missingRes.res.find((c) => c.name === 'all landmark models packed');
    assert.equal(missingCheck.pass, false);
    assert.match(missingCheck.detail, /maurice/, 'failure names maurice');
    assert.match(missingCheck.detail, /row, downtown/, 'failure names course runtime packs');

    // Corrupt models-row.js payload fails naming responsible file path
    fs.writeFileSync(rowPath, '(function(){window.TR_MODEL_PACKS={row:"!!!not-valid-deflate!!!"};})();\n');
    const corruptRes = checkTrack('bathhouse-row', { quick: true, root: tmp });
    assert.equal(corruptRes.pass, false, 'checkTrack fails on corrupt pack');
    const corruptCheck = corruptRes.res.find((c) => c.name === 'all landmark models packed');
    assert.equal(corruptCheck.pass, false);
    assert.match(corruptCheck.detail, /assets\/models-row\.js/, 'corrupt pack failure names assets/models-row.js');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
