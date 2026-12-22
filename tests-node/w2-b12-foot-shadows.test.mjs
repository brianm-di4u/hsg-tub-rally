// W2-B12 (W3-S2-08): Grounded slope-aligned FootBlobs on Goat Rock s=870 (center & bank, running,
// circling, hop, land), stance darkening, lift fade, hidden/fading actor removal, and idle upload guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { CIRCLE_T } from '../src/js/sim/kart.js';
import { loadCrew } from '../src/js/gfx/crew3d.js';
import { KartView, FootBlobs } from '../src/js/gfx/karts3d.js';
import { initMaterials } from '../src/js/gfx/n64mat.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THREE = new Function(fs.readFileSync(path.join(ROOT, 'vendor', 'three-r186.min.js'), 'utf8') + '\nreturn THREE;')();
const GOAT = new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', 'goat-rock-gulpha.json'), 'utf8')));

function setup() {
  const crewJs = fs.readFileSync(path.join(ROOT, 'assets', 'crew.js'), 'utf8');
  const atlasJs = fs.readFileSync(path.join(ROOT, 'assets', 'crew-prints.js'), 'utf8');
  const win = { THREE };
  new Function('window', crewJs)(win);
  new Function('window', atlasJs)(win);
  const canvasStub = { width: 512, height: 512, getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }) };
  globalThis.window = win;
  globalThis.document = { createElement: () => canvasStub };
  globalThis.Image = class { decode() { return Promise.resolve(); } };
  globalThis.DecompressionStream = class {
    constructor() {
      const chunks = [];
      let resolveOut;
      const done = new Promise((r) => { resolveOut = r; });
      this.writable = new WritableStream({
        write(c) { chunks.push(Buffer.from(c)); },
        close() { resolveOut(zlib.inflateRawSync(Buffer.concat(chunks))); },
      });
      this.readable = new ReadableStream({
        async start(ctrl) { ctrl.enqueue(new Uint8Array(await done)); ctrl.close(); },
      });
    }
  };
  initMaterials();
}

function makePose(tr, s, d, yOff = 0) {
  const p = tr.point(s, d), c = tr.at(s);
  const h = tr.heightOnly(p.x, p.z, s), hs = tr._sd[0];
  const hx = tr.heightOnly(p.x + 1.2, p.z, hs, 8) - tr.heightOnly(p.x - 1.2, p.z, hs, 8);
  const hz = tr.heightOnly(p.x, p.z + 1.2, hs, 8) - tr.heightOnly(p.x, p.z - 1.2, hs, 8);
  const gl = Math.hypot(hx, 2.4, hz) || 1;
  return { x: p.x, y: h + yOff, z: p.z, yaw: Math.atan2(c.tx, c.tz), groundY: h, gn: [-hx / gl, 2.4 / gl, -hz / gl] };
}

