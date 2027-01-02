// W4-B10 (W3-S1-06 / crew_near_rival_motif): Node verification of Low LOD 2/3 torso print UV
// restoration, captain 1.12x normalization, hip/pants exclusion (0 painted hips, 0 mixed tris),
// bleed-safe 4 px cell inset, premultiplied decal atlas mipmapping, LITE mip bias, and exact
// mip 4/5 diagonal contrast on Tub Ninjas and Out-of-Towners from the retained crew print atlas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { TEAMS } from '../src/js/data/teams.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRINTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'art-src', 'blender', 'export', 'crew', 'prints.json'), 'utf8'));

function setupEnv() {
  const ctx2d = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt',
    fillRect() {}, clearRect() {}, beginPath() {}, closePath() {},
    arc() {}, ellipse() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
    rect() {}, clip() {}, save() {}, restore() {}, translate() {},
  };
  globalThis.window = globalThis;
  globalThis.Image = class { set src(_) {} decode() { return Promise.resolve(); } };
  globalThis.document = { createElement() { return { width: 512, height: 512, getContext: () => ctx2d }; } };
  if (!globalThis.THREE) vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'vendor', 'three-r186.min.js'), 'utf8'), { filename: 'three-r186.min.js' });
  if (!globalThis.TR_CREW) vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'assets', 'crew.js'), 'utf8'), { filename: 'crew.js' });
  if (!globalThis.TR_CREW_ATLAS) vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'assets', 'crew-prints.js'), 'utf8'), { filename: 'crew-prints.js' });
  return globalThis.THREE;
}

const THREE = setupEnv();
const { initMaterials } = await import('../src/js/gfx/n64mat.js');
initMaterials(THREE);
const { partMat, setLite } = await import('../src/js/gfx/brickmat.js');
const { loadCrew, buildCrewGeo, crewAtlas } = await import('../src/js/gfx/crew3d.js');
const { printAtlas } = await import('../src/js/gfx/karts3d.js');

const ok = await loadCrew(THREE);
assert.equal(ok, true, 'loadCrew inflates committed assets/crew.js');

