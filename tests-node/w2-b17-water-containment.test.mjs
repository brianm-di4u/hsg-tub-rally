// W2-B17 (W3-P-N02 / W6-S4-05): Exhaustive geometric water containment inside packed (LOD 1/2/3)
// and fallback (buildKartGeo) tub bowls, fallback floor cap verification, 125-tick Row launch containment,
// and exact Water Fight raw 0.20/0.21 gal survival/OUT boundary parity.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { retired } from '../src/js/sim/kart.js';

function setupEnv() {
  const ctx2d = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
  globalThis.window = globalThis;
  globalThis.Image = class { set src(_) {} decode() { return Promise.resolve(); } };
  globalThis.document = { createElement: () => ({ width: 64, height: 64, getContext: () => ctx2d }) };
  if (!globalThis.THREE) vm.runInThisContext(fs.readFileSync(new URL('../vendor/three-r186.min.js', import.meta.url), 'utf8'));
  if (!globalThis.TR_CREW) vm.runInThisContext(fs.readFileSync(new URL('../assets/crew.js', import.meta.url), 'utf8'));
  if (!globalThis.TR_CREW_ATLAS) vm.runInThisContext(fs.readFileSync(new URL('../assets/crew-prints.js', import.meta.url), 'utf8'));
  return globalThis.THREE;
}

const THREE = setupEnv();
const { initMaterials } = await import('../src/js/gfx/n64mat.js');
initMaterials();
const { loadCrew, buildCrewGeo } = await import('../src/js/gfx/crew3d.js');
await loadCrew(THREE);
const { buildKartGeo, solveWaterPose, CREW_DETAIL } = await import('../src/js/gfx/karts3d.js');

const PACK_BOWL = { floor: 0.525, minY: 0.548, fullY: 0.905, rim: 0.985, rx0: 0.23, rx1: 0.376, rz0: 0.65, rz1: 0.805, rxW: 0.388, rzW: 0.828 };
const LEG_BOWL = { floor: 0.562, minY: 0.582, fullY: 0.905, rim: 0.975, rx0: 0.268, rx1: 0.336, rz0: 0.622, rz1: 0.728, rxW: 0.3528, rzW: 0.7568, linear: true };

const TUB_C = 0.44;
const dInPack = (z) => 0.398 - 0.1 * Math.pow(Math.max(0, 0.985 - z) / 0.465, 2.0);
const dOutPack = (z) => 0.415 - 0.1 * Math.pow(Math.max(0, 0.985 - z) / 0.535, 2.2);
const rInFallback = (y) => {
  if (y <= 0.92) { const t = Math.max(0, Math.min(1, (y - 0.56) / 0.36)); return [0.2772 + (0.336 - 0.2772) * t, 0.6364 + (0.7224 - 0.6364) * t]; }
  const t = Math.max(0, Math.min(1, (y - 0.92) / 0.06));
  return [0.336 + (0.3528 - 0.336) * t, 0.7224 + (0.7568 - 0.7224) * t];
};

