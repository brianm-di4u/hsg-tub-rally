// W2-B12 (W3-S1-09): Per-tier figure & tub triangle budgets across all 12 teams for both packed
// (LOD 1/2/3) and procedural fallback crews, restored LOD 2 torso print atlas UVs, and tier cap parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { TEAMS } from '../src/js/data/teams.js';
import { TIERS } from '../src/js/gfx/tiers.js';
import { CREW_DETAIL, CREW_LOD, buildKartGeo } from '../src/js/gfx/karts3d.js';
import { buildCrewGeo, loadCrew } from '../src/js/gfx/crew3d.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUDGETS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'perf-budgets.json'), 'utf8'));
const PRINTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'art-src', 'blender', 'export', 'crew', 'prints.json'), 'utf8'));

class BufferAttribute {
  constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize; }
}
class Float32BufferAttribute extends BufferAttribute {
  constructor(arr, itemSize) { super(new Float32Array(arr), itemSize); }
}
class BufferGeometry {
  constructor() { this.attributes = {}; this.index = null; this.userData = {}; }
  setAttribute(k, v) { this.attributes[k] = v; }
  setIndex(v) { this.index = v; }
  computeBoundingSphere() { this.boundingSphere = { center: { length: () => 0 }, radius: 1 }; }
  dispose() {}
}
class Texture { constructor(img) { this.image = img; } }
const THREE = { BufferAttribute, Float32BufferAttribute, BufferGeometry, Texture, NoColorSpace: 0 };

function partitionTris(geo, water) {
  const part = geo.attributes.aPart.array;
  const idx = geo.index ? geo.index.array : null;
  const nTri = idx ? idx.length / 3 : part.length / 3;
  const counts = new Array(24).fill(0);
  for (let t = 0; t < nTri; t++) {
    const p = idx ? part[idx[t * 3]] : part[t * 3];
    counts[p]++;
  }
  const wTris = water.index ? water.index.array.length / 3 : water.attributes.position.count / 3;
  const tub = counts[0] + counts[1] + counts[2] + counts[3] + counts[4] + counts[5] + counts[6] + wTris;
  const cap = counts[7] + counts[8] + counts[9] + counts[10];
  const atts = [0, 1, 2, 3].map((i) => counts[11 + i * 3] + counts[12 + i * 3] + counts[13 + i * 3]);
  return { tub, cap, atts, maxFigure: Math.max(cap, ...atts), total: nTri + wTris };
}

test('W3-S1-09: runtime TIERS match tools/perf-budgets.json and crew pack sizes stay <= 400 KiB', () => {
  assert.equal(TIERS.low.dprCap, 1);
  assert.equal(TIERS.low.sceneScale, BUDGETS.tiers.low.dprCap);
  assert.equal(TIERS.low.shadow, BUDGETS.tiers.low.shadowMap);
  assert.equal(TIERS.medium.dprCap, BUDGETS.tiers.medium.dprCap);
  assert.equal(TIERS.medium.shadow, BUDGETS.tiers.medium.shadowMap);
  assert.equal(TIERS.high.dprCap, BUDGETS.tiers.high.dprCap);
  assert.equal(TIERS.high.shadow, BUDGETS.tiers.high.shadowMap);
  for (const f of ['assets/crew.js', 'assets/crew-prints.js']) {
    const sz = fs.statSync(path.join(ROOT, f)).size;
    assert.ok(sz <= 400 * 1024, `${f} (${sz} B) <= 400 KiB`);
  }
});

test('W3-S1-09: all 12 procedural fallback crews fit per-figure and per-tub budgets on every tier and distance', () => {
  const prevWin = globalThis.window;
  globalThis.window = {};
  try {
    const checks = [
      ['low', CREW_DETAIL.low, BUDGETS.tiers.low],
      ['lowFar', CREW_DETAIL.lowFar, BUDGETS.tiers.low],
      ['medium', CREW_DETAIL.medium, BUDGETS.tiers.medium],
      ['far', CREW_DETAIL.far, BUDGETS.tiers.medium],
      ['high', CREW_DETAIL.high, BUDGETS.tiers.high],
    ];
    for (const [label, D, B] of checks) {
      for (const team of TEAMS) {
        const { geo, water } = buildKartGeo(THREE, team.id, D);
        const p = partitionTris(geo, water);
        assert.ok(p.maxFigure <= B.figureTris, `fallback ${label} ${team.id} figure ${p.maxFigure} <= ${B.figureTris}`);
        assert.ok(p.tub <= B.tubTris, `fallback ${label} ${team.id} tub ${p.tub} <= ${B.tubTris}`);
        assert.equal(geo.userData.cargo.length, 4, `fallback ${label} ${team.id} retains all 4 cargo nodes`);
      }
    }
  } finally {
    globalThis.window = prevWin;
  }
});

