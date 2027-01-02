// Blender-built tubs and crews (assets/crew.js, written by tools/pack-crew.mjs from art-src/blender/export/crew).
// The pack holds every mesh once, quantised and deflated; this module inflates it once at boot and assembles one
// geometry per team and LOD on KartView's 24-part palette (karts3d.js): each node is placed relative to the pivot of
// the part it rides on, shared meshes take the team's palette colour × baked AO, and torso and head UVs are offset
// to the team's prints and each figure's face. KartView animates the parts from the pivots the pack carries.
// Without the pack (or DecompressionStream) the game falls back to the crews built in code.

// part names in the export → KartView part indices
const PART = { body: 0, wheel_0: 1, wheel_1: 2, wheel_2: 3, wheel_3: 4, flag: 5, duck: 6, cap_torso: 7, cap_head: 8, cap_arm_l: 9, cap_arm_r: 10, water: 23 };
for (let i = 0; i < 4; i++) Object.assign(PART, { [`att${i}_torso`]: 11 + i * 3, [`att${i}_leg_l`]: 12 + i * 3, [`att${i}_leg_r`]: 13 + i * 3 });

import { TEAM_BY_ID } from '../data/teams.js';
import { OWNERS, tagOwner } from './dispose.js';

let pack = null, buf = null, atlas = null, loading = null;
const views = new Map();

export function crewAvailable() { return !!(window.TR_CREW && window.TR_CREW_ATLAS && typeof DecompressionStream === 'function'); }
export const crewReady = () => !!buf;
export const crewAtlas = () => atlas;
export const crewPivots = () => pack.pivots;
export const crewShoulder = () => pack?.shoulder || [0.255, 0.55, 0];

// Inset wrap-around push handles mounted to the chassis & side wall (shared by packed & fallback tubs).
// Every corner, edge, midpoint and z = 0 crossing stays <= 0.9173 m < 0.95 m from the paired collision centers
// at (0, +-0.7) across all combined +-0.22 rad roll, +-0.192 rad drift yaw and +-0.06 rad boost pitch poses.
// Format: [minX, minY, minZ, maxX, maxY, maxZ, bevelBar]
export const PUSH_HANDLES = [
  [-0.46, 0.915, -0.97, 0.46, 0.965, -0.92, 1],   // rear cross-bar
  [0.42, 0.34, -0.965, 0.46, 0.92, -0.925, 0],    // rear left upright
  [-0.46, 0.34, -0.965, -0.42, 0.92, -0.925, 0],  // rear right upright
  [0.38, 0.34, -0.96, 0.46, 0.385, -0.78, 0],     // rear left chassis tie
  [-0.46, 0.34, -0.96, -0.38, 0.385, -0.78, 0],   // rear right chassis tie
  [0.45, 0.835, -0.95, 0.485, 0.885, -0.28, 1],    // left side grip rail
  [-0.485, 0.835, -0.95, -0.45, 0.885, -0.28, 1],  // right side grip rail
  [0.45, 0.54, -0.32, 0.48, 0.845, -0.28, 0],      // left front drop return
  [-0.48, 0.54, -0.32, -0.45, 0.845, -0.28, 0],    // right front drop return
  [0.39, 0.84, -0.64, 0.46, 0.88, -0.60, 0],       // left mid wall lug
  [-0.46, 0.84, -0.64, -0.39, 0.88, -0.60, 0],     // right mid wall lug
  [0.37, 0.54, -0.32, 0.46, 0.58, -0.28, 0],       // left front wall lug
  [-0.46, 0.54, -0.32, -0.37, 0.58, -0.28, 0],     // right front wall lug
];

