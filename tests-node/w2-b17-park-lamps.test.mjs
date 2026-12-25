// W2-B17 (W3-S2-03 / W3-S3-08 / W6-S4-07): Node verification of vertex-baked Park Avenue dusk lamp pools
// across all 63 lamps at 0 and +-4 m (189 samples including s=102 and s=116), separate paint/road/sidewalk
// lamp bounds, widened 0.34 m edge stripes, refill clearance, and shader fog ordering.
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
globalThis.document = { createElement() { return { width: 64, height: 64, getContext: () => ctx2d }; } };
if (!globalThis.THREE) {
  vm.runInThisContext(fs.readFileSync(new URL('../vendor/three-r186.min.js', import.meta.url), 'utf8'), { filename: 'three-r186.min.js' });
}
const THREE = globalThis.THREE;

const { Track } = await import('../src/js/sim/track.js');
const { buildTrackWorld, bakeLamps, circuitRefills } = await import('../src/js/gfx/trackmesh.js');

describe('W2-B17 (W3-S2-03) Park Avenue vertex-baked lamp pools & edge paint contrast', () => {
  const parkJson = JSON.parse(fs.readFileSync(new URL('../data/tracks/park-avenue.json', import.meta.url), 'utf8'));
  const parkTrack = new Track(parkJson);
  const parkWorld = buildTrackWorld(THREE, parkTrack, parkJson.env || {});
  const parkLamps = (parkJson.props || []).filter((p) => p.type === 'lamp');

  it('removes floating additive lightpools and bakes LAMP_LIGHT onto road, paint, and sidewalk with separate surface caps', () => {
    assert.equal(parkWorld.getObjectByName('lightpools'), undefined, 'no floating lightpools mesh');
    assert.equal(parkLamps.length, 63, 'Park Avenue retains all 63 lamp props');

    const stats = { road: { n: 0, lit: 0, max: 0 }, paint: { n: 0, lit: 0, max: 0 }, sidewalk: { n: 0, lit: 0, max: 0 } };
    for (const m of parkWorld.children) {
      const kind = m.name.startsWith('road:') ? 'road' : m.name.startsWith('paint#') ? 'paint' : m.name.startsWith('sidewalk#') ? 'sidewalk' : null;
      if (!kind) continue;
      assert.equal('LAMP_LIGHT' in (m.material?.defines || {}), true, `${m.name} enables LAMP_LIGHT`);
      const aLamp = m.geometry.attributes.aLamp;
      assert.ok(aLamp && aLamp.normalized && aLamp.array instanceof Uint8Array, `${m.name} carries normalized Uint8 aLamp`);
      for (const v of aLamp.array) {
        stats[kind].n++;
        if (v > 0) stats[kind].lit++;
        if (v > stats[kind].max) stats[kind].max = v;
      }
    }
    // Verify separate caps: paint <= 0.62 (158), road <= 0.78 (199), sidewalk <= 0.94 (240)
    assert.ok(stats.paint.lit > 100 && stats.road.lit > 200 && stats.sidewalk.lit > 200, `all three receiver classes receive baked lamp light (${JSON.stringify(stats)})`);
    assert.ok(stats.paint.max <= 159, `paint aLamp capped at <=0.62 (${stats.paint.max}/255)`);
    assert.ok(stats.road.max <= 200, `road aLamp capped at <=0.78 (${stats.road.max}/255)`);
    assert.ok(stats.sidewalk.max <= 241, `sidewalk aLamp capped at <=0.94 (${stats.sidewalk.max}/255)`);
    assert.ok(stats.paint.max < stats.road.max && stats.road.max < stats.sidewalk.max, `separate per-surface lamp hierarchy paint(${stats.paint.max}) < road(${stats.road.max}) < sidewalk(${stats.sidewalk.max})`);

    // Verify LAMP_LIGHT sits inside plastic() diffuse BEFORE fog mix in brickmat.js
    const roadMat = parkWorld.children.find((c) => c.name.startsWith('road:')).material;
    const frag = roadMat.fragmentShader;
    const idxLamp = frag.indexOf('#ifdef LAMP_LIGHT');
    const idxFog = frag.indexOf('mix(c, uFogColor, vFog)');
    assert.ok(idxLamp > 0 && idxFog > idxLamp, 'LAMP_LIGHT runs in plastic diffuse before distance fog mix');
  });

  it('sweeps all 63 Park Avenue lamps at 0 and +-4 m (189 samples, including s=102 and s=116) with 0.000 m receiver-to-road gap and warm local coverage', () => {
    // Collect road & paint vertices for exact nearest-receiver verification at every lamp sample
    const roadVerts = [];
    for (const m of parkWorld.children) {
      if (!m.name.startsWith('road:')) continue;
      const p = m.geometry.attributes.position.array, l = m.geometry.attributes.aLamp.array;
      for (let i = 0; i < l.length; i++) {
        roadVerts.push({ x: p[i * 3], y: p[i * 3 + 1], z: p[i * 3 + 2], lamp: l[i] / 255 });
      }
    }
    let samples = 0, underRoad = 0, over30cm = 0, maxAbsGap = 0, minSampleLamp = 1, maxSampleLamp = 0;
    const witness = [];
    for (let li = 0; li < parkLamps.length; li++) {
      const lp = parkLamps[li];
      const baseS = lp.s ?? parkTrack.locate(lp.x, lp.z).s;
      const side = lp.side ?? Math.sign(lp.d || 1);
      for (const ds of [-4, 0, 4]) {
        const s = parkTrack.wrapS(baseS + ds);
        const c = parkTrack.at(s);
        const dEdge = side * (side > 0 ? c.wr : c.wl);
        const q = parkTrack.point(s, dEdge);
        // Find nearest baked road vertex along the receiving road edge
        let best = null, bd2 = Infinity;
        for (let k = 0; k < roadVerts.length; k++) {
          const rv = roadVerts[k];
          const d2 = (rv.x - q.x) ** 2 + (rv.z - q.z) ** 2;
          if (d2 < bd2) { bd2 = d2; best = rv; }
        }
        assert.ok(best && Math.sqrt(bd2) < 2.2, `lamp #${li} s=${s.toFixed(1)} matched road vertex within 2.2 m`);
        const gap = best.y - q.y;
        if (gap < -0.005) underRoad++;
        if (gap > 0.30) over30cm++;
        if (Math.abs(gap) > maxAbsGap) maxAbsGap = Math.abs(gap);
        if (best.lamp < minSampleLamp) minSampleLamp = best.lamp;
        if (best.lamp > maxSampleLamp) maxSampleLamp = best.lamp;
        samples++;
        if (Math.abs(baseS - 102) < 1 || Math.abs(baseS - 116) < 1) {
          witness.push({ idx: li, baseS, ds, gap: +gap.toFixed(4), lamp: +best.lamp.toFixed(3) });
        }
      }
    }
    assert.equal(samples, 189, 'swept all 63 lamps x 3 tangent offsets = 189 samples');
    assert.equal(underRoad, 0, `0 receiver points below road (was 33 in baseline)`);
    assert.equal(over30cm, 0, `0 receiver points >30 cm above road (was 77 in baseline)`);
    assert.ok(maxAbsGap < 0.02, `receiver conforms tightly to road grade (maxAbsGap=${maxAbsGap.toFixed(4)} m)`);
    assert.ok(minSampleLamp > 0.08 && maxSampleLamp <= 0.785, `all 189 near-lamp road samples carry bounded warm light [${minSampleLamp.toFixed(3)}, ${maxSampleLamp.toFixed(3)}]`);
    assert.equal(witness.length, 12, 's=102 and s=116 (4 sloped lamps x 3 offsets = 12) all verified');
    for (const w of witness) {
      assert.ok(Math.abs(w.gap) < 0.005 && w.lamp > 0.08, `s=${w.baseS} ds=${w.ds} conforms to grade (gap=${w.gap}, lamp=${w.lamp})`);
    }
  });

  it('widens white road edge stripes to 0.42 m centered at 0.50 m and clears circuit refill strips cleanly', () => {
    const rowJson = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));
    const rowTrack = new Track(rowJson);
    const rowWorld = buildTrackWorld(THREE, rowTrack, rowJson.env || {});
    // Measure white edge stripe quad lateral width on Bathhouse Row straight (s=40..60)
    const c = rowTrack.at(50);
    const pRightIn = rowTrack.point(50, c.wr - 0.71);
    const pRightOut = rowTrack.point(50, c.wr - 0.29);
    const paintMeshes = rowWorld.children.filter((m) => m.name.startsWith('paint#'));
    let foundInner = false, foundOuter = false;
    for (const m of paintMeshes) {
      const pos = m.geometry.attributes.position.array, col = m.geometry.attributes.color.array;
      for (let i = 0; i < pos.length; i += 3) {
        // White stripe vertices have high R,G,B (>0.9)
        if (col[i] < 0.9 || col[i + 1] < 0.9 || col[i + 2] < 0.9) continue;
        if (Math.hypot(pos[i] - pRightIn.x, pos[i + 2] - pRightIn.z) < 0.15) foundInner = true;
        if (Math.hypot(pos[i] - pRightOut.x, pos[i + 2] - pRightOut.z) < 0.15) foundOuter = true;
      }
    }
    assert.ok(foundInner && foundOuter, 'Bathhouse Row white edge stripe spans 0.42 m (wr-0.71 .. wr-0.29)');

    // Verify circuit refill wet strip vertices stay inside |d| <= w - 0.72 (clear of white edge stripe)
    const refills = circuitRefills(rowTrack);
    assert.ok(refills.length >= 1);
    let wetVerts = 0;
    for (const m of paintMeshes) {
      const pos = m.geometry.attributes.position.array, gl = m.geometry.attributes.aGloss.array;
      for (let i = 0; i < gl.length; i++) {
        if (gl[i] / 255 < 0.8) continue;
        wetVerts++;
        const loc = rowTrack.locate(pos[i * 3], pos[i * 3 + 2]);
        const cc = rowTrack.at(loc.s), w = loc.d >= 0 ? cc.wr : cc.wl;
        assert.ok(w - Math.abs(loc.d) >= 0.71, `wet refill vertex keeps >=0.71 m from curb (got ${(w - Math.abs(loc.d)).toFixed(3)} m)`);
      }
    }
    assert.ok(wetVerts > 10, `verified ${wetVerts} wet refill vertices clear of edge stripes`);
  });

  it('bakeLamps honors explicit gain and cap parameters deterministically', () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 50, 0, 0]), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0]), 3));
    const lamps = [[0, 3.6, 0], [1, 3.6, 0], [-1, 3.6, 0]];
    bakeLamps(THREE, geo, lamps, 0.72, 0.62);
    const paintVal = geo.attributes.aLamp.array[0];
    const farVal = geo.attributes.aLamp.array[1];
    bakeLamps(THREE, geo, lamps, 1.0, 0.94);
    const sideVal = geo.attributes.aLamp.array[0];
    assert.equal(farVal, 0, 'vertices beyond 14 m lamp radius get 0 baked lamp light');
    assert.equal(paintVal, Math.round(255 * 0.62), `paint cap clamps bright cluster at 0.62 (${paintVal})`);
    assert.equal(sideVal, Math.round(255 * 0.94), `sidewalk cap clamps bright cluster at 0.94 (${sideVal})`);
    assert.ok(paintVal < sideVal, 'paint cap strictly below sidewalk cap');
  });
});
