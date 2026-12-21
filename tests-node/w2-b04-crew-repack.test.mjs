import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TEAMS } from '../src/js/data/teams.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// Minimal valid 2x2 RGBA PNG for disposable tools/tex.mjs fixture tests
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQzwAEjDAGACfGAwV7h5pZAAAAAElFTkSuQmCC',
  'base64',
);

test('W3-S5-09 crew-geometry-only-roundtrip: deterministic double rebuild without prints.png, unchanged atlas, 36 valid assemblies, fail-closed fixtures', () => {
  const srcDir = path.join(ROOT, 'art-src', 'blender', 'export', 'crew');
  const realAtlas = path.join(ROOT, 'assets', 'crew-prints.js');
  assert.equal(fs.existsSync(path.join(srcDir, 'prints.png')), false, 'raw prints.png is absent in checkout');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'w2-b04-crew-'));
  try {
    const out1 = path.join(tmp, 'crew1.js');
    const out2 = path.join(tmp, 'crew2.js');
    const atlasBefore = sha256(realAtlas);

    const t0 = performance.now();
    const r1 = spawnSync('node', ['tools/pack-crew.mjs', '--geometry-only', `--out=${out1}`, `--atlas=${realAtlas}`], { cwd: ROOT, encoding: 'utf8' });
    const dt1 = performance.now() - t0;
    assert.equal(r1.status, 0, `first geometry-only pack succeeded:\n${r1.stderr}`);

    const t1 = performance.now();
    const r2 = spawnSync('node', ['tools/pack-crew.mjs', '--geometry-only', `--out=${out2}`, `--atlas=${realAtlas}`], { cwd: ROOT, encoding: 'utf8' });
    const dt2 = performance.now() - t1;
    assert.equal(r2.status, 0, `second geometry-only pack succeeded:\n${r2.stderr}`);

    const h1 = sha256(out1), h2 = sha256(out2);
    assert.equal(h1, h2, `two geometry-only rebuilds are byte-identical (${dt1.toFixed(0)}ms, ${dt2.toFixed(0)}ms)`);
    assert.equal(sha256(realAtlas), atlasBefore, 'retained assets/crew-prints.js stays byte-identical');
    assert.ok(fs.statSync(out1).size <= 400 * 1024, 'crew.js stays under 400 KiB');
    assert.ok(fs.statSync(realAtlas).size <= 400 * 1024, 'crew-prints.js stays under 400 KiB');

    // Inflate and validate all 12 teams x 3 LODs (36 assemblies), pivots, indices, and UVs
    const sandbox = { window: {} };
    vm.runInNewContext(fs.readFileSync(out1, 'utf8'), sandbox);
    const C = sandbox.window.TR_CREW;
    assert.equal(Object.keys(C.teams).length, 12, 'all 12 teams packed');
    assert.ok(Object.keys(C.pivots).length >= 20, 'pivots populated');
    const raw = zlib.inflateRawSync(Buffer.from(C.bin, 'base64'));
    assert.equal(raw.length, C.rawBytes, 'inflated rawBytes matches header');
    let assemblies = 0;
    for (const lod of [1, 2, 3]) {
      const L = C.lods[lod];
      for (const tid of Object.keys(C.teams)) {
        const list = L.teams[tid];
        assert.ok(Array.isArray(list) && list.length > 0, `${tid} lod${lod} has placements`);
        const roles = new Set();
        for (const [pi, mk] of list) {
          const [part, owner, role, mat] = L.places[pi];
          assert.ok(part && mat.length === 12 && mat.every(Number.isFinite), `${tid} lod${lod} finite placement`);
          if (role === 'i') roles.add(owner);
          const [off, nv, ni] = L.meshes[mk];
          assert.ok(off >= 0 && nv > 0 && ni > 0 && ni % 3 === 0, `${tid} lod${lod} valid mesh ${mk}`);
        }
        assert.equal(roles.size, 4, `${tid} lod${lod} carries all 4 distinct Rule 7 item slots`);
        assemblies++;
      }
    }
    assert.equal(assemblies, 36, 'verified all 36 team x LOD assemblies');

    // Fail-closed 1: full mode without --geometry-only when prints.png is absent leaves existing output untouched
    const sentinel = '// SENTINEL CREW\n';
    const guardOut = path.join(tmp, 'guard-crew.js');
    fs.writeFileSync(guardOut, sentinel);
    const rNoFlag = spawnSync('node', ['tools/pack-crew.mjs', `--out=${guardOut}`, `--atlas=${realAtlas}`], { cwd: ROOT, encoding: 'utf8' });
    assert.notEqual(rNoFlag.status, 0, 'full mode fails closed when prints.png is absent');
    assert.equal(fs.readFileSync(guardOut, 'utf8'), sentinel, 'existing crew output untouched on missing prints.png');

    // Fail-closed 2: --geometry-only with missing retained atlas fails closed
    const rMissingAtlas = spawnSync('node', ['tools/pack-crew.mjs', '--geometry-only', `--out=${guardOut}`, `--atlas=${path.join(tmp, 'nope.js')}`], { cwd: ROOT, encoding: 'utf8' });
    assert.notEqual(rMissingAtlas.status, 0, 'geometry-only fails closed on missing retained atlas');
    assert.equal(fs.readFileSync(guardOut, 'utf8'), sentinel, 'existing crew output untouched on missing atlas');

    // Fail-closed 3: --geometry-only with mismatched atlas dimensions fails closed
    const badAtlas = path.join(tmp, 'bad-atlas.js');
    fs.writeFileSync(badAtlas, `window.TR_CREW_ATLAS = "data:image/png;base64,${TINY_PNG.toString('base64')}";\n`);
    const rBadAtlas = spawnSync('node', ['tools/pack-crew.mjs', '--geometry-only', `--out=${guardOut}`, `--atlas=${badAtlas}`], { cwd: ROOT, encoding: 'utf8' });
    assert.notEqual(rBadAtlas.status, 0, 'geometry-only fails closed on mismatched atlas dimensions');
    assert.equal(fs.readFileSync(guardOut, 'utf8'), sentinel, 'existing crew output untouched on bad atlas dimensions');

    // Fail-closed 4: --geometry-only with 1024x1024 PNG whose digest differs from approved baseline fails closed
    const realJs = fs.readFileSync(realAtlas, 'utf8');
    const b64 = realJs.match(/data:image\/png;base64,([^"]+)/)[1];
    const tampered = Buffer.from(b64, 'base64');
    tampered[tampered.length - 1] ^= 0xff;
    const badDigestAtlas = path.join(tmp, 'bad-digest-atlas.js');
    fs.writeFileSync(badDigestAtlas, `window.TR_CREW_ATLAS = "data:image/png;base64,${tampered.toString('base64')}";\n`);
    const rBadDigest = spawnSync('node', ['tools/pack-crew.mjs', '--geometry-only', `--out=${guardOut}`, `--atlas=${badDigestAtlas}`], { cwd: ROOT, encoding: 'utf8' });
    assert.notEqual(rBadDigest.status, 0, 'geometry-only fails closed on 1024x1024 atlas digest mismatch');
    assert.equal(fs.readFileSync(guardOut, 'utf8'), sentinel, 'existing crew output untouched on bad atlas digest');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('W3-S5-09 offline-crew-repack: tools/tex.mjs fails closed on missing input and prunes only verified retired packs on success', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'w2-b04-tex-'));
  try {
    const texDir = path.join(tmp, 'art-src', 'tex');
    const assetsDir = path.join(tmp, 'assets');
    fs.mkdirSync(texDir, { recursive: true });
    fs.mkdirSync(assetsDir, { recursive: true });

    const origCache = JSON.stringify({ sample: { pack: 'core', w: 4, h: 4, uri: 'data:image/png;base64,OLD' } });
    const origPack = '/* Spa City Tub Rally texture pack "core" (generated by tools/tex.mjs from Codex paintings made for this game; MIT). */\nwindow.OLD=1;\n';
    const retiredPack = '/* Spa City Tub Rally texture pack "retired" (generated by tools/tex.mjs from Codex paintings made for this game; MIT). */\nwindow.RET=1;\n';
    const nonGenPack = '/* Custom hand-authored file, NOT from tex.mjs */\nwindow.KEEP=1;\n';

    fs.writeFileSync(path.join(texDir, 'tex.json'), JSON.stringify({ items: [{ name: 'sample', src: 'sample.png', w: 4, h: 4, pack: 'core' }] }));
    fs.writeFileSync(path.join(texDir, 'packed.json'), origCache);
    fs.writeFileSync(path.join(assetsDir, 'pack-core.js'), origPack);
    fs.writeFileSync(path.join(assetsDir, 'pack-retired.js'), retiredPack);
    fs.writeFileSync(path.join(assetsDir, 'pack-custom.js'), nonGenPack);

    // 1. Failed refresh (sample.png missing): exits non-zero and leaves EVERY output byte-identical
    const rFail = spawnSync('node', ['tools/tex.mjs', `--root=${tmp}`], { cwd: ROOT, encoding: 'utf8' });
    assert.notEqual(rFail.status, 0, 'tex.mjs exits non-zero on missing input PNG');
    assert.equal(fs.readFileSync(path.join(texDir, 'packed.json'), 'utf8'), origCache, 'packed.json untouched on failed refresh');
    assert.equal(fs.readFileSync(path.join(assetsDir, 'pack-core.js'), 'utf8'), origPack, 'pack-core.js untouched on failed refresh');
    assert.equal(fs.existsSync(path.join(assetsDir, 'pack-retired.js')), true, 'retired pack untouched on failed refresh');

    // 2. Successful refresh: updates pack-core.js, prunes verified retired pack-retired.js, preserves non-generator pack-custom.js
    fs.writeFileSync(path.join(texDir, 'sample.png'), TINY_PNG);
    const rOk = spawnSync('node', ['tools/tex.mjs', `--root=${tmp}`], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(rOk.status, 0, `tex.mjs succeeded on valid fixture:\n${rOk.stderr}`);
    assert.equal(fs.existsSync(path.join(assetsDir, 'pack-core.js')), true, 'active pack-core.js written');
    assert.equal(fs.existsSync(path.join(assetsDir, 'pack-retired.js')), false, 'verified retired generator pack pruned');
    assert.equal(fs.existsSync(path.join(assetsDir, 'pack-custom.js')), true, 'non-generator pack-custom.js preserved');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('W3-S5-09 palette parity: Trail Shredders orange jersey canonical in teams.js, zero brickfig.py overrides, lime trim/flag retained', () => {
  const ts = TEAMS.find((t) => t.id === 'trail-shredders');
  assert.ok(ts, 'trail-shredders exists');
  assert.equal(ts.colors.shirt.toUpperCase(), '#F07F22', 'Trail Shredders shirt is canonical orange #F07F22');
  assert.equal(ts.colors.tub.toUpperCase(), '#F07F22', 'Trail Shredders tub is #F07F22');
  assert.equal(ts.colors.trim.toUpperCase(), '#2C3A2E', 'Trail Shredders trim preserved');
  assert.equal(ts.colors.flag.toUpperCase(), '#7DBB3C', 'Trail Shredders lime flag/markings preserved');

  const brickfig = fs.readFileSync(path.join(ROOT, 'art-src', 'blender', 'scripts', 'brickfig.py'), 'utf8');
  assert.ok(/COLOUR_OVERRIDES\s*=\s*\{\s*\}/.test(brickfig), 'brickfig.py has no divergent COLOUR_OVERRIDES');

  // Verify packed metadata matches canonical teams.js shirt/flag/hat/cap/skin across all 12 teams
  for (const t of TEAMS) {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'art-src', 'blender', 'export', 'crew', `${t.id}-lod1.json`), 'utf8'));
    for (const k of ['shirt', 'hat', 'cap', 'skin', 'flag']) {
      assert.equal(t.colors[k].toUpperCase(), m.palette[k].toUpperCase(), `${t.id} ${k} matches between teams.js and packed lod1`);
    }
  }
});
