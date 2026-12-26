#!/usr/bin/env node
// Blender crew exports (art-src/blender/export/crew, from art-src/blender/scripts/brickcrew.py) → assets/crew.js,
// the pack src/js/gfx/crew3d.js assembles each team's tub and crew from.
//
//   node tools/pack-crew.mjs --geometry-only [--lods=1,2,3] [--src=DIR] [--out=FILE] [--atlas=FILE]
//   node tools/pack-crew.mjs [--lods=1,2,3] [--src=DIR] [--out=FILE] [--atlas=FILE]
//
// In --geometry-only mode, raw art-src/blender/export/crew/prints.png is not required: the retained
// assets/crew-prints.js PNG payload, dimensions, SHA-256 fingerprint, empty cell, and prints.json cell
// layout/team offsets are validated first; assets/crew-prints.js stays byte-identical and only assets/crew.js
// is rebuilt atomically. Full mode requires prints.png and validates/stages both packs before replacing outputs.
//
// File:// safe: classic scripts that set window.TR_CREW and (the atlas) window.TR_CREW_ATLAS.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const SRC = path.resolve(arg('src', path.join(ROOT, 'art-src', 'blender', 'export', 'crew')));
const OUT = path.resolve(arg('out', path.join(ROOT, 'assets', 'crew.js')));
const ATLAS_OUT = path.resolve(arg('atlas', path.join(ROOT, 'assets', 'crew-prints.js')));
const LODS = arg('lods', '1,2,3').split(',').map(Number);
const GEOMETRY_ONLY = process.argv.includes('--geometry-only');
const POS_Q = 8192;
const MAX_PACK_BYTES = 400 * 1024;
const APPROVED_ATLAS_PNG_SHA256 = 'f85f29660abf75ee6bf1fdce914fcd600c1ba9ea3849d6ea58580c8051e74940';

const VALID_PARTS = new Set([
  'body', 'wheel_0', 'wheel_1', 'wheel_2', 'wheel_3', 'flag', 'duck',
  'cap_torso', 'cap_head', 'cap_arm_l', 'cap_arm_r', 'water',
]);
for (let i = 0; i < 4; i++) VALID_PARTS.add(`att${i}_torso`), VALID_PARTS.add(`att${i}_leg_l`), VALID_PARTS.add(`att${i}_leg_r`);

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
function hashMatchesText(filePath, expectedHex) {
  const raw = fs.readFileSync(filePath);
  if (sha256(raw) === expectedHex) return true;
  const txt = raw.toString('utf8');
  return sha256(txt.replace(/\r?\n/g, '\n')) === expectedHex || sha256(txt.replace(/\r?\n/g, '\r\n')) === expectedHex;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function parsePngInfo(buf, label) {
  if (!Buffer.isBuffer(buf) || buf.length < 24 || !buf.subarray(0, 8).equals(PNG_MAGIC) || buf.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error(`${label}: invalid PNG header`);
  }
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), sha256: sha256(buf), bytes: buf.length };
}

function validateRetainedAtlas(atlasPath, printsMeta, hashes) {
  if (!fs.existsSync(atlasPath)) throw new Error(`retained atlas missing: ${atlasPath}`);
  const js = fs.readFileSync(atlasPath, 'utf8');
  if (Buffer.byteLength(js, 'utf8') > MAX_PACK_BYTES) throw new Error(`${atlasPath}: exceeds 400 KiB pack budget`);
  const m = js.match(/window\.TR_CREW_ATLAS\s*=\s*"data:image\/png;base64,([A-Za-z0-9+/=]+)"\s*;/);
  if (!m) throw new Error(`${atlasPath}: missing window.TR_CREW_ATLAS PNG data URI`);
  const png = Buffer.from(m[1], 'base64');
  const info = parsePngInfo(png, atlasPath);
  const [ew, eh] = printsMeta.size;
  if (info.w !== ew || info.h !== eh) throw new Error(`${atlasPath}: PNG dimensions ${info.w}x${info.h} != prints.json ${ew}x${eh}`);
  const expectedDigest = hashes?.['crew-prints.png'] || APPROVED_ATLAS_PNG_SHA256;
  if (expectedDigest && info.sha256 !== expectedDigest) {
    throw new Error(`${atlasPath}: PNG sha256 ${info.sha256} != approved ${expectedDigest}`);
  }
  return info;
}

