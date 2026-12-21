// W2-S3-01: continuous curbed-street parade rail, two-circle oriented legal center envelope,
// and edge-bounded kart-to-kart separation with settled-pose lane/zone/lap/ticket checks.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track, LIMIT, VERGE, STREET_RAIL_OFF, STREET_LAMP_MIN, STREET_CROWD_MIN, TUB_R, TUB_OFF, tubReach } from '../src/js/sim/track.js';
import { makeKart, stepKart, collideKarts } from '../src/js/sim/kart.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { repackStreetRails } from '../tools/track/bake.mjs';

function loadTrack(id) {
  return new Track(JSON.parse(fs.readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8')));
}

function twoCircleMaxOffset(track, k) {
  let maxD = 0;
  for (const sgn of [-1, 1]) {
    const cx = k.x + Math.sin(k.yaw) * TUB_OFF * sgn;
    const cz = k.z + Math.cos(k.yaw) * TUB_OFF * sgn;
    const sp = track.locate(cx, cz, k.s);
    maxD = Math.max(maxD, Math.abs(sp.d) + TUB_R);
  }
  return maxD;
}

describe('W2-S3-01 street rail envelope and post-contact settled lane checks', () => {
  it('row-rail-envelope: Bathhouse Row shared rail cross-section keeps tub footprint road-side of rail, lamps, and crowds', () => {
    const track = loadTrack('bathhouse-row');
    // 1. Every curbed LIMIT.WALL station matches the shared STREET_RAIL_OFF and keeps lamps/crowds behind it
    let railStations = 0;
    for (let i = 0; i < track.n; i++) {
      for (const side of [-1, 1]) {
        const lt = side > 0 ? track.a.tr[i] : track.a.tl[i];
        const vg = side > 0 ? track.a.vr[i] : track.a.vl[i];
        if (!track.isStreetRail(lt, vg)) continue;
        railStations++;
        const w = side > 0 ? track.a.wr[i] : track.a.wl[i];
        const lim = side > 0 ? track.a.limR[i] : track.a.limL[i];
        assert.ok(Math.abs(lim - (w + STREET_RAIL_OFF)) < 0.05,
          `station ${i} side ${side}: lim ${lim.toFixed(2)} should equal w+STREET_RAIL_OFF ${(w + STREET_RAIL_OFF).toFixed(2)}`);
      }
    }
    assert.ok(railStations > 100, `expected curbed rail stations on Bathhouse Row, got ${railStations}`);
    // Verify lamps and crowd props sit strictly behind the rail on curbed street spans
    for (const p of track.json.props || []) {
      if (p.type !== 'lamp' && p.type !== 'crowd') continue;
      const sf = track.surface(p.x, p.z, p.s);
      if (!track.isStreetRail(sf.limType, sf.verge)) continue;
      const minD = p.type === 'lamp' ? sf.w + STREET_LAMP_MIN : sf.w + STREET_CROWD_MIN;
      assert.ok(sf.ad >= minD - 0.05, `${p.type} at s=${sf.s.toFixed(1)} d=${sf.d.toFixed(2)} must be behind rail (>= ${minD.toFixed(2)})`);
    }
    // Hill Wheatley plaza must NOT be classified as a curbed street rail
    const plaza = loadTrack('hill-wheatley');
    for (let i = 0; i < plaza.n; i++) {
      assert.equal(plaza.isStreetRail(plaza.a.tl[i], plaza.a.vl[i]), false);
      assert.equal(plaza.isStreetRail(plaza.a.tr[i], plaza.a.vr[i]), false);
    }

    // 2. Lateral 9 m/s crossings at s=50 (d=-9 target) and s=36 (d=+9 target) — Engine Six Soak
    for (const [startS, dir] of [[50, -1], [36, 1]]) {
      const c = track.at(startS);
      const p0 = track.point(startS, 0);
      const k = makeKart(0, 'engine-six', 'soak', { x: p0.x, y: p0.y, z: p0.z, yaw: Math.atan2(c.tx, c.tz), s: startS });
      k.vf = 8;
      k.vl = dir * 9;
      let firstWallTick = -1;
      let maxOverRail = -Infinity;
      let phantomRoadCurb = false;
      for (let t = 0; t < 180; t++) {
        // maintain lateral drive toward the rail and across a >23 m span (occupied spans + board gaps)
        if (t < 90) k.vl = dir * Math.max(Math.abs(k.vl), 9);
        k.vf = Math.max(k.vf, 8);
        stepKart(k, { steer: 0, push: 1, brake: false, hop: false }, track, DT);
        const sf = track.surface(k.x, k.z, k.s);
        const legal = track.legalCenterLim(sf, k.yaw);
        const circleEdge = twoCircleMaxOffset(track, k);
        maxOverRail = Math.max(maxOverRail, circleEdge - sf.lim);
        assert.ok(sf.ad <= legal + 0.05, `s=${startS} dir=${dir} t=${t}: |d|=${sf.ad.toFixed(3)} exceeded legalCenterLim ${legal.toFixed(3)}`);
        assert.ok(circleEdge <= sf.lim + 0.08, `s=${startS} dir=${dir} t=${t}: two-circle edge ${circleEdge.toFixed(3)} crossed rail ${sf.lim.toFixed(3)}`);
        if (k.events.some((e) => e.type === 'wall') && firstWallTick < 0) {
          firstWallTick = t;
          // Wall contact must occur at the visible rail envelope, not on open road
          assert.ok(sf.ad >= legal - 0.15, `first wall hit at d=${sf.ad.toFixed(2)} far from legal rail ${legal.toFixed(2)}`);
        }
        if (sf.ad <= sf.w - 0.05 && sf.type !== 'road') phantomRoadCurb = true;
        // Never duplicate wall events within WALL_HOLD during a graze
        const wallEvents = k.events.filter((e) => e.type === 'wall').length;
        assert.ok(wallEvents <= 1, `duplicate wall events in single tick: ${wallEvents}`);
      }
      assert.ok(firstWallTick >= 0, `expected rail contact at s=${startS} dir=${dir}`);
      assert.equal(phantomRoadCurb, false, 'no phantom curb hit inside road width');
      assert.ok(maxOverRail <= 0.08, `max two-circle protrusion past rail ${maxOverRail.toFixed(3)} m`);
    }

    // 3. Oriented tub check: perpendicular tub has larger tubReach than aligned tub, shrinking legalCenterLim cleanly
    const sf36 = track.surface(track.point(36, 0).x, track.point(36, 0).z, 36);
    const alongYaw = Math.atan2(sf36.c.tx, sf36.c.tz);
    const perpYaw = alongYaw + Math.PI / 2;
    assert.ok(Math.abs(tubReach(alongYaw, sf36.c) - TUB_R) < 0.01);
    assert.ok(Math.abs(tubReach(perpYaw, sf36.c) - (TUB_R + TUB_OFF)) < 0.01);
    assert.ok(track.legalCenterLim(sf36, perpYaw) < track.legalCenterLim(sf36, alongYaw) - 0.6);
    assert.ok(track.legalCenterLim(sf36, perpYaw) >= sf36.w, 'full road width preserved even perpendicular to rail');

    // Verify repackStreetRails is idempotent on Bathhouse Row
    const copy = JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8'));
    assert.equal(repackStreetRails(copy).changed, false, 'bathhouse-row should already be cleanly repacked');
  });

  it('wf2-contact-at-fee-edge: pair separation respects rail, transfers residual inward, and settles s/d before ticket, refill, and lap checks', () => {
    const track = loadTrack('bathhouse-row');

    const setupTwo = (s, dA, dB, opts = {}) => {
      const race = makeRace(track, { laps: 3, classId: 'soak', player: 'engine-six', rivals: ['bubble-patrol'], count: 2, seed: 11, noItems: !!opts.noItems });
      race.phase = 'race'; race.time = 10;
      const c = track.at(s);
      const yaw = Math.atan2(c.tx, c.tz);
      const mk = (id, d) => {
        const p = track.point(s, d);
        const k = makeKart(id, 'engine-six', 'soak', { x: p.x, y: p.y, z: p.z, yaw, s }, { human: id === 0 });
        k.d = d; k.vf = opts.vf ?? 12; k.vl = 0; k.lap = opts.lap ?? 1; k.lapMax = opts.lap ?? 1;
        k.cpNext = opts.cpNext ?? 0; k.tickets = opts.tickets ?? 0;
        k.water.gal = opts.gal ?? k.stats.capGal;
        k._judge = null;
        return k;
      };
      race.karts = [mk(0, dA), mk(1, dB)];
      race.drivers = [null, null];
      return { race, a: race.karts[0], b: race.karts[1] };
    };

    // Case 1: Outer rail at s=36 — outer tub sits at legalCenterLim, inner tub 1.95 m inside shoves outward at 10 m/s
    {
      const sf36 = track.surface(track.point(36, 7).x, track.point(36, 7).z, 36);
      const yaw = Math.atan2(sf36.c.tx, sf36.c.tz);
      const legal = track.legalCenterLim(sf36, yaw);
      const { race, a, b } = setupTwo(36, legal - 1.95, legal, { vf: 10 });
      a.vl = 10; b.vl = 0;
      let totalWallEventsB = 0;
      for (let t = 0; t < 15; t++) {
        if (t < 3) a.vl = Math.max(a.vl, 10);
        stepRace(race, track, [{ steer: 0, push: 1, brake: false, hop: false }, { steer: 0, push: 1, brake: false, hop: false }], DT);
        for (const k of [a, b]) {
          const loc = track.locate(k.x, k.z, k.s);
          const sf = track.surface(k.x, k.z, k.s);
          const lim = track.legalCenterLim(sf, k.yaw);
          assert.ok(Math.abs(loc.d - k.d) < 1e-4, `settled k.d ${k.d} must equal projected locate().d ${loc.d}`);
          assert.ok(sf.ad <= lim + 0.03, `t=${t} kart ${k.id} crossed legal rail: |d|=${sf.ad.toFixed(3)} > ${lim.toFixed(3)}`);
          assert.ok(twoCircleMaxOffset(track, k) <= sf.lim + 0.08, `t=${t} kart ${k.id} two-circle crossed rail`);
        }
        totalWallEventsB += b.events.filter((e) => e.type === 'wall').length;
      }
      assert.ok(totalWallEventsB <= 1, `outer tub graze against rail must not duplicate wall event (got ${totalWallEventsB})`);
      // Residual separation must have moved inner tub inward rather than letting outer tub breach the rail
      assert.ok(a.d < legal - 1.85, `expected residual inward transfer on inner tub, got a.d=${a.d.toFixed(3)} vs legal=${legal.toFixed(3)}`);
    }

    // Case 2: Judge ticket edge at s=464.6 (d0=1.5), offsets 1.53 and 3.48, 3 tickets each
    // Outer tub shoves inner tub inward at -10 m/s -> inner tub settles at d < 1.5 and MUST PAY 0 tickets
    {
      const j = makeRace(track, { laps: 1, classId: 'soak', player: 'engine-six', count: 2, seed: 11 }).items.judges[0];
      assert.ok(j && Math.abs(j.s - 464.6) < 1 && Math.abs(j.d0 - 1.5) < 0.05, `unexpected judge booth: ${JSON.stringify(j)}`);
      const { race, a, b } = setupTwo(464.6, 1.53, 3.48, { vf: 10, tickets: 3 });
      a.vl = 0; b.vl = -10;
      stepRace(race, track, [{ steer: 0, push: 1, brake: false, hop: false }, { steer: 0, push: 1, brake: false, hop: false }], DT);
      const locA = track.locate(a.x, a.z, a.s);
      assert.ok(Math.abs(locA.d - a.d) < 1e-4, 'settled a.d matches physical projection');
      assert.ok(a.d < j.d0, `expected shoved inner tub to settle outside bribe lane (d=${a.d.toFixed(3)} < ${j.d0})`);
      assert.equal(a.tickets, 3, 'tub shoved out of bribe lane before judge check must NOT spend tickets');
      assert.equal(a.bribes || 0, 0);
      assert.equal(b.tickets, 0, 'outer tub inside bribe lane pays 3 tickets');
      assert.equal(b.bribes, 1);
    }

    // Case 3: Reverse contact at s=464.6 — inner tub at 1.47 shoved INTO >= 1.5 by partner at -0.48 (+10 m/s) -> pays 3 tickets ONCE (even with 6 tickets and lateral graze!)
    {
      const { race, a, b } = setupTwo(464.6, -0.48, 1.47, { vf: 10, tickets: 6 });
      a.vl = 10; b.vl = 0;
      stepRace(race, track, [{ steer: 0, push: 1, brake: false, hop: false }, { steer: 0, push: 1, brake: false, hop: false }], DT);
      assert.ok(b.d >= 1.5, `expected shoved tub to settle inside bribe lane (d=${b.d.toFixed(3)} >= 1.5)`);
      assert.equal(b.tickets, 3, 'qualifying shoved entry pays 3 tickets once');
      assert.equal(b.bribes, 1);
      // Now graze laterally out of d0 and back in while still inside the same booth s-span: MUST NOT double-charge!
      b.vl = -6;
      for (let t = 0; t < 4; t++) stepRace(race, track, [{ steer: 0, push: 1, brake: false, hop: false }, { steer: 0, push: 1, brake: false, hop: false }], DT);
      b.vl = 6;
      for (let t = 0; t < 6; t++) stepRace(race, track, [{ steer: 0, push: 1, brake: false, hop: false }, { steer: 0, push: 1, brake: false, hop: false }], DT);
      assert.equal(b.bribes, 1, 'lateral graze across d0 in same booth pass cannot duplicate ticket spend');
      assert.equal(b.tickets, 3);
    }

    // Case 4: Display Spring refill boundary (s=534, d0=-6, d1=-1.5) — outer shoves inner OUT of refill before applyZones -> zero refill water
    {
      const rf = track.zones.find((z) => z.type === 'refill' && z.s0 <= 534 && z.s1 >= 534);
      assert.ok(rf, 'expected Bathhouse Row Display Spring refill zone around s=534');
      // Place kart a just inside refill right edge (d1 - 0.03), kart b 1.95 m outside (d1 - 0.03 - 1.95) shoving a OUTWARD (+10 m/s) across d1
      const { race, a, b } = setupTwo(534, rf.d1 - 0.03, rf.d1 - 0.03 - 1.95, { vf: 8, gal: 20, noItems: true });
      b.vl = 10; a.vl = 0;
      stepRace(race, track, [{ steer: 0, push: 0, brake: false, hop: false }, { steer: 0, push: 0, brake: false, hop: false }], DT);
      assert.ok(a.d > rf.d1, `expected shoved tub to settle outside refill d1=${rf.d1}, got d=${a.d.toFixed(3)}`);
      assert.equal(a.water.refilled, 0, 'tub shoved out of refill before applyZones must gain 0 refill water');
      // Reverse: kart outside refill (d1 + 0.03) shoved INWARD (-10 m/s) -> gains refill water once
      const rev = setupTwo(534, rf.d1 + 0.03, rf.d1 + 0.03 + 1.95, { vf: 8, gal: 20, noItems: true });
      rev.b.vl = -10; rev.a.vl = 0;
      stepRace(rev.race, track, [{ steer: 0, push: 0, brake: false, hop: false }, { steer: 0, push: 0, brake: false, hop: false }], DT);
      assert.ok(rev.a.d <= rf.d1, `expected shoved tub to settle inside refill d1=${rf.d1}, got d=${rev.a.d.toFixed(3)}`);
      assert.ok(rev.a.water.refilled > 0 && rev.a.water.refilled < 0.25, `expected single-tick refill gain, got ${rev.a.water.refilled}`);
    }

    // Case 5: Lap boundary (s≈0) — rear tub pushes lead tub across s=0 in collideKarts -> counts lap ONCE with settled s matching lap
    {
      const L = track.length;
      const { race, a, b } = setupTwo(L - 0.05, 0, 0, { vf: 0, lap: 1, cpNext: track.cps.length, noItems: true });
      // Place rear tub b behind a along s by 1.95 m moving forward fast at 14 m/s
      const pB = track.point(L - 2.0, 0);
      b.x = pB.x; b.z = pB.z; b.s = track.wrapS(L - 2.0); b.vf = 14; a.vf = 0;
      stepRace(race, track, [{ steer: 0, push: 0, brake: false, hop: false }, { steer: 0, push: 1, brake: false, hop: false }], DT);
      const locA = track.locate(a.x, a.z, a.s);
      assert.ok(Math.abs(locA.s - a.s) < 1e-3, 'settled a.s matches physical projection at lap seam');
      assert.ok(a.s < 5, `expected shoved lead tub to settle across start line, got s=${a.s.toFixed(3)}`);
      assert.equal(a.lap, 2, 'settled crossing across s=0 counts lap 2');
      let lapEvents = race.events.filter((e) => e.type === 'lap' && e.kart === a.id).length;
      assert.equal(lapEvents, 1, 'exactly one lap event');
      // Reverse graze back across s=0 and forward again must NOT duplicate lap event
      a.vf = -12; b.vf = -12;
      for (let t = 0; t < 4; t++) {
        stepRace(race, track, [{ steer: 0, push: 0, brake: true, hop: false }, { steer: 0, push: 0, brake: true, hop: false }], DT);
        lapEvents += race.events.filter((e) => e.type === 'lap' && e.kart === a.id).length;
      }
      a.vf = 12; b.vf = 0;
      for (let t = 0; t < 4; t++) {
        stepRace(race, track, [{ steer: 0, push: 1, brake: false, hop: false }, { steer: 0, push: 0, brake: false, hop: false }], DT);
        lapEvents += race.events.filter((e) => e.type === 'lap' && e.kart === a.id).length;
      }
      assert.equal(lapEvents, 1, 'graze across lap seam cannot duplicate lap event');
    }

    // Case 6: No-contact control + deterministic full-pack 8-tub 3-lap replay parity
    {
      const ctrl = setupTwo(464.6, 1.53, -3.5, { vf: 10, tickets: 3 });
      stepRace(ctrl.race, track, [{ steer: 0, push: 1, brake: false, hop: false }, { steer: 0, push: 1, brake: false, hop: false }], DT);
      assert.equal(ctrl.a.tickets, 0, 'no-contact control at d=1.53 still pays 3 tickets normally');
      assert.equal(ctrl.a.bribes, 1);

      const runFullPack = () => {
        const r = makeRace(track, { laps: 3, classId: 'soak', player: null, count: 8, seed: 42 });
        let maxRailExceed = -Infinity;
        for (let t = 0; t < 60 * 210 && r.phase !== 'done'; t++) {
          stepRace(r, track, [], DT);
          if (t % 15 === 0) {
            for (const k of r.karts) {
              const sf = track.surface(k.x, k.z, k.s);
              if (track.isStreetRail(sf.limType, sf.verge)) {
                maxRailExceed = Math.max(maxRailExceed, sf.ad - track.legalCenterLim(sf, k.yaw));
              }
            }
          }
        }
        return { phase: r.phase, maxRailExceed, results: r.results.map((x) => ({ team: x.team, time: +x.time.toFixed(3), gal: x.gal, eligible: x.eligible })) };
      };
      const r1 = runFullPack(), r2 = runFullPack();
      assert.equal(r1.phase, 'done');
      assert.ok(r1.maxRailExceed <= 0.05, `full-pack 8-tub rail exceed ${r1.maxRailExceed.toFixed(3)} m`);
      assert.deepEqual(r1.results, r2.results, 'full-pack 8-tub replay must be deterministic');
      assert.equal(r1.results.filter((x) => x.eligible).length, 8, 'all 8 tubs finish cleanly');
    }
  });
});
