// Blender models from compact packs (window.TR_MODELS2, written by tools/pack-models.mjs): per material slot,
// non-indexed triangles with Int16 centimetre positions, Int16 UVs and sRGB byte colours; flat normals rebuilt
// here. Re-skinned with the N64 materials: Gouraud-lit vertex colours, and the `wall` slot takes a painted facade
// texture when one exists. Conventions (art-src/blender/README.md): metres, Y-up, origin at the front-centre at
// grade, facade faces +Z.
import { litMat, isLite, matVariantKey } from './brickmat.js';
import { tex, hasArt } from './textures.js';
import { decodeBase64, unpackModelPack, unpackModelV } from './modelpack.js';
import { OWNERS, tagOwner, disposeTree } from './dispose.js';
export { unpackModelV };

const built = {};

export function modelCacheKey(name, opts = {}) {
  const f = opts.facades
    ? Object.keys(opts.facades).sort().map((s) => {
      const v = opts.facades[s];
      return v && hasArt(v) ? `${s}=${v}` : '';
    }).filter(Boolean).join(',')
    : '';
  const tint = opts.wallTint || '';
  return `${name}|${matVariantKey()}|f:${f}|t:${tint}`;
}
export function modelCacheKeys() { return Object.keys(built); }
export function clearModelCache() {
  for (const k of Object.keys(built)) {
    disposeTree(built[k], { allowedOwners: [OWNERS.TEMPLATE] });
    delete built[k];
  }
}

function dec(v, T) {
  if (v instanceof T) return v;
  const u = decodeBase64(v);
  return new T(u.buffer, u.byteOffset, u.byteLength / T.BYTES_PER_ELEMENT);
}

export function decodeModelPack(pack) {
  const b64 = window.TR_MODEL_PACKS && window.TR_MODEL_PACKS[pack];
  if (!b64) return false;
  const decoded = unpackModelPack(b64);
  const M = (window.TR_MODELS2 = window.TR_MODELS2 || {});
  Object.assign(M, decoded);
  return true;
}

export function hasModel(name) { return !!(window.TR_MODELS2 && window.TR_MODELS2[name]); }

function mergeGeos(THREE, list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    uv.set(g.attributes.uv.array, o * 2);
    col.set(g.attributes.color.array, o * 3);
    g.dispose();
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

// Resolves to a template Group; cloneModel() places copies (geometry is shared).
// painted-facade landmarks whose art leaves the ground floor plain, so their modelled shop windows line up (checked
// in close views); every other painted facade paints its ground-floor openings too, and keeps no upright panes
const KEEP_GROUND_PANES = new Set(['fordyce', 'superior', 'ozark', 'buckstaff']);
export function loadModel(name, opts = {}) {
  const lite = isLite(), key = modelCacheKey(name, opts);
  if (built[key]) return Promise.resolve(built[key]);
  const THREE = window.THREE;
  if (!hasModel(name)) return Promise.reject(new Error('model not packed: ' + name));
  const M = window.TR_MODELS2[name], root = tagOwner(new THREE.Group(), OWNERS.TEMPLATE), mergedRoofTrim = [];
  for (const [slot, d] of Object.entries(M)) {
    const P = dec(d.p, Int16Array), UV = dec(d.uv, Int16Array), C = dec(d.c, Uint8Array), n = d.n;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) { pos[i] = P[i] / 100; col[i] = C[i] / 255; }
    for (let i = 0; i < n * 2; i += 2) { uv[i] = UV[i] / 1024; uv[i + 1] = unpackModelV(UV[i + 1]); }
    // flat normal per triangle
    for (let t = 0; t < n; t += 3) {
      const a = t * 3, b = a + 3, c = a + 6;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      for (let k = 0; k < 3; k++) { nor[a + k * 3] = nx; nor[a + k * 3 + 1] = ny; nor[a + k * 3 + 2] = nz; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // a building whose facade art paints its upper windows keeps its sloped glass (lanterns, skylights) and its
    // ground-floor shop windows (the art leaves that storey plain brick); the modelled upright panes higher up stood
    // proud of the painted openings, half a bay out of register
    if (slot === 'glass' && opts.facades && Object.values(opts.facades).some((f) => f && hasArt(f))) {
      const keep = [];
      let y0 = Infinity; for (let i = 1; i < n * 3; i += 3) y0 = Math.min(y0, pos[i]);
      for (let t = 0; t < n; t += 3) {
        const top = Math.max(pos[t * 3 + 1], pos[t * 3 + 4], pos[t * 3 + 7]);
        if (Math.abs(nor[t * 3 + 1]) > 0.3 || (top < y0 + 4.6 && KEEP_GROUND_PANES.has(name))) keep.push(t, t + 1, t + 2);
      }
      if (!keep.length) { g.dispose(); continue; }
      g.setIndex(keep);
    }
    g.computeBoundingSphere();
    const facade = opts.facades && opts.facades[slot];
    // On Low tier, merge non-textured roof + trim slots into one landmark draw without dropping triangles.
    if (lite && name !== 'goat-rock' && (slot === 'roof' || slot === 'trim') && !(facade && hasArt(facade))) {
      mergedRoofTrim.push(g);
      continue;
    }
    // brick courses on walls (1 uv unit = 4 m), studs on flat roofs and ledges
    const pat = name === 'goat-rock' ? { pattern: ['bricks', 'studs'], uvScale: 4, tile: 4.48, patAmt: 0.6 } : slot === 'wall' ? { pattern: 'bricks', uvScale: 4, tile: 1.12, patAmt: 0.8 } : slot === 'roof' || slot === 'trim' ? { pattern: ['bricks', 'studs'], uvScale: 4, tile: 1.12, patAmt: 0.7, roof: slot === 'roof' } : {};
    const mGloss = name === 'goat-rock' ? 0.2 : slot === 'glass' ? 0.92 : 0.26;
    const mat = facade && hasArt(facade) ? litMat({ map: tex(facade), flatTint: true, tint: opts.wallTint || '#ffffff', ...pat, patAmt: 0.55, gloss: 0.26, footAO: true }) : litMat({ ...pat, gloss: mGloss, footAO: true, glass: slot === 'glass' });
    tagOwner(g, OWNERS.TEMPLATE);
    tagOwner(mat, OWNERS.TEMPLATE);
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = slot; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    mesh.userData.caster = true;
    root.add(mesh);
  }
  if (mergedRoofTrim.length) {
    const g = mergedRoofTrim.length === 1 ? mergedRoofTrim[0] : mergeGeos(THREE, mergedRoofTrim);
    const mat = litMat({ pattern: ['bricks', 'studs'], uvScale: 4, tile: 1.12, patAmt: 0.7, roof: true, gloss: 0.26, footAO: true });
    tagOwner(g, OWNERS.TEMPLATE);
    tagOwner(mat, OWNERS.TEMPLATE);
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'roof-trim'; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    mesh.userData.caster = true;
    root.add(mesh);
  }
  built[key] = root;
  return Promise.resolve(root);
}

export function cloneModel(template, x, y, z, yaw, scale = 1) {
  const g = template.clone(true);
  g.position.set(x, y, z);
  g.rotation.y = yaw;
  g.scale.setScalar(scale);
  g.updateMatrix();
  g.matrixAutoUpdate = false;
  return g;
}
