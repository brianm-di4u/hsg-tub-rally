import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { SHOP_RHYTHM, shopDeckY, shopLayout } from '../src/js/gfx/trackmesh.js';

const FIGURE_H = 1.68;

test('W3-S3-05 storefront_floor_match: shared street datum, >=2.1m clear doorway above sidewalk, and 4.2m/3.6m band schedule across Row, Park Ave, and Plaza', () => {
  assert.equal(SHOP_RHYTHM.shopH, 4.2);
  assert.equal(SHOP_RHYTHM.upperH, 3.6);
  assert.equal(SHOP_RHYTHM.doorH, 2.1);
  assert.ok(SHOP_RHYTHM.handleH >= 0.85 && SHOP_RHYTHM.handleH <= 1.1, 'door grip sits at human hand height');

  let checked = 0;
  for (const file of ['bathhouse-row.json', 'park-avenue.json', 'hill-wheatley.json']) {
    const json = JSON.parse(fs.readFileSync(new URL(`../data/tracks/${file}`, import.meta.url), 'utf8'));
    const tr = new Track(json);
    for (const b of (json.buildings || []).filter((x) => (x.style || 'store') !== 'bathhouse')) {
      const fi = b.front ?? 0, A = b.fp[fi], B = b.fp[(fi + 1) % b.fp.length];
      const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
      const deckY = shopDeckY(tr, b);
      const y1 = b.base + b.h;
      const lay = shopLayout(deckY, y1, len, b.base);

      assert.ok(deckY >= b.base - 1e-6, `${file} ${b.name || 'shop'} deckY >= base`);
      if (len >= 3 && lay.shopTop - deckY >= 3) {
        checked++;
        assert.ok(lay.doorBay >= 0 && lay.doorBay < lay.nb, `${file} ${b.name || 'shop'} has deterministic front entrance bay`);
        const clearH = lay.doorY1 - lay.doorY0;
        assert.ok(clearH >= FIGURE_H + 0.35, `${file} ${b.name || 'shop'} doorway clear height ${clearH.toFixed(2)}m exceeds 1.68m figure`);
        assert.ok(Math.abs(lay.doorY0 - deckY) < 1e-6, `${file} ${b.name || 'shop'} doorway threshold sits at sidewalk deckY`);
        assert.ok(Math.abs((lay.handleY - deckY) - SHOP_RHYTHM.handleH) < 1e-6, 'handle sits at consistent height above deck');
        const expShopTop = Math.min(y1 - 0.5, deckY + 4.2);
        assert.ok(Math.abs(lay.shopTop - expShopTop) < 1e-6, `${file} ${b.name || 'shop'} shopTop matches shared schedule`);
        if (y1 - deckY >= 4.7) assert.ok(Math.abs((lay.shopTop - deckY) - 4.2) < 1e-6, `${file} ${b.name || 'shop'} ground shop height is 4.2m above deck`);
        for (let i = 1; i < lay.bands.length; i++) {
          assert.ok(Math.abs((lay.bands[i] - lay.bands[i - 1]) - 3.6) < 1e-6, 'upper storey bands step by 3.6m');
        }
      }
    }
  }
  assert.ok(checked >= 40, `verified ${checked} commercial fronts across Row, Park Ave, and Plaza`);
});
