import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { stepRace, DT, WHIM_BOOST_T } from '../src/js/sim/race.js';
import { makeHeat, makeBracket, pickRowTasks, TASK_LIMIT, TOSS_LO, TOSS_HI, TOSS_MISS, BADGE_TEAMS } from '../src/js/sim/rules-real.js';
import { makeRng } from '../src/js/rng.js';
import { makeDriver, driveAI } from '../src/js/sim/ai.js';
import { I, pollGamepads, readIntent, clearDriveEdges, setBindings, DEFAULT_KEYS } from '../src/js/ui/input.js';

const tr = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url))));

function heatAtStop(task, opts = {}) {
  const r = makeHeat(tr, {
    teams: opts.teams || ['engine-six', 'lather-linen'],
    human: 'engine-six',
    seed: opts.seed ?? 7,
    classId: opts.classId || 'soak',
    label: opts.label || 'Semifinal',
    tasks: [task, task, task],
    stops: opts.stops,
  });
  const k = r.karts[r.player];
  // Run countdown cleanly to SCRUB! (no push during countdown -> no false start)
  for (let i = 0; i < 195 && r.phase === 'countdown'; i++) stepRace(r, tr, [], DT);
  assert.equal(r.phase, 'race');
  const st = r.row.stops[0];
  const p = tr.point(st.s, 0);
  k.x = p.x; k.z = p.z; k.y = p.y; k.s = st.s; k.vf = 0;
  return { r, k, st };
}

test('W1-S3-02 Jacks: held Push, Auto-push and Brake cycling count zero; six fresh pushP edges pass once', () => {
  for (const autoPush of [true, false]) {
    const { r, k } = heatAtStop('jacks');
    const step = (inp) => {
      const all = [];
      all[r.player] = inp;
      stepRace(r, tr, all, DT);
    };
    // Simulate entering while holding Push (prevInput had push = 1)
    k.lastInput = { steer: 0, push: 1, rawPush: 1, pushP: false, brake: false, hop: false, item: false, asked: true };
    step({ steer: 0, push: 1, rawPush: 1, pushP: true, brake: false, hop: false, item: false, asked: true });
    assert.ok(k.task && k.task.id === 'jacks', 'entered jacks');
    assert.equal(k.task.n, 0, 'entry tick and held Push give zero');

    // Held Push for 30 ticks -> still 0
    for (let i = 0; i < 30; i++) {
      step({ steer: 0, push: 1, rawPush: 1, pushP: false, brake: false, hop: false, item: false, asked: true });
    }
    assert.equal(k.task.n, 0, 'sustained hold gives zero');

    // Brake cycling 10 times (toggles Auto-push propulsion 1->0->1) -> still 0
    for (let i = 0; i < 20; i++) {
      const brk = i % 2 === 0;
      step({ steer: 0, push: autoPush ? (brk ? 0 : 1) : 0, rawPush: 0, pushP: false, brake: brk, hop: false, item: false, asked: true });
    }
    assert.equal(k.task.n, 0, 'Brake cycling gives zero even with Auto-push=' + autoPush);

    // 6 distinct fresh pushP edges (including sub-tick tap where rawPush is already 0!)
    let doneEvents = 0;
    for (let tap = 1; tap <= 6; tap++) {
      const subTick = tap === 3;
      step({ steer: 0, push: autoPush ? 1 : (subTick ? 0 : 1), rawPush: subTick ? 0 : 1, pushP: true, brake: false, hop: false, item: false, asked: true });
      doneEvents += k.events.filter((e) => e.type === 'taskDone').length;
      if (tap < 6) {
        assert.equal(k.task.n, tap, `tap ${tap} advances n`);
        assert.equal(k.task.actT, 0, `tap ${tap} resets pose clock on first tick`);
        assert.equal(k.state, 'judge');
      } else {
        assert.equal(k.task, null, '6th tap clears task');
        assert.equal(k.state, 'run', '6th tap returns control');
      }
      // Gap tick with no fresh press
      step({ steer: 0, push: autoPush ? 1 : 0, rawPush: 0, pushP: false, brake: false, hop: false, item: false, asked: true });
      doneEvents += k.events.filter((e) => e.type === 'taskDone').length;
    }
    assert.equal(doneEvents, 1, 'sixth press resolves once');
    assert.equal(k.stopDone[0], true);
    assert.equal(Object.values(k.items).every(Boolean), true, 'no lost item on pass');
    assert.equal(r.row.fails || 0, 0);
  }
});

