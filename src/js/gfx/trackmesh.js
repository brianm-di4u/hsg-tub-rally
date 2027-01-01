// Builds the static world for a baked track: road, lane paint, curbs and sidewalks, terrain cross-sections,
// barriers and rails, building blocks, merged props and instanced billboards. Geometry is split into chunks
// along the track (≈120 m) per material so the frustum culls what's behind the camera.
// Brick look: every surface is lit per pixel as plastic (brickmat.js); road plates and sidewalks are tiles with
// moulded seams, the ground is a studded baseplate, walls are running-bond bricks, colours snap to the toy palette.
import { Geo, hex, mul, mix } from './geom.js';
import { billboardMat } from './n64mat.js';
import { worldMat, PAL, snapPal } from './brickmat.js';
import { tex, hasArt } from './textures.js';
import { VERGE, LIMIT } from '../sim/track.js';
import { buildProp, PROP_KIND } from './props.js';
import { buildBrickFlora, buildGroundDressing } from './bricktrees.js';
import { OWNERS, tagOwner } from './dispose.js';

// Tall blue feather flags are reserved exclusively for live judge stands and Row stops in fx.js.
export const staticPropType = (type) => (type === 'flag' ? 'pennant' : type);

// samples per chunk
const CHUNK = 60;
const SURF_TEX = ['asphalt', 'brick', 'concrete', 'dirt', 'dirt', 'concrete'];
// road surfaces as toy plates: colour, tile size (m) and pattern; dirt reads as a studded tan plate
const SURF = {
  // a fine grain, no seams (plate seams read as cracks across the lanes)
  asphalt: { col: '#55585A', tile: 8.96, pattern: 'grain', gloss: 0.24 },
  // 2 × 2 tiles
  brick: { col: PAL.reddishBrown, tile: 0.56, pattern: 'tiles', gloss: 0.18 },
  // 4 × 4 tiles
  concrete: { col: PAL.lightGrey, tile: 1.12, pattern: 'tiles', gloss: 0.18 },
  // Ouachita clay: smooth tiles, studs stay off the road
  dirt: { col: '#B97A4A', tile: 1.12, pattern: 'tiles', gloss: 0.16 },
};
const SURF_TINT = [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [0.8, 0.9, 1], [0.95, 0.95, 0.95]];

function hash(i, s = 0) { let h = (i * 374761393 + s * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }

export function circuitRefills(track) {
  if (!track || track.json?.arena || track.json?.env?.noStartLine) return [];
  const out = [];
  for (const zn of track.zones || []) {
    if (zn.type !== 'refill' || zn.full) continue;
    const signed = zn.d0 != null && zn.d1 != null;
    out.push({ zn, signed, side: signed ? (zn.d0 < 0 ? -1 : 1) : 0, spans: track.zoneSpans(zn), entryS: zn.s0, exitS: zn.s1 });
  }
  return out;
}

// Empirically calibrated outer-rail directional chevrons for severe portrait approaches (|dYaw20| >= 1.10 rad).
// Keeps gentle curves (e.g. Sunset Ridge) quiet, skips Hill Wheatley plaza entirely, and clears judge booths & refill marks.
export function bendChevrons(track) {
  if (!track || !track.closed || track.json?.arena || track.json?.env?.noStartLine) return [];
  const L = track.length, ds = 2, n = Math.floor(L / ds), dy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = i * ds, c0 = track.at(s), c1 = track.at(s + 20);
    const ya = Math.atan2(c0.tx, c0.tz), yb = Math.atan2(c1.tx, c1.tz);
    dy[i] = Math.atan2(Math.sin(yb - ya), Math.cos(yb - ya));
  }
  const jz = (track.zones || []).filter((z) => z.type === 'judge');
  const judges = jz.length ? jz.map((z) => ({ s: (z.s0 + z.s1) / 2, side: z.d0 != null && z.d0 < 0 ? -1 : 1 })) : [{ s: 0.46 * L, side: 1 }];
  const refMarks = [];
  for (const rf of circuitRefills(track)) { refMarks.push({ s: rf.entryS, side: rf.side }, { s: rf.exitS, side: rf.side }); }
  const THR = 1.1, a = track.a, out = [];
  for (let i = 0; i < n;) {
    if (Math.abs(dy[i]) < THR) { i++; continue; }
    const dir = Math.sign(dy[i]);
    let j = i;
    while (j < n && Math.sign(dy[j]) === dir && Math.abs(dy[j]) >= THR) j++;
    if (j - i >= 3) {
      const s0 = i * ds, s1 = (j - 1) * ds, side = dir;
      for (let ps = s0 + 12; ps <= Math.min(s1 + 18, s0 + 48) + 0.1; ps += 6) {
        const sw = track.wrapS(ps);
        if (judges.some((jj) => jj.side === side && Math.abs(track.ds(jj.s, sw)) < 11)) continue;
        if (refMarks.some((m) => (m.side === 0 || m.side === side) && Math.abs(track.ds(m.s, sw)) < 3.5)) continue;
        const c = track.at(sw), w = side > 0 ? c.wr : c.wl, lim = side > 0 ? c.limR : c.limL;
        const onRail = track.isStreetRail(side > 0 ? a.tr[c.i] : a.tl[c.i], side > 0 ? a.vr[c.i] : a.vl[c.i]);
        const d = side * (onRail ? lim + 0.16 : Math.min(lim + 0.16, w + 1.4));
        const y = onRail ? track.heightAt(c, side * w) + 0.16 : track.heightAt(c, d);
        out.push({ s: sw, d, side, dir, x: c.x - c.tz * d, y, z: c.z + c.tx * d, yaw: Math.atan2(c.tx, c.tz) - 0.22 * dir, onRail });
      }
    }
    i = j;
  }
  return out;
}

// Construction-time support lookup against actual rendered deck triangles (sidewalk, terrain, road).
// Indexed in a 2D XZ grid so props, fans, trunks, rails, and judge booths ground to rendered geometry in O(1).
function createSupportLookup(track) {
  const CELL = 8, grid = new Map(), tris = [];
  const addTri = (a, b, c, layer) => {
    const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
    const den = ux * vz - uz * vx;
    if (Math.abs(den) < 1e-8) return;
    const id = tris.length;
    tris.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], layer, 1 / den);
    const x0 = Math.floor(Math.min(a[0], b[0], c[0]) / CELL), x1 = Math.floor(Math.max(a[0], b[0], c[0]) / CELL);
    const z0 = Math.floor(Math.min(a[2], b[2], c[2]) / CELL), z1 = Math.floor(Math.max(a[2], b[2], c[2]) / CELL);
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
      const k = `${gx},${gz}`;
      let list = grid.get(k);
      if (!list) { list = []; grid.set(k, list); }
      list.push(id);
    }
  };
  const addQuad = (a, b, c, d, layer) => { addTri(a, b, c, layer); addTri(a, c, d, layer); };
  const query = (x, z, hintS) => {
    const sf = track.surface(x, z, hintS);
    const refY = sf.verge === VERGE.CURB && sf.ad <= sf.w + 4.7
      ? track.heightAt(sf.c, (Math.sign(sf.d) || 1) * sf.w) + 0.16
      : sf.h;
    const list = grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
    if (!list) return refY;
    let bestSw = null, bestSwD = Infinity, bestOther = null, bestOtherD = Infinity, bestAny = null, bestAnyD = Infinity;
    const EPS = 1e-3;
    for (let m = 0; m < list.length; m++) {
      const o = list[m];
      const ax = tris[o], ay = tris[o + 1], az = tris[o + 2];
      const bx = tris[o + 3], by = tris[o + 4], bz = tris[o + 5];
      const cx = tris[o + 6], cy = tris[o + 7], cz = tris[o + 8];
      const dx = x - ax, dz = z - az, v0x = bx - ax, v0z = bz - az, v1x = cx - ax, v1z = cz - az, inv = tris[o + 10];
      const u = (dx * v1z - dz * v1x) * inv;
      if (u < -EPS || u > 1 + EPS) continue;
      const v = (v0x * dz - v0z * dx) * inv;
      if (v < -EPS || u + v > 1 + EPS) continue;
      const y = ay + u * (by - ay) + v * (cy - ay), dy = Math.abs(y - refY), layer = tris[o + 9];
      if (layer === 0 && dy < 4 && dy < bestSwD) { bestSwD = dy; bestSw = y; }
      else if (layer !== 0 && dy < 4 && dy < bestOtherD) { bestOtherD = dy; bestOther = y; }
      if (dy < 8 && dy < bestAnyD) { bestAnyD = dy; bestAny = y; }
    }
    return bestSw !== null ? bestSw : bestOther !== null ? bestOther : bestAny !== null ? bestAny : refY;
  };
  return { addQuad, query };
}