test('W3-S2-08: FootBlobs stays grounded on Goat Rock s=870 center & bank across circle, run, hop and land', async () => {
  setup();
  await loadCrew(THREE);
  const view = new KartView(THREE, 'engine-six', { hero: true });
  const blobs = new FootBlobs(THREE, 64);
  const mat = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
  const quadUp = new THREE.Vector3();

  for (const d of [0, -3.5, 3.5]) {
    const pose = makePose(GOAT, 870.00435, d);
    // Circle orbit at Goat Rock s=870 (the exact baseline failure site where shadows were +/-22cm off!)
    for (const frac of [0, 0.25, 0.5, 0.75]) {
      const k = {
        id: 0, s: 870.00435, d, vf: 0, yawRate: 0, drift: 0, steer: 0, boostT: 0, air: false, vy: 0,
        state: 'circle', stateT: CIRCLE_T * (1 - frac), runPhase: frac * 12,
        items: { towel: true, mat: false, soap: true, loofah: true },
        water: { gal: 35, cap: 42, tf: 0, tr: 0 },
      };
      view.update(k, pose, 1 / 60, frac, false, GOAT);
      blobs.set([view]);
      assert.equal(blobs.mesh.count, 4, `Goat Rock d=${d} frac=${frac} emits 4 foot blobs`);
      for (let i = 0; i < 4; i++) {
        blobs.mesh.getMatrixAt(i, mat);
        mat.decompose(pos, quat, scl);
        const roadY = GOAT.heightOnly(pos.x, pos.z, 870.00435, 10);
        const delta = pos.y - roadY;
        assert.ok(delta >= 0.01 && delta <= 0.06, `Goat Rock d=${d} frac=${frac} blob ${i} sits cleanly on local road (+${(delta * 100).toFixed(2)} cm)`);
        // Quad up vector aligns with local surface normal (not hardcoded world Y!)
        quadUp.set(0, 1, 0).applyQuaternion(quat);
        const expectedN = new THREE.Vector3(view.footMeta[i * 4], view.footMeta[i * 4 + 1], view.footMeta[i * 4 + 2]).normalize();
        assert.ok(quadUp.dot(expectedN) > 0.995, `blob ${i} aligns with local road normal (dot=${quadUp.dot(expectedN).toFixed(4)})`);
      }
    }
  }

  // Hop weakens foot blob alpha & widens slightly vs planted landing
  const poseGround = makePose(GOAT, 870.00435, 0, 0);
  const poseAir = makePose(GOAT, 870.00435, 0, 0.45);
  const kBase = {
    id: 0, s: 870.00435, d: 0, vf: 10, yawRate: 0, drift: 0, steer: 0, boostT: 0, air: false, vy: 0,
    state: 'run', stateT: 0, runPhase: 0, items: { towel: true, mat: true, soap: true, loofah: true },
    water: { gal: 38, cap: 42, tf: 0, tr: 0 },
  };
  view.update({ ...kBase, vf: 0 }, poseGround, 0, 0, false, GOAT);
  blobs.set([view]);
  const plantedAlpha = blobs.alphaArr[0];
  view.update({ ...kBase, air: true, vy: 0.1 }, poseAir, 1 / 60, 0.2, false, GOAT);
  blobs.set([view]);
  const airAlpha = blobs.alphaArr[0];
  assert.equal(plantedAlpha, 1, 'planted sole has full contact alpha');
  assert.ok(airAlpha < 0.65, `airborne hop weakens foot shadow alpha (${airAlpha.toFixed(2)} < 0.65)`);
});

test('W3-S2-08: hidden or camera-faded actors emit zero foot blobs and idle frames do zero uploads', async () => {
  setup();
  await loadCrew(THREE);
  const hero = new KartView(THREE, 'engine-six', { hero: true });
  const rival = new KartView(THREE, 'bubble-patrol');
  const blobs = new FootBlobs(THREE, 64);
  const pose = makePose(GOAT, 870.00435, 0);
  const k = {
    id: 0, s: 870.00435, d: 0, vf: 0, yawRate: 0, drift: 0, steer: 0, boostT: 0, air: false, vy: 0,
    state: 'run', stateT: 0, runPhase: 0, items: { towel: true, mat: true, soap: true, loofah: true },
    water: { gal: 38, cap: 42, tf: 0, tr: 0 },
  };
  hero.update(k, pose, 0, 0, false, GOAT);
  rival.update(k, pose, 0, 0, false, GOAT);

  // Both visible -> 8 blobs
  blobs.set([hero, rival]);
  assert.equal(blobs.mesh.count, 8);

  // Idle repeat -> 0 matrix and 0 alpha uploads
  const mv0 = blobs.mesh.instanceMatrix.version, av0 = blobs.alphaAttr.version;
  blobs.set([hero, rival]);
  assert.equal(blobs.mesh.instanceMatrix.version, mv0, 'no redundant instanceMatrix upload when idle');
  assert.equal(blobs.alphaAttr.version, av0, 'no redundant alpha attribute upload when idle');

  // Partial camera fade (uFade = 0.25) halves rival blob alpha
  rival.mat.uniforms.uFade.value = 0.25;
  blobs.set([hero, rival]);
  assert.equal(blobs.mesh.count, 8);
  assert.ok(Math.abs(blobs.alphaArr[4] - 0.5) < 1e-4, 'partial camera fade halves rival foot blob alpha');

  // Sightline fade >= 0.5 removes rival's blobs completely (zero isolated dots under camera)
  rival.mat.uniforms.uFade.value = 0.6;
  rival.shadow.visible = false;
  blobs.set([hero, rival]);
  assert.equal(blobs.mesh.count, 4, 'faded rival emits 0 foot blobs');

  // Hidden/out actor (mesh.visible = false) also emits 0 foot blobs
  rival.mat.uniforms.uFade.value = 0;
  rival.shadow.visible = true;
  rival.mesh.visible = false;
  blobs.set([hero, rival]);
  assert.equal(blobs.mesh.count, 4, 'hidden actor emits 0 foot blobs');
});
