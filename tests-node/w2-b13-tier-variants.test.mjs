import test from 'node:test';
import assert from 'node:assert/strict';

import { setLite, setBevel, setShadowDefault, setAlphaCoverage, matFlags, matVariantKey, worldMat, partMat } from '../src/js/gfx/brickmat.js';
import { initMaterials } from '../src/js/gfx/n64mat.js';
import { modelCacheKey, loadModel } from '../src/js/gfx/models.js';
import { Renderer } from '../src/js/gfx/renderer.js';
import { SunShadow } from '../src/js/gfx/shadows.js';
import { TIERS, Governor, CLIMB } from '../src/js/gfx/tiers.js';

function makeMockThree({ isWebGL2 = true, antialias = true, samples = 4 } = {}) {
  const disposals = [];
  class Vector2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; return this; } }
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    fromArray(a) { this.x = a[0]; this.y = a[1]; this.z = a[2]; return this; }
    normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
    cross() { return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  }
  class Color {
    constructor(v = 0xffffff) { this.r = 1; this.g = 1; this.b = 1; this.v = v; }
    fromArray(a) { this.r = a[0]; this.g = a[1]; this.b = a[2]; return this; }
    set(v) { this.v = v; return this; }
    setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; return this; }
    lerp() { return this; }
    getHexString() { return 'abcdef'; }
  }
  class Matrix4 { constructor() { this.elements = new Float32Array(16); } copy() { return this; } multiplyMatrices() { return this; } }
  class BufferAttribute { constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize; } }
  class Float32BufferAttribute extends BufferAttribute { constructor(a, n) { super(new Float32Array(a), n); } }
  class BufferGeometry {
    constructor() { this.attributes = {}; this.userData = {}; }
    setAttribute(k, v) { this.attributes[k] = v; }
    setIndex(i) { this.index = i; }
    computeBoundingSphere() { this.boundingSphere = { center: new Vector3(), radius: 1 }; }
    dispose() { disposals.push({ type: 'geo', ref: this }); }
  }
  class ShaderMaterial {
    constructor(opts = {}) { Object.assign(this, opts); this.defines = { ...(opts.defines || {}) }; this.uniforms = opts.uniforms || {}; this.userData = {}; }
    dispose() { disposals.push({ type: 'mat', ref: this }); }
  }
  class DepthTexture {
    constructor(w, h) { this.w = w; this.h = h; this.isTexture = true; this.userData = {}; }
    dispose() { disposals.push({ type: 'tex', ref: this }); }
  }
  class WebGLRenderTarget {
    constructor(w, h, opts = {}) {
      this.width = w; this.height = h; this.samples = opts.samples || 0;
      this.depthTexture = opts.depthTexture || null;
      this.texture = { isTexture: true, userData: {} };
      this.userData = {};
    }
    setSize(w, h) { this.width = w; this.height = h; }
    dispose() { disposals.push({ type: 'rt', ref: this, w: this.width, h: this.height }); }
  }
  class Object3D {
    constructor() { this.children = []; this.userData = {}; this.position = new Vector3(); this.rotation = { x: 0, y: 0, z: 0 }; this.scale = { setScalar() {} }; this.visible = true; }
    add(o) { this.children.push(o); }
    updateMatrix() {}
    updateMatrixWorld() {}
    traverseVisible(fn) { fn(this); for (const c of this.children) c.traverseVisible?.(fn); }
  }
  class Group extends Object3D {}
  class Scene extends Object3D {}
  class Mesh extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m; this.isMesh = true; } }
  class PerspectiveCamera extends Object3D {
    constructor(fov, aspect, near, far) { super(); this.fov = fov; this.aspect = aspect; this.near = near; this.far = far; this.projectionMatrix = new Matrix4(); this.projectionMatrixInverse = new Matrix4(); this.matrixWorldInverse = new Matrix4(); }
    updateProjectionMatrix() {}
  }
  class OrthographicCamera extends Object3D {
    constructor(l, r, t, b, n, f) { super(); this.left = l; this.right = r; this.top = t; this.bottom = b; this.near = n; this.far = f; this.projectionMatrix = new Matrix4(); this.matrixWorldInverse = new Matrix4(); this.up = new Vector3(0, 1, 0); }
    lookAt() {}
    updateProjectionMatrix() {}
  }
  class WebGLRenderer {
    constructor(opts = {}) {
      this.opts = opts;
      this.capabilities = { isWebGL2 };
      this.info = { autoReset: true, render: { calls: 0, triangles: 0 }, reset() { this.render.calls = 0; this.render.triangles = 0; } };
      this._rt = null;
      this._raw = {
        SAMPLES: 0x80A9,
        getContextAttributes: () => ({ antialias: !!(opts.antialias && antialias) }),
        getParameter: (p) => (p === 0x80A9 ? (opts.antialias && antialias ? samples : 0) : 0),
      };
    }
    getContext() { return this._raw; }
    setPixelRatio() {}
    setSize(w, h) { this._w = w; this._h = h; }
    setClearColor() {}
    getClearColor() {}
    getClearAlpha() { return 1; }
    clear() {}
    setRenderTarget(rt) { this._rt = rt; }
    render() { this.info.render.calls += 1; this.info.render.triangles += 2; }
    resetState() {}
  }
  return {
    disposals,
    THREE: {
      ColorManagement: { enabled: true }, LinearSRGBColorSpace: 'srgb-linear', NoToneMapping: 0,
      FrontSide: 0, DoubleSide: 2, LinearFilter: 1, NearestFilter: 2, RGBAFormat: 1, UnsignedByteType: 1, UnsignedIntType: 2,
      Vector2, Vector3, Color, Matrix4, BufferAttribute, Float32BufferAttribute, BufferGeometry, ShaderMaterial,
      DepthTexture, WebGLRenderTarget, Group, Scene, Mesh, PerspectiveCamera, OrthographicCamera, WebGLRenderer,
    },
  };
}

