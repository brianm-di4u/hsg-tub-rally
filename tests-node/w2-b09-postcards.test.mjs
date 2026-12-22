import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { TRACKS } from '../src/js/data/tracks.js';
import { COURSE_MOTIFS, coursePostcardSvg } from '../src/js/ui/screens.js';

const PUBLIC = TRACKS.filter((t) => !t.arena).map((t) => t.id);

function polyBounds(ptsStr) {
  const nums = ptsStr.trim().split(/\s+/).map((p) => p.split(',').map(Number));
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of nums) {
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0, n: nums.length };
}

test('W2-S5-06 sight-postcard-landmarks & w2s1_course_identity: all 8 public courses emit distinct compact inline SVG motifs & routes with zero raster/external assets', () => {
  assert.equal(PUBLIC.length, 8, '8 public race courses');
  const motifs = new Set(), arts = new Set(), routes = new Set(), svgs = new Set();
  for (const id of PUBLIC) {
    const m = COURSE_MOTIFS[id];
    assert.ok(m, `COURSE_MOTIFS entry exists for ${id}`);
    const svg = coursePostcardSvg(id);
    assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'), `${id} renders inline SVG`);
    assert.ok(svg.includes('aria-hidden="true"'), `${id} SVG is decorative`);
    assert.ok(svg.includes(`data-motif="${m.motif}"`), `${id} tags motif ${m.motif}`);
    assert.ok(!/<image\b|https?:|data:image/i.test(svg), `${id} contains no raster or remote image`);
    assert.ok(svg.length < 1400, `${id} SVG stays compact (${svg.length} chars)`);
    motifs.add(m.motif);
    arts.add(m.art);
    routes.add(m.route);
    svgs.add(svg);
  }
  assert.equal(motifs.size, 8, 'all 8 motifs are distinct');
  assert.equal(arts.size, 8, 'all 8 landmark silhouettes are distinct');
  assert.equal(routes.size, 8, 'all 8 route outlines are distinct');
  assert.equal(svgs.size, 8, 'all 8 postcard SVGs are distinct');

  // CSS no longer uses repeated double-hill radial-gradient stamp and keeps 54px height + postmark
  const css = readFileSync(new URL('../src/styles/main.css', import.meta.url), 'utf8');
  const picLine = css.split('\n').find((l) => l.startsWith('.pc-pic {'));
  assert.ok(picLine && picLine.includes('height: 54px') && !picLine.includes('radial-gradient'), '.pc-pic keeps 54px height and drops repeated CSS hill stamp');
  assert.ok(css.includes('.pc-pic::after') && css.includes('border: 2px dashed'), '.pc-pic::after postmark preserved');
});

test('W2-S5-06 course-shape-preview & s4-postcard-place: each postcard route polygon matches the actual baked track aspect & orientation', () => {
  for (const id of PUBLIC) {
    const raw = JSON.parse(readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8'));
    const tr = new Track(raw);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < tr.n; i++) {
      const x = tr.a.x[i], z = tr.a.z[i];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const realAspect = (maxX - minX) / (maxZ - minZ || 1);
    const pb = polyBounds(COURSE_MOTIFS[id].route);
    assert.ok(pb.n >= 8, `${id} route polygon has >= 8 vertices (${pb.n})`);
    assert.ok(pb.x0 >= 6 && pb.x1 <= 58 && pb.y0 >= 6 && pb.y1 <= 48, `${id} route sits inside left map box`);
    const svgAspect = pb.w / (pb.h || 1);
    const ratio = Math.max(realAspect / svgAspect, svgAspect / realAspect);
    assert.ok(ratio < 1.35, `${id} SVG route aspect (${svgAspect.toFixed(2)}) matches baked track aspect (${realAspect.toFixed(2)})`);
  }
});
