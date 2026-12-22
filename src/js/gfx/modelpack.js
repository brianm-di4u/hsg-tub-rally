// Lossless model-pack decoder (RFC 1951 raw DEFLATE + binary TOC unpacker).
// Zero external dependencies and 100% synchronous so classic-script packs work identically on file://,
// in browsers without DecompressionStream, and in Node tools (tools/track/check.mjs).

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function makeTree(lens, n) {
  let max = 0;
  for (let i = 0; i < n; i++) if (lens[i] > max) max = lens[i];
  const counts = new Int32Array(max + 1);
  for (let i = 0; i < n; i++) if (lens[i]) counts[lens[i]]++;
  const offs = new Int32Array(max + 1);
  for (let b = 1; b < max; b++) offs[b + 1] = offs[b] + counts[b];
  const syms = new Int32Array(offs[max] + counts[max]);
  for (let i = 0; i < n; i++) if (lens[i]) syms[offs[lens[i]]++] = i;
  return { counts, syms, max };
}

let FIX_LIT = null, FIX_DIST = null;
function fixedTrees() {
  if (FIX_LIT) return [FIX_LIT, FIX_DIST];
  const ll = new Uint8Array(288);
  for (let i = 0; i < 144; i++) ll[i] = 8;
  for (let i = 144; i < 256; i++) ll[i] = 9;
  for (let i = 256; i < 280; i++) ll[i] = 7;
  for (let i = 280; i < 288; i++) ll[i] = 8;
  const dl = new Uint8Array(32).fill(5);
  FIX_LIT = makeTree(ll, 288); FIX_DIST = makeTree(dl, 32);
  return [FIX_LIT, FIX_DIST];
}

export function inflateRaw(src) {
  let pos = 0, bitBuf = 0, bitCnt = 0;
  let out = new Uint8Array(Math.max(256, src.length * 4)), oLen = 0;
  const grow = (need) => {
    if (oLen + need <= out.length) return;
    let cap = out.length;
    while (cap < oLen + need) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(out.subarray(0, oLen));
    out = next;
  };
  const bits = (n) => {
    while (bitCnt < n) {
      if (pos >= src.length) throw new Error('truncated deflate stream');
      bitBuf |= src[pos++] << bitCnt;
      bitCnt += 8;
    }
    const v = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n; bitCnt -= n;
    return v;
  };
  const sym = (tree) => {
    let code = 0, first = 0, idx = 0;
    for (let len = 1; len <= tree.max; len++) {
      code |= bits(1);
      const c = tree.counts[len];
      if (code - c < first) return tree.syms[idx + (code - first)];
      idx += c; first = (first + c) << 1; code <<= 1;
    }
    throw new Error('invalid huffman code');
  };
  for (;;) {
    const fin = bits(1), type = bits(2);
    if (type === 0) {
      bitBuf = 0; bitCnt = 0;
      if (pos + 4 > src.length) throw new Error('truncated stored block');
      const len = src[pos] | (src[pos + 1] << 8), nlen = src[pos + 2] | (src[pos + 3] << 8);
      pos += 4;
      if ((len ^ 0xffff) !== nlen || pos + len > src.length) throw new Error('bad stored block');
      grow(len); out.set(src.subarray(pos, pos + len), oLen); pos += len; oLen += len;
    } else if (type === 1 || type === 2) {
      let lit, dist;
      if (type === 1) [lit, dist] = fixedTrees();
      else {
        const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
        const cl = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) cl[CLORD[i]] = bits(3);
        const clt = makeTree(cl, 19);
        const lens = new Uint8Array(hlit + hdist);
        let i = 0;
        while (i < lens.length) {
          const s = sym(clt);
          if (s < 16) lens[i++] = s;
          else if (s === 16) { const rep = bits(2) + 3, prev = lens[i - 1]; for (let k = 0; k < rep; k++) lens[i++] = prev; }
          else if (s === 17) { const rep = bits(3) + 3; for (let k = 0; k < rep; k++) lens[i++] = 0; }
          else { const rep = bits(7) + 11; for (let k = 0; k < rep; k++) lens[i++] = 0; }
        }
        lit = makeTree(lens, hlit);
        dist = makeTree(lens.subarray(hlit), hdist);
      }
      for (;;) {
        const s = sym(lit);
        if (s < 256) { grow(1); out[oLen++] = s; }
        else if (s === 256) break;
        else {
          const li = s - 257;
          const length = LBASE[li] + (LEXTRA[li] ? bits(LEXTRA[li]) : 0);
          const di = sym(dist);
          const distance = DBASE[di] + (DEXTRA[di] ? bits(DEXTRA[di]) : 0);
          if (distance > oLen) throw new Error('bad deflate distance');
          grow(length);
          for (let k = 0; k < length; k++) { out[oLen] = out[oLen - distance]; oLen++; }
        }
      }
    } else throw new Error('bad deflate block type');
    if (fin) break;
  }
  return out.subarray(0, oLen);
}

export function decodeBase64(b64) {
  if (typeof atob === 'function') {
    const s = atob(b64), u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export function unpackModelPack(b64) {
  const raw = inflateRaw(decodeBase64(b64));
  if (raw.length < 4) throw new Error('truncated model pack');
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const tocLen = dv.getUint32(0, true);
  if (4 + tocLen > raw.length) throw new Error('invalid model pack header');
  const tocBytes = raw.subarray(4, 4 + tocLen);
  const tocStr = typeof TextDecoder === 'function' ? new TextDecoder().decode(tocBytes) : Buffer.from(tocBytes).toString('utf8');
  const toc = JSON.parse(tocStr);
  let off = 4 + tocLen;
  const models = {};
  for (const [name, slots] of Object.entries(toc)) {
    const M = (models[name] = {});
    for (const [slot, n] of Object.entries(slots)) {
      const pBytes = n * 6, uvBytes = n * 4, cBytes = n * 3;
      if (off + pBytes + uvBytes + cBytes > raw.length) throw new Error(`truncated model ${name}.${slot}`);
      const p = new Int16Array(raw.slice(off, off + pBytes).buffer); off += pBytes;
      const uv = new Int16Array(raw.slice(off, off + uvBytes).buffer); off += uvBytes;
      const c = raw.slice(off, off + cBytes); off += cBytes;
      M[slot] = { n, p, uv, c };
    }
  }
  if (off !== raw.length) throw new Error('trailing bytes in model pack');
  return models;
}

// Blender glTF exports V with top-left origin (1 - v_blender); convert once at model load for Three.js flipY=true textures.
export function unpackModelV(vInt16) { return 1 - vInt16 / 1024; }