export function buildTrackWorld(THREE, track, env = {}) {
  const group = new THREE.Group();
  group.name = 'world';
  const n = track.n, step = track.step, a = track.a;
  const nChunks = Math.ceil(n / CHUNK);
  const fords = (track.zones || []).filter((z) => z.type === 'ford');
  const support = createSupportLookup(track), supportAt = support.query;
  // material buckets: key → { mat, geos[chunk] }
  const buckets = {};
  const bucket = (key, makeMat) => {
    if (!buckets[key]) buckets[key] = { mat: makeMat(), geos: [] };
    return buckets[key];
  };
  const geoFor = (key, makeMat, chunk) => {
    const b = bucket(key, makeMat);
    if (!b.geos[chunk]) b.geos[chunk] = new Geo();
    return b.geos[chunk];
  };
  const frameAt = (i) => track.at(i * step);
  const P = (c, d, dy = 0) => [c.x - c.tz * d, track.heightAt(c, d) + dy, c.z + c.tx * d];
  const PF = (c, d, y) => [c.x - c.tz * d, y, c.z + c.tx * d];

  const pal = env.colors || {};
  const forest = env.groundTex === 'forest-floor';
  const grassCol = hex(snapPal(pal.grass || (forest ? PAL.darkGreen : PAL.green))), grassDark = hex(snapPal(pal.grassDark || (forest ? PAL.olive : PAL.darkGreen)));
  const rockCol = hex(snapPal(pal.rock || PAL.darkGrey)), sideCol = hex(snapPal(pal.sidewalk || PAL.tan));
  const curbCol = hex(snapPal(pal.curb || PAL.white)), wallCol = hex(snapPal(pal.wall || (env.wallTex === 'rock' ? PAL.darkGrey : PAL.lightGrey)));
  const mat = (o) => worldMat(o);
  const paintMat = () => mat({ gloss: 0.5, vertGloss: true });
  const propGloss = env.noStartLine ? 0.34 : 0.52;
  // how far side terrain may reach before it lands on another stretch of this road (the bake only checks legs
  // more than 70 m away along the course, so the two legs of a tight hairpin could overlap): step outward from
  // the edge and stop short of the first point whose nearest road is elsewhere and within its width
  const safe = [new Float32Array(n).fill(-1), new Float32Array(n).fill(-1)];
  const safeReach = (i, side) => {
    const k = side > 0 ? 1 : 0;
    if (safe[k][i] >= 0) return safe[k][i];
    const c = frameAt(i), w = side > 0 ? c.wr : c.wl;
    let ok = 60;
    let prev = 0;
    for (const o of [1.5, 3, 5, 8, 12, 17, 24, 33, 45, 60]) {
      const p = track.point(i * step, side * (w + o)), L = track.locate(p.x, p.z);
      let ds = Math.abs(L.s - i * step); ds = Math.min(ds, track.length - ds);
      if (ds > 20) { const cc = track.at(L.s), ww = L.d >= 0 ? cc.wr : cc.wl; if (Math.abs(L.d) < ww + 3) { ok = prev; break; } }
      prev = o;
    }
    return (safe[k][i] = ok);
  };

  // verge dressing collected while the terrain is built (half as dense on Low)
  const dress = { shrub: [], flower: [], rock: [] }, dressEvery = (env.boards ?? 1) < 1 ? 4 : 2;
  for (let i = 0; i < n; i++) {
    const j = track.wrap(i + 1);
    if (!track.closed && j === i) break;
    const ch = Math.floor(i / CHUNK);
    const c0 = frameAt(i), c1 = j === 0 ? track.at(track.length - 1e-6) : frameAt(j);
    const s0 = i * step, s1 = s0 + step;
    // --- road: 4 lateral strips
    // S4-06: Goat Rock's park road is paved like Mountain Drive; its clay tiles stay within 14 m of a creek ford
    const sf = a.surf ? (a.surf[i] === 3 && track.id === 'goat-rock-gulpha' && !fords.some((z) => s0 > z.s0 - 14 && s0 < z.s1 + 14) ? 0 : a.surf[i]) : 0;
    const texName = SURF_TEX[sf] || 'asphalt', SF = SURF[texName];
    // metres per uv unit
    const uScale = sf === 1 ? 2.5 : 5;
    const road = geoFor('road:' + texName, () => mat({ pattern: SF.pattern, uvScale: uScale, tile: SF.tile, gloss: SF.gloss }), ch);
    const tint = SURF_TINT[sf] || [1, 1, 1], rc = hex(SF.col);
    const ds0 = [-c0.wl, -c0.wl / 2, 0, c0.wr / 2, c0.wr], ds1 = [-c1.wl, -c1.wl / 2, 0, c1.wr / 2, c1.wr];
    for (let k = 0; k < 4; k++) {
      const v = () => [rc[0] * tint[0], rc[1] * tint[1], rc[2] * tint[2]];
      const q0 = P(c0, ds0[k]), q1 = P(c0, ds0[k + 1]), q2 = P(c1, ds1[k + 1]), q3 = P(c1, ds1[k]);
      road.quad(q0, q1, q2, q3, null,
        [[ds0[k] / uScale, s0 / uScale], [ds0[k + 1] / uScale, s0 / uScale], [ds1[k + 1] / uScale, s1 / uScale], [ds1[k] / uScale, s1 / uScale]],
        [v(1), v(2), v(3), v(4)]);
      support.addQuad(q0, q1, q2, q3, 2);
    }
    // --- lane paint on asphalt: dashed centre, solid edges
    if (sf === 0 && c0.wl + c0.wr > 9) {
      const paint = geoFor('paint', paintMat, ch);
      paint.setGloss(0.5);
      if (Math.floor(s0 / 4) % 2 === 0) {
        const yel = hex(PAL.yellow);
        paint.quad(P(c0, -0.12, 0.02), P(c0, 0.12, 0.02), P(c1, 0.12, 0.02), P(c1, -0.12, 0.02), yel);
      }
      const wht = hex(PAL.white);
      paint.quad(P(c0, -c0.wl + 0.29, 0.02), P(c0, -c0.wl + 0.71, 0.02), P(c1, -c1.wl + 0.71, 0.02), P(c1, -c1.wl + 0.29, 0.02), wht);
      paint.quad(P(c0, c0.wr - 0.71, 0.02), P(c0, c0.wr - 0.29, 0.02), P(c1, c1.wr - 0.29, 0.02), P(c1, c1.wr - 0.71, 0.02), wht);
    }
    // Race-specific start/finish checkers are batched in fx.js setRace so cached terrain stays mode-agnostic.
    // --- verges, terrain, limits per side
    for (const side of [-1, 1]) {
      const w0 = side > 0 ? c0.wr : c0.wl, w1 = side > 0 ? c1.wr : c1.wl;
      const verge = side > 0 ? a.vr[i] : a.vl[i];
      const lim0 = side > 0 ? c0.limR : c0.limL, lim1 = side > 0 ? c1.limR : c1.limL;
      const limType = side > 0 ? a.tr[i] : a.tl[i];
      const ord = (A, B, C, D, col, uv, cols) => (side > 0 ? geo.quad(A, B, C, D, col, uv, cols) : geo.quad(B, A, D, C, col, uv && [uv[1], uv[0], uv[3], uv[2]], cols && [cols[1], cols[0], cols[3], cols[2]]));
      let geo;
      let edge0 = w0, edge1 = w1;
      if (verge === VERGE.CURB) {
        // curb face shares the per-chunk non-casting paint bucket (same flat vertex-coloured plastic) to save 4 street draws
        const yr0 = track.heightAt(c0, side * w0), yr1 = track.heightAt(c1, side * w1);
        geo = geoFor('paint', paintMat, ch);
        geo.setGloss(0.32);
        ord(PF(c0, side * w0, yr0), PF(c0, side * w0, yr0 + 0.16), PF(c1, side * w1, yr1 + 0.16), PF(c1, side * w1, yr1), curbCol);
        geo.setGloss(0.5);
        geo = geoFor('sidewalk', () => mat({ pattern: 'tiles', uvScale: 2.5, tile: 0.56, gloss: 0.2 }), ch);
        const sw = env.noStartLine && side < 0 ? Math.min(4.5, Math.max(1.2, lim0 - w0 + 0.65)) : 4.5;
        const sA = PF(c0, side * w0, yr0 + 0.16), sB = PF(c0, side * (w0 + sw), yr0 + 0.16), sC = PF(c1, side * (w1 + sw), yr1 + 0.16), sD = PF(c1, side * w1, yr1 + 0.16);
        ord(sA, sB, sC, sD, null,
          [[0, s0 / 2.5], [sw / 2.5, s0 / 2.5], [sw / 2.5, s1 / 2.5], [0, s1 / 2.5]], [sideCol, sideCol, sideCol, sideCol]);
        if (side > 0) support.addQuad(sA, sB, sC, sD, 0); else support.addQuad(sB, sA, sD, sC, 0);
        edge0 = w0 + sw; edge1 = w1 + sw;
      }
      // terrain from the edge out to 60 m along the cross-section offsets (omit inside the plaza's central jug basin)
      const offs = [0, ...track.xsOff];
      const baked = a.reachL ? Math.min(side > 0 ? a.reachR[i] : a.reachL[i], side > 0 ? a.reachR[j] : a.reachL[j]) : 60;
      const reach = env.noStartLine && side < 0 ? 0 : Math.min(baked, safeReach(i, side), safeReach(j, side));
      if (reach > 0.01) {
        geo = geoFor('terrain', () => mat({ pattern: 'studs', gloss: 0.18 }), ch);
        for (let m = 0; m < offs.length - 1; m++) {
          const oA = Math.max(offs[m], 0), oB = Math.min(offs[m + 1], Math.max(reach, (verge === VERGE.CURB ? 4.6 : 2)));
          if (oB <= oA + 0.01) break;
          if (w0 + oB <= edge0 + 0.01) continue;
          const dA0 = side * Math.max(w0 + oA, edge0), dB0 = side * (w0 + oB), dA1 = side * Math.max(w1 + oA, edge1), dB1 = side * (w1 + oB);
          const yA0 = verge === VERGE.CURB && Math.abs(dA0) <= edge0 + 0.01 ? track.heightAt(c0, side * w0) + 0.16 : track.heightAt(c0, dA0);
          const yA1 = verge === VERGE.CURB && Math.abs(dA1) <= edge1 + 0.01 ? track.heightAt(c1, side * w1) + 0.16 : track.heightAt(c1, dA1);
          const yB0 = track.heightAt(c0, dB0), yB1 = track.heightAt(c1, dB1);
          const steep = Math.abs(yB0 - yA0) / Math.max(1, Math.abs(dB0 - dA0));
          // verge dressing on gentle grass a few metres past the edge: shrubs, flower clusters and rocks
          if (m === 0 && steep < 0.35 && reach > 6 && i % (dressEvery) === 0) {
            for (let r = 0; r < 2; r++) {
              const hh = hash(i * 4 + r * 2 + (side > 0 ? 1 : 0), 31), d = side * (Math.max(w0, edge0) + 1.8 + r * 4 + hh * Math.min(reach - 6, 6)), kind = hh < 0.5 ? 'shrub' : hh < 0.82 ? 'flower' : 'rock';
              dress[kind].push({ x: c0.x - c0.tz * d, y: track.heightAt(c0, d), z: c0.z + c0.tx * d, sc: kind === 'flower' ? 1.2 : 1.0 + hash(i * 2 + r, 33) * 0.9, yaw: hash(i * 2 + r, 35) * Math.PI * 2 });
            }
          }
          // whole-plate colour patches (no per-vertex noise: toy plates are one colour)
          const base = steep > 0.7 ? rockCol : hash(Math.floor(i / 6), m) < 0.22 ? grassDark : grassCol;
          const cA = base, cB = base;
          const tA = PF(c0, dA0, yA0), tB = PF(c0, dB0, yB0), tC = PF(c1, dB1, yB1), tD = PF(c1, dA1, yA1);
          ord(tA, tB, tC, tD, null,
            [[dA0 / 8, s0 / 8], [dB0 / 8, s0 / 8], [dB1 / 8, s1 / 8], [dA1 / 8, s1 / 8]], [cA, cA, cB, cB]);
          if (side > 0) support.addQuad(tA, tB, tC, tD, 1); else support.addQuad(tB, tA, tD, tC, 1);
        }
      }
      if (track.isStreetRail(limType, verge) && !env.noWalls) {
        geo = geoFor('rail', () => mat({ gloss: 0.64 }), ch);
        const y0 = track.heightAt(c0, side * w0) + 0.16, y1 = track.heightAt(c1, side * w1) + 0.16, wht = hex(PAL.white);
        const in0 = side * lim0, in1 = side * lim1, out0 = side * (lim0 + 0.1), out1 = side * (lim1 + 0.1);
        for (const [ry, rh] of [[0.5, 0.1], [0.9, 0.11]]) {
          ord(PF(c1, in1, y1 + ry), PF(c0, in0, y0 + ry), PF(c0, in0, y0 + ry + rh), PF(c1, in1, y1 + ry + rh), wht);
          ord(PF(c0, in0, y0 + ry + rh), PF(c0, out0, y0 + ry + rh), PF(c1, out1, y1 + ry + rh), PF(c1, in1, y1 + ry + rh), wht);
          ord(PF(c0, out0, y0 + ry), PF(c1, out1, y1 + ry), PF(c1, out1, y1 + ry + rh), PF(c0, out0, y0 + ry + rh), wht);
        }
        if (i % 2 === 0) { const pc = PF(c0, side * (lim0 + 0.06), y0); geo.obox([pc[0], y0 + 0.5, pc[2]], [0.06, 0.52, 0.06], hex(PAL.blue), Math.atan2(c0.tx, c0.tz)); }
      } else if (limType === LIMIT.WALL && !env.noWalls) {
        geo = geoFor('wall', () => mat({ pattern: 'bricks', uvScale: 3, tile: 1.12, gloss: 0.24 }), ch);
        const h = env.wallH ?? (env.wallTex === 'rock' ? 3.2 : 0.9);
        const yb0 = track.heightAt(c0, side * lim0) - 0.3, yb1 = track.heightAt(c1, side * lim1) - 0.3;
        const inner0 = side * (lim0 + 0.15), inner1 = side * (lim1 + 0.15), outer0 = side * (lim0 + 0.6), outer1 = side * (lim1 + 0.6);
        ord(PF(c1, inner1, yb1), PF(c0, inner0, yb0), PF(c0, inner0, yb0 + h + 0.3), PF(c1, inner1, yb1 + h + 0.3), wallCol, [[s1 / 3, 0], [s0 / 3, 0], [s0 / 3, 0.4], [s1 / 3, 0.4]]);
        ord(PF(c0, inner0, yb0 + h + 0.3), PF(c0, outer0, yb0 + h + 0.3), PF(c1, outer1, yb1 + h + 0.3), PF(c1, inner1, yb1 + h + 0.3), mul(wallCol, 1.08), [[0, 0], [0.2, 0], [0.2, 0.2], [0, 0.2]]);
      } else if (limType === LIMIT.RAIL) {
        geo = geoFor('rail', () => mat({ gloss: 0.64 }), ch);
        const y0 = track.heightAt(c0, side * lim0), y1 = track.heightAt(c1, side * lim1);
        const steel = hex(PAL.lightGrey);
        ord(PF(c1, side * (lim1 + 0.2), y1 + 0.5), PF(c0, side * (lim0 + 0.2), y0 + 0.5), PF(c0, side * (lim0 + 0.2), y0 + 0.85), PF(c1, side * (lim1 + 0.2), y1 + 0.85), steel);
        if (i % 2 === 0) {
          const pc = P(c0, side * (lim0 + 0.3));
          geo.box([pc[0] - 0.08, y0 - 0.2, pc[2] - 0.08], [pc[0] + 0.08, y0 + 0.8, pc[2] + 0.08], hex(PAL.reddishBrown));
        }
      }
    }
  }
  // --- buildings
  const NEON = ['#FF4FA3', '#4FE3FF', '#FFE14F', '#7CFF6B', '#FF8A3D'].map(hex);
  for (const b of track.json.buildings || []) {
    const ch = Math.floor(nearestSample(track, b.fp[0][0], b.fp[0][1]) / CHUNK);
    const deckY = buildBlock(geoFor, ch, b, mat, env.kit, track);
    if (env.neon && b.style !== 'bathhouse') {
      // a glowing band across the front at shop-sign height (generic colour strips; no lettering or logos)
      const geo = geoFor('neon', () => worldMat({ emissive: true, chase: true }), ch);
      const fi = b.front ?? 0, A = b.fp[fi], B = b.fp[(fi + 1) % b.fp.length];
      const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
      if (len > 4) {
        const nx = -(B[1] - A[1]) / len * 0.08, nz = (B[0] - A[0]) / len * 0.08, y = Math.min(b.base + b.h - 0.6, deckY + 4.2), col = NEON[Math.floor(hash(Math.round(A[0] * 5 + A[1]), 4) * NEON.length)];
        const lo = mul(col, 0.62), hi = mul(col, 0.92);
        geo.quad([A[0] + nx, y, A[1] + nz], [B[0] + nx, y, B[1] + nz], [B[0] + nx, y + 0.45, B[1] + nz], [A[0] + nx, y + 0.45, A[1] + nz], null, null, [lo, lo, hi, hi]);
      }
    }
  }
  // --- props merged into chunks; billboards collected for instancing
  const boards = {}, night = env.time === 'dusk' || env.time === 'sunset', pools = [];
  let ringYMid = 0;
  if (env.noStartLine) {
    let yLo = Infinity, yHi = -Infinity;
    for (let i = 0; i < n; i++) { if (a.y[i] < yLo) yLo = a.y[i]; if (a.y[i] > yHi) yHi = a.y[i]; }
    ringYMid = (yLo + yHi) * 0.5;
  }
  for (const p of track.json.props || []) {
    const kind = PROP_KIND[p.type] || 'mesh';
    const sp = track.locate(p.x, p.z, p.s);
    const sf = track.surface(p.x, p.z, sp.s);
    let px = p.x, pz = p.z, legBot = null;
    if (p.type === 'lamp' && track.isStreetRail(sf.limType, sf.verge)) {
      const minD = sf.lim + 0.35;
      if (sf.ad < minD) {
        const q = track.point(sf.s, (Math.sign(sf.d) || 1) * minD);
        px = q.x; pz = q.z;
      }
    }
    if (p.type === 'bench' && track.isStreetRail(sf.limType, sf.verge)) {
      const minD = sf.lim + 1.05 * (p.sc || 1);
      if (sf.ad < minD) {
        const q = track.point(sf.s, (Math.sign(sf.d) || 1) * minD);
        px = q.x; pz = q.z;
      }
    }
    let py = p.type === 'jug' && env.noStartLine ? ringYMid + 0.16 : supportAt(px, pz, sp.s);
    if (p.type === 'bench') { const bf = benchFit(track, px, pz, p.yaw, p.sc || 1, sp.s, supportAt); py = bf.py; legBot = bf.legBot; }
    if (kind === 'board') {
      // Low tier thins the billboards
      if ((env.boards ?? 1) < 1 && hash(Math.round(px * 7 + pz * 3), 9) > env.boards) continue;
      (boards[p.type] ||= []).push({ x: px, y: py, z: pz, sc: p.sc || 1, yaw: p.yaw });
    } else {
      const ch = Math.floor(sp.s / step / CHUNK);
      const glow = night && p.type === 'lamp' ? geoFor('glow', () => worldMat({ emissive: true, shadows: false }), ch)
        : p.type === 'jug' ? {
          water: geoFor('ford', () => worldMat({ pattern: 'tiles', uvScale: 1, tile: 0.56, gloss: 0.95, transparent: true, alpha: 0.9, depthWrite: false, water: true }), ch),
          glaze: geoFor('glaze', () => mat({ gloss: 0.96, nearFade: true }), ch),
        } : legBot ? { legBot } : null;
      buildProp(staticPropType(p.type), geoFor('props', () => mat({ gloss: propGloss, nearFade: true }), ch), [px, py, pz], p.yaw, p.sc || 1, glow);
      if (night && p.type === 'lamp') pools.push([px, py + 4.5 * (p.sc || 1), pz]);
    }
  }
  // creek fords (the sim's refill zones): a shallow sheet of clear blue tiles across the road and FORD_MARGIN past each
  // edge, with studded grey stepping stones along both banks (shared lateral bounds via track.zoneLateral)
  for (const zn of (track.zones || []).filter((z) => z.type === 'ford')) {
    for (const [span0, span1] of track.zoneSpans(zn)) {
      const ch = Math.min(nChunks - 1, Math.floor(span0 / step / CHUNK));
      const water = geoFor('ford', () => worldMat({ pattern: 'tiles', uvScale: 1, tile: 0.56, gloss: 0.95, transparent: true, alpha: 0.95, depthWrite: false, water: true }), ch);
      const rocks = geoFor('rocks', () => mat({ pattern: 'studs', gloss: 0.2 }), ch), blue = hex('#1E86C8'), grey = hex(PAL.darkGrey);
      for (let s0 = span0; s0 < span1 - 0.01; s0 += 1) {
        const s1 = Math.min(span1, s0 + 1), c0 = track.at(s0), c1 = track.at(s1), n = 6;
        const [L0, R0] = track.zoneLateral(zn, s0), [L1, R1] = track.zoneLateral(zn, s1);
        for (let k = 0; k < n; k++) {
          const a0 = L0 + ((R0 - L0) * k) / n, b0 = L0 + ((R0 - L0) * (k + 1)) / n, a1 = L1 + ((R1 - L1) * k) / n, b1 = L1 + ((R1 - L1) * (k + 1)) / n;
          water.quad(P(c0, a0, 0.08), P(c0, b0, 0.08), P(c1, b1, 0.08), P(c1, a1, 0.08), blue, [[a0, s0], [b0, s0], [b1, s1], [a1, s1]]);
        }
        const edge = geoFor('paint', paintMat, ch), wht = hex(PAL.white);
        edge.setGloss(0.82);
        for (const [d0, d1, e0, e1] of [[-c0.wl, -c0.wl + 0.3, -c1.wl, -c1.wl + 0.3], [c0.wr - 0.3, c0.wr, c1.wr - 0.3, c1.wr]]) edge.quad(P(c0, d0, 0.11), P(c0, d1, 0.11), P(c1, e1, 0.11), P(c1, e0, 0.11), wht);
        edge.setGloss(0.5);
      }
      for (let s0 = span0 - 2; s0 <= span1 + 2; s0 += 2.2) for (const side of [-1, 1]) {
        const c = track.at(s0), d = side * ((side > 0 ? c.wr : c.wl) + 2.2 + hash(Math.round(s0 * 10), side + 3) * 1.2);
        const h = 0.25 + hash(Math.round(s0 * 10), side + 7) * 0.35, w = 0.35 + hash(Math.round(s0 * 10), side + 9) * 0.35, q = P(c, d, 0);
        rocks.obox([q[0], q[1] + h - 0.1, q[2]], [w, h, w * 0.8], grey, hash(Math.round(s0 * 10), side + 11) * Math.PI);
      }
    }
  }
  // arena fountain approaches (Hill Wheatley Plaza): wet blue tiled paving, pale scalloped entry/exit sills and
  // inner-curb stone spouts aligned exactly to the baked refill zones so both directions read clearly vs dry paving
  if (env.noStartLine) {
    const aqua = hex('#2494D4'), foam = hex('#E9FBFF'), rim = hex('#71DDF0');
    for (const zn of (track.zones || []).filter((z) => z.type === 'refill' && !z.full && z.d0 != null && z.d1 != null)) {
      for (const [span0, span1] of track.zoneSpans(zn)) {
        const ch = Math.min(nChunks - 1, Math.floor(span0 / step / CHUNK));
        const water = geoFor('ford', () => worldMat({ pattern: 'tiles', uvScale: 1, tile: 0.56, gloss: 0.95, transparent: true, alpha: 0.9, depthWrite: false, water: true }), ch);
        const paint = geoFor('paint', paintMat, ch);
        const propG = geoFor('props', () => mat({ gloss: propGloss, nearFade: true }), ch);
        const [dL, dR] = track.zoneLateral(zn, span0);
        paint.setGloss(0.84);
        for (let s0 = span0; s0 < span1 - 0.01; s0 += 1.25) {
          const s1 = Math.min(span1, s0 + 1.25), c0 = track.at(s0), c1 = track.at(s1);
          const l0 = Math.max(dL, -c0.wl), l1 = Math.max(dL, -c1.wl);
          water.quad(P(c0, l0, 0.045), P(c0, dR, 0.045), P(c1, dR, 0.045), P(c1, l1, 0.045), aqua, [[l0, s0], [dR, s0], [dR, s1], [l1, s1]]);
          // scalloped outer lip tiles marking the exact d1 boundary
          const lipCol = Math.floor((s0 - span0) / 1.25) % 2 === 0 ? foam : rim;
          paint.quad(P(c0, dR - 0.32, 0.06), P(c0, dR, 0.06), P(c1, dR, 0.06), P(c1, dR - 0.32, 0.06), lipCol);
        }
        // bright scalloped entry/exit sill bands at both ends (readable from CW and CCW directions)
        for (const endS of [span0, Math.max(span0, span1 - 0.7)]) {
          const c0 = track.at(endS), c1 = track.at(endS + 0.7), l0 = Math.max(dL, -c0.wl), l1 = Math.max(dL, -c1.wl), segs = 4;
          for (let k = 0; k < segs; k++) {
            const a0 = l0 + ((dR - l0) * k) / segs, b0 = l0 + ((dR - l0) * (k + 1)) / segs;
            const a1 = l1 + ((dR - l1) * k) / segs, b1 = l1 + ((dR - l1) * (k + 1)) / segs;
            paint.quad(P(c0, a0, 0.065), P(c0, b0, 0.065), P(c1, b1, 0.065), P(c1, a1, 0.065), k % 2 === 0 ? foam : rim);
          }
        }
        paint.setGloss(0.5);
        // three brick fountain spouts along the inner wall of each marked approach
        for (const spS of [span0 + 2.2, (span0 + span1) / 2, span1 - 2.2]) {
          const c = track.at(spS), dSp = -(c.wl + 0.55), q = P(c, dSp, 0);
          buildProp('spout', propG, q, Math.atan2(c.tx, c.tz), 1);
        }
      }
    }
  } else {
    // ordinary circuit refills (all 11 public circuit zones): shallow wet tile strip (high gloss via VERT_GLOSS),
    // pale scalloped cutoff & end sills, and paired filled-pail markers inside existing paint and props batches
    const wetA = hex('#2478A8'), wetB = hex('#2E8FC4'), foam = hex('#E9FBFF'), aqua = hex('#4FA9D8');
    for (const rf of circuitRefills(track)) {
      const { zn, signed, side, spans, entryS, exitS } = rf;
      const clampX = (c, d0, d1) => [Math.max(d0, -c.wl + 0.73), Math.min(d1, c.wr - 0.73)];
      for (const [span0, span1] of spans) {
        for (let s0 = span0; s0 < span1 - 0.01; s0 += 2) {
          const s1 = Math.min(span1, s0 + 2), ch = Math.min(nChunks - 1, Math.floor(s0 / step / CHUNK));
          const paint = geoFor('paint', paintMat, ch);
          const c0 = track.at(s0), c1 = track.at(s1), alt = Math.floor(s0 / 2) % 2 === 0;
          const onCheck = s0 < 2.2 && s1 > 0;
          if (signed) {
            const [l0, r0] = clampX(c0, zn.d0, zn.d1), [l1, r1] = clampX(c1, zn.d0, zn.d1);
            if (r0 > l0 + 0.2 && r1 > l1 + 0.2) {
              paint.setGloss(0.86);
              paint.quad(P(c0, l0, 0.026), P(c0, r0, 0.026), P(c1, r1, 0.026), P(c1, l1, 0.026), alt ? wetA : wetB);
              if (!onCheck) {
                paint.setGloss(0.76);
                const a0 = side < 0 ? r0 - 0.36 : l0, b0 = side < 0 ? r0 : l0 + 0.36;
                const a1 = side < 0 ? r1 - 0.36 : l1, b1 = side < 0 ? r1 : l1 + 0.36;
                paint.quad(P(c0, a0, 0.032), P(c0, b0, 0.032), P(c1, b1, 0.032), P(c1, a1, 0.032), alt ? foam : aqua);
              }
              paint.setGloss(0.5);
            }
          } else {
            paint.setGloss(0.86);
            for (const [a0, b0, a1, b1] of [[-c0.wl + 0.73, -0.26, -c1.wl + 0.73, -0.26], [0.26, c0.wr - 0.73, 0.26, c1.wr - 0.73]]) {
              paint.quad(P(c0, a0, 0.026), P(c0, b0, 0.026), P(c1, b1, 0.026), P(c1, a1, 0.026), alt ? wetA : wetB);
            }
            if (!onCheck) {
              paint.setGloss(0.76);
              for (const [a0, b0, a1, b1] of [[-c0.wl + 0.73, -c0.wl + 1.11, -c1.wl + 0.73, -c1.wl + 1.11], [c0.wr - 1.11, c0.wr - 0.73, c1.wr - 1.11, c1.wr - 0.73]]) {
                paint.quad(P(c0, a0, 0.032), P(c0, b0, 0.032), P(c1, b1, 0.032), P(c1, a1, 0.032), alt ? foam : aqua);
              }
            }
            paint.setGloss(0.5);
          }
        }
      }
      // stepped pale scalloped entry & exit lips and filled-pail markers (paired on both sides for full-width runoff)
      for (const [endS, markS] of [[entryS, entryS], [track.wrapS(exitS - 1.2), exitS]]) {
        const ch = Math.min(nChunks - 1, Math.floor(endS / step / CHUNK));
        const paint = geoFor('paint', paintMat, ch);
        paint.setGloss(0.76);
        const propG = geoFor('props', () => mat({ gloss: propGloss, nearFade: true }), ch);
        const c0 = track.at(endS), c1 = track.at(track.wrapS(endS + 1.2));
        const bands = signed ? [clampX(c0, zn.d0, zn.d1).concat(clampX(c1, zn.d0, zn.d1))]
          : [[-c0.wl + 0.73, -0.26, -c1.wl + 0.73, -0.26], [0.26, c0.wr - 0.73, 0.26, c1.wr - 0.73]];
        for (const [l0, r0, l1, r1] of bands) {
          const segs = 4;
          for (let k = 0; k < segs; k++) {
            const a0 = l0 + ((r0 - l0) * k) / segs, b0 = l0 + ((r0 - l0) * (k + 1)) / segs;
            const a1 = l1 + ((r1 - l1) * k) / segs, b1 = l1 + ((r1 - l1) * (k + 1)) / segs;
            paint.quad(P(c0, a0, 0.034), P(c0, b0, 0.034), P(c1, b1, 0.034), P(c1, a1, 0.034), k % 2 === 0 ? foam : aqua);
          }
        }
        paint.setGloss(0.5);
        const cm = track.at(markS), yaw = Math.atan2(cm.tx, cm.tz);
        for (const sd of signed ? [side] : [-1, 1]) {
          const w = sd > 0 ? cm.wr : cm.wl, lim = sd > 0 ? cm.limR : cm.limL;
          const onR = track.isStreetRail(sd > 0 ? a.tr[cm.i] : a.tl[cm.i], sd > 0 ? a.vr[cm.i] : a.vl[cm.i]);
          const dP = sd * (onR ? lim + 0.4 : w + 0.95);
          const xP = cm.x - cm.tz * dP, zP = cm.z + cm.tx * dP;
          buildProp('pailMark', propG, [xP, supportAt(xP, zP, markS), zP], yaw, 1);
        }
      }
    }
    // empirically calibrated outer-rail directional chevrons on severe bends (existing props batch, zero extra city draws)
    for (const cv of bendChevrons(track)) {
      const ch = Math.min(nChunks - 1, Math.floor(cv.s / step / CHUNK));
      buildProp('chevron', geoFor('props', () => mat({ gloss: propGloss, nearFade: true }), ch), [cv.x, supportAt(cv.x, cv.z, cv.s), cv.z], cv.yaw, 1, { dir: cv.dir });
    }
  }
  // upload
  let tris = 0, draws = 0;
  for (const [key, b] of Object.entries(buckets)) {
    tagOwner(b.mat, OWNERS.SCENE);
    const litByLamp = pools.length > 0 && /^(road:|paint|sidewalk)/.test(key);
    const lampGain = key === 'paint' ? 0.72 : key === 'sidewalk' ? 1.0 : 0.85;
    const lampCap = key === 'paint' ? 0.62 : key === 'sidewalk' ? 0.94 : 0.78;
    if (litByLamp) b.mat.defines.LAMP_LIGHT = '';
    b.geos.forEach((g, ci) => {
      if (!g || !g.count) return;
      if (/^(road:|terrain|sidewalk)/.test(key)) g.smooth();
      const geo = tagOwner(g.build(THREE, { gloss: key === 'paint' }), OWNERS.SCENE);
      if (litByLamp) bakeLamps(THREE, geo, pools, lampGain, lampCap);
      const mesh = new THREE.Mesh(geo, b.mat);
      mesh.name = `${key}#${ci}`;
      mesh.userData.caster = /^(bldg|kitwall|facade:|props|glaze|wall|rail|rocks)/.test(key);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      tris += g.count / 3; draws++;
    });
  }
  // trees and crowds: brick-built and instanced (the painted billboards remain only for kinds without a model)
  const flora = buildBrickFlora(THREE, boards, track, { fansPerBoard: env.boards < 1 ? 4 : 6, supportAt, shadowCrowd: !!env.shadowCrowd }).concat(buildGroundDressing(THREE, dress));
  flora.forEach((m) => { tagOwner(m.mesh.geometry, OWNERS.SCENE); tagOwner(m.mesh.material, OWNERS.SCENE); group.add(m.mesh); tris += m.tris; draws++; });
  const rest = Object.fromEntries(Object.entries(boards).filter(([k]) => !['oak', 'magnolia', 'pine', 'crowd'].includes(k)));
  const bb = buildBillboards(THREE, rest);
  bb.forEach((m) => { tagOwner(m.mesh.geometry, OWNERS.SCENE); tagOwner(m.mesh.material, OWNERS.SCENE); group.add(m.mesh); tris += m.count * 2; draws++; });
  group.userData = { tris, draws, chunks: nChunks, supportAt };
  return group;
}

