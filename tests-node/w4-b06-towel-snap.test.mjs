// W4-B06 (W6-P-N02 / snap-impulse-relative-heading):
// Independent verification that an accepted Towel Snap forms its 6 m/s separation impulse
// in world coordinates and projects it onto the target's (forward, right) basis (kart.js / track.js),
// pushing away for parallel, perpendicular, opposite, and oblique headings on both sides,
// keeping pre-existing travel separate, adding zero recoil/loss on protected targets,
// preserving near-radius/vertical bounds and single-pass projectile parry, and matching Water Fight arena hitMul.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { useItem, stepItems, TOWEL_TUB_R, TOWEL_OBJ_R2 } from '../src/js/sim/items.js';
import { stepKart } from '../src/js/sim/kart.js';

const ROW_DATA = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));
const PLAZA_DATA = JSON.parse(fs.readFileSync(new URL('../data/tracks/hill-wheatley.json', import.meta.url), 'utf8'));

// Exact basis from src/js/sim/track.js:6 & src/js/sim/kart.js:69-70,410-418
function worldVel(k) {
  const fx = Math.sin(k.yaw), fz = Math.cos(k.yaw);
  return { x: (fx * k.vf - fz * k.vl) + 0, z: (fz * k.vf + fx * k.vl) + 0 };
}

function makeRaceFixture(seed = 7) {
  const track = new Track(ROW_DATA);
  track.zones = [];
  const race = makeRace(track, { count: 2, laps: 1, classId: 'soak', player: 'engine-six', rivals: ['lather-linen'], seed });
  race.phase = 'race';
  race.time = 10;
  race.items.bubbles.length = 0;
  race.items.tickets.length = 0;
  race.items.judges.length = 0;
  race.items.live.length = 0;
  race.drivers = race.karts.map(() => null);
  return { track, race, k0: race.karts[race.player], k1: race.karts.find((k) => !k.human) };
}

function makeArenaFixture(seed = 7) {
  const track = new Track(PLAZA_DATA);
  track.zones = [];
  const race = makeBattle(track, { count: 2, classId: 'soak', human: 'engine-six', rivals: ['lather-linen'], seed });
  race.phase = 'race';
  race.time = 10;
  race.items.bubbles.length = 0;
  race.items.live.length = 0;
  race.drivers = race.karts.map(() => null);
  return { track, race, k0: race.karts[race.player], k1: race.karts.find((k) => !k.human) };
}

function resetKart(k, pose, opts = {}) {
  Object.assign(k, {
    x: pose.x, y: pose.y, z: pose.z, s: pose.s ?? 0, d: pose.d ?? 0, yaw: pose.yaw ?? 0,
    vf: opts.vf ?? 0, vl: opts.vl ?? 0, vy: 0, vyG: 0, yawRate: 0, air: false,
    state: opts.state ?? 'run', stateT: opts.stateT ?? 0,
    hitImmune: opts.hitImmune ?? 0, bubbleT: opts.bubbleT ?? 0, shield: opts.shield ?? 0,
    held: opts.held ?? null, heldN: opts.heldN ?? 0, dropped: null, out: !!opts.out, finished: false,
    events: [],
  });
  k.items = { towel: true, mat: true, soap: true, loofah: true };
  k.water.gal = opts.gal ?? 42;
  k.water.spillFx = 0;
}

