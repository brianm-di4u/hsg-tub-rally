import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSpatialRows, spatialNext } from '../src/js/ui/screens.js';

const rect = (el, l, t, w, h) => ({ el, l, r: l + w, t, b: t + h, cx: l + w / 2, cy: t + h / 2 });

test('W5-S3-10: spatialNext follows real columns across 3-col, 2-col, and 1-col reflows', () => {
  // 8 course cards in 3 columns: [0,1,2], [3,4,5], [6,7] + separate footer zone [Back]
  const cols3 = [
    [
      rect('c0', 0, 0, 200, 120), rect('c1', 212, 0, 200, 120), rect('c2', 424, 0, 200, 120),
      rect('c3', 0, 132, 200, 120), rect('c4', 212, 132, 200, 120), rect('c5', 424, 132, 200, 120),
      rect('c6', 0, 264, 200, 120), rect('c7', 212, 264, 200, 120),
    ],
    [rect('back', 260, 180, 100, 44)], // note footer y overlaps scrolled cards vertically, separated by zone!
  ];
  const r3 = buildSpatialRows(cols3);
  assert.equal(r3.length, 4, '3 card rows + 1 footer row');
  assert.equal(spatialNext(r3, 'c0', 'right'), 'c1');
  assert.equal(spatialNext(r3, 'c0', 'down'), 'c3', 'Down from col 0 lands directly below on c3, not DOM-next c1');
  assert.equal(spatialNext(r3, 'c3', 'down'), 'c6');
  assert.equal(spatialNext(r3, 'c6', 'right'), 'c7');
  assert.equal(spatialNext(r3, 'c7', 'up'), 'c4', 'Up from partial last row col 1 lands on c4');
  assert.equal(spatialNext(r3, 'c2', 'down'), 'c5');
  assert.equal(spatialNext(r3, 'c5', 'down'), 'c7', 'Down from col 2 above partial 2-card row lands on closest card c7');
  assert.equal(spatialNext(r3, 'c7', 'down'), 'back', 'Down from last body row moves into footer zone');
  assert.equal(spatialNext(r3, 'back', 'down'), 'c1', 'Down from centered footer wraps to spatially aligned col 1 card c1');
  assert.equal(spatialNext(r3, 'c0', 'up'), 'back', 'Up from row 0 wraps to footer zone');
  assert.equal(spatialNext(r3, 'c2', 'right'), 'c3', 'Right at end of row wraps to start of next row');
  assert.equal(spatialNext(r3, 'c3', 'left'), 'c2', 'Left at start of row wraps to end of previous row');

  // Same 8 cards reflowed to 2 columns: [0,1], [2,3], [4,5], [6,7]
  const cols2 = [[
    rect('c0', 0, 0, 220, 120), rect('c1', 232, 0, 220, 120),
    rect('c2', 0, 132, 220, 120), rect('c3', 232, 132, 220, 120),
    rect('c4', 0, 264, 220, 120), rect('c5', 232, 264, 220, 120),
    rect('c6', 0, 396, 220, 120), rect('c7', 232, 396, 220, 120),
  ]];
  const r2 = buildSpatialRows(cols2);
  assert.equal(r2.length, 4);
  assert.equal(spatialNext(r2, 'c0', 'down'), 'c2', 'In 2-col reflow Down from c0 lands on c2');
  assert.equal(spatialNext(r2, 'c1', 'down'), 'c3');
  assert.equal(spatialNext(r2, 'c3', 'left'), 'c2');
  assert.equal(spatialNext(r2, 'c2', 'up'), 'c0');
});

test('W5-S3-10: handles wide spanning buttons, Settings chip rows, and 1-row action bars', () => {
  // Short-landscape Title: first button spans 3 cols, next row has 3 cols
  const title3 = [[
    rect('gp', 0, 0, 620, 44),
    rect('quick', 0, 56, 200, 44), rect('trial', 210, 56, 200, 44), rect('daily', 420, 56, 200, 44),
  ]];
  const rt = buildSpatialRows(title3);
  assert.equal(spatialNext(rt, 'gp', 'down'), 'trial', 'Down from full-width spanning button hits center column');
  assert.equal(spatialNext(rt, 'gp', 'right'), 'quick', 'Right from single-item row moves to first item of next row');
  assert.equal(spatialNext(rt, 'daily', 'up'), 'gp');

  // Settings rows with varying chip counts + footer Done
  const settings = [
    [
      rect('res-sharp', 120, 0, 80, 44), rect('res-480', 208, 0, 80, 44), rect('res-240', 296, 0, 110, 44),
      rect('qual-auto', 120, 56, 70, 44), rect('qual-low', 198, 56, 70, 44), rect('qual-med', 276, 56, 90, 44), rect('qual-high', 374, 56, 70, 44),
    ],
    [rect('done', 200, 400, 100, 48)],
  ];
  const rs = buildSpatialRows(settings);
  assert.equal(spatialNext(rs, 'res-sharp', 'right'), 'res-480');
  assert.equal(spatialNext(rs, 'res-sharp', 'down'), 'qual-auto');
  assert.equal(spatialNext(rs, 'res-240', 'down'), 'qual-med');
  assert.equal(spatialNext(rs, 'res-sharp', 'up'), 'done', 'Up from first setting row wraps to Done');

  // Single-row action bar (e.g. Results footer [Race again, Title])
  const bar = buildSpatialRows([[rect('again', 100, 500, 140, 48), rect('title', 260, 500, 120, 48)]]);
  assert.equal(spatialNext(bar, 'again', 'right'), 'title');
  assert.equal(spatialNext(bar, 'again', 'down'), 'title');
  assert.equal(spatialNext(bar, 'title', 'left'), 'again');
});
