#!/usr/bin/env node
// Blender GLB exports → compact model packs (assets/models-<pack>.js). Each model is stored per material slot as
// non-indexed triangles: positions as Int16 centimetres, UVs as Int16 (1/1024), vertex colours as sRGB bytes
// (glTF COLOR_0 is linear; converted here). Flat normals are rebuilt at load, which is all an N64-style flat-shaded
// model needs. Typically ~40% of the base64 GLB size. File:// safe (plain classic script, no fetch).
//   node tools/pack-models.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { unpackModelPack } from '../src/js/gfx/modelpack.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'art-src', 'models.json'), 'utf8'));

function readGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB');
  let off = 12, json = null, bin = null;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4), data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8')); else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  return { json, bin };
}
const COMP = { 5120: [1, 'readInt8', 127], 5121: [1, 'readUInt8', 255], 5122: [2, 'readInt16LE', 32767], 5123: [2, 'readUInt16LE', 65535], 5125: [4, 'readUInt32LE', 0], 5126: [4, 'readFloatLE', 0] };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function accessor(g, i) {
  const a = g.json.accessors[i], bv = g.json.bufferViews[a.bufferView], [size, fn, norm] = COMP[a.componentType], nc = NCOMP[a.type];
  const stride = bv.byteStride || size * nc, base = (bv.byteOffset || 0) + (a.byteOffset || 0), out = [];
  for (let k = 0; k < a.count; k++) {
    const v = [];
    for (let c = 0; c < nc; c++) { let x = g.bin[fn](base + k * stride + c * size); if (a.normalized && norm) x /= norm; v.push(x); }
    out.push(v);
  }
  return out;
}
function nodeMatrix(n) {
  // only translation/rotation/scale or identity are expected (README: identity transform); apply T·R·S
  const t = n.translation || [0, 0, 0], r = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1];
  const [x, y, z, w] = r;
  const R = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
  return (p) => [R[0] * p[0] * s[0] + R[1] * p[1] * s[1] + R[2] * p[2] * s[2] + t[0], R[3] * p[0] * s[0] + R[4] * p[1] * s[1] + R[5] * p[2] * s[2] + t[1], R[6] * p[0] * s[0] + R[7] * p[1] * s[1] + R[8] * p[2] * s[2] + t[2]];
}

function compact(file) {
  const g = readGlb(fs.readFileSync(file));
  const slots = {};
  for (const n of g.json.nodes || []) {
    if (n.mesh == null) continue;
    const M = nodeMatrix(n);
    for (const pr of g.json.meshes[n.mesh].primitives) {
      const name = pr.material != null ? g.json.materials[pr.material].name || 'trim' : 'trim';
      const P = accessor(g, pr.attributes.POSITION).map(M);
      const UV = pr.attributes.TEXCOORD_0 != null ? accessor(g, pr.attributes.TEXCOORD_0) : null;
      const C = pr.attributes.COLOR_0 != null ? accessor(g, pr.attributes.COLOR_0) : null;
      const I = pr.indices != null ? accessor(g, pr.indices).map((v) => v[0]) : P.map((_, i) => i);
      const S = (slots[name] ||= { p: [], uv: [], c: [] });
      for (const i of I) {
        S.p.push(...P[i].map((v) => Math.round(v * 100)));
        S.uv.push(...(UV ? UV[i].map((v) => Math.round(v * 1024)) : [0, 0]));
        S.c.push(...(C ? C[i].slice(0, 3).map((v) => Math.round(Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2) * 255)) : [255, 255, 255]));
      }
    }
  }
  const out = {};
  for (const [name, S] of Object.entries(slots)) out[name] = { n: S.p.length / 3, p: Int16Array.from(S.p), uv: Int16Array.from(S.uv), c: Uint8Array.from(S.c) };
  if (!Object.keys(out).length) throw new Error('no mesh geometry in ' + file);
  return out;
}

