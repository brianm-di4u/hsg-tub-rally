// W4-B02 (W3-P-N05 / cheer_shadow_pose): Shared CHEER arm pose between crowd color and High depth shaders,
// exact transformed hand vertices across lowered/raised/boost/reduced-motion extremes, tier skip preservation,
// single instanced crowd pass per camera, and ownership-safe depth material disposal.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { Track } from '../src/js/sim/track.js';
import { initMaterials, sharedUniforms, setTime } from '../src/js/gfx/n64mat.js';
import { CHEER_VS_DECL, cheerVsBody, setLite, setBevel, setShadowDefault, setAlphaCoverage } from '../src/js/gfx/brickmat.js';
import { crowdDepthMat, depthMat, SunShadow } from '../src/js/gfx/shadows.js';
import { buildBrickFlora } from '../src/js/gfx/bricktrees.js';
import { buildTrackWorld } from '../src/js/gfx/trackmesh.js';
import { TIERS } from '../src/js/gfx/tiers.js';
import { OWNERS, ownerOf, disposeTree } from '../src/js/gfx/dispose.js';

function loadThree() {
  if (!globalThis.window) globalThis.window = globalThis;
  if (!globalThis.document) {
    globalThis.document = {
      createElement: () => ({
        width: 64,
        height: 64,
        getContext: () => ({
          createRadialGradient: () => ({ addColorStop() {} }),
          fillRect() {},
          fillStyle: '',
        }),
      }),
    };
  }
  if (!globalThis.THREE) {
    vm.runInThisContext(fs.readFileSync(new URL('../vendor/three-r186.min.js', import.meta.url), 'utf8'));
  }
  return globalThis.THREE;
}

// Analytic evaluation of brickmat.js CHEER arm rotation (shared by worldMat CHEER and crowdDepthMat).
function evalCheerVertex(pos, aPart, iPhase, iBoost, uTime) {
  let [x, y, z] = pos;
  if (aPart > 0.5) {
    const side = aPart > 1.5 ? -1 : 1;
    const t0 = 0.25 * Math.sin(uTime * 2.0 + iPhase * 9.0);
    const t1 = 2.5 * (0.55 + 0.45 * Math.sin(uTime * 7.0 + iPhase * 6.2831));
    const mixAmt = iPhase > 0.5 ? 1.0 : iBoost;
    const up = t0 + (t1 - t0) * mixAmt;
    const px = 0.24 * side, py = 1.02, pz = 0.0;
    const c = Math.cos(up), s = Math.sin(up);
    const qx = x - px, qy = y - py, qz = z - pz;
    x = px + qx;
    y = py + qy * c + qz * s;
    z = pz - qy * s + qz * c;
    return { pos: [x, y, z], up };
  }
  return { pos: [x, y, z], up: 0 };
}

