// Tub racers as brick toys: one draw per kart (plus its see-through water). The tub, wheels, flag, duck, captain
// and four attendants are rigid parts whose matrices are animated in code each frame (one matrix per part, no
// skinning: a toy's parts don't bend). Parts are moulded plastic: rounded boxes with bevels that catch the light,
// studs on hats, rim and chassis, printed faces and printed team uniforms (an atlas drawn in code). Figures are
// original brick figures: rounded-cube heads, box torsos, block arms with mitten hands, block legs (never the
// cylinder-head / C-hand / trapezoid-torso minifigure shape).
// Real rules shown on every tub: five-person team (captain rides and steers, four attendants push, rule 5), each
// attendant holds their item (rule 7), pushers wear a head covering and suspenders (rule 10), a flag on a pole of
// at least 3 ft (rule 16) and a rubber duck in the tub (rule 19). Source: 2026 official rules.
import { CIRCLE_T, WARM_T, HOT_T } from '../sim/kart.js';
import { TASKS } from '../sim/rules-real.js';
import { Geo, hex, mul, mix } from './geom.js';
import { partMat, MAX_PARTS, shadowsOn, PAL } from './brickmat.js';
import { partDepthMat } from './shadows.js';
import { crewReady, buildCrewGeo, crewAtlas, crewPivots, crewShoulder, PUSH_HANDLES, GRIP_RAILS } from './crew3d.js';
import { OWNERS, tagOwner, disposeOnce, disposeTree } from './dispose.js';
import { TEAM_BY_ID, TEAMS, DIVISIONS } from '../data/teams.js';

const { sin, cos, abs, min, max, hypot, atan2, sign, sqrt, floor, acos, PI } = Math;
const cl = (v, a, b) => (v < a ? a : v > b ? b : v);
// part indices
const PLAYER_GOLD = '#FFC92E';
const BODY = 0, WHEEL = [1, 2, 3, 4], FLAG = 5, DUCK = 6, CAP_T = 7, CAP_H = 8, CAP_LA = 9, CAP_RA = 10, WATER = 23;
// [torso, left leg, right leg]
const ATT = [[11, 12, 13], [14, 15, 16], [17, 18, 19], [20, 21, 22]];
// attendant rest positions (x, z, yaw) in kart space: forward is +z, the kart's right is -x
const ATT_POS = [[0.62, -1.3, 0], [-0.62, -1.3, 0], [0.86, -0.72, -0.34907], [-0.86, -0.72, 0.34907]];
const ITEM_COL = { towel: '#F4F4F4', mat: '#36AEBF', soap: '#E4ADC8', loofah: '#D09168' };
const ITEM_ORDER = ['towel', 'mat', 'soap', 'loofah'];

// detail per tier: bevel steps for torsos and hats (seg), heads, limbs and hands, stud and cylinder segments;
// budgets per figure and tub in tools/perf-budgets.json (reviews/PERF.md)
export const CREW_DETAIL = {
  high: { seg: 3, head: 3, limb: 2, hand: 2, stud: 12, cyl: 20 },
  medium: { seg: 2, head: 2, limb: 1, hand: 2, stud: 12, cyl: 16 },
  low: { seg: 0, head: 1, limb: 0, hand: 0, stud: 0, cyl: 8 },
  far: { seg: 0, head: 1, limb: 0, hand: 0, stud: 0, cyl: 8 },
  lowFar: { seg: 0, head: 0, limb: 0, hand: 0, stud: 0, cyl: 6 },
};
let DETAIL = CREW_DETAIL.medium, FAR = CREW_DETAIL.far, FAR_AT = 32, lodCam = null, clearWater = true;
// Blender crews (crew3d.js), when their pack loaded: LOD per tier for near and far tubs
export const CREW_LOD = { high: [1, 2], medium: [1, 2], low: [2, 3] };
let LOD = CREW_LOD.medium;
// set once at boot from the quality tier; the camera decides near/far per tub each frame
export function setCrewDetail(tier, camera) { DETAIL = CREW_DETAIL[tier] || CREW_DETAIL.medium; FAR = tier === 'low' ? CREW_DETAIL.lowFar : CREW_DETAIL.far; LOD = CREW_LOD[tier] || CREW_LOD.medium; clearWater = tier !== 'low'; FAR_AT = tier === 'low' ? 22 : tier === 'high' ? 40 : 24; lodCam = camera; }

// rest pivots and boot/palm extents the contact solver works from: the code-built crews' layout, or the Blender crews'
// (crewPivots(): part name → { p: position, r: YXZ Euler }), whose side attendants turn in toward the inset grips
const LEGACY_PIVOTS = { wheels: [[0.56, 0.3, 0.6], [-0.56, 0.3, 0.6], [0.56, 0.3, -0.6], [-0.56, 0.3, -0.6]], flag: [-0.3, 1.0, -0.72], duck: [0.3, 1.05, 0.72],
  capT: [0, 0.72, -0.1], capRx: 0.05, capS: 1.12, capH: [0, 1.22, -0.06], headS: 1.2, arms: [[0.27, 1.12, -0.02], [-0.27, 1.12, -0.02]], armRx: -0.15,
  att: ATT_POS.map(([x, z, ry]) => [x, 0.63, z, ry]), water: 0.46,
  bowl: { floor: 0.562, minY: 0.582, fullY: 0.905, rim: 0.975, rx0: 0.268, rx1: 0.336, rz0: 0.622, rz1: 0.728, rxW: 0.3528, rzW: 0.7568, linear: true },
  boot: { soleY: -0.63, heelZ: -0.07, toeZ: 0.17, footIn: 0.005, footOut: 0.185 }, palm: { y: 0.29, z: 0.51 },
  arm: { shX: 0.245, shY: 0.375, shZ: 0, hx: 0.245, hy: 0.37, hz: 0.445 } };
function packPivots() {
  const P = crewPivots(), p = (n) => P[n].p, sh = crewShoulder();
  return { wheels: [0, 1, 2, 3].map((i) => p('wheel_' + i)), flag: p('flag'), duck: p('duck'), capT: p('cap_torso'), capRx: P.cap_torso.r[0], capS: 1,
    capH: p('cap_head'), headS: 1, arms: [p('cap_arm_l'), p('cap_arm_r')], armRx: P.cap_arm_l.r[0],
    att: [0, 1, 2, 3].map((i) => [...p('att' + i + '_torso'), P['att' + i + '_torso'].r[1]]), water: 0.48,
    bowl: { floor: 0.525, minY: 0.548, fullY: 0.905, rim: 0.985, rx0: 0.23, rx1: 0.376, rz0: 0.65, rz1: 0.805, rxW: 0.388, rzW: 0.828 },
    boot: { soleY: -0.58, heelZ: -0.089, toeZ: 0.122, footIn: 0.004, footOut: 0.186 }, palm: { y: 0.455, z: 0.41 },
    arm: { shX: sh[0], shY: sh[1], shZ: sh[2], hx: 0.285, hy: 0.468, hz: 0.335 } };
}
// Fit the live water surface strictly inside the tapered tub bowl from floor to rim across full two-axis slosh,
// keeping shallow loads (> 0.20 gal in Water Fight, > 0.01 gal in circuit) visibly legible as a sliver.
export function solveWaterPose(bowl, w, sl, arena, out, ripple = 0) {
  const raw = w?.gal ?? 0, cap = w?.cap || 0;
  const live = !out && raw > 0.01 && !(arena && raw <= 0.2);
  if (!live) return { live: false, y: bowl.floor, rx: 0, rz: 0, sx: 0.0001, sz: 0.0001, maxY: bowl.floor, minY: bowl.floor };
  const fill = cap ? cl(raw / cap, 0, 1) : 0;
  const wy = bowl.minY + (bowl.fullY - bowl.minY) * fill;
  const hi = max(0, bowl.rim - wy), lo = max(0, wy - bowl.floor);
  const y = wy + cl(ripple, -lo * 0.25, hi * 0.25);
  const avail = max(0, min(bowl.rim - y, y - bowl.floor) - 0.004);
  const wallT = (h) => {
    const t = cl((h - bowl.floor) / max(0.01, bowl.rim - bowl.floor), 0, 1);
    return bowl.linear ? t : 1 - (1 - t) * (1 - t);
  };
  let taper = wallT(y);
  let rx = bowl.rx0 + (bowl.rx1 - bowl.rx0) * taper, rz = bowl.rz0 + (bowl.rz1 - bowl.rz0) * taper;
  let wx = cl(-(w?.tf || 0) * 1.8 + (sl?.[0] || 0), -0.34, 0.34);
  let wz = cl((w?.tr || 0) * 1.8 + (sl?.[2] || 0), -0.34, 0.34);
  const peak = (a, b, rX, rZ) => abs(rZ * sin(a)) + abs(rX * cos(a) * sin(b));
  let exc = peak(wx, wz, rx, rz);
  if (exc > avail && exc > 1e-6) {
    const s = avail / exc;
    wx *= s; wz *= s;
    exc = peak(wx, wz, rx, rz);
    if (exc > avail && exc > 1e-6) { const s2 = avail / exc; wx *= s2; wz *= s2; exc = peak(wx, wz, rx, rz); }
  }
  // Match lateral footprint to the narrower bowl radius at the lowest tilted edge so angled edges never pierce the wall
  const loTaper = wallT(y - exc);
  rx = bowl.rx0 + (bowl.rx1 - bowl.rx0) * loTaper;
  rz = bowl.rz0 + (bowl.rz1 - bowl.rz0) * loTaper;
  exc = peak(wx, wz, rx, rz);
  const sx = rx / bowl.rxW, sz = rz / bowl.rzW;
  return { live: true, y, rx: wx, rz: wz, sx, sz, maxY: y + exc, minY: y - exc };
}

// ---------- print atlas: faces and team uniforms, drawn in code (512 px, 8×8 cells of 64; cell 0,0 transparent) ----------
const CELL = 64, ATLAS = 512;
let atlasTex = null;
const cellUV = (cx, cy, inset = 3) => [(cx * CELL + inset) / ATLAS, 1 - (cy * CELL + CELL - inset) / ATLAS, (cx * CELL + CELL - inset) / ATLAS, 1 - (cy * CELL + inset) / ATLAS];
const FACE_CELL = { smile: [1, 0], grit: [2, 0], shout: [3, 0], grin: [4, 0] };
const teamCell = (teamId) => { const i = max(0, TEAMS.findIndex((t) => t.id === teamId)); return [i % 8, 1 + floor(i / 8)]; };
const backCell = (teamId) => { const [cx, cy] = teamCell(teamId); return [cx, cy + 2]; };

