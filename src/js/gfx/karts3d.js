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
  const fill = cap ? Math.max(0, Math.min(1, raw / cap)) : 0;
  const wy = bowl.minY + (bowl.fullY - bowl.minY) * fill;
  const hi = Math.max(0, bowl.rim - wy), lo = Math.max(0, wy - bowl.floor);
  const y = wy + Math.max(-lo * 0.25, Math.min(hi * 0.25, ripple));
  const avail = Math.max(0, Math.min(bowl.rim - y, y - bowl.floor) - 0.004);
  const wallT = (h) => {
    const t = Math.max(0, Math.min(1, (h - bowl.floor) / Math.max(0.01, bowl.rim - bowl.floor)));
    return bowl.linear ? t : 1 - (1 - t) * (1 - t);
  };
  let taper = wallT(y);
  let rx = bowl.rx0 + (bowl.rx1 - bowl.rx0) * taper, rz = bowl.rz0 + (bowl.rz1 - bowl.rz0) * taper;
  let wx = Math.max(-0.34, Math.min(0.34, -(w?.tf || 0) * 1.8 + (sl?.[0] || 0)));
  let wz = Math.max(-0.34, Math.min(0.34, (w?.tr || 0) * 1.8 + (sl?.[2] || 0)));
  const peak = (a, b, rX, rZ) => Math.abs(rZ * Math.sin(a)) + Math.abs(rX * Math.cos(a) * Math.sin(b));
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
const teamCell = (teamId) => { const i = Math.max(0, TEAMS.findIndex((t) => t.id === teamId)); return [i % 8, 1 + Math.floor(i / 8)]; };
const backCell = (teamId) => { const [cx, cy] = teamCell(teamId); return [cx, cy + 2]; };

function drawFace(x, kind) {
  const ink = '#1E1B18';
  x.fillStyle = ink;
  // eyes: tall ovals with a white glint
  for (const ex of [22, 42]) { x.beginPath(); x.ellipse(ex, 27, 4.2, 6, 0, 0, Math.PI * 2); x.fill(); }
  x.fillStyle = '#FFFFFF';
  for (const ex of [23.5, 43.5]) { x.beginPath(); x.arc(ex, 24.5, 1.6, 0, Math.PI * 2); x.fill(); }
  // brows
  x.strokeStyle = ink; x.lineWidth = 2.6; x.lineCap = 'round';
  const brow = (x0, y0, x1, y1) => { x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke(); };
  if (kind === 'grit') { brow(16, 15, 27, 19); brow(48, 15, 37, 19); } else if (kind === 'shout') { brow(16, 14, 27, 13); brow(48, 14, 37, 13); } else { brow(17, 16, 27, 15); brow(47, 16, 37, 15); }
  // cheeks
  x.fillStyle = 'rgba(228,110,110,0.35)';
  for (const cx of [14, 50]) { x.beginPath(); x.arc(cx, 38, 4.5, 0, Math.PI * 2); x.fill(); }
  // mouth
  x.fillStyle = ink; x.strokeStyle = ink; x.lineWidth = 3;
  if (kind === 'smile') { x.beginPath(); x.arc(32, 36, 10, 0.2 * Math.PI, 0.8 * Math.PI); x.stroke(); }
  else if (kind === 'grit') { x.beginPath(); x.moveTo(23, 45); x.quadraticCurveTo(32, 42, 41, 45); x.stroke(); }
  else if (kind === 'shout') { x.beginPath(); x.ellipse(32, 46, 7, 6, 0, 0, Math.PI * 2); x.fill(); x.fillStyle = '#C64B4B'; x.beginPath(); x.ellipse(32, 49, 4, 2.5, 0, 0, Math.PI * 2); x.fill(); }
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
  x.beginPath(); x.arc(38, 26, 7, 0, Math.PI * 2); x.fill(); x.stroke();
  x.fillStyle = '#FFFFFF';
  const e = team.emblem || '';
  x.beginPath();
  if (/star|badge/.test(e)) { for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 2 : 4.6; x.lineTo(38 + Math.cos(a) * r, 26 + Math.sin(a) * r); } }
  else if (/card|horseshoe|moon/.test(e)) { x.moveTo(38, 21); x.lineTo(42, 26); x.lineTo(38, 31); x.lineTo(34, 26); }
  else x.arc(38, 26, 3, 0, Math.PI * 2);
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
  atlasTex.anisotropy = 4;
  return atlasTex;
}

