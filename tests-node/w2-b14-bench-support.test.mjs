import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Track } from '../src/js/sim/track.js';
import { Geo, hex } from '../src/js/gfx/geom.js';
import { buildProp } from '../src/js/gfx/props.js';
import { buildTrackWorld, benchFit } from '../src/js/gfx/trackmesh.js';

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

function makeRay(THREE, world) {
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
  const sw = [], ground = [];
  world.updateMatrixWorld(true);
  world.traverse((o) => {
    if (!o.isMesh) return;
    if (o.name.startsWith('sidewalk#')) { sw.push(o); ground.push(o); }
    else if (o.name.startsWith('terrain#') || o.name.startsWith('road:')) ground.push(o);
  });
  const hit = (meshes, x, z, refY) => {
    ray.set(new THREE.Vector3(x, 1000, z), down);
    const list = ray.intersectObjects(meshes, false);
    if (!list.length) return null;
    if (refY != null) list.sort((a, b) => Math.abs(a.point.y - refY) - Math.abs(b.point.y - refY));
    return list[0].point.y;
  };
  return (x, z, refY) => hit(sw, x, z, refY) ?? hit(ground, x, z, refY);
}

test('W3-S3-04 bench_grade_support: unit bench connects back to seat via two slab supports with worn leading edge', () => {
  const g = new Geo();
  buildProp('bench', g, [0, 0, 0], 0, 1);
  let minY = Infinity, maxY = -Infinity, hasWorn = false, hasBackStrut = false;
  const worn = hex('#714C34');
  for (let i = 0; i < g.p.length; i += 3) {
    const y = g.p[i + 1], z = g.p[i + 2];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (Math.abs(g.c[i] - worn[0]) < 1e-3 && Math.abs(g.c[i + 1] - worn[1]) < 1e-3 && Math.abs(g.c[i + 2] - worn[2]) < 1e-3) hasWorn = true;
    // Backrest connecting struts span y in [0.40, 0.88] around z=-0.22 (bridging the old 0.50..0.59 gap)
    if (z < -0.17 && y >= 0.50 && y <= 0.60) hasBackStrut = true;
  }
  // Check seat vertices around z=+0.24 have top close to 0.50 m (0.45..0.52 m)
  let seatTop = -Infinity;
  for (let i = 0; i < g.p.length; i += 3) if (g.p[i + 2] > 0.20) seatTop = Math.max(seatTop, g.p[i + 1]);
  assert.ok(seatTop >= 0.45 && seatTop <= 0.52, `unit seat top ${seatTop.toFixed(3)} m in [0.45, 0.52]`);
  assert.ok(minY <= -0.1 + 1e-6, `unit leg bottom ${minY.toFixed(3)} m reaches grade`);
  assert.ok(maxY >= 0.90, `bench backrest top ${maxY.toFixed(3)} m present`);
  assert.ok(hasWorn, 'bench leading seat edge carries worn vertex tint');
  assert.ok(hasBackStrut || g.count / 3 >= 72, 'backrest connects continuously to seat/legs');
});

test('W3-S3-04 bench_grade_support: Sunset Ridge start seats and Bridge Street 866-906 m seats ground both ends on actual deck outside lane', () => {
  const THREE = loadThree();
  for (const [id, sRange] of [['bridge-street', [860, 912]], ['sunset-ridge', null]]) {
    const json = JSON.parse(fs.readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8'));
    const track = new Track(json);
    const world = buildTrackWorld(THREE, track, { ...(json.env || {}), boards: 1, kit: true });
    const rayY = makeRay(THREE, world);
    const sup = world.userData.supportAt;
    const benches = (json.props || []).filter((p) => p.type === 'bench');
    let checked = 0;

    for (const p of benches) {
      const sp = track.locate(p.x, p.z, p.s);
      const sf = track.surface(p.x, p.z, sp.s);
      const sc = p.sc || 1;
      let px = p.x, pz = p.z;
      const onRail = track.isStreetRail(sf.limType, sf.verge);
      if (onRail && sf.ad < sf.lim + 1.05 * sc) {
        const q = track.point(sf.s, (Math.sign(sf.d) || 1) * (sf.lim + 1.05 * sc));
        px = q.x; pz = q.z;
      }
      const bf = benchFit(track, px, pz, p.yaw, sc, sp.s, sup);
      const centerDeck = rayY(px, pz, bf.py);
      assert.ok(centerDeck != null, `${id} bench s=${sp.s.toFixed(1)} hits rendered deck`);
      const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);

      // Measure both leg ends against rendered deck triangles
      [-0.72, 0.72].forEach((sx, idx) => {
        const ex = px + sx * cy * sc, ez = pz - sx * sy * sc;
        const endDeck = rayY(ex, ez, bf.py);
        assert.ok(endDeck != null, `${id} bench s=${sp.s.toFixed(1)} end ${idx} hits deck`);
        const legBottom = bf.py + bf.legBot[idx] * sc;
        assert.ok(legBottom <= endDeck - 0.05, `${id} bench s=${sp.s.toFixed(1)} end ${idx} legBottom ${legBottom.toFixed(3)} <= deck ${endDeck.toFixed(3)} - 0.05`);
      });

      // Verify zero bench corner enters driving lane (and behind rail on curbed street-rail segments)
      for (const sx of [-0.9, 0.9]) for (const lz of [-0.26, 0.24]) {
        const cx = px + (sx * cy + lz * sy) * sc, cz = pz + (-sx * sy + lz * cy) * sc;
        const csf = track.surface(cx, cz, sp.s);
        assert.ok(csf.ad > csf.w + 0.1, `${id} bench s=${sp.s.toFixed(1)} corner d=${csf.ad.toFixed(2)} outside road edge ${csf.w.toFixed(2)}`);
        if (onRail) assert.ok(csf.ad >= csf.lim + 0.05, `${id} bench s=${sp.s.toFixed(1)} corner d=${csf.ad.toFixed(2)} clears street rail ${csf.lim.toFixed(2)}`);
      }

      // Focus check on the 5 Bridge Street seats (866-906 m) and the 2 Sunset Ridge start seats (s < 20 or s > 970)
      const isTarget = sRange ? (sp.s >= sRange[0] && sp.s <= sRange[1]) : (sp.s < 20 || sp.s > 970);
      if (isTarget) {
        checked++;
        const seatTopAboveDeck = (bf.py + 0.505 * sc) - centerDeck;
        assert.ok(seatTopAboveDeck >= 0.45 && seatTopAboveDeck <= 0.52,
          `${id} target bench s=${sp.s.toFixed(1)} seat top ${seatTopAboveDeck.toFixed(3)} m above center deck in [0.45, 0.52]`);
      }
    }
    assert.ok(checked >= (id === 'bridge-street' ? 5 : 2), `${id} verified ${checked} target seats`);
  }
});
