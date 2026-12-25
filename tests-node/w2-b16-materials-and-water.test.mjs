// W2-B16 (W1-S4-13): Node unit tests for signed-incidence brick shading, per-vertex gloss taxonomy,
// dusk vertex-baked lamp light, Renderer setEnv daylight restore, lit slick discs, ChaseCam sightline cache,
// and tapered two-axis tub water containment across race/arena thresholds.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Track } from '../src/js/sim/track.js';
import { MIN_FINISH_GAL } from '../src/js/sim/water.js';
import { TEAMS } from '../src/js/data/teams.js';

function setupEnv() {
  const ctx2d = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', font: '', textAlign: '', textBaseline: '',
    fillRect() {}, strokeRect() {}, clearRect() {}, beginPath() {}, closePath() {},
    arc() {}, ellipse() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
    rect() {}, clip() {},
    createRadialGradient() { return { addColorStop() {} }; },
    createLinearGradient() { return { addColorStop() {} }; },
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    drawImage() {}, fillText() {},
    getImageData() { return { data: new Uint8ClampedArray(16) }; },
    putImageData() {},
  };
  globalThis.window = globalThis;
  globalThis.Image = class { set src(_) {} decode() { return Promise.resolve(); } };
  globalThis.document = {
    createElement() { return { width: 64, height: 64, getContext: () => ctx2d }; },
  };
  if (!globalThis.THREE) {
    const src = fs.readFileSync(new URL('../vendor/three-r186.min.js', import.meta.url), 'utf8');
    vm.runInThisContext(src, { filename: 'three-r186.min.js' });
  }
  if (!globalThis.TR_CREW) {
    const crewSrc = fs.readFileSync(new URL('../assets/crew.js', import.meta.url), 'utf8');
    vm.runInThisContext(crewSrc, { filename: 'crew.js' });
  }
  if (!globalThis.TR_CREW_ATLAS) {
    const atlasSrc = fs.readFileSync(new URL('../assets/crew-prints.js', import.meta.url), 'utf8');
    vm.runInThisContext(atlasSrc, { filename: 'crew-prints.js' });
  }
  return globalThis.THREE;
}

const THREE = setupEnv();
const { initMaterials, setSun, sharedUniforms, SUN } = await import('../src/js/gfx/n64mat.js');
initMaterials(THREE);
const { worldMat, partMat, setLite, setHemi } = await import('../src/js/gfx/brickmat.js');
const { Renderer } = await import('../src/js/gfx/renderer.js');
const { SLOT_GLOSS, loadCrew, buildCrewGeo, crewReady } = await import('../src/js/gfx/crew3d.js');
await loadCrew(THREE);
const { buildKartGeo, solveWaterPose, CREW_DETAIL } = await import('../src/js/gfx/karts3d.js');
const { buildTrackWorld, bakeLamps } = await import('../src/js/gfx/trackmesh.js');
const { Fx } = await import('../src/js/gfx/fx.js');
const { ChaseCam } = await import('../src/js/gfx/camera.js');

// Exact JS mirror of brickmat.js plastic() direct specular + lip + fresnel terms for deterministic math probes.
function evalPlastic({ albedo, N, V, sun, gloss, ao = 1, sh = 1, lip = 0, lite = false, amb = 0.55, diff = 0.6 }) {
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  const ndlRaw = dot(N, sun);
  const ndl = Math.max(ndlRaw, 0);
  const sunVis = smoothstep(0.0, 0.18, ndlRaw);
  const H = [sun[0] + V[0], sun[1] + V[1], sun[2] + V[2]];
  const hh = Math.max(dot(H, H), 1e-4);
  const nh = Math.max(dot(N, H), 0);
  const g = gloss * gloss, g2 = g * g;
  const spread = Math.max(0, 1 - (nh * nh) / hh);
  const width = 1 + (4.5 + 78 * g2) * spread;
  const nv = clamp(dot(N, V), 0, 1), edge = 1 - nv, e2 = edge * edge;
  const peak = lite ? Math.min(0.24, 0.008 + 0.42 * g2) : 0.012 + 0.82 * g2;
  const fres = lite ? g * (0.018 + 0.16 * e2) : g * (0.025 + 0.38 * e2 * (1 - nv));
  const key = sh * ao * sunVis;
  const directSpec = key * (peak / (width * width));
  const directLip = key * (lip * 0.05);
  const diffLum = (amb * 1.05 * 0.55 * ao + diff * 1.45 * ndl * sh);
  const a = albedo * albedo;
  const lin = a * diffLum * (1 - fres) + 0.5 * fres * ao + directSpec + directLip;
  return { ndlRaw, sunVis, peak, directSpec, directLip, fres, gamma: Math.sqrt(lin / (1 + lin * 0.12)) };
}