// Evaluate whichever vertex shader string is bound on a material (shared cheerVsBody vs static depthMat).
function evalMaterialHandVertex(mat, pos, aPart, iPhase, iBoost) {
  const vs = mat?.vertexShader || '';
  const hasCheer = vs.includes(cheerVsBody(false)) || vs.includes(cheerVsBody(true));
  if (!hasCheer) return { pos: [...pos], up: 0, animated: false };
  const uTime = mat.uniforms?.uTime?.value ?? 0;
  return { ...evalCheerVertex(pos, aPart, iPhase, iBoost, uTime), animated: true };
}

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('W3-P-N05: crowdDepthMat shares CHEER shader math and uTime uniform; hand vertices match across motion extremes, boost, and reduced motion', () => {
  const THREE = loadThree();
  initMaterials();
  setLite(false); setBevel(true); setShadowDefault(true); setAlphaCoverage(true);

  const rowJson = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));
  const rowTrack = new Track(rowJson);
  const firstCrowd = (rowJson.props || []).filter((p) => p.type === 'crowd').slice(0, 1);
  assert.equal(firstCrowd.length, 1, 'Bathhouse Row has crowd boards');

  const built = buildBrickFlora(THREE, { crowd: firstCrowd }, rowTrack, { fansPerBoard: 6, shadowCrowd: true });
  const crowd = built.find((e) => e.mesh.name === 'crowd')?.mesh;
  assert.ok(crowd, 'crowd mesh built');
  assert.equal(crowd.count, 6, '6 fans per board on High');
  assert.equal(crowd.userData.caster, true, 'crowd casts shadows');

  const colorMat = crowd.material;
  const dm = crowd.userData.depthMat;
  assert.ok(dm, 'High crowd binds dedicated crowdDepthMat');
  assert.equal(ownerOf(dm), OWNERS.SCENE, 'crowdDepthMat tagged OWNERS.SCENE');
  assert.equal(dm.side, THREE.DoubleSide, 'crowdDepthMat renders double-sided like other depth materials');
  assert.equal(dm.uniforms.uTime, colorMat.uniforms.uTime, 'crowdDepthMat shares exact uTime uniform object with color material');
  assert.equal(dm.uniforms.uTime, sharedUniforms().uTime, 'crowdDepthMat shares live sharedUniforms().uTime');
  assert.deepEqual(dm.defaultAttributeValues.iBoost, [0], 'crowdDepthMat defaults iBoost to 0 when unbound');
  assert.ok(colorMat.vertexShader.includes(CHEER_VS_DECL), 'color shader embeds shared CHEER_VS_DECL');
  assert.ok(colorMat.vertexShader.includes(cheerVsBody(true)), 'color shader embeds shared cheerVsBody(true)');
  assert.ok(dm.vertexShader.includes(CHEER_VS_DECL), 'depth shader embeds shared CHEER_VS_DECL');
  assert.ok(dm.vertexShader.includes(cheerVsBody(false)), 'depth shader embeds shared cheerVsBody(false)');
  assert.ok(dm.vertexShader.includes('#ifdef USE_INSTANCING'), 'depth shader keeps instanced projection');

  // Verify the prosecutor's exact worked pose (wf-3/prosecutor.md:34):
  // 4th fan (index 3) has phase 0.814027..., at uTime = 0.39134 s arm reaches up = 2.500 rad
  const phases = crowd.geometry.attributes.iPhase.array;
  const p3 = phases[3];
  assert.ok(Math.abs(p3 - 0.814027) < 1e-4, `4th fan phase ${p3.toFixed(6)} matches worked pose (~0.814027)`);

  const posAttr = crowd.geometry.attributes.position.array;
  const partAttr = crowd.geometry.attributes.aPart.array;
  let rightHandVert = null, leftHandVert = null;
  for (let i = 0; i < partAttr.length; i++) {
    const p = partAttr[i];
    const v = [posAttr[i * 3], posAttr[i * 3 + 1], posAttr[i * 3 + 2]];
    if (p === 1 && Math.abs(v[0] - 0.195) < 1e-4 && Math.abs(v[1] - 0.56) < 1e-4 && Math.abs(v[2] + 0.06) < 1e-4) rightHandVert = v;
    if (p === 2 && Math.abs(v[0] + 0.195) < 1e-4 && Math.abs(v[1] - 0.56) < 1e-4 && Math.abs(v[2] + 0.06) < 1e-4) leftHandVert = v;
  }
  assert.ok(rightHandVert && leftHandVert, 'located exact local hand vertices for aPart 1 and aPart 2');

  // Generic static depthMat would diverge by ~0.880 m at the raised peak; crowdDepthMat matches to 0.000 m
  const genericDepth = depthMat(THREE);
  setTime(0.39134);
  const visPeak = evalMaterialHandVertex(colorMat, rightHandVert, 1, p3, 0);
  const depPeak = evalMaterialHandVertex(dm, rightHandVert, 1, p3, 0);
  const staticPeak = evalMaterialHandVertex(genericDepth, rightHandVert, 1, p3, 0);
  assert.ok(Math.abs(visPeak.up - 2.5) < 1e-3, `peak rotation ${visPeak.up.toFixed(4)} rad ≈ 2.5 rad`);
  assert.ok(Math.abs(visPeak.pos[1] - 1.353) < 0.002 && Math.abs(visPeak.pos[2] - 0.323) < 0.002,
    `peak hand (${visPeak.pos.map((n) => n.toFixed(3)).join(',')}) matches worked (0.195,1.353,0.323)`);
  assert.ok(Math.abs(dist3(visPeak.pos, staticPeak.pos) - 0.880) < 0.005,
    `static generic depth diverges by ~0.880 m (got ${dist3(visPeak.pos, staticPeak.pos).toFixed(4)} m)`);
  assert.equal(dist3(visPeak.pos, depPeak.pos), 0, 'crowdDepthMat matches visible raised hand with 0.000 m error');

  // Check lowered extreme (sin = -1 -> up = 0.25 rad), left arm, proximity-boost fan (iPhase <= 0.5), and reduced motion (uTime = 0, iBoost = 0)
  const troughTime = ((1.5 * Math.PI - p3 * 6.2831) / 7.0 + Math.PI * 2 / 7.0);
  const lowPhase = Array.from(phases).find((p) => p <= 0.5);
  assert.ok(lowPhase != null, 'board includes a proximity-boost spectator (iPhase <= 0.5)');

  const cases = [
    { label: 'cheering-fan raised right', vert: rightHandVert, part: 1, phase: p3, boost: 0, t: 0.39134 },
    { label: 'cheering-fan raised left', vert: leftHandVert, part: 2, phase: p3, boost: 0, t: 0.39134 },
    { label: 'cheering-fan lowered trough', vert: rightHandVert, part: 1, phase: p3, boost: 0, t: troughTime },
    { label: 'boost-fan idle (iBoost=0)', vert: rightHandVert, part: 1, phase: lowPhase, boost: 0, t: 0.39134 },
    { label: 'boost-fan player passing (iBoost=1)', vert: rightHandVert, part: 1, phase: lowPhase, boost: 1, t: 0.39134 },
    { label: 'reduced-motion cheering-fan (uTime=0)', vert: rightHandVert, part: 1, phase: p3, boost: 0, t: 0 },
    { label: 'reduced-motion boost-fan (uTime=0,iBoost=0)', vert: rightHandVert, part: 1, phase: lowPhase, boost: 0, t: 0 },
  ];
  for (const c of cases) {
    setTime(c.t);
    const v = evalMaterialHandVertex(colorMat, c.vert, c.part, c.phase, c.boost);
    const d = evalMaterialHandVertex(dm, c.vert, c.part, c.phase, c.boost);
    assert.equal(dist3(v.pos, d.pos), 0, `${c.label}: visible vs depth hand divergence must be 0 m`);
  }

  // Direct crowdDepthMat fallback without explicit uTime arg still binds sharedUniforms().uTime
  const fallbackDm = crowdDepthMat(THREE);
  assert.equal(fallbackDm.uniforms.uTime, sharedUniforms().uTime, 'crowdDepthMat(THREE) defaults to sharedUniforms().uTime');
  assert.equal(ownerOf(fallbackDm), OWNERS.SCENE);
});