test('W3-S1-09: packed crews (including Low hero LOD 2) obey per-asset budgets and restore LOD 2 torso print atlas UVs', async () => {
  const crewJs = fs.readFileSync(path.join(ROOT, 'assets', 'crew.js'), 'utf8');
  const atlasJs = fs.readFileSync(path.join(ROOT, 'assets', 'crew-prints.js'), 'utf8');
  const win = {};
  new Function('window', crewJs)(win);
  new Function('window', atlasJs)(win);

  const prevWin = globalThis.window, prevImg = globalThis.Image, prevDS = globalThis.DecompressionStream;
  globalThis.window = win;
  globalThis.Image = class { decode() { return Promise.resolve(); } };
  // Use real Node zlib inflateRaw behind a minimal DecompressionStream shim so loadCrew runs unmodified
  globalThis.DecompressionStream = class {
    constructor() {
      const chunks = [];
      let resolveOut;
      const done = new Promise((r) => { resolveOut = r; });
      this.writable = new WritableStream({
        write(c) { chunks.push(Buffer.from(c)); },
        close() { resolveOut(zlib.inflateRawSync(Buffer.concat(chunks))); },
      });
      this.readable = new ReadableStream({
        async start(ctrl) { ctrl.enqueue(new Uint8Array(await done)); ctrl.close(); },
      });
    }
  };
  try {
    const ok = await loadCrew(THREE);
    assert.equal(ok, true, 'loadCrew inflates committed assets/crew.js');

    const [AW, AH] = PRINTS.size;
    for (const [tier, lods] of Object.entries(CREW_LOD)) {
      const B = BUDGETS.tiers[tier];
      for (const lod of lods) {
        for (const team of TEAMS) {
          const built = buildCrewGeo(THREE, team.id, lod);
          assert.ok(built, `buildCrewGeo(${team.id}, lod=${lod}) succeeds`);
          const p = partitionTris(built.geo, built.water);
          assert.ok(p.maxFigure <= B.figureTris, `packed ${tier} LOD${lod} ${team.id} figure ${p.maxFigure} <= ${B.figureTris}`);
          assert.ok(p.tub <= B.tubTris, `packed ${tier} LOD${lod} ${team.id} tub ${p.tub} <= ${B.tubTris}`);
          assert.equal(built.geo.userData.cargo.length, 4, `packed ${tier} LOD${lod} ${team.id} preserves all 4 cargo items`);

          if (lod === 2) {
            // Verify torso print UVs fall inside this team's exact front & back atlas cells (restoring back motifs on Low)
            const uv = built.geo.attributes.uv.array;
            const part = built.geo.attributes.aPart.array;
            const frontR = PRINTS.torso[team.id].front;
            const backR = PRINTS.torso[team.id].back;
            const inRect = (u, v, r) => u >= r[0] / AW - 1e-4 && u <= (r[0] + r[2]) / AW + 1e-4 && v >= r[1] / AH - 1e-4 && v <= (r[1] + r[3]) / AH + 1e-4;
            let frontHits = 0, backHits = 0;
            for (let i = 0; i < part.length; i++) {
              if (part[i] !== 7 && part[i] !== 11 && part[i] !== 14 && part[i] !== 17 && part[i] !== 20) continue;
              const u = uv[i * 2], v = uv[i * 2 + 1];
              if (inRect(u, v, frontR)) frontHits++;
              if (inRect(u, v, backR)) backHits++;
            }
            assert.ok(frontHits >= 20 * 5, `${team.id} LOD 2 restores front torso prints across all 5 figures (got ${frontHits})`);
            assert.ok(backHits >= 20 * 5, `${team.id} LOD 2 restores back torso prints across all 5 figures (got ${backHits})`);
          }
        }
      }
    }
  } finally {
    globalThis.window = prevWin;
    globalThis.Image = prevImg;
    globalThis.DecompressionStream = prevDS;
  }
});
