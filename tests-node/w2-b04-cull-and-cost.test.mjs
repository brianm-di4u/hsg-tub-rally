import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { TIERS } from '../src/js/gfx/tiers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('W3-S4-01 heightOnly matches surface().h across all 10 tracks including hairpins and +/-1.2m normal offsets', () => {
  const trackFiles = fs.readdirSync(path.join(ROOT, 'data', 'tracks')).filter((f) => f.endsWith('.json')).sort();
  assert.equal(trackFiles.length, 10, 'all 10 tracks present');
  let samples = 0;
  for (const f of trackFiles) {
    const tr = new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', f), 'utf8')));
    const stride = Math.max(1, Math.floor(tr.n / 40));
    for (let i = 0; i < tr.n; i += stride) {
      const s = i * tr.step;
      for (const d of [-3.5, 0, 3.5]) {
        const pt = tr.point(s, d);
        const hSurf = tr.surface(pt.x, pt.z, s).h;
        const hFast = tr.heightOnly(pt.x, pt.z, s);
        const hs = tr._sd[0];
        assert.ok(Math.abs(hFast - hSurf) < 1e-12, `${f} s=${s} d=${d}: heightOnly ${hFast} != surface ${hSurf}`);
        for (const [dx, dz] of [[1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]]) {
          const ref = tr.surface(pt.x + dx, pt.z + dz, s).h;
          const fast = tr.heightOnly(pt.x + dx, pt.z + dz, hs, 8);
          assert.ok(Math.abs(fast - ref) < 1e-6, `${f} s=${s} off=(${dx},${dz}): fast ${fast} != ref ${ref}`);
        }
        samples++;
      }
    }
  }
  assert.ok(samples >= 1000, `verified ${samples} heightOnly samples across all 10 tracks`);
});

test('W3-S4-01 Low tier DPR and sceneScale reconcile native coverage with tools/perf-budgets.json 0.85 scene cap', () => {
  const budgets = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'perf-budgets.json'), 'utf8'));
  assert.equal(TIERS.low.dprCap, 1, 'Low preserves native >=1x canvas backing store (CD-WF3-12)');
  assert.equal(TIERS.low.sceneScale, budgets.tiers.low.dprCap, 'Low 3D sceneScale matches tools/perf-budgets.json 0.85 DPR limit');
  assert.equal(TIERS.medium.dprCap, budgets.tiers.medium.dprCap);
  assert.equal(TIERS.high.dprCap, budgets.tiers.high.dprCap);
});