describe('W2-B17 (W3-P-N02 / W6-S4-05) bowl-fit water containment across packed & fallback tubs', () => {
  it('keeps packed LOD 1/2/3 water strictly inside floor, rim, and inner bowl walls across 0.21..42 gal and extreme two-axis slosh', () => {
    const eul = new THREE.Euler(), q = new THREE.Quaternion(), v = new THREE.Vector3();
    for (const lod of [1, 2, 3]) {
      const built = buildCrewGeo(THREE, 'engine-six', lod);
      const wp = built.water.attributes.position.array;
      for (const gal of [0.21, 0.50, 0.84, 0.85, 1.0, 5, 10, 21, 35, 41.22, 42]) {
        for (const tf of [-0.4, -0.2, 0, 0.2, 0.4]) for (const tr of [-0.4, -0.2, 0, 0.2, 0.4]) {
          const wpPose = solveWaterPose(PACK_BOWL, { gal, cap: 42, tf, tr }, [tf * 0.3, 0, tr * 0.3, 0], false, false, 0.02);
          assert.equal(wpPose.live, true);
          assert.ok(wpPose.minY >= PACK_BOWL.floor - 1e-4 && wpPose.maxY <= PACK_BOWL.rim + 1e-4);
          eul.set(wpPose.rx, 0, wpPose.rz, 'YXZ');
          q.setFromEuler(eul);
          for (let i = 0; i < wp.length; i += 3) {
            v.set(wp[i] * wpPose.sx, wp[i + 1], wp[i + 2] * wpPose.sz).applyQuaternion(q);
            const wx = v.x, wy = v.y + wpPose.y, wz = v.z;
            assert.ok(wy >= PACK_BOWL.floor - 0.004 && wy <= PACK_BOWL.rim + 0.004, `LOD ${lod} gal=${gal}: wy=${wy.toFixed(4)} in [${PACK_BOWL.floor}, ${PACK_BOWL.rim}]`);
            const dd = Math.abs(wz) <= TUB_C ? Math.abs(wx) : Math.hypot(wx, Math.abs(wz) - TUB_C);
            assert.ok(dd <= dInPack(wy) + 0.004, `LOD ${lod} gal=${gal}: dd=${dd.toFixed(4)} <= d_in(${wy.toFixed(3)})=${dInPack(wy).toFixed(4)}`);
            assert.ok(dd < dOutPack(wy) - 0.02, `LOD ${lod} gal=${gal}: strictly inside outer wall`);
          }
        }
      }
    }
  });

  it('keeps fallback buildKartGeo water strictly inside inner walls and includes a solid enamel floor cap at y=0.56', () => {
    const fb = buildKartGeo(THREE, 'engine-six', CREW_DETAIL.medium);
    // Verify fallback inner floor cap triangles exist at y = 0.56 with +Y CCW front-facing winding
    const pos = fb.geo.attributes.position.array, nor = fb.geo.attributes.normal.array, part = fb.geo.attributes.aPart.array;
    let floorCapTris = 0;
    for (let i = 0; i < part.length; i += 3) {
      if (part[i] === 0 && Math.abs(pos[i * 3]) < 1e-4 && Math.abs(pos[i * 3 + 1] - 0.56) < 1e-4 && Math.abs(pos[i * 3 + 2]) < 1e-4 && nor[i * 3 + 1] > 0.99) {
        const ax = pos[(i + 1) * 3] - pos[i * 3], az = pos[(i + 1) * 3 + 2] - pos[i * 3 + 2];
        const bx = pos[(i + 2) * 3] - pos[i * 3], bz = pos[(i + 2) * 3 + 2] - pos[i * 3 + 2];
        const crossY = az * bx - ax * bz;
        assert.ok(crossY > 0, `floor cap tri ${i / 3} has +Y front-facing winding (crossY=${crossY.toFixed(5)})`);
        floorCapTris++;
      }
    }
    assert.ok(floorCapTris >= 12, `fallback tub has solid +Y front-facing enamel floor cap (${floorCapTris} tris)`);

    // Verify every fallback water vertex stays strictly inside inner bowl wall across all fills & tilts
    const fwp = fb.water.attributes.position.array;
    const eul = new THREE.Euler(), q = new THREE.Quaternion(), v = new THREE.Vector3();
    let maxNorm = 0;
    for (const gal of [0.21, 0.50, 0.84, 0.85, 1.0, 5, 10, 21, 35, 42]) {
      for (const tf of [-0.4, -0.2, 0, 0.2, 0.4]) for (const tr of [-0.4, -0.2, 0, 0.2, 0.4]) {
        const wpPose = solveWaterPose(LEG_BOWL, { gal, cap: 42, tf, tr }, [tf * 0.3, 0, tr * 0.3, 0], false, false, 0.02);
        assert.equal(wpPose.live, true);
        eul.set(wpPose.rx, 0, wpPose.rz, 'YXZ');
        q.setFromEuler(eul);
        for (let i = 0; i < fwp.length; i += 3) {
          v.set(fwp[i] * wpPose.sx, fwp[i + 1], fwp[i + 2] * wpPose.sz).applyQuaternion(q);
          const wy = v.y + wpPose.y;
          assert.ok(wy >= LEG_BOWL.floor - 0.004 && wy <= LEG_BOWL.rim + 0.004, `fallback gal=${gal}: wy=${wy.toFixed(4)} inside floor..rim`);
          const [rxI, rzI] = rInFallback(wy);
          const norm = Math.hypot(v.x / rxI, v.z / rzI);
          if (norm > maxNorm) maxNorm = norm;
          assert.ok(norm <= 1.005, `fallback gal=${gal} tf=${tf} tr=${tr}: ellipse norm=${norm.toFixed(4)} <= 1.005 at wy=${wy.toFixed(4)}`);
        }
      }
    }
    assert.ok(maxNorm <= 1.005, `worst fallback inner wall norm ${maxNorm.toFixed(4)} <= 1.005`);
  });

  it('Bathhouse Row 125-tick launch + braking + left/right turns never cross the 1.044 m rim while keeping both tilt signs visible', () => {
    const rowJson = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));
    const track = new Track(rowJson);
    const race = makeRace(track, { laps: 1, classId: 'soak', player: 'engine-six', seed: 42, count: 8 });
    race.time = -DT;
    stepRace(race, track, race.karts.map(() => ({ push: 0, steer: 0 })), DT);
    const k = race.karts[race.player];
    let sl = [0, 0, 0, 0], vPrev = k.vf, acc = 0;
    let maxY = 0, minY = 99, minRx = 9, maxRx = -9, minRz = 9, maxRz = -9;

    const runTicks = (n, inp) => {
      for (let t = 0; t < n; t++) {
        stepRace(race, track, race.karts.map((_, i) => (i === race.player ? inp : {})), DT);
        const a = (k.vf - vPrev) / DT; vPrev = k.vf;
        acc += (Math.max(-40, Math.min(40, a)) - acc) * Math.min(1, DT * 5);
        const tX = Math.max(-0.3, Math.min(0.3, acc * 0.03)), tZ = Math.max(-0.3, Math.min(0.3, -k.yawRate * Math.abs(k.vf) * 0.03));
        sl[1] += ((tX - sl[0]) * 70 - sl[1] * 4.5) * DT; sl[0] += sl[1] * DT;
        sl[3] += ((tZ - sl[2]) * 70 - sl[3] * 4.5) * DT; sl[2] += sl[3] * DT;
        for (const bowl of [PACK_BOWL, LEG_BOWL]) {
          const p = solveWaterPose(bowl, k.water, sl, false, false, 0);
          maxY = Math.max(maxY, p.maxY); minY = Math.min(minY, p.minY);
          minRx = Math.min(minRx, p.rx); maxRx = Math.max(maxRx, p.rx);
          minRz = Math.min(minRz, p.rz); maxRz = Math.max(maxRz, p.rz);
        }
      }
    };
    runTicks(125, { push: 1, steer: 0 });
    runTicks(25, { push: 0, brake: true, steer: 0 });
    runTicks(35, { push: 1, steer: -1 });
    runTicks(35, { push: 1, steer: 1 });

    assert.ok(maxY <= PACK_BOWL.rim + 1e-4 && maxY < 1.044, `max water height ${maxY.toFixed(4)} stays well below 1.044 m rim`);
    assert.ok(minY >= PACK_BOWL.floor - 1e-4, `min water height ${minY.toFixed(4)} stays above floor`);
    assert.ok(minRx < -0.04 && maxRx > 0.04, `both pitch slosh signs visible (${minRx.toFixed(3)} .. ${maxRx.toFixed(3)})`);
    assert.ok(minRz < -0.04 && maxRz > 0.04, `both roll slosh signs visible (${minRz.toFixed(3)} .. ${maxRz.toFixed(3)})`);
  });

  it('Water Fight survival/OUT follows raw 0.20 gal threshold cleanly with visible water through 0.21 gal and dry at 0.20/0', () => {
    const plazaJson = JSON.parse(fs.readFileSync(new URL('../data/tracks/hill-wheatley.json', import.meta.url), 'utf8'));
    const track = new Track(plazaJson);
    const battle = makeBattle(track, { human: 'engine-six', classId: 'soak', seed: 42, count: 8 });
    battle.time = -DT;
    stepRace(battle, track, battle.karts.map(() => ({ push: 0, steer: 0 })), DT);
    const me = battle.karts[battle.player];

    for (const gal of [1.0, 0.85, 0.84, 0.50, 0.21]) {
      me.water.gal = gal; me.out = false;
      assert.equal(retired(me), false, `${gal} gal is alive in Water Fight`);
      for (const bowl of [PACK_BOWL, LEG_BOWL]) {
        const p = solveWaterPose(bowl, me.water, [0, 0, 0, 0], true, false, 0);
        assert.equal(p.live, true, `${gal} gal renders visible water`);
        assert.ok(p.y > bowl.floor && p.maxY <= bowl.rim, `${gal} gal stays inside bowl`);
      }
    }
    for (const gal of [0.20, 0]) {
      me.water.gal = gal; me.out = false;
      assert.equal(retired(me), true, `${gal} gal triggers Water Fight retired()`);
      for (const bowl of [PACK_BOWL, LEG_BOWL]) {
        const p = solveWaterPose(bowl, me.water, [0, 0, 0, 0], true, false, 0);
        assert.equal(p.live, false, `${gal} gal hides water in Water Fight`);
      }
    }
    // Step one tick at 0.20 gal -> battle resolves elimination cleanly
    me.water.gal = 0.20; me.out = false;
    stepRace(battle, track, battle.karts.map(() => ({ push: 1, steer: 0 })), DT);
    assert.equal(me.out, true, 'stepBattle eliminates 0.20 gal tub on first tick');
  });
});
