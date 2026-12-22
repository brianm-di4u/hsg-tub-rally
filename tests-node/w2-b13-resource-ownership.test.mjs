import test from 'node:test';
import assert from 'node:assert/strict';

import { OWNERS, tagOwner, disposeOnce, disposeTree } from '../src/js/gfx/dispose.js';
import { initMaterials } from '../src/js/gfx/n64mat.js';
import { setLite, setBevel, setShadowDefault, setAlphaCoverage } from '../src/js/gfx/brickmat.js';
import { loadModel, cloneModel, clearModelCache } from '../src/js/gfx/models.js';
import { KartView } from '../src/js/gfx/karts3d.js';
import { SSAO } from '../src/js/gfx/ssao.js';
import { Fx } from '../src/js/gfx/fx.js';

function makeTrackedThree() {
  const disposeCounts = new Map();
  const created = { geo: new Set(), mat: new Set(), tex: new Set(), rt: new Set() };
  const recordDispose = (obj) => { disposeCounts.set(obj, (disposeCounts.get(obj) || 0) + 1); };

  class Vector2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; return this; } }
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    length() { return Math.hypot(this.x, this.y, this.z); }
    fromArray(a) { this.x = a[0]; this.y = a[1]; this.z = a[2]; return this; }
    normalize() { const l = this.length() || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  }
  class Quaternion { setFromEuler() { return this; } setFromAxisAngle() { return this; } copy() { return this; } invert() { return this; } multiply() { return this; } }
  class Euler { set() { return this; } }
  class Matrix4 { constructor() { this.elements = new Float32Array(16); } compose() { return this; } copy() { return this; } multiplyMatrices() { return this; } }
  class Sphere { constructor(c = new Vector3(), r = 1) { this.center = c; this.radius = r; } }
  class Frustum { setFromProjectionMatrix() { return this; } intersectsSphere() { return true; } }
  class Color {
    constructor(v = 0xffffff) { this.r = 1; this.g = 1; this.b = 1; this.v = v; }
    fromArray(a) { this.r = a[0]; this.g = a[1]; this.b = a[2]; return this; }
    set(v) { this.v = v; return this; }
    setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; return this; }
    copy() { return this; }
    lerp() { return this; }
  }
  class BufferAttribute {
    constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize; }
    setUsage() { return this; }
  }
  class Float32BufferAttribute extends BufferAttribute { constructor(a, n) { super(new Float32Array(a), n); } }
  class InstancedBufferAttribute extends BufferAttribute {}
  class BufferGeometry {
    constructor() { this.attributes = {}; this.userData = {}; created.geo.add(this); }
    setAttribute(k, v) { this.attributes[k] = v; }
    setIndex(i) { this.index = i; }
    setDrawRange() {}
    rotateX() { return this; }
    rotateY() { return this; }
    computeBoundingSphere() { this.boundingSphere = new Sphere(new Vector3(), 1); }
    dispose() { recordDispose(this); }
  }
  class InstancedBufferGeometry extends BufferGeometry {}
  class PlaneGeometry extends BufferGeometry { constructor() { super(); this.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)); } }
  class ConeGeometry extends BufferGeometry { constructor() { super(); this.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)); } }
  class RingGeometry extends BufferGeometry { constructor() { super(); this.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)); } }
  class CircleGeometry extends BufferGeometry { constructor() { super(); this.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)); } }
  class SphereGeometry extends BufferGeometry { constructor() { super(); this.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)); } }
  class Material {
    constructor(opts = {}) { Object.assign(this, opts); this.defines = { ...(opts.defines || {}) }; this.uniforms = opts.uniforms || {}; this.userData = {}; created.mat.add(this); }
    dispose() { recordDispose(this); }
  }
  class ShaderMaterial extends Material {}
  class MeshBasicMaterial extends Material {}
  class Texture {
    constructor() { this.isTexture = true; this.userData = {}; created.tex.add(this); }
    dispose() { recordDispose(this); }
  }
  class CanvasTexture extends Texture {}
  class DepthTexture extends Texture {}
  class WebGLRenderTarget {
    constructor(w, h, opts = {}) {
      this.width = w; this.height = h; this.samples = opts.samples || 0;
      this.depthTexture = opts.depthTexture || null;
      this.texture = { isTexture: true, userData: {} };
      this.userData = {};
      created.rt.add(this);
    }
    dispose() { recordDispose(this); }
  }
  class Object3D {
    constructor() {
      this.children = []; this.userData = {};
      this.position = new Vector3(); this.rotation = new Euler();
      this.scale = { set() {}, setScalar() {} };
      this.quaternion = new Quaternion(); this.visible = true;
    }
    add(o) { this.children.push(o); }
    remove(o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); }
    updateMatrix() {}
    traverse(fn) { fn(this); for (const c of this.children) c.traverse(fn); }
    clone(deep) {
      const c = new this.constructor();
      c.name = this.name;
      c.userData = JSON.parse(JSON.stringify(this.userData));
      if (this.geometry) c.geometry = this.geometry;
      if (this.material) c.material = this.material;
      if (deep) for (const ch of this.children) c.add(ch.clone(true));
      return c;
    }
  }
  class Group extends Object3D {}
  class Scene extends Object3D {}
  class Mesh extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m; this.isMesh = true; } }
  class Points extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m; this.isPoints = true; } }
  class InstancedMesh extends Mesh { constructor(g, m, n) { super(g, m); this.count = n; this.isInstancedMesh = true; } }
  class OrthographicCamera extends Object3D {}

  const fakeCanvas = () => ({
    width: 64, height: 64,
    getContext: () => ({
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: '',
      fillRect() {}, strokeRect() {}, beginPath() {}, arc() {}, ellipse() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {}, fill() {}, stroke() {},
      save() {}, restore() {}, translate() {}, rect() {}, clip() {},
      createRadialGradient: () => ({ addColorStop() {} }),
      getImageData: () => ({ data: new Uint8ClampedArray(64 * 64 * 4) }),
      putImageData() {},
    }),
  });
  globalThis.document = { createElement: () => fakeCanvas() };

  return {
    disposeCounts,
    created,
    THREE: {
      FrontSide: 0, BackSide: 1, DoubleSide: 2, NoColorSpace: '', DynamicDrawUsage: 35048,
      LinearFilter: 1, LinearMipmapLinearFilter: 2, RepeatWrapping: 1, ClampToEdgeWrapping: 2, UnsignedIntType: 1,
      Vector2, Vector3, Quaternion, Euler, Matrix4, Sphere, Frustum, Color,
      BufferAttribute, Float32BufferAttribute, InstancedBufferAttribute,
      BufferGeometry, InstancedBufferGeometry, PlaneGeometry, ConeGeometry, RingGeometry, CircleGeometry, SphereGeometry,
      ShaderMaterial, MeshBasicMaterial, Texture, CanvasTexture, DepthTexture, WebGLRenderTarget,
      Group, Scene, Mesh, Points, InstancedMesh, OrthographicCamera,
    },
  };
}