function validatePrintsMeta(srcDir, teamIds) {
  const printsPath = path.join(srcDir, 'prints.json');
  if (!fs.existsSync(printsPath)) throw new Error(`missing ${printsPath}`);
  const hashesPath = path.join(srcDir, 'hashes.json');
  const hashes = fs.existsSync(hashesPath) ? JSON.parse(fs.readFileSync(hashesPath, 'utf8')) : null;
  if (hashes?.['prints.json'] && !hashMatchesText(printsPath, hashes['prints.json'])) {
    throw new Error(`prints.json digest mismatch against hashes.json`);
  }
  const pm = JSON.parse(fs.readFileSync(printsPath, 'utf8'));
  if (!Array.isArray(pm.size) || pm.size.length !== 2 || !pm.size.every((v) => Number.isInteger(v) && v > 0)) {
    throw new Error(`prints.json: invalid size ${JSON.stringify(pm.size)}`);
  }
  const [AW, AH] = pm.size;
  const checkRect = (r, name) => {
    if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite)) throw new Error(`prints.json: invalid rect ${name}`);
    const [x, y, w, h] = r;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > AW || y + h > AH) throw new Error(`prints.json: rect ${name} out of ${AW}x${AH} bounds`);
  };
  checkRect(pm.empty, 'empty');
  if (!pm.faces || !pm.faces.neutral) throw new Error('prints.json: missing faces.neutral reference');
  for (const [k, r] of Object.entries(pm.faces)) checkRect(r, `faces.${k}`);
  if (!pm.torso || !pm.torso['engine-six']) throw new Error('prints.json: missing torso.engine-six reference');
  for (const tid of teamIds) {
    const tr = pm.torso[tid];
    if (!tr || !tr.front || !tr.back) throw new Error(`prints.json: missing torso entry for ${tid}`);
    checkRect(tr.front, `torso.${tid}.front`);
    checkRect(tr.back, `torso.${tid}.back`);
  }
  return { pm, hashes };
}