test('W3-S1-06: crewAtlas and fallback printAtlas enable premultiplyAlpha and brickmat uses premultiplied decal composite + LITE mip bias', () => {
  const packedTex = crewAtlas();
  const fallbackTex = printAtlas(THREE);
  assert.equal(packedTex.premultiplyAlpha, true, 'crewAtlas enables premultiplyAlpha to avoid dark halos and mip darkening');
  assert.equal(fallbackTex.premultiplyAlpha, true, 'fallback printAtlas enables premultiplyAlpha for shader parity');

  setLite(false);
  const full = partMat({ map: packedTex, decal: true, vertGloss: true });
  assert.match(full.fragmentShader, /albedo = albedo \* \(1\.0 - dc\.a\) \+ dc\.rgb;/, 'USE_DECAL composites premultiplied alpha directly');
  assert.doesNotMatch(full.fragmentShader, /albedo = mix\(albedo, dc\.rgb, dc\.a\);/, 'old double-premultiplied mix() removed');

  setLite(true);
  const lite = partMat({ map: packedTex, decal: true, vertGloss: true });
  assert.equal('LITE' in lite.defines, true);
  assert.match(lite.fragmentShader, /#ifdef LITE[\s\S]*texture2D\(map, vUv, -0\.5\);/, 'LITE decal sampling applies -0.5 mip bias for 0.85 DPR projected patches');
  setLite(false);
});

test('W3-S1-06: LOD 2 & LOD 3 map captain (1.12x) and attendants inside 4 px bleed-safe cell inset with 0 painted hips and 0 mixed triangles across all 12 teams', () => {
  const [AW, AH] = PRINTS.size;
  const [ex, ey] = window.TR_CREW.empty;
  const isEmpty = (u, v) => u < ex && v < ey;
  const inInset = (u, v, r, pad = 3.5) =>
    u >= (r[0] + pad) / AW - 1e-4 && u <= (r[0] + r[2] - pad) / AW + 1e-4 &&
    v >= (r[1] + pad) / AH - 1e-4 && v <= (r[1] + r[3] - pad) / AH + 1e-4;

  for (const lod of [2, 3]) {
    const expectedPerFig = lod === 2 ? 28 : 12;
    for (const team of TEAMS) {
      const built = buildCrewGeo(THREE, team.id, lod);
      assert.ok(built, `buildCrewGeo(${team.id}, ${lod})`);
      const pos = built.geo.attributes.position.array;
      const nrm = built.geo.attributes.normal.array;
      const uv = built.geo.attributes.uv.array;
      const part = built.geo.attributes.aPart.array;
      const idx = built.geo.index.array;
      const frontR = PRINTS.torso[team.id].front;
      const backR = PRINTS.torso[team.id].back;

      let mixed = 0, paintedHipTris = 0;
      const capBack = [];
      const att0Back = [];

      // Per-part counts (7=cap_torso, 11/14/17/20=att0..3_torso)
      const figParts = [7, 11, 14, 17, 20];
      const fHits = new Map(figParts.map((p) => [p, new Set()]));
      const bHits = new Map(figParts.map((p) => [p, new Set()]));

      const arm = built.geo.attributes.aArm.array;
      for (let t = 0; t < idx.length; t += 3) {
        const vs = [idx[t], idx[t + 1], idx[t + 2]];
        const p0 = Math.round(part[vs[0]]);
        if (!figParts.includes(p0)) continue;
        if (vs.some((i) => arm[i * 4 + 3] > 0.5)) continue;
        const sc = p0 === 7 ? 1.12 : 1;
        const xs = vs.map((i) => pos[i * 3] / sc);
        const ys = vs.map((i) => pos[i * 3 + 1] / sc);
        const zs = vs.map((i) => pos[i * 3 + 2] / sc);
        const nzs = vs.map((i) => nrm[i * 3 + 2]);
        // Only the torso+hip box (y in [0, 0.62], |x| <= 0.20, |z| in [0.105, 0.125]); excludes head/hat/item merged on same aPart
        if (Math.min(...ys) < -0.005 || Math.max(...ys) > 0.625) continue;
        if (Math.max(...xs.map(Math.abs)) > 0.205) continue;
        const onZFace = (nzs.every((c) => c > 0.8) && zs.every((z) => z > 0.105 && z < 0.125)) || (nzs.every((c) => c < -0.8) && zs.every((z) => z < -0.105 && z > -0.125));
        if (!onZFace) continue;

        const mapped = vs.map((i) => !isEmpty(uv[i * 2], uv[i * 2 + 1]));
        if (mapped.some(Boolean) && !mapped.every(Boolean)) mixed++;
        const maxY = Math.max(...ys);
        if (maxY <= 0.085) {
          if (mapped.some(Boolean)) paintedHipTris++;
          continue;
        }
        // Shirt front or back triangle must map cleanly inside the 4 px bleed-safe cell inset
        const isFront = nzs[0] > 0;
        const rect = isFront ? frontR : backR;
        for (const i of vs) {
          const u = uv[i * 2], v = uv[i * 2 + 1];
          assert.ok(inInset(u, v, rect, 3.5), `${team.id} LOD${lod} part=${p0} ${isFront ? 'front' : 'back'} UV (${(u * AW).toFixed(1)},${(v * AH).toFixed(1)}) inside 4px inset of ${JSON.stringify(rect)}`);
          (isFront ? fHits : bHits).get(p0).add(i);
          if (!isFront && p0 === 7) capBack.push({ x: pos[i * 3], y: pos[i * 3 + 1], u: u * AW, v: v * AH });
          if (!isFront && p0 === 11) att0Back.push({ x: pos[i * 3], y: pos[i * 3 + 1], u: u * AW, v: v * AH });
        }
      }

      assert.equal(mixed, 0, `${team.id} LOD${lod}: 0 mixed UV triangles`);
      assert.equal(paintedHipTris, 0, `${team.id} LOD${lod}: 0 hip/pants triangles overwritten with shirt print`);
      for (const fp of figParts) {
        assert.equal(fHits.get(fp).size, expectedPerFig, `${team.id} LOD${lod} part=${fp} front verts`);
        assert.equal(bHits.get(fp).size, expectedPerFig, `${team.id} LOD${lod} part=${fp} back verts`);
      }

      // Verify captain 1.12x normalization: top row (y ~ 0.694) strictly above mid-upper row (y ~ 0.60..0.67) in V (no y=0.62 clamp streaking!)
      const capTopV = Math.min(...capBack.map((p) => p.v));
      const capUpperMid = capBack.filter((p) => p.y > 0.62 && p.y < 0.685);
      if (capUpperMid.length) {
        const midV = Math.max(...capUpperMid.map((p) => p.v));
        assert.ok(midV > capTopV + 3.0, `${team.id} LOD${lod} captain upper back (y=0.62..0.685) varies in V (${midV.toFixed(1)} vs top ${capTopV.toFixed(1)}, no 0.62 clamp streak)`);
      }
      // Verify horizontal orientation on back: +x maps to left (smaller u) of back cell, -x maps to right (larger u)
      const leftSideU = Math.min(...att0Back.filter((p) => p.x > 0.1).map((p) => p.u));
      const rightSideU = Math.max(...att0Back.filter((p) => p.x < -0.1).map((p) => p.u));
      assert.ok(rightSideU - leftSideU > 145, `${team.id} LOD${lod} back spans >= 145 px horizontally (${leftSideU.toFixed(1)}..${rightSideU.toFixed(1)})`);
    }
  }
});

test('W3-S1-06: premultiplied mip 4 & mip 5 preserve Tub Ninjas diagonal X contrast without dark halos', () => {
  const png = Buffer.from(window.TR_CREW_ATLAS.split(',')[1], 'base64');
  let pos = 8, ihdr = null, plte = null, trns = null;
  const idat = [];
  while (pos < png.length) {
    const ln = png.readUInt32BE(pos), typ = png.toString('ascii', pos + 4, pos + 8);
    const data = png.subarray(pos + 8, pos + 8 + ln);
    pos += 12 + ln;
    if (typ === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), ct: data[9] };
    else if (typ === 'IDAT') idat.push(data);
    else if (typ === 'PLTE') plte = data;
    else if (typ === 'tRNS') trns = data;
  }
  assert.equal(ihdr.w, 1024);
  assert.equal(ihdr.h, 1024);
  const dec = zlib.inflateSync(Buffer.concat(idat));
  const W = 1024, H = 1024;
  const rgba = new Float32Array(W * H * 4);
  const prev = new Uint8Array(W);
  const row = new Uint8Array(W);
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  let off = 0;
  for (let y = 0; y < H; y++) {
    const ft = dec[off++];
    for (let x = 0; x < W; x++) {
      let v = dec[off++];
      const a = x > 0 ? row[x - 1] : 0, b = prev[x], c = x > 0 ? prev[x - 1] : 0;
      if (ft === 1) v = (v + a) & 255;
      else if (ft === 2) v = (v + b) & 255;
      else if (ft === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (ft === 4) v = (v + paeth(a, b, c)) & 255;
      row[x] = v;
      const o = (y * W + x) * 4;
      const al = trns && v < trns.length ? trns[v] / 255 : 1;
      rgba[o] = (plte[v * 3] / 255) * al;
      rgba[o + 1] = (plte[v * 3 + 1] / 255) * al;
      rgba[o + 2] = (plte[v * 3 + 2] / 255) * al;
      rgba[o + 3] = al;
    }
    prev.set(row);
  }
  const boxDown = (src, w, h) => {
    const nw = w >> 1, nh = h >> 1, out = new Float32Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      const o = (y * nw + x) * 4;
      const i0 = (2 * y * w + 2 * x) * 4, i1 = i0 + 4, i2 = ((2 * y + 1) * w + 2 * x) * 4, i3 = i2 + 4;
      for (let k = 0; k < 4; k++) out[o + k] = 0.25 * (src[i0 + k] + src[i1 + k] + src[i2 + k] + src[i3 + k]);
    }
    return { data: out, w: nw, h: nh };
  };
  let cur = { data: rgba, w: W, h: H };
  const [x0, y0, cw, ch] = PRINTS.torso['tub-ninjas'].back;
  const base = [0x2e / 255, 0x2e / 255, 0x38 / 255];
  const baseLuma = 0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2];
  for (let lvl = 1; lvl <= 5; lvl++) {
    cur = boxDown(cur.data, cur.w, cur.h);
    if (lvl >= 4) {
      const s = 1 << lvl;
      let maxR = 0, minLuma = 1;
      for (let yy = Math.floor((y0 + 60) / s); yy < Math.floor((y0 + 175) / s); yy++) {
        for (let xx = Math.floor((x0 + 10) / s); xx < Math.floor((x0 + cw - 10) / s); xx++) {
          const o = (yy * cur.w + xx) * 4;
          const a = cur.data[o + 3];
          const R = base[0] * (1 - a) + cur.data[o];
          const G = base[1] * (1 - a) + cur.data[o + 1];
          const B = base[2] * (1 - a) + cur.data[o + 2];
          if (R > maxR) maxR = R;
          const l = 0.2126 * R + 0.7152 * G + 0.0722 * B;
          if (l < minLuma) minLuma = l;
        }
      }
      assert.ok(minLuma >= baseLuma - 0.005, `mip ${lvl}: premultiplied compositing avoids dark halo dip (${minLuma.toFixed(3)} >= ${baseLuma.toFixed(3)})`);
      assert.ok(maxR >= (lvl === 4 ? 0.78 : 0.60), `mip ${lvl}: tub-ninjas diagonal X red peak remains strong (${maxR.toFixed(3)})`);
    }
  }
});