test('W1-S3-02 Jacks timeout: idle or held input fails at 5.0 s, charges 3 gal once, drops 1 item, recovers and qualifies', () => {
  const { r, k } = heatAtStop('jacks');
  const guide = makeDriver(k, 'soak', makeRng(5), 1);
  // Enter holding push
  k.lastInput = { steer: 0, push: 1, rawPush: 1, pushP: false, brake: false, hop: false, item: false, asked: true };
  const all = [];
  all[r.player] = { steer: 0, push: 1, rawPush: 1, pushP: false, brake: false, hop: false, item: false, asked: true };
  stepRace(r, tr, all, DT);
  const galBefore = k.water.gal;
  let failEvents = 0, fumbleEvents = 0, failTick = -1, galAfterFail = null, dropped = null;
  for (let tick = 1; tick <= 320; tick++) {
    all[r.player] = { steer: 0, push: 1, rawPush: 1, pushP: false, brake: false, hop: false, item: false, asked: true };
    stepRace(r, tr, all, DT);
    for (const e of k.events) {
      if (e.type === 'taskFail') { failEvents++; failTick = tick; dropped = e.item; galAfterFail = k.water.gal; }
      if (e.type === 'fumble') fumbleEvents++;
    }
    if (failEvents) break;
  }
  assert.equal(failEvents, 1, 'exactly one taskFail');
  assert.equal(fumbleEvents, 1, 'exactly one fumble');
  assert.ok(failTick >= 299 && failTick <= 302, `5.0 s limit (tick ${failTick})`);
  assert.ok(Math.abs((galBefore - galAfterFail) - 3) < 1e-6, `exactly 3 gal charged (${galBefore} -> ${galAfterFail})`);
  assert.ok(dropped && k.items[dropped] === false && k.state === 'circle' && k.fumbleWhy === 'taskFail');
  assert.equal(k.stopDone[0], true, 'failed stop stays resolved');

  // Step through 1.4 s circle recovery
  let regrips = 0;
  for (let i = 0; i < 95; i++) {
    all[r.player] = { steer: 0, push: 1, rawPush: 0, pushP: false, brake: false, hop: false, item: false, asked: true };
    stepRace(r, tr, all, DT);
    regrips += k.events.filter((e) => e.type === 'regrip').length;
  }
  assert.equal(regrips, 1, 'item returns once after circle');
  assert.equal(Object.values(k.items).every(Boolean), true, 'all 4 items restored');
  assert.equal(k.state, 'run');
  assert.equal(k.fumbleWhy, '', 'fumble reason cleared on regrip');
  // Drive to finish solving stops 1 and 2 -> qualifies
  for (let i = 0; i < 4000 && r.phase !== 'done'; i++) {
    const drv = driveAI(k, guide, tr, { capMul: 1, race: r }, DT);
    drv.pushP = !!(k.task && k.task.id === 'jacks' && i % 2 === 0);
    all[r.player] = drv;
    stepRace(r, tr, all, DT);
  }
  const res = r.results.find((x) => x.human);
  assert.ok(res && res.eligible && !res.dq, `player qualifies after timeout recovery (${JSON.stringify(res)})`);
});

