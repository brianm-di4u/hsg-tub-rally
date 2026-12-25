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
    atlas.flipY = false; atlas.colorSpace = THREE.NoColorSpace; atlas.anisotropy = 4; atlas.needsUpdate = true;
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

// one team at one LOD → { geo, water } (BufferGeometries with aPart and aGloss), or null if the pack lacks it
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
  const [ex, ey] = pack.empty, grey = hexLin('#9A9A9A');
  const nodes = list.map(([pi, mk]) => ({ place: L.places[pi], m: meshView(lod, mk) }));
  const build = (sel) => {
    const ns = nodes.filter(sel);
    let nv = 0, ni = 0;
    for (const n of ns) { nv += n.m.nv; ni += n.m.ni; }
    const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), part = new Float32Array(nv), gloss = new Uint8Array(nv);
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    const cargo = [];
    let v0 = 0, i0 = 0;
    for (const { place: [pname, owner, role, M], m } of ns) {
      const pi = PART[pname], du = role === 't' ? T.print : role === 'h' ? T.faces[owner] || [0, 0] : null;
      const lodPrint = lod >= 2 && role === 't' && !!du;
      const baseLin = lodPrint ? (owner === 'cap' && pal.cap ? hexLin(pal.cap) : pal.shirt ? hexLin(pal.shirt) : null) : null;
      // RGB-coloured parts without a palette slot: hats/helmets get molded ABS, limbs/torsos subdued cloth/skin
      const rgbGloss = Math.round((pname === 'cap_head' || role === 'h' ? 0.62 : pname === 'body' ? 0.72 : role === 't' || pname.includes('_leg_') || pname.includes('_arm_') ? 0.26 : 0.58) * 255);
      for (let i = 0; i < m.nv; i++) {
        const x = m.P[i * 3] / 8192, y = m.P[i * 3 + 1] / 8192, z = m.P[i * 3 + 2] / 8192, o = (v0 + i) * 3;
        pos[o] = M[0] * x + M[3] * y + M[6] * z + M[9];
        pos[o + 1] = M[1] * x + M[4] * y + M[7] * z + M[10];
        pos[o + 2] = M[2] * x + M[5] * y + M[8] * z + M[11];
        const a = m.N[i * 3] / 127, b = m.N[i * 3 + 1] / 127, c = m.N[i * 3 + 2] / 127;
        const nx = M[0] * a + M[3] * b + M[6] * c, ny = M[1] * a + M[4] * b + M[7] * c, nz = M[2] * a + M[5] * b + M[8] * c, nl = Math.hypot(nx, ny, nz) || 1;
        nrm[o] = nx / nl; nrm[o + 1] = ny / nl; nrm[o + 2] = nz / nl;
        const printFace = lodPrint && ((z > 0.115 && c > 0.8) || (z < -0.115 && c < -0.8));
        if (printFace && baseLin) {
          for (let k = 0; k < 3; k++) col[o + k] = l2s(baseLin[k]);
          gloss[v0 + i] = Math.round(0.26 * 255);
        } else if (m.kind) {
          for (let k = 0; k < 3; k++) col[o + k] = m.C[i * 3 + k] / 255;
          gloss[v0 + i] = rgbGloss;
        } else {
          const ao = m.C[i * 2] / 255, si = m.C[i * 2 + 1], sn = pack.slots[si], base = (sn === 'item' ? items[owner] : slots[si]) || grey;
          for (let k = 0; k < 3; k++) col[o + k] = l2s(base[k] * ao);
          gloss[v0 + i] = slotGloss[si];
        }
        let u = m.U[i * 2] / 65535, w = m.U[i * 2 + 1] / 65535;
        if (printFace) {
          // Restore the team's front/back print cell from the retained 1024x1024 atlas (ref cells [4,124] and [174,124], 164x221)
          const tx = Math.max(0, Math.min(1, c > 0 ? (x + 0.2) / 0.4 : (0.2 - x) / 0.4));
          const ty = Math.max(0, Math.min(1, (0.62 - y) / 0.54));
          const u0 = c > 0 ? 4 : 174;
          u = Math.max((u0 + 1) / 1024, Math.min((u0 + 163) / 1024, (u0 + tx * 164) / 1024)) + du[0];
          w = Math.max(125 / 1024, Math.min(344 / 1024, (124 + ty * 221) / 1024)) + du[1];
        } else if (du && !(u < ex && w < ey)) { u += du[0]; w += du[1]; }
        uv[(v0 + i) * 2] = u; uv[(v0 + i) * 2 + 1] = w;
        part[v0 + i] = pi;
      }
      if (role === 'i') cargo.push({ slot: Number(owner[3]), start: 3 * v0, count: 3 * m.nv });
      for (let i = 0; i < m.ni; i++) idx[i0 + i] = m.I[i] + v0;
      v0 += m.nv; i0 += m.ni;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
    g.setAttribute('aGloss', new THREE.BufferAttribute(gloss, 1, true));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.userData.cargo = cargo;
    g.computeBoundingSphere();
    return g;
  };
  return { geo: build((n) => n.place[0] !== 'water'), water: build((n) => n.place[0] === 'water'), tris: nodes.reduce((s, n) => s + n.m.ni / 3, 0) };
}
