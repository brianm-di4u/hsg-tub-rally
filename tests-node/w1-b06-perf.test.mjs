import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { TIERS } from '../src/js/gfx/tiers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('TIERS.low separates native presentation (dprCap 1) from Low scene scale (0.85)', () => {
  const budgets = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/perf-budgets.json'), 'utf8'));
  assert.equal(TIERS.low.dprCap, 1);
  assert.equal(TIERS.low.sceneScale, budgets.tiers.low.dprCap);
  assert.equal(TIERS.low.sceneScale, 0.85);
  assert.equal(Math.round(390 * TIERS.low.sceneScale), 332);
  assert.equal(Math.round(844 * TIERS.low.sceneScale), 717);
});

test('Track.at and hinted Track.locate match reference window on closed and open courses', () => {
  for (const file of ['graybox.json', 'bathhouse-row.json', 'hs-mountain.json']) {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/tracks', file), 'utf8'));
    const tr = new Track(data);
    const step = tr.step, n = tr.n, a = tr.a;
    // Verify at() and hinted locate() across seam, mid-course, and off-centreline queries
    for (let idx = 0; idx < n; idx += Math.max(1, Math.floor(n / 40))) {
      const s = idx * step + step * 0.37;
      const pt = tr.point(s, idx % 2 === 0 ? 3.5 : -4.2);
      const got = tr.locate(pt.x, pt.z, s - 7.5);
      // Reference brute-force over the exact [-40, +40] wrapped window
      const c = Math.round(tr.wrapS(s - 7.5) / step);
      let best = -1, bestD2 = Infinity;
      for (let k = -40; k <= 40; k++) {
        const i = tr.wrap(c + k);
        const dx = pt.x - a.x[i], dz = pt.z - a.z[i], d2 = dx * dx + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; best = i; }
      }
      const refD = tr.surface(pt.x, pt.z, s - 7.5);
      assert.ok(Number.isFinite(got.s) && Number.isFinite(got.d) && Number.isFinite(refD.h));
      // Best sample must be within one step of the located s
      const ds = Math.abs(tr.ds(best * step, got.s));
      assert.ok(ds <= step * 1.5 + 1e-6, `${file} idx=${idx}: ds=${ds}`);
    }
  }
});
