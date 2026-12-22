import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace } from '../src/js/sim/race.js';
import { WARM_T, HOT_T } from '../src/js/sim/kart.js';
import { Fx, FX_KIND, spillRimPos } from '../src/js/gfx/fx.js';

function loadBathhouse() {
  return new Track(JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8')));
}

function makeStubThree() {
  class Vector2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; return this; } }
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    setScalar(s) { this.x = this.y = this.z = s; return this; }
    fromArray(a) { this.x = a[0]; this.y = a[1]; this.z = a[2]; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
  }
  class Color {
    constructor(r = 1, g = 1, b = 1) { this.r = r; this.g = g; this.b = b; }
    set() { return this; }
    fromArray(a) { this.r = a[0]; this.g = a[1]; this.b = a[2]; return this; }
  }
  class Euler { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
  class Quaternion {}
  class Matrix4 {
    constructor() { this.elements = new Float32Array(16); }
    compose() { return this; }
    multiplyMatrices() { return this; }
  }
  class Sphere { constructor(c = new Vector3(), r = 1) { this.center = c; this.radius = r; } set(c, r) { this.center = c; this.radius = r; return this; } }
  class Frustum { setFromProjectionMatrix() { return this; } intersectsSphere() { return true; } }
  class BufferAttribute {
    constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize; this.needsUpdate = false; }
    setUsage() { return this; }
    getX(i) { return this.array[i * this.itemSize]; }
    getY(i) { return this.array[i * this.itemSize + 1]; }
    setXY(i, x, y) { this.array[i * this.itemSize] = x; this.array[i * this.itemSize + 1] = y; }
    setY(i, y) { this.array[i * this.itemSize + 1] = y; }
  }
  class BufferGeometry {
    constructor() { this.attributes = {}; this.drawRange = { start: 0, count: 0 }; }
    setAttribute(k, v) { this.attributes[k] = v; }
    getAttribute(k) { return this.attributes[k]; }
    setIndex(idx) { this.index = idx; }
    setDrawRange(s, c) { this.drawRange = { start: s, count: c }; }
    computeBoundingSphere() { this.boundingSphere = new Sphere(); }
    computeVertexNormals() {}
    dispose() {}
  }
  class InstancedBufferGeometry extends BufferGeometry {}
  class Float32BufferAttribute extends BufferAttribute { constructor(a, n) { super(new Float32Array(a), n); } }
  class InstancedBufferAttribute extends BufferAttribute {}
  class CircleGeometry extends BufferGeometry { rotateX() {} }
  class SphereGeometry extends BufferGeometry {}
  class Group { constructor() { this.children = []; } add(c) { this.children.push(c); } remove(c) { this.children = this.children.filter((x) => x !== c); } }
  class Mesh { constructor(g, m) { this.geometry = g; this.material = m; this.visible = true; this.userData = {}; } }
  class InstancedMesh extends Mesh {
    constructor(g, m, n) { super(g, m); this.count = n; this.instanceMatrix = { array: new Float32Array(n * 16), needsUpdate: false }; }
    setMatrixAt() {}
  }
  class Points extends Mesh {}
  class ShaderMaterial { constructor(o) { Object.assign(this, o); this.userData = {}; } }
  class MeshBasicMaterial { constructor(o) { Object.assign(this, o); this.userData = {}; } }
  class CanvasTexture { constructor(c) { this.image = c; } }
  return {
    Vector2, Vector3, Color, Euler, Quaternion, Matrix4, Sphere, Frustum,
    BufferAttribute, BufferGeometry, InstancedBufferGeometry, Float32BufferAttribute, InstancedBufferAttribute,
    CircleGeometry, SphereGeometry, Group, Mesh, InstancedMesh, Points, ShaderMaterial, MeshBasicMaterial, CanvasTexture,
    DynamicDrawUsage: 1, DoubleSide: 2, FrontSide: 0, NoColorSpace: '', ClampToEdgeWrapping: 0, RepeatWrapping: 1, LinearFilter: 0, LinearMipmapLinearFilter: 1,
  };
}

function installDomStub(THREE) {
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  globalThis.window = { THREE };
  const fakeCtx = () => ({
    fillStyle: '', strokeStyle: '', lineWidth: 1,
    fillRect() {}, strokeRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
    createRadialGradient() { return { addColorStop() {} }; },
  });
  globalThis.document = { createElement() { return { width: 64, height: 64, getContext: fakeCtx }; } };
  return () => { globalThis.window = prevWin; globalThis.document = prevDoc; };
}

