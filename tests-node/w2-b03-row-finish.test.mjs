// W2-S3-02: Race-specific finish checker (fx.js) and Rules of the Row / Badge real finish progression.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { makeHeat, rowCourse } from '../src/js/sim/rules-real.js';
import { checkerSForRace, rowFinishCones } from '../src/js/gfx/fx.js';

function loadTrack(id) {
  return new Track(JSON.parse(fs.readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8')));
}

describe('W2-S3-02 Row and Badge real finish checker and progression', () => {
  it('row-real-finish: mode-specific checker placement, open-lane side cones, and zero static s=0 checker in trackmesh', () => {
    const rowTrack = loadTrack('bathhouse-row');
    const plazaTrack = loadTrack('hill-wheatley');
    const rc = rowCourse(rowTrack);
    assert.ok(Math.abs(rc.len - 300.4) < 1.5, `expected ~300.4 m heat length, got ${rc.len}`);
    const pctAtS0 = (rowTrack.ds(rc.s0, 0) / rc.len) * 100;
    assert.ok(Math.abs(pctAtS0 - 58.62) < 1.0, `expected s=0 around 58.62%, got ${pctAtS0.toFixed(2)}%`);

    const quick = makeRace(rowTrack, { laps: 3, classId: 'soak', player: 'engine-six', count: 4, seed: 7 });
    const divHeat = makeHeat(rowTrack, { teams: ['engine-six', 'bubble-patrol'], human: 'engine-six', seed: 7, stops: true });
    const badgeHeat = makeHeat(rowTrack, { teams: ['engine-six', 'bubble-patrol', 'suds-posse'], human: 'engine-six', seed: 7, stops: false, exhibition: true });
    const battle = makeBattle(plazaTrack, { human: 'engine-six', seed: 7, classId: 'soak' });

    assert.equal(checkerSForRace(quick, rowTrack), 0, 'circuit Quick Race places checker at s=0');
    assert.equal(checkerSForRace(divHeat, rowTrack), divHeat.row.s1, 'Division Heat places checker at row.s1');
    assert.equal(checkerSForRace(badgeHeat, rowTrack), badgeHeat.row.s1, 'Badge places checker at row.s1');
    assert.equal(checkerSForRace(battle, plazaTrack), null, 'Water Fight arena omits finish checker');
    assert.equal(divHeat.row.stops.length, 3, 'Division Heat has 3 stops');
    assert.equal(badgeHeat.row.stops.length, 0, 'Badge has 0 stops');

    // Side cones flank row.s1 outside the road travel lane
    const cones = rowFinishCones(rowTrack, rc.s1);
    assert.equal(cones.length, 4, 'two side cones on each side of the finish checker');
    const c1 = rowTrack.at(rc.s1);
    for (const cn of cones) {
      const w = cn.side > 0 ? c1.wr : c1.wl;
      assert.ok(Math.abs(cn.d) > w, `finish cone d=${cn.d.toFixed(2)} must stay outside travel lane [-${c1.wl}, +${c1.wr}]`);
    }

    // Static cached trackmesh must not paint a hardcoded s=0 checker
    const meshSrc = fs.readFileSync(new URL('../src/js/gfx/trackmesh.js', import.meta.url), 'utf8');
    assert.ok(!/start line: checker band/.test(meshSrc), 'trackmesh.js must not bake a hardcoded s=0 checker into cached world');
  });

  it('row-real-finish: Division Heat (3 stops) and Badge (0 stops) stay open at s=0 (58.62%) and finish only on valid forward crossing of row.s1', () => {
    const track = loadTrack('bathhouse-row');

    const advanceToS = (race, k, targetS, maxTicks = 600) => {
      for (let t = 0; t < maxTicks && !k.finished; t++) {
        // Resolve active judge task cleanly in sim if stopped at a judge
        if (k.task) {
          k.stopDone[k.task.j] = true; k.tasksWon++; k.task = null; k.state = 'run'; k.stateT = 0;
        }
        const rem = track.ds(k.s, targetS);
        if (rem >= -2 && rem <= 0.6) break;
        const c = track.at(k.s);
        k.yaw = Math.atan2(c.tx, c.tz);
        stepRace(race, track, [{ steer: 0, push: 1, brake: false, hop: false }], DT);
      }
    };

    // 1. Division Heat: 3 stops
    const div = makeHeat(track, { teams: ['engine-six', 'bubble-patrol'], human: 'engine-six', seed: 7, stops: true });
    div.phase = 'race'; div.time = 0;
    const me = div.karts[0];
    // Pass s=0 (58.62%) after first two stops -> must NOT finish
    advanceToS(div, me, 2, 1600);
    assert.ok(me.rowDist > 174 && me.rowDist < 190, `expected rowDist around 176.1 m at s=0, got ${me.rowDist.toFixed(2)}`);
    assert.equal(me.finished, false, 'Division Heat remains open when crossing s=0 at 58.62%');
    assert.ok(me.stopDone[0] && me.stopDone[1] && !me.stopDone[2], 'stops 0 & 1 done before s=0, stop 2 still ahead');

    // Attempt to cross row.s1 while skipping stop 2 -> must NOT finish
    const skip = makeHeat(track, { teams: ['engine-six', 'bubble-patrol'], human: 'engine-six', seed: 7, stops: true });
    skip.phase = 'race'; skip.time = 0;
    const sk = skip.karts[0];
    sk.rowStarted = true; sk.stopDone = { 0: true, 1: true };
    const pPre = track.point(skip.row.s1 - 1, 0), cPre = track.at(skip.row.s1 - 1);
    sk.x = pPre.x; sk.z = pPre.z; sk.y = pPre.y; sk.s = skip.row.s1 - 1; sk.rowPrev = sk.s; sk.rowDist = skip.row.len - 1;
    sk.yaw = Math.atan2(cPre.tx, cPre.tz); sk.vf = 14;
    for (let t = 0; t < 20; t++) stepRace(skip, track, [{ steer: 0, push: 1, brake: false, hop: false }], DT);
    assert.equal(sk.finished, false, 'crossing row.s1 with an unresolved stop cannot finish the heat');

    // Finish Division Heat legitimately past stop 2 and forward across row.s1
    advanceToS(div, me, track.wrapS(div.row.s1 + 3), 1600);
    assert.equal(me.finished, true, 'valid forward crossing of row.s1 after all 3 stops finishes Division Heat');
    assert.ok(me.rowDist >= div.row.len, `finished rowDist ${me.rowDist.toFixed(2)} >= ${div.row.len.toFixed(2)}`);

    // 2. Battle of the Badge: 0 stops
    const badge = makeHeat(track, { teams: ['engine-six', 'bubble-patrol', 'suds-posse'], human: 'engine-six', seed: 7, stops: false, exhibition: true });
    badge.phase = 'race'; badge.time = 0;
    const bm = badge.karts[0];
    advanceToS(badge, bm, 2, 1600);
    assert.equal(bm.finished, false, 'Badge remains open when crossing s=0 at 58.62%');
    advanceToS(badge, bm, track.wrapS(badge.row.s1 + 3), 1600);
    assert.equal(bm.finished, true, 'valid forward crossing of row.s1 finishes Badge');
  });
});