export function encodeModelPack(models) {
  const toc = {};
  const chunks = [];
  for (const [name, slots] of Object.entries(models)) {
    toc[name] = {};
    for (const [slot, d] of Object.entries(slots)) {
      toc[name][slot] = d.n;
      chunks.push(
        Buffer.from(d.p.buffer, d.p.byteOffset, d.p.byteLength),
        Buffer.from(d.uv.buffer, d.uv.byteOffset, d.uv.byteLength),
        Buffer.from(d.c.buffer, d.c.byteOffset, d.c.byteLength),
      );
    }
  }
  const tocBuf = Buffer.from(JSON.stringify(toc), 'utf8');
  const hdr = Buffer.alloc(4);
  hdr.writeUInt32LE(tocBuf.length, 0);
  return zlib.deflateRawSync(Buffer.concat([hdr, tocBuf, ...chunks]), { level: 9 }).toString('base64');
}

function verifyPack(pack, models, b64) {
  const decoded = unpackModelPack(b64);
  const wantNames = Object.keys(models), gotNames = Object.keys(decoded);
  if (wantNames.length !== gotNames.length) throw new Error(`pack ${pack}: model count mismatch`);
  for (const name of wantNames) {
    const wantM = models[name], gotM = decoded[name];
    if (!gotM) throw new Error(`pack ${pack}: missing decoded model ${name}`);
    for (const [slot, wd] of Object.entries(wantM)) {
      const gd = gotM[slot];
      if (!gd || gd.n !== wd.n) throw new Error(`pack ${pack}: slot ${name}.${slot} count mismatch`);
      if (!Buffer.from(gd.p.buffer, gd.p.byteOffset, gd.p.byteLength).equals(Buffer.from(wd.p.buffer, wd.p.byteOffset, wd.p.byteLength))) throw new Error(`pack ${pack}: ${name}.${slot} positions mismatch`);
      if (!Buffer.from(gd.uv.buffer, gd.uv.byteOffset, gd.uv.byteLength).equals(Buffer.from(wd.uv.buffer, wd.uv.byteOffset, wd.uv.byteLength))) throw new Error(`pack ${pack}: ${name}.${slot} UVs mismatch`);
      if (!Buffer.from(gd.c.buffer, gd.c.byteOffset, gd.c.byteLength).equals(Buffer.from(wd.c.buffer, wd.c.byteOffset, wd.c.byteLength))) throw new Error(`pack ${pack}: ${name}.${slot} colors mismatch`);
    }
  }
}

export function buildModelPacks(root = ROOT, manifest = spec) {
  const seen = new Set(), errors = [], packs = {};
  for (const it of manifest.items || []) {
    if (!it.name || !it.pack || !it.src) { errors.push(`invalid item: ${JSON.stringify(it)}`); continue; }
    if (seen.has(it.name)) { errors.push(`duplicate model id: ${it.name}`); continue; }
    seen.add(it.name);
    const file = path.join(root, 'art-src', it.src);
    if (!fs.existsSync(file)) { errors.push(`missing ${it.src}`); continue; }
    try { (packs[it.pack] ||= {})[it.name] = compact(file); } catch (e) { errors.push(`${it.src}: ${e.message}`); }
  }
  if (errors.length) throw new Error(errors.join('; '));
  const staged = [];
  for (const [pack, models] of Object.entries(packs)) {
    const b64 = encodeModelPack(models);
    verifyPack(pack, models, b64);
    const out = path.join(root, 'assets', `models-${pack}.js`);
    const content = `/* Spa City Tub Rally model pack "${pack}" (Blender scripts in art-src/blender, MIT). Generated by tools/pack-models.mjs. */\n(function(){var P=window.TR_MODEL_PACKS=window.TR_MODEL_PACKS||{};P[${JSON.stringify(pack)}]=${JSON.stringify(b64)};})();\n`;
    staged.push({ pack, models, out, content });
  }
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
  const tmps = [];
  try {
    for (const s of staged) {
      const tmp = `${s.out}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, s.content);
      tmps.push({ tmp, out: s.out });
    }
    for (const t of tmps) fs.renameSync(t.tmp, t.out);
  } catch (e) {
    for (const t of tmps) try { if (fs.existsSync(t.tmp)) fs.unlinkSync(t.tmp); } catch { /* ignore */ }
    throw e;
  }
  return staged;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const staged = buildModelPacks();
    for (const s of staged) {
      console.log(path.relative(ROOT, s.out), Object.keys(s.models).join(', '), (fs.statSync(s.out).size / 1024).toFixed(1), 'KB');
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