test('W3-S5-03: matVariantKey and modelCacheKey distinguish tier flags, MSAA coverage, facades, and wallTint', async () => {
  const { THREE } = makeMockThree();
  globalThis.window = { THREE, TR_MODELS2: { demo: { wall: { n: 3, p: new Int16Array([0, 0, 0, 100, 0, 0, 0, 100, 0]), uv: new Int16Array([0, 0, 1024, 0, 0, 1024]), c: new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255, 255]) } } } };
  initMaterials();

  setLite(true); setShadowDefault(false); setBevel(false); setAlphaCoverage(false);
  const kLow = modelCacheKey('demo');
  assert.deepEqual(matFlags(), { lite: true, shadows: false, bevel: false, a2c: false });
  assert.equal(matVariantKey(), 'l1s0b0a0');

  const tplLow = await loadModel('demo');
  const mLow = tplLow.children[0].material;
  assert.equal('LITE' in mLow.defines, true);
  assert.equal('USE_SHADOW' in mLow.defines, false);
  assert.equal('BEVEL' in mLow.defines, false);

  // Medium without MSAA vs Medium with MSAA produce distinct variant keys and templates
  setLite(false); setShadowDefault(true); setBevel(true); setAlphaCoverage(false);
  const kMedNoAA = modelCacheKey('demo');
  const tplMedNoAA = await loadModel('demo');
  assert.notEqual(kMedNoAA, kLow);
  assert.notEqual(tplMedNoAA, tplLow);
  assert.equal('LITE' in tplMedNoAA.children[0].material.defines, false);
  assert.equal('USE_SHADOW' in tplMedNoAA.children[0].material.defines, true);
  assert.equal('BEVEL' in tplMedNoAA.children[0].material.defines, true);
  const fadeNoAA = worldMat({ nearFade: true });
  assert.equal(!!fadeNoAA.alphaToCoverage, false, 'no A2C when alphaCoverage flag is false');
  assert.equal('A2C' in fadeNoAA.defines, false);

  setAlphaCoverage(true);
  const kMedAA = modelCacheKey('demo');
  const tplMedAA = await loadModel('demo');
  assert.notEqual(kMedAA, kMedNoAA);
  assert.notEqual(tplMedAA, tplMedNoAA);
  const fadeAA = worldMat({ nearFade: true });
  assert.equal(fadeAA.alphaToCoverage, true);
  assert.equal('A2C' in fadeAA.defines, true);
  const kartAA = partMat({});
  assert.equal(kartAA.alphaToCoverage, true);

  // Wall tint produces a distinct cache key and template
  const kTint = modelCacheKey('demo', { wallTint: '#EEDDCC' });
  assert.notEqual(kTint, kMedAA);
  const tplTint = await loadModel('demo', { wallTint: '#EEDDCC' });
  assert.notEqual(tplTint, tplMedAA);
  assert.equal(await loadModel('demo', { wallTint: '#EEDDCC' }), tplTint, 'same variant+tint reuses template');
});

