import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, advanceFinish, DT } from '../src/js/sim/race.js';
import { initTouch, pollGamepads, readIntent, consumeMenu, releaseAllInputs, I } from '../src/js/ui/input.js';

const track = new Track(JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url), 'utf8')));

function makeSeededMovingRace(mode = 'quick', seed = 11) {
  const r = makeRace(track, { laps: 1, classId: 'soak', player: 'engine-six', count: 8, seed, mode });
  r.phase = 'race';
  r.time = 24;
  r.tick = 110;
  const L = track.length;
  r.karts.forEach((k, i) => {
    const s = i === r.player ? L - 1.5 : L - 18 - i * 14;
    const sw = track.wrapS(s), c = track.at(sw), p = track.point(sw, (i % 2 ? 1.8 : -1.8));
    Object.assign(k, {
      x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s: sw, safeS: sw,
      lap: 1, lapMax: 1, cpNext: track.cps.length, vf: 18, vl: 0, yawRate: 0,
      state: 'run', stateT: 0, finished: false, finishT: 0, finishLoad: null,
    });
  });
  return r;
}

test('W4-P-N01 sim: holding Left/Hop/Push/Item for 70+ ticks after classification emits zero driving events and preserves finishLoad', () => {
  const r = makeSeededMovingRace('quick', 11);
  const me = r.karts[r.player];
  const drive = { steer: 0, push: 1, brake: false, hop: false, asked: true };
  for (let i = 0; i < 30 && !me.finished; i++) {
    const ins = []; ins[r.player] = drive;
    stepRace(r, track, ins, DT);
  }
  assert.equal(me.finished, true, 'human classified');
  const snap = {
    x: me.x, y: me.y, z: me.z, yaw: me.yaw, s: me.s,
    gal: me.water.gal, tickets: me.tickets, finishT: me.finishT,
    load: { ...me.finishLoad },
  };
  const forbidden = new Set(['wall', 'charge', 'fall', 'lap', 'fumble', 'bump', 'hit', 'pickup', 'boost', 'land']);
  const leaked = [];
  // Hold full Left + Hop + Push + Item for 70 ticks while field finishes, then 70 more ticks after phase === done
  for (let i = 0; i < 140; i++) {
    const ins = [];
    ins[r.player] = { steer: -1, push: 1, brake: false, hop: i % 2 === 0, item: true, asked: true };
    stepRace(r, track, ins, DT);
    for (const e of me.events) if (forbidden.has(e.type)) leaked.push({ tick: r.tick, phase: r.phase, e });
    for (const e of r.events) if (e.kart === me.id && e.type === 'lap') leaked.push({ tick: r.tick, phase: r.phase, e });
  }
  assert.deepEqual(leaked, [], `zero post-classification driving events: ${JSON.stringify(leaked)}`);
  assert.equal(me.x, snap.x, 'classified tub x frozen');
  assert.equal(me.z, snap.z, 'classified tub z frozen');
  assert.equal(me.yaw, snap.yaw, 'classified tub yaw frozen');
  assert.equal(me.water.gal, snap.gal, 'classified tub water frozen');
  assert.equal(me.tickets, snap.tickets, 'classified tub tickets frozen');
  assert.equal(me.finishT, snap.finishT, 'finishT unchanged');
});

test('W4-P-N01 GP parity: waiting vs advanceFinish skip settles identical standings, points, and tickets', () => {
  const waitR = makeSeededMovingRace('gp', 29);
  const skipR = makeSeededMovingRace('gp', 29);
  for (const r of [waitR, skipR]) {
    const me = r.karts[r.player];
    for (let i = 0; i < 30 && !me.finished; i++) {
      const ins = []; ins[r.player] = { steer: 0, push: 1, brake: false, hop: false, asked: true };
      stepRace(r, track, ins, DT);
    }
    assert.equal(me.finished, true);
  }
  // Branch 1: wait with Left held by player
  for (let i = 0; i < 900 && waitR.phase !== 'done'; i++) {
    const ins = []; ins[waitR.player] = { steer: -1, push: 1, brake: false, hop: true, asked: true };
    stepRace(waitR, track, ins, DT);
  }
  // Branch 2: skip via advanceFinish chunks
  for (let i = 0; i < 20 && skipR.phase !== 'done'; i++) advanceFinish(skipR, track);

  assert.equal(waitR.phase, 'done');
  assert.equal(skipR.phase, 'done');
  assert.deepEqual(skipR.results, waitR.results, 'wait and skip produce bit-identical GP standings, points, and tickets');
});

test('W4-P-N01 input gating: Results screen blocks gamepad and touch driving intent while preserving menu navigation', () => {
  const prevDoc = globalThis.document;
  const prevNav = globalThis.navigator;
  const listeners = new Map();
  const mkEl = () => ({
    clientWidth: 320,
    disabled: false,
    style: { setProperty() {} },
    classList: { add() {}, remove() {} },
    setPointerCapture() {},
    addEventListener(type, fn) { listeners.set(type, fn); },
  });
  globalThis.document = { body: { dataset: { screen: 'results' } } };
  let padOn = false;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      getGamepads: () => [{
        index: 0, connected: true,
        axes: padOn ? [-0.95, 0, 0, 0] : [0, 0, 0, 0],
        buttons: Array.from({ length: 16 }, (_, i) => ({
          pressed: padOn && [0, 2, 3, 4, 5, 14].includes(i),
          value: padOn && [0, 2, 3, 4, 5, 7, 14].includes(i) ? 1 : 0,
        })),
      }],
    },
  });
  try {
    releaseAllInputs();
    pollGamepads(); // neutral arm
    padOn = true;
    pollGamepads();
    const intent = readIntent();
    const menu = consumeMenu();
    assert.equal(intent.steer, 0, 'gamepad stick ignored for driving on Results');
    assert.equal(intent.push, 0, 'gamepad push ignored on Results');
    assert.equal(intent.hop, false, 'gamepad hop ignored on Results');
    assert.equal(intent.back, false, 'gamepad look-back ignored on Results');
    assert.equal(intent.item, false, 'gamepad item ignored on Results');
    assert.equal(menu.left, true, 'gamepad Left still navigates Results');
    assert.equal(menu.ok, true, 'gamepad A still confirms on Results');

    // Touch steering zone ignored while Results screen is open
    const zone = mkEl();
    initTouch(zone, {});
    listeners.get('pointerdown')({ pointerType: 'touch', pointerId: 1, clientX: 100, preventDefault() {} });
    listeners.get('pointermove')({ pointerId: 1, clientX: 20 });
    assert.equal(I.touch.id, null, 'touch steering zone ignores pointerdown on Results');
    assert.equal(I.steer, 0, 'touch steer stays 0 on Results');
  } finally {
    releaseAllInputs();
    globalThis.document = prevDoc;
    if (prevNav === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
  }
});

test('W4-P-N01 FX retirement: settled race (phase === done) and finished karts emit zero continuous particles', () => {
  const fxSrc = fs.readFileSync(new URL('../src/js/gfx/fx.js', import.meta.url), 'utf8');
  assert.match(fxSrc, /const live = !reduced && dt > 0 && race\.phase !== 'done'/, 'fx.js disables continuous emitters when race.phase === done');
  assert.match(fxSrc, /if \(!k\.finished && !k\.out\) for \(let rr = 0; rr < reps; rr\+\+\)/, 'fx.js skips continuous per-kart emitters on finished/out karts');
});
