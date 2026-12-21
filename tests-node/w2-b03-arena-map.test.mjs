import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { stepRace, DT } from '../src/js/sim/race.js';
import { Hud } from '../src/js/ui/hud.js';

const loadTrack = (id) => new Track(JSON.parse(readFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), 'utf8')));
const plaza = loadTrack('hill-wheatley');
const row = loadTrack('bathhouse-row');

function makeStubDom() {
  const ops = [];
  const makeCtx = (label) => ({
    lineJoin: 'miter', lineCap: 'butt', lineWidth: 1, fillStyle: '', strokeStyle: '',
    save() { ops.push([label, 'save']); },
    restore() { ops.push([label, 'restore']); },
    translate(x, y) { ops.push([label, 'translate', x, y]); },
    rotate(a) { ops.push([label, 'rotate', a]); },
    beginPath() {}, closePath() {},
    moveTo() {}, lineTo() {}, arc(x, y, r) { ops.push([label, 'arc', x, y, r, this.fillStyle]); },
    fillRect(x, y, w, h) { ops.push([label, 'fillRect', x, y, w, h, this.fillStyle]); },
    strokeRect() {}, clearRect() {},
    drawImage() { ops.push([label, 'drawImage']); },
    fill(rule) { ops.push([label, 'fill', this.fillStyle, rule || 'nonzero']); },
    stroke() { ops.push([label, 'stroke', this.strokeStyle, this.lineWidth]); },
    setLineDash() {},
  });
  const makeCanvas = (label) => {
    const ctx = makeCtx(label);
    return {
      width: 150, height: 150, hidden: false, style: {}, dataset: {},
      getContext: () => ctx,
      setAttribute() {}, getAttribute: () => '',
      classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    };
  };
  const mapEl = makeCanvas('live');
  const dummy = () => ({
    textContent: '', hidden: false, disabled: false, style: {}, dataset: {}, width: 150, height: 150,
    parentNode: { classList: { toggle() {} } },
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => '', querySelector: () => dummy(),
    getContext: () => makeCtx('other'),
  });
  const root = {
    innerHTML: '',
    classList: { toggle() {}, add() {}, remove() {} },
    querySelector: (sel) => (sel === '.hud-map' ? mapEl : dummy()),
  };
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => (tag === 'canvas' ? makeCanvas('cache') : dummy()),
    getElementById: () => dummy(),
  };
  return {
    root, ops,
    restore() { globalThis.document = prevDoc; },
  };
}

test('W2-P-N01 plaza_map_envelope: all 63x25 legal positions and straight launch to tick 360 stay inside 150x150 with >=9px glyph clearance, distinct inner/outer, OUT excluded, circuit start restored', () => {
  const dom = makeStubDom();
  try {
    const hud = new Hud(dom.root);
    hud.setTrack(plaza);
    assert.equal(hud.mapMeta.arena, true, 'arena projection mode active');
    assert.ok(hud.mapMeta.k > 1.7 && hud.mapMeta.k < 2.0, `arena scale ~1.85 px/m (got ${hud.mapMeta.k.toFixed(4)})`);

    // No red start square in arena mapCache
    const cacheRed = dom.ops.filter(([lbl, op, , , , , fill]) => lbl === 'cache' && op === 'fillRect' && fill === '#C8322A');
    assert.equal(cacheRed.length, 0, 'no red race start square in arena map');

    // Sweep all 63 stations x 25 offsets from -limL through +limR in both normal and mirrored orientations
    for (const mirror of [false, true]) {
      hud.setMirror(mirror);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      let minRadialSep = Infinity;
      for (let i = 0; i < plaza.n; i++) {
        const s = i * plaza.step;
        const c = plaza.at(s);
        for (let m = 0; m < 25; m++) {
          const d = -c.limL + ((c.limL + c.limR) * m) / 24;
          const p = plaza.point(s, d);
          const [mx, my] = hud.mapT(p.x, p.z);
          if (mx < minX) minX = mx; if (mx > maxX) maxX = mx;
          if (my < minY) minY = my; if (my > maxY) maxY = my;
        }
        const pIn = plaza.point(s, -9), pOut = plaza.point(s, 11);
        const [ix, iy] = hud.mapT(pIn.x, pIn.z), [ox, oy] = hud.mapT(pOut.x, pOut.z);
        const sep = Math.hypot(ox - ix, oy - iy);
        if (sep < minRadialSep) minRadialSep = sep;
      }
      // Arrow half-radius with 2px round stroke is <= 9.5px; pad=12 guarantees >= 11.5px clearance everywhere
      assert.ok(minX >= 11.5 && maxX <= 138.5 && minY >= 11.5 && maxY <= 138.5,
        `mirror=${mirror} extrema [${minX.toFixed(2)}, ${maxX.toFixed(2)}] x [${minY.toFixed(2)}, ${maxY.toFixed(2)}] must stay inside [11.5, 138.5]`);
      assert.ok(minRadialSep >= 30, `mirror=${mirror} inner (-9) vs outer (+11) separation ${minRadialSep.toFixed(2)}px must stay distinct`);
    }
    hud.setMirror(false);

    // Exact prosecutor repro: Engine Six, Soak, seed 42, straight launch from SCRUB through tick 360
    const race = makeBattle(plaza, { human: 'engine-six', classId: 'soak', seed: 42 });
    const me = race.karts[race.player];
    let launchMinX = Infinity, launchMaxX = -Infinity, launchMinY = Infinity, launchMaxY = -Infinity;
    for (let tick = 1; tick <= 360; tick++) {
      const inputs = [];
      inputs[race.player] = race.phase === 'race' ? { push: 1, steer: 0, brake: false, hop: false } : { push: 0, steer: 0, brake: false, hop: false };
      stepRace(race, plaza, inputs, DT);
      const [mx, my] = hud.mapT(me.x, me.z);
      if (mx < launchMinX) launchMinX = mx; if (mx > launchMaxX) launchMaxX = mx;
      if (my < launchMinY) launchMinY = my; if (my > launchMaxY) launchMaxY = my;
    }
    assert.ok(launchMinX >= 11.5 && launchMaxX <= 138.5 && launchMinY >= 11.5 && launchMaxY <= 138.5,
      `straight launch arrow center stayed inside [11.5, 138.5]: x=[${launchMinX.toFixed(2)}, ${launchMaxX.toFixed(2)}] y=[${launchMinY.toFixed(2)}, ${launchMaxY.toFixed(2)}]`);

    // OUT rival exclusion: eliminate rival 0 and confirm only active rivals draw dots
    dom.ops.length = 0;
    race.karts[0].out = true;
    hud.drawMap(race, me);
    const drawnDots = dom.ops.filter(([lbl, op, , , r]) => lbl === 'live' && op === 'arc' && r === 4);
    const activeRivals = race.karts.filter((k) => k !== me && !k.out).length;
    assert.equal(drawnDots.length, activeRivals, 'OUT rival excluded from live map dots');

    // Return to Quick Race circuit: circuit map + red start square return
    dom.ops.length = 0;
    hud.setTrack(row);
    assert.equal(hud.mapMeta.arena, false, 'circuit projection restored');
    const rowRed = dom.ops.filter(([lbl, op, , , , , fill]) => lbl === 'cache' && op === 'fillRect' && fill === '#C8322A');
    assert.equal(rowRed.length, 1, 'circuit red start square restored on Bathhouse Row');
  } finally {
    dom.restore();
  }
});