// Bake cosine-weighted inverse-square lamp light into actual paving vertices (1 byte/vert),
// so dusk lamp light follows road slope/grade, multiplies surface pigment/stripes and fogs cleanly.
// Separate gain/cap bounds keep paint from clipping while leaving asphalt pools warm and contact shadows crisp.
export function bakeLamps(THREE, geometry, lamps, gain = 1, cap = 1) {
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const { center, radius } = geometry.boundingSphere;
  const near = lamps.filter(([x, y, z]) => Math.hypot(x - center.x, y - center.y, z - center.z) < radius + 14);
  const p = geometry.attributes.position.array, n = geometry.attributes.normal.array;
  const level = new Uint8Array(p.length / 3);
  for (let i = 0; i < p.length; i += 3) {
    let sum = 0;
    for (let j = 0; j < near.length; j++) {
      const l = near[j], x = l[0] - p[i], y = l[1] - p[i + 1], z = l[2] - p[i + 2];
      const d2 = x * x + y * y + z * z;
      if (d2 >= 196) continue;
      const facing = Math.max(0, x * n[i] + y * n[i + 1] + z * n[i + 2]);
      sum += (20 / Math.max(12, d2) - 20 / 196) * facing / Math.sqrt(Math.max(1, d2));
    }
    level[i / 3] = Math.round(255 * Math.min(cap, sum * gain));
  }
  geometry.setAttribute('aLamp', new THREE.BufferAttribute(level, 1, true));
}

