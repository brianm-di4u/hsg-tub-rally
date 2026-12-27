// W2-B17 (W3-S2-04): Node verification of liquid-angle-and-extent:
// Low WATER_LITE opaque inner depth + angle sky reflection + thin waterline meniscus + shadow dimming,
// WATERY/WATER_LITE facing & projected-size ripple bounds, wet refill end-sill gloss taxonomy (0.76 vs 0.86 vs 0.95 vs 0.50),
// and 6-lobed lit Bath Bomb slick silhouette with 3-band grayscale contrast.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx2d = {
  fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', font: '', textAlign: '', textBaseline: '',
  fillRect() {}, strokeRect() {}, clearRect() {}, beginPath() {}, closePath() {},
  arc() {}, ellipse() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
  rect() {}, clip() {}, createRadialGradient() { return { addColorStop() {} }; },
  createLinearGradient() { return { addColorStop() {} }; }, save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
  drawImage() {}, fillText() {}, getImageData() { return { data: new Uint8ClampedArray(16) }; }, putImageData() {},
};
globalThis.window = globalThis;
globalThis.Image = class { set src(_) {} decode() { return Promise.resolve(); } };
globalThis.document = { createElement() { return { width: 64, height: 64, getContext: () => ctx2d }; } };
if (!globalThis.THREE) {
  vm.runInThisContext(fs.readFileSync(new URL('../vendor/three-r186.min.js', import.meta.url), 'utf8'), { filename: 'three-r186.min.js' });
}
if (!globalThis.TR_CREW) {
  vm.runInThisContext(fs.readFileSync(new URL('../assets/crew.js', import.meta.url), 'utf8'), { filename: 'crew.js' });
}
if (!globalThis.TR_CREW_ATLAS) {
  vm.runInThisContext(fs.readFileSync(new URL('../assets/crew-prints.js', import.meta.url), 'utf8'), { filename: 'crew-prints.js' });
}
const THREE = globalThis.THREE;

const { Track } = await import('../src/js/sim/track.js');
const { partMat, setLite } = await import('../src/js/gfx/brickmat.js');
const { KartView, setCrewDetail } = await import('../src/js/gfx/karts3d.js');
const { buildTrackWorld } = await import('../src/js/gfx/trackmesh.js');
const { Fx } = await import('../src/js/gfx/fx.js');

// Mirror of WATER_LITE fragment shading math for direct numerical verification
function evalWaterLite({ wr, nv, sh, base = [0.28, 0.62, 0.85], hemi = [0.75, 0.85, 0.95] }) {
  const f = 1 - Math.max(0, Math.min(1, nv)), f2 = f * f;
  const smoothstep = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const deepMul = [0.46 + (0.84 - 0.46) * wr * wr, 0.66 + (0.94 - 0.66) * wr * wr, 0.86 + (1.02 - 0.86) * wr * wr];
  const deep = base.map((v, i) => v * deepMul[i]);
  const sky = [hemi[0] * (0.72 + 0.18 * sh) + 0.03, hemi[1] * (0.72 + 0.18 * sh) + 0.08, hemi[2] * (0.72 + 0.18 * sh) + 0.14];
  const skyW = (0.06 + 0.46 * f2) * (0.65 + 0.35 * sh);
  let col = deep.map((d, i) => d * (1 - skyW) + sky[i] * skyW);
  const rimLine = smoothstep(0.82, 0.96, wr);
  const rimCol = [0.84, 0.95, 1.0].map((v) => v * (0.62 + 0.38 * sh));
  col = col.map((v, i) => v * (1 - rimLine * 0.46) + rimCol[i] * (rimLine * 0.46));
  const yPrime = 0.2126 * col[0] + 0.7152 * col[1] + 0.0722 * col[2];
  return { col, yPrime };
}