function drawFace(x, kind) {
  const ink = '#1E1B18';
  x.fillStyle = ink;
  // eyes: tall ovals with a white glint
  for (const ex of [22, 42]) { x.beginPath(); x.ellipse(ex, 27, 4.2, 6, 0, 0, PI * 2); x.fill(); }
  x.fillStyle = '#FFFFFF';
  for (const ex of [23.5, 43.5]) { x.beginPath(); x.arc(ex, 24.5, 1.6, 0, PI * 2); x.fill(); }
  // brows
  x.strokeStyle = ink; x.lineWidth = 2.6; x.lineCap = 'round';
  const brow = (x0, y0, x1, y1) => { x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke(); };
  if (kind === 'grit') { brow(16, 15, 27, 19); brow(48, 15, 37, 19); } else if (kind === 'shout') { brow(16, 14, 27, 13); brow(48, 14, 37, 13); } else { brow(17, 16, 27, 15); brow(47, 16, 37, 15); }
  // cheeks
  x.fillStyle = 'rgba(228,110,110,0.35)';
  for (const cx of [14, 50]) { x.beginPath(); x.arc(cx, 38, 4.5, 0, PI * 2); x.fill(); }
  // mouth
  x.fillStyle = ink; x.strokeStyle = ink; x.lineWidth = 3;
  if (kind === 'smile') { x.beginPath(); x.arc(32, 36, 10, 0.2 * PI, 0.8 * PI); x.stroke(); }
  else if (kind === 'grit') { x.beginPath(); x.moveTo(23, 45); x.quadraticCurveTo(32, 42, 41, 45); x.stroke(); }
  else if (kind === 'shout') { x.beginPath(); x.ellipse(32, 46, 7, 6, 0, 0, PI * 2); x.fill(); x.fillStyle = '#C64B4B'; x.beginPath(); x.ellipse(32, 49, 4, 2.5, 0, 0, PI * 2); x.fill(); }
  else { x.beginPath(); x.moveTo(20, 41); x.quadraticCurveTo(32, 54, 44, 41); x.closePath(); x.fill(); x.fillStyle = '#FFFFFF'; x.fillRect(23, 41, 18, 3.5); }
}
// a team uniform front: collar, suspenders (rule 10), belt and a badge in the team's flag colour
function drawUniform(x, team) {
  const C = team.colors;
  x.fillStyle = C.skin; x.beginPath(); x.moveTo(24, 0); x.lineTo(40, 0); x.lineTo(32, 13); x.closePath(); x.fill();
  x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(31, 13, 2, 44);
  x.fillStyle = C.trim; x.fillRect(13, 0, 7, 64); x.fillRect(44, 0, 7, 64);
  x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(13, 0, 1.5, 64); x.fillRect(49.5, 0, 1.5, 64);
  x.fillStyle = '#2B2E33'; x.fillRect(0, 54, 64, 10); x.fillStyle = C.trim; x.fillRect(28, 54, 8, 10);
  // badge with a simple emblem shape per team (no lettering)
  x.fillStyle = C.flag; x.strokeStyle = '#1E1B18'; x.lineWidth = 1.5;
  x.beginPath(); x.arc(38, 26, 7, 0, PI * 2); x.fill(); x.stroke();
  x.fillStyle = '#FFFFFF';
  const e = team.emblem || '';
  x.beginPath();
  if (/star|badge/.test(e)) { for (let i = 0; i < 10; i++) { const a = -PI / 2 + (i * PI) / 5, r = i % 2 ? 2 : 4.6; x.lineTo(38 + cos(a) * r, 26 + sin(a) * r); } }
  else if (/card|horseshoe|moon/.test(e)) { x.moveTo(38, 21); x.lineTo(42, 26); x.lineTo(38, 31); x.lineTo(34, 26); }
  else x.arc(38, 26, 3, 0, PI * 2);
  x.fill();
}
// the uniform's back: crossed suspenders and a team-colour yoke, what the chase camera sees most
function drawBack(x, team) {
  const C = team.colors;
  x.fillStyle = C.flag; x.fillRect(0, 0, 64, 9);
  x.strokeStyle = C.trim; x.lineWidth = 7; x.lineCap = 'butt';
  x.beginPath(); x.moveTo(12, 0); x.lineTo(50, 54); x.moveTo(52, 0); x.lineTo(14, 54); x.stroke();
  x.strokeStyle = 'rgba(0,0,0,0.3)'; x.lineWidth = 1.2;
  x.beginPath(); x.moveTo(9, 0); x.lineTo(47, 54); x.moveTo(55, 0); x.lineTo(17, 54); x.stroke();
  x.fillStyle = '#2B2E33'; x.fillRect(0, 54, 64, 10);
}
export function printAtlas(THREE) {
  if (atlasTex) return atlasTex;
  const c = document.createElement('canvas'); c.width = c.height = ATLAS;
  const x = c.getContext('2d');
  for (const [k, [cx, cy]] of Object.entries(FACE_CELL)) { x.save(); x.translate(cx * CELL, cy * CELL); drawFace(x, k); x.restore(); }
  TEAMS.forEach((t) => {
    for (const [cell, draw] of [[teamCell(t.id), drawUniform], [backCell(t.id), drawBack]]) { const [cx, cy] = cell; x.save(); x.beginPath(); x.rect(cx * CELL, cy * CELL, CELL, CELL); x.clip(); x.translate(cx * CELL, cy * CELL); draw(x, t); x.restore(); }
  });
  atlasTex = tagOwner(new THREE.CanvasTexture(c), OWNERS.CACHE);
  atlasTex.colorSpace = THREE.NoColorSpace;
  atlasTex.premultiplyAlpha = true;
  atlasTex.anisotropy = 4;
  return atlasTex;
}

// ---------- geometry ----------
// smooth lofted bowl: rings of [rx, rz, y], normals from finite differences
function loft(g, rings, seg, col, outward = true) {
  const P = (r, i) => { const a = (i / seg) * PI * 2, R = rings[r]; return [sin(a) * R[0], R[2], cos(a) * R[1]]; };
  const N = (r, i) => {
    const a = P(r, (i + 1) % seg), b = P(r, (i - 1 + seg) % seg), c = P(min(rings.length - 1, r + 1), i), d = P(max(0, r - 1), i);
    const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = hypot(...n) || 1; n = n.map((q) => q / l);
    return outward ? n : n.map((q) => -q);
  };
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    const [a, b, c, d] = [P(r, i), P(r, j), P(r + 1, j), P(r + 1, i)];
    const [na, nb, nc, nd] = [N(r, i), N(r, j), N(r + 1, j), N(r + 1, i)];
    if (outward) { g.triN(a, b, c, na, nb, nc, col); g.triN(a, c, d, na, nc, nd, col); }
    else { g.triN(a, c, b, na, nc, nb, col); g.triN(a, d, c, na, nd, nc, col); }
  }
}

function hatGeo(g, style, col, trim, y, D) {
  const C = hex(col), Tm = hex(trim), s = D.seg, s1 = D.head > s ? s + 1 : s, s0 = min(1, s), cy = D.cyl, st = D.stud, bk = hex(PAL.black), wh = hex(PAL.white);
  const B = (a, b, c, r, q = s) => g.rbox(a, b, c, r, q), Y = (a, r, h, c, o, n = cy) => g.scyl(a, r, h, n, c, o);
  const stud = (yy, c = C) => { if (st) g.stud([0, yy, 0], 0.07, 0.035, st, c); };
  switch (style) {
    // firefighter: dome, long back brim, front shield
    case 'helmet':
      B([-0.18, y - 0.02, -0.17], [0.18, y + 0.16, 0.17], C, 0.09, s1);
      B([-0.2, y - 0.03, -0.32], [0.2, y + 0.01, -0.1], C, 0.015);
      B([-0.06, y, 0.15], [0.06, y + 0.13, 0.19], Tm, 0.015);
      stud(y + 0.16); break;
    case 'turban':
      B([-0.17, y - 0.04, -0.16], [0.17, y + 0.14, 0.16], C, 0.08, s1);
      B([-0.05, y + 0.1, 0.08], [0.05, y + 0.2, 0.17], Tm, 0.03); break;
    case 'fedora':
      Y([0, y - 0.01, 0], 0.27, 0.03, C);
      B([-0.15, y + 0.02, -0.14], [0.15, y + 0.19, 0.14], C, 0.05);
      B([-0.155, y + 0.02, -0.145], [0.155, y + 0.06, 0.145], Tm, 0.015); break;
    // gator: cap with a long snout and teeth
    case 'snout':
      B([-0.17, y - 0.03, -0.16], [0.17, y + 0.12, 0.16], C, 0.07, s1);
      B([-0.09, y - 0.06, 0.1], [0.09, y + 0.03, 0.44], C, 0.035);
      for (const x of [-0.07, 0.07]) B([x - 0.02, y - 0.09, 0.3], [x + 0.02, y - 0.05, 0.4], wh, 0.01, s0);
      for (const x of [-0.05, 0.05]) B([x - 0.025, y + 0.1, 0.06], [x + 0.025, y + 0.15, 0.11], bk, 0.02, s0); break;
    // police cap: crown, black visor, badge
    case 'peaked':
      Y([0, y - 0.02, 0], 0.17, 0.13, C, { r1: 0.19 });
      B([-0.15, y - 0.01, 0.08], [0.15, y + 0.02, 0.28], bk, 0.015);
      B([-0.03, y + 0.04, 0.17], [0.03, y + 0.09, 0.2], hex(PAL.yellow), 0.01, s0);
      stud(y + 0.11); break;
    case 'bike-helmet':
      B([-0.19, y - 0.02, -0.22], [0.19, y + 0.15, 0.2], C, 0.09, s1);
      B([-0.03, y + 0.12, -0.2], [0.03, y + 0.19, 0.18], Tm, 0.02); break;
    case 'antenna':
      Y([0, y - 0.03, 0], 0.17, 0.07, C);
      for (const sx of [-1, 1]) { Y([0.08 * sx, y + 0.04, 0], 0.015, 0.3, C, undefined, max(6, cy >> 1)); B([0.08 * sx - 0.06, y + 0.32, -0.06], [0.08 * sx + 0.06, y + 0.44, 0.06], Tm, 0.05); } break;
    case 'jockey':
      B([-0.17, y - 0.03, -0.16], [0.17, y + 0.13, 0.16], C, 0.08, s1);
      B([-0.14, y - 0.01, 0.1], [0.14, y + 0.02, 0.28], C, 0.015);
      stud(y + 0.13, Tm); break;
    // ranger campaign hat: wide flat brim, pinched crown
    case 'flat-brim':
      Y([0, y - 0.01, 0], 0.31, 0.025, C);
      Y([0, y + 0.01, 0], 0.15, 0.19, C, { r1: 0.07 });
      Y([0, y + 0.01, 0], 0.152, 0.035, Tm, { noTop: true }); break;
    // wide brim curling up, creased crown
    case 'cowboy':
      Y([0, y - 0.01, 0], 0.32, 0.03, C);
      for (const sx of [-1, 1]) B([0.24 * sx - 0.07, y + 0.01, -0.12], [0.24 * sx + 0.07, y + 0.08, 0.12], C, 0.03);
      B([-0.14, y + 0.01, -0.13], [0.14, y + 0.21, 0.13], C, 0.06);
      B([-0.03, y + 0.17, -0.13], [0.03, y + 0.22, 0.13], mul(C, 0.8), 0.02, s0); break;
    // flamingo: cap with a dark hooked beak
    case 'beak':
      B([-0.17, y - 0.03, -0.16], [0.17, y + 0.13, 0.16], C, 0.08, s1);
      B([-0.05, y - 0.04, 0.12], [0.05, y + 0.04, 0.34], bk, 0.025);
      B([-0.04, y - 0.1, 0.28], [0.04, y - 0.02, 0.36], bk, 0.02, s0); break;
    // ninja: band round the head, knot tails behind
    case 'headband':
      Y([0, y - 0.1, 0], 0.168, 0.07, C, { noTop: true });
      B([-0.03, y - 0.1, -0.3], [0.03, y - 0.03, -0.16], C, 0.015);
      B([0.02, y - 0.16, -0.32], [0.07, y - 0.09, -0.2], C, 0.015); break;
    default:
      B([-0.17, y - 0.03, -0.16], [0.17, y + 0.1, 0.16], C, 0.06);
  }
}

