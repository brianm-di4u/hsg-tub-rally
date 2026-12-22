// Low-poly street furniture built in code and merged into the static world chunks. Billboard kinds (trees,
// crowds) are drawn by trackmesh.js as instanced quads instead.
// Research: Bathhouse Row lamp posts are dark green with five white globes; magnolias stand about 25 ft apart
// (research/visual-style-guide.md "Street furniture"). Feather flags mark obstacle stops (runningofthetubs.org FAQ).
import { hex, mul } from './geom.js';

export const PROP_KIND = { pine: 'board', oak: 'board', magnolia: 'board', crowd: 'board' };

const GREEN = hex('#2F4A3A'), GLOBE = hex('#F4F1E6'), STEEL = hex('#A9B0B6'), BLUE = hex('#2E6FD0');

export const JUG_DIMS = {
  rimH: 0.66, poolH: 0.52, floorH: 0.44, streamBot: 0.45, streamTop: 4.96,
  rOut0: 4.4, rOut1: 4.2, rIn: 3.6, pedR0: 1.0, pedR1: 0.85, pailMaxH: 0.44, benchLegBot: -0.1,
};

// glow: optional second builder for parts that light up after dark (lamp globes), or { water, glaze } for the jug
// 3×5 brick lettering for signs
const SIGN_FONT = { J: ['..#', '..#', '..#', '#.#', '###'], U: ['#.#', '#.#', '#.#', '#.#', '###'], D: ['##.', '#.#', '#.#', '#.#', '##.'], G: ['###', '#..', '#.#', '#.#', '###'], E: ['###', '#..', '##.', '#..', '###'] };
export function buildProp(type, g, p, yaw, sc = 1, glow = null) {
  const [x, y, z] = p;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const T = (lx, ly, lz) => [x + (lx * cy + lz * sy) * sc, y + ly * sc, z + (-lx * sy + lz * cy) * sc];
  switch (type) {
    case 'lamp': {
      g.cyl([x, y, z], 0.16 * sc, 0.09 * sc, 4.2 * sc, 5, GREEN);
      g.box([x - 0.6 * sc, y + 4.1 * sc, z - 0.05 * sc], [x + 0.6 * sc, y + 4.2 * sc, z + 0.05 * sc], GREEN);
      g.box([x - 0.05 * sc, y + 4.1 * sc, z - 0.6 * sc], [x + 0.05 * sc, y + 4.2 * sc, z + 0.6 * sc], GREEN);
      for (const [dx, dz, dy] of [[0, 0, 4.75], [0.6, 0, 4.4], [-0.6, 0, 4.4], [0, 0.6, 4.4], [0, -0.6, 4.4]]) (glow || g).ball([x + dx * sc, y + dy * sc, z + dz * sc], 0.24 * sc, glow ? [1, 0.93, 0.72] : GLOBE, 6, 4);
      break;
    }
    // hand-scale galvanized pail with raised bail handle (total height 0.44 m <= 0.45 m limit)
    case 'bucket': {
      const S = (v) => v * sc, pail = hex('#C9CED2'), rim = hex('#9BA3AA'), handle = hex('#6C747C');
      g.cyl([x, y, z], S(0.15), S(0.2), S(0.34), 6, pail, { top: hex('#4FA9D8') });
      g.cyl([x, y + S(0.31), z], S(0.21), S(0.21), S(0.03), 6, rim, { noCap: true });
      for (const sx of [-1, 1]) g.obox(T(sx * 0.19, 0.38, 0), [S(0.015), S(0.055), S(0.015)], handle, yaw);
      g.obox(T(0, 0.425, 0), [S(0.2), S(0.015), S(0.018)], handle, yaw);
      break;
    }
    // blue feather flag on a pole (obstacle stop marker)
    case 'flag': {
      g.cyl([x, y, z], 0.04, 0.04, 3.4, 4, STEEL);
      const a = T(0, 1.2, 0), b = T(0, 3.3, 0), c = T(0.75, 3.0, 0), d = T(0.6, 1.4, 0);
      g.quad(a, d, c, b, BLUE); g.quad(b, c, d, a, mul(BLUE, 0.8));
      // a white stripe down the outer edge and one across the top on both faces, so it reads as a flag, not a board
      const W = hex('#F4F4F4');
      for (const o of [0.012, -0.012]) {
        const e = T(0.44, 1.38, o), f = T(0.58, 3.06, o), c2 = T(0.75, 3.0, o), d2 = T(0.6, 1.4, o);
        const h = T(0, 2.95, o), k = T(0.71, 2.66, o), b2 = T(0, 3.3, o);
        g.quad(e, d2, c2, f, W); g.quad(f, c2, d2, e, W); g.quad(h, k, c2, b2, W); g.quad(b2, c2, k, h, W);
      }
      break;
    }
    case 'cone': {
      g.cyl([x, y, z], 0.28, 0.02, 0.75, 5, hex('#F07F22'));
      break;
    }
    // park bench with two grounded iron supports extending to local grade so sloped verges never leave gaps
    case 'bench': {
      const S = (v) => v * sc, wood = hex('#5B3A26'), worn = hex('#714C34'), iron = hex('#3B4248');
      const bots = glow?.legBot || [-0.1, -0.1];
      g.obox(T(0, 0.46, 0), [S(0.9), S(0.045), S(0.24)], wood, yaw, { front: worn });
      g.obox(T(0, 0.76, -0.22), [S(0.9), S(0.17), S(0.038)], wood, yaw);
      [-0.72, 0.72].forEach((sx, i) => {
        const bot = Math.min(-0.1, bots[i] ?? -0.1), top = 0.46;
        g.obox(T(sx, (top + bot) / 2, 0), [S(0.06), S((top - bot) / 2), S(0.22)], iron, yaw);
        g.obox(T(sx, 0.64, -0.22), [S(0.045), S(0.24), S(0.045)], iron, yaw);
      });
      break;
    }
    // judge stand: a small striped booth with a podium
    case 'judge': {
      const sup = glow?.supportAt, hs = glow?.hintS;
      const gAt = (lx, lz) => {
        if (!sup) return y;
        const wp = T(lx, 0, lz);
        return sup(wp[0], wp[2], hs);
      };
      const cMin = Math.min(y, gAt(-1.4, -1), gAt(1.4, -1), gAt(-1.4, 1), gAt(1.4, 1));
      const drop = Math.max(0, y - cMin);
      g.obox(T(0, 1.0 - drop * 0.5, 0), [1.4, 1.0 + drop * 0.5, 1.0], hex('#F4F1EA'), yaw, { top: hex('#C8322A') });
      for (const by of [0.55, 1.45]) g.obox(T(0, by, 0), [1.42, 0.14, 1.02], hex('#C8322A'), yaw, { noBottom: true });
      g.obox(T(0, 2.5, 0), [1.6, 0.12, 1.2], hex('#C8322A'), yaw);
      for (const dx of [-1.4, 1.4]) {
        const pp = T(dx, 0, 0.9), pyP = gAt(dx, 0.9);
        g.cyl([pp[0], pyP, pp[2]], 0.06, 0.06, Math.max(0.5, y + 2.5 - pyP), 4, STEEL);
      }
      // a navy sign board standing on the roof across the booth (facing up and down the road, where the racers come
      // from) spelling JUDGE on both faces in white 1×1 plates (a 3×5 brick font, each row's run of plates one
      // brick), and a blue feather flag beside the booth, so the stop reads from down the road
      g.obox(T(0, 3.05, 0.2), [0.06, 0.42, 1.35], hex('#0A3463'), yaw);
      const px = 0.13, white = hex('#F4F4F4');
      for (const f of [1, -1]) 'JUDGE'.split('').forEach((ch, li) => SIGN_FONT[ch].forEach((row, r) => {
        for (let c = 0; c < 3; c++) {
          if (row[c] !== '#' || (c > 0 && row[c - 1] === '#')) continue;
          let n = 1; while (c + n < 3 && row[c + n] === '#') n++;
          // across the board from its left as seen from this face
          const u = (li * 4 + c + n / 2) * px - 1.235;
          g.obox(T(f * 0.08, 3.05 + 0.325 - r * px - px / 2, 0.2 - f * u), [0.02, px * 0.46, px * (n / 2 - 0.04)], white, yaw, { noBottom: true });
        }
      }));
      const fp = T(1.95, 0, 0.7);
      buildProp('flag', g, [fp[0], gAt(1.95, 0.7), fp[2]], yaw, sc);
      // two brick judges in striped shirts with clipboards, standing in front of the booth facing the road
      for (const dx of [-0.85, 0.85]) {
        const jy = (gAt(dx, 1.45) - y) / sc;
        const J = (lx, ly, lz) => T(dx + lx, jy + ly, 1.45 + lz), blk = hex('#2B2E33'), wht = hex('#F4F4F4'), skin = hex(dx < 0 ? '#E0AC7E' : '#8D5A3B');
        for (const lx of [-0.09, 0.09]) g.obox(J(lx, 0.29, 0), [0.075, 0.29, 0.08], blk, yaw);
        for (let k = 0; k < 4; k++) g.obox(J(0, 0.65 + k * 0.115, 0), [0.2, 0.0575, 0.12], k % 2 ? blk : wht, yaw);
        g.obox(J(0, 1.3, 0), [0.15, 0.15, 0.14], skin, yaw);
        g.obox(J(0, 1.47, 0), [0.16, 0.04, 0.15], blk, yaw);
        for (const lx of [-0.245, 0.245]) g.obox(J(lx, 0.88, 0.06), [0.045, 0.2, 0.06], wht, yaw);
        g.obox(J(0.2, 0.92, 0.2), [0.11, 0.14, 0.015], hex('#8A6A3A'), yaw);
        g.obox(J(0.2, 0.94, 0.215), [0.08, 0.1, 0.005], wht, yaw);
      }
      break;
    }
    // the plaza's thermal-water jug fountain, the arena's centrepiece: open studded annular stone basin with visible
    // inner return wall, recessed pool water, stone pedestal, and glazed stoneware jug whose stream lands inside the pool
    case 'jug': {
      const D = JUG_DIMS, S = (v) => v * sc, wg = glow?.water || g, gg = glow?.glaze || g;
      const st = hex('#B9AE9A'), wr = hex('#D9C49A'), bd = hex('#2E6FB0'), wt = hex('#2FA6DC');
      g.ring([x, y, z], S(D.rIn), S(D.rOut0), S(D.rOut1), S(D.rimH), 20, st, { top: st, inner: hex('#9E9481'), innerBot: S(D.floorH) });
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * 6.2831853, r = (D.rIn + D.rOut1) / 2;
        g.obox([x + Math.sin(a) * S(r), y + S(D.rimH + 0.03), z + Math.cos(a) * S(r)], [S(0.11), S(0.03), S(0.11)], st, a);
      }
      g.ringDisc([x, y, z], S(D.pedR1), S(D.rIn + 0.02), S(D.floorH), 20, hex('#1B5D7A'));
      wg.ringDisc([x, y, z], S(D.pedR1), S(D.rIn + 0.02), S(D.poolH), 20, wt);
      g.cyl([x, y, z], S(D.pedR0), S(D.pedR1), S(2), 12, hex('#9A968C'));
      const jy = y + S(2);
      gg.cyl([x, jy, z], S(1.25), S(1.5), S(1), 16, wr);
      gg.cyl([x, jy + S(1), z], S(1.5), S(1.5), S(0.35), 16, bd);
      gg.cyl([x, jy + S(1.35), z], S(1.5), S(0.55), S(1), 16, wr);
      gg.cyl([x, jy + S(2.35), z], S(0.45), S(0.45), S(0.6), 12, wr);
      gg.cyl([x, jy + S(2.95), z], S(0.62), S(0.62), S(0.18), 12, bd);
      gg.obox(T(1.48, 3.6, 0), [S(0.46), S(0.12), S(0.2)], wr, yaw);
      gg.obox(T(1.88, 3.05, 0), [S(0.14), S(0.62), S(0.2)], wr, yaw);
      gg.obox(T(1.52, 2.5, 0), [S(0.42), S(0.12), S(0.2)], wr, yaw);
      gg.obox(T(-1.1, 4.98, 0), [S(0.72), S(0.11), S(0.17)], wr, yaw);
      gg.obox(T(-1.68, 5.06, 0), [S(0.16), S(0.05), S(0.19)], bd, yaw);
      wg.obox(T(-1.75, (D.streamTop + D.streamBot) / 2, 0), [S(0.13), S((D.streamTop - D.streamBot) / 2), S(0.13)], wt, yaw);
      g.obox(T(-1.75, D.poolH + 0.02, 0), [S(0.34), S(0.03), S(0.34)], hex('#E9FBFF'), yaw);
      break;
    }
    // brick fountain spout flanking a marked plaza refill approach (pours outward toward the lane, no judge flags)
    case 'spout': {
      const S = (v) => v * sc, stone = hex('#B9AE9A'), ware = hex('#D9C49A'), band = hex('#2E6FB0'), water = hex('#4FA9D8'), foam = hex('#E9FBFF');
      g.obox(T(0, 0.45, 0), [S(0.45), S(0.45), S(0.55)], stone, yaw);
      g.obox(T(0, 1.05, 0), [S(0.38), S(0.15), S(0.48)], band, yaw);
      g.obox(T(0, 1.42, 0), [S(0.32), S(0.22), S(0.4)], ware, yaw);
      // spout lip reaching toward the lane (local -x points in +d when yaw is track tangent) and falling water arc
      g.obox(T(-0.48, 1.32, 0), [S(0.3), S(0.08), S(0.12)], ware, yaw);
      g.obox(T(-0.78, 0.72, 0), [S(0.1), S(0.64), S(0.1)], water, yaw);
      g.obox(T(-0.82, 0.1, 0), [S(0.26), S(0.06), S(0.3)], foam, yaw);
      break;
    }
    // short forked parade pennant (decorative festival bunting, distinct from tall blue judge feather flags)
    case 'pennant': {
      const S = (v) => v * sc, gold = hex('#F2C230'), red = hex('#C8322A'), dk = mul(gold, 0.82), rdk = mul(red, 0.82);
      g.cyl([x, y, z], S(0.035), S(0.03), S(2.15), 4, STEEL);
      g.ball([x, y + S(2.18), z], S(0.06), gold, 5, 3);
      const t0 = T(0, 2.06, 0), m0 = T(0, 1.76, 0), b0 = T(0, 1.46, 0);
      const t1 = T(0.88, 1.98, 0), notch = T(0.54, 1.76, 0), b1 = T(0.88, 1.54, 0);
      g.tri(t0, m0, t1, gold); g.tri(m0, notch, t1, gold);
      g.tri(t1, m0, t0, dk); g.tri(t1, notch, m0, dk);
      g.tri(m0, b0, b1, red); g.tri(m0, b1, notch, red);
      g.tri(b1, b0, m0, rdk); g.tri(notch, b1, m0, rdk);
      break;
    }
    // compact water-station marker: low dark-backed pale filled-pail silhouette + grounded 0.44 m bucket at base
    case 'pailMark': {
      const S = (v) => v * sc, bg = hex('#102339'), pale = hex('#E9FBFF'), aqua = hex('#4FA9D8');
      for (const lx of [-0.26, 0.26]) g.obox(T(lx, 0.32, 0), [S(0.04), S(0.32), S(0.04)], STEEL, yaw, { noBottom: true });
      g.obox(T(0, 1.0, 0), [S(0.4), S(0.38), S(0.045)], bg, yaw);
      for (const ly of [0.64, 1.36]) g.obox(T(0, ly, 0), [S(0.41), S(0.03), S(0.055)], pale, yaw);
      for (const f of [-1, 1]) {
        const zf = f * 0.055;
        // filled pail profile: tapered pail body, bright aqua water fill, raised bail handle
        g.obox(T(0, 0.86, zf), [S(0.18), S(0.14), S(0.015)], pale, yaw);
        g.obox(T(0, 0.99, zf), [S(0.22), S(0.055), S(0.018)], aqua, yaw);
        g.obox(T(0, 1.06, zf), [S(0.24), S(0.025), S(0.018)], pale, yaw);
        for (const sx of [-1, 1]) g.obox(T(sx * 0.19, 1.15, zf), [S(0.025), S(0.09), S(0.015)], pale, yaw);
        g.obox(T(0, 1.24, zf), [S(0.21), S(0.028), S(0.015)], pale, yaw);
      }
      buildProp('bucket', g, T(0, 0, -0.34), yaw, sc);
      break;
    }
    // low outer-rail directional chevron plate (center 1.38 m clears 1.01 m street rails; dir +1 left, -1 right)
    case 'chevron': {
      const S = (v) => v * sc, dir = glow?.dir || 1, bg = hex('#102339'), yel = hex('#F5CD2F'), wht = hex('#F4F1EA');
      for (const lx of [-0.32, 0.32]) g.obox(T(lx, 0.52, 0), [S(0.04), S(0.52), S(0.04)], STEEL, yaw, { noBottom: true });
      g.obox(T(0, 1.38, 0), [S(0.46), S(0.36), S(0.045)], bg, yaw);
      for (const ly of [1.03, 1.73]) g.obox(T(0, ly, 0), [S(0.47), S(0.03), S(0.055)], wht, yaw);
      // bold chevron arrow on front (-lz) face pointing in +dir along local x
      const zf = -0.052, xTip = dir * 0.34, xIn = dir * 0.1, xOut = -dir * 0.28, xMid = -dir * 0.04;
      const topA = T(xOut, 1.66, zf), topB = T(xMid, 1.66, zf), tipO = T(xTip, 1.38, zf), tipI = T(xIn, 1.38, zf);
      const botA = T(xOut, 1.1, zf), botB = T(xMid, 1.1, zf);
      if (dir > 0) {
        g.quad(topA, topB, tipO, tipI, yel);
        g.quad(tipI, tipO, botB, botA, yel);
      } else {
        g.quad(tipI, tipO, topB, topA, yel);
        g.quad(botA, botB, tipO, tipI, yel);
      }
      break;
    }
    // low roadside three-ticket relief board at live circuit judge lane entrance (top 1.52 m clears rails, stays below judge sightline)
    case 'ticketSign': {
      const S = (v) => v * sc, bg = hex('#102339'), gold = hex('#F2C230'), stub = hex('#F4F1EA'), ink = hex('#2A1A10');
      for (const lx of [-0.32, 0.32]) g.obox(T(lx, 0.44, 0), [S(0.04), S(0.44), S(0.04)], STEEL, yaw, { noBottom: true });
      g.obox(T(0, 1.18, 0), [S(0.47), S(0.32), S(0.045)], bg, yaw);
      for (const ly of [0.87, 1.49]) g.obox(T(0, ly, 0), [S(0.48), S(0.03), S(0.055)], stub, yaw);
      for (const f of [-1, 1]) {
        const zf = f * 0.055;
        for (const tx of [-0.29, 0, 0.29]) {
          g.obox(T(tx, 1.12, zf), [S(0.09), S(0.14), S(0.016)], gold, yaw);
          g.obox(T(tx, 1.32, zf), [S(0.09), S(0.06), S(0.016)], stub, yaw);
          g.obox(T(tx, 1.25, zf + f * 0.008), [S(0.092), S(0.016), S(0.01)], ink, yaw);
        }
      }
      break;
    }
    // compact low curb-side ticket-lane limit tick post (0.78 m tall, outside booth/judge sightline)
    case 'ticketPost': {
      const S = (v) => v * sc, gold = hex('#F2C230'), ink = hex('#1C222B'), stub = hex('#F4F1EA');
      g.obox(T(0, 0.28, 0), [S(0.07), S(0.28), S(0.07)], ink, yaw, { noBottom: true });
      g.obox(T(0, 0.62, 0), [S(0.085), S(0.11), S(0.085)], gold, yaw);
      g.obox(T(0, 0.76, 0), [S(0.09), S(0.03), S(0.09)], stub, yaw);
      break;
    }
    // eagle on a limestone pylon (Row main entrance)
    case 'eagle': {
      g.obox(T(0, 1.1, 0), [0.45, 1.1, 0.45], hex('#D9D2C2'), yaw);
      g.obox(T(0, 2.45, 0), [0.6, 0.25, 0.25], hex('#8A6A3A'), yaw);
      break;
    }
    default:
      g.box([x - 0.3, y, z - 0.3], [x + 0.3, y + 0.6, z + 0.3], hex('#FF00FF'));
  }
}