function readGlb(file) {
  if (!fs.existsSync(file)) throw new Error(`missing GLB: ${file}`);
  const buf = fs.readFileSync(file);
  if (buf.length < 12 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a GLB`);
  let off = 12, json = null, bin = null;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4), data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8')); else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  if (!json || !bin) throw new Error(`${file}: incomplete GLB chunks`);
  return { json, bin };
}
const COMP = { 5121: [1, 'readUInt8', 255], 5123: [2, 'readUInt16LE', 65535], 5125: [4, 'readUInt32LE', 0], 5126: [4, 'readFloatLE', 0] };
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function accessor(g, i) {
  const a = g.json.accessors[i], bv = g.json.bufferViews[a.bufferView], [size, fn, norm] = COMP[a.componentType], nc = NC[a.type];
  const stride = bv.byteStride || size * nc, base = (bv.byteOffset || 0) + (a.byteOffset || 0), out = new Float64Array(a.count * nc);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < nc; c++) {
    let x = g.bin[fn](base + k * stride + c * size);
    if (a.normalized && norm) x /= norm;
    out[k * nc + c] = x;
  }
  return out;
}

// 3×4 affine matrices (column-major 3×3 plus translation), enough for T·R
const fromTR = (t, q) => {
  const [x, y, z, w] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), t[0], t[1], t[2]];
};
const mul = (a, b) => {
  const o = new Array(12);
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) o[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2];
  for (let r = 0; r < 3; r++) o[9 + r] = a[r] * b[9] + a[3 + r] * b[10] + a[6 + r] * b[11] + a[9 + r];
  return o;
};
const inv = (m) => { // rigid (rotation + translation) inverse
  const o = [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8], 0, 0, 0];
  for (let r = 0; r < 3; r++) o[9 + r] = -(o[r] * m[9] + o[3 + r] * m[10] + o[6 + r] * m[11]);
  return o;
};
const nodeMat = (n) => fromTR(n.translation || [0, 0, 0], n.rotation || [0, 0, 0, 1]);
const lin2srgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

// binary out: every array 4-byte aligned
const chunks = []; let size = 0, flipped = 0;
const put = (typed) => {
  const b = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength), at = size;
  chunks.push(b); size += b.length;
  const pad = (4 - (size % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; }
  return at;
};

// one mesh → [offset, vertices, indices, kind]; kind 0 = shared (AO, slot bytes), 1 = team (sRGB bytes)
function packMesh(g, mi, kind) {
  const p = g.json.meshes[mi].primitives;
  if (p.length !== 1) throw new Error(`mesh ${mi}: ${p.length} primitives`);
  const A = p[0].attributes, pos = accessor(g, A.POSITION), nrm = accessor(g, A.NORMAL), uv = accessor(g, A.TEXCOORD_0);
  const col = accessor(g, A.COLOR_0), idx = accessor(g, p[0].indices), nv = pos.length / 3;
  if (!Number.isInteger(nv) || nv <= 0 || nv > 65535) throw new Error(`mesh ${mi}: invalid vertex count ${nv}`);
  if (idx.length === 0 || idx.length % 3 !== 0) throw new Error(`mesh ${mi}: invalid index count ${idx.length}`);
  const P = new Int16Array(nv * 3), N = new Int8Array(nv * 3), U = new Uint16Array(nv * 2), C = new Uint8Array(nv * (kind ? 3 : 2));
  for (let i = 0; i < nv * 3; i++) {
    if (!Number.isFinite(pos[i]) || !Number.isFinite(nrm[i])) throw new Error(`mesh ${mi}: non-finite vertex data`);
    if (Math.abs(pos[i]) * POS_Q > 32767) throw new Error(`mesh ${mi}: position ${pos[i]} out of range`);
    P[i] = Math.round(pos[i] * POS_Q); N[i] = Math.round(Math.max(-1, Math.min(1, nrm[i])) * 127);
  }
  for (let i = 0; i < nv * 2; i++) {
    if (!Number.isFinite(uv[i])) throw new Error(`mesh ${mi}: non-finite UV`);
    U[i] = Math.round(Math.min(1, Math.max(0, uv[i])) * 65535);
  }
  if (kind) for (let i = 0; i < nv; i++) for (let c = 0; c < 3; c++) C[i * 3 + c] = Math.round(lin2srgb(col[i * 4 + c]) * 255);
  else {
    const slot = accessor(g, A._SLOT);
    for (let i = 0; i < nv; i++) { C[i * 2] = Math.round(col[i * 4] * 255); C[i * 2 + 1] = Math.round(slot[i]); }
  }
  const I = new Uint16Array(idx.length);
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i];
    if (!Number.isInteger(v) || v < 0 || v >= nv) throw new Error(`mesh ${mi}: index ${v} out of bounds [0, ${nv})`);
    I[i] = v;
  }
  // re-wind any triangle whose winding disagrees with its stored normals
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t] * 3, I[t + 1] * 3, I[t + 2] * 3];
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    const nx = nrm[a] + nrm[b] + nrm[c], ny = nrm[a + 1] + nrm[b + 1] + nrm[c + 1], nz = nrm[a + 2] + nrm[b + 2] + nrm[c + 2];
    if (gx * nx + gy * ny + gz * nz < 0) { const s = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = s; flipped++; }
  }
  const at = put(P); put(N); put(U); put(C); put(I);
  return [at, nv, idx.length, kind];
}

function writeAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, filePath);
  } catch (e) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) {}
    throw e;
  }
}

function quantizeAtlasPng(srcPng, outPng) {
  const pyCode = 'import sys\nfrom PIL import Image\nim = Image.open(sys.argv[1]).convert("RGBA")\nim.quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(sys.argv[2], "PNG", optimize=True)';
  for (const bin of process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']) {
    try { execFileSync(bin, ['-I', '-c', pyCode, srcPng, outPng]); return; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  throw new Error('python/python3 with Pillow is required to quantize prints.png (use --geometry-only to keep existing crew-prints.js)');
}

// --- Pre-flight validation (before any output write) ---
if (!fs.existsSync(SRC)) throw new Error(`export dir missing: ${SRC}`);
const teamIds = fs.readdirSync(SRC).filter((f) => /-lod1\.json$/.test(f) && !f.startsWith('shared')).map((f) => f.replace('-lod1.json', '')).sort();
if (teamIds.length !== 12) throw new Error(`expected 12 teams in ${SRC}, found ${teamIds.length}`);
const { pm: printsMeta, hashes } = validatePrintsMeta(SRC, teamIds);
const [AW, AH] = printsMeta.size;
const refFace = printsMeta.faces.neutral, refTorso = printsMeta.torso['engine-six'];

let atlasInfo = null;
const rawPrintsPng = path.join(SRC, 'prints.png');
if (GEOMETRY_ONLY) {
  atlasInfo = validateRetainedAtlas(ATLAS_OUT, printsMeta, hashes);
} else if (!fs.existsSync(rawPrintsPng)) {
  throw new Error(`missing source atlas ${rawPrintsPng}; pass --geometry-only to rebuild geometry against retained assets/crew-prints.js`);
}

const round = (a, d = 5) => a.map((x) => +x.toFixed(d));
const out = { v: 1, slots: null, empty: null, teams: {}, pivots: null, shoulder: null, lods: {} };

for (const lod of LODS) {
  const sharedMeta = JSON.parse(fs.readFileSync(path.join(SRC, `shared-lod${lod}.json`), 'utf8'));
  const sg = readGlb(path.join(SRC, sharedMeta.glb));
  out.slots ||= sharedMeta.slots;
  const L = { meshes: {}, places: [], teams: {} }, placeKey = new Map();
  const sharedByName = Object.fromEntries(sg.json.nodes.map((n) => [n.name, n]));
  const meshKey = (g, tag, mi, kind) => { const k = `${tag}${mi}`; if (!L.meshes[k]) L.meshes[k] = packMesh(g, mi, kind); return k; };
  for (const team of teamIds) {
    const meta = JSON.parse(fs.readFileSync(path.join(SRC, `${team}-lod${lod}.json`), 'utf8'));
    // Validate team print & face UV offsets against prints.json (LOD 1 has print+faces, LOD 2 has faces, LOD 3 has vertex colours)
    if (lod === 1 || meta.printOffset != null) {
      const tRect = printsMeta.torso[team];
      const expPrint = [(tRect.front[0] - refTorso.front[0]) / AW, (tRect.front[1] - refTorso.front[1]) / AH];
      if (!Array.isArray(meta.printOffset) || Math.abs(meta.printOffset[0] - expPrint[0]) > 1e-5 || Math.abs(meta.printOffset[1] - expPrint[1]) > 1e-5) {
        throw new Error(`${team} lod${lod}: printOffset ${JSON.stringify(meta.printOffset)} != prints.json ${JSON.stringify(expPrint)}`);
      }
    }
    if (lod <= 2 || meta.faces != null) {
      if (!meta.faces || Object.keys(meta.faces).length < 5) throw new Error(`${team} lod${lod}: missing faces map`);
      for (const [role, f] of Object.entries(meta.faces)) {
        const fc = printsMeta.faces[f.expression];
        if (!fc) throw new Error(`${team} lod${lod}: unknown face expression ${f.expression} for ${role}`);
        const expF = [(fc[0] - refFace[0]) / AW, (fc[1] - refFace[1]) / AH];
        if (!Array.isArray(f.uvOffset) || Math.abs(f.uvOffset[0] - expF[0]) > 1e-5 || Math.abs(f.uvOffset[1] - expF[1]) > 1e-5) {
          throw new Error(`${team} lod${lod}: face ${role} uvOffset mismatch against prints.json`);
        }
      }
    }
    const tg = readGlb(path.join(SRC, meta.files.team)), teamByName = Object.fromEntries(tg.json.nodes.map((n) => [n.name, n]));
    const glbNode = (name, src) => (src === 'team' ? teamByName : sharedByName)[name];
    const pivot = (part) => {
      if (!VALID_PARTS.has(part)) throw new Error(`${team} lod${lod}: invalid part ${part}`);
      const n = sharedByName[part] || teamByName[part];
      if (!n) throw new Error(`${team} lod${lod}: no pivot node ${part}`);
      return nodeMat(n);
    };
    if (!out.shoulder && sharedByName.att0_arm_l) {
      const shM = mul(inv(pivot('att0_torso')), nodeMat(sharedByName.att0_arm_l));
      out.shoulder = round([shM[9], shM[10], shM[11]], 5);
    }
    const list = [];
    for (const name of Object.keys(meta.nodes).sort()) {
      const nd = meta.nodes[name];
      const n = glbNode(name, nd.src);
      if (!n || n.mesh == null) throw new Error(`${team} lod${lod}: node ${name} (${nd.src}) missing`);
      // Keep the entire item node (including non-item paint slots) distinct from the gripping hand,
      // and tag attendant arm/cuff/hand/item placements with their shoulder side (1 = left, -1 = right).
      // Right-side runners (att1, att3) carry their Rule 7 article on their outer right hand so their
      // inner left hand is free to grip the inset tub rail symmetrically with att0/att2.
      const owner = (name.match(/^(att\d|cap)_/) || [])[1] || '', role = /^att[0-3]_item(?:_|$)/.test(name) ? 'i' : name.endsWith('_torso') ? 't' : name.endsWith('_head') ? 'h' : '';
      let nm = nodeMat(n), limb = 0;
      if (/^att[0-3]_(?:arm|hand)_l(?:_|$)/.test(name)) limb = 1;
      else if (/^att[0-3]_(?:arm|hand)_r(?:_|$)/.test(name)) limb = -1;
      else if (role === 'i') {
        const ai = Number(owner[3]);
        if (ai % 2 === 1) {
          const al = sharedByName[`att${ai}_arm_l`], ar = sharedByName[`att${ai}_arm_r`];
          if (!al || !ar) throw new Error(`${team} lod${lod}: missing arm pivots for ${name}`);
          nm = mul(nodeMat(ar), mul(inv(nodeMat(al)), nm));
          limb = -1;
        } else {
          limb = 1;
        }
      }
      const local = round(mul(inv(pivot(nd.part)), nm));
      if (!local.every(Number.isFinite)) throw new Error(`${team} lod${lod}: non-finite transform for ${name}`);
      const entry = limb ? [nd.part, owner, role, local, limb] : [nd.part, owner, role, local];
      const key = JSON.stringify(entry);
      if (!placeKey.has(key)) { placeKey.set(key, L.places.length); L.places.push(entry); }
      const mk = nd.src === 'team' ? meshKey(tg, `t:${team}:`, n.mesh, 1) : meshKey(sg, 's:', n.mesh, 0);
      list.push([placeKey.get(key), mk]);
    }
    L.teams[team] = list;
    if (!out.teams[team]) {
      out.teams[team] = {
        palette: meta.palette,
        items: Object.fromEntries(Object.keys(meta.items).sort().map((k) => [k, meta.items[k].colour])),
        faces: Object.fromEntries(Object.keys(meta.faces).sort().map((k) => [k, round(meta.faces[k].uvOffset, 6)])),
        print: round(meta.printOffset, 6),
        variant: meta.body_variant,
        water: meta.water.restFill,
      };
    }
    if (!out.pivots) {
      out.pivots = {};
      for (const n of sg.json.nodes) {
        const nd = meta.nodes[n.name];
        if (nd && nd.part === n.name) {
          if (!nd.pos?.every(Number.isFinite) || !nd.rot?.every(Number.isFinite)) throw new Error(`invalid pivot ${n.name}`);
          out.pivots[n.name] = { p: round(nd.pos, 4), r: round(nd.rot, 5) };
        }
      }
    }
  }
  out.lods[lod] = L;
  console.log(`lod${lod}: ${Object.keys(L.meshes).length} meshes, ${L.places.length} placements, ${(size / 1024).toFixed(0)} KB raw so far`);
}

let atlasSrc = null;
if (!GEOMETRY_ONLY) {
  const atlasTmp = path.join(ROOT, 'tools', 'out', `crew-prints-q-${process.pid}.png`);
  fs.mkdirSync(path.dirname(atlasTmp), { recursive: true });
  try {
    quantizeAtlasPng(rawPrintsPng, atlasTmp);
    const pngBuf = fs.readFileSync(atlasTmp);
    atlasInfo = parsePngInfo(pngBuf, atlasTmp);
    if (atlasInfo.w !== AW || atlasInfo.h !== AH) throw new Error(`quantized prints.png ${atlasInfo.w}x${atlasInfo.h} != prints.json ${AW}x${AH}`);
    const atlasUri = 'data:image/png;base64,' + pngBuf.toString('base64');
    atlasSrc = `// Generated by tools/pack-crew.mjs from art-src/blender/export/crew/prints.png — do not edit.\nwindow.TR_CREW_ATLAS = ${JSON.stringify(atlasUri)};\n`;
    if (Buffer.byteLength(atlasSrc, 'utf8') > MAX_PACK_BYTES) throw new Error(`crew-prints.js exceeds 400 KiB pack budget`);
  } finally {
    try { if (fs.existsSync(atlasTmp)) fs.unlinkSync(atlasTmp); } catch (_) {}
  }
}

