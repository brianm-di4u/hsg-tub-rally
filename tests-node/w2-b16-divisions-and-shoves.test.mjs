// W2-B16 (W1-S5-01): Node unit tests verifying Team Select common-class full-tub bar ordering,
// class invariance, unclipped ranges across all 12 teams x 4 classes, flat-straight launch/top/handling
// monotonicity, running-light thrust gain, conditional shove resistance (light Traditional loses to full Stock),
// 0.95 m contact radius, and preserved team perks & unlocks.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TEAMS, DIVISIONS, CLASSES, GAL_KG, kartStats, loadedFactors, teamCardBars } from '../src/js/data/teams.js';
import { makeKart, stepKart, collideKarts } from '../src/js/sim/kart.js';
import { DT } from '../src/js/sim/race.js';

// Minimal flat straight road stub so launch, steady speed, steering, and shoves run without hills or curves.
function flatTrack() {
  return {
    length: 5000,
    closed: true,
    grade: [0],
    surface(x, z) {
      return {
        s: ((z % 5000) + 5000) % 5000,
        d: x, ad: Math.abs(x), w: 12, lim: 16, limType: 1,
        h: 0, slope: 0, bank: 0, type: 'road',
        c: { i: 0, tx: 0, tz: 1, x: 0, z, y: 0, wl: 12, wr: 12, limL: 16, limR: 16 },
      };
    },
    point(s, d) { return { x: d, y: 0, z: s }; },
    at(s) { return { i: 0, x: 0, y: 0, z: s, tx: 0, tz: 1, wl: 12, wr: 12, limL: 16, limR: 16 }; },
    locate(x, z) { return { s: ((z % 5000) + 5000) % 5000, d: x }; },
    legalCenterLim() { return 15; },
    zonesAt() { return []; },
    wrapS(s) { return ((s % 5000) + 5000) % 5000; },
  };
}

function runStraight(teamId, classId, ticks, galOverride = null, steer = 0) {
  const tr = flatTrack();
  const k = makeKart(0, teamId, classId, { x: 0, y: 0, z: 0, yaw: 0, s: 0, d: 0 });
  if (galOverride != null) k.water.gal = galOverride;
  for (let i = 0; i < ticks; i++) {
    stepKart(k, { push: 1, steer, brake: false, hop: false, item: false }, tr, DT, {});
  }
  return k;
}