test('W1-S3-02 Bath Toss: shared open (0.4, 0.6) band, shownMarker across grouped steps, 0.5 s miss without phase jump, expiry priority', () => {
  // 1. Exact edges (0.4 and 0.6) miss with -0.5 s and ZERO phase jump; interior passes
  for (const edge of [TOSS_LO, TOSS_HI]) {
    const { r, k } = heatAtStop('toss');
    const step = (item) => { const a = []; a[r.player] = { steer: 0, push: 0, brake: false, hop: false, item, asked: true }; stepRace(r, tr, a, DT); };
    step(false); // entry
    k.task.shownMarker = edge;
    const t0 = k.task.t, ph0 = k.task.phase;
    step(true);
    assert.ok(k.task, `edge ${edge} must miss (open interval)`);
    assert.ok(Math.abs((k.task.t - t0) - (DT + TOSS_MISS)) < 1e-6, `edge ${edge} deducts 0.5 s`);
    assert.ok(Math.abs((k.task.phase - ph0) - DT) < 1e-9, `edge ${edge} does NOT jump phase`);
    assert.equal(k.events.filter((e) => e.type === 'taskMiss').length, 1);
    assert.equal(k.task.misses, 1);
    // Grouped step: even if phase moves marker outside, last presented shownMarker inside (0.4, 0.6) scores
    k.task.shownMarker = edge === TOSS_LO ? TOSS_LO + 0.005 : TOSS_HI - 0.005;
    step(true);
    assert.equal(k.task, null, `interior near ${edge} scores`);
    assert.equal(k.events.filter((e) => e.type === 'taskDone').length, 1);
  }

  // 2. Simultaneous miss + expiry prioritizes terminal failure once (no taskMiss alongside taskFail)
  const { r, k } = heatAtStop('toss');
  const step = (item) => { const a = []; a[r.player] = { steer: 0, push: 0, brake: false, hop: false, item, asked: true }; stepRace(r, tr, a, DT); };
  step(false); // entry
  k.task.t = TASK_LIMIT.timing - 0.2;
  k.task.shownMarker = 0.2; // outside band
  const galBefore = k.water.gal;
  step(true); // miss pushes t to 6.316 >= 6.0 -> terminal failure wins!
  assert.equal(k.task, null);
  assert.equal(k.events.filter((e) => e.type === 'taskMiss').length, 0, 'no taskMiss on terminal failure');
  assert.equal(k.events.filter((e) => e.type === 'taskFail').length, 1, 'one taskFail');
  assert.equal(k.events.filter((e) => e.type === 'fumble').length, 1, 'one fumble');
  assert.ok(Math.abs((galBefore - k.water.gal) - 3) < 1e-6, '3 gal lost once');
  assert.equal(k.state, 'circle');

  // 3. Tap right at exact expiry (t reaches 6.0) fails once even if marker is inside
  const { r: r2, k: k2 } = heatAtStop('toss');
  const step2 = (item) => { const a = []; a[r2.player] = { steer: 0, push: 0, brake: false, hop: false, item, asked: true }; stepRace(r2, tr, a, DT); };
  step2(false);
  k2.task.t = TASK_LIMIT.timing - DT;
  k2.task.shownMarker = 0.5;
  step2(true);
  assert.equal(k2.task, null);
  assert.equal(k2.events.filter((e) => e.type === 'taskFail').length, 1, 'expiry fails');
  assert.equal(k2.events.filter((e) => e.type === 'taskDone').length, 0, 'expiry cannot pass');
});

test('W1-S3-02 Push-ups (alt) & Yodel (hold): held entry controls give zero until released/switched', () => {
  // Push-ups with held Left across entry
  const { r, k } = heatAtStop('pushups');
  const step = (steer) => { const a = []; a[r.player] = { steer, push: 0, brake: false, hop: false, item: false, asked: true }; stepRace(r, tr, a, DT); };
  k.lastInput = { steer: -1, push: 0, brake: false, hop: false, asked: true };
  step(-1); // entry while holding left
  for (let i = 0; i < 15; i++) step(-1);
  assert.equal(k.task.n, 0, 'held Left across entry gives zero');
  // Release, then 6 alternating inputs
  step(0);
  for (let i = 0; i < 6; i++) {
    step(i % 2 === 0 ? -1 : 1);
  }
  assert.equal(k.task, null, 'six alternations complete pushups');
  assert.equal(k.stopDone[0], true);

  // Yodel with held Hop across entry
  const { r: ry, k: ky } = heatAtStop('yodel');
  const stepY = (hop) => { const a = []; a[ry.player] = { steer: 0, push: 0, brake: false, hop, item: false, asked: true }; stepRace(ry, tr, a, DT); };
  ky.lastInput = { steer: 0, push: 0, brake: false, hop: true, asked: true };
  stepY(true); // entry while holding Hop
  for (let i = 0; i < 100; i++) stepY(true);
  assert.equal(ky.task.hold, 0, 'held Hop across entry gives zero progress');
  // Release Hop, then hold continuously for 1.3 s (78 ticks)
  stepY(false);
  for (let i = 0; i < 80 && ky.task; i++) stepY(true);
  assert.equal(ky.task, null, 'fresh 1.3 s Hop hold completes yodel');
  assert.equal(ky.stopDone[0], true);
});