test('W3-P-N05: tier gating binds crowdDepthMat only on High, preserves Medium/Low caster exclusions, draws 1 crowd pass per camera, and disposes once', () => {
  const THREE = loadThree();
  initMaterials();

  const mockGl = (recorded) => ({
    getClearColor() {},
    getClearAlpha() { return 1; },
    setRenderTarget() {},
    setClearColor() {},
    clear() {},
    render(scene) {
      scene.traverseVisible((o) => {
        if (o.isMesh) recorded.push({ name: o.name, mat: o.material });
      });
    },
  });

  for (const id of ['bathhouse-row', 'park-avenue']) {
    const json = JSON.parse(fs.readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8'));
    const track = new Track(json);

    // 1) High tier
    setLite(false); setBevel(true); setShadowDefault(true); setAlphaCoverage(true);
    const hiEnv = { ...(json.env || {}), boards: TIERS.high.boards, kit: true, shadowCrowd: !!TIERS.high.shadowCrowd };
    const hiWorld = buildTrackWorld(THREE, track, hiEnv);
    const hiCrowd = hiWorld.getObjectByName('crowd');
    assert.ok(hiCrowd, `${id} High builds crowd`);
    assert.equal(hiCrowd.userData.caster, true);
    assert.ok(hiCrowd.userData.depthMat, `${id} High binds crowd.userData.depthMat`);
    assert.equal(ownerOf(hiCrowd.userData.depthMat), OWNERS.SCENE);
    assert.equal(hiCrowd.userData.depthMat.uniforms.uTime, hiCrowd.material.uniforms.uTime);

    // SunShadow pass on High (skip = null) renders crowd ONCE using crowdDepthMat and restores color mat
    const hiShadow = new SunShadow(THREE, TIERS.high.shadow, TIERS.high.shadowR);
    hiShadow.skip = TIERS.high.shadowCrowd ? null : /^crowd$/;
    const hiDrawn = [];
    const hiScene = new THREE.Scene();
    hiScene.add(hiWorld);
    hiShadow.render(mockGl(hiDrawn), hiScene, [0, 0, 0], new THREE.Vector3(0.4, 0.8, 0.3));
    const hiCrowdDraws = hiDrawn.filter((d) => d.name === 'crowd');
    assert.equal(hiCrowdDraws.length, 1, `${id} High renders exactly 1 instanced crowd draw in shadow pass`);
    assert.equal(hiCrowdDraws[0].mat, hiCrowd.userData.depthMat, `${id} High shadow pass uses crowdDepthMat (not generic depthMat)`);
    assert.notEqual(hiCrowdDraws[0].mat, hiShadow.depth, `${id} High shadow pass does not fall back to static depthMat`);
    assert.equal(hiCrowd.material.defines.CHEER, '', `${id} High restores color material after shadow pass`);

    // Ownership-safe disposal: disposeTree releases crowdDepthMat strictly once and preserves session shadow.depth
    let dmDisposes = 0, sessionDepthDisposes = 0;
    const origDmDispose = hiCrowd.userData.depthMat.dispose.bind(hiCrowd.userData.depthMat);
    hiCrowd.userData.depthMat.dispose = () => { dmDisposes++; origDmDispose(); };
    const origSessionDispose = hiShadow.depth.dispose.bind(hiShadow.depth);
    hiShadow.depth.dispose = () => { sessionDepthDisposes++; origSessionDispose(); };

    const c1 = disposeTree(hiWorld);
    const c2 = disposeTree(hiWorld);
    assert.ok(c1.materials > 0, `${id} High disposeTree releases world materials`);
    assert.equal(dmDisposes, 1, `${id} High crowdDepthMat disposed strictly once`);
    assert.equal(sessionDepthDisposes, 0, `${id} High session shadow.depth untouched by world disposal`);
    assert.deepEqual(c2, { geometries: 0, materials: 0, textures: 0 }, `${id} repeat disposeTree is a strict no-op`);
    hiShadow.dispose();
    assert.equal(sessionDepthDisposes, 1, `${id} session shadow.depth disposed on SunShadow.dispose`);

    // 2) Medium tier control: no crowdDepthMat allocated, skip = /^crowd$/ excludes crowd from shadow pass
    const medEnv = { ...(json.env || {}), boards: TIERS.medium.boards, kit: true, shadowCrowd: !!TIERS.medium.shadowCrowd };
    const medWorld = buildTrackWorld(THREE, track, medEnv);
    const medCrowd = medWorld.getObjectByName('crowd');
    assert.ok(medCrowd, `${id} Medium builds crowd`);
    assert.equal(medCrowd.userData.depthMat, undefined, `${id} Medium does not allocate crowdDepthMat`);

    const medShadow = new SunShadow(THREE, TIERS.medium.shadow, TIERS.medium.shadowR);
    medShadow.skip = TIERS.medium.shadowCrowd ? null : /^crowd$/;
    const medDrawn = [];
    const medScene = new THREE.Scene();
    medScene.add(medWorld);
    medShadow.render(mockGl(medDrawn), medScene, [0, 0, 0], new THREE.Vector3(0.4, 0.8, 0.3));
    assert.equal(medDrawn.filter((d) => d.name === 'crowd').length, 0, `${id} Medium skips crowd in shadow pass`);
    assert.equal(medCrowd.visible, true, `${id} Medium restores crowd.visible after shadow pass`);
    disposeTree(medWorld);
    medShadow.dispose();

    // 3) Low tier control: no crowdDepthMat allocated, shadow disabled
    setLite(true); setBevel(false); setShadowDefault(false); setAlphaCoverage(false);
    const lowEnv = { ...(json.env || {}), boards: TIERS.low.boards, kit: false, shadowCrowd: !!TIERS.low.shadowCrowd };
    const lowWorld = buildTrackWorld(THREE, track, lowEnv);
    const lowCrowd = lowWorld.getObjectByName('crowd');
    assert.ok(lowCrowd, `${id} Low builds crowd`);
    assert.equal(lowCrowd.userData.depthMat, undefined, `${id} Low does not allocate crowdDepthMat`);
    disposeTree(lowWorld);
  }
});