const empty = printsMeta.empty;
out.empty = [empty[2] / AW, empty[3] / AH];
const raw = Buffer.concat(chunks), z = zlib.deflateRawSync(raw, { level: 9 });
out.bin = z.toString('base64');
out.rawBytes = raw.length;
const src = `// Generated by tools/pack-crew.mjs from art-src/blender/export/crew — do not edit.\nwindow.TR_CREW = ${JSON.stringify(out)};\n`;
if (Buffer.byteLength(src, 'utf8') > MAX_PACK_BYTES) throw new Error(`${OUT}: exceeds 400 KiB pack budget (${src.length} bytes)`);

writeAtomic(OUT, src);
if (!GEOMETRY_ONLY && atlasSrc) writeAtomic(ATLAS_OUT, atlasSrc);
console.log(`re-wound ${flipped} triangles to match their normals`);
console.log(`${path.relative(ROOT, OUT)}: ${(src.length / 1024).toFixed(0)} KB (geometry ${(raw.length / 1024).toFixed(0)} KB raw → ${(z.length / 1024).toFixed(0)} KB deflated); ${path.relative(ROOT, ATLAS_OUT)}: ${GEOMETRY_ONLY ? `unchanged (${atlasInfo.w}x${atlasInfo.h}, sha256 ${atlasInfo.sha256.slice(0, 12)})` : (atlasSrc.length / 1024).toFixed(0) + ' KB'}`);