test('W1-S3-02 Brackets, Whim cap/finals/Great Start, and zero Row rubber-banding', () => {
  // 1. Seeded brackets always start with automatic ring and vary later timed tasks across all 4
  const seen = new Set();
  for (let s = 1; s <= 40; s++) {
    const b = makeBracket('traditional', 'engine-six', makeRng(s));
    assert.equal(b.tasks[0], 'ring', 'first stop is always automatic Ring');
    assert.equal(b.tasks.length, 3);
    assert.notEqual(b.tasks[1], b.tasks[2], 'two distinct timed tasks');
    seen.add(b.tasks[1]); seen.add(b.tasks[2]);
  }
  assert.deepEqual([...seen].sort(), ['jacks', 'pushups', 'toss', 'yodel'], 'all 4 timed tasks appear across seeded brackets');

  // 2. Finals and Badge NEVER get Judges' Whim; Semifinals can, capped at 0.55 s, never replacing Great Start
  let semiWhims = 0;
  for (let s = 1; s <= 60; s++) {
    const fin = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: s, label: 'Final' });
    assert.equal(fin.karts.some((k) => k.whim), false, `Final seed ${s} has no whim`);
    const badge = makeHeat(tr, { teams: BADGE_TEAMS, human: 'engine-six', seed: s, stops: false, exhibition: true, label: 'Battle of the Badge' });
    assert.equal(badge.karts.some((k) => k.whim), false, `Badge seed ${s} has no whim`);
    assert.equal(badge.row.stops.length, 0, 'Badge has zero stops');
    const semi = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: s, label: 'Semifinal' });
    if (semi.karts.some((k) => k.whim)) semiWhims++;
  }
  assert.ok(semiWhims > 0, `Semifinals roll whim (${semiWhims}/60)`);

  // Verify whim boost duration <= 0.55 s and Great Start wins over whim
  const hWhim = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Semifinal' });
  hWhim.karts[hWhim.player].whim = true;
  for (let i = 0; i < 200 && hWhim.phase === 'countdown'; i++) stepRace(hWhim, tr, [], DT);
  const kw = hWhim.karts[hWhim.player];
  assert.equal(kw.boostKind, 'whim');
  assert.ok(kw.boostT <= WHIM_BOOST_T + 1e-9 && kw.boostT > 0.5, `whim boost ${kw.boostT} <= 0.55 s`);

  const hStart = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 7, label: 'Semifinal' });
  hStart.karts[hStart.player].whim = true;
  for (let i = 0; i < 200 && hStart.phase === 'countdown'; i++) {
    const inp = [];
    if (hStart.time > -0.35) inp[hStart.player] = { steer: 0, push: 1, brake: false, hop: false };
    stepRace(hStart, tr, inp, DT);
  }
  const ks = hStart.karts[hStart.player];
  assert.equal(ks.boostKind, 'start', 'Great Start must NOT be overwritten by Judges Whim');
  assert.ok(ks.boostT > WHIM_BOOST_T, 'Great Start keeps its full boost');

  // 3. Zero Row rubber-banding: rival's speed is identical whether human is 100 m ahead or 0 m at start
  const runRival = (humanDelta) => {
    const h = makeHeat(tr, { teams: ['engine-six', 'lather-linen'], human: 'engine-six', seed: 11, classId: 'splash', label: 'Final', stops: false });
    for (let i = 0; i < 200 && h.phase === 'countdown'; i++) stepRace(h, tr, [], DT);
    const me = h.karts[h.player], rival = h.karts.find((k) => !k.human);
    const p = tr.point(tr.wrapS(h.row.s0 + humanDelta), 4);
    me.x = p.x; me.z = p.z; me.y = p.y; me.s = tr.wrapS(h.row.s0 + humanDelta);
    for (let i = 0; i < 240; i++) stepRace(h, tr, [], DT);
    return { vf: +rival.vf.toFixed(4), rowDist: +rival.rowDist.toFixed(4) };
  };
  assert.deepEqual(runRival(0), runRival(120), 'Row AI has zero live rubber-banding regardless of human gap');
});

test('W1-S3-02 Input gamepad A/RT edges & Auto-push isolation in readIntent()', () => {
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let padState = null;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { getGamepads: () => (padState ? [padState] : []) },
  });
  const mkPad = (a, rt) => ({
    index: 0, connected: true, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 16 }, (_, i) => ({
      pressed: (i === 0 && a) || (i === 7 && rt > 0.5),
      value: i === 0 ? (a ? 1 : 0) : i === 7 ? rt : 0,
    })),
  });
  try {
    I.autoPush = true;
    clearDriveEdges();
    // Neutral poll to arm pad
    padState = mkPad(false, 0); pollGamepads(); readIntent();
    // Press A -> pushP = true once, holding A -> pushP = false
    padState = mkPad(true, 0); pollGamepads();
    let intent = readIntent();
    assert.equal(intent.pushP, true, 'fresh A sets pushP');
    assert.equal(intent.push, 1);
    pollGamepads();
    intent = readIntent();
    assert.equal(intent.pushP, false, 'held A does NOT repeat pushP');
    // Release A, pull RT > 0.5 -> pushP = true once, hold RT -> false
    padState = mkPad(false, 0); pollGamepads(); readIntent();
    padState = mkPad(false, 0.8); pollGamepads();
    intent = readIntent();
    assert.equal(intent.pushP, true, 'fresh RT > 0.5 sets pushP');
    pollGamepads();
    intent = readIntent();
    assert.equal(intent.pushP, false, 'held RT does NOT repeat pushP');
    // Disconnect
    padState = null; pollGamepads(); readIntent();
  } finally {
    I.autoPush = false;
    setBindings(DEFAULT_KEYS);
    clearDriveEdges();
    if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
    else delete globalThis.navigator;
  }
});
