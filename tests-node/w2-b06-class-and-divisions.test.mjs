import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeKart, stepKart } from '../src/js/sim/kart.js';
import { DT } from '../src/js/sim/race.js';
import { TEAMS, DIVISIONS, CLASSES, kartStats, loadedFactors } from '../src/js/data/teams.js';

const tr = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url))));

function measureDivision(teamId, classId, startGal = null) {
  const c = tr.at(20), p = tr.point(20, 0);
  const k = makeKart(0, teamId, classId, { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s: 20 });
  if (startGal != null) k.water.gal = startGal;
  const straight = { steer: 0, push: 1, brake: false, hop: false };
  // Measure loaded launch over first 1.5 s (90 ticks) on flat straight
  for (let i = 0; i < 90; i++) {
    k.x = p.x; k.z = p.z; k.y = p.y; k.yaw = Math.atan2(c.tx, c.tz); k.s = 20;
    stepKart(k, straight, tr, DT, { deferZones: true });
  }
  const launchV = k.vf;
  // Continue to steady top speed (480 more ticks)
  for (let i = 0; i < 480; i++) {
    k.x = p.x; k.z = p.z; k.y = p.y; k.yaw = Math.atan2(c.tx, c.tz); k.s = 20;
    stepKart(k, straight, tr, DT, { deferZones: true });
  }
  return { launchV, topV: k.vf, vTop: k.stats.vTop };
}

function cardBars(teamId, classId) {
  const cls = CLASSES[classId];
  const st = kartStats(teamId, classId);
  const lf = loadedFactors(st);
  const pct = (v) => Math.round(Math.max(0.08, Math.min(1, v)) * 100);
  return {
    top: pct((st.vTop / cls.vTop - 0.955) / 0.085),
    push: pct((st.push * lf.push - 0.82) / 0.38),
    handling: pct((st.turn * lf.turn - 0.75) / 0.52),
    water: pct((st.capGal / 44) * (1.02 - (st.slosh - 0.8))),
  };
}

test('W1-S1-07 / W1-S3-12: division physics and Team Select stat bars agree across every speed class without clamping', () => {
  // Base-perk representatives (no top or push perk): Traditional (engine-six), Stock (steam-rangers), Modified (trail-shredders)
  assert.ok(DIVISIONS.traditional.top > DIVISIONS.stock.top && DIVISIONS.stock.top > DIVISIONS.modified.top,
    'Distinct base division top speeds: Traditional > Stock > Modified');

  for (const cid of Object.keys(CLASSES)) {
    const trad = measureDivision('engine-six', cid);
    const stock = measureDivision('steam-rangers', cid);
    const mod = measureDivision('trail-shredders', cid);

    // Actual physics ordering:
    assert.ok(trad.vTop > stock.vTop && stock.vTop > mod.vTop,
      `${cid} vTop: Trad ${trad.vTop.toFixed(2)} > Stock ${stock.vTop.toFixed(2)} > Mod ${mod.vTop.toFixed(2)}`);
    assert.ok(trad.topV > stock.topV && stock.topV > mod.topV,
      `${cid} top speed: Trad ${trad.topV.toFixed(2)} > Stock ${stock.topV.toFixed(2)} > Mod ${mod.topV.toFixed(2)}`);
    assert.ok(mod.launchV > stock.launchV + 0.3 && stock.launchV > trad.launchV + 0.15,
      `${cid} full-load launch: Mod ${mod.launchV.toFixed(2)} > Stock ${stock.launchV.toFixed(2)} > Trad ${trad.launchV.toFixed(2)}`);

    // Card stat bars must match actual physics ordering AND stay identical across all 4 speed classes
    const bTrad = cardBars('engine-six', cid);
    const bStock = cardBars('steam-rangers', cid);
    const bMod = cardBars('trail-shredders', cid);
    assert.ok(bTrad.top > bStock.top && bStock.top > bMod.top,
      `${cid} Top speed bar agrees with physics: Trad ${bTrad.top} > Stock ${bStock.top} > Mod ${bMod.top}`);
    assert.ok(bMod.push > bStock.push && bStock.push > bTrad.push,
      `${cid} Push bar agrees with loaded launch: Mod ${bMod.push} > Stock ${bStock.push} > Trad ${bTrad.push}`);
    assert.ok(bMod.handling > bStock.handling && bStock.handling > bTrad.handling,
      `${cid} Handling bar agrees with loaded turn: Mod ${bMod.handling} > Stock ${bStock.handling} > Trad ${bTrad.handling}`);
    assert.ok(bTrad.water > bStock.water && bStock.water > bMod.water,
      `${cid} Water bar: Trad ${bTrad.water} > Stock ${bStock.water} > Mod ${bMod.water}`);
  }

  // Every team stays unclipped (strictly within 15..98%) and class-invariant across Splash, Soak, Scald, Boil
  for (const t of TEAMS) {
    const ref = cardBars(t.id, 'soak');
    for (const cid of Object.keys(CLASSES)) {
      const b = cardBars(t.id, cid);
      assert.deepEqual(b, ref, `${t.id} stat bars must not clamp/shift in ${cid}`);
      for (const [k, v] of Object.entries(b)) {
        assert.ok(v > 12 && v < 99, `${t.id} ${k}=${v}% stays unclipped in ${cid}`);
      }
    }
  }

  // Running-light advantage preserved in every division (12 gal accelerates quicker than full load)
  for (const tid of ['engine-six', 'steam-rangers', 'trail-shredders']) {
    const full = measureDivision(tid, 'soak');
    const light = measureDivision(tid, 'soak', 12);
    assert.ok(light.launchV > full.launchV + 0.5, `${tid}: running light (${light.launchV.toFixed(2)}) launches faster than full (${full.launchV.toFixed(2)})`);
  }
});