function nearestSample(track, x, z) { return Math.floor(track.locate(x, z).s / track.step); }

export function benchFit(track, x, z, yaw, sc = 1, hintS, supportAt = null) {
  const hAt = supportAt
    ? (qx, qz) => supportAt(qx, qz, hintS)
    : (qx, qz) => {
      const sf = track.surface(qx, qz, hintS);
      return sf.verge === VERGE.CURB && sf.ad <= sf.w + 4.7
        ? track.heightAt(sf.c, (Math.sign(sf.d) || 1) * sf.w) + 0.16
        : sf.h;
    };
  const cy = Math.cos(yaw), sy = Math.sin(yaw), baseH = hAt(x, z);
  const endH = [-0.72, 0.72].map((sx) => {
    let lo = Infinity, hi = -Infinity;
    for (const lz of [-0.22, 0.22]) {
      const h = hAt(x + (sx * cy + lz * sy) * sc, z + (-sx * sy + lz * cy) * sc);
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    return [lo, hi];
  });
  const py = Math.max(baseH, Math.max(endH[0][1], endH[1][1]) - 0.2 * sc);
  return { py, legBot: endH.map(([lo]) => Math.min(-0.1, (lo - py) / sc - 0.08)), endH };
}

// Building: extruded footprint polygon (any number of corners, wound so each edge's right side is outside);
// the front edge (b.front) takes the facade texture. Roof: flat (ear-clipped) with a parapet colour, or a
// shallow hip on four-cornered bathhouses. With `kit` (Medium and High), commercial blocks are built instead of
// painted: brick walls, framed windows and striped shop awnings (buildFacadeKit).
export const SHOP_RHYTHM = { shopH: 4.2, upperH: 3.6, doorH: 2.1, handleH: 0.96, deckOff: 0.65 };
export function shopDeckY(track, b) {
  const y0 = b.base, y1 = y0 + b.h, fi = b.front ?? 0, fp = b.fp;
  if (!track || !fp || fp.length < 2) return y0;
  const A = fp[fi], B = fp[(fi + 1) % fp.length];
  const sf = track.surface((A[0] + B[0]) / 2, (A[1] + B[1]) / 2);
  const swY = sf.verge === VERGE.CURB ? track.heightAt(sf.c, (Math.sign(sf.d) || 1) * sf.w) + 0.16 : sf.h;
  return Math.max(y0, Math.min(Math.max(y0, y1 - 3.6), swY));
}
export function shopLayout(deckY, y1, len, baseY = deckY) {
  const shopTop = Math.min(y1 - 0.5, deckY + 4.2), storeys = [], bands = [];
  for (let y = shopTop; y + 3 <= y1 - 0.6; y += 3.6) storeys.push(y);
  for (let y = shopTop; y < y1 - 1; y += 3.6) bands.push(y);
  const nb = len >= 3 ? Math.max(1, Math.floor((len - 1) / 3.2)) : 0;
  const doorY1 = Math.min(shopTop - 0.45, deckY + SHOP_RHYTHM.doorH);
  return { deckY, baseY, shopTop, storeys, bands, nb, bw: nb ? len / nb : 0, doorBay: nb ? Math.floor(nb / 2) : -1, doorY0: deckY, doorY1, handleY: deckY + SHOP_RHYTHM.handleH };
}
function addShopDoor(g, P, yaw, t, bw, lay, doorC, trimC, glass, shopC, brassC) {
  const { deckY, baseY, doorY0, doorY1, handleY } = lay;
  const dw = Math.min(1.4, bw * 0.46), dh = doorY1 - doorY0, o = glass ? 0.03 : 0.04, j = glass ? 0.07 : 0.06;
  const sillWorn = mul(trimC, 0.72), sillTop = doorY0 + 0.08, sillH = Math.max(0.08, sillTop - baseY);
  // Grounded recessed threshold & apron reaching baseY with restrained sill wear at deck height
  g.obox(P(t, baseY + sillH / 2, 0.06), [dw / 2 + 0.14, sillH / 2, 0.06], sillWorn, yaw, { noBottom: true });
  g.quad(P(t - dw / 2, doorY0 + 0.04, o), P(t + dw / 2, doorY0 + 0.04, o), P(t + dw / 2, doorY1, o), P(t - dw / 2, doorY1, o), doorC);
  g.obox(P(t, doorY1 + 0.08, 0.09), [dw / 2 + 0.14, 0.08, 0.09], trimC, yaw, { noBottom: true });
  for (const s of [-1, 1]) g.obox(P(t + s * (dw / 2 + 0.06), doorY0 + dh / 2, j), [0.06, dh / 2, j], mul(trimC, 0.88), yaw, { noBottom: true });
  g.obox(P(t + dw * 0.28, handleY, 0.065), [0.03, 0.09, 0.03], brassC, yaw);
  if (glass) glass.edgeQuad(P(t - dw * 0.34, doorY0 + dh * 0.5, 0.045), P(t + dw * 0.34, doorY0 + dh * 0.5, 0.045), P(t + dw * 0.34, doorY1 - 0.14, 0.045), P(t - dw * 0.34, doorY1 - 0.14, 0.045), shopC);
}

function buildBlock(geoFor, ch, b, mat, kit, track) {
  const style = b.style || 'store', facadeTex = facadeFor(b, style), isStore = style !== 'bathhouse' && facadeTex.startsWith('store');
  const deckY = isStore ? shopDeckY(track, b) : b.base;
  if (kit && isStore) return buildFacadeKit(geoFor, ch, b, mat, deckY);
  const front = geoFor('facade:' + facadeTex, () => mat({ map: tex(facadeTex), pattern: 'bricks', uvScale: 5, tile: 1.12, patAmt: 0.55, gloss: 0.24 }), ch);
  const plain = geoFor('bldg', () => mat({ pattern: 'studs', gloss: 0.24, roof: true }), ch);
  const fp = b.fp, y0 = b.base, y1 = b.base + b.h, n = fp.length, hsh = hash(Math.round(fp[0][0] * 7 + fp[0][1] * 13), 1);
  const painted = facadeTex !== 'storefront' && facadeTex !== 'fordyce-bay' || style === 'bathhouse';
  const wallC = hex(style === 'bathhouse' ? PAL.tan : hsh < 0.5 ? PAL.nougat : PAL.tan);
  const roofC = style === 'bathhouse' ? hex(PAL.reddishBrown) : hex(hsh < 0.5 ? PAL.darkGrey : PAL.lightGrey);
  const doorC = hex('#3A261A'), brassC = hex('#C9A24A'), fi = b.front ?? 0, isShop = style !== 'bathhouse';
  for (let e = 0; e < n; e++) {
    const A = fp[e], B = fp[(e + 1) % n], len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const base = painted ? [1, 1, 1] : mix([1, 1, 1], wallC, 0.35);
    const wc = e === fi && len > 3 ? base : mul(base, 0.78), foot = mul(wc, 0.62);
    if (isStore) {
      // Align Low vertical UVs to the shared 4.2 m ground shop + 3.6 m upper storey schedule (no repeated upper shop entrances)
      const shopTop = Math.min(y1 - 0.5, deckY + SHOP_RHYTHM.shopH), u1 = len / 5;
      if (deckY > y0 + 0.02) front.quad([A[0], y0, A[1]], [B[0], y0, B[1]], [B[0], deckY, B[1]], [A[0], deckY, A[1]], null, [[0, 0], [u1, 0], [u1, 0.04], [0, 0.04]], [foot, foot, wc, wc]);
      const ym = Math.min(shopTop, deckY + 1.0), vShopTop = e === fi ? 0.52 : 0.92, vShopBot = e === fi ? 0.0 : 0.54;
      const vm = vShopBot + (vShopTop - vShopBot) * ((ym - deckY) / Math.max(0.01, shopTop - deckY));
      front.quad([A[0], deckY, A[1]], [B[0], deckY, B[1]], [B[0], ym, B[1]], [A[0], ym, A[1]], null, [[0, vShopBot], [u1, vShopBot], [u1, vm], [0, vm]], [mul(wc, 0.8), mul(wc, 0.8), wc, wc]);
      if (shopTop > ym) front.quad([A[0], ym, A[1]], [B[0], ym, B[1]], [B[0], shopTop, B[1]], [A[0], shopTop, A[1]], wc, [[0, vm], [u1, vm], [u1, vShopTop], [0, vShopTop]]);
      for (let ys = shopTop; ys < y1 - 0.02; ys += SHOP_RHYTHM.upperH) {
        const yt = Math.min(y1, ys + SHOP_RHYTHM.upperH), v1 = 0.54 + 0.39 * ((yt - ys) / SHOP_RHYTHM.upperH);
        front.quad([A[0], ys, A[1]], [B[0], ys, B[1]], [B[0], yt, B[1]], [A[0], yt, A[1]], wc, [[0, 0.54], [u1, 0.54], [u1, v1], [0, v1]]);
      }
    } else {
      const ym = Math.min(y1, y0 + 1.2), vm = (ym - y0) / 5;
      front.quad([A[0], y0, A[1]], [B[0], y0, B[1]], [B[0], ym, B[1]], [A[0], ym, A[1]], null, [[0, 0], [len / 5, 0], [len / 5, vm], [0, vm]], [foot, foot, wc, wc]);
      if (y1 > ym) front.quad([A[0], ym, A[1]], [B[0], ym, B[1]], [B[0], y1, B[1]], [A[0], y1, A[1]], wc, [[0, vm], [len / 5, vm], [len / 5, b.h / 5], [0, b.h / 5]]);
    }
  }
  const trimC = hex(style === 'bathhouse' ? PAL.white : hsh < 0.5 ? PAL.tan : PAL.lightGrey);
  for (let e = 0; e < n; e++) {
    const A = fp[e], B = fp[(e + 1) % n], len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (len < 3) continue;
    const dx = (B[0] - A[0]) / len, dz = (B[1] - A[1]) / len, nx = -dz, nz = dx, yaw = Math.atan2(-dz, dx);
    const P = (t, y, o) => [A[0] + dx * t + nx * o, y, A[1] + dz * t + nz * o];
    const band = (y, hh, p) => plain.obox([(A[0] + B[0]) / 2 + nx * p / 2, y, (A[1] + B[1]) / 2 + nz * p / 2], [len / 2 + p / 2, hh, p / 2], trimC, yaw, { noBottom: true });
    band(y1 - 0.22, 0.22, 0.42);
    if (isShop) {
      const lay = shopLayout(deckY, y1, len, y0);
      for (const y of lay.bands) band(y, 0.08, 0.16);
      if (e === fi && lay.doorBay >= 0 && lay.shopTop - deckY >= 3) addShopDoor(plain, P, yaw, (lay.doorBay + 0.5) * lay.bw, lay.bw, lay, doorC, trimC, null, null, brassC);
    } else for (let y = y0 + 5; y < y1 - 1.5; y += 5) band(y, 0.08, 0.16);
    plain.obox([A[0] + nx * 0.07 + dx * 0.3, (y0 + y1) / 2, A[1] + nz * 0.07 + dz * 0.3], [0.3, (y1 - y0) / 2, 0.07], trimC, yaw, { noBottom: true });
  }
  if (style === 'bathhouse' && n === 4) {
    const cx = fp.reduce((s, p) => s + p[0], 0) / 4, cz = fp.reduce((s, p) => s + p[1], 0) / 4;
    const peak = [cx, y1 + Math.min(4, b.h * 0.3), cz];
    for (let e = 0; e < 4; e++) { const A = fp[e], B = fp[(e + 1) % 4]; plain.tri([A[0], y1, A[1]], [B[0], y1, B[1]], peak, roofC); }
    return deckY;
  }
  for (const [i, j, k] of earClip(fp)) plain.tri([fp[i][0], y1, fp[i][1]], [fp[k][0], y1, fp[k][1]], [fp[j][0], y1, fp[j][1]], roofC);
  return deckY;
}

// A commercial block built from parts instead of a painted front: running-bond brick walls in one of five brick
// colours, a shop storey (4.2 m) of wide shop windows plus one grounded recessed front entrance under striped slope
// awnings, and upper storeys (3.6 m) of framed windows. Every window is dark glass set back behind a projecting sill,
// lintel and jambs, so it reads recessed and throws a little shadow; the trim and glass skip the sun-shadow pass
// (walls, cornice and string courses cast).
const KIT_WALLS = ['#A3523A', '#82422A', '#B86B4B', '#D09168', '#E4CD9E'], KIT_AWN = ['#C91A09', '#237841', '#0055BF', '#FE8A18', '#81007B'];
function buildFacadeKit(geoFor, ch, b, mat, deckY = b.base) {
  const wall = geoFor('kitwall', () => mat({ pattern: 'bricks', uvScale: 1, tile: 1.12, patAmt: 0.85, gloss: 0.24 }), ch);
  const trim = geoFor('kittrim', () => mat({ pattern: 'studs', gloss: 0.36 }), ch);
  const glass = geoFor('kitglass', () => mat({ gloss: 0.94, glass: true }), ch);
  const plain = geoFor('bldg', () => mat({ pattern: 'studs', gloss: 0.24, roof: true }), ch);
  const fp = b.fp, y0 = b.base, y1 = b.base + b.h, n = fp.length, hsh = hash(Math.round(fp[0][0] * 7 + fp[0][1] * 13), 1);
  const wc = hex(KIT_WALLS[Math.floor(hsh * KIT_WALLS.length)]), trimC = hex(hsh < 0.5 ? PAL.tan : PAL.white), sillC = mul(trimC, 0.84);
  const awn = hex(KIT_AWN[Math.floor(hash(Math.round(fp[0][0] * 3), 5) * KIT_AWN.length)]), white = hex(PAL.white), under = mul(awn, 0.55);
  const glassC = hex('#22364A'), shopC = hex('#2E4A5E'), doorC = hex('#3A261A'), brassC = hex('#C9A24A'), roofC = hex(hsh < 0.5 ? PAL.darkGrey : PAL.lightGrey);
  const fi = b.front ?? 0;
  for (let e = 0; e < n; e++) {
    const A = fp[e], B = fp[(e + 1) % n], len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (len < 0.01) continue;
    const dx = (B[0] - A[0]) / len, dz = (B[1] - A[1]) / len, nx = -dz, nz = dx, yaw = Math.atan2(-dz, dx);
    const P = (t, y, o) => [A[0] + dx * t + nx * o, y, A[1] + dz * t + nz * o];
    const box = (t, y, o, hx, hy, hz, col, g = trim, opts) => g.obox(P(t, y, o), [hx, hy, hz], col, yaw, opts);
    // wall, darker over its foot; u in metres along the wall for the brick bond
    const side = e === fi ? wc : mul(wc, 0.86), foot = mul(side, 0.62), ym = Math.min(y1, deckY + 1.0);
    wall.quad(P(0, y0, 0), P(len, y0, 0), P(len, ym, 0), P(0, ym, 0), null, [[0, 0], [len, 0], [len, 1], [0, 1]], [foot, foot, side, side]);
    if (y1 > ym) wall.quad(P(0, ym, 0), P(len, ym, 0), P(len, y1, 0), P(0, y1, 0), side, [[0, 0], [len, 0], [len, 1], [0, 1]]);
    if (len < 3) continue;
    const lay = shopLayout(deckY, y1, len, y0), { shopTop, storeys, nb, bw, doorBay } = lay;
    const isFront = e === fi;
    for (let k = 0; k < nb; k++) {
      const t = (k + 0.5) * bw;
      // Front shop storey: grounded 2.1 m recessed doorway in centre bay, wide shop windows + varied striped awnings in rest
      if (isFront && shopTop - deckY >= 3) {
        if (k === doorBay) {
          addShopDoor(trim, P, yaw, t, bw, lay, doorC, trimC, glass, shopC, brassC);
        } else {
          const w = bw * 0.68, yb = deckY + 0.55, yt = deckY + 2.75;
          glass.edgeQuad(P(t - w / 2, yb, 0.03), P(t + w / 2, yb, 0.03), P(t + w / 2, yt, 0.03), P(t - w / 2, yt, 0.03), shopC);
          box(t, yb - 0.08, 0.1, w / 2 + 0.12, 0.08, 0.1, sillC, trim, { noBottom: true });
          for (const s of [-1, 1]) box(t + s * (w / 2 + 0.06), (yb + yt) / 2, 0.06, 0.06, (yt - yb) / 2, 0.06, trimC, trim, { noBottom: true });
          box(t, (yb + yt) / 2, 0.05, 0.035, (yt - yb) / 2, 0.035, trimC, trim, { noBottom: true });
        }
        const bh = hash(Math.round(A[0] * 3 + k * 11), 7);
        const span = k === doorBay ? 0.68 : 0.7 + 0.22 * bh;
        const ya = deckY + 3.25, t0 = t - bw * span / 2, strips = bh < 0.5 ? 4 : 3;
        for (let i = 0; i < strips; i++) {
          const a = t0 + (bw * span * i) / strips, c = t0 + (bw * span * (i + 1)) / strips, col = i % 2 ? white : awn;
          trim.quad(P(a, ya, 0.02), P(a, ya - 0.45, 0.95), P(c, ya - 0.45, 0.95), P(c, ya, 0.02), col);
          trim.quad(P(c, ya, 0.02), P(c, ya - 0.45, 0.95), P(a, ya - 0.45, 0.95), P(a, ya, 0.02), under);
          trim.quad(P(a, ya - 0.68, 0.95), P(c, ya - 0.68, 0.95), P(c, ya - 0.45, 0.95), P(a, ya - 0.45, 0.95), col);
        }
      }
      // Upper storeys: full framed windows on street front; simplified recessed windows on return walls (omitting jambs/buried faces)
      if (isFront || k % 2 === 0) {
        for (const ys of storeys) {
          const w = Math.min(1.3, bw * 0.5), yb = ys + 0.75, yt = ys + 2.55;
          glass.edgeQuad(P(t - w / 2, yb, 0.03), P(t + w / 2, yb, 0.03), P(t + w / 2, yt, 0.03), P(t - w / 2, yt, 0.03), glassC);
          box(t, yb - 0.07, 0.11, w / 2 + 0.14, 0.07, 0.11, sillC, trim, { noBottom: true });
          box(t, yt + 0.09, 0.07, w / 2 + 0.1, 0.09, 0.07, trimC, trim, { noBottom: true });
          if (isFront) for (const s of [-1, 1]) box(t + s * (w / 2 + 0.05), (yb + yt) / 2, 0.05, 0.05, (yt - yb) / 2, 0.05, trimC, trim, { noBottom: true });
        }
      }
    }
    // cornice at the roof line, a string course over each storey, and a corner quoin (these cast)
    box(len / 2, y1 - 0.22, 0.21, len / 2 + 0.21, 0.22, 0.21, trimC, plain, { noBottom: true });
    for (const ys of lay.bands) box(len / 2, ys, 0.08, len / 2 + 0.08, 0.08, 0.08, trimC, plain, { noBottom: true });
    box(0.3, (y0 + y1) / 2, 0.07, 0.3, (y1 - y0) / 2, 0.07, trimC, plain, { noBottom: true });
  }
  for (const [i, j, k] of earClip(fp)) plain.tri([fp[i][0], y1, fp[i][1]], [fp[k][0], y1, fp[k][1]], [fp[j][0], y1, fp[j][1]], roofC);
  return deckY;
}

// facade texture by building name (the Row and the Arlington have their own paintings), else a storefront
const NAMED = [['superior', 'superior-bay'], ['hale', 'hale-bay'], ['maurice', 'maurice-bay'], ['fordyce', 'fordyce-bay'], ['quapaw', 'quapaw-bay'],
  ['ozark', 'ozark-bay'], ['buckstaff', 'buckstaff-bay'], ['lamar', 'lamar-bay'], ['administration', 'admin-bay'], ['arlington', 'arlington-bay']];
function facadeFor(b, style) {
  const nm = (b.name || '').toLowerCase();
  for (const [key, t] of NAMED) if (nm.includes(key) && hasArt(t)) return t;
  if (style === 'bathhouse') return 'fordyce-bay';
  const stores = ['store-a', 'store-b', 'store-c'].filter(hasArt);
  if (!stores.length) return 'storefront';
  return stores[Math.floor(hash(Math.round(b.fp[0][0] * 3 + b.fp[0][1] * 5), 2) * stores.length)];
}

// ear clipping for a simple polygon in (x, z); returns index triples
function earClip(fp) {
  const n = fp.length, idx = [...Array(n).keys()], out = [];
  let area = 0;
  for (let i = 0; i < n; i++) { const [x1, z1] = fp[i], [x2, z2] = fp[(i + 1) % n]; area += x1 * z2 - x2 * z1; }
  const sgn = Math.sign(area) || 1;
  const cross = (a, b, c) => ((fp[b][0] - fp[a][0]) * (fp[c][1] - fp[a][1]) - (fp[b][1] - fp[a][1]) * (fp[c][0] - fp[a][0])) * sgn;
  const inside = (p, a, b, c) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
  let guard = 0;
  while (idx.length > 3 && guard++ < 500) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const a = idx[(k + idx.length - 1) % idx.length], b = idx[k], c = idx[(k + 1) % idx.length];
      if (cross(a, b, c) <= 1e-9) continue;
      if (idx.some((p) => p !== a && p !== b && p !== c && inside(p, a, b, c))) continue;
      out.push([a, b, c]); idx.splice(k, 1); clipped = true; break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

const BOARD = {
  pine: { tex: 'pine', w: 5.5, h: 13, tint: [1, 1, 1], sway: 0.02 },
  oak: { tex: 'oak', w: 8, h: 8.5, tint: [1, 1, 1], sway: 0.02 },
  magnolia: { tex: 'oak', w: 5.2, h: 6.8, tint: [0.62, 0.78, 0.66], sway: 0.015 },
  crowd: { tex: 'crowd', w: 7.5, h: 3.4, tint: [1, 1, 1], sway: 0.05 },
};

function buildBillboards(THREE, boards) {
  const out = [];
  for (const [type, list] of Object.entries(boards)) {
    const B = BOARD[type];
    if (!B || !list.length) continue;
    const quad = new THREE.InstancedBufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    quad.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    const pos = new Float32Array(list.length * 3), size = new Float32Array(list.length * 2), frame = new Float32Array(list.length * 4), tint = new Float32Array(list.length * 3);
    list.forEach((p, i) => {
      pos.set([p.x, p.y - 0.2, p.z], i * 3);
      size.set([B.w * p.sc, B.h * p.sc], i * 2);
      // half the instances mirrored, so rows of identical trees and crowds don't read as stamps
      frame.set(hash(i, 11) < 0.5 ? [1, 0, 0, 1] : [0, 0, 1, 1], i * 4);
      const v = 0.82 + 0.18 * hash(i, 5);
      tint.set([B.tint[0] * v, B.tint[1] * v, B.tint[2] * v], i * 3);
    });
    quad.setAttribute('iPos', new THREE.InstancedBufferAttribute(pos, 3));
    quad.setAttribute('iSize', new THREE.InstancedBufferAttribute(size, 2));
    quad.setAttribute('iFrame', new THREE.InstancedBufferAttribute(frame, 4));
    quad.setAttribute('iTint', new THREE.InstancedBufferAttribute(tint, 3));
    quad.instanceCount = list.length;
    const mat = billboardMat({ map: tex(B.tex, { repeat: false }), sway: B.sway, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(quad, mat);
    mesh.frustumCulled = false;
    mesh.name = 'boards:' + type;
    out.push({ mesh, count: list.length });
  }
  return out;
}
