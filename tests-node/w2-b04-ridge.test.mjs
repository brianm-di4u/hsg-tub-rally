import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { Geo } from '../src/js/gfx/geom.js';
import { TREES } from '../src/js/gfx/bricktrees.js';
import { buildProp } from '../src/js/gfx/props.js';
import { benchFit } from '../src/js/gfx/trackmesh.js';

function boundsY(g) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < g.p.length; i += 3) { if (g.p[i] < lo) lo = g.p[i]; if (g.p[i] > hi) hi = g.p[i]; }
  return { lo, hi, tris: g.count / 3 };
}

test('W3-S3-06 ridge_canopy_interlock: spruce and pine profiles overlap >=0.06 m at every step including tips', () => {
  for (const [kind, minLayers, minH] of [['spruce', 10, 12.5], ['pine', 8, 11.5]]) {
    const T = TREES[kind];
    assert.ok(T.layers.length >= minLayers, `${kind} retains ${minLayers} canopy layers`);
    const topLayer = T.layers[T.layers.length - 1];
    assert.ok(topLayer[1] + topLayer[4] >= minH, `${kind} preserves full ridge height`);
    assert.ok(T.layers[0][1] - T.layers[0][4] >= 1.2, `${kind} preserves trunk clearance`);
    for (let i = 0; i < T.layers.length - 1; i++) {
      const a = T.layers[i], b = T.layers[i + 1];
      const overlap = (a[1] + a[4]) - (b[1] - b[4]);
      assert.ok(overlap >= 0.06 - 1e-9, `${kind} step ${i}->${i + 1} overlap ${overlap.toFixed(3)}m >= 0.06m`);
      assert.ok(a[3] > b[3], `${kind} tapers strictly from layer ${i} (${a[3]}) to ${i + 1} (${b[3]})`);
    }
  }
});

test('W3-S3-06 ridge-prop-contact: bench backrest joins seat and slope-side legs reach local grade across all mountain tracks', () => {
  // Unit bench check: seat in 0.45..0.52m, backrest struts bridge seat to backrest, legs reach <= -0.1
  const g0 = new Geo();
  buildProp('bench', g0, [0, 0, 0], 0, 1);
  const b0 = boundsY(g0);
  assert.ok(b0.lo <= -0.1 + 1e-6, `unit bench legs reach grade (${b0.lo.toFixed(3)})`);
  assert.ok(b0.hi >= 0.90 && b0.tris >= 60, `unit bench includes seat, back, legs, struts (hi=${b0.hi.toFixed(3)}, tris=${b0.tris})`);

  let totalBenches = 0;
  for (const file of ['sunset-ridge.json', 'goat-rock-gulpha.json', 'hs-mountain.json', 'west-mountain.json', 'bridge-street.json', 'whittington-valley.json']) {
    const json = JSON.parse(fs.readFileSync(new URL(`../data/tracks/${file}`, import.meta.url), 'utf8'));
    const tr = new Track(json);
    for (const p of (json.props || []).filter((x) => x.type === 'bench')) {
      totalBenches++;
      const sc = p.sc || 1, sp = tr.locate(p.x, p.z, p.s);
      const bf = benchFit(tr, p.x, p.z, p.yaw, sc, sp.s);
      const g = new Geo();
      buildProp('bench', g, [p.x, bf.py, p.z], p.yaw, sc, { legBot: bf.legBot });
      const by = boundsY(g);
      const lowestGround = Math.min(bf.endH[0][0], bf.endH[1][0]);
      const highestGround = Math.max(bf.endH[0][1], bf.endH[1][1]);
      assert.ok(by.lo <= lowestGround - 0.05, `${file} bench at s=${sp.s.toFixed(1)} leg bottom ${by.lo.toFixed(3)} reaches below slope ${lowestGround.toFixed(3)}`);
      const seatBot = bf.py + 0.415 * sc;
      assert.ok(seatBot >= highestGround + 0.18 * sc, `${file} bench at s=${sp.s.toFixed(1)} seat bottom ${seatBot.toFixed(3)} clears uphill slope ${highestGround.toFixed(3)}`);
    }
  }
  assert.ok(totalBenches >= 35, `verified all ${totalBenches} benches across 6 tracks`);
});