describe('W2-B17 (W3-S2-04) Low opaque water depth/meniscus, shadow-aware glints, wet-end gloss & shaped hazard slick', () => {
  it('enforces WATER_LITE inner depth + waterline meniscus + shadow-gated ripples & WATERY shadow dimming in GLSL', () => {
    setLite(true);
    const wm = partMat({ gloss: 0.78, waterOpaque: true });
    assert.equal(wm.transparent, false, 'Low WATER_LITE water remains opaque');
    assert.equal('WATER_LITE' in wm.defines, true);
    assert.ok(wm.uniforms.uWExt?.value, 'WATER_LITE exposes uWExt uniform');
    assert.match(wm.vertexShader, /#ifdef WATER_LITE[\s\S]*vWPos = position\.xz;/);
    assert.match(wm.fragmentShader, /smoothstep\(0\.05, 0\.35, dot\(Ng, V\)\)\s*\*\s*smoothstep\(0\.0, 0\.2, dot\(Ng, uSun\)\)/, 'ripples bounded by view facing and sun facing');
    assert.match(wm.fragmentShader, /max\(fwidth\(q\.x\), fwidth\(q\.y\)\)/, 'ripples bounded by projected screen size');
    assert.match(wm.fragmentShader, /#ifdef WATERY[\s\S]*\(0\.10 \+ 0\.14 \* sh\) \* f2/, 'WATERY sky blend dims in shadow');
    assert.match(wm.fragmentShader, /float rimLine = smoothstep\(0\.82, 0\.96, wr\);/, 'WATER_LITE draws thin pale waterline meniscus along bowl rim');
    setLite(false);

    // Numerical behavior of WATER_LITE: deeper darker center, brighter grazing sky reflection, paler rim meniscus, dimmer in shadow
    const centerTop = evalWaterLite({ wr: 0.0, nv: 0.92, sh: 1.0 });
    const centerGraze = evalWaterLite({ wr: 0.0, nv: 0.18, sh: 1.0 });
    const rimSun = evalWaterLite({ wr: 0.96, nv: 0.85, sh: 1.0 });
    const rimShadow = evalWaterLite({ wr: 0.96, nv: 0.85, sh: 0.0 });
    assert.ok(centerTop.yPrime < rimSun.yPrime - 0.18, `center (${centerTop.yPrime.toFixed(3)}) is substantially deeper/darker than waterline rim (${rimSun.yPrime.toFixed(3)})`);
    assert.ok(centerGraze.yPrime > centerTop.yPrime + 0.10, `grazing view (${centerGraze.yPrime.toFixed(3)}) lifts sky reflection over top-down (${centerTop.yPrime.toFixed(3)})`);
    assert.ok(rimShadow.yPrime < rimSun.yPrime - 0.10, `shadow (${rimShadow.yPrime.toFixed(3)}) dims waterline & sky reflection vs sunlit (${rimSun.yPrime.toFixed(3)})`);
  });

  it('binds exact bowl water extents (uWExt) on KartView Low WATER_LITE material', () => {
    setLite(true);
    setCrewDetail('low', null);
    const kv = new KartView(THREE, 'engine-six');
    const uWExt = kv.water.material.uniforms.uWExt;
    assert.ok(uWExt, 'KartView Low water carries uWExt');
    assert.ok(Math.abs(uWExt.value.x - kv.pv.bowl.rxW) < 1e-4 && Math.abs(uWExt.value.y - kv.pv.bowl.rzW) < 1e-4, `uWExt (${uWExt.value.x}, ${uWExt.value.y}) matches bowl extents`);
    assert.equal(kv.water.material.transparent, false, 'Low KartView water is opaque');
    kv.dispose();
    setCrewDetail('medium', null);
    setLite(false);
  });

  it('separates full transparent fords (0.95 WATERY), wet refill body (0.86), wet refill ends (0.76), and dry paint (0.50)', () => {
    const rowJson = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));
    const rowWorld = buildTrackWorld(THREE, new Track(rowJson), rowJson.env || {});
    const glossVals = new Set();
    for (const m of rowWorld.children) {
      if (!m.name.startsWith('paint#')) continue;
      for (const v of m.geometry.attributes.aGloss.array) glossVals.add(+(v / 255).toFixed(2));
    }
    assert.ok([...glossVals].some((g) => g >= 0.85 && g <= 0.88), `refill body gloss ~0.86 present (${[...glossVals]})`);
    assert.ok([...glossVals].some((g) => g >= 0.74 && g <= 0.78), `wet tile end/sill gloss ~0.76 present (${[...glossVals]})`);
    assert.ok([...glossVals].some((g) => g >= 0.48 && g <= 0.52), `dry lane paint gloss ~0.50 present (${[...glossVals]})`);

    const goatJson = JSON.parse(fs.readFileSync(new URL('../data/tracks/goat-rock-gulpha.json', import.meta.url), 'utf8'));
    const goatWorld = buildTrackWorld(THREE, new Track(goatJson), goatJson.env || {});
    const fordMeshes = goatWorld.children.filter((m) => m.name.startsWith('ford#'));
    const rockMeshes = goatWorld.children.filter((m) => m.name.startsWith('rocks#'));
    assert.ok(fordMeshes.length >= 1 && rockMeshes.length >= 1, 'Goat Rock builds transparent creek ford meshes and bank stepping stones');
    for (const fm of fordMeshes) {
      assert.equal(fm.material.transparent, true, 'creek ford uses transparent water');
      assert.equal('WATERY' in fm.material.defines, true, 'creek ford enables WATERY shader');
      assert.ok(fm.material.uniforms.uGloss.value >= 0.94, 'creek ford carries full water gloss (0.95)');
    }
  });

  it('builds Bath Bomb slick on shared lit worldMat with a 6-lobed organic splash silhouette and 3 grayscale contrast bands', () => {
    setLite(false);
    const fx = new Fx(THREE, new THREE.Scene());
    assert.equal(fx.mats.slick.userData?.brick, true, 'slick uses shared lit brickmat worldMat');
    assert.equal(fx.mats.slick.isMeshBasicMaterial, undefined, 'slick is not unlit MeshBasicMaterial');

    const pos = fx.geos.slick.attributes.position.array;
    const col = fx.geos.slick.attributes.color.array;
    // Measure outer contour radii (ink border vertices: very dark luma < 0.15)
    let minOuter = Infinity, maxOuter = 0;
    const bandLumas = { dark: 0, mid: 0, bright: 0 };
    for (let i = 0; i < pos.length; i += 3) {
      const yL = 0.2126 * col[i] + 0.7152 * col[i + 1] + 0.0722 * col[i + 2];
      const r = Math.hypot(pos[i], pos[i + 2]);
      if (yL < 0.15) {
        bandLumas.dark++;
        if (r > 0.5) {
          // Outer edge of the dark ink band sits at the outer rim (~1.92 * lobe) vs inner ink edge (~1.58 * lobe)
          if (r > maxOuter) maxOuter = r;
          if (r < minOuter) minOuter = r;
        }
      } else if (yL > 0.85) bandLumas.bright++;
      else bandLumas.mid++;
    }
    // Check outer-tip vs bay modulation specifically on outer-band peak triangles (r / 1.92 at angle multiples of 60 deg vs 30 deg)
    // With lobe(a) = 0.76 + 0.20*cos(6a) + 0.04*sin(3a+0.6), maxOuter ~ 1.92*1.00 = 1.92 and minOuter ~ 1.58*0.52 = 0.82 -> ratio > 1.8!
    const ratio = maxOuter / minOuter;
    assert.ok(maxOuter >= 1.96 && maxOuter <= 2.02, `slick outer perimeter matches exact 2.0 m hazard radius (${maxOuter.toFixed(3)} m)`);
    assert.ok(ratio >= 1.65, `slick has strong non-circular 6-lobed silhouette modulation (max/min=${ratio.toFixed(2)}, vs 1.20 for plain ring)`);
    assert.ok(bandLumas.dark > 60 && bandLumas.mid > 60 && bandLumas.bright > 60, `all 3 luminance bands populated (${JSON.stringify(bandLumas)})`);

    // Verify every triangle in geos.slick has +Y CCW upward winding
    for (let i = 0; i < pos.length; i += 9) {
      const ax = pos[i + 3] - pos[i], az = pos[i + 5] - pos[i + 2];
      const bx = pos[i + 6] - pos[i], bz = pos[i + 8] - pos[i + 2];
      const crossY = az * bx - ax * bz;
      assert.ok(crossY > 0, `slick triangle ${i / 9} faces strictly +Y (crossY=${crossY.toFixed(5)})`);
    }

    // Verify slick orientation tilts to match banked/sloped road normal instead of clipping horizontally
    const rowJson = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));
    const rowTrack = new Track(rowJson);
    const pS = rowTrack.point(524.5, 2.4);
    const dummyRace = { player: -1, karts: [], items: { bubbles: [], tickets: [], live: [{ id: 1, type: 'slick', owner: 0, x: pS.x, y: pS.y, z: pS.z, s: 524.5, t: 1.0, ttl: 20 }] } };
    fx.update(dummyRace, rowTrack, 0, 1.4, true, [], null);
    const q = fx.pool.slick[0].quaternion;
    assert.ok(Math.hypot(q.x, q.z) > 0.01, `slick tilts to conform to banked Promenade grade (qx=${q.x.toFixed(4)}, qz=${q.z.toFixed(4)})`);
  });
});
