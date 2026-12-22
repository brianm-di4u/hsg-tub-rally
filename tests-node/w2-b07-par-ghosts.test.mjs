import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { makeKart, stepKart, collideKarts } from '../src/js/sim/kart.js';
import { driveAI } from '../src/js/sim/ai.js';
import { TRACKS } from '../src/js/data/tracks.js';
import { TEAMS, TEAM_BY_ID, DIVISIONS, CLASSES, kartStats, loadedFactors } from '../src/js/data/teams.js';
import { packPar, unpackPar, PAR_STEP_MS } from '../src/js/sim/ghost.js';
import { medalTimes, medalFor, PAR_LAPS, PAR_TEAM, MEDAL_SCALE } from '../src/js/sim/medals.js';
import { createSaveWriter } from '../src/js/save.js';
import '../assets/par-ghosts.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAR = globalThis.TR_PAR;
const COURSES = TRACKS.filter((t) => !t.arena && fs.existsSync(path.join(ROOT, 'data', 'tracks', t.id + '.json')));
const STEP_TICKS = Math.round(PAR_STEP_MS / 1000 / DT);

function fmtTime(t) {
  t = Math.max(0, t);
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

function loadTrack(id) {
  return new Track(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tracks', id + '.json'), 'utf8')));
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

function sha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex').slice(0, 16);
}

test('W1-S3-05 / par-human-envelope & tub-trial-parity: all 8 Stock par ghosts run at unit cap and replay bit-for-bit on human physics to earn Gold', () => {
  assert.equal(COURSES.length, 8, 'expected 8 built circuit courses');
  assert.equal(TEAM_BY_ID[PAR_TEAM].div, 'stock', 'PAR_TEAM must be a Stock division crew');
  assert.equal(PAR_LAPS, 3, 'Time Trial par runs are 3 laps');

  for (const t of COURSES) {
    const p = PAR[t.id];
    assert.ok(p, `${t.id} has a stored par ghost`);
    assert.equal(p.team, PAR_TEAM, `${t.id} stored par uses Stock crew ${PAR_TEAM}`);
    assert.equal(TEAM_BY_ID[p.team].div, 'stock', `${t.id} stored par is Stock division`);

    const tr = loadTrack(t.id);
    // Find winning seed among 100..107 using the real bake path (autoplay + unitCap)
    let best = null;
    for (let s = 0; s < 8; s++) {
      const seed = 100 + s;
      const race = makeRace(tr, { laps: PAR_LAPS, classId: 'scald', player: PAR_TEAM, seed, mode: 'timetrial', noItems: true, count: 1, autoplay: true });
      assert.equal(race.unitCap, true, `${t.id} solo timetrial defaults to unitCap: true`);
      race.drivers[race.player].skill = 1.04;
      const k = race.karts[race.player];
      const inputs = [];
      const samples = [];
      let n = 0;
      for (let i = 0; i < 60 * 400 && race.phase !== 'done'; i++) {
        stepRace(race, tr, [], DT);
        inputs.push(k.lastInput ? { ...k.lastInput } : null);
        if (race.phase === 'race' && !k.finished && n++ % STEP_TICKS === 0) samples.push({ x: k.x, z: k.z, yaw: k.yaw });
      }
      assert.equal(k.finished, true, `${t.id} seed ${seed} finished`);
      samples.push({ x: k.x, z: k.z, yaw: k.yaw });
      if (!best || k.finishT < best.finishT) {
        best = { seed, finishT: k.finishT, tick: race.tick, lap: Math.min(...k.lapTimes.slice(1)), lapTimes: [...k.lapTimes], inputs, samples, finalPose: { x: k.x, z: k.z, yaw: k.yaw } };
      }
    }

    // Replay those EXACT recorded inputs in a pure human simulation (autoplay: false, drivers: [null], capMul = 1)
    const humanRace = makeRace(tr, { laps: PAR_LAPS, classId: 'scald', player: PAR_TEAM, seed: best.seed, mode: 'timetrial', noItems: true, count: 1, autoplay: false });
    assert.equal(humanRace.drivers[0], null, `${t.id} human replay has no AI driver`);
    const hk = humanRace.karts[0];
    const humanSamples = [];
    let hn = 0;
    for (let i = 0; i < best.inputs.length && humanRace.phase !== 'done'; i++) {
      const inp = best.inputs[i];
      stepRace(humanRace, tr, inp ? [inp] : [], DT);
      if (humanRace.phase === 'race' && !hk.finished && hn++ % STEP_TICKS === 0) humanSamples.push({ x: hk.x, z: hk.z, yaw: hk.yaw });
    }
    assert.equal(hk.finished, true, `${t.id} human replay finished`);
    humanSamples.push({ x: hk.x, z: hk.z, yaw: hk.yaw });

    // Exact tick, finish time, lap times, and pose hash match
    assert.equal(humanRace.tick, best.tick, `${t.id}: human replay matches bake tick (${humanRace.tick} vs ${best.tick})`);
    assert.ok(Math.abs(hk.finishT - best.finishT) < 1e-12, `${t.id}: finishT identical (${hk.finishT} vs ${best.finishT})`);
    assert.deepEqual(hk.lapTimes, best.lapTimes, `${t.id}: lapTimes identical`);
    assert.ok(Math.abs(hk.x - best.finalPose.x) < 1e-12 && Math.abs(hk.z - best.finalPose.z) < 1e-12, `${t.id}: final position identical`);

    // Compare packed replay pose hash against stored assets/par-ghosts.js
    const total = Math.ceil((hk.finishT - 1e-9) * 1000) / 1000;
    const repacked = packPar(humanSamples, { team: PAR_TEAM, total, lap: +best.lap.toFixed(3) });
    assert.equal(sha256(JSON.stringify(repacked)), sha256(JSON.stringify(p)), `${t.id}: stored par ghost matches human-envelope replay hash`);

    // Verify driveAI planning AND stepKart forces both saw capMul === 1 (independently driven with explicit capMul: 1)
    const manualRef = makeRace(tr, { laps: PAR_LAPS, classId: 'scald', player: PAR_TEAM, seed: best.seed, mode: 'timetrial', noItems: true, count: 1, autoplay: true });
    const drv = manualRef.drivers[0];
    drv.skill = 1.04;
    const manualRace = makeRace(tr, { laps: PAR_LAPS, classId: 'scald', player: PAR_TEAM, seed: best.seed, mode: 'timetrial', noItems: true, count: 1, autoplay: false });
    const mk = manualRace.karts[0];
    for (let i = 0; i < 60 * 400 && manualRace.phase !== 'done'; i++) {
      const inp = manualRace.phase === 'race' ? driveAI(mk, drv, tr, { capMul: 1, race: manualRace }, DT) : null;
      stepRace(manualRace, tr, inp ? [inp] : [], DT);
    }
    assert.equal(manualRace.tick, best.tick, `${t.id}: explicit driveAI(capMul=1) + human stepKart matches bake tick`);

    // Medal threshold & display agreement: exact tick gets Gold, +1 tick gets Silver, displayed Gold matches replay
    const m = medalTimes(t.id);
    assert.equal(m.gold, p.total * MEDAL_SCALE.gold);
    assert.equal(medalFor(t.id, hk.finishT), 3, `${t.id}: exact human replay tick earns Gold (${hk.finishT} <= ${m.gold})`);
    assert.equal(medalFor(t.id, hk.finishT + DT), 2, `${t.id}: one tick slower than par earns Silver`);
    assert.equal(medalFor(t.id, m.gold), 3, `${t.id}: exact m.gold earns Gold`);
    assert.equal(medalFor(t.id, m.gold + 0.01), 2, `${t.id}: m.gold + 0.01 earns Silver`);
    assert.equal(medalFor(t.id, m.silver), 2, `${t.id}: exact m.silver earns Silver`);
    assert.equal(medalFor(t.id, m.silver + 0.01), 1, `${t.id}: m.silver + 0.01 earns Bronze`);
    assert.equal(medalFor(t.id, m.bronze), 1, `${t.id}: exact m.bronze earns Bronze`);
    assert.equal(medalFor(t.id, m.bronze + 0.01), 0, `${t.id}: m.bronze + 0.01 earns no medal`);
    assert.equal(fmtTime(hk.finishT), fmtTime(m.gold), `${t.id}: displayed replay time matches displayed Gold (${fmtTime(m.gold)})`);

    // Unpacked par ghost matches stored finish time
    const G = unpackPar(p, (x, z, h) => tr.surface(x, z, h));
    assert.ok(Math.abs(G.T[G.n - 1] / 1000 - p.total) < 0.002, `${t.id}: unpacked par ends at stored total`);
  }
});

test('W1-S3-05 / unitCap isolation: solo Time Trial never uses rival AI_CAP_SHARE boost, while Scald circuit rivals keep it', () => {
  const tr = loadTrack('bathhouse-row');

  // 1. Solo Time Trial autoplay on Scald has unitCap === true and is slower than a boosted unitCap === false run
  const solo = makeRace(tr, { laps: PAR_LAPS, classId: 'scald', player: PAR_TEAM, seed: 100, mode: 'timetrial', noItems: true, count: 1, autoplay: true });
  assert.equal(solo.unitCap, true);
  solo.drivers[0].skill = 1.04;
  for (let i = 0; i < 60 * 400 && solo.phase !== 'done'; i++) stepRace(solo, tr, [], DT);

  const boosted = makeRace(tr, { laps: PAR_LAPS, classId: 'scald', player: PAR_TEAM, seed: 100, mode: 'timetrial', noItems: true, count: 1, autoplay: true });
  boosted.unitCap = false; // explicitly simulate the old bug
  boosted.drivers[0].skill = 1.04;
  for (let i = 0; i < 60 * 400 && boosted.phase !== 'done'; i++) stepRace(boosted, tr, [], DT);

  assert.ok(solo.karts[0].finishT > boosted.karts[0].finishT + 3.5,
    `unitCap solo (${solo.karts[0].finishT.toFixed(2)} s) is substantially slower than old rival-cap bug (${boosted.karts[0].finishT.toFixed(2)} s)`);
  assert.ok(PAR['bathhouse-row'].total > 147.0,
    `Bathhouse Row par (${PAR['bathhouse-row'].total} s) reflects unit-cap Stock envelope, not old 143.45 s boosted run`);

  // 2. Multi-kart circuit race on Scald retains unitCap === false (rivals keep AI_CAP_SHARE top-speed scaling)
  const circuit = makeRace(tr, { laps: 3, classId: 'scald', player: PAR_TEAM, seed: 7, mode: 'quick', count: 8 });
  assert.equal(circuit.unitCap, false, 'multi-kart circuit race keeps rival class scaling enabled');
});

test('W1-S3-05 / legacy save preservation: prior earned medals, per-class records, and personal ghosts survive par rebuild', () => {
  const priorGhost = { v: 1, team: 'engine-six', total: 143.4, n: 2, t: 'AAAAAOgDAAA=', x: 'AAAAAAAAAAA=', z: 'AAAAAAAAAAA=', y: 'AAAAAAAAAAA=', yaw: 'AAAAAAAAAAA=' };
  const legacySave = {
    v: 1,
    settings: { sound: true, music: true, ambience: true, volume: 0.6, res: 'native', quality: 'auto', autoPush: false, steerAssist: false, reducedMotion: null, hudScale: 1, keys: null, brick: true },
    unlocked: { teams: ['gator-gang'], cups: ['bathhouse', 'ouachita'], classes: ['splash', 'soak', 'scald'], mirror: false, rec: 2 },
    best: { 'bathhouse-row': { race: 150.2, lap: 48.1, team: 'engine-six', cls: 'scald' } },
    bests: { 'park-avenue': { soak: { race: 162.5, lap: 52.0, team: 'steam-rangers', cls: 'soak' } } },
    trial: {
      'bathhouse-row': { race: 143.4, lap: 47.0, medal: 3 },
      'sunset-ridge': { race: 152.0, lap: 49.8, medal: 2 },
    },
    ghosts: { 'bathhouse-row': priorGhost },
    cups: { 'bathhouse:soak': 1 },
    stats: { races: 12, wins: 5, gallonsSpilled: 40 },
    lastTeam: 'engine-six',
    lastClass: 'scald',
  };

  let raw = JSON.stringify(legacySave);
  const w = createSaveWriter({ read: () => raw, write: (r) => { raw = r; } });
  const sv = w.load();

  // Existing achievements survive load untouched
  assert.deepEqual(sv.trial['bathhouse-row'], { race: 143.4, lap: 47.0, medal: 3 });
  assert.deepEqual(sv.trial['sunset-ridge'], { race: 152.0, lap: 49.8, medal: 2 });
  assert.deepEqual(sv.ghosts['bathhouse-row'], priorGhost);
  assert.equal(sv.best['bathhouse-row'].race, 150.2);
  assert.equal(sv.bests['park-avenue'].soak.race, 162.5);

  // Finishing a slower Time Trial run (149.5 s < legacy best 150.2 s, but slower than 143.4 s trial best & ghost)
  // must NOT downgrade prior Gold medal, best time, best lap, or overwrite the faster personal ghost
  const slowerGhost = { ...priorGhost, team: PAR_TEAM, total: 149.5 };
  const res1 = w.commit(sv, {
    race: {
      token: {},
      won: false,
      record: { track: 'bathhouse-row', finishT: 149.5, value: { race: 149.5, lap: 49.1, team: PAR_TEAM, cls: 'scald' }, ghost: slowerGhost },
      trial: { track: 'bathhouse-row', race: 149.5, lap: 49.1, medal: medalFor('bathhouse-row', 149.5), ghost: slowerGhost },
    },
  });
  assert.equal(res1.stored, true);
  assert.equal(res1.trialBest, false);
  assert.equal(res1.medalNew, false);
  const afterSlow = JSON.parse(raw);
  assert.deepEqual(afterSlow.trial['bathhouse-row'], { race: 143.4, lap: 47.0, medal: 3 }, 'prior Gold medal and bests preserved');
  assert.deepEqual(afterSlow.ghosts['bathhouse-row'], priorGhost, 'prior personal ghost preserved even when record beats slower legacy best');
  assert.equal(afterSlow.best['bathhouse-row'].race, 150.2, 'legacy best preserved');

  // Improving Sunset Ridge against the new Stock par upgrades medal from Silver to Gold cleanly
  const newGoldT = PAR['sunset-ridge'].total;
  const res2 = w.commit(sv, {
    race: {
      token: {},
      won: false,
      record: null,
      trial: { track: 'sunset-ridge', race: newGoldT, lap: 48.4, medal: medalFor('sunset-ridge', newGoldT), ghost: { ...priorGhost, team: PAR_TEAM, total: newGoldT } },
    },
  });
  assert.equal(res2.stored, true);
  assert.equal(res2.trialBest, true);
  assert.equal(res2.medal, 3);
  assert.equal(res2.medalNew, true);
  const afterFast = JSON.parse(raw);
  assert.equal(afterFast.trial['sunset-ridge'].medal, 3);
  assert.equal(afterFast.trial['sunset-ridge'].race, newGoldT);
  assert.equal(afterFast.ghosts['sunset-ridge'].team, PAR_TEAM);
  assert.deepEqual(afterFast.ghosts['bathhouse-row'], priorGhost, 'other track personal ghost untouched');
});

test('W1-S3-05 / s3-staff: full 12-team matrix predicts like-for-like order including perks, lighter launch, and heavier contact resistance', () => {
  const tr = loadTrack('bathhouse-row');
  const c = tr.at(20), p = tr.point(20, 0), yaw0 = Math.atan2(c.tx, c.tz);
  const straight = { steer: 0, push: 1, brake: false, hop: false };

  for (const cid of Object.keys(CLASSES)) {
    const matrix = TEAMS.map((t) => {
      const st = kartStats(t.id, cid);
      const bars = cardBars(t.id, cid);
      for (const [k, v] of Object.entries(bars)) {
        assert.ok(v > 12 && v < 99, `${t.id} ${cid} ${k}=${v}% stays unclipped`);
      }
      assert.deepEqual(bars, cardBars(t.id, 'soak'), `${t.id} bars are class-invariant in ${cid}`);

      // Measure full-load 1-tick launch and 90-tick launch
      const k = makeKart(0, t.id, cid, { x: p.x, y: p.y, z: p.z, yaw: yaw0, s: 20 });
      stepKart(k, straight, tr, DT, { deferZones: true });
      const launch1 = k.vf;
      for (let i = 1; i < 90; i++) {
        k.x = p.x; k.z = p.z; k.y = p.y; k.yaw = yaw0; k.s = 20;
        stepKart(k, straight, tr, DT, { deferZones: true });
      }
      const launch90 = k.vf;

      // Measure partial-load (50%) launch
      const kp = makeKart(0, t.id, cid, { x: p.x, y: p.y, z: p.z, yaw: yaw0, s: 20 });
      kp.water.gal = kp.water.cap * 0.5;
      for (let i = 0; i < 90; i++) {
        kp.x = p.x; kp.z = p.z; kp.y = p.y; kp.yaw = yaw0; kp.s = 20;
        stepKart(kp, straight, tr, DT, { deferZones: true });
      }
      const launchHalf = kp.vf;
      assert.ok(launchHalf > launch90 + 0.3, `${t.id} (${cid}): 50% load (${launchHalf.toFixed(2)}) launches faster than full (${launch90.toFixed(2)})`);

      // Measure equal-speed steering yaw rate at 10 m/s
      const kt = makeKart(0, t.id, cid, { x: p.x, y: p.y, z: p.z, yaw: yaw0, s: 20 });
      kt.vf = 10;
      for (let i = 0; i < 30; i++) {
        kt.x = p.x; kt.z = p.z; kt.y = p.y; kt.s = 20; kt.vf = 10;
        stepKart(kt, { steer: 1, push: 1, brake: false, hop: false }, tr, DT, { deferZones: true });
      }
      const yawRate = Math.abs(kt.yawRate);

      return { id: t.id, div: t.div, bars, vTop: st.vTop, launch1, launch90, yawRate };
    });

    // Pairwise monotonicity across ALL 12 teams (including perks)
    for (let i = 0; i < matrix.length; i++) {
      for (let j = i + 1; j < matrix.length; j++) {
        const a = matrix[i], b = matrix[j];
        if (a.bars.top > b.bars.top) assert.ok(a.vTop > b.vTop, `${cid} top bar ${a.id} > ${b.id} matches vTop`);
        if (a.bars.top < b.bars.top) assert.ok(a.vTop < b.vTop, `${cid} top bar ${a.id} < ${b.id} matches vTop`);
        if (a.bars.push > b.bars.push) {
          assert.ok(a.launch1 > b.launch1, `${cid} push bar ${a.id} > ${b.id} matches 1-tick launch`);
          assert.ok(a.launch90 > b.launch90, `${cid} push bar ${a.id} > ${b.id} matches 90-tick launch`);
        }
        if (a.bars.push < b.bars.push) {
          assert.ok(a.launch1 < b.launch1, `${cid} push bar ${a.id} < ${b.id} matches 1-tick launch`);
          assert.ok(a.launch90 < b.launch90, `${cid} push bar ${a.id} < ${b.id} matches 90-tick launch`);
        }
        if (a.bars.handling > b.bars.handling) assert.ok(a.yawRate > b.yawRate, `${cid} handling bar ${a.id} > ${b.id} matches yawRate`);
        if (a.bars.handling < b.bars.handling) assert.ok(a.yawRate < b.yawRate, `${cid} handling bar ${a.id} < ${b.id} matches yawRate`);
      }
    }

    // Explicit perk checks within divisions
    const byId = Object.fromEntries(matrix.map((r) => [r.id, r]));
    assert.ok(byId['velvet-mob'].bars.top > byId['engine-six'].bars.top, `${cid}: Velvet Mob top perk shown`);
    assert.ok(byId['silks-stirrups'].bars.top > byId['trail-shredders'].bars.top, `${cid}: Silks & Stirrups top perk shown`);
    assert.ok(byId['bubble-patrol'].bars.push > byId['trail-shredders'].bars.push, `${cid}: Bubble Patrol push perk shown`);
    assert.ok(byId['suds-posse'].bars.push > byId['steam-rangers'].bars.push, `${cid}: Suds Posse push perk shown`);
    assert.ok(byId['out-of-towners'].bars.handling > byId['trail-shredders'].bars.handling, `${cid}: Out-of-Towners turn perk shown`);
    assert.ok(byId['flamingo-flock'].bars.handling > byId['steam-rangers'].bars.handling, `${cid}: Flamingo Flock turn perk shown`);
  }

  // Heavier tub resists side shoves (full Traditional vs full Modified, and full vs light Stock)
  const pLeft = tr.point(20, -0.7), pRight = tr.point(20, 0.7);
  const heavy = makeKart(0, 'engine-six', 'soak', { x: pLeft.x, y: pLeft.y, z: pLeft.z, yaw: yaw0, s: 20 });
  const light = makeKart(1, 'trail-shredders', 'soak', { x: pRight.x, y: pRight.y, z: pRight.z, yaw: yaw0, s: 20 });
  heavy.vf = light.vf = 12;
  const h0 = { x: heavy.x, z: heavy.z }, l0 = { x: light.x, z: light.z };
  collideKarts([heavy, light], DT, tr);
  const dHeavy = Math.hypot(heavy.x - h0.x, heavy.z - h0.z);
  const dLight = Math.hypot(light.x - l0.x, light.z - l0.z);
  assert.ok(dLight > dHeavy * 1.35, `heavier Traditional displaces less (${dHeavy.toFixed(4)} m) than lighter Modified (${dLight.toFixed(4)} m)`);

  const fullStock = makeKart(0, 'steam-rangers', 'soak', { x: pLeft.x, y: pLeft.y, z: pLeft.z, yaw: yaw0, s: 20 });
  const dryStock = makeKart(1, 'steam-rangers', 'soak', { x: pRight.x, y: pRight.y, z: pRight.z, yaw: yaw0, s: 20 });
  dryStock.water.gal = 10;
  fullStock.vf = dryStock.vf = 12;
  const fs0 = { x: fullStock.x, z: fullStock.z }, ds0 = { x: dryStock.x, z: dryStock.z };
  collideKarts([fullStock, dryStock], DT, tr);
  const dFull = Math.hypot(fullStock.x - fs0.x, fullStock.z - fs0.z);
  const dDry = Math.hypot(dryStock.x - ds0.x, dryStock.z - ds0.z);
  assert.ok(dDry > dFull * 1.2, `full Stock tub resists shove better (${dFull.toFixed(4)} m) than 10-gal tub (${dDry.toFixed(4)} m)`);
});
