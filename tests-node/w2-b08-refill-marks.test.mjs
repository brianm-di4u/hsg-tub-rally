import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeWater, stepWater, addWater } from '../src/js/sim/water.js';
import { Geo } from '../src/js/gfx/geom.js';
import { buildProp } from '../src/js/gfx/props.js';
import { circuitRefills } from '../src/js/gfx/trackmesh.js';
import { makeRace, DT } from '../src/js/sim/race.js';
import { stepKart } from '../src/js/sim/kart.js';
import { DEFAULT_KEYS } from '../src/js/ui/input.js';
import '../assets/teach.js';

const loadRaw = (id) => JSON.parse(readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8'));
const loadTrack = (id) => new Track(loadRaw(id));
const PUBLIC = ['bathhouse-row', 'bridge-street', 'goat-rock-gulpha', 'hs-mountain', 'park-avenue', 'sunset-ridge', 'west-mountain', 'whittington-valley'];

function yRange(geo) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < geo.p.length; i += 3) {
    if (geo.p[i] < lo) lo = geo.p[i];
    if (geo.p[i] > hi) hi = geo.p[i];
  }
  return [lo, hi];
}

test('W2-S5-01 sight-refill-mouth & w2s1_water_choice: all 11 ordinary circuit refills enumerated, signed/full-width & wrapped spans match active sim lanes', () => {
  let total = 0, signedN = 0, fullW = 0;
  for (const id of PUBLIC) {
    const tr = loadTrack(id);
    const rfs = circuitRefills(tr);
    total += rfs.length;
    for (const rf of rfs) {
      const { zn, signed, side, spans } = rf;
      assert.ok(spans.length >= 1 && spans.length <= 2);
      if (signed) {
        signedN++;
        assert.ok(side === -1 || side === 1);
        const sMid = zn.s0 <= zn.s1 ? (zn.s0 + zn.s1) / 2 : tr.wrapS(zn.s0 + tr.ds(zn.s0, zn.s1) / 2);
        const dIn = (zn.d0 + zn.d1) / 2;
        const dMiss = side < 0 ? zn.d1 + 1.5 : zn.d0 - 1.5;
        assert.ok(tr.zonesAt(sMid, dIn).includes(zn), `${id} signed refill pays inside d=${dIn}`);
        assert.ok(!tr.zonesAt(sMid, dMiss).includes(zn), `${id} signed refill misses outside d=${dMiss}`);
      } else {
        fullW++;
        assert.equal(side, 0);
        const sMid = (zn.s0 + zn.s1) / 2;
        assert.ok(tr.zonesAt(sMid, -3).includes(zn) && tr.zonesAt(sMid, 0).includes(zn) && tr.zonesAt(sMid, 3).includes(zn), `${id} full-width spans road`);
      }
    }
  }
  assert.equal(total, 11, 'exactly 11 ordinary circuit refill zones across 8 public circuits');
  assert.equal(signedN, 9, '9 signed lane refills');
  assert.equal(fullW, 2, '2 full-width mountain runoff refills (hs-mountain, west-mountain)');
  assert.equal(circuitRefills(loadTrack('hill-wheatley')).length, 0, 'plaza handled separately by arena builder');

  // Sunset Ridge switches right ([108..138], d>0) then left ([462..494], d<0)
  const sr = circuitRefills(loadTrack('sunset-ridge'));
  assert.equal(sr.length, 2);
  assert.equal(sr[0].side, 1);
  assert.equal(sr[1].side, -1);

  // Bridge Street wrapped fountain splits into 2 spans
  const br = circuitRefills(loadTrack('bridge-street'));
  assert.equal(br.length, 2);
  assert.equal(br[0].spans.length, 2, 'Bridge Street wrapped fountain splits at zero for drawing');
  assert.equal(br[0].side, -1);
});

test('W2-S5-01 w2s2-refill-approach: decorative flags replaced by shorter forked pennants; blue feather flag reserved for judges; pailMark bounded', () => {
  // Zero decorative flag props across all baked tracks; Bridge (8) + Whittington (17) use pennant
  const dir = new URL('../data/tracks/', import.meta.url);
  let totalFlags = 0, bridgePennants = 0, whitPennants = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const j = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    const fl = (j.props || []).filter((p) => p.type === 'flag').length;
    const pn = (j.props || []).filter((p) => p.type === 'pennant').length;
    totalFlags += fl;
    if (j.id === 'bridge-street') bridgePennants = pn;
    if (j.id === 'whittington-valley') whitPennants = pn;
  }
  assert.equal(totalFlags, 0, 'no track prop uses decorative judge blue feather flags');
  assert.equal(bridgePennants, 8, 'Bridge Street keeps 8 decorative festival pennants');
  assert.equal(whitPennants, 17, 'Whittington Valley keeps 17 decorative festival pennants');

  const gFlag = new Geo(), gPen = new Geo(), gPail = new Geo();
  buildProp('flag', gFlag, [0, 0, 0], 0, 1);
  buildProp('pennant', gPen, [0, 0, 0], 0, 1);
  buildProp('pailMark', gPail, [0, 0, 0], 0, 1);
  const [, flagTop] = yRange(gFlag);
  const [, penTop] = yRange(gPen);
  const [pailBot, pailTop] = yRange(gPail);
  assert.ok(penTop < flagTop - 1.0, `forked pennant (${penTop.toFixed(2)} m) is distinctly shorter than judge feather (${flagTop.toFixed(2)} m)`);
  assert.ok(pailBot >= -0.01 && pailTop <= 1.45 && pailTop >= 1.25, `pailMark height ${pailTop.toFixed(2)} m stays low and grounded`);
  assert.ok(gPail.count > 100 && gPen.count > 20, 'both pennant and pailMark emit valid geometry');
});