// ---------- geometry ----------
// smooth lofted bowl: rings of [rx, rz, y], normals from finite differences
function loft(g, rings, seg, col, outward = true) {
  const P = (r, i) => { const a = (i / seg) * Math.PI * 2, R = rings[r]; return [Math.sin(a) * R[0], R[2], Math.cos(a) * R[1]]; };
  const N = (r, i) => {
    const a = P(r, (i + 1) % seg), b = P(r, (i - 1 + seg) % seg), c = P(Math.min(rings.length - 1, r + 1), i), d = P(Math.max(0, r - 1), i);
    const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1; n = n.map((q) => q / l);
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
  const C = hex(col), Tm = hex(trim), s = D.seg, s1 = D.head > D.seg ? s + 1 : s, cy = D.cyl, st = D.stud, black = hex(PAL.black), white = hex(PAL.white);
  const stud = (yy, c = C) => { if (st) g.stud([0, yy, 0], 0.07, 0.035, st, c); };
  switch (style) {
    // firefighter: dome, long back brim, front shield
    case 'helmet':
      g.rbox([-0.18, y - 0.02, -0.17], [0.18, y + 0.16, 0.17], C, 0.09, s1);
      g.rbox([-0.2, y - 0.03, -0.32], [0.2, y + 0.01, -0.1], C, 0.015, s);
      g.rbox([-0.06, y + 0.0, 0.15], [0.06, y + 0.13, 0.19], Tm, 0.015, s);
      stud(y + 0.16); break;
    case 'turban':
      g.rbox([-0.17, y - 0.04, -0.16], [0.17, y + 0.14, 0.16], C, 0.08, s1);
      g.rbox([-0.05, y + 0.1, 0.08], [0.05, y + 0.2, 0.17], Tm, 0.03, s); break;
    case 'fedora':
      g.scyl([0, y - 0.01, 0], 0.27, 0.03, cy, C);
      g.rbox([-0.15, y + 0.02, -0.14], [0.15, y + 0.19, 0.14], C, 0.05, s);
      g.rbox([-0.155, y + 0.02, -0.145], [0.155, y + 0.06, 0.145], Tm, 0.015, s); break;
    // gator: cap with a long snout and teeth
    case 'snout':
      g.rbox([-0.17, y - 0.03, -0.16], [0.17, y + 0.12, 0.16], C, 0.07, s1);
      g.rbox([-0.09, y - 0.06, 0.1], [0.09, y + 0.03, 0.44], C, 0.035, s);
      for (const x of [-0.07, 0.07]) g.rbox([x - 0.02, y - 0.09, 0.3], [x + 0.02, y - 0.05, 0.4], white, 0.01, Math.min(1, s));
      for (const x of [-0.05, 0.05]) g.rbox([x - 0.025, y + 0.1, 0.06], [x + 0.025, y + 0.15, 0.11], black, 0.02, Math.min(1, s)); break;
    // police cap: crown, black visor, badge
    case 'peaked':
      g.scyl([0, y - 0.02, 0], 0.17, 0.13, cy, C, { r1: 0.19 });
      g.rbox([-0.15, y - 0.01, 0.08], [0.15, y + 0.02, 0.28], black, 0.015, s);
      g.rbox([-0.03, y + 0.04, 0.17], [0.03, y + 0.09, 0.2], hex(PAL.yellow), 0.01, Math.min(1, s));
      stud(y + 0.11); break;
    case 'bike-helmet':
      g.rbox([-0.19, y - 0.02, -0.22], [0.19, y + 0.15, 0.2], C, 0.09, s1);
      g.rbox([-0.03, y + 0.12, -0.2], [0.03, y + 0.19, 0.18], Tm, 0.02, s); break;
    case 'antenna':
      g.scyl([0, y - 0.03, 0], 0.17, 0.07, cy, C);
      for (const sx of [-1, 1]) { g.scyl([0.08 * sx, y + 0.04, 0], 0.015, 0.3, Math.max(6, cy >> 1), C); g.rbox([0.08 * sx - 0.06, y + 0.32, -0.06], [0.08 * sx + 0.06, y + 0.44, 0.06], Tm, 0.05, s); } break;
    case 'jockey':
      g.rbox([-0.17, y - 0.03, -0.16], [0.17, y + 0.13, 0.16], C, 0.08, s1);
      g.rbox([-0.14, y - 0.01, 0.1], [0.14, y + 0.02, 0.28], C, 0.015, s);
      stud(y + 0.13, Tm); break;
    // ranger campaign hat: wide flat brim, pinched crown
    case 'flat-brim':
      g.scyl([0, y - 0.01, 0], 0.31, 0.025, cy, C);
      g.scyl([0, y + 0.01, 0], 0.15, 0.19, cy, C, { r1: 0.07 });
      g.scyl([0, y + 0.01, 0], 0.152, 0.035, cy, Tm, { noTop: true }); break;
    // wide brim curling up, creased crown
    case 'cowboy':
      g.scyl([0, y - 0.01, 0], 0.32, 0.03, cy, C);
      for (const sx of [-1, 1]) g.rbox([0.24 * sx - 0.07, y + 0.01, -0.12], [0.24 * sx + 0.07, y + 0.08, 0.12], C, 0.03, s);
      g.rbox([-0.14, y + 0.01, -0.13], [0.14, y + 0.21, 0.13], C, 0.06, s);
      g.rbox([-0.03, y + 0.17, -0.13], [0.03, y + 0.22, 0.13], mul(C, 0.8), 0.02, Math.min(1, s)); break;
    // flamingo: cap with a dark hooked beak
    case 'beak':
      g.rbox([-0.17, y - 0.03, -0.16], [0.17, y + 0.13, 0.16], C, 0.08, s1);
      g.rbox([-0.05, y - 0.04, 0.12], [0.05, y + 0.04, 0.34], hex(PAL.black), 0.025, s);
      g.rbox([-0.04, y - 0.1, 0.28], [0.04, y - 0.02, 0.36], hex(PAL.black), 0.02, Math.min(1, s)); break;
    // ninja: band round the head, knot tails behind
    case 'headband':
      g.scyl([0, y - 0.1, 0], 0.168, 0.07, cy, C, { noTop: true });
      g.rbox([-0.03, y - 0.1, -0.3], [0.03, y - 0.03, -0.16], C, 0.015, s);
      g.rbox([0.02, y - 0.16, -0.32], [0.07, y - 0.09, -0.2], C, 0.015, s); break;
    default:
      g.rbox([-0.17, y - 0.03, -0.16], [0.17, y + 0.1, 0.16], C, 0.06, s);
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
  g.scyl([0, 0.55, 0], 0.07, 0.06, Math.max(6, D.cyl >> 1), skin);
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
  const tub = hex(C.tub), trim = hex(C.trim), inner = mix(hex(C.tub), [1, 1, 1], 0.7), iron = hex(PAL.darkGrey), seg = Math.max(12, D.cyl);
  // --- body: a studded chassis plate, the tub bowl (one moulded part), its rim and feet
  g.setPart(BODY);
  g.setGloss(0.62);
  g.rbox([-0.5, 0.26, -0.8], [0.5, 0.38, 0.8], iron, 0.02, D.limb);
  if (D.stud) for (const z of [-0.7, 0.7]) for (const x of [-0.4, -0.2, 0, 0.2, 0.4]) g.stud([x, 0.38, z], 0.05, 0.03, Math.max(6, D.stud >> 1), iron);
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
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2, fy = y0 + 0.14;
    g.triN([0, fy, 0], [Math.sin(a0) * W * 0.66, fy, Math.cos(a0) * L * 0.74], [Math.sin(a1) * W * 0.66, fy, Math.cos(a1) * L * 0.74], UP, UP, UP, inner);
  }
  // rim: a flat glazed ring with studs on top
  const ring = (rx, rz) => Array.from({ length: seg }, (_, i) => { const a = (i / seg) * Math.PI * 2; return [Math.sin(a) * rx, Math.cos(a) * rz]; });
  const o = ring(W * 1.07, L * 1.05), n = ring(W * 0.84, L * 0.88), yr = y1 + 0.05;
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg, oi = o[i], oj = o[j], ni = n[i], nj = n[j];
    qd([oi[0], yr, oi[1]], [oj[0], yr, oj[1]], [nj[0], yr, nj[1]], [ni[0], yr, ni[1]], UP);
    const mx = ni[0] + nj[0], mz = ni[1] + nj[1], ml = Math.hypot(mx, mz) || 1, IN = [-mx / ml, 0, -mz / ml];
    qd([ni[0], y1 - 0.03, ni[1]], [ni[0], yr, ni[1]], [nj[0], yr, nj[1]], [nj[0], y1 - 0.03, nj[1]], IN);
    const nx = oi[0] + oj[0], nz = oi[1] + oj[1], nl = Math.hypot(nx, nz) || 1, N = [nx / nl, 0, nz / nl];
    qd([oi[0], y1 - 0.02, oi[1]], [oj[0], y1 - 0.02, oj[1]], [oj[0], yr, oj[1]], [oi[0], yr, oi[1]], N);
  }
  if (D.stud) for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + 0.11;
    g.stud([Math.sin(a) * W * 0.955, yr, Math.cos(a) * L * 0.965], 0.045, 0.03, Math.max(6, D.stud >> 1), trim);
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
  g.scyl([0, 0, 0], 0.025, 1.25, Math.max(6, D.cyl >> 1), hex(PAL.lightGrey));
  g.setGloss(0.62);
  g.rbox([-0.012, 0.85, -0.56], [0.012, 1.2, 0], hex(C.flag), 0.008, Math.min(1, D.limb));
  // --- rubber duck on the rim
  g.setPart(DUCK);
  g.setGloss(0.62);
  const yel = hex(PAL.yellow);
  g.rbox([-0.08, 0, -0.1], [0.08, 0.13, 0.09], yel, 0.06, D.hand);
  g.rbox([-0.055, 0.12, -0.01], [0.055, 0.23, 0.1], yel, 0.05, D.hand);
  g.rbox([-0.03, 0.16, 0.09], [0.03, 0.19, 0.15], hex(PAL.orange), 0.012, Math.min(1, D.limb));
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
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    wg.triN([Math.sin(a0) * W * 0.84, 0, Math.cos(a0) * L * 0.88], [Math.sin(a1) * W * 0.84, 0, Math.cos(a1) * L * 0.88], [0, 0, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], wcol);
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
  constructor(THREE, max = 64) {
    const g = tagOwner(new THREE.PlaneGeometry(0.66, 0.66), OWNERS.SESSION); g.rotateX(-Math.PI / 2);
    this.alphaArr = new Float32Array(max);
    this.alphaAttr = new THREE.InstancedBufferAttribute(this.alphaArr, 1);
    g.setAttribute('aAlpha', this.alphaAttr);
    const mat = tagOwner(new THREE.ShaderMaterial({
      uniforms: { uBaseA: { value: 0.42 } },
      vertexShader: 'attribute float aAlpha;varying vec2 vP;varying float vA;void main(){vP=position.xz*3.0303;vA=aAlpha;vec4 mv=vec4(position,1.0);\n#ifdef USE_INSTANCING\nmv=instanceMatrix*mv;\n#endif\ngl_Position=projectionMatrix*modelViewMatrix*mv;}',
      fragmentShader: 'uniform float uBaseA;varying vec2 vP;varying float vA;void main(){float r=length(vP);if(r>1.0)discard;float t=clamp((r-0.0625)/0.9375,0.0,1.0);float a=(t<0.55?mix(1.0,0.75,t/0.55):mix(0.75,0.0,(t-0.55)/0.45))*vA*uBaseA;if(a<0.004)discard;gl_FragColor=vec4(0.0,0.0,0.0,a);}',
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    }), OWNERS.SESSION);
    this.mesh = new THREE.InstancedMesh(g, mat, max);
    this.mesh.renderOrder = 1; this.mesh.frustumCulled = false; this.mesh.count = 0;
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.p = new THREE.Vector3();
    this.s = new THREE.Vector3(); this.nv = new THREE.Vector3(); this.up = new THREE.Vector3(0, 1, 0);
    this.prev = new Float64Array(max * 8); this.max = max;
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
      const vf = Math.max(0, 1 - fd * 2), f = v.feet, fm = v.footMeta;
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
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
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
  if (c.tr === tr && Math.abs(c.x - wx) < 0.005 && Math.abs(c.z - wz) < 0.005 && Math.abs(c.s - ks) < 0.05) return c;
  const h = tr.heightOnly(wx, wz, ks, 8), hs = tr._sd[0];
  c.tr = tr; c.x = wx; c.z = wz; c.s = ks; c.h = h;
  if (Math.abs(h - hp) > 0.025) {
    const hx = tr.heightOnly(wx + 0.35, wz, hs, 6) - tr.heightOnly(wx - 0.35, wz, hs, 6);
    const hz = tr.heightOnly(wx, wz + 0.35, hs, 6) - tr.heightOnly(wx, wz - 0.35, hs, 6);
    const gl = Math.hypot(hx, 0.7, hz) || 1;
    c.nx = -hx / gl; c.ny = 0.7 / gl; c.nz = -hz / gl;
  } else { c.nx = gn ? gn[0] : 0; c.ny = ny; c.nz = gn ? gn[2] : 0; }
  return c;
}

const GP = { x: 0, y: 0, z: 0, dist: 0, exact: false };
function solveGripSeg(sx, sy, sz, L, A, B, pref, o) {
  const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2];
  const fx = A[0] - sx, fy = A[1] - sy, fz = A[2] - sz;
  const a = dx * dx + dy * dy + dz * dz, b = 2 * (fx * dx + fy * dy + fz * dz), c = fx * fx + fy * fy + fz * fz - L * L;
  if (a < 1e-8) { o.x = A[0]; o.y = A[1]; o.z = A[2]; o.dist = Math.hypot(fx, fy, fz); o.exact = false; return; }
  const disc = b * b - 4 * a * c;
  if (disc >= 0) {
    const sq = Math.sqrt(disc), t1 = (-b - sq) / (2 * a), t2 = (-b + sq) / (2 * a);
    let t = -1;
    if (pref > 0) { if (t2 >= 0 && t2 <= 1) t = t2; else if (t1 >= 0 && t1 <= 1) t = t1; }
    else { if (t1 >= 0 && t1 <= 1) t = t1; else if (t2 >= 0 && t2 <= 1) t = t2; }
    if (t >= 0) { o.x = A[0] + t * dx; o.y = A[1] + t * dy; o.z = A[2] + t * dz; o.dist = L; o.exact = true; return; }
  }
  const t = Math.max(0, Math.min(1, -b / (2 * a)));
  o.x = A[0] + t * dx; o.y = A[1] + t * dy; o.z = A[2] + t * dz;
  o.dist = Math.hypot(o.x - sx, o.y - sy, o.z - sz); o.exact = false;
}
function solveGripRail(sx, sy, sz, L, segs) {
  let bx = 0, by = 0, bz = 0, bd = Infinity;
  for (let j = 0; j < segs.length; j++) {
    const [A, B, pref] = segs[j];
    solveGripSeg(sx, sy, sz, L, A, B, pref, GP);
    if (GP.exact) return GP;
    const err = Math.abs(GP.dist - L);
    if (err < bd) { bd = err; bx = GP.x; by = GP.y; bz = GP.z; }
  }
  GP.x = bx; GP.y = by; GP.z = bz; GP.exact = false;
  return GP;
}
// Exact CPU mirror of brickmat.js/shadows.js armVsBody ZYX rigid shoulder rotation (used by geometry checks).
export function evalArmVertex(lx, ly, lz, shX, shY, shZ, rx, ry, rz) {
  let qx = lx - shX, qy = ly - shY, qz = lz - shZ;
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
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
    this.wasAir = false; this.landT = 0;
    this.cargoMask = -1;
    // smoothed acceleration; water spring [x, vx, z, vz]
    this.vPrev = null; this.acc = 0; this.slosh = [0, 0, 0, 0];
    // world position and local surface normal/strength under each pusher's supporting foot, for FootBlobs
    this.feet = new Float32Array(12);
    this.footMeta = new Float32Array(16);
    this.footCache = [0, 1, 2, 3].map(() => ({ tr: null, x: 1e9, z: 1e9, s: -1, h: 0, nx: 0, ny: 1, nz: 0 }));
    this.tmp = { m: new THREE.Matrix4(), inv: new THREE.Matrix4(), q: new THREE.Quaternion(), qa: new THREE.Quaternion(), e: new THREE.Euler(), ea: new THREE.Euler(), v: new THREE.Vector3(), v2: new THREE.Vector3(), v3: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), body: new THREE.Quaternion(), spin: new THREE.Quaternion(), up: new THREE.Vector3(0, 1, 0) };
    // soft contact shadow + team/player ground ring (and player outline) combined in one anti-aliased quad draw
    const sg = tagOwner(new THREE.PlaneGeometry(2, 2), OWNERS.VIEW);
    sg.rotateX(-Math.PI / 2);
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
    if (this.marker) { this.showRing(teamId); return; }
    const THREE = this.THREE;
    const g = tagOwner(new THREE.ConeGeometry(0.17, 0.28, 4), OWNERS.VIEW); g.rotateX(Math.PI); g.rotateY(Math.PI / 4);
    // the player's arrow and ring are one fixed gold whatever the team, so no rival's ring can outshine them
    this.marker = new THREE.Mesh(g, tagOwner(new THREE.MeshBasicMaterial({ color: new THREE.Color(PLAYER_GOLD), fog: false }), OWNERS.VIEW));
    const eg = tagOwner(new THREE.ConeGeometry(0.22, 0.36, 4).rotateX(Math.PI).rotateY(Math.PI / 4), OWNERS.VIEW);
    const edge = new THREE.Mesh(eg, tagOwner(new THREE.MeshBasicMaterial({ color: 0x1e1b18, side: THREE.BackSide, fog: false }), OWNERS.VIEW));
    this.marker.add(edge);
    this.marker.position.set(0, 2.2, 0);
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
    this.charge = new THREE.Mesh(tagOwner(new THREE.RingGeometry(1.0, 1.18, 48).rotateX(-Math.PI / 2), OWNERS.VIEW), cm);
    this.charge.position.y = 0.012; this.charge.renderOrder = 3; this.charge.visible = false;
    this.shadow.add(this.charge);
  }
  setPart(i, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const t = this.tmp;
    // Fail open if a new pose exceeds the envelope (including a small rounding margin).
    if (x * x + y * y + z * z > 2.5 * 2.5 || Math.max(Math.abs(sx), Math.abs(sy), Math.abs(sz)) > 1.2) {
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
    const { x, y, z, yaw } = pose;
    const v = k.vf;
    // acceleration from the change in speed, smoothed (the sim steps at its own rate, so frame to frame it jumps)
    if (dt > 0) { const a = this.vPrev === null ? 0 : (v - this.vPrev) / dt; this.vPrev = v; this.acc += (Math.max(-40, Math.min(40, a)) - this.acc) * Math.min(1, dt * 5); }
    // near or far geometry by distance to the camera
    if (lodCam) { const d = Math.hypot(lodCam.position.x - x, lodCam.position.z - z); const gg = d > FAR_AT ? this.farGeo : this.near; if (this.mesh.geometry !== gg) this.mesh.geometry = gg; }
    if (this.mesh.geometry !== this.near && this.mesh.geometry !== this.farGeo) this.mesh.frustumCulled = false;
    // body attitude: lean out in turns/slides, pitch with acceleration, bounce with speed
    const rollT = Math.max(-0.22, Math.min(0.22, -k.yawRate * Math.abs(v) * 0.012 + (k.drift ? k.drift * 0.12 : 0)));
    this.roll += (rollT - this.roll) * Math.min(1, dt * 8);
    const pitchT = k.boostT > 0 ? -0.06 : 0;
    this.pitch += (pitchT - this.pitch) * Math.min(1, dt * 6);
    const driftT = k.drift ? k.drift * -0.192 : 0;
    if (dt > 0) {
      this.driftVis += (driftT - this.driftVis) * Math.min(1, dt * 18);
      if (this.wasAir && !k.air) this.landT = 0.085;
      else if (this.landT > 0) this.landT = Math.max(0, this.landT - dt);
      this.wasAir = !!k.air;
    } else if (this.vPrev === null) {
      this.driftVis = driftT;
    }
    const bounce = !reduced && Math.abs(v) > 1 ? Math.sin(time * 18 + k.id) * 0.012 * Math.min(1, Math.abs(v) / 10) : 0;
    const M = this.mesh.matrix;
    this.tmp.e.set(this.pitch, yaw + this.driftVis, this.roll, 'YXZ');
    this.tmp.q.setFromEuler(this.tmp.e);
    this.tmp.v.set(x, y + bounce, z);
    M.compose(this.tmp.v, this.tmp.q, this.tmp.s.set(1, 1, 1));
    this.tmp.body.copy(this.tmp.q);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.shadow.position.set(x, pose.groundY + 0.05, z);
    // the contact shadow (and the player's ring on it) lies on the road's slope, so it doesn't sink into a crowned
    // or banked road
    if (pose.gn) { this.tmp.q.setFromUnitVectors(this.tmp.up, this.tmp.v.set(pose.gn[0], pose.gn[1], pose.gn[2])); this.tmp.spin.setFromAxisAngle(this.tmp.up, yaw); this.shadow.quaternion.multiplyQuaternions(this.tmp.q, this.tmp.spin); }
    else this.shadow.rotation.y = yaw;
    // with sun shadows on, the blob is only a soft contact shadow under the tub; weaken smoothly with lift
    const tubLift = Math.max(0, y - pose.groundY);
    const tubBlob = Math.max(0.14, 0.42 - tubLift * 0.32) * (k.air ? 0.65 : 1);
    this.shadow.material.uniforms.uBlobA.value = tubBlob * (shadowsOn() ? 0.6 : 1);
    // parts
    const P = this.pv;
    this.setPart(BODY, 0, 0, 0);
    this.wheelA += (v / 0.3) * dt;
    const steerA = -k.steer * 0.35;
    for (let i = 0; i < WHEEL.length; i++) { const w = P.wheels[i]; this.setPart(WHEEL[i], w[0], w[1], w[2], this.wheelA, i < 2 ? steerA : 0, 0); }
    const mt = reduced ? 0 : time;
    const sway = (reduced ? 0 : Math.sin(mt * 6 + k.id) * 0.15) + Math.min(0.5, Math.abs(v) * 0.02);
    this.setPart(FLAG, P.flag[0], P.flag[1], P.flag[2], 0, sway * 0.6, 0);
    const duckBob = reduced ? 0 : Math.abs(Math.sin(mt * 5 + k.id)) * 0.04;
    const duckRock = reduced ? 0 : Math.sin(mt * 3) * 0.1;
    this.setPart(DUCK, P.duck[0], P.duck[1] + duckBob, P.duck[2], 0, 0.4, duckRock);
    // judge stops (Rules of the Row): driven by accepted progress, never idle elapsed time
    const task = k.state === 'judge' && k.task ? k.task : null, tt = task ? task.t : 0;
    const beat = !task && k.state === 'run' && !k.air && !k.drift && k.taskBeat?.t > 0 ? k.taskBeat : null;
    const toss = task?.id === 'toss', tA = toss ? (task.marker - 0.5) * 2 : 0;
    const tT = toss ? Math.max(0, 1 - (task.actT ?? 1) / 0.24) : 0, tM = toss && task.missFx > 0 ? Math.min(1, task.missFx / 0.45) : 0, bP = beat ? beat.t / 0.24 : 0;
    const yodeling = !!(task && task.id === 'yodel' && task.hold > 0);
    const fl = k.state === 'circle' || k.state === 'rescue' || yodeling;
    // captain: steering arms and a lean
    const lean = -k.steer * 0.2;
    const ct = P.capT, ch = P.capH, cs = P.capS, hs = P.headS;
    this.setPart(CAP_T, ct[0], ct[1], ct[2], P.capRx, 0, lean, cs, cs, cs);
    this.setPart(CAP_H, ch[0] + Math.sin(lean) * -(ch[1] - ct[1]), ch[1], ch[2], 0, -k.steer * 0.3 - tA * 0.35, lean * 0.5, hs, hs, hs);
    // arm swing relative to the rest pose (the code-built arms rest at -0.15 rad, the Blender arms reach forward)
    const armPhase = yodeling ? task.hold * 14 : mt * 14;
    const armWave = reduced ? 0 : Math.sin(armPhase) * (yodeling ? 0.5 : 0.6);
    const cL = bP * (reduced ? 0.3 : 0.55) + (tT > 0 && !tM ? tT * 0.42 : 0) - tM * 0.24;
    const armUp = fl ? -1.05 + armWave : -cL, armDn = fl ? -1.05 - armWave : -cL, [al, ar] = P.arms;
    this.setPart(CAP_LA, al[0], al[1], al[2], P.armRx + armUp - k.steer * 0.25, 0, 0);
    this.setPart(CAP_RA, ar[0], ar[1], ar[2], P.armRx + armDn + k.steer * 0.25, 0, 0);
    // attendants: push-run behind the tub, or circle it after a fumble (real rule 7)
    const ph = reduced && Math.abs(v) <= 0.5 ? 0 : k.runPhase;
    const ring = task && task.id === 'ring';
    const circling = k.state === 'circle' || ring;
    const fraction = ring ? tt / (task.duration || TASKS.ring.secs) : circling ? 1 - k.stateT / CIRCLE_T : 0;
    const orbitU = Math.min(1, Math.max(0, fraction));
    this.circleA = orbitU * 2 * Math.PI;
    const it = k.items;
    const cmask = (it?.towel === false ? 1 : 0) | (it?.mat === false ? 2 : 0) | (it?.soap === false ? 4 : 0) | (it?.loofah === false ? 8 : 0);
    if (cmask !== this.cargoMask) {
      this.cargoMask = cmask;
      syncCargo(this.near, it);
      syncCargo(this.farGeo, it);
    }
    const jacks = task && task.id === 'jacks', pushups = task && task.id === 'pushups';
    const actPulse = task && task.n > 0 ? Math.max(0, 1 - (task.actT ?? 1) / 0.26) : 0;
    const e = M.elements;
    const w = k.water, fill = w.cap ? Math.max(0, Math.min(1, w.gal / w.cap)) : 0;
    const dp = this.divPose, boot = P.boot, palm = P.palm;
    const landDip = this.landT > 0 ? Math.sin((this.landT / 0.085) * Math.PI) * 0.045 * (0.6 + 0.4 * fill) : 0;
    let nearRail = false;
    if (track) {
      if (k.d == null) nearRail = true;
      else {
        const i0 = track.wrap(Math.floor(track.wrapS(k.s) / track.step));
        nearRail = Math.abs(k.d) + (circling ? 2.5 : 2.1) > Math.min(track.a.limL[i0], track.a.limR[i0]) - 0.35;
      }
    }
    const oEnv = circling ? s01(orbitU / 0.14) * s01((1 - orbitU) / 0.14) : 0;
    for (let i = 0; i < ATT.length; i++) {
      const parts = ATT[i], [ax0, hip0, az0, face0] = P.att[i];
      let ax = ax0, az = az0, face = face0;
      if (circling) {
        const a0 = Math.atan2(ax0 / ORX, az0 / ORZ), r0 = Math.hypot(ax0 / ORX, az0 / ORZ), rad = r0 + (1 - r0) * oEnv, a = a0 + this.circleA;
        ax = Math.sin(a) * ORX * rad; az = Math.cos(a) * ORZ * rad;
        const ty = Math.atan2(ORX * Math.cos(a), -ORZ * Math.sin(a));
        face = face0 + Math.atan2(Math.sin(ty - face0), Math.cos(ty - face0)) * oEnv;
      }
      if (nearRail) {
        const wx = e[0] * ax + e[8] * az + e[12], wz = e[2] * ax + e[10] * az + e[14], sf = track.surface(wx, wz, k.s);
        if (sf.limType !== 2 && sf.ad > sf.lim - 0.35) {
          const q = track.point(sf.s, (Math.sign(sf.d) || 1) * (sf.lim - 0.35)), dx = q.x - e[12], dz = q.z - e[14];
          ax = e[0] * dx + e[2] * dz; az = e[8] * dx + e[10] * dz;
        }
      }
      const cF = Math.cos(face), sF = Math.sin(face), legRz = -this.roll * cF * 0.85, legRxC = -this.pitch * cF + this.roll * sF * 0.45, fc = this.footCache[i];
      let hx = ax, hy = hip0, hz = az, hxL = ax, hyL = hip0, hzL = az, hxR = ax, hyR = hip0, hzR = az;
      let leanF = 0, torsoRy = face, torsoRz = legRz * 0.55, rxL = 0, rxR = 0, rzL = legRz, rzR = legRz;
      let fwx = e[0] * ax + e[8] * az + e[12], fwz = e[2] * ax + e[10] * az + e[14], fwy = pose.groundY, st = 1;
      let fnx = pose.gn ? pose.gn[0] : 0, fny = pose.gn ? pose.gn[1] : 1, fnz = pose.gn ? pose.gn[2] : 0;
      const plantBoth = (bY, lf, mOnly = false) => {
        sampleSole(e, ax, bY, az, rxL, face, rzL, boot, 1, SL);
        sampleSole(e, ax, bY, az, rxR, face, rzR, boot, -1, SR);
        const cx = (SL.cx + SR.cx) * 0.5, cz = (SL.cz + SR.cz) * 0.5, fg = sampleFootGround(track, fc, pose, k, cx, cz), mn = Math.min(SL.minY, SR.minY);
        const dh = mOnly ? (mn < fg.h + lf ? fg.h + lf - mn : 0) : fg.h + lf - mn;
        hx = hxL = hxR = ax + e[1] * dh; hy = hyL = hyR = bY + e[5] * dh; hz = hzL = hzR = az + e[9] * dh;
        fwx = cx; fwz = cz; fwy = fg.h; fnx = fg.nx; fny = fg.ny; fnz = fg.nz;
        return { fg, gap: Math.max(0, mn + dh - fg.h) };
      };
      for (let pass = 0; pass < 2; pass++) {
        hx = hxL = hxR = ax; hy = hyL = hyR = hip0; hz = hzL = hzR = az;
        leanF = 0; torsoRy = face; torsoRz = legRz * 0.55; rxL = 0; rxR = 0; rzL = legRz; rzR = legRz;
        fwx = e[0] * ax + e[8] * az + e[12]; fwz = e[2] * ax + e[10] * az + e[14]; fwy = pose.groundY; st = 1;
        fnx = pose.gn ? pose.gn[0] : 0; fny = pose.gn ? pose.gn[1] : 1; fnz = pose.gn ? pose.gn[2] : 0;
        if (pushups) {
          rxL = rxR = 1.32 - actPulse * 0.27;
          const { fg } = plantBoth(hip0, 0), hWY = e[1] * hx + e[5] * hy + e[9] * hz + e[13];
          const pwx = e[0] * (hx + sF * 0.5) + e[4] * hy + e[8] * (hz + cF * 0.5) + e[12], pwz = e[2] * (hx + sF * 0.5) + e[6] * hy + e[10] * (hz + cF * 0.5) + e[14];
          const pR = fg.ny ? fg.h - (fg.nx * (pwx - fwx) + fg.nz * (pwz - fwz)) / fg.ny : fg.h;
          const pLean = Math.max(1.05, Math.min(1.65, Math.acos(Math.max(-0.96, Math.min(0.96, (pR + 0.008 - hWY) / Math.hypot(palm.y, palm.z)))) - Math.atan2(palm.z, palm.y)));
          const t = this.tmp;
          t.q.setFromEuler(t.e.set(-this.pitch, 0, -this.roll, 'ZXY'));
          t.qa.setFromEuler(t.e.set(pLean, face, (task.last || 0) * 0.025 * actPulse, 'YXZ'));
          t.ea.setFromQuaternion(t.q.multiply(t.qa), 'YXZ');
          leanF = t.ea.x; torsoRy = t.ea.y; torsoRz = t.ea.z;
          fwx = (fwx + pwx) * 0.5; fwz = (fwz + pwz) * 0.5; fwy = (fg.h + pR) * 0.5; st = 0.95;
        } else if (jacks) {
          const lf = actPulse * 0.30, sp = actPulse * 0.32;
          rzL = legRz + sp; rzR = legRz - sp; plantBoth(hip0, lf); st = Math.max(0.15, 1 - lf * 2.4);
        } else if (toss) {
          plantBoth(hip0, 0);
          if (i === 2) { torsoRy = face + tA * (reduced ? 0.14 : 0.24) * (1 - tM); leanF = tT * 0.16 - tM * 0.14; torsoRz += tM * (reduced ? 0.16 : Math.sin(tM * 18) * 0.2); }
          else if (tM) leanF = -0.1 * tM;
        } else if (task && !ring) {
          plantBoth(hip0, 0);
        } else if (k.air) {
          const ap = Math.max(0, 1 - Math.abs(k.vy || 0) / 3.4);
          leanF = Math.min(0.45, 0.12 + dp.leanBias * 0.6 + ap * 0.14);
          rxL = -0.25 - 0.26 * ap + legRxC; rxR = 0.22 + 0.22 * ap + legRxC;
          st = Math.max(0.08, 1 - plantBoth(hip0 + 0.04 * ap, tubLift > 0.02 ? 0.04 : 0, true).gap * 1.4);
        } else {
          leanF = circling ? 0.22 : Math.min(0.58, 0.12 + dp.leanBias + fill * 0.11 + Math.abs(v) * 0.018 + Math.max(-0.12, Math.min(0.24, this.acc * 0.03)) + (k.boostT > 0 ? 0.11 : 0) + landDip * 2.2);
          const rp = ring ? tt * 9 : ph, runA = circling ? 1 : Math.max(0, Math.min(1, (Math.abs(v) - 0.5) / 2.5));
          if (runA <= 0.01) { rxL = rxR = legRxC; plantBoth(hip0, 0); }
          else {
            const sp = rp * 2 + i * 1.7, cP = Math.cos(sp), sP = Math.sin(sp), amp = (0.55 + (k.boostT > 0 ? 0.14 : 0)) * runA;
            rxL = amp * sP + legRxC; rxR = -amp * sP + legRxC;
            if (Math.abs(cP) > STC) {
              sampleSole(e, ax, hip0, az, rxL, face, rzL, boot, 1, SL); sampleSole(e, ax, hip0, az, rxR, face, rzR, boot, -1, SR);
              const lf = cP > 0, sa = lf ? SL : SR, sw = lf ? SR : SL;
              const fg = sampleFootGround(track, fc, pose, k, sa.lowX, sa.lowZ), dh = fg.h - sa.minY;
              hx = ax + e[1] * dh; hy = hip0 + e[5] * dh; hz = az + e[9] * dh;
              const swG = fg.ny ? fg.h - (fg.nx * (sw.lowX - sa.lowX) + fg.nz * (sw.lowZ - sa.lowZ)) / fg.ny : fg.h;
              const wC = 0.045 * runA * Math.min(1, (Math.abs(cP) - STC) / 0.35 + 0.35);
              const dS = sw.minY + dh < swG + wC ? Math.min(0.08, swG + wC - sw.minY - dh) : 0;
              hxL = hx + (lf ? 0 : e[1] * dS); hyL = hy + (lf ? 0 : e[5] * dS); hzL = hz + (lf ? 0 : e[9] * dS);
              hxR = hx + (lf ? e[1] * dS : 0); hyR = hy + (lf ? e[5] * dS : 0); hzR = hz + (lf ? e[9] * dS : 0);
              fwx = sa.cx; fwz = sa.cz; fwy = fg.ny ? fg.h - (fg.nx * (sa.cx - sa.lowX) + fg.nz * (sa.cz - sa.lowZ)) / fg.ny : fg.h;
              fnx = fg.nx; fny = fg.ny; fnz = fg.nz;
            } else {
              const lf = (0.055 + (k.boostT > 0 ? 0.025 : 0)) * dp.flightMul * runA * Math.sin((1 - Math.abs(cP) / STC) * Math.PI * 0.5);
              plantBoth(hip0, lf); st = Math.max(0.25, 1 - lf * 7.5);
            }
          }
        }
        if (pass > 0 || !nearRail) break;
        // Clamp swung soles and support foot road-side of visible street rail (W2-S3-01 x W3-S5-06)
        let maxOver = 0, inX = 0, inZ = 0;
        const limCheck = (px, pz) => {
          const sf = track.surface(px, pz, k.s);
          if (sf.limType === 2) return;
          const ov = sf.ad - (sf.lim - 0.35);
          if (ov > maxOver) { maxOver = ov; const sgn = Math.sign(sf.d) || 1; inX = sgn * sf.c.tz; inZ = -sgn * sf.c.tx; }
        };
        limCheck(fwx, fwz); limCheck(SL.cx, SL.cz); limCheck(SR.cx, SR.cz);
        if (maxOver <= 0.002) break;
        const sx = inX * maxOver, sz = inZ * maxOver, det = e[0] * e[10] - e[8] * e[2];
        if (Math.abs(det) > 1e-4) { ax += (e[10] * sx - e[8] * sz) / det; az += (-e[2] * sx + e[0] * sz) / det; }
        else { ax += e[0] * sx + e[2] * sz; az += e[8] * sx + e[10] * sz; }
      }
      this.setPart(parts[0], hx, hy, hz, leanF, torsoRy, torsoRz);
      this.setPart(parts[1], hxL, hyL, hzL, rxL, face, rzL);
      this.setPart(parts[2], hxR, hyR, hzR, rxR, face, rzR);
      const sideSign = i % 2 === 0 ? 1 : -1;
      const slotL = i * 2, slotR = slotL + 1;
      const carrySlot = sideSign > 0 ? slotL : slotR;
      const freeSlot = sideSign > 0 ? slotR : slotL;
      if (jacks) {
        this.setArm(carrySlot, 0.72 - actPulse * 2.15, actPulse * sideSign * 0.16, -actPulse * sideSign * 0.48);
        this.setArm(freeSlot, 0.72 - actPulse * 2.28, actPulse * sideSign * 0.18, -actPulse * sideSign * 0.36);
      } else if (toss) {
        const r = tM ? 0.22 * tM : -0.12 * tT;
        if (i === 2) {
          this.setArm(carrySlot, tM ? 0.35 * tM : tT ? -1.6 * tT : -0.55 - Math.abs(tA) * 0.22, tM ? 0 : tT ? -0.3 * tT : tA * 0.42, tM ? 0.32 * tM : tT ? 0.26 * tT : -0.18 * tA);
          this.setArm(freeSlot, tM ? 0.2 * tM : -0.15 * tT, 0, 0);
        } else { this.setArm(carrySlot, r, 0, 0); this.setArm(freeSlot, r, 0, 0); }
      } else if (pushups || (task && !ring)) {
        this.setArm(slotL, 0, 0, 0); this.setArm(slotR, 0, 0, 0);
      } else {
        const gripW = circling ? Math.max(0, 1 - oEnv * 2.5) : 1, tb = i === 2 && beat?.id === 'toss' ? bP : 0;
        this.setArm(carrySlot, tb ? -1.35 * tb : 0, 0, tb ? 0.22 * tb : 0);
        if (gripW <= 0.001) {
          this.setArm(freeSlot, 0, 0, 0);
        } else {
          const ar = P.arm, fs = -sideSign, t = this.tmp;
          const mT = this.mat.uniforms.uParts.value[parts[0]];
          t.v.set(fs * ar.shX, ar.shY, ar.shZ).applyMatrix4(mT);
          const rdx = fs * (ar.hx - ar.shX), rdy = ar.hy - ar.shY, rdz = ar.hz - ar.shZ;
          const armL = Math.hypot(rdx, rdy, rdz);
          const gp = solveGripRail(t.v.x, t.v.y, t.v.z, armL, GRIP_RAILS[i]);
          t.inv.copy(mT).invert();
          t.v2.set(gp.x, gp.y, gp.z).applyMatrix4(t.inv).sub(t.v.set(fs * ar.shX, ar.shY, ar.shZ)).normalize();
          t.v3.set(rdx, rdy, rdz).normalize();
          t.qa.setFromUnitVectors(t.v3, t.v2);
          t.ea.setFromQuaternion(t.qa, 'ZYX');
          this.setArm(freeSlot, t.ea.x * gripW, t.ea.y * gripW, t.ea.z * gripW);
        }
      }
      this.feet[i * 3] = fwx; this.feet[i * 3 + 1] = fwy + 0.035; this.feet[i * 3 + 2] = fwz;
      const mo = i * 4;
      this.footMeta[mo] = fnx; this.footMeta[mo + 1] = fny; this.footMeta[mo + 2] = fnz; this.footMeta[mo + 3] = st;
    }
    // water surface: fit height, tapered footprint and two-axis slosh strictly inside the tub bowl
    // and keep moving after a push, a stop or a turn: a damped spring driven by the tub's acceleration and turn
    const sl = this.slosh, tX = Math.max(-0.3, Math.min(0.3, this.acc * 0.03)), tZ = Math.max(-0.3, Math.min(0.3, -k.yawRate * Math.abs(v) * 0.03));
    if (dt > 0) {
      if (k.state === 'circle' && this.prevState !== 'circle') { sl[1] += 4.5; sl[3] -= 3.5; }
      this.prevState = k.state;
      const h = Math.min(dt, 1 / 30);
      sl[1] += ((tX - sl[0]) * 70 - sl[1] * 4.5) * h; sl[0] += sl[1] * h;
      sl[3] += ((tZ - sl[2]) * 70 - sl[3] * 4.5) * h; sl[2] += sl[3] * h;
    }
    const ripple = reduced ? 0 : Math.sin(mt * 9 + k.id) * Math.min(0.03, (Math.abs(sl[1]) + Math.abs(sl[3])) * 0.02);
    const wp = solveWaterPose(P.bowl, w, sl, !!k.arena, !!k.out, ripple);
    this.water.visible = wp.live;
    this.setPart(WATER, 0, wp.y, 0, wp.rx, 0, wp.rz, wp.sx, 1, wp.sz);
    if (this.charge) {
      const dr = !!(k.drift && k.state === 'run' && !k.finished);
      const ch = dr ? k.charge || 0 : 0, w = Math.min(1, ch / WARM_T), h = Math.max(0, Math.min(1, (ch - WARM_T) / (HOT_T - WARM_T))), u = this.charge.material.uniforms;
      u.uFill.value = Math.min(1, ch / HOT_T);
      u.uStage.value = dr ? (k.stage || (ch >= HOT_T ? 2 : ch >= WARM_T ? 1 : 0)) : 0;
      u.uCol.value.setRGB(0.3 + 0.67 * w + 0.03 * h, 0.7 + 0.28 * w - 0.43 * h, 1 - 0.58 * h);
      u.uA.value = dr ? 0.94 : 0;
      this.charge.visible = u.uA.value > 0.01 && u.uFill.value > 0.01;
    }
    // the marker stays upright whatever the tub's lean and drift: undo the body rotation, then spin about the vertical
    if (this.marker) { this.marker.position.y = 2.2 + (reduced ? 0 : Math.sin(mt * 3) * 0.08); this.marker.quaternion.copy(this.tmp.body).invert().multiply(this.tmp.spin.setFromAxisAngle(this.tmp.up, reduced ? 0 : mt * 1.5)); }
  }
}