describe('W4-B06 (W6-P-N02 / snap-impulse-relative-heading) world-space Towel Snap recoil', () => {
  it('stationary rival 2.5 m on either side is shoved strictly outward at 6.0 m/s for parallel, perpendicular, opposite, and oblique headings (with exact 2 gal loss)', () => {
    const attackerYaws = [0, 0.73, -1.9, Math.PI];
    const relHeadings = [
      ['parallel (0)', 0],
      ['perp (+pi/2)', Math.PI / 2],
      ['perp (-pi/2)', -Math.PI / 2],
      ['opposite (pi)', Math.PI],
      ['oblique (2.15)', 2.15],
    ];

    for (const kYaw of attackerYaws) {
      const kfx = Math.sin(kYaw), kfz = Math.cos(kYaw);
      const krx = -kfz, krz = kfx; // attacker right unit vector

      for (const side of [-1, 1]) {
        const ux = side * krx, uz = side * krz;
        for (const [label, yawOff] of relHeadings) {
          const { track, race, k0, k1 } = makeRaceFixture(7);
          resetKart(k0, { x: 0, y: 0, z: 0, yaw: kYaw }, { held: 'towel', heldN: 1, gal: 42 });
          resetKart(k1, { x: ux * 2.5, y: 0, z: uz * 2.5, yaw: kYaw + yawOff }, { gal: 42 });

          const v0 = worldVel(k1);
          assert.deepEqual(v0, { x: 0, z: 0 });
          const used = useItem(race, track, k0, false);
          assert.equal(used, true);
          assert.equal(k0.held, null, 'towel consumed');

          const v1 = worldVel(k1);
          const dvx = v1.x - v0.x, dvz = v1.z - v0.z;
          const outward = dvx * ux + dvz * uz;
          const cross = dvx * -uz + dvz * ux;
          const mag = Math.hypot(dvx, dvz);

          assert.ok(Math.abs(outward - 6) < 1e-9, `kYaw=${kYaw} side=${side} ${label}: outward=${outward} !== 6`);
          assert.ok(Math.abs(cross) < 1e-9, `kYaw=${kYaw} side=${side} ${label}: cross=${cross} !== 0`);
          assert.ok(Math.abs(mag - 6) < 1e-9, `kYaw=${kYaw} side=${side} ${label}: mag=${mag} !== 6`);
          assert.equal(k1.water.gal, 40, `kYaw=${kYaw} side=${side} ${label}: normal 2-gal loss`);
          assert.equal(k1.state, 'circle', `kYaw=${kYaw} side=${side} ${label}: enters fumble circle`);
          assert.equal(Object.values(k1.items).filter(Boolean).length, 3, 'drops one gear item');
          assert.equal(k0.events.filter((e) => e.type === 'scored' && e.by === 'towel' && e.on === k1.id).length, 1);

          // Aligned side hit retains pure lateral local velocity (vf === 0, vl === side * 6)
          if (yawOff === 0) {
            assert.ok(Math.abs(k1.vf) < 1e-9, `aligned side hit vf=${k1.vf} !== 0`);
            assert.ok(Math.abs(k1.vl - side * 6) < 1e-9, `aligned side hit vl=${k1.vl} !== ${side * 6}`);
          }
          // Opposite heading flips target local lateral sign so world shove still points outward
          if (yawOff === Math.PI) {
            assert.ok(Math.abs(k1.vf) < 1e-9, `opposite side hit vf=${k1.vf} !== 0`);
            assert.ok(Math.abs(k1.vl + side * 6) < 1e-9, `opposite side hit vl=${k1.vl} !== ${-side * 6}`);
          }
        }
      }
    }

    // Verify one physical stepKart tick moves the snapped rival outward on Bathhouse Row straight
    for (const side of [-1, 1]) {
      for (const yawOff of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
        const { track, race, k0, k1 } = makeRaceFixture(7);
        const s = 140, c = track.at(s), p0 = track.point(s, 0), p1 = track.point(s, side * 2.5);
        const yaw0 = Math.atan2(c.tx, c.tz);
        resetKart(k0, { x: p0.x, y: p0.y, z: p0.z, s, d: 0, yaw: yaw0 }, { held: 'towel', heldN: 1, gal: 42 });
        resetKart(k1, { x: p1.x, y: p1.y, z: p1.z, s, d: side * 2.5, yaw: yaw0 + yawOff }, { gal: 42 });
        const dist0 = Math.hypot(k1.x - k0.x, k1.z - k0.z);
        useItem(race, track, k0, false);
        stepKart(k1, { steer: 0, push: 0, brake: false, hop: false }, track, DT);
        const dist1 = Math.hypot(k1.x - k0.x, k1.z - k0.z);
        assert.ok(dist1 > dist0 + 0.05, `side=${side} yawOff=${yawOff}: rival displaced outward (${dist0.toFixed(3)} -> ${dist1.toFixed(3)})`);
      }
    }
  });

  it('keeps pre-existing travel separate on moving targets, handles diagonal/coincident offsets, and preserves near bounds', () => {
    // 1. Moving targets across both sides and all relative headings: v_after - v_before === 6 * u
    for (const side of [-1, 1]) {
      for (const yawOff of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
        const { track, race, k0, k1 } = makeRaceFixture(7);
        resetKart(k0, { x: 0, y: 0, z: 0, yaw: 0 }, { held: 'towel', heldN: 1, gal: 42 });
        // side=+1 is right=(-1, 0), side=-1 is left=(+1, 0) for yaw=0
        const ux = -side, uz = 0;
        resetKart(k1, { x: ux * 2.5, y: 0, z: uz * 2.5, yaw: yawOff }, { vf: 11.4, vl: -2.3, gal: 36 });
        const v0 = worldVel(k1);
        useItem(race, track, k0, false);
        const v1 = worldVel(k1);
        assert.ok(Math.abs((v1.x - v0.x) - ux * 6) < 1e-9, `moving target dvx matches 6*ux (side=${side}, yawOff=${yawOff})`);
        assert.ok(Math.abs((v1.z - v0.z) - uz * 6) < 1e-9, `moving target dvz matches 6*uz (side=${side}, yawOff=${yawOff})`);
        assert.equal(k1.water.gal, 34, 'moving target loses 2 gal');
        assert.equal(k1.state, 'circle');
      }
    }

    // 2. Diagonal offset (1.5, 2.0) -> dist 2.5 m, unit (0.6, 0.8), impulse (3.6, 4.8)
    {
      const { track, race, k0, k1 } = makeRaceFixture(7);
      resetKart(k0, { x: 0, y: 0, z: 0, yaw: 0.4 }, { held: 'towel', heldN: 1, gal: 42 });
      resetKart(k1, { x: 1.5, y: 0, z: 2.0, yaw: -1.3 }, { vf: 5, vl: 1, gal: 30 });
      const v0 = worldVel(k1);
      useItem(race, track, k0, false);
      const v1 = worldVel(k1);
      assert.ok(Math.abs((v1.x - v0.x) - 3.6) < 1e-9, 'diagonal dvx === 3.6');
      assert.ok(Math.abs((v1.z - v0.z) - 4.8) < 1e-9, 'diagonal dvz === 4.8');
    }

    // 3. Coincident overlap fallback (l === 0): finite 6 m/s along attacker right (-fz, fx), no NaN
    for (const yawOff of [0, Math.PI]) {
      const { track, race, k0, k1 } = makeRaceFixture(7);
      resetKart(k0, { x: 4, y: 0, z: -2, yaw: 0.6 }, { held: 'towel', heldN: 1, gal: 42 });
      resetKart(k1, { x: 4, y: 0, z: -2, yaw: 0.6 + yawOff }, { gal: 30 });
      useItem(race, track, k0, false);
      const v1 = worldVel(k1);
      assert.ok(Number.isFinite(v1.x) && Number.isFinite(v1.z), 'coincident fallback finite');
      assert.ok(Math.abs(v1.x - (-Math.cos(0.6) * 6)) < 1e-9);
      assert.ok(Math.abs(v1.z - (Math.sin(0.6) * 6)) < 1e-9);
    }

    // 4. Existing near(k, o, TOWEL_TUB_R=3.6) radial & vertical bounds
    const probeBound = (dist, dy) => {
      const { track, race, k0, k1 } = makeRaceFixture(7);
      resetKart(k0, { x: 0, y: 0, z: 0, yaw: 0 }, { held: 'towel', heldN: 1, gal: 42 });
      resetKart(k1, { x: -dist, y: dy, z: 0, yaw: Math.PI }, { gal: 42 });
      useItem(race, track, k0, false);
      return { gal: k1.water.gal, state: k1.state, speed: Math.hypot(worldVel(k1).x, worldVel(k1).z) };
    };
    assert.equal(TOWEL_TUB_R, 3.6);
    assert.equal(TOWEL_OBJ_R2, 20);
    assert.deepEqual(probeBound(3.59, 0), { gal: 40, state: 'circle', speed: 6 });
    assert.deepEqual(probeBound(3.61, 0), { gal: 42, state: 'run', speed: 0 });
    assert.deepEqual(probeBound(2.5, 2.49), { gal: 40, state: 'circle', speed: 6 });
    assert.deepEqual(probeBound(2.5, 2.51), { gal: 42, state: 'run', speed: 0 });
  });

  it('protected controls add zero recoil or water loss (stationary & moving), incoming projectile is parried once, and Water Fight arena matches hitMul 1.6', () => {
    const protectedCases = [
      ['loofah', { shield: 2, held: 'loofah', heldN: 2 }],
      ['bubble', { bubbleT: 2.0 }],
      ['hitImmune', { hitImmune: 0.8 }],
      ['circle', { state: 'circle', stateT: 1.0 }],
      ['rescue', { state: 'rescue', stateT: 1.0 }],
      ['retired', { out: true }],
    ];

    for (const [label, opts] of protectedCases) {
      for (const moving of [false, true]) {
        const { track, race, k0, k1 } = makeRaceFixture(7);
        resetKart(k0, { x: 0, y: 0, z: 0, yaw: 0 }, { held: 'towel', heldN: 1, gal: 42 });
        resetKart(k1, { x: -2.5, y: 0, z: 0, yaw: Math.PI }, {
          vf: moving ? 8.5 : 0, vl: moving ? 1.2 : 0, gal: 30, ...opts,
        });
        const v0 = worldVel(k1);
        useItem(race, track, k0, false);
        const v1 = worldVel(k1);
        assert.deepEqual(v1, v0, `${label} moving=${moving}: zero recoil`);
        assert.equal(k1.water.gal, 30, `${label} moving=${moving}: zero water loss`);
        assert.equal(k0.events.filter((e) => e.type === 'scored').length, 0, `${label} moving=${moving}: zero scored credit`);
        if (label === 'loofah') {
          assert.equal(k1.shield, 1, 'loofah spends 1 layer');
          assert.equal(k1.heldN, 1, 'loofah heldN synced');
          assert.equal(k1.state, 'run', 'loofah stays running');
          assert.deepEqual(k1.events.map((e) => e.type), ['blocked']);
        }
      }
    }

    // Simultaneous opposing-heading rival + nearby incoming projectile in stepItems -> rival pushed outward AND projectile parried once before moving
    for (const protectRival of [false, true]) {
      const { track, race, k0, k1 } = makeRaceFixture(7);
      const s = 140, c = track.at(s), p0 = track.point(s, 0), p1 = track.point(s, 2.5);
      const yaw0 = Math.atan2(c.tx, c.tz), fx = Math.sin(yaw0), fz = Math.cos(yaw0);
      resetKart(k0, { x: p0.x, y: p0.y, z: p0.z, s, d: 0, yaw: yaw0 }, { held: 'towel', heldN: 1, gal: 42 });
      resetKart(k1, { x: p1.x, y: p1.y, z: p1.z, s, d: 2.5, yaw: yaw0 + Math.PI }, {
        gal: 32, ...(protectRival ? { shield: 2, held: 'loofah', heldN: 2 } : {}),
      });
      // Incoming soap 1.9 m behind at 28 m/s — would hit k0 on this tick without parry
      const soap = { id: 901, type: 'soap', owner: k1.id, x: p0.x - fx * 1.9, z: p0.z - fz * 1.9, y: p0.y + 0.25, vx: fx * 28, vz: fz * 28, s: track.wrapS(s - 1.9), bounces: 0, t: 0.8, ttl: 5 };
      race.items.live.push(soap);

      const inputs = [];
      inputs[k0.id] = { item: true };
      inputs[k1.id] = { item: false };
      stepItems(race, track, inputs, DT);

      assert.equal(soap.dead, true, `protect=${protectRival}: incoming soap parried`);
      assert.equal(race.items.live.length, 0, `protect=${protectRival}: parried soap pruned`);
      assert.equal(k0.state, 'run', `protect=${protectRival}: user spared from incoming soap`);
      assert.equal(k0.water.gal, 42, `protect=${protectRival}: user loses 0 gal`);
      const parries = k0.events.filter((e) => e.type === 'parry');
      assert.equal(parries.length, 1, `protect=${protectRival}: exactly one parry event`);
      assert.equal(parries[0].count, 1);

      const v1 = worldVel(k1);
      const ux = (p1.x - p0.x) / 2.5, uz = (p1.z - p0.z) / 2.5;
      if (protectRival) {
        assert.deepEqual(v1, { x: 0, z: 0 }, 'protected rival takes zero recoil while shot is still parried');
        assert.equal(k1.water.gal, 32);
        assert.equal(k1.shield, 1);
      } else {
        assert.ok(Math.abs((v1.x * ux + v1.z * uz) - 6) < 1e-9, 'unprotected opposing rival pushed outward +6 m/s');
        assert.equal(k1.water.gal, 30, 'unprotected rival loses 2 gal');
        assert.equal(k1.state, 'circle');
      }
    }

    // Water Fight arena (Hill Wheatley Plaza, hitMul = 1.6): paid opposite-heading hit loses 3.2 gal and pushes +6 m/s outward; protected loses 0
    {
      const { track, race, k0, k1 } = makeArenaFixture(7);
      const s = 30, c = track.at(s), p0 = track.point(s, 0), p1 = track.point(s, -2.5);
      const yaw0 = Math.atan2(c.tx, c.tz);
      const ux = (p1.x - p0.x) / Math.hypot(p1.x - p0.x, p1.z - p0.z);
      const uz = (p1.z - p0.z) / Math.hypot(p1.x - p0.x, p1.z - p0.z);
      resetKart(k0, { x: p0.x, y: p0.y, z: p0.z, s, d: 0, yaw: yaw0 }, { held: 'towel', heldN: 1, gal: 35 });
      resetKart(k1, { x: p1.x, y: p1.y, z: p1.z, s, d: -2.5, yaw: yaw0 + Math.PI }, { gal: 35 });
      useItem(race, track, k0, false);
      const v1 = worldVel(k1);
      assert.ok(Math.abs((v1.x * ux + v1.z * uz) - 6) < 1e-9, 'arena opposite-heading rival pushed outward +6 m/s');
      assert.ok(Math.abs(k1.water.gal - (35 - 3.2)) < 1e-9, `arena Towel Snap loses 2*1.6=3.2 gal (got ${k1.water.gal})`);
      assert.equal(k1.state, 'circle');

      // Step race 1 tick with idle inputs -> rival stays alive and moves outward
      const distBefore = Math.hypot(k1.x - k0.x, k1.z - k0.z);
      const idle = { steer: 0, push: 0, brake: false, hop: false, item: false };
      stepRace(race, track, [idle, idle], DT);
      const distAfter = Math.hypot(k1.x - k0.x, k1.z - k0.z);
      assert.ok(distAfter > distBefore + 0.05, `arena rival moves outward (${distBefore.toFixed(3)} -> ${distAfter.toFixed(3)})`);
    }
  });
});
