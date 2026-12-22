import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { unpackModelPack, unpackModelV } from '../src/js/gfx/modelpack.js';
import { loadModel, clearModelCache } from '../src/js/gfx/models.js';
import { wallUprightStats, checkTrack } from '../tools/track/check.mjs';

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

function measureLoadedWall(mesh) {
  const pos = mesh.geometry.getAttribute('position');
  const nor = mesh.geometry.getAttribute('normal');
  const uv = mesh.geometry.getAttribute('uv');
  let posEdges = 0, negEdges = 0, sumSlope = 0;
  for (let t = 0; t + 2 < pos.count; t += 3) {
    if (Math.abs(nor.getY(t)) > 0.1) continue;
    const pts = [
      [pos.getY(t), uv.getY(t)],
      [pos.getY(t + 1), uv.getY(t + 1)],
      [pos.getY(t + 2), uv.getY(t + 2)],
    ];
    for (const [p0, p1] of [[pts[0], pts[1]], [pts[1], pts[2]], [pts[2], pts[0]]]) {
      const dy = p1[0] - p0[0];
      if (Math.abs(dy) < 1.0) continue;
      const sl = (p1[1] - p0[1]) / dy;
      if (sl > 0) posEdges++; else negEdges++;
      sumSlope += sl;
    }
  }
  const total = posEdges + negEdges;
  return { total, posEdges, negEdges, meanSlope: total ? sumSlope / total : 0 };
}

test('W3-S3-02 row_bay_orientation: loadModel maps painted Row bathhouse walls +V upward with flipY=true textures', async () => {
  loadThree();
  clearModelCache();
  const win = {};
  new Function('window', fs.readFileSync(new URL('../assets/models-row.js', import.meta.url), 'utf8'))(win);
  const models = unpackModelPack(win.TR_MODEL_PACKS.row);
  globalThis.window.TR_MODELS2 = { ...(globalThis.window.TR_MODELS2 || {}), ...models };

  const names = ['maurice', 'quapaw', 'fordyce', 'superior', 'ozark', 'buckstaff', 'hale', 'lamar', 'admin'];
  for (const name of names) {
    const tpl = await loadModel(name, { facades: { wall: `${name}-bay` } });
    const wall = tpl.getObjectByName('wall');
    assert.ok(wall, `${name} has wall mesh`);
    const st = measureLoadedWall(wall);
    assert.ok(st.total > 0, `${name} has vertical wall edges (${st.total})`);
    assert.equal(st.negEdges, 0, `${name} has zero inverted vertical edges (pos=${st.posEdges}, neg=${st.negEdges})`);
    assert.ok(st.meanSlope > 0.24 && st.meanSlope < 0.26, `${name} mean dV/dy = ${st.meanSlope.toFixed(4)} ~ +0.25/m`);
    if (name === 'maurice') assert.equal(st.posEdges, 60, 'Maurice all 60 vertical wall edges upright');
    if (name === 'quapaw') assert.equal(st.posEdges, 136, 'Quapaw all 136 vertical wall edges upright');
    if (name === 'fordyce') assert.equal(st.posEdges, 108, 'Fordyce all 108 vertical wall edges upright');
  }
  clearModelCache();
});

test('W3-S3-02 row_bay_orientation: asymmetric upright arch-over-sill fixture & check.mjs course gate', async () => {
  const THREE = loadThree();
  clearModelCache();
  // Asymmetric upright fixture: 4 m vertical wall in glTF UV convention (y=0 -> V_gltf=1.0 sill, y=4 -> V_gltf=0.0 arch crown)
  // Sampled with Three.js default flipY=true texture (image top = arch crown at V=1.0, image bottom = sill at V=0.0).
  const tex = new THREE.Texture({});
  assert.equal(tex.flipY, true, 'Three.js Texture defaults to flipY=true (V=1 top arch, V=0 bottom sill)');
  const fixture = {
    wall: {
      n: 6,
      p: new Int16Array([
        0, 0, 0, 400, 0, 0, 400, 400, 0,
        0, 0, 0, 400, 400, 0, 0, 400, 0,
      ]),
      uv: new Int16Array([
        0, 1024, 1024, 1024, 1024, 0,
        0, 1024, 1024, 0, 0, 0,
      ]),
      c: new Uint8Array(18).fill(255),
    },
  };
  globalThis.window.TR_MODELS2 = { ...(globalThis.window.TR_MODELS2 || {}), _upright_fixture: fixture };
  const tpl = await loadModel('_upright_fixture');
  const wall = tpl.getObjectByName('wall');
  const pos = wall.geometry.getAttribute('position'), uv = wall.geometry.getAttribute('uv');
  let vAtBottom = null, vAtTop = null;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) < 0.1) vAtBottom = uv.getY(i);
    if (pos.getY(i) > 3.9) vAtTop = uv.getY(i);
  }
  assert.ok(vAtTop > 0.99 && vAtBottom < 0.01, `arch crown maps to top V=${vAtTop} and sill to bottom V=${vAtBottom}`);
  assert.equal(unpackModelV(0), 1, 'glTF top V=0 unpacks to Three.js top V=1');
  assert.equal(unpackModelV(1024), 0, 'glTF bottom V=1 unpacks to Three.js bottom V=0');

  const fStats = wallUprightStats(fixture.wall);
  assert.ok(fStats.edges >= 2 && fStats.neg === 0 && fStats.meanSlope > 0.24, `wallUprightStats passes upright fixture (${JSON.stringify(fStats)})`);

  for (const id of ['bathhouse-row', 'bridge-street', 'graybox']) {
    const r = checkTrack(id, { quick: true });
    const uvCheck = r.res.find((c) => c.name === 'painted landmark walls upright');
    assert.ok(uvCheck && uvCheck.pass, `${id} checkTrack passes painted landmark walls upright (${uvCheck?.detail})`);
  }
  clearModelCache();
  delete globalThis.window.TR_MODELS2._upright_fixture;
});