test('W3-S5-04: disposeTree protects template/cache/session resources and disposes scene geos, shared bucket mats, and private lamp textures once', async () => {
  const { THREE, disposeCounts } = makeTrackedThree();
  globalThis.window = {
    THREE,
    TR_MODELS2: {
      fordyce: {
        wall: { n: 3, p: new Int16Array([0, 0, 0, 100, 0, 0, 0, 100, 0]), uv: new Int16Array([0, 0, 1024, 0, 0, 1024]), c: new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255, 255]) },
      },
    },
  };
  initMaterials();
  setLite(false); setBevel(true); setShadowDefault(true); setAlphaCoverage(true);
  clearModelCache();

  const tpl = await loadModel('fordyce');
  const tplGeo = tpl.children[0].geometry;
  const tplMat = tpl.children[0].material;

  const world = new THREE.Group();
  const sharedBucketMat = tagOwner(new THREE.ShaderMaterial({}), OWNERS.SCENE);
  const chunk0Geo = tagOwner(new THREE.BufferGeometry(), OWNERS.SCENE);
  const chunk1Geo = tagOwner(new THREE.BufferGeometry(), OWNERS.SCENE);
  world.add(new THREE.Mesh(chunk0Geo, sharedBucketMat));
  world.add(new THREE.Mesh(chunk1Geo, sharedBucketMat));

  const lampGeo = tagOwner(new THREE.BufferGeometry(), OWNERS.SCENE);
  const lampTex = tagOwner(new THREE.CanvasTexture(), OWNERS.SCENE);
  const lampMat = tagOwner(new THREE.MeshBasicMaterial({ map: lampTex }), OWNERS.SCENE);
  world.add(new THREE.Mesh(lampGeo, lampMat));

  const cachedTex = tagOwner(new THREE.CanvasTexture(), OWNERS.CACHE);
  const roadMat = tagOwner(new THREE.ShaderMaterial({ uniforms: { map: { value: cachedTex } } }), OWNERS.SCENE);
  const roadGeo = tagOwner(new THREE.BufferGeometry(), OWNERS.SCENE);
  world.add(new THREE.Mesh(roadGeo, roadMat));

  // Cloned landmark template inside world
  world.add(cloneModel(tpl, 10, 0, 20, 0, 1));

  const c1 = disposeTree(world);
  assert.equal(c1.geometries, 4, 'disposes all 4 scene geometries');
  assert.equal(c1.materials, 3, 'disposes 3 unique scene materials');
  assert.equal(c1.textures, 1, 'disposes private lamp texture only');

  assert.equal(disposeCounts.get(sharedBucketMat), 1, 'shared bucket material disposed strictly once across 2 chunks');
  assert.equal(disposeCounts.get(lampTex), 1, 'private lamp CanvasTexture disposed once');
  assert.equal(disposeCounts.get(cachedTex) || 0, 0, 'cached texture NOT disposed by scene teardown');
  assert.equal(disposeCounts.get(tplGeo) || 0, 0, 'shared landmark template geometry survives clone disposal');
  assert.equal(disposeCounts.get(tplMat) || 0, 0, 'shared landmark template material survives clone disposal');

  // Repeating disposeTree on the same world is a strict no-op (no double disposal)
  const c2 = disposeTree(world);
  assert.deepEqual(c2, { geometries: 0, materials: 0, textures: 0 });

  // Cache-owned eviction disposes template geo & mat once
  clearModelCache();
  assert.equal(disposeCounts.get(tplGeo), 1, 'cache eviction disposes template geometry once');
  assert.equal(disposeCounts.get(tplMat), 1, 'cache eviction disposes template material once');
});