// one brick figure in part space: torso part (hip, torso with uniform print, head with face print, hat, arms,
// mitten hands, held item) and two legs (pivot at the hip)
function figureGeo(g, D, team, parts, item, face, cargo, attIdx) {
  const C = team.colors, skin = hex(C.skin), shirt = hex(C.shirt), pants = hex(PAL.black), shoe = hex('#2B2E33');
  const s = D.seg, l = D.limb, uni = cellUV(...teamCell(team.id)), fc = cellUV(...FACE_CELL[face]);
  const itemSide = attIdx % 2 === 0 ? 1 : -1;
  g.setPart(parts[0]);
  g.setArm(0, 0, 0, 0);
  g.setGloss(0.24);
  g.rbox([-0.19, -0.04, -0.11], [0.19, 0.07, 0.11], pants, 0.02, l);
  g.setGloss(0.26);
  g.rbox([-0.2, 0.07, -0.12], [0.2, 0.55, 0.12], shirt, 0.03, s, { print: uni, printBack: cellUV(...backCell(team.id)) });
  g.scyl([0, 0.55, 0], 0.07, 0.06, max(6, D.cyl >> 1), skin);
  g.rbox([-0.155, 0.6, -0.14], [0.155, 0.9, 0.14], skin, 0.07, D.head, { print: fc });
  g.setGloss(0.62);
  hatGeo(g, team.hat, C.hat, C.trim, 0.9, D);
  const mx = (sx, a, b) => (sx > 0 ? [a, b] : [-b, -a]);
  for (const sx of [1, -1]) {
    g.setGloss(0.26);
    g.setArm(sx * 0.245, 0.375, 0, attIdx * 2 + (sx > 0 ? 1 : 2));
    const [x0, x1] = mx(sx, 0.2, 0.29);
    g.rbox([x0, 0.31, -0.06], [x1, 0.44, 0.4], shirt, 0.025, l);
    g.rbox([x0 - 0.008, 0.29, 0.38], [x1 + 0.008, 0.45, 0.51], skin, 0.035, D.hand);
    if (item && sx === itemSide) {
      g.setGloss(0.5);
      const start = g.p.length, ic = hex(ITEM_COL[item]);
      if (item === 'towel') {
        const [a0, a1] = mx(sx, 0.27, 0.33), [b0, b1] = mx(sx, 0.275, 0.325);
        g.rbox([a0, 0.06, 0.4], [a1, 0.44, 0.52], ic, 0.02, l);
        g.rbox([b0, 0.12, 0.395], [b1, 0.16, 0.525], hex(PAL.red), 0.01, 0);
      } else if (item === 'mat') { const [a0, a1] = mx(sx, 0.28, 0.32); g.rbox([a0, 0.12, 0.3], [a1, 0.46, 0.62], ic, 0.015, l); }
      else if (item === 'soap') { const [a0, a1] = mx(sx, 0.24, 0.37); g.rbox([a0, 0.44, 0.41], [a1, 0.52, 0.53], ic, 0.03, D.hand); }
      else { const [a0, a1] = mx(sx, 0.23, 0.37); g.rbox([a0, 0.32, 0.4], [a1, 0.46, 0.55], ic, 0.06, D.hand); }
      cargo.push({ slot: ITEM_ORDER.indexOf(item), start, count: g.p.length - start });
    }
  }
  g.setArm(0, 0, 0, 0);
  g.setGloss(0.24);
  for (let k = 0; k < 2; k++) {
    g.setPart(parts[1 + k]);
    const x0 = k === 0 ? 0.015 : -0.175;
    g.rbox([x0, -0.55, -0.085], [x0 + 0.16, -0.02, 0.085], pants, 0.025, l);
    g.rbox([x0 - 0.01, -0.63, -0.07], [x0 + 0.17, -0.55, 0.17], shoe, 0.025, l);
  }
}

export function buildKartGeo(THREE, teamId, D = DETAIL) {
  const team = TEAM_BY_ID[teamId];
  const C = team.colors, div = DIVISIONS[team.div];
  const g = new Geo(), wg = new Geo();
  const tub = hex(C.tub), trim = hex(C.trim), inner = mix(hex(C.tub), [1, 1, 1], 0.7), iron = hex(PAL.darkGrey), seg = max(12, D.cyl);
  // --- body: a studded chassis plate, the tub bowl (one moulded part), its rim and feet
  g.setPart(BODY);
  g.setGloss(0.62);
  g.rbox([-0.5, 0.26, -0.8], [0.5, 0.38, 0.8], iron, 0.02, D.limb);
  if (D.stud) for (const z of [-0.7, 0.7]) for (const x of [-0.4, -0.2, 0, 0.2, 0.4]) g.stud([x, 0.38, z], 0.05, 0.03, max(6, D.stud >> 1), iron);
  g.setGloss(0.78);
  for (const z of [-0.6, 0.6]) g.rbox([-0.6, 0.27, z - 0.045], [0.6, 0.33, z + 0.045], hex(PAL.lightGrey), 0.02, D.limb);
  const L = 0.86, W = 0.42, y0 = 0.42, y1 = 1.0;
  g.setGloss(0.62);
  loft(g, [[W * 0.62, L * 0.7, y0 - 0.02], [W * 0.8, L * 0.84, y0 + 0.06], [W * 0.93, L * 0.95, y0 + 0.28], [W, L, y1]], seg, tub, true);
  g.setGloss(0.92);
  loft(g, [[W * 0.66, L * 0.74, y0 + 0.14], [W * 0.8, L * 0.84, y0 + 0.5], [W * 0.84, L * 0.88, y1 - 0.02]], seg, inner, false);
  // solid enamel floor cap (+Y CCW winding) so empty fallback tubs close cleanly instead of exposing the chassis beneath
  const UP = [0, 1, 0], qd = (a, b, c, d, N) => { g.triN(a, b, c, N, N, N, trim); g.triN(a, c, d, N, N, N, trim); };
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * PI * 2, a1 = ((i + 1) / seg) * PI * 2, fy = y0 + 0.14;
    g.triN([0, fy, 0], [sin(a0) * W * 0.66, fy, cos(a0) * L * 0.74], [sin(a1) * W * 0.66, fy, cos(a1) * L * 0.74], UP, UP, UP, inner);
  }
  // rim: a flat glazed ring with studs on top
  const ring = (rx, rz) => Array.from({ length: seg }, (_, i) => { const a = (i / seg) * PI * 2; return [sin(a) * rx, cos(a) * rz]; });
  const o = ring(W * 1.07, L * 1.05), n = ring(W * 0.84, L * 0.88), yr = y1 + 0.05;
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg, oi = o[i], oj = o[j], ni = n[i], nj = n[j];
    qd([oi[0], yr, oi[1]], [oj[0], yr, oj[1]], [nj[0], yr, nj[1]], [ni[0], yr, ni[1]], UP);
    const mx = ni[0] + nj[0], mz = ni[1] + nj[1], ml = hypot(mx, mz) || 1, IN = [-mx / ml, 0, -mz / ml];
    qd([ni[0], y1 - 0.03, ni[1]], [ni[0], yr, ni[1]], [nj[0], yr, nj[1]], [nj[0], y1 - 0.03, nj[1]], IN);
    const nx = oi[0] + oj[0], nz = oi[1] + oj[1], nl = hypot(nx, nz) || 1, N = [nx / nl, 0, nz / nl];
    qd([oi[0], y1 - 0.02, oi[1]], [oj[0], y1 - 0.02, oj[1]], [oj[0], yr, oj[1]], [oi[0], yr, oi[1]], N);
  }
  if (D.stud) for (let i = 0; i < 14; i++) {
    const a = (i / 14) * PI * 2 + 0.11;
    g.stud([sin(a) * W * 0.955, yr, cos(a) * L * 0.965], 0.045, 0.03, max(6, D.stud >> 1), trim);
  }
  // claw feet (Traditional) or a moulded skirt
  g.setGloss(div.id === 'traditional' ? 0.78 : 0.62);
  if (div.id === 'traditional') for (const [x, z] of [[0.3, 0.6], [-0.3, 0.6], [0.3, -0.6], [-0.3, -0.6]]) g.rbox([x - 0.07, 0.36, z - 0.07], [x + 0.07, 0.5, z + 0.07], trim, 0.04, D.hand);
  else g.rbox([-0.36, 0.36, -0.7], [0.36, 0.47, 0.7], mul(tub, 0.85), 0.04, D.limb);
  // inset wrap-around push handles: identical envelope to crew3d.js (<= 0.9173 m < 0.95 m across full roll, pitch and drift yaw)
  g.setGloss(0.78);
  const bar = hex(PAL.lightGrey), barStart = g.p.length;
  for (const [x0, y0b, z0, x1, y1b, z1, bev] of PUSH_HANDLES) g.rbox([x0, y0b, z0], [x1, y1b, z1], bar, bev ? 0.015 : 0.01, bev ? D.limb : 0);
  const barCount = g.p.length - barStart;
  // team colour band down each side
  g.setGloss(0.62);
  for (const sx of [-1, 1]) g.rbox([sx * (W + 0.015) - 0.025, 0.7, -0.38], [sx * (W + 0.015) + 0.025, 0.8, 0.38], hex(C.flag), 0.015, D.limb);
  // --- wheels: matte rubber tyre and glossy hub (pivot at the hub)
  WHEEL.forEach((p) => {
    g.setPart(p);
    g.setGloss(0.14);
    g.xcyl([0, 0, 0], 0.3, 0.075, seg, hex('#26262C'));
    g.setGloss(0.78);
    g.xcyl([0, 0, 0], 0.18, 0.085, seg, hex(PAL.lightGrey), trim);
  });
  // --- flag on a pole (pivot at the pole base on the rim)
  g.setPart(FLAG);
  g.setGloss(0.78);
  g.scyl([0, 0, 0], 0.025, 1.25, max(6, D.cyl >> 1), hex(PAL.lightGrey));
  g.setGloss(0.62);
  g.rbox([-0.012, 0.85, -0.56], [0.012, 1.2, 0], hex(C.flag), 0.008, min(1, D.limb));
  // --- rubber duck on the rim
  g.setPart(DUCK);
  g.setGloss(0.62);
  const yel = hex(PAL.yellow);
  g.rbox([-0.08, 0, -0.1], [0.08, 0.13, 0.09], yel, 0.06, D.hand);
  g.rbox([-0.055, 0.12, -0.01], [0.055, 0.23, 0.1], yel, 0.05, D.hand);
  g.rbox([-0.03, 0.16, 0.09], [0.03, 0.19, 0.15], hex(PAL.orange), 0.012, min(1, D.limb));
  // --- captain (sits in the tub; torso pivot at the seat)
  g.setPart(CAP_T);
  g.setGloss(0.26);
  g.rbox([-0.2, 0, -0.13], [0.2, 0.45, 0.13], hex(C.cap), 0.03, D.seg, { print: cellUV(...teamCell(team.id)), printBack: cellUV(...backCell(team.id)) });
  g.setPart(CAP_H);
  g.rbox([-0.15, 0.02, -0.14], [0.15, 0.31, 0.14], hex(C.skin), 0.07, D.head, { print: cellUV(...FACE_CELL.grit) });
  g.setGloss(0.62);
  hatGeo(g, team.hat, C.hat, C.trim, 0.31, D);
  g.setGloss(0.26);
  for (const part of [CAP_LA, CAP_RA]) {
    g.setPart(part);
    g.rbox([-0.045, -0.05, 0], [0.045, 0.06, 0.37], hex(C.cap), 0.02, D.limb);
    g.rbox([-0.055, -0.06, 0.35], [0.055, 0.07, 0.47], hex(C.skin), 0.035, D.hand);
  }
  // --- attendants
  const cargo = [], faces = ['smile', 'shout', 'grin', 'smile'];
  ATT.forEach((parts, i) => figureGeo(g, D, team, parts, ITEM_ORDER[i], faces[i], cargo, i));
  // --- water surface (its own see-through mesh, same part palette)
  wg.setPart(WATER);
  const wcol = hex(PAL.transLightBlue);
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * PI * 2, a1 = ((i + 1) / seg) * PI * 2;
    wg.triN([sin(a0) * W * 0.84, 0, cos(a0) * L * 0.88], [sin(a1) * W * 0.84, 0, cos(a1) * L * 0.88], [0, 0, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], wcol);
  }
  const geo = g.build(THREE, { parts: true, gloss: true, arms: true });
  geo.userData.cargo = cargo;
  geo.userData.pushBars = { start: barStart, count: barCount };
  return { geo, water: wg.build(THREE, { parts: true }) };
}