// Analytic grip target polylines in kart body space for the free pushing mitten of att0..att3.
// Each segment is [A, B, pref] where pref (+1/-1) selects the forward/outer intersection root.
export const GRIP_RAILS = [0, 1, 2, 3].map((i) => {
  const s = i % 2 === 0 ? 1 : -1;
  return i < 2
    ? [
        [[s * 0.26, 0.94, -0.96], [s * 0.49, 0.94, -0.96], -1],
        [[s * 0.49, 0.87, -0.95], [s * 0.49, 0.87, -0.58], -1],
        [[s * 0.465, 0.87, -0.95], [s * 0.465, 0.54, -0.95], -1],
      ]
    : [
        [[s * 0.502, 0.87, -0.78], [s * 0.502, 0.87, -0.28], 1],
        [[s * 0.495, 0.86, -0.30], [s * 0.495, 0.54, -0.30], -1],
      ];
});

const BOX_FACES = [
  [1, 0, 0, [1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
  [-1, 0, 0, [0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
  [0, 1, 0, [0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
  [0, -1, 0, [0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
  [0, 0, 1, [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  [0, 0, -1, [1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]],
];

// inflate the geometry and decode the print atlas (once); resolves false when the pack can't be used
export function loadCrew(THREE) {
  if (loading) return loading;
  if (!crewAvailable()) return (loading = Promise.resolve(false));
  loading = (async () => {
    const C = window.TR_CREW, bin = atob(C.bin), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const out = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    const img = new Image();
    img.src = window.TR_CREW_ATLAS;
    await img.decode();
    // glTF UVs: origin at the top left, so no flip
    atlas = new THREE.Texture(img);
    atlas.flipY = false; atlas.colorSpace = THREE.NoColorSpace; atlas.premultiplyAlpha = true; atlas.anisotropy = 4; atlas.needsUpdate = true;
    tagOwner(atlas, OWNERS.CACHE);
    pack = C; buf = out;
    return true;
  })().catch((e) => { console.warn('crew pack unavailable; using the built-in crews', e); return false; });
  return loading;
}

// typed views of one packed mesh (layout and alignment as tools/pack-crew.mjs writes it)
function meshView(lod, key) {
  const id = lod + key;
  if (views.has(id)) return views.get(id);
  const [off, nv, ni, kind] = pack.lods[lod].meshes[key], al = (n) => (n + 3) & ~3, nc = kind ? 3 : 2;
  let o = off;
  const P = new Int16Array(buf, o, nv * 3); o += al(nv * 6);
  const N = new Int8Array(buf, o, nv * 3); o += al(nv * 3);
  const U = new Uint16Array(buf, o, nv * 2); o += al(nv * 4);
  const C = new Uint8Array(buf, o, nv * nc); o += al(nv * nc);
  const v = { nv, ni, kind, P, N, U, C, I: new Uint16Array(buf, o, ni) };
  views.set(id, v);
  return v;
}

const s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const l2s = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const hexLin = (h) => [1, 3, 5].map((i) => s2l(parseInt(h.slice(i, i + 2), 16) / 255));

// Compact per-slot physical finish gloss: tight glazed rim/enamel, bright metal hubs/trim, broad molded ABS, subdued cloth/skin, matte rubber tyres
export const SLOT_GLOSS = {
  enamel: 0.92, rim: 0.92, water: 0.84, hub: 0.78, trim: 0.78,
  tub: 0.62, hat: 0.62, duck: 0.62, beak: 0.62, flag: 0.62, iron: 0.62,
  item: 0.5, shirt: 0.26, cap: 0.26, skin: 0.26, pants: 0.24, shoe: 0.24, black: 0.22, tyre: 0.14,
};

// one team at one LOD → { geo, water } (BufferGeometries with aPart, aGloss, aArm), or null if the pack lacks it
export function buildCrewGeo(THREE, teamId, lod) {
  const L = pack && pack.lods[lod], T = pack && pack.teams[teamId], list = L && L.teams[teamId];
  if (!list || !T) return null;
  // bath water a clearer, deeper blue than the export's pale cyan, so a full tub reads as full
  // the tub and its trim follow the team data (teams.js), so a team recoloured there is recoloured in the race too; a
  // rim exported in the trim colour follows the trim
  const C = (TEAM_BY_ID[teamId] || {}).colors || {}, pal = { ...T.palette };
  if (C.trim) { if (pal.rim && pal.rim === pal.trim) pal.rim = C.trim; pal.trim = C.trim; }
  for (const k of ['tub', 'shirt', 'hat', 'cap', 'skin', 'flag']) if (C[k]) pal[k] = C[k];
  const slots = pack.slots.map((s) => (s === 'water' ? hexLin('#3F9FD8') : pal[s] ? hexLin(pal[s]) : null)), items = {};
  const slotGloss = pack.slots.map((s) => Math.round((SLOT_GLOSS[s] ?? 0.55) * 255));
  for (const [k, h] of Object.entries(T.items)) items[k] = hexLin(h);
  const [ex, ey] = pack.empty, grey = hexLin('#9A9A9A'), sh = crewShoulder();
  const barCol = hexLin(pal.hub || '#A0A5A9').map((c) => l2s(c * 0.92)), barGloss = Math.round(SLOT_GLOSS.hub * 255);
  const nodes = list.map(([pi, mk]) => ({ place: L.places[pi], m: meshView(lod, mk) }));
  const build = (sel, withBars) => {
    const ns = nodes.filter(sel);
    const barNV = withBars ? PUSH_HANDLES.length * 24 : 0, barNI = withBars ? PUSH_HANDLES.length * 36 : 0;
    let nv = barNV, ni = barNI;
    for (const n of ns) { nv += n.m.nv; ni += n.m.ni; }
    const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), part = new Float32Array(nv), gloss = new Uint8Array(nv), arm = new Float32Array(nv * 4);
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    const cargo = [];
    const { abs, max, min } = Math;
    let v0 = 0, i0 = 0;
    for (const { place: [pname, owner, role, M, limb], m } of ns) {
      const { P, N, U, C: mc, I, nv: mn, ni: mi } = m;
      const pi = PART[pname], du = role === 't' ? T.print : role === 'h' ? T.faces[owner] || [0, 0] : null;
      const lp = lod >= 2 && role === 't' && !!du, sc = owner === 'cap' ? 1.12 : 1;
      const bc = lp ? hexLin(owner === 'cap' && pal.cap || pal.shirt).map(l2s) : null;
      const pf = lp && new Uint8Array(mn);
      if (pf) {
        const ok = (j) => abs(P[j * 3 + 2]) > 942 * sc && abs(N[j * 3 + 2]) > 102;
        for (let t = 0, a, b, d; t < mi; t += 3)
          if (max(P[(a = I[t]) * 3 + 1], P[(b = I[t + 1]) * 3 + 1], P[(d = I[t + 2]) * 3 + 1]) > 696 * sc && ok(a) && ok(b) && ok(d)) pf[a] = pf[b] = pf[d] = 1;
      }
      const armSlot = limb && /^att[0-3]$/.test(owner) ? Number(owner[3]) * 2 + (limb > 0 ? 1 : 2) : 0;
      const shX = limb ? limb * sh[0] : 0, shY = sh[1], shZ = sh[2];
      // RGB-coloured parts without a palette slot: hats/helmets get molded ABS, limbs/torsos subdued cloth/skin
      const rgbGloss = Math.round((pname === 'cap_head' || role === 'h' ? 0.62 : pname === 'body' ? 0.72 : role === 't' || pname.includes('_leg_') || pname.includes('_arm_') ? 0.26 : 0.58) * 255);
      for (let i = 0; i < mn; i++) {
        const vi = v0 + i, j3 = i * 3, j2 = i * 2, o = vi * 3;
        const x = P[j3] / 8192, y = P[j3 + 1] / 8192, z = P[j3 + 2] / 8192;
        pos[o] = M[0] * x + M[3] * y + M[6] * z + M[9];
        pos[o + 1] = M[1] * x + M[4] * y + M[7] * z + M[10];
        pos[o + 2] = M[2] * x + M[5] * y + M[8] * z + M[11];
        const a = N[j3] / 127, b = N[j3 + 1] / 127, c = N[j3 + 2] / 127;
        const nx = M[0] * a + M[3] * b + M[6] * c, ny = M[1] * a + M[4] * b + M[7] * c, nz = M[2] * a + M[5] * b + M[8] * c, nl = Math.hypot(nx, ny, nz) || 1;
        nrm[o] = nx / nl; nrm[o + 1] = ny / nl; nrm[o + 2] = nz / nl;
        const p = pf && pf[i];
        if (p) {
          col.set(bc, o);
          gloss[vi] = 66;
        } else if (m.kind) {
          for (let k = 0; k < 3; k++) col[o + k] = mc[j3 + k] / 255;
          gloss[vi] = rgbGloss;
        } else {
          const ao = mc[j2] / 255, si = mc[j2 + 1], sn = pack.slots[si], base = (sn === 'item' ? items[owner] : slots[si]) || grey;
          for (let k = 0; k < 3; k++) col[o + k] = l2s(base[k] * ao);
          gloss[vi] = slotGloss[si];
        }
        let u = U[j2] / 65535, w = U[j2 + 1] / 65535;
        if (p) {
          // Restore team front/back print cell (1024x1024 atlas) with 4 px bleed-safe inset
          const tx = max(0, min(1, (c > 0 ? x / sc + 0.2 : 0.2 - x / sc) / 0.4));
          const ty = max(0, min(1, (0.62 - y / sc) / 0.54));
          u = ((c > 0 ? 8 : 178) + tx * 156) / 1024 + du[0];
          w = (128 + ty * 213) / 1024 + du[1];
        } else if (du && !(u < ex && w < ey)) { u += du[0]; w += du[1]; }
        uv[vi * 2] = u; uv[vi * 2 + 1] = w;
        part[vi] = pi;
        if (armSlot) { const ao = vi * 4; arm[ao] = shX; arm[ao + 1] = shY; arm[ao + 2] = shZ; arm[ao + 3] = armSlot; }
      }
      if (role === 'i') cargo.push({ slot: Number(owner[3]), start: 3 * v0, count: 3 * mn });
      for (let i = 0; i < mi; i++) idx[i0 + i] = I[i] + v0;
      v0 += mn; i0 += mi;
    }
    const barStart = 3 * v0;
    if (withBars) {
      const eu = ex * 0.5, ev = ey * 0.5;
      for (const b of PUSH_HANDLES) {
        const xs = [b[0], b[3]], ys = [b[1], b[4]], zs = [b[2], b[5]];
        for (const [nx, ny, nz, c0, c1, c2, c3] of BOX_FACES) {
          const baseV = v0;
          for (const [ix, iy, iz] of [c0, c1, c2, c3]) {
            const o = v0 * 3;
            pos[o] = xs[ix]; pos[o + 1] = ys[iy]; pos[o + 2] = zs[iz];
            nrm[o] = nx; nrm[o + 1] = ny; nrm[o + 2] = nz;
            col[o] = barCol[0]; col[o + 1] = barCol[1]; col[o + 2] = barCol[2];
            uv[v0 * 2] = eu; uv[v0 * 2 + 1] = ev;
            part[v0] = 0; gloss[v0] = barGloss;
            v0++;
          }
          idx[i0++] = baseV; idx[i0++] = baseV + 1; idx[i0++] = baseV + 2;
          idx[i0++] = baseV; idx[i0++] = baseV + 2; idx[i0++] = baseV + 3;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
    g.setAttribute('aGloss', new THREE.BufferAttribute(gloss, 1, true));
    g.setAttribute('aArm', new THREE.BufferAttribute(arm, 4));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.userData.cargo = cargo;
    if (withBars) g.userData.pushBars = { start: barStart, count: 3 * barNV };
    g.computeBoundingSphere();
    return g;
  };
  return { geo: build((n) => n.place[0] !== 'water', true), water: build((n) => n.place[0] === 'water', false), tris: nodes.reduce((s, n) => s + n.m.ni / 3, 0) + PUSH_HANDLES.length * 12 };
}