test('W3-S5-04: Engine Six hero KartView disposes 100% of private geometries and materials once while keeping print atlas intact', () => {
  const { THREE, disposeCounts } = makeTrackedThree();
  globalThis.window = { THREE };
  initMaterials();
  setLite(false); setBevel(true); setShadowDefault(true); setAlphaCoverage(true);

  const v = new KartView(THREE, 'engine-six', { hero: true });
  v.showMarker('engine-six');
  const atlas = v.mat.uniforms.map.value;

  const ownedGeos = [
    v.near, v.farGeo, v.water.geometry, v.shadow.geometry, v.charge.geometry,
    v.marker.geometry, v.marker.children[0].geometry,
  ];
  const ownedMats = [
    v.mat, v.water.material, v.mesh.userData.depthMat, v.shadow.material, v.charge.material,
    v.marker.material, v.marker.children[0].material,
  ];
  assert.equal(new Set(ownedGeos).size, 7, '7 distinct private geometries on hero KartView');
  assert.equal(new Set(ownedMats).size, 7, '7 distinct private materials on hero KartView');

  v.dispose();
  v.geo.dispose(); // second call via compatibility wrapper must be a no-op

  for (const g of ownedGeos) assert.equal(disposeCounts.get(g), 1, 'every hero geometry disposed strictly once');
  for (const m of ownedMats) assert.equal(disposeCounts.get(m), 1, 'every hero material disposed strictly once');
  assert.equal(disposeCounts.get(atlas) || 0, 0, 'cached print atlas never disposed by KartView');

  // Par ghost view with attached gold gem cone
  const par = new KartView(THREE, 'engine-six', { ghost: true });
  const gemGeo = tagOwner(new THREE.ConeGeometry(), OWNERS.VIEW);
  const gemMat = tagOwner(new THREE.MeshBasicMaterial({ color: 0xF2C230 }), OWNERS.VIEW);
  par.mesh.add(new THREE.Mesh(gemGeo, gemMat));
  par.dispose();
  assert.equal(disposeCounts.get(gemGeo), 1, 'par gem geometry disposed once');
  assert.equal(disposeCounts.get(gemMat), 1, 'par gem material disposed once');
  assert.equal(disposeCounts.get(par.mat), 1, 'par ghost material disposed once');
});