// Each KartView owns both geometries. Collapse only the missing node's triangles to a point,
// including painted trim. The caster shares farGeo, so it sees the very same vertex change.
// No extra part, draw, shader branch or per-frame upload. Save the exact floats on loss.
function syncCargo(geo, items) {
  const pos = geo.attributes.position;
  for (const node of geo.userData.cargo) {
    const missing = items?.[ITEM_ORDER[node.slot]] === false;
    if (missing === !!node.saved) continue;
    const { start, count } = node;
    if (missing) {
      node.saved = pos.array.slice(start, start + count);
      pos.array.fill(0, start, start + count);
    } else {
      pos.array.set(node.saved, start);
      node.saved = null;
    }
    pos.addUpdateRange(start, count);
    pos.needsUpdate = true;
  }
}

// soft contact shadows under each pusher's supporting foot, for all tubs in one instanced draw
export class FootBlobs {
  constructor(THREE, cap = 64) {
    const g = tagOwner(new THREE.PlaneGeometry(0.66, 0.66), OWNERS.SESSION); g.rotateX(-PI / 2);
    this.alphaArr = new Float32Array(cap);
    this.alphaAttr = new THREE.InstancedBufferAttribute(this.alphaArr, 1);
    g.setAttribute('aAlpha', this.alphaAttr);
    const mat = tagOwner(new THREE.ShaderMaterial({
      uniforms: { uBaseA: { value: 0.42 } },
      vertexShader: 'attribute float aAlpha;varying vec2 vP;varying float vA;void main(){vP=position.xz*3.0303;vA=aAlpha;vec4 mv=vec4(position,1.0);\n#ifdef USE_INSTANCING\nmv=instanceMatrix*mv;\n#endif\ngl_Position=projectionMatrix*modelViewMatrix*mv;}',
      fragmentShader: 'uniform float uBaseA;varying vec2 vP;varying float vA;void main(){float r=length(vP);if(r>1.0)discard;float t=clamp((r-0.0625)/0.9375,0.0,1.0);float a=(t<0.55?mix(1.0,0.75,t/0.55):mix(0.75,0.0,(t-0.55)/0.45))*vA*uBaseA;if(a<0.004)discard;gl_FragColor=vec4(0.0,0.0,0.0,a);}',
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    }), OWNERS.SESSION);
    this.mesh = new THREE.InstancedMesh(g, mat, cap);
    this.mesh.renderOrder = 1; this.mesh.frustumCulled = false; this.mesh.count = 0;
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.p = new THREE.Vector3();
    this.s = new THREE.Vector3(); this.nv = new THREE.Vector3(); this.up = new THREE.Vector3(0, 1, 0);
    this.prev = new Float64Array(cap * 8); this.max = cap;
  }
  dispose() {
    disposeOnce(this.mesh?.geometry, [OWNERS.SESSION]);
    disposeOnce(this.mesh?.material, [OWNERS.SESSION]);
  }
  set(views) {
    this.mesh.material.uniforms.uBaseA.value = shadowsOn() ? 0.3 : 0.44;
    const pr = this.prev, al = this.alphaArr, oc = this.mesh.count;
    let n = 0, md = false, ad = false;
    for (let vi = 0; vi < views.length; vi++) {
      const v = views[vi];
      if (!v || !v.mesh?.visible || !v.shadow?.visible) continue;
      const fd = v.mat?.uniforms?.uFade?.value ?? 0;
      if (fd >= 0.5) continue;
      const vf = max(0, 1 - fd * 2), f = v.feet, fm = v.footMeta;
      for (let i = 0; i < 4 && n < this.max; i++) {
        const mo = i * 4, st = fm ? fm[mo + 3] : 1, a = st * vf;
        if (a <= 0.02) continue;
        const nx = fm ? fm[mo] : 0, ny = fm ? fm[mo + 1] : 1, nz = fm ? fm[mo + 2] : 0;
        const x = f[i * 3] + nx * 0.012, y = f[i * 3 + 1], z = f[i * 3 + 2] + nz * 0.012, sc = 0.88 + (1 - st) * 0.24, o = n * 8;
        if (n >= oc || pr[o] !== x || pr[o + 1] !== y || pr[o + 2] !== z || pr[o + 3] !== nx || pr[o + 4] !== ny || pr[o + 5] !== nz || pr[o + 6] !== sc) {
          this.q.setFromUnitVectors(this.up, this.nv.set(nx, ny, nz));
          this.m.compose(this.p.set(x, y, z), this.q, this.s.set(sc, 1, sc));
          this.mesh.setMatrixAt(n, this.m);
          pr[o] = x; pr[o + 1] = y; pr[o + 2] = z; pr[o + 3] = nx; pr[o + 4] = ny; pr[o + 5] = nz; pr[o + 6] = sc;
          md = true;
        }
        if (n >= oc || pr[o + 7] !== a) { al[n] = a; pr[o + 7] = a; ad = true; }
        n++;
      }
    }
    if (n !== oc) { this.mesh.count = n; md = ad = true; }
    if (md) this.mesh.instanceMatrix.needsUpdate = true;
    if (ad) this.alphaAttr.needsUpdate = true;
  }
}

const SL = { minY: 0, cx: 0, cz: 0, lowX: 0, lowZ: 0 }, SR = { minY: 0, cx: 0, cz: 0, lowX: 0, lowZ: 0 };
const ORX = 1.45, ORZ = 1.65, STC = 0.30, s01 = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

function sampleSole(e, hx, hy, hz, rx, ry, rz, b, s, o) {
  const cx = cos(rx), sx = sin(rx), cy = cos(ry), sy = sin(ry), cz = cos(rz), sz = sin(rz);
  const r00 = cy * cz + sy * sx * sz, r01 = -cy * sz + sy * sx * cz, r02 = sy * cx, r10 = cx * sz, r11 = cx * cz, r12 = -sx;
  const r20 = -sy * cz + cy * sx * sz, r21 = sy * sz + cy * sx * cz, r22 = cy * cx;
  const ly = b.soleY, x0 = s * b.footIn, x1 = s * b.footOut, z0 = b.heelZ, z1 = b.toeZ;
  let mn = Infinity, lx0 = 0, lz0 = 0, tx = 0, tz = 0;
  for (let a = 0; a < 2; a++) for (let k = 0; k < 2; k++) {
    const lx = a ? x1 : x0, lz = k ? z1 : z0;
    const bx = hx + r00 * lx + r01 * ly + r02 * lz, by = hy + r10 * lx + r11 * ly + r12 * lz, bz = hz + r20 * lx + r21 * ly + r22 * lz;
    const wx = e[0] * bx + e[4] * by + e[8] * bz + e[12], wy = e[1] * bx + e[5] * by + e[9] * bz + e[13], wz = e[2] * bx + e[6] * by + e[10] * bz + e[14];
    if (wy < mn) { mn = wy; lx0 = wx; lz0 = wz; }
    tx += wx; tz += wz;
  }
  o.minY = mn; o.lowX = lx0; o.lowZ = lz0; o.cx = tx * 0.25; o.cz = tz * 0.25;
}

function sampleFootGround(tr, c, p, k, wx, wz) {
  const gn = p.gn, ny = gn ? (gn[1] || 1) : 1, hp = gn ? p.groundY - (gn[0] * (wx - p.x) + gn[2] * (wz - p.z)) / ny : p.groundY;
  if (!tr) { c.h = hp; c.nx = gn ? gn[0] : 0; c.ny = ny; c.nz = gn ? gn[2] : 0; return c; }
  const ks = k.s ?? 0;
  if (c.tr === tr && abs(c.x - wx) < 0.005 && abs(c.z - wz) < 0.005 && abs(c.s - ks) < 0.05) return c;
  const h = tr.heightOnly(wx, wz, ks, 8), hs = tr._sd[0];
  c.tr = tr; c.x = wx; c.z = wz; c.s = ks; c.h = h;
  if (abs(h - hp) > 0.025) {
    const hx = tr.heightOnly(wx + 0.35, wz, hs, 6) - tr.heightOnly(wx - 0.35, wz, hs, 6);
    const hz = tr.heightOnly(wx, wz + 0.35, hs, 6) - tr.heightOnly(wx, wz - 0.35, hs, 6);
    const gl = hypot(hx, 0.7, hz) || 1;
    c.nx = -hx / gl; c.ny = 0.7 / gl; c.nz = -hz / gl;
  } else { c.nx = gn ? gn[0] : 0; c.ny = ny; c.nz = gn ? gn[2] : 0; }
  return c;
}

