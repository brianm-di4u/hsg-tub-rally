import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { makeKart, stepKart } from '../src/js/sim/kart.js';
import { assistSteer } from '../src/js/sim/ai.js';
import { hashRace } from '../src/js/hooks.js';

const tr = new Track(JSON.parse(readFileSync(new URL('../data/tracks/bathhouse-row.json', import.meta.url))));

function freshKart(vf = 12, s = 20) {
  const c = tr.at(s), p = tr.point(s, 0);
  const k = makeKart(0, 'engine-six', 'soak', { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(c.tx, c.tz), s }, { human: true });
  k.vf = vf;
  return k;
}

test('W4-S2-02: reversing into Hop commits the new decisive human direction immediately, both ways and with Mirror', () => {
  for (const mirror of [false, true]) {
    const xform = (vis) => (mirror ? -vis : vis);
    for (const [visInit, visRev] of [[1, -1], [-1, 1], [1, -0.35], [-1, 0.35]]) {
      const k = freshKart(12);
      const simInit = xform(visInit), simRev = xform(visRev);
      for (let i = 0; i < 4; i++) {
        stepKart(k, { steer: simInit, push: 1, brake: false, hop: false, asked: true }, tr, DT);
      }
      assert.equal(Math.sign(k.steer), Math.sign(simInit), 'smoothed steer built in initial direction');
      assert.ok(Math.abs(k.steer) > 0.5, `smoothed steer > 0.5 (${k.steer.toFixed(4)})`);

      // Tick 5: reverse direction + Hop
      stepKart(k, { steer: simRev, push: 1, brake: false, hop: true, asked: true }, tr, DT);
      assert.equal(k.air, true, 'first eligible hop launches into air');
      assert.equal(k.drift, Math.sign(simRev), `mirror=${mirror} vis=${visInit}->${visRev} commits sim drift ${Math.sign(simRev)} (got ${k.drift}, smoothed k.steer=${k.steer.toFixed(4)})`);
      // Ordinary steering remains smoothed on tick 5 (did not teleport to simRev)
      assert.ok(Math.abs(k.steer - simRev) > 0.5, `ordinary steering stays smooth (${k.steer.toFixed(4)} vs ${simRev})`);

      // 8 more ticks holding reversed direction + Hop: drift stays committed to new direction
      for (let i = 0; i < 8; i++) {
        stepKart(k, { steer: simRev, push: 1, brake: false, hop: true, asked: true }, tr, DT);
      }
      assert.equal(k.drift, Math.sign(simRev), 'drift stays locked in reversed direction 8 ticks later');
      assert.equal(Math.sign(k.steer), Math.sign(simRev), 'smoothed steer catches up to reversed direction');
    }
  }
});

test('W4-S2-02: neutral start from rest and pre-assist neutral steering do not commit drift', () => {
  // Neutral from rest
  const kRest = freshKart(0);
  stepKart(kRest, { steer: 0, push: 1, brake: false, hop: true, asked: true }, tr, DT);
  assert.equal(kRest.air, true, 'hops from rest');
  assert.equal(kRest.drift, 0, 'neutral start from rest has no drift');

  // Neutral at 12 m/s with steerAssist ON on a bend where assist nudges inp.steer > 0.25
  let curveS = 0;
  for (let s = 0; s < tr.length; s += 4) {
    const kProbe = freshKart(12, s);
    kProbe.yaw += 0.35; // off-heading so steerAssist produces a strong (>0.25) nudge
    const probeInp = assistSteer(tr, kProbe, { steer: 0, push: 1, brake: false, hop: true, asked: true }, true);
    if (Math.abs(probeInp.steer) > 0.26) { curveS = s; break; }
  }
  const kAssist = freshKart(12, curveS);
  kAssist.yaw += 0.35;
  const assisted = assistSteer(tr, kAssist, { steer: 0, push: 1, brake: false, hop: true, asked: true }, true);
  assert.ok(Math.abs(assisted.steer) > 0.25, `assist nudged steer to ${assisted.steer.toFixed(3)}`);
  assert.equal(assisted.rawSteer, 0, 'assistSteer preserves pre-assist human rawSteer = 0');
  stepKart(kAssist, assisted, tr, DT);
  assert.equal(kAssist.air, true, 'hops cleanly');
  assert.equal(kAssist.drift, 0, 'neutral pre-assist steering does not trigger instant slide from assist nudge');
});

test('W4-S2-02: unasked drivers retain prior smoothed gate and deterministic AI trace', () => {
  // Exact reproduction from wf-4/seat-2.md:9 for unasked path
  const kUnasked = freshKart(12);
  for (let i = 0; i < 4; i++) {
    stepKart(kUnasked, { steer: 1, push: 1, brake: false, hop: false, asked: false }, tr, DT);
  }
  stepKart(kUnasked, { steer: -1, push: 1, brake: false, hop: true, asked: false }, tr, DT);
  assert.ok(kUnasked.steer > 0.25, `residual smoothed steer > 0.25 (${kUnasked.steer.toFixed(4)})`);
  assert.equal(kUnasked.drift, 1, 'unasked path keeps old smoothed-steer gate');

  // Deterministic full AI-only race reproduces bit-for-bit across runs
  const runAI = () => {
    const r = makeRace(tr, { seed: 42, classId: 'soak', player: 'engine-six', laps: 1, autoplay: true });
    for (let i = 0; i < 600; i++) stepRace(r, tr, [], DT);
    return hashRace(r);
  };
  assert.equal(runAI(), runAI(), 'deterministic AI-only trace stays stable');
});