test('W3-S5-04: SSAO disposes shared quad/materials/targets once and Fx.clearRace disposes per-race static material while retaining session pools', () => {
  const { THREE, disposeCounts } = makeTrackedThree();
  globalThis.window = { THREE };
  initMaterials();

  // 1) SSAO shared quad + resize + double dispose
  const ao = new SSAO(THREE, { samples: 4 });
  ao.setSize(640, 400);
  const rt1 = ao.rt, depth1 = ao.rt.depthTexture, aoRT1 = ao.aoRT;
  ao.setSize(800, 600);
  assert.equal(disposeCounts.get(rt1), 1, 'resize disposes previous color RT once');
  assert.equal(disposeCounts.get(depth1), 1, 'resize disposes previous depthTexture once');
  assert.equal(disposeCounts.get(aoRT1), 1, 'resize disposes previous AO RT once');
  const rt2 = ao.rt, depth2 = ao.rt.depthTexture, aoRT2 = ao.aoRT;
  ao.dispose();
  ao.dispose();
  assert.equal(disposeCounts.get(ao.quad), 1, 'shared AO quad disposed strictly once');
  assert.equal(disposeCounts.get(ao.aoMat), 1, 'aoMat disposed strictly once');
  assert.equal(disposeCounts.get(ao.compMat), 1, 'compMat disposed strictly once');
  assert.equal(disposeCounts.get(rt2), 1);
  assert.equal(disposeCounts.get(depth2), 1);
  assert.equal(disposeCounts.get(aoRT2), 1);

  // 2) Fx per-race cleanup vs session pools
  const scene = new THREE.Scene();
  const fx = new Fx(THREE, scene);
  const mockTrack = {
    json: { env: {} },
    wrapS: (s) => s,
    at: () => ({ x: 0, y: 0, z: 0, tx: 0, tz: 1, wl: 4, wr: 4, limL: 4, limR: 4, i: 0 }),
    point: (s, d) => ({ x: d, y: 0, z: s }),
    heightAt: () => 0,
    isStreetRail: () => false,
    a: { tr: [0], tl: [0], vr: [0], vl: [0] },
  };
  const mockRace = {
    seed: 7,
    items: {
      bubbles: [{ x: 0, y: 1, z: 10 }],
      tickets: [{ x: 2, y: 1, z: 12 }],
      judges: [],
    },
  };
  fx.setRace(mockRace, mockTrack);
  const pGeo = fx.pickupMesh.geometry;
  const tGeo = fx.ticketMesh.geometry;
  const sGeo = fx.static.geometry;
  const sMat = fx.static.material;

  fx.clearRace();
  assert.equal(fx.pickupMesh, null);
  assert.equal(fx.ticketMesh, null);
  assert.equal(fx.static, null);
  assert.equal(disposeCounts.get(pGeo), 1, 'per-race pickup geometry disposed once');
  assert.equal(disposeCounts.get(tGeo), 1, 'per-race ticket geometry disposed once');
  assert.equal(disposeCounts.get(sGeo), 1, 'per-race static geometry disposed once');
  assert.equal(disposeCounts.get(sMat), 1, 'per-race static material disposed once');
  assert.equal(disposeCounts.get(fx.mats.bubble) || 0, 0, 'session bubble material preserved');
  assert.equal(disposeCounts.get(fx.mats.ticket) || 0, 0, 'session ticket material preserved');
  assert.equal(disposeCounts.get(fx.bubbleTex) || 0, 0, 'session bubble texture preserved');
  assert.equal(disposeCounts.get(fx.ticketTex) || 0, 0, 'session ticket texture preserved');

  // Reusing Fx after clearRace works cleanly, then full session dispose retires pools once
  fx.setRace(mockRace, mockTrack);
  assert.ok(fx.pickupMesh && fx.static, 'Fx reusable after clearRace');
  fx.dispose();
  fx.dispose();
  assert.equal(disposeCounts.get(fx.bubbleTex), 1, 'session bubbleTex disposed once on Fx.dispose');
  assert.equal(disposeCounts.get(fx.ticketTex), 1, 'session ticketTex disposed once on Fx.dispose');
  assert.equal(disposeCounts.get(fx.mats.lit), 1, 'session lit mat disposed once on Fx.dispose');
});
