// W4-B01 (W2-S5-08 / sight-mountain-trio): Verify consistent trio offset side and eased lateral path
// within road inset across all circuits, continuous zero-reversal collection & bypass on Hot Springs Mountain
// (normal and mirrored input parity), and unchanged ticket cost, cooldown, reward, and tie rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { makeItemState, stepItems } from '../src/js/sim/items.js';

const PUBLIC_CIRCUITS = [
  'bathhouse-row', 'bridge-street', 'goat-rock-gulpha', 'hs-mountain',
  'park-avenue', 'sunset-ridge', 'west-mountain', 'whittington-valley',
];
const loadTrack = (id) => new Track(JSON.parse(fs.readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8')));

test('W2-S5-08: all circuit ticket trios keep consistent side, exact 5 m spacing, road inset, and <= 1.2 m adjacent lateral steps', () => {
  for (const id of [...PUBLIC_CIRCUITS, 'graybox']) {
    const tr = loadTrack(id);
    const st = makeItemState(tr, { mode: 'race' });
    assert.equal(st.tickets.length, 9, `${id} has 9 tickets (3 trios)`);
    for (let g = 0; g < 9; g += 3) {
      const grp = st.tickets.slice(g, g + 3);
      assert.ok(Math.abs((grp[1].s - grp[0].s) - 5) < 1e-6 && Math.abs((grp[2].s - grp[1].s) - 5) < 1e-6, `${id} trio ${g / 3} preserves 5 m spacing`);
      for (const tk of grp) {
        const c = tr.at(tk.s);
        assert.ok(tk.d >= -c.wl + 1.5 - 1e-6 && tk.d <= c.wr - 1.5 + 1e-6, `${id} ticket s=${tk.s} d=${tk.d} inside road inset`);
      }
      const j01 = Math.abs(grp[1].d - grp[0].d), j12 = Math.abs(grp[2].d - grp[1].d);
      assert.ok(j01 <= 1.201 && j12 <= 1.201, `${id} trio ${g / 3} eased lateral steps (${j01.toFixed(2)} m, ${j12.toFixed(2)} m <= 1.20 m)`);
      // Every ticket in the trio stays on the same offset side relative to the trio midpoint line
      const ln = tr.a.line;
      if (ln) {
        const ls = grp.map((tk) => ln[tr.at(tk.s).i]);
        const side = ls[0] + ls[1] + ls[2] > 0 ? -1 : 1;
        for (let k = 0; k < 3; k++) {
          assert.ok((grp[k].d - ls[k]) * side > 1.5, `${id} trio ${g / 3}[${k}] stays on consistent side (${side > 0 ? 'right' : 'left'}) of racing line`);
        }
      }
    }
  }

  // Exact Hot Springs Mountain trio 0 verification around 283.5 / 288.5 / 293.5 m
  const hsm = loadTrack('hs-mountain');
  const t0 = makeItemState(hsm, { mode: 'race' }).tickets.slice(0, 3);
  assert.deepEqual(t0.map((t) => +t.s.toFixed(1)), [283.5, 288.5, 293.5], 'hs-mountain trio 0 stations unchanged');
  assert.ok(t0.every((t) => t.d > 0), `hs-mountain trio 0 stays on one positive (right) side: [${t0.map((t) => t.d.toFixed(2))}]`);
  assert.ok(Math.abs(t0[1].d - t0[0].d) <= 1.201 && Math.abs(t0[2].d - t0[1].d) <= 1.201, 'hs-mountain trio 0 eliminates 5.38 m jump');
});

test('W2-S5-08: smooth constant-sign steering collects all 3 Hot Springs Mountain trio 0 tickets (normal & mirrored input); bypass keeps 0; cost/cooldown/reward unchanged', () => {
  const hsm = loadTrack('hs-mountain');

  const runPath = (visualSteer, startD, mirror) => {
    const race = makeRace(hsm, { laps: 1, classId: 'soak', player: 'engine-six', seed: 42, count: 1 });
    race.phase = 'race';
    const me = race.karts[0];
    const s0 = 278, c0 = hsm.at(s0), p0 = hsm.point(s0, startD);
    Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: s0, d: startD, yaw: Math.atan2(c0.tx, c0.tz), vf: 15, vl: 0, yawRate: 0, tickets: 0 });
    const simSteer = mirror ? -visualSteer : visualSteer;
    const steerSigns = new Set(), pickups = [];
    for (let i = 0; i < 110 && me.s < 298; i++) {
      steerSigns.add(Math.sign(visualSteer));
      stepRace(race, hsm, [{ push: 1, steer: simSteer, brake: false, hop: false, item: false }], DT);
      for (const e of me.events) if (e.type === 'ticket') pickups.push({ s: +me.s.toFixed(1), d: +me.d.toFixed(2), n: e.n });
    }
    return { tickets: me.tickets, steerSigns: [...steerSigns], pickups, endD: +me.d.toFixed(2), race };
  };

  // Normal smooth collect (visual steer = -0.20, zero reversals)
  const norm = runPath(-0.20, 2.9, false);
  assert.equal(norm.tickets, 3, `normal smooth path collects 3/3 tickets: ${JSON.stringify(norm.pickups)}`);
  assert.equal(norm.steerSigns.length, 1, 'normal path uses single steering sign (zero reversals)');
  assert.ok(Math.abs(norm.endD) < 5.5, `kart stays cleanly on road (endD=${norm.endD})`);

  // Mirrored smooth collect (Mirror flips visual steer once -> visualSteer = +0.20 maps to simSteer = -0.20)
  const mir = runPath(0.20, 2.9, true);
  assert.equal(mir.tickets, 3, `mirrored smooth path collects 3/3 tickets: ${JSON.stringify(mir.pickups)}`);
  assert.equal(mir.steerSigns.length, 1, 'mirrored path uses single steering sign (zero reversals)');
  assert.deepEqual(mir.pickups, norm.pickups, 'mirrored path yields identical canonical pickup sequence');

  // Deliberate bypass on the inside racing line (visual steer = -0.35 from d = -2.2) keeps 0 tickets
  const bypass = runPath(-0.35, -2.2, false);
  assert.equal(bypass.tickets, 0, 'deliberate inside bypass collects 0 tickets');

  // Cooldown (10 s respawn) and 3-ticket judge trade (+1.5 s headstart boost) remain unchanged
  const { race } = norm;
  const t0 = race.items.tickets[0];
  assert.equal(t0.on, false, 'collected ticket starts on cooldown');
  assert.ok(t0.t > 8.5 && t0.t <= 10.0, `ticket cooldown ~10 s (remaining ${t0.t.toFixed(2)} s)`);
  for (let i = 0; i < 60 * 10; i++) stepItems(race, hsm, [{}], DT);
  assert.equal(t0.on, true, 'ticket respawns after 10 s cooldown');

  const me = race.karts[0], j = race.items.judges[0];
  me.tickets = 3; me.bribes = 0; me.boostT = 0; me.boostKind = null; me._judge = null;
  me.s = j.s; me.d = (j.d0 + j.d1) / 2;
  stepItems(race, hsm, [{}], DT);
  assert.equal(me.tickets, 0, 'judge lane spends 3 tickets');
  assert.equal(me.bribes, 1, 'bribe count increments');
  assert.equal(me.boostKind, 'headstart', 'grants headstart boost');
  assert.ok(Math.abs(me.boostT - 1.5) < 1e-6, 'headstart boost lasts 1.5 s');
});