test('W2-S5-01 gauge acknowledgement: water.refillFx distinguishes positive refill/ford gain from ambient crowd water and full-tub no-ops', () => {
  const w = makeWater(42);
  w.gal = 12;
  // Ambient crowd water adds gallons but must NOT raise refillFx
  const cg = addWater(w, 0.3 * DT, 'crowd');
  assert.ok(cg > 0);
  assert.equal(w.refillFx, 0, 'crowd trickle leaves refillFx at 0');

  // Active refill/ford gain raises refillFx promptly
  const rg = addWater(w, 9 * DT, 'refill');
  assert.ok(rg > 0);
  assert.ok(w.refillFx > 0.4, `positive refill raises refillFx (${w.refillFx.toFixed(2)})`);

  // Decays smoothly back to 0 within 1 second after leaving zone
  const stats = { slosh: 1, rim: 1, spill: 1 };
  for (let i = 0; i < 60; i++) stepWater(w, 0, 0, stats, DT);
  assert.equal(w.refillFx, 0, 'refillFx decays cleanly back to 0');

  // Ford gain also raises refillFx
  const fg = addWater(w, 9 * DT, 'ford');
  assert.ok(fg > 0 && w.refillFx > 0.4);

  // Full tub receives g === 0 -> refillFx stays 0
  w.gal = w.cap; w.refillFx = 0;
  const fullG = addWater(w, 9 * DT, 'refill');
  assert.equal(fullG, 0);
  assert.equal(w.refillFx, 0, 'full tub earns zero refill and zero gauge pulse');
});

test('W2-S5-01 early teach.js refill lesson fires ahead of refill choice with <= 12 words and dismisses on active refill', () => {
  const TEACH = globalThis.TR_TEACH;
  const line = TEACH.say('refill', 'keyboard', false, DEFAULT_KEYS);
  assert.ok(line.trim().split(/\s+/).length <= 12 && /^[A-Z]/.test(line) && /\.$/.test(line), `valid refill tip: ${line}`);

  // Minimal DOM stub for tipStart/tipStep
  const btn = { textContent: '', addEventListener() {} };
  const span = { textContent: '', addEventListener() {} };
  const el = {
    className: '', hidden: true, isConnected: true,
    set innerHTML(_) {},
    get firstChild() { return span; },
    get lastChild() { return btn; },
  };
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: () => el };
  try {
    const sr = { textContent: '' };
    const h = { root: { appendChild() {} }, el: { sr } };
    const tr = loadTrack('bathhouse-row');
    const r = makeRace(tr, { player: 'engine-six', count: 1, classId: 'soak', seed: 1, noItems: true });
    r.phase = 'race'; r.time = 15;
    const k = r.karts[0];
    k.vf = 10; k.water.gal = 12;

    TEACH.tipStart(h, () => {});
    // Advance past goal tip (goal dismisses when race.time > 0.3 && vf > 5)
    k.s = 100;
    for (let i = 0; i < 65; i++) TEACH.tipStep({ race: r, track: tr, me: k, steer: 0, hop: false, brake: false, dev: 'keyboard', auto: false, binds: DEFAULT_KEYS, lefty: false });
    assert.notEqual(TEACH.tipState().tip, 'refill', 'far from Display Spring (s=100) refill tip does not fire');

    // Approach Display Spring (s0=521.4) at s=470 (51 m ahead -> choice still open)
    k.s = 470;
    TEACH.tipStep({ race: r, track: tr, me: k, steer: 0, hop: false, brake: false, dev: 'keyboard', auto: false, binds: DEFAULT_KEYS, lefty: false });
    assert.equal(TEACH.tipState().tip, 'refill', 'refill lesson fires ~51 m ahead of Display Spring while lane choice remains');

    // Entering Display Spring triggers positive refillFx -> dismisses tip
    k.water.refillFx = 0.6;
    TEACH.tipStep({ race: r, track: tr, me: k, steer: 0, hop: false, brake: false, dev: 'keyboard', auto: false, binds: DEFAULT_KEYS, lefty: false });
    assert.equal(TEACH.tipState().tip, null, 'active refill gain dismisses the refill lesson');
    TEACH.tipStop();
  } finally {
    globalThis.document = prevDoc;
  }
});