const GP = { x: 0, y: 0, z: 0, dist: 0, exact: false };
function solveGripSeg(sx, sy, sz, L, A, B, pref, o) {
  const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2];
  const fx = A[0] - sx, fy = A[1] - sy, fz = A[2] - sz;
  const a = dx * dx + dy * dy + dz * dz, b = 2 * (fx * dx + fy * dy + fz * dz), c = fx * fx + fy * fy + fz * fz - L * L;
  if (a < 1e-8) { o.x = A[0]; o.y = A[1]; o.z = A[2]; o.dist = hypot(fx, fy, fz); o.exact = false; return; }
  const disc = b * b - 4 * a * c;
  if (disc >= 0) {
    const sq = sqrt(disc), t1 = (-b - sq) / (2 * a), t2 = (-b + sq) / (2 * a);
    let t = -1;
    if (pref > 0) { if (t2 >= 0 && t2 <= 1) t = t2; else if (t1 >= 0 && t1 <= 1) t = t1; }
    else { if (t1 >= 0 && t1 <= 1) t = t1; else if (t2 >= 0 && t2 <= 1) t = t2; }
    if (t >= 0) { o.x = A[0] + t * dx; o.y = A[1] + t * dy; o.z = A[2] + t * dz; o.dist = L; o.exact = true; return; }
  }
  const t = max(0, min(1, -b / (2 * a)));
  o.x = A[0] + t * dx; o.y = A[1] + t * dy; o.z = A[2] + t * dz;
  o.dist = hypot(o.x - sx, o.y - sy, o.z - sz); o.exact = false;
}
function solveGripRail(sx, sy, sz, L, segs) {
  let bx = 0, by = 0, bz = 0, bd = Infinity;
  for (let j = 0; j < segs.length; j++) {
    const [A, B, pref] = segs[j];
    solveGripSeg(sx, sy, sz, L, A, B, pref, GP);
    if (GP.exact) return GP;
    const err = abs(GP.dist - L);
    if (err < bd) { bd = err; bx = GP.x; by = GP.y; bz = GP.z; }
  }
  GP.x = bx; GP.y = by; GP.z = bz; GP.exact = false;
  return GP;
}
// Exact CPU mirror of brickmat.js/shadows.js armVsBody ZYX rigid shoulder rotation (used by geometry checks).
export function evalArmVertex(lx, ly, lz, shX, shY, shZ, rx, ry, rz) {
  let qx = lx - shX, qy = ly - shY, qz = lz - shZ;
  const cx = cos(rx), sx = sin(rx), cy = cos(ry), sy = sin(ry), cz = cos(rz), sz = sin(rz);
  let t = qy * cx - qz * sx; qz = qy * sx + qz * cx; qy = t;
  t = qx * cy + qz * sy; qz = -qx * sy + qz * cy; qx = t;
  t = qx * cz - qy * sz; qy = qx * sz + qy * cz; qx = t;
  return [shX + qx, shY + qy, shZ + qz];
}

