// W2-B17 (W3-S2-02 / W6-S6-19): Immutable lighting defaults, setSun default reset,
// Renderer.setEnv complete preset resolution across course revisits and context restore, and model cache parity.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function setupThree() {
  const ctx2d = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
  globalThis.window = globalThis;
  globalThis.Image = class { set src(_) {} decode() { return Promise.resolve(); } };
  globalThis.document = { createElement: () => ({ width: 64, height: 64, getContext: () => ctx2d }) };
  if (!globalThis.THREE) {
    vm.runInThisContext(fs.readFileSync(new URL('../vendor/three-r186.min.js', import.meta.url), 'utf8'));
  }
  return globalThis.THREE;
}

const THREE = setupThree();
const { initMaterials, setSun, sharedUniforms, SUN, FOG } = await import('../src/js/gfx/n64mat.js');
initMaterials();
const { Renderer } = await import('../src/js/gfx/renderer.js');
const { shadowUniforms, setLite, setBevel, setShadowDefault, setAlphaCoverage } = await import('../src/js/gfx/brickmat.js');
const { modelCacheKey } = await import('../src/js/gfx/models.js');

const trackEnv = (id) => JSON.parse(fs.readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8')).env;

function makeFakeRenderer() {
  const r = Object.create(Renderer.prototype);
  r.THREE = THREE;
  r.sunDir = new THREE.Vector3();
  r.camera = { far: 300, fov: 62, aspect: 1.6, updateProjectionMatrix() {} };
  r.canvas = { clientWidth: 1280, clientHeight: 800 };
  r.size = { w: 1280, h: 800 };
  r.sceneSize = { w: 1280, h: 800 };
  r.mode = 'native';
  r.dprCap = 1.5;
  r.sceneScale = 1;
  r.gl = { setClearColor() {}, setSize() {}, resetState() {}, capabilities: { isWebGL2: true } };
  r.shadow = { rebuild() { this.rebuilt = (this.rebuilt || 0) + 1; } };
  return r;
}

function snapLighting(r) {
  const su = sharedUniforms(), sh = shadowUniforms();
  return {
    sun: [su.uSun.value.x, su.uSun.value.y, su.uSun.value.z].map((v) => +v.toFixed(5)),
    amb: +su.uAmb.value.toFixed(4),
    diff: +su.uDiff.value.toFixed(4),
    tint: [su.uLightTint.value.r, su.uLightTint.value.g, su.uLightTint.value.b].map((v) => +v.toFixed(4)),
    fog: [su.uFogColor.value.getHexString(), su.uFogNear.value, su.uFogFar.value],
    shadowSoft: +sh.uShadowSoft.value.toFixed(4),
  };
}

describe('W2-B17 (W3-S2-02) complete lighting preset reset across courses, tiers, and context restore', () => {
  it('freezes immutable SUN and FOG defaults and resets omitted amb/diff in direct setSun() calls', () => {
    assert.equal(Object.isFrozen(SUN), true, 'SUN defaults are frozen');
    assert.equal(Object.isFrozen(SUN.dir), true, 'SUN.dir is frozen');
    assert.equal(Object.isFrozen(FOG), true, 'FOG defaults are frozen');
    assert.equal(SUN.amb, 0.55);
    assert.equal(SUN.diff, 0.6);

    setSun([-0.82, 0.26, 0.5], 0.8, 0.62);
    const su = sharedUniforms();
    assert.equal(su.uAmb.value, 0.8);
    assert.equal(su.uDiff.value, 0.62);

    // Direct call omitting amb/diff must restore defaults 0.55 / 0.60 instead of keeping 0.80 / 0.62
    setSun([-0.35, 0.55, -0.76]);
    assert.equal(su.uAmb.value, 0.55, 'setSun without amb restores SUN.amb (0.55)');
    assert.equal(su.uDiff.value, 0.6, 'setSun without diff restores SUN.diff (0.60)');

    setSun();
    assert.equal(su.uAmb.value, 0.55);
    assert.equal(su.uDiff.value, 0.6);
  });

  it('resolves exact fresh daylight presets for Row after Sunset and Goat Rock after Park', () => {
    const r = makeFakeRenderer();
    const rowEnv = trackEnv('bathhouse-row');
    const sunsetEnv = trackEnv('sunset-ridge');
    const goatEnv = trackEnv('goat-rock-gulpha');
    const parkEnv = trackEnv('park-avenue');

    r.setEnv(rowEnv);
    const freshRow = snapLighting(r);
    assert.equal(freshRow.amb, 0.55);
    assert.equal(freshRow.diff, 0.6);
    assert.equal(freshRow.shadowSoft, 1);

    r.setEnv(sunsetEnv);
    const sunset = snapLighting(r);
    assert.equal(sunset.amb, 0.8);
    assert.equal(sunset.diff, 0.62);
    assert.ok(sunset.shadowSoft > 2, 'low sunset sun widens shadow softness');

    r.setEnv(rowEnv);
    assert.deepEqual(snapLighting(r), freshRow, 'Row after Sunset matches fresh Row identically');

    r.setEnv(goatEnv);
    const freshGoat = snapLighting(r);
    assert.equal(freshGoat.amb, 0.55);
    assert.equal(freshGoat.diff, 0.6);

    r.setEnv(parkEnv);
    const park = snapLighting(r);
    assert.equal(park.amb, 0.64);
    assert.equal(park.diff, 0.55);
    assert.notDeepEqual(park.tint, freshGoat.tint, 'Park dusk tint stays distinct from daylight');

    r.setEnv(goatEnv);
    assert.deepEqual(snapLighting(r), freshGoat, 'Goat Rock after Park matches fresh Goat Rock identically');
  });

  it('reapplies stored environment snapshot on WebGL context restore even after intermediate drift', () => {
    const r = makeFakeRenderer();
    r.setEnv(trackEnv('bathhouse-row'));
    const expected = snapLighting(r);

    // Mutate uniforms externally (simulating stale state) then restore context
    setSun([-0.55, 0.28, 0.35], 0.64, 0.55);
    shadowUniforms().uShadowSoft.value = 2.5;
    r.onContextRestored();

    assert.equal(r.shadow.rebuilt, 1, 'shadow map target rebuilt on restore');
    assert.deepEqual(snapLighting(r), expected, 'onContextRestored restores exact Row lighting & shadow softness');
  });

  it('keys landmark model variants deterministically across Medium -> Low -> Medium cycles', () => {
    setLite(false); setBevel(true); setShadowDefault(true); setAlphaCoverage(true);
    const medKey0 = modelCacheKey('fordyce', { facades: { wall: 'fordyce' } });
    setLite(true); setBevel(false); setShadowDefault(false); setAlphaCoverage(false);
    const lowKey = modelCacheKey('fordyce', { facades: { wall: 'fordyce' } });
    setLite(false); setBevel(true); setShadowDefault(true); setAlphaCoverage(true);
    const medKey1 = modelCacheKey('fordyce', { facades: { wall: 'fordyce' } });
    assert.notEqual(medKey0, lowKey, 'Medium and Low landmark keys are distinct');
    assert.equal(medKey0, medKey1, 'returning to Medium reuses the exact Medium key');
  });
});
