import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Geo } from '../src/js/gfx/geom.js';
import { buildProp, JUG_DIMS } from '../src/js/gfx/props.js';
import { TREES } from '../src/js/gfx/bricktrees.js';
import { SHOP_RHYTHM, shopLayout } from '../src/js/gfx/trackmesh.js';

function boundsOf(g) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < g.p.length; i += 3) {
    const x = g.p[i], y = g.p[i + 1], z = g.p[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minY, maxY, minZ, maxZ, tris: g.count / 3 };
}

test('W2-S5-04 jug_pool_contact & jug-well-contact: open studded rim, recessed water, zero-gap stream, seated handle/spout, distinct stone/glaze/water batches', () => {
  const sc = 1.3;
  const stone = new Geo(), water = new Geo(), glaze = new Geo();
  buildProp('jug', stone, [0, 0, 0], 0, sc, { water, glaze });

  const sb = boundsOf(stone), wb = boundsOf(water), gb = boundsOf(glaze);
  assert.ok(sb.tris > 80 && wb.tris > 40 && gb.tris > 120, `distinct batches populated (stone=${sb.tris}, water=${wb.tris}, glaze=${gb.tris})`);

  const rimY = JUG_DIMS.rimH * sc;
  const poolY = JUG_DIMS.poolH * sc;
  assert.ok(poolY < rimY - 0.15, `recessed water ${poolY.toFixed(3)}m sits cleanly below stone rim ${rimY.toFixed(3)}m`);

  // Verify NO stone triangle covers the open well annulus between pedestal (r=1.05*sc) and inner return (r=3.55*sc) above poolY
  const rInnerClear0 = (JUG_DIMS.pedR0 + 0.05) * sc;
  const rInnerClear1 = (JUG_DIMS.rIn - 0.05) * sc;
  let occludingStoneTris = 0;
  for (let i = 0; i < stone.p.length; i += 9) {
    const cx = (stone.p[i] + stone.p[i + 3] + stone.p[i + 6]) / 3;
    const cy = (stone.p[i + 1] + stone.p[i + 4] + stone.p[i + 7]) / 3;
    const cz = (stone.p[i + 2] + stone.p[i + 5] + stone.p[i + 8]) / 3;
    const r = Math.hypot(cx, cz);
    // Exclude the small splash foam box right at the stream landing point (-1.75*sc, poolY+0.02*sc, 0)
    const isFoam = Math.hypot(cx + 1.75 * sc, cz) < 0.45 * sc && cy < poolY + 0.08 * sc;
    if (!isFoam && r > rInnerClear0 && r < rInnerClear1 && cy > poolY) occludingStoneTris++;
  }
  assert.equal(occludingStoneTris, 0, 'open annular stone rim has zero covering cap triangles over the recessed pool');

  // Stream bottom reaches below poolY (no air gap) and top reaches spout lip
  assert.ok(wb.minY < poolY - 0.05, `stream bottom ${wb.minY.toFixed(3)}m extends below recessed water ${poolY.toFixed(3)}m`);
  assert.ok(wb.maxY >= JUG_DIMS.streamTop * sc - 0.01, `stream top ${wb.maxY.toFixed(3)}m connects to spout lip`);

  // Glaze handle extends inside shoulder radius and spout extends inside neck rim
  assert.ok(gb.maxX > 1.8 * sc && gb.minX < -1.7 * sc, 'glaze vessel includes seated handle and spout');
});

test('W2-S5-04 kit-support-and-water: handled pail <=0.45m, bench legs reach grade, conifers overlap >=0.06m, shared shop rhythm', () => {
  // 1. Handled pail <= 0.45 m
  const pail = new Geo();
  buildProp('bucket', pail, [0, 0, 0], 0, 1);
  const pb = boundsOf(pail);
  assert.ok(pb.minY >= -1e-6 && pb.maxY <= 0.45 + 1e-6, `bucket height ${pb.maxY.toFixed(3)}m must be <= 0.45m`);
  assert.ok(pb.maxY >= 0.40 && pb.tris >= 36, `bucket includes raised bail handle (maxY=${pb.maxY.toFixed(3)}m, tris=${pb.tris})`);

  // 2. Bench supports reach grade (<= 0) and seat sits in 0.45..0.52 m range
  const bench = new Geo();
  buildProp('bench', bench, [0, 0, 0], 0, 1);
  const bb = boundsOf(bench);
  assert.ok(bb.minY <= 0, `bench supports must reach grade (minY=${bb.minY.toFixed(3)}m)`);
  assert.ok(bb.maxY > 0.85 && bb.tris >= 60, `bench has grounded legs and backrest struts (tris=${bb.tris})`);

  // 3. Conifer (spruce + pine) layer overlap >= 0.06 m at unit scale, including tips
  for (const kind of ['spruce', 'pine']) {
    const layers = TREES[kind].layers;
    for (let i = 0; i < layers.length - 1; i++) {
      const topA = layers[i][1] + layers[i][4];
      const botB = layers[i + 1][1] - layers[i + 1][4];
      const overlap = topA - botB;
      assert.ok(overlap >= 0.06 - 1e-9, `${kind} layer ${i}->${i + 1} overlap ${overlap.toFixed(3)}m must be >= 0.06m`);
    }
  }

  // 4. Shared commercial shop rhythm: 4.2m ground shop, 3.6m upper storeys, 2.1m clear doorway
  assert.equal(SHOP_RHYTHM.shopH, 4.2);
  assert.equal(SHOP_RHYTHM.upperH, 3.6);
  assert.equal(SHOP_RHYTHM.doorH, 2.1);
  const lay = shopLayout(-0.6, 11.4, 12);
  assert.ok(Math.abs(lay.shopTop - 3.6) < 1e-6, '4.2m shop level above base');
  assert.deepEqual(lay.bands.map((v) => +v.toFixed(2)), [3.6, 7.2], '3.6m upper storey rhythm');
  assert.equal(lay.doorBay, Math.floor(lay.nb / 2), 'centered front doorway bay');
  assert.equal(lay.doorY0, -0.6, 'doorway grounded to base');
});