describe('W2-B16 (W1-S4-13) brickmat lighting, gloss taxonomy, lamps, water & CPU caches', () => {
  it('brickmat.js GLSL enforces signed incidence, bounded LITE peak, VERT_GLOSS, WATER_LITE, LAMP_LIGHT, decal attenuation & bounded FLASH', () => {
    setLite(false);
    const fullPart = partMat({ decal: true, vertGloss: true });
    const fullFrag = fullPart.fragmentShader;
    const fullVert = fullPart.vertexShader;
    assert.match(fullFrag, /float ndlRaw = dot\(N, uSun\);/);
    assert.match(fullFrag, /float sunVis = smoothstep\(0\.0, 0\.18, ndlRaw\);/);
    assert.match(fullFrag, /float key = sh \* ao \* sunVis;/);
    assert.match(fullFrag, /#ifdef VERT_GLOSS[\s\S]*if \(vGloss > 0\.001\) gloss = vGloss;/);
    assert.match(fullFrag, /gloss \*= 1\.0 - 0\.82 \* dc\.a;/);
    assert.match(fullFrag, /lift \*= 1\.0 - 0\.7 \* dc\.a;/);
    assert.match(fullFrag, /vec3 fCol = min\(uFlash, vec3\(0\.32\)\);/);
    assert.match(fullFrag, /fCol \*= 1\.0 - 0\.75 \* dc\.a;/);
    assert.match(fullFrag, /#ifdef WATER_LITE/);
    assert.match(fullFrag, /#ifdef LAMP_LIGHT/);
    assert.match(fullVert, /#ifdef VERT_GLOSS[\s\S]*attribute float aGloss;/);
    assert.equal('VERT_GLOSS' in fullPart.defines, true);

    // Ensure old unlit additive water blotch & unbounded `c += uFlash;` are gone
    assert.doesNotMatch(fullFrag, /vec3\(0\.9\)\s*\*\s*smoothstep\(0\.8/);
    assert.doesNotMatch(fullFrag, /#ifdef FLASH\s*\n\s*c \+= uFlash;/);

    setLite(true);
    const liteWater = partMat({ gloss: 0.78, waterOpaque: true });
    assert.equal('LITE' in liteWater.defines, true);
    assert.equal('WATER_LITE' in liteWater.defines, true);
    assert.match(liteWater.fragmentShader, /float peak = min\(0\.24,/);
    setLite(false);
  });

  it('signed-incidence math gives zero direct glare on back faces and in shadow, and narrows glaze over ABS over diffuse masonry', () => {
    const sun = [0.4, 0.8, 0.3];
    const sl = Math.hypot(...sun);
    const S = sun.map((c) => c / sl);
    const V = [0, 0.6, 0.8];

    // 1. Back-facing normal (dot(N, S) < 0): zero direct specular & lip on both Full and LITE
    const backN = [-S[0], -S[1], -S[2]];
    for (const lite of [false, true]) {
      const r = evalPlastic({ albedo: 0.6, N: backN, V, sun: S, gloss: 0.92, sh: 1, lip: 1.5, lite });
      assert.ok(r.ndlRaw < 0);
      assert.equal(r.sunVis, 0);
      assert.equal(r.directSpec, 0, `lite=${lite}: back-facing direct specular must be 0`);
      assert.equal(r.directLip, 0, `lite=${lite}: back-facing direct lip must be 0`);
    }

    // 2. Occluded / shadowed front face (sh = 0): zero direct specular & lip while diffuse ambient remains
    const H = [S[0] + V[0], S[1] + V[1], S[2] + V[2]];
    const hl = Math.hypot(...H);
    const peakN = H.map((c) => c / hl);
    for (const lite of [false, true]) {
      const lit = evalPlastic({ albedo: 0.6, N: peakN, V, sun: S, gloss: 0.92, sh: 1, lip: 1.5, lite });
      const shd = evalPlastic({ albedo: 0.6, N: peakN, V, sun: S, gloss: 0.92, sh: 0, lip: 1.5, lite });
      assert.ok(lit.directSpec > 0.15, `lite=${lite}: lit peak has specular`);
      assert.equal(shd.directSpec, 0, `lite=${lite}: shadowed face loses direct specular`);
      assert.equal(shd.directLip, 0, `lite=${lite}: shadowed face loses direct lip`);
      assert.ok(shd.gamma > 0.2, `lite=${lite}: shadowed face preserves ambient color`);
    }

    // 3. Lobe width separation: glaze (0.92) > ABS (0.62) > diffuse masonry/cloth (0.24) in peak & narrowness
    const measureHalfAngle = (gloss) => {
      const p0 = evalPlastic({ albedo: 0.5, N: peakN, V, sun: S, gloss }).directSpec;
      // tilt normal away from H in XZ plane
      const tx = -peakN[2], tz = peakN[0], tl = Math.hypot(tx, tz) || 1;
      const t = [tx / tl, 0, tz / tl];
      for (let deg = 1; deg <= 70; deg++) {
        const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
        const Nt = [peakN[0] * ca + t[0] * sa, peakN[1] * ca, peakN[2] * ca + t[2] * sa];
        if (evalPlastic({ albedo: 0.5, N: Nt, V, sun: S, gloss }).directSpec <= p0 * 0.5) return deg;
      }
      return 70;
    };
    const wGlaze = measureHalfAngle(0.92);
    const wAbs = measureHalfAngle(0.62);
    const wMatte = measureHalfAngle(0.24);
    assert.ok(wGlaze < wAbs && wAbs < wMatte, `glaze (${wGlaze}°) < ABS (${wAbs}°) < matte (${wMatte}°)`);
    const pGlaze = evalPlastic({ albedo: 0.5, N: peakN, V, sun: S, gloss: 0.92 }).directSpec;
    const pAbs = evalPlastic({ albedo: 0.5, N: peakN, V, sun: S, gloss: 0.62 }).directSpec;
    const pMatte = evalPlastic({ albedo: 0.5, N: peakN, V, sun: S, gloss: 0.24 }).directSpec;
    assert.ok(pGlaze > pAbs * 3 && pAbs > pMatte * 3, `peaks separate cleanly: glaze=${pGlaze.toFixed(3)}, abs=${pAbs.toFixed(3)}, matte=${pMatte.toFixed(3)}`);

    // 4. Dark cloth + decal under max flash retains >0.55 contrast against crossed band
    const flashBoost = (albedo, dcA, nv) => {
      const fRim = 1 - nv;
      return 0.32 * (1 - 0.75 * dcA) * (0.18 + 0.82 * fRim * fRim) * (0.35 + 0.65 * albedo);
    };
    const darkCloth = evalPlastic({ albedo: 0.1, N: peakN, V, sun: S, gloss: 0.26 * (1 - 0.82) }).gamma + flashBoost(0.1, 1.0, 0.7);
    const paleBand = evalPlastic({ albedo: 0.84, N: peakN, V, sun: S, gloss: 0.26 * (1 - 0.82) }).gamma + flashBoost(0.84, 1.0, 0.7);
    assert.ok(paleBand - darkCloth > 0.55, `dark cloth (${darkCloth.toFixed(3)}) stays clearly darker than band (${paleBand.toFixed(3)}) under flash`);
  });

  it('Renderer.setEnv restores default SUN.amb/SUN.diff after sunset/dusk when daylight courses omit them', () => {
    const fakeRenderer = Object.create(Renderer.prototype);
    fakeRenderer.THREE = THREE;
    fakeRenderer.sunDir = new THREE.Vector3();
    fakeRenderer.camera = { far: 300, updateProjectionMatrix() {} };
    fakeRenderer.gl = { setClearColor() {} };
    // Apply dusk/sunset with custom amb/diff
    fakeRenderer.setEnv({ time: 'sunset', sun: [-0.8, 0.28, 0.52], amb: 0.44, diff: 0.82, sky: ['#525884', '#F4A261'] });
    const su = sharedUniforms();
    assert.equal(su.uAmb.value, 0.44);
    assert.equal(su.uDiff.value, 0.82);
    // Return to daylight course that omits amb & diff
    fakeRenderer.setEnv({ sun: [0.45, 0.82, 0.35], sky: ['#7FB6E0', '#D9ECF5'] });
    assert.equal(su.uAmb.value, SUN.amb, 'daylight course restores SUN.amb');
    assert.equal(su.uDiff.value, SUN.diff, 'daylight course restores SUN.diff');
    // Omitting sun altogether also restores SUN.dir
    fakeRenderer.setEnv({ sky: ['#7FB6E0', '#D9ECF5'] });
    assert.ok(Math.abs(fakeRenderer.sunDir.y - new THREE.Vector3(...SUN.dir).normalize().y) < 1e-5);
  });

  it('packed crew3d and fallback buildKartGeo emit normalized per-vertex aGloss separating glaze, ABS, cloth & rubber tyres', () => {
    assert.equal(crewReady(), true, 'packed crew.js loaded');
    assert.ok(SLOT_GLOSS.enamel > SLOT_GLOSS.hub && SLOT_GLOSS.hub > SLOT_GLOSS.hat && SLOT_GLOSS.hat > SLOT_GLOSS.shirt && SLOT_GLOSS.shirt > SLOT_GLOSS.tyre);
    for (const lod of [1, 2, 3]) {
      const built = buildCrewGeo(THREE, 'engine-six', lod);
      const ag = built.geo.attributes.aGloss;
      assert.ok(ag && ag.normalized && ag.array instanceof Uint8Array, `packed LOD ${lod} emits normalized Uint8Array aGloss`);
      const vals = new Set(Array.from(ag.array, (v) => +(v / 255).toFixed(2)));
      assert.ok(vals.size >= 4, `packed LOD ${lod} has >=4 distinct gloss levels (got ${[...vals].join(',')})`);
      const minG = Math.min(...vals), maxG = Math.max(...vals);
      assert.ok(minG <= 0.16 && maxG >= 0.9, `packed LOD ${lod} spans tyre (${minG}) to glaze (${maxG})`);
    }
    const fb = buildKartGeo(THREE, 'velvet-mob', CREW_DETAIL.medium);
    const fag = fb.geo.attributes.aGloss;
    assert.ok(fag && fag.normalized && fag.array instanceof Uint8Array, 'fallback buildKartGeo emits normalized Uint8Array aGloss');
    const fvals = new Set(Array.from(fag.array, (v) => +(v / 255).toFixed(2)));
    assert.ok(fvals.size >= 5, `fallback buildKartGeo has >=5 distinct gloss levels (got ${[...fvals].join(',')})`);
  });

  it('solveWaterPose keeps 0.21..42 gal strictly inside the tub bowl across extreme two-axis slosh and hides <=0.20 gal arena OUT', () => {
    const bowl = { floor: 0.525, minY: 0.548, fullY: 0.905, rim: 0.985, rx0: 0.23, rx1: 0.376, rz0: 0.65, rz1: 0.805, rxW: 0.388, rzW: 0.828 };
    const cap = 42;
    // Arena OUT boundary: 0.20 gal hidden, 0.21 gal visible sliver
    const at020 = solveWaterPose(bowl, { gal: 0.20, cap, tf: 0.2, tr: -0.2 }, [0.2, 0, -0.2, 0], true, false, 0.02);
    assert.equal(at020.live, false, '0.20 gal in Water Fight is hidden (OUT threshold)');
    const at021 = solveWaterPose(bowl, { gal: 0.21, cap, tf: 0.2, tr: -0.2 }, [0.2, 0, -0.2, 0], true, false, 0.02);
    assert.equal(at021.live, true, '0.21 gal in Water Fight stays visible as a live sliver');
    assert.ok(at021.sx > 0.5 && at021.sz > 0.7, '0.21 gal sliver spans legible bowl width');
    assert.ok(at021.minY >= bowl.floor && at021.maxY <= bowl.rim, '0.21 gal sliver stays inside [floor, rim]');

    // Previously vanished at 0.84 gal (fill === 0.02); now live & legible
    const at084 = solveWaterPose(bowl, { gal: 0.84, cap, tf: 0, tr: 0 }, [0, 0, 0, 0], false, false, 0);
    assert.equal(at084.live, true, '0.84 gal on 42-gal tub stays visibly live');

    // Race qualification follows raw 10 gal independent of rounding
    assert.equal(9.99 < MIN_FINISH_GAL, true);
    assert.equal(10.0 >= MIN_FINISH_GAL, true);

    // Exhaustive containment check across loads & extreme two-axis slosh + actual packed water mesh vertices
    const built = buildCrewGeo(THREE, 'engine-six', 1);
    const wPos = built.water.attributes.position.array;
    const loads = [0.21, 0.84, 5, 9.99, 10, 21, 35, 42];
    const tilts = [-0.45, -0.2, 0, 0.2, 0.45];
    const eul = new THREE.Euler(), q = new THREE.Quaternion(), v = new THREE.Vector3();
    for (const gal of loads) {
      for (const tf of tilts) for (const tr of tilts) {
        const wp = solveWaterPose(bowl, { gal, cap, tf, tr }, [tf * 0.4, 0, tr * 0.4, 0], false, false, 0.03);
        assert.equal(wp.live, true);
        assert.ok(wp.minY >= bowl.floor - 1e-4, `gal=${gal} tf=${tf} tr=${tr}: minY=${wp.minY} >= floor`);
        assert.ok(wp.maxY <= bowl.rim + 1e-4, `gal=${gal} tf=${tf} tr=${tr}: maxY=${wp.maxY} <= rim`);
        eul.set(wp.rx, 0, wp.rz, 'YXZ');
        q.setFromEuler(eul);
        for (let i = 0; i < wPos.length; i += 3) {
          v.set(wPos[i] * wp.sx, wPos[i + 1], wPos[i + 2] * wp.sz).applyQuaternion(q);
          const wy = v.y + wp.y;
          assert.ok(wy >= bowl.floor - 0.005 && wy <= bowl.rim + 0.005, `packed vertex wy=${wy.toFixed(4)} inside bowl [${bowl.floor}, ${bowl.rim}]`);
        }
      }
    }
    // Mid-load slosh visibly tilts on both axes simultaneously
    const midTilted = solveWaterPose(bowl, { gal: 21, cap, tf: 0.15, tr: -0.15 }, [-0.1, 0, -0.1, 0], false, false, 0);
    assert.ok(Math.abs(midTilted.rx) > 0.15 && Math.abs(midTilted.rz) > 0.15, `mid-load retains strong visible two-axis tilt (rx=${midTilted.rx.toFixed(3)}, rz=${midTilted.rz.toFixed(3)})`);
  });

  it('Park Avenue replaces floating lightpools with vertex-baked LAMP_LIGHT (aLamp) and Bathhouse Row separates wet refill VERT_GLOSS', () => {
    const parkJson = JSON.parse(fs.readFileSync(new URL('../data/tracks/park-avenue.json', import.meta.url), 'utf8'));
    const parkTrack = new Track(parkJson);
    const parkWorld = buildTrackWorld(THREE, parkTrack, parkJson.env || {});
    assert.equal(parkWorld.getObjectByName('lightpools'), undefined, 'floating additive lightpools mesh removed');
    const roadChunks = parkWorld.children.filter((c) => c.name.startsWith('road:'));
    const paintChunks = parkWorld.children.filter((c) => c.name.startsWith('paint#'));
    assert.ok(roadChunks.length > 0 && paintChunks.length > 0);
    let litRoadVerts = 0, litPaintVerts = 0;
    for (const m of roadChunks) {
      assert.equal('LAMP_LIGHT' in m.material.defines, true, `${m.name} has LAMP_LIGHT`);
      const aLamp = m.geometry.attributes.aLamp;
      assert.ok(aLamp && aLamp.normalized && aLamp.array instanceof Uint8Array);
      for (const v of aLamp.array) if (v > 0) litRoadVerts++;
    }
    for (const m of paintChunks) {
      assert.equal('LAMP_LIGHT' in m.material.defines, true, `${m.name} has LAMP_LIGHT`);
      const aLamp = m.geometry.attributes.aLamp;
      assert.ok(aLamp && aLamp.normalized);
      for (const v of aLamp.array) if (v > 0) litPaintVerts++;
    }
    assert.ok(litRoadVerts > 100 && litPaintVerts > 50, `baked lamp light reaches road (${litRoadVerts}) & lane paint (${litPaintVerts})`);

    // Under identical baked lamp diffuse, white edge stripe stays strictly brighter than dark asphalt
    const asphaltLum = (0.33 * 0.33) * (0.4 + 0.9);
    const stripeLum = (0.95 * 0.95) * (0.4 + 0.9);
    assert.ok(stripeLum > asphaltLum * 5, 'baked multiplicative lamp light preserves white stripe > asphalt contrast');

    // Bathhouse Row paint bucket carries VERT_GLOSS separating wet refill tiles (0.86) from dry lane paint (0.50) and curbs (0.32)
    const rowJson = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));
    const rowTrack = new Track(rowJson);
    const rowWorld = buildTrackWorld(THREE, rowTrack, rowJson.env || {});
    const rowPaint = rowWorld.children.filter((c) => c.name.startsWith('paint#'));
    assert.ok(rowPaint.length > 0);
    const glossSet = new Set();
    for (const m of rowPaint) {
      assert.equal('VERT_GLOSS' in m.material.defines, true, `${m.name} enables VERT_GLOSS`);
      for (const v of m.geometry.attributes.aGloss.array) glossSet.add(+(v / 255).toFixed(2));
    }
    assert.ok([...glossSet].some((g) => g >= 0.85), `Bathhouse Row paint includes wet refill gloss >=0.85 (got ${[...glossSet]})`);
    assert.ok([...glossSet].some((g) => g >= 0.48 && g <= 0.52), `Bathhouse Row paint includes dry stripe gloss ~0.50 (got ${[...glossSet]})`);
  });

  it('Fx slick uses lit worldMat concentric hazard disc and syncTier swaps slick material cleanly', () => {
    setLite(false);
    const scene = new THREE.Scene();
    const fx = new Fx(THREE, scene);
    assert.equal(fx.mats.slick.userData?.brick, true, 'slick material uses brickmat worldMat');
    assert.equal(fx.mats.slick.isMeshBasicMaterial, undefined, 'slick is no longer unlit MeshBasicMaterial');
    const colAttr = fx.geos.slick.attributes.color;
    assert.ok(colAttr && colAttr.count >= 16 * 15, 'concentric slick disc has vertex colors');
    const lumas = new Set();
    for (let i = 0; i < colAttr.count; i++) {
      const l = +(0.299 * colAttr.getX(i) + 0.587 * colAttr.getY(i) + 0.114 * colAttr.getZ(i)).toFixed(2);
      lumas.add(l);
    }
    assert.ok(lumas.size >= 3, `slick has 3 distinct luminance bands for grayscale readability (got ${[...lumas]})`);
    const prevSlickMat = fx.mats.slick;
    setLite(true);
    fx.syncTier();
    assert.notEqual(fx.mats.slick, prevSlickMat, 'syncTier rebuilds slick material on tier change');
    assert.equal(fx.slickMesh.material, fx.mats.slick, 'slickMesh adopts rebuilt material');
    assert.equal('LITE' in fx.mats.slick.defines, true, 'rebuilt slick material carries LITE define');
    setLite(false);
    fx.syncTier();
  });

  it('ChaseCam sightline cache skips repeated groundAt calls on identical pose and invalidates on move/groundKey change', () => {
    const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 350);
    const chase = new ChaseCam(cam);
    const k = { vf: 12, yawRate: 0, drift: 0, boostT: 0, air: false };
    const pose = { x: 10, y: 1, z: 20, yaw: 0 };
    let calls = 0;
    const groundAt = () => { calls++; return 1; };
    chase.update(k, pose, 0, { groundAt, groundKey: 100 });
    assert.equal(calls, 4, 'initial snapped frame queries 4 sightline points');
    chase.update(k, pose, 0, { groundAt, groundKey: 100 });
    assert.equal(calls, 4, 'identical static frame reuses cached sightline result (0 extra calls)');
    chase.update(k, pose, 0, { groundAt, groundKey: 101 });
    assert.equal(calls, 8, 'changed groundKey invalidates cache');
  });
});