test('W2-S1-04: spillRimPos launches water from the loaded/high rim matching 2-axis slosh tilt', () => {
  // Kart at origin facing +Z (fx=0, fz=1, rx=-1, rz=0)
  const rightLoad = spillRimPos({ x: 0, y: 1, z: 0, yaw: 0, water: { tf: 0, tr: 0.25 } });
  assert.equal(rightLoad.loaded, true);
  assert.ok(rightLoad.x < -0.45, `right tilt (tr>0) loads kart-right (-X), got x=${rightLoad.x}`);
  assert.ok(rightLoad.vx < -1.5, `spill velocity arcs outward from loaded right rim, got vx=${rightLoad.vx}`);

  const leftLoad = spillRimPos({ x: 0, y: 1, z: 0, yaw: 0, water: { tf: 0, tr: -0.25 } });
  assert.ok(leftLoad.x > 0.45 && leftLoad.vx > 1.5, 'left tilt (tr<0) loads kart-left (+X)');

  const rearLoad = spillRimPos({ x: 0, y: 1, z: 0, yaw: 0, water: { tf: -0.2, tr: 0 } });
  assert.ok(rearLoad.z < -0.6 && rearLoad.vz < -1.5, 'backward tilt (tf<0) loads rear rim (-Z)');

  const neutral = spillRimPos({ x: 2, y: 1, z: 3, yaw: 0, water: { tf: 0, tr: 0 } });
  assert.equal(neutral.loaded, false);
  assert.equal(neutral.x, 2);
});

test('W2-S1-04: single pooled fx-points draw tags drop, steam, chip, bubble, ticket shapes and static Reduced Motion shapes', () => {
  const THREE = makeStubThree();
  const restore = installDomStub(THREE);
  try {
    const scene = new THREE.Group();
    const fx = new Fx(THREE, scene);
    const track = loadBathhouse();
    const race = makeRace(track, { laps: 1, classId: 'soak', player: 'engine-six', seed: 42, count: 2 });
    race.phase = 'race';
    fx.setRace(race, track);

    // Single pooled Points mesh carries aKind attribute and course light/fog uniforms
    assert.ok(fx.points.geometry.attributes.aKind, 'fx-points has aKind shape attribute');
    assert.ok(fx.points.material.uniforms.uSun && fx.points.material.uniforms.uLightTint && fx.points.material.uniforms.uFogColor, 'fx-points binds course sun, tint, and fog uniforms');

    const me = race.karts[race.player];
    // 1. Turning spill + Warm slide + fumble impact + pickup + ticket -> distinct kinds in same pool
    me.water.spillFx = 0.8;
    me.water.tf = 0; me.water.tr = 0.25;
    me.drift = 1; me.charge = WARM_T + 0.05; me.stage = 1;
    fx.update(race, track, 1 / 60, 1.0, false, [
      { k: me, e: { type: 'fumble' } },
      { k: me, e: { type: 'pickup' } },
      { k: me, e: { type: 'ticket' } },
    ], null);

    const activeKinds = new Set();
    let dropGravPos = 0, steamGravNeg = 0, steamGrowPos = 0;
    for (let i = 0; i < fx.life.length; i++) {
      if (fx.life[i] <= 0) continue;
      const kd = fx.pKind[i];
      activeKinds.add(kd);
      if (kd === FX_KIND.drop && fx.grav[i] > 0) dropGravPos++;
      if (kd === FX_KIND.steam && fx.grav[i] < 0) steamGravNeg++;
      if (kd === FX_KIND.steam && fx.grow[i] > 0) steamGrowPos++;
    }
    assert.ok(activeKinds.has(FX_KIND.drop), 'falling water facets tagged FX_KIND.drop');
    assert.ok(activeKinds.has(FX_KIND.steam), 'rising steam lobes tagged FX_KIND.steam');
    assert.ok(activeKinds.has(FX_KIND.chip), 'fumble impact emits low-value FX_KIND.chip');
    assert.ok(activeKinds.has(FX_KIND.bubble), 'pickup emits FX_KIND.bubble');
    assert.ok(activeKinds.has(FX_KIND.ticket), 'ticket emits FX_KIND.ticket');
    assert.ok(dropGravPos > 0 && steamGravNeg > 0 && steamGrowPos > 0, 'drop falls (grav>0) while steam rises and swells (grav<0, grow>0)');

    // 2. Reduced Motion keeps live life slots at 0 while placing distinct static steam & drop silhouettes
    fx.clear();
    me.water.spillFx = 0.5;
    me.drift = 1; me.charge = HOT_T; me.stage = 2;
    fx.update(race, track, 1 / 60, 2.0, true, [], null);
    let liveCount = 0;
    const reducedKinds = new Set();
    for (let i = 0; i < fx.life.length; i++) {
      if (fx.life[i] > 0) liveCount++;
      if (fx.ps[i] > 0) reducedKinds.add(fx.pKind[i]);
    }
    assert.equal(liveCount, 0, 'Reduced Motion spawns zero animated life slots (fxCount stays 0)');
    assert.ok(reducedKinds.has(FX_KIND.steam) && reducedKinds.has(FX_KIND.drop), 'Reduced Motion preserves distinct static steam and spill-drop silhouettes');
  } finally {
    restore();
  }
});