describe('W2-B16 (W1-S5-01) Team Select division order, conditional shove physics & class invariance', () => {
  it('Traditional blurb qualifies shove resistance on loaded mass and never promises unconditional shove wins', () => {
    assert.doesNotMatch(DIVISIONS.traditional.blurb, /wins every shove/i);
    assert.match(DIVISIONS.traditional.blurb, /resists shoves when loaded/i);
    assert.ok(DIVISIONS.traditional.top > DIVISIONS.stock.top && DIVISIONS.stock.top > DIVISIONS.modified.top,
      'base division top speeds follow Traditional > Stock > Modified');
  });

  it('teamCardBars matches loaded launch, settled top speed, and equal-speed steering across all 12 teams x 4 classes without endpoint clipping', () => {
    const classIds = Object.keys(CLASSES);
    const refBars = Object.fromEntries(TEAMS.map((t) => [t.id, teamCardBars(t.id, 'soak')]));

    for (const cid of classIds) {
      // 1. Class invariance & unclipped range [12..98] across all 12 teams
      for (const t of TEAMS) {
        const b = teamCardBars(t.id, cid);
        assert.equal(b.top, refBars[t.id].top, `${t.id} ${cid}: Top speed bar is class-invariant`);
        assert.equal(b.push, refBars[t.id].push, `${t.id} ${cid}: Push bar is class-invariant`);
        assert.equal(b.handling, refBars[t.id].handling, `${t.id} ${cid}: Handling bar is class-invariant`);
        assert.equal(b.water, refBars[t.id].water, `${t.id} ${cid}: Water bar is class-invariant`);
        for (const k of ['top', 'push', 'handling', 'water']) {
          assert.ok(b[k] >= 12 && b[k] <= 98, `${t.id} ${cid} ${k}=${b[k]} stays strictly unclipped inside [12..98]`);
        }
      }

      // 2. Baseline division ordering: Engine Six (Trad), Steam Rangers (Stock), Trail Shredders (Mod)
      const e6 = teamCardBars('engine-six', cid);
      const sr = teamCardBars('steam-rangers', cid);
      const ts = teamCardBars('trail-shredders', cid);
      assert.ok(e6.top > sr.top && sr.top > ts.top, `${cid}: Top bar order Trad(${e6.top}) > Stock(${sr.top}) > Mod(${ts.top})`);
      assert.ok(ts.push > sr.push && sr.push > e6.push, `${cid}: Push bar order Mod(${ts.push}) > Stock(${sr.push}) > Trad(${e6.push})`);
      assert.ok(ts.handling > sr.handling && sr.handling > e6.handling, `${cid}: Handling bar order Mod(${ts.handling}) > Stock(${sr.handling}) > Trad(${e6.handling})`);
      assert.ok(e6.water > sr.water && sr.water > ts.water, `${cid}: Water bar order Trad(${e6.water}) > Stock(${sr.water}) > Mod(${ts.water})`);

      // 3. Deterministic physics check: 1-tick launch, 90-tick launch, settled top speed, equal-speed steering
      const kE6_1 = runStraight('engine-six', cid, 1);
      const kSR_1 = runStraight('steam-rangers', cid, 1);
      const kTS_1 = runStraight('trail-shredders', cid, 1);
      assert.ok(kTS_1.vf > kSR_1.vf && kSR_1.vf > kE6_1.vf,
        `${cid}: 1-tick launch Mod(${kTS_1.vf.toFixed(4)}) > Stock(${kSR_1.vf.toFixed(4)}) > Trad(${kE6_1.vf.toFixed(4)})`);

      const kE6_90 = runStraight('engine-six', cid, 90);
      const kSR_90 = runStraight('steam-rangers', cid, 90);
      const kTS_90 = runStraight('trail-shredders', cid, 90);
      assert.ok(kTS_90.vf > kSR_90.vf && kSR_90.vf > kE6_90.vf,
        `${cid}: 90-tick launch Mod(${kTS_90.vf.toFixed(3)}) > Stock(${kSR_90.vf.toFixed(3)}) > Trad(${kE6_90.vf.toFixed(3)})`);

      const kE6_top = runStraight('engine-six', cid, 600);
      const kSR_top = runStraight('steam-rangers', cid, 600);
      const kTS_top = runStraight('trail-shredders', cid, 600);
      assert.ok(kE6_top.vf > kSR_top.vf && kSR_top.vf > kTS_top.vf,
        `${cid}: settled top speed Trad(${kE6_top.vf.toFixed(3)}) > Stock(${kSR_top.vf.toFixed(3)}) > Mod(${kTS_top.vf.toFixed(3)})`);

      // Equal-speed steering turn rate
      const yawRateAt12 = (tid) => {
        const tr = flatTrack();
        const k = makeKart(0, tid, cid, { x: 0, y: 0, z: 0, yaw: 0, s: 0, d: 0 });
        k.vf = 12;
        stepKart(k, { push: 1, steer: 1, brake: false, hop: false, item: false }, tr, DT, {});
        return Math.abs(k.yawRate);
      };
      const yTS = yawRateAt12('trail-shredders'), ySR = yawRateAt12('steam-rangers'), yE6 = yawRateAt12('engine-six');
      assert.ok(yTS > ySR && ySR > yE6, `${cid}: equal-speed turn rate Mod(${yTS.toFixed(4)}) > Stock(${ySR.toFixed(4)}) > Trad(${yE6.toFixed(4)})`);
    }

    // 4. Full 12-team monotonic bar vs physics check on Soak (launch1 & class-relative speed cap st.vTop)
    const measured = TEAMS.map((t) => ({
      id: t.id,
      bars: teamCardBars(t.id, 'soak'),
      st: kartStats(t.id, 'soak'),
      launch1: runStraight(t.id, 'soak', 1).vf,
    }));
    for (let i = 0; i < measured.length; i++) {
      for (let j = i + 1; j < measured.length; j++) {
        const a = measured[i], b = measured[j];
        if (a.bars.push > b.bars.push) assert.ok(a.launch1 > b.launch1, `Push bar ${a.id}(${a.bars.push}) > ${b.id}(${b.bars.push}) matches launch1`);
        if (a.bars.top > b.bars.top) assert.ok(a.st.vTop > b.st.vTop, `Top bar ${a.id}(${a.bars.top}) > ${b.id}(${b.bars.top}) matches class-relative vTop cap`);
      }
    }
  });

  it('running light boosts launch for every division, and conditional shove physics flip when Traditional runs light vs full Stock', () => {
    for (const tid of ['engine-six', 'steam-rangers', 'trail-shredders']) {
      const full = runStraight(tid, 'soak', 60, null);
      const light = runStraight(tid, 'soak', 60, 10);
      assert.ok(light.vf > full.vf, `${tid}: running light at 10 gal (${light.vf.toFixed(3)}) launches faster than full (${full.vf.toFixed(3)})`);
    }

    // Standardized equal-speed side contact test (preserving R = 0.95 m contact radius)
    const testShove = (galA, galB) => {
      const tr = flatTrack();
      const a = makeKart(0, 'engine-six', 'soak', { x: -0.85, y: 0, z: 0, yaw: 0, s: 0, d: -0.85 });
      const b = makeKart(1, 'steam-rangers', 'soak', { x: 0.85, y: 0, z: 0, yaw: 0, s: 0, d: 0.85 });
      a.water.gal = galA; b.water.gal = galB;
      a.vf = b.vf = 14;
      a.vl = -2.5; b.vl = 2.5; // symmetric equal-speed closing contact along x
      const ax0 = a.x, bx0 = b.x;
      collideKarts([a, b], DT, tr);
      return {
        massA: a.stats.tubKg + galA * GAL_KG,
        massB: b.stats.tubKg + galB * GAL_KG,
        dispA: Math.abs(a.x - ax0),
        dispB: Math.abs(b.x - bx0),
      };
    };

    // Full 42-gal Traditional (389 kg) vs full 38-gal Stock (309 kg): Traditional resists shove better (smaller displacement)
    const fullShove = testShove(42, 38);
    assert.ok(fullShove.massA > fullShove.massB);
    assert.ok(fullShove.dispA < fullShove.dispB, `full Traditional disp (${fullShove.dispA.toFixed(4)}) < full Stock disp (${fullShove.dispB.toFixed(4)})`);

    // Light 10-gal Traditional (268 kg) vs full 38-gal Stock (309 kg): light Traditional loses the shove!
    const lightShove = testShove(10, 38);
    assert.ok(lightShove.massA < lightShove.massB);
    assert.ok(lightShove.dispA > lightShove.dispB, `light Traditional disp (${lightShove.dispA.toFixed(4)}) > full Stock disp (${lightShove.dispB.toFixed(4)})`);

    // Contact radius stays exactly 0.95 m in sim/track.js
    const trackSrc = fs.readFileSync(new URL('../src/js/sim/track.js', import.meta.url), 'utf8');
    assert.match(trackSrc, /TUB_R\s*=\s*0\.95\b/, '0.95 m contact radius preserved');
  });

  it('preserves all 4 unlockable team signatures and starter unlock roster', () => {
    const unlocked = TEAMS.filter((t) => t.unlocked).map((t) => t.id);
    const locked = TEAMS.filter((t) => !t.unlocked).map((t) => t.id);
    assert.equal(unlocked.length, 8);
    assert.deepEqual(locked, ['gator-gang', 'silks-stirrups', 'flamingo-flock', 'tub-ninjas']);
    assert.equal(kartStats('gator-gang', 'soak').wall, 0.6);
    assert.equal(kartStats('silks-stirrups', 'soak').startBoost, 1.5);
    assert.equal(kartStats('flamingo-flock', 'soak').charge, 1.2);
    assert.equal(kartStats('tub-ninjas', 'soak').bump, 0);
  });
});