export class KartView {
  constructor(THREE, teamId, opts = {}) {
    this.THREE = THREE;
    // Bind division once in constructor (CD-WF4-01: never read k.stats.div in update, safe for preview/ghost/podium mocks)
    const divId = TEAM_BY_ID[teamId]?.div || 'stock';
    this.capGal = DIVISIONS[divId]?.capGal || 38;
    this.divPose = divId === 'traditional'
      ? { leanBias: 0.14, flightMul: 0.78 }
      : divId === 'modified'
        ? { leanBias: 0.19, flightMul: 1.22 }
        : { leanBias: 0.06, flightMul: 1.0 };
    // the Blender crews when their pack is loaded, else the crews built in code;
    // Low uses LOD 2 (with restored torso print atlas UVs) for both hero and rivals to stay inside per-asset budgets
    const pk = crewReady() && buildCrewGeo(THREE, teamId, LOD[0]), pf = pk && buildCrewGeo(THREE, teamId, LOD[1]), packed = !!(pk && pf);
    const near = packed ? pk : buildKartGeo(THREE, teamId, DETAIL), far = packed ? pf : buildKartGeo(THREE, teamId, FAR);
    this.near = tagOwner(near.geo, OWNERS.VIEW); this.farGeo = tagOwner(far.geo, OWNERS.VIEW); far.water.dispose();
    this.pv = packed ? packPivots() : LEGACY_PIVOTS;
    const ghost = opts.ghost ? { transparent: true, alpha: 0.42, depthWrite: false } : {};
    this.mat = tagOwner(partMat({ map: packed ? crewAtlas() : printAtlas(THREE), decal: true, vertGloss: true, ...ghost }), OWNERS.VIEW);
    this.mesh = new THREE.Mesh(this.near, this.mat);
    // Vertices are stored relative to different pivots. Bound every rigid pose for both
    // the chase and the sun camera, keeping the original centres for transparent sorting.
    // |part(p) - centre| <= |translation| + scale * (radius + |centre|) + |centre|.
    for (const geometry of [this.near, this.farGeo, near.water]) {
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      const sphere = geometry.boundingSphere, c = sphere.center.length();
      sphere.radius = 2.6 + 1.25 * (sphere.radius + c) + c;
    }
    this.mesh.matrixAutoUpdate = false;
    // see-through water on Medium/High; opaque depth-to-sky sheen (WATER_LITE) on Low, same part palette
    // double-sided: the exported sheet faces down, so one-sided it was culled from above and every tub looked empty
    const wm = tagOwner(partMat({ side: THREE.DoubleSide, ...(clearWater || opts.ghost ? { transparent: true, alpha: opts.ghost ? 0.3 : 0.86, depthWrite: false, gloss: 0.78, water: !opts.ghost } : { gloss: 0.78, waterOpaque: true }) }), OWNERS.VIEW);
    // the water steps aside with its tub
    wm.uniforms.uParts = this.mat.uniforms.uParts; wm.uniforms.uFade = this.mat.uniforms.uFade;
    if (wm.uniforms.uWExt) wm.uniforms.uWExt.value.set(this.pv.bowl.rxW, this.pv.bowl.rzW);
    this.water = new THREE.Mesh(tagOwner(near.water, OWNERS.VIEW), wm);
    this.water.renderOrder = 3;
    this.mesh.add(this.water);
    this._disposed = false;
    // callers dispose `geo` (or call view.dispose()) when the tub leaves the scene
    this.geo = { dispose: () => this.dispose() };
    if (!opts.ghost) {
      this.mesh.userData.caster = true;
      this.mesh.userData.depthMat = tagOwner(partDepthMat(THREE, this.mat.uniforms.uParts, MAX_PARTS, this.mat.uniforms.uArm), OWNERS.VIEW);
      this.mesh.userData.depthGeo = this.farGeo;
    }
    this.wheelA = 0; this.roll = 0; this.pitch = 0; this.driftVis = 0; this.circleA = 0;
    this.wasAir = false; this.airVy = 0; this.landT = 0; this.landDur = 0.085; this.landAmp = 0;
    this.cargoMask = -1;
    // smoothed acceleration; water spring [x, vx, z, vz]
    this.vPrev = null; this.acc = 0; this.slosh = [0, 0, 0, 0];
    // world position and local surface normal/strength under each pusher's supporting foot, for FootBlobs
    this.feet = new Float32Array(12);
    this.footMeta = new Float32Array(16);
    this.footCache = [0, 1, 2, 3].map(() => ({ tr: null, x: 1e9, z: 1e9, s: -1, h: 0, nx: 0, ny: 1, nz: 0 }));
    const M4 = THREE.Matrix4, Q = THREE.Quaternion, E = THREE.Euler, V = THREE.Vector3;
    this.tmp = { m: new M4(), inv: new M4(), q: new Q(), qa: new Q(), e: new E(), ea: new E(), v: new V(), v2: new V(), v3: new V(), s: new V(1, 1, 1), body: new Q(), spin: new Q(), up: new V(0, 1, 0) };
    // soft contact shadow + team/player ground ring (and player outline) combined in one anti-aliased quad draw
    const sg = tagOwner(new THREE.PlaneGeometry(2, 2), OWNERS.VIEW);
    sg.rotateX(-PI / 2);
    const sm = tagOwner(new THREE.ShaderMaterial({
      uniforms: {
        uBlobA: { value: 0.4 },
        uRingCol: { value: new THREE.Color(PLAYER_GOLD) },
        uRingA: { value: 0 },
        uRingR: { value: new THREE.Vector2(0, 0) },
        uOutA: { value: 0 },
        uOutR: { value: new THREE.Vector2(0.8, 0.98) },
      },
      vertexShader: 'varying vec2 vP; void main(){vP=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: `varying vec2 vP;
uniform float uBlobA;uniform vec3 uRingCol;uniform float uRingA;uniform vec2 uRingR;uniform float uOutA;uniform vec2 uOutR;
void main(){
float r=length(vP);
if(r>1.02)discard;
float t=clamp((r-0.0625)/0.9375,0.0,1.0);
float ba=t<0.55?mix(1.0,0.75,t/0.55):mix(0.75,0.0,(t-0.55)/0.45);
vec3 col=vec3(0.0);float a=ba*uBlobA;float aa=max(fwidth(r),0.005);
if(uOutA>0.0){float oa=smoothstep(uOutR.x-aa,uOutR.x+aa,r)*(1.0-smoothstep(uOutR.y-aa,uOutR.y+aa,r))*uOutA;float na=oa+a*(1.0-oa);col=na>1e-4?(vec3(0.1176,0.1059,0.0941)*oa+col*a*(1.0-oa))/na:col;a=na;}
if(uRingA>0.0){float ra=smoothstep(uRingR.x-aa,uRingR.x+aa,r)*(1.0-smoothstep(uRingR.y-aa,uRingR.y+aa,r))*uRingA;float na=ra+a*(1.0-ra);col=na>1e-4?(uRingCol*ra+col*a*(1.0-ra))/na:col;a=na;}
if(a<0.003)discard;
gl_FragColor=vec4(col,a);
}`,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    }), OWNERS.VIEW);
    this.shadow = new THREE.Mesh(sg, sm);
    this.shadow.scale.set(1.3, 1, 1.9);
    this.shadow.renderOrder = 2;
  }
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    disposeOnce(this.near);
    disposeOnce(this.farGeo);
    disposeOnce(this.mat);
    disposeOnce(this.mesh?.userData?.depthMat);
    disposeTree(this.mesh);
    disposeTree(this.shadow);
  }
  // the player's tub in a pack: a team-colour ring on the road around it (outlined in black), and a small marker
  // just over the captain's hat (a marker any higher lands on the rival ahead in the chase view)
  showMarker(teamId) {
    // Tall hats (visitor antenna tips at ~2.13 m) raise the marker base from 2.2 m to 2.44 m so the 0.36 m outline
    // cone clears both tips across full-lock lean, roll, and low bob while keeping the marker tight above the captain.
    const y = this.markerY = TEAM_BY_ID[teamId]?.hat === 'antenna' ? 2.44 : 2.2;
    if (this.marker) { this.marker.position.y = y; this.showRing(teamId); return; }
    const T = this.THREE, cone = (r, h, o) => new T.Mesh(tagOwner(new T.ConeGeometry(r, h, 4).rotateX(PI).rotateY(PI / 4), OWNERS.VIEW), tagOwner(new T.MeshBasicMaterial({ fog: false, ...o }), OWNERS.VIEW));
    // the player's arrow and ring are one fixed gold whatever the team, so no rival's ring can outshine them
    this.marker = cone(0.17, 0.28, { color: new T.Color(PLAYER_GOLD) });
    this.marker.add(cone(0.22, 0.36, { color: 0x1e1b18, side: T.BackSide }));
    this.marker.position.set(0, y, 0);
    this.mesh.add(this.marker);
    this.showRing(teamId);
  }
  // a team-colour ring on the contact-shadow plane (an ellipse through its 1.3 × 1.9 m scale): bold and outlined for
  // the player; rivals get a slim, fainter one so their tubs read through the crews ahead in a pack
  showRing(teamId, rival = false, bright = false) {
    const THREE = this.THREE, C = TEAM_BY_ID[teamId].colors, u = this.shadow.material.uniforms;
    // (a rival's ring is its flag colour washed 40% toward grey, so no rival ring outshines the player's)
    const rc = new THREE.Color(rival ? C.flag : PLAYER_GOLD); if (rival) rc.lerp(new THREE.Color(0x8a8f96), 0.4);
    u.uRingCol.value.copy(rc);
    u.uRingA.value = rival ? (bright ? 0.85 : 0.55) : 0.97;
    u.uRingR.value.set(rival ? (bright ? 0.85 : 0.87) : 0.82, rival ? (bright ? 0.91 : 0.9) : 0.96);
    u.uOutA.value = rival ? 0 : 0.55;
    if (!rival) this.showCharge();
  }
  // Dedicated player slide charge arc: fills from tail toward nose with authoritative Warm (0.85) and Hot (1.9)
  // structural notches and width steps so stages read without hue (works in pack and solo without pack marker).
  showCharge() {
    if (this.charge) return;
    const THREE = this.THREE;
    const cm = tagOwner(new THREE.ShaderMaterial({
      uniforms: { uFill: { value: 0 }, uWarm: { value: WARM_T / HOT_T }, uStage: { value: 0 }, uCol: { value: new THREE.Color() }, uA: { value: 0 } },
      vertexShader: 'varying vec2 vP; void main(){vP=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: `uniform float uFill;uniform float uWarm;uniform float uStage;uniform vec3 uCol;uniform float uA;varying vec2 vP;
void main(){
float ang=abs(atan(vP.x,-vP.y))/3.14159265;
if(ang>uFill)discard;
float r=length(vP);float rMax=uStage>=1.5?1.18:uStage>=0.5?1.15:1.12;
if(r>rMax)discard;
bool wn=abs(ang-uWarm)<0.022;
bool hn=uStage>=1.5&&(abs(ang-0.84)<0.02||abs(ang-0.93)<0.02);
bool rim=r<1.024||r>rMax-0.024;
vec3 col=(wn||hn||rim)?vec3(0.08,0.14,0.22):uCol;
if(!rim&&!wn&&!hn&&uStage>=1.5&&r>1.08&&r<1.12)col=mix(col,vec3(1.0),0.45);
gl_FragColor=vec4(col,uA);
}`,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    }), OWNERS.VIEW);
    this.charge = new THREE.Mesh(tagOwner(new THREE.RingGeometry(1.0, 1.18, 48).rotateX(-PI / 2), OWNERS.VIEW), cm);
    this.charge.position.y = 0.012; this.charge.renderOrder = 3; this.charge.visible = false;
    this.shadow.add(this.charge);
  }
  setPart(i, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const t = this.tmp;
    // Fail open if a new pose exceeds the envelope (including a small rounding margin).
    if (x * x + y * y + z * z > 2.5 * 2.5 || max(abs(sx), abs(sy), abs(sz)) > 1.2) {
      this.mesh.frustumCulled = this.water.frustumCulled = false;
    }
    t.e.set(rx, ry, rz, 'YXZ');
    t.q.setFromEuler(t.e);
    t.v.set(x, y, z); t.s.set(sx, sy, sz);
    this.mat.uniforms.uParts.value[i].compose(t.v, t.q, t.s);
  }
  setArm(slot, rx = 0, ry = 0, rz = 0) {
    this.mat.uniforms.uArm.value[slot].set(rx, ry, rz);
  }
  // k: kart sim state (interpolated pose passed separately), dt: frame time
  update(k, pose, dt, time, reduced = false, track = null) {
    const { x, y, z, yaw } = pose, v = k.vf, tm = this.tmp;
    // acceleration from the change in speed, smoothed (the sim steps at its own rate, so frame to frame it jumps)
    if (dt > 0) { const a = this.vPrev === null ? 0 : (v - this.vPrev) / dt; this.vPrev = v; this.acc += (cl(a, -40, 40) - this.acc) * min(1, dt * 5); }
    // near or far geometry by distance to the camera
    if (lodCam) { const d = hypot(lodCam.position.x - x, lodCam.position.z - z), gg = d > FAR_AT ? this.farGeo : this.near; if (this.mesh.geometry !== gg) this.mesh.geometry = gg; }
    if (this.mesh.geometry !== this.near && this.mesh.geometry !== this.farGeo) this.mesh.frustumCulled = false;
    // body attitude: lean out in turns/slides, pitch with acceleration, bounce with speed
    this.roll += (cl(-k.yawRate * abs(v) * 0.012 + (k.drift ? k.drift * 0.12 : 0), -0.22, 0.22) - this.roll) * min(1, dt * 8);
    this.pitch += ((k.boostT > 0 ? -0.06 : 0) - this.pitch) * min(1, dt * 6);
    const driftT = k.drift ? k.drift * -0.192 : 0;
    if (dt > 0) {
      const dD = driftT - this.driftVis, stn = !driftT && sign(k.yawRate) === sign(this.driftVis);
      const dS = (stn ? cl(abs(k.yawRate) * 0.94, 0.5, 2.3) : 2.3) * dt;
      this.driftVis += abs(dD) <= dS ? dD : sign(dD) * dS;
      if (k.air) { this.airVy = max(this.airVy || 0, -(k.vy || 0)); this.landT = this.landAmp = 0; }
      else {
        if (this.wasAir && k.state === 'run' && !k.finished && !k.out) {
          const imp = max(k.lastImpact || 0, this.airVy || 0, 2.5), f0 = k.water?.cap ? cl(k.water.gal / k.water.cap, 0, 1) : 0.5, s0 = min(1, abs(v) / 16);
          this.landDur = this.landT = min(0.102, 0.068 + max(0, imp - 2.5) * 0.004 + f0 * 0.008);
          this.landAmp = min(1.35, (0.42 + max(0, imp - 2.5) * 0.085) * (0.72 + 0.28 * f0) * (0.82 + 0.18 * s0));
        } else if (this.landT > 0) this.landT = max(0, this.landT - dt);
        this.airVy = 0;
        if (k.state !== 'run' || k.finished || k.out) this.landT = this.landAmp = 0;
      }
      this.wasAir = !!k.air;
    } else if (this.vPrev === null) this.driftVis = driftT;
    const bounce = !reduced && abs(v) > 1 ? sin(time * 18 + k.id) * 0.012 * min(1, abs(v) / 10) : 0;
    const M = this.mesh.matrix;
    tm.e.set(this.pitch, yaw + this.driftVis, this.roll, 'YXZ');
    tm.q.setFromEuler(tm.e);
    tm.v.set(x, y + bounce, z);
    M.compose(tm.v, tm.q, tm.s.set(1, 1, 1));
    tm.body.copy(tm.q);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.shadow.position.set(x, pose.groundY + (track ? 0.05 : 0.008), z);
    // the contact shadow (and the player's ring on it) lies on the road's slope, so it doesn't sink into a crowned
    // or banked road
    if (pose.gn) { tm.q.setFromUnitVectors(tm.up, tm.v.set(pose.gn[0], pose.gn[1], pose.gn[2])); tm.spin.setFromAxisAngle(tm.up, yaw); this.shadow.quaternion.multiplyQuaternions(tm.q, tm.spin); }
    else this.shadow.rotation.y = yaw;
    // with sun shadows on, the blob is only a soft contact shadow under the tub; weaken smoothly with lift
    const tubLift = max(0, y - pose.groundY);
    this.shadow.material.uniforms.uBlobA.value = max(0.14, 0.42 - tubLift * 0.32) * (k.air ? 0.65 : 1) * (shadowsOn() ? 0.6 : 1);
    // parts
    const P = this.pv, sp = (i, px, py, pz, rx, ry, rz, sx, sy, sz) => this.setPart(i, px, py, pz, rx, ry, rz, sx, sy, sz);
    const sa = (s, rx, ry, rz) => this.setArm(s, rx, ry, rz);
    sp(BODY, 0, 0, 0);
    this.wheelA += (v / 0.3) * dt;
    const steerA = -k.steer * 0.35;
    for (let i = 0; i < WHEEL.length; i++) { const w = P.wheels[i]; sp(WHEEL[i], w[0], w[1], w[2], this.wheelA, i < 2 ? steerA : 0, 0); }
    const mt = reduced ? 0 : time;
    sp(FLAG, P.flag[0], P.flag[1], P.flag[2], 0, ((reduced ? 0 : sin(mt * 6 + k.id) * 0.15) + min(0.5, abs(v) * 0.02)) * 0.6, 0);
    sp(DUCK, P.duck[0], P.duck[1] + (reduced ? 0 : abs(sin(mt * 5 + k.id)) * 0.04), P.duck[2], 0, 0.4, reduced ? 0 : sin(mt * 3) * 0.1);
    // judge stops (Rules of the Row): driven by accepted progress, never idle elapsed time
    const task = k.state === 'judge' && k.task ? k.task : null, tt = task ? task.t : 0;
    const beat = !task && k.state === 'run' && !k.air && !k.drift && k.taskBeat?.t > 0 ? k.taskBeat : null, bP = beat ? min(1, beat.t / (beat.id === 'toss' ? 0.24 : 0.09)) : 0;
    const toss = task?.id === 'toss', tA = toss ? (task.marker - 0.5) * 2 : 0;
    const tM = toss && task.missFx > 0 ? min(1, task.missFx / 0.45) : 0, tT = toss && !tM ? max(0, 1 - (task.actT ?? 1) / 0.24) : 0;
    const yodel = task?.id === 'yodel', yBeat = beat?.id === 'yodel', yP = yodel ? min(1, (task.hold || 0) / TASKS.yodel.secs) : yBeat ? bP : 0;
    const fl = k.state === 'circle' || k.state === 'rescue';
    const landU = !k.air && k.state === 'run' && !k.finished && !k.out && this.landT > 0 && this.landDur > 0 ? this.landT / this.landDur : 0;
    const landC = landU * landU * (this.landAmp || 0), capY = (k.air ? cl((k.vy || 0) / 3.4, 0, 1) * 0.024 : 0) - landC * 0.048;
    // captain: steering arms and a lean
    const lean = -k.steer * 0.2, ct = P.capT, ch = P.capH, cs = P.capS, hs = P.headS;
    sp(CAP_T, ct[0], ct[1] + capY, ct[2], P.capRx + landC * 0.10, 0, lean, cs, cs, cs);
    sp(CAP_H, ch[0] + sin(lean) * -(ch[1] - ct[1]), ch[1] + capY * 1.15, ch[2], -yP * 0.34, -k.steer * 0.3 - tA * 0.35, lean * 0.5, hs, hs, hs);
    // arm swing relative to the rest pose (the code-built arms rest at -0.15 rad, the Blender arms reach forward)
    const armWave = reduced ? 0 : sin((yodel ? task.hold : mt) * 14) * (yodel ? 0.35 * yP : 0.6);
    const cL = bP * (reduced ? 0.3 : 0.55) + tT * 0.42 - tM * 0.24, yA = yP > 0 ? 0.80 + yP * 0.85 : 0;
    const armUp = fl ? -1.05 + armWave : yA ? -yA + (yodel ? armWave : 0) : -cL;
    const armDn = fl ? -1.05 - armWave : yA ? -yA - (yodel ? armWave : 0) : -cL, [al, ar] = P.arms;
    sp(CAP_LA, al[0], al[1] + capY * 0.9, al[2], P.armRx + armUp - k.steer * 0.25, 0, 0);
    sp(CAP_RA, ar[0], ar[1] + capY * 0.9, ar[2], P.armRx + armDn + k.steer * 0.25, 0, 0);
    // attendants: push-run behind the tub, or circle it after a fumble (real rule 7)
    const ph = reduced && abs(v) <= 0.5 ? 0 : k.runPhase, ring = task && task.id === 'ring', circling = k.state === 'circle' || ring;
    const orbitU = cl(ring ? tt / (task.duration || TASKS.ring.secs) : circling ? 1 - k.stateT / CIRCLE_T : 0, 0, 1);
    this.circleA = orbitU * 2 * PI;
    const it = k.items, cmask = (it?.towel === false ? 1 : 0) | (it?.mat === false ? 2 : 0) | (it?.soap === false ? 4 : 0) | (it?.loofah === false ? 8 : 0);
    if (cmask !== this.cargoMask) { this.cargoMask = cmask; syncCargo(this.near, it); syncCargo(this.farGeo, it); }
    const actPulse = task && task.n > 0 ? max(0, 1 - (task.actT ?? 1) / 0.26) : 0;
    const jOn = task?.id === 'jacks' || beat?.id === 'jacks', jP = task?.id === 'jacks' ? actPulse : beat?.id === 'jacks' ? bP : 0;
    const pOn = task?.id === 'pushups' || beat?.id === 'pushups', pP = task?.id === 'pushups' ? actPulse : beat?.id === 'pushups' ? bP : 0;
    const pLast = task?.id === 'pushups' ? (task.last || 0) : beat?.id === 'pushups' ? (beat.last || 0) : 0, yOn = yodel || yBeat;
    const e = M.elements, w = k.water, fill = w.cap ? cl(w.gal / w.cap, 0, 1) : 0, dp = this.divPose, boot = P.boot, palm = P.palm;
    let nearRail = false;
    if (track) {
      if (k.d == null) nearRail = true;
      else {
        const i0 = track.wrap(floor(track.wrapS(k.s) / track.step));
        nearRail = abs(k.d) + (circling ? 2.5 : 2.1) > min(track.a.limL[i0], track.a.limR[i0]) - 0.35;
      }
    }
    const oEnv = circling ? s01(orbitU / 0.14) * s01((1 - orbitU) / 0.14) : 0;
    for (let i = 0; i < ATT.length; i++) {
      const parts = ATT[i], [ax0, hip0, az0, face0] = P.att[i];
      let ax = ax0, az = az0, face = face0;
      if (circling) {
        const a0 = atan2(ax0 / ORX, az0 / ORZ), r0 = hypot(ax0 / ORX, az0 / ORZ), rad = r0 + (1 - r0) * oEnv, a = a0 + this.circleA;
        ax = sin(a) * ORX * rad; az = cos(a) * ORZ * rad;
        const ty = atan2(ORX * cos(a), -ORZ * sin(a));
        face = face0 + atan2(sin(ty - face0), cos(ty - face0)) * oEnv;
      }
      if (nearRail) {
        const wx = e[0] * ax + e[8] * az + e[12], wz = e[2] * ax + e[10] * az + e[14], sf = track.surface(wx, wz, k.s);
        if (sf.limType !== 2 && sf.ad > sf.lim - 0.35) {
          const q = track.point(sf.s, (sign(sf.d) || 1) * (sf.lim - 0.35)), dx = q.x - e[12], dz = q.z - e[14];
          ax = e[0] * dx + e[2] * dz; az = e[8] * dx + e[10] * dz;
        }
      }
      const cF = cos(face), sF = sin(face), legRz = -this.roll * cF * 0.85, legRxC = -this.pitch * cF + this.roll * sF * 0.45, fc = this.footCache[i];
      let hx = ax, hy = hip0, hz = az, hxL = ax, hyL = hip0, hzL = az, hxR = ax, hyR = hip0, hzR = az;
      let leanF = 0, torsoRy = face, torsoRz = legRz * 0.55, rxL = 0, rxR = 0, rzL = legRz, rzR = legRz;
      let fwx = e[0] * ax + e[8] * az + e[12], fwz = e[2] * ax + e[10] * az + e[14], fwy = pose.groundY, st = 1;
      let fnx = pose.gn ? pose.gn[0] : 0, fny = pose.gn ? pose.gn[1] : 1, fnz = pose.gn ? pose.gn[2] : 0;
      const plantBoth = (bY, lf, mOnly = false) => {
        sampleSole(e, ax, bY, az, rxL, face, rzL, boot, 1, SL);
        sampleSole(e, ax, bY, az, rxR, face, rzR, boot, -1, SR);
        const cx = (SL.cx + SR.cx) * 0.5, cz = (SL.cz + SR.cz) * 0.5, fg = sampleFootGround(track, fc, pose, k, cx, cz), mn = min(SL.minY, SR.minY);
        const dh = mOnly ? (mn < fg.h + lf ? fg.h + lf - mn : 0) : fg.h + lf - mn;
        hx = hxL = hxR = ax + e[1] * dh; hy = hyL = hyR = bY + e[5] * dh; hz = hzL = hzR = az + e[9] * dh;
        fwx = cx; fwz = cz; fwy = fg.h; fnx = fg.nx; fny = fg.ny; fnz = fg.nz;
        return { fg, gap: max(0, mn + dh - fg.h) };
      };
      for (let pass = 0; pass < 2; pass++) {
        hx = hxL = hxR = ax; hy = hyL = hyR = hip0; hz = hzL = hzR = az;
        leanF = 0; torsoRy = face; torsoRz = legRz * 0.55; rxL = 0; rxR = 0; rzL = legRz; rzR = legRz;
        fwx = e[0] * ax + e[8] * az + e[12]; fwz = e[2] * ax + e[10] * az + e[14]; fwy = pose.groundY; st = 1;
        fnx = pose.gn ? pose.gn[0] : 0; fny = pose.gn ? pose.gn[1] : 1; fnz = pose.gn ? pose.gn[2] : 0;
        if (pOn) {
          rxL = rxR = 1.32 - pP * 0.27;
          const { fg } = plantBoth(hip0, 0), hWY = e[1] * hx + e[5] * hy + e[9] * hz + e[13];
          const pwx = e[0] * (hx + sF * 0.5) + e[4] * hy + e[8] * (hz + cF * 0.5) + e[12], pwz = e[2] * (hx + sF * 0.5) + e[6] * hy + e[10] * (hz + cF * 0.5) + e[14];
          const pR = fg.ny ? fg.h - (fg.nx * (pwx - fwx) + fg.nz * (pwz - fwz)) / fg.ny : fg.h;
          const pLean = cl(acos(cl((pR + 0.008 - hWY) / hypot(palm.y, palm.z), -0.96, 0.96)) - atan2(palm.z, palm.y), 1.05, 1.65);
          tm.q.setFromEuler(tm.e.set(-this.pitch, 0, -this.roll, 'ZXY'));
          tm.qa.setFromEuler(tm.e.set(pLean, face, pLast * 0.025 * pP, 'YXZ'));
          tm.ea.setFromQuaternion(tm.q.multiply(tm.qa), 'YXZ');
          leanF = tm.ea.x; torsoRy = tm.ea.y; torsoRz = tm.ea.z;
          fwx = (fwx + pwx) * 0.5; fwz = (fwz + pwz) * 0.5; fwy = (fg.h + pR) * 0.5; st = 0.95;
        } else if (jOn) {
          const lf = jP * 0.30, spJ = jP * 0.32;
          rzL = legRz + spJ; rzR = legRz - spJ; plantBoth(hip0, lf); st = max(0.15, 1 - lf * 2.4);
        } else if (yOn) {
          plantBoth(hip0, 0); leanF = -yP * 0.16;
        } else if (toss) {
          plantBoth(hip0, 0);
          if (i === 2) { torsoRy = face + tA * (reduced ? 0.14 : 0.24) * (1 - tM); leanF = tT * 0.16 - tM * 0.14; torsoRz += tM * (reduced ? 0.16 : sin(tM * 18) * 0.2); }
          else if (tM) leanF = -0.1 * tM;
        } else if (task && !ring) {
          plantBoth(hip0, 0);
        } else if (k.air) {
          const vy = k.vy || 0, up = cl(vy / 3.4, 0, 1), ap = max(0, 1 - abs(vy) / 3.4), dn = cl(-vy / 3.4, 0, 1);
          leanF = min(0.58, 0.36 + dp.leanBias * 0.45 + ap * 0.14 + dn * 0.06);
          rxL = up * 0.28 - ap * 0.34 + dn * 0.12 + legRxC; rxR = up * 0.20 - ap * 0.28 + dn * 0.08 + legRxC;
          st = max(0.08, 1 - plantBoth(hip0 + up * 0.025 + ap * 0.055, tubLift > 0.02 ? 0.04 : 0, true).gap * 1.4);
        } else {
          const lc = circling ? 0 : landC;
          leanF = circling ? 0.22 : min(lc > 0 ? 0.62 : 0.58, 0.12 + dp.leanBias + fill * 0.11 + abs(v) * 0.018 + cl(this.acc * 0.03, -0.12, 0.24) + (k.boostT > 0 ? 0.11 : 0) + lc * 0.12);
          const rp = ring ? tt * 9 : ph, runA = circling ? 1 : cl((abs(v) - 0.5) / 2.5, 0, 1);
          if (runA <= 0.01) { rxL = rxR = legRxC; plantBoth(hip0, tubLift); if (tubLift > 0) st = max(0.25, 1 - tubLift * 2.8); }
          else {
            const phS = rp * 2 + i * 1.7, cP = cos(phS), sP = sin(phS), amp = (0.55 + (k.boostT > 0 ? 0.14 : 0)) * runA * (1 - (circling ? 0 : landU) * 0.35);
            rxL = amp * sP + legRxC; rxR = -amp * sP + legRxC;
            if (abs(cP) > STC) {
              sampleSole(e, ax, hip0, az, rxL, face, rzL, boot, 1, SL); sampleSole(e, ax, hip0, az, rxR, face, rzR, boot, -1, SR);
              const lf = cP > 0, sfA = lf ? SL : SR, sw = lf ? SR : SL;
              const fg = sampleFootGround(track, fc, pose, k, sfA.lowX, sfA.lowZ), dh = fg.h - sfA.minY;
              hx = ax + e[1] * dh; hy = hip0 + e[5] * dh; hz = az + e[9] * dh;
              const swG = fg.ny ? fg.h - (fg.nx * (sw.lowX - sfA.lowX) + fg.nz * (sw.lowZ - sfA.lowZ)) / fg.ny : fg.h;
              const wC = 0.045 * runA * min(1, (abs(cP) - STC) / 0.35 + 0.35) * max(0, 1 - lc * 1.4);
              const dS = sw.minY + dh < swG + wC ? min(0.08, swG + wC - sw.minY - dh) : 0;
              hxL = hx + (lf ? 0 : e[1] * dS); hyL = hy + (lf ? 0 : e[5] * dS); hzL = hz + (lf ? 0 : e[9] * dS);
              hxR = hx + (lf ? e[1] * dS : 0); hyR = hy + (lf ? e[5] * dS : 0); hzR = hz + (lf ? e[9] * dS : 0);
              fwx = sfA.cx; fwz = sfA.cz; fwy = fg.ny ? fg.h - (fg.nx * (sfA.cx - sfA.lowX) + fg.nz * (sfA.cz - sfA.lowZ)) / fg.ny : fg.h;
              fnx = fg.nx; fny = fg.ny; fnz = fg.nz;
            } else {
              const lf = (0.055 + (k.boostT > 0 ? 0.025 : 0)) * dp.flightMul * runA * sin((1 - abs(cP) / STC) * PI * 0.5) * max(0, 1 - lc * 4);
              plantBoth(hip0, lf); st = max(0.25, 1 - lf * 7.5);
            }
          }
          if (lc > 0) hy -= min(0.06, lc * 0.068);
        }
        if (pass > 0 || !nearRail) break;
        // Clamp swung soles and support foot road-side of visible street rail (W2-S3-01 x W3-S5-06)
        let maxOver = 0, inX = 0, inZ = 0;
        const limCheck = (px, pz) => {
          const sf = track.surface(px, pz, k.s);
          if (sf.limType === 2) return;
          const ov = sf.ad - (sf.lim - 0.35);
          if (ov > maxOver) { maxOver = ov; const sgn = sign(sf.d) || 1; inX = sgn * sf.c.tz; inZ = -sgn * sf.c.tx; }
        };
        limCheck(fwx, fwz); limCheck(SL.cx, SL.cz); limCheck(SR.cx, SR.cz);
        if (maxOver <= 0.002) break;
        const sx = inX * maxOver, sz = inZ * maxOver, det = e[0] * e[10] - e[8] * e[2];
        if (abs(det) > 1e-4) { ax += (e[10] * sx - e[8] * sz) / det; az += (-e[2] * sx + e[0] * sz) / det; }
        else { ax += e[0] * sx + e[2] * sz; az += e[8] * sx + e[10] * sz; }
      }
      sp(parts[0], hx, hy, hz, leanF, torsoRy, torsoRz);
      sp(parts[1], hxL, hyL, hzL, rxL, face, rzL);
      sp(parts[2], hxR, hyR, hzR, rxR, face, rzR);
      const sideSign = i % 2 === 0 ? 1 : -1, slotL = i * 2, slotR = slotL + 1;
      const carrySlot = sideSign > 0 ? slotL : slotR, freeSlot = sideSign > 0 ? slotR : slotL;
      if (jOn) {
        sa(carrySlot, 0.72 - jP * 2.15, jP * sideSign * 0.16, -jP * sideSign * 0.48);
        sa(freeSlot, 0.72 - jP * 2.28, jP * sideSign * 0.18, -jP * sideSign * 0.36);
      } else if (yOn) {
        const yr = 0.35 - yP * 1.55, yy = yP * sideSign * 0.14, yz = -yP * sideSign * 0.38;
        sa(carrySlot, yr, yy, yz); sa(freeSlot, yr, yy, yz);
      } else if (toss) {
        const r = tM ? 0.22 * tM : -0.12 * tT;
        if (i === 2) {
          sa(carrySlot, tM ? 0.35 * tM : tT ? -1.6 * tT : -0.55 - abs(tA) * 0.22, tM ? 0 : tT ? -0.3 * tT : tA * 0.42, tM ? 0.32 * tM : tT ? 0.26 * tT : -0.18 * tA);
          sa(freeSlot, tM ? 0.2 * tM : -0.15 * tT, 0, 0);
        } else { sa(carrySlot, r, 0, 0); sa(freeSlot, r, 0, 0); }
      } else if (pOn || (task && !ring)) {
        sa(slotL, 0, 0, 0); sa(slotR, 0, 0, 0);
      } else {
        const gripW = circling ? max(0, 1 - oEnv * 2.5) : 1, tb = i === 2 && beat?.id === 'toss' ? bP : 0;
        sa(carrySlot, tb ? -1.35 * tb : (circling || k.air ? 0 : landC * 0.22), 0, tb ? 0.22 * tb : 0);
        if (gripW <= 0.001) sa(freeSlot, 0, 0, 0);
        else {
          const ar = P.arm, fs = -sideSign, mT = this.mat.uniforms.uParts.value[parts[0]];
          tm.v.set(fs * ar.shX, ar.shY, ar.shZ).applyMatrix4(mT);
          const rdx = fs * (ar.hx - ar.shX), rdy = ar.hy - ar.shY, rdz = ar.hz - ar.shZ;
          const gp = solveGripRail(tm.v.x, tm.v.y, tm.v.z, hypot(rdx, rdy, rdz), GRIP_RAILS[i]);
          tm.inv.copy(mT).invert();
          tm.v2.set(gp.x, gp.y, gp.z).applyMatrix4(tm.inv).sub(tm.v.set(fs * ar.shX, ar.shY, ar.shZ)).normalize();
          tm.v3.set(rdx, rdy, rdz).normalize();
          tm.qa.setFromUnitVectors(tm.v3, tm.v2);
          tm.ea.setFromQuaternion(tm.qa, 'ZYX');
          sa(freeSlot, tm.ea.x * gripW, tm.ea.y * gripW, tm.ea.z * gripW);
        }
      }
      this.feet[i * 3] = fwx; this.feet[i * 3 + 1] = fwy + (track ? 0.035 : 0.01); this.feet[i * 3 + 2] = fwz;
      const mo = i * 4;
      this.footMeta[mo] = fnx; this.footMeta[mo + 1] = fny; this.footMeta[mo + 2] = fnz; this.footMeta[mo + 3] = st;
    }
    // water surface: fit height, tapered footprint and two-axis slosh strictly inside the tub bowl
    // and keep moving after a push, a stop or a turn: a damped spring driven by the tub's acceleration and turn
    const sl = this.slosh, tX = cl(this.acc * 0.03, -0.3, 0.3), tZ = cl(-k.yawRate * abs(v) * 0.03, -0.3, 0.3);
    if (dt > 0) {
      if (k.state === 'circle' && this.prevState !== 'circle') { sl[1] += 4.5; sl[3] -= 3.5; }
      this.prevState = k.state;
      const h = min(dt, 1 / 30);
      sl[1] += ((tX - sl[0]) * 70 - sl[1] * 4.5) * h; sl[0] += sl[1] * h;
      sl[3] += ((tZ - sl[2]) * 70 - sl[3] * 4.5) * h; sl[2] += sl[3] * h;
    }
    const wp = solveWaterPose(P.bowl, w, sl, !!k.arena, !!k.out, reduced ? 0 : sin(mt * 9 + k.id) * min(0.03, (abs(sl[1]) + abs(sl[3])) * 0.02));
    this.water.visible = wp.live;
    sp(WATER, 0, wp.y, 0, wp.rx, 0, wp.rz, wp.sx, 1, wp.sz);
    if (this.charge) {
      const dr = !!(k.drift && k.state === 'run' && !k.finished), ch = dr ? k.charge || 0 : 0;
      const wC = min(1, ch / WARM_T), hC = cl((ch - WARM_T) / (HOT_T - WARM_T), 0, 1), u = this.charge.material.uniforms;
      u.uFill.value = min(1, ch / HOT_T);
      u.uStage.value = dr ? (k.stage || (ch >= HOT_T ? 2 : ch >= WARM_T ? 1 : 0)) : 0;
      u.uCol.value.setRGB(0.3 + 0.67 * wC + 0.03 * hC, 0.7 + 0.28 * wC - 0.43 * hC, 1 - 0.58 * hC);
      u.uA.value = dr ? 0.94 : 0;
      this.charge.visible = u.uA.value > 0.01 && u.uFill.value > 0.01;
    }
    // the marker stays upright whatever the tub's lean and drift: undo the body rotation, then spin about the vertical
    if (this.marker) { this.marker.position.y = this.markerY + (reduced ? 0 : sin(mt * 3) * 0.08); this.marker.quaternion.copy(tm.body).invert().multiply(tm.spin.setFromAxisAngle(tm.up, reduced ? 0 : mt * 1.5)); }
  }
}