test('W3-S5-03: Renderer gates SSAO on WebGL2, gates MSAA on real samples, and caps Low scene at ceil(0.85 * CSS) on native canvas', () => {
  // 1) Non-WebGL2 + High AO requested -> SSAO must NOT be created
  const mock1 = makeMockThree({ isWebGL2: false, antialias: true, samples: 4 });
  globalThis.window = { THREE: mock1.THREE, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 2 };
  const canvas = { clientWidth: 390, clientHeight: 844 };
  const r1 = new Renderer(canvas, { mode: 'native', antialias: true, dprCap: TIERS.high.dprCap, sceneScale: TIERS.high.sceneScale, ao: true });
  assert.equal(r1.isWebGL2, false);
  assert.equal(r1.ssao, null, 'no SSAO without WebGL2');

  // 2) WebGL2 without multisampling -> hasMSAA false, SSAO samples 0
  const mock2 = makeMockThree({ isWebGL2: true, antialias: false, samples: 0 });
  globalThis.window = { THREE: mock2.THREE, innerWidth: 390, innerHeight: 844, devicePixelRatio: 2 };
  const r2 = new Renderer(canvas, { mode: 'native', antialias: true, dprCap: TIERS.high.dprCap, sceneScale: TIERS.high.sceneScale, ao: true });
  assert.equal(r2.isWebGL2, true);
  assert.equal(r2.hasMSAA, false, 'non-MSAA context reports hasMSAA=false');
  assert.equal(r2.samples, 0);
  assert.ok(r2.ssao, 'WebGL2 instantiates SSAO');
  assert.equal(r2.ssao.samples, 0, 'SSAO does not request MSAA samples on non-MSAA context');
  r2.resize(true);
  assert.deepEqual(r2.size, { w: 780, h: 1688 }, 'High DPR 2 caps at 2x');
  assert.deepEqual(r2.sceneSize, { w: 780, h: 1688 });

  // 3) Low tier at DPR 2 on 390x844 and rotated 844x390 -> native >= 1 px/CSS, scene <= ceil(0.85 * CSS), passes include blit
  r2.ssao.dispose(); r2.ssao = null;
  r2.dprCap = TIERS.low.dprCap;
  r2.sceneScale = TIERS.low.sceneScale;
  r2.resize();
  assert.deepEqual(r2.size, { w: 390, h: 844 }, 'Low native backing store covers 390x844');
  assert.ok(r2.sceneSize.w <= Math.ceil(390 * 0.85) && r2.sceneSize.h <= Math.ceil(844 * 0.85), `Low scene ${r2.sceneSize.w}x${r2.sceneSize.h} <= ceil(0.85*CSS)`);
  assert.deepEqual(r2.sceneSize, { w: 332, h: 717 });
  assert.ok(r2.lowRT, 'Low creates offscreen 3D scene target');
  r2.render(0);
  assert.equal(r2.info.blit, true);
  assert.equal(r2.info.passes, 2, 'Low render records scene + blit pass');
  assert.equal(r2.info.draws, 2, 'draw count includes presentation blit');

  // Rotate to landscape 844x390
  canvas.clientWidth = 844; canvas.clientHeight = 390;
  r2.resize();
  assert.deepEqual(r2.size, { w: 844, h: 390 });
  assert.deepEqual(r2.sceneSize, { w: 717, h: 332 });

  // Promote to Medium (dprCap 1.5, sceneScale 1) at DPR 2 -> disposes lowRT, caps at 1.5 DPR
  const rtCountBefore = mock2.disposals.filter((d) => d.type === 'rt').length;
  r2.dprCap = TIERS.medium.dprCap;
  r2.sceneScale = TIERS.medium.sceneScale;
  r2.resize();
  assert.equal(r2.lowRT, null, 'Medium disposes Low render target');
  assert.equal(mock2.disposals.filter((d) => d.type === 'rt').length, rtCountBefore + 1);
  assert.deepEqual(r2.size, { w: Math.round(844 * 1.5), h: Math.round(390 * 1.5) });
  assert.deepEqual(r2.sceneSize, r2.size);

  // Dynamic DPR change detected in render()
  globalThis.window.devicePixelRatio = 1;
  r2.render(0.1);
  assert.deepEqual(r2.size, { w: 844, h: 390 }, 'runtime DPR change resizes backing store');
});

test('W3-S5-03: SunShadow.setConfig resizes shadow map cleanly and Governor never promotes mid-race', () => {
  const { THREE, disposals } = makeMockThree();
  globalThis.window = { THREE };
  initMaterials();
  const sh = new SunShadow(THREE, 2048, 55);
  assert.equal(sh.size, 2048);
  assert.equal(sh.radius, 55);
  sh.setConfig(1024, 40);
  assert.equal(sh.size, 1024);
  assert.equal(sh.radius, 40);
  assert.equal(sh.cam.right, 40);
  assert.equal(disposals.filter((d) => d.type === 'rt' && d.w === 2048).length, 1, 'old 2048 shadow RT disposed once');

  // Governor: never promotes during play, only on climb() between races
  const g = new Governor('high', true);
  g.beginRace();
  let drop = null;
  for (let i = 0; i < 6 * 30; i++) drop = g.frame(1 / 30, true, 12, true) || drop;
  assert.equal(drop, 'medium', 'sustained load drops High -> Medium');
  for (let i = 0; i < CLIMB.windows * 2 * 60 + 30; i++) {
    assert.equal(g.frame(1 / 60, true, 1, true), null, 'no mid-race promotion');
  }
  g.endRace();
  assert.equal(g.climb(true), null, 'High cap prevents automatic climb above Medium');
});
