// W4-B01 (W2-S2-08 / w2s2-bubble-value): Node unit checks for stepped PROC.bubble() value architecture
// (daylight & Park Ave dusk luminance under 2-value >=128 cut) and unchanged pickup collection bounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PROC } from '../src/js/gfx/textures.js';
import { Track } from '../src/js/sim/track.js';
import { makeRace, DT } from '../src/js/sim/race.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { stepItems } from '../src/js/sim/items.js';

function parseHex(h) {
  if (!h || h[0] !== '#') return [0, 0, 0, 0];
  const s = h.length === 4 ? h.slice(1).split('').map((c) => c + c).join('') : h.slice(1);
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), 255];
}

function rasterizeProcBubble() {
  const prevDoc = globalThis.document;
  let buf = null, W = 0, H = 0;
  globalThis.document = {
    createElement() {
      const c = {
        _w: 0, _h: 0,
        get width() { return this._w; },
        set width(v) { this._w = W = v; buf = new Uint8ClampedArray(W * H * 4); },
        get height() { return this._h; },
        set height(v) { this._h = H = v; buf = new Uint8ClampedArray(W * H * 4); },
        getContext() {
          return {
            fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1,
            fillRect(x, y, w, h) {
              const [r, g, b, a] = parseHex(this.fillStyle);
              for (let yy = Math.max(0, Math.floor(y)); yy < Math.min(H, Math.ceil(y + h)); yy++) {
                for (let xx = Math.max(0, Math.floor(x)); xx < Math.min(W, Math.ceil(x + w)); xx++) {
                  const o = (yy * W + xx) * 4;
                  buf[o] = r; buf[o + 1] = g; buf[o + 2] = b; buf[o + 3] = a;
                }
              }
            },
            beginPath() {}, arc() {}, fill() {}, stroke() {}, strokeRect() {},
            createRadialGradient() { return { addColorStop() {} }; },
          };
        },
      };
      return c;
    },
  };
  try {
    PROC.bubble();
    return { W, H, buf };
  } finally {
    globalThis.document = prevDoc;
  }
}

test('W2-S2-08: PROC.bubble renders stepped dark outer rim, dark lower crescent, clear <128 aqua core, and sharp upper glint in daylight & dusk two-value cuts', () => {
  const { W, H, buf } = rasterizeProcBubble();
  assert.equal(W, 64, 'bubble width 64');
  assert.equal(H, 64, 'bubble height 64');

  const measure = (scale) => {
    let opaque = 0, dark55 = 0, mid = 0, bright235 = 0;
    let light128 = 0, lowerN = 0, lowerDark128 = 0, upperN = 0, upperLight128 = 0;
    let coreN = 0, coreDark128 = 0, rimN = 0, rimDark55 = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (buf[o + 3] < 51) continue;
        opaque++;
        const lum = (299 * buf[o] * scale + 587 * buf[o + 1] * scale + 114 * buf[o + 2] * scale) / 1000;
        if (lum < 55) dark55++; else if (lum > 235) bright235++; else mid++;
        if (lum >= 128) light128++;
        if (y >= 32) { lowerN++; if (lum < 128) lowerDark128++; }
        else { upperN++; if (lum >= 128) upperLight128++; }
        const rr = Math.hypot(x - 31.5, y - 31.5);
        if (rr <= 14) { coreN++; if (lum < 128) coreDark128++; }
        if (rr >= 26.2 && rr <= 29.5) { rimN++; if (lum < 55) rimDark55++; }
      }
    }
    return {
      opaque, dark55, mid, bright235,
      lightPct: (light128 / opaque) * 100,
      lowerDarkPct: (lowerDark128 / lowerN) * 100,
      upperLightPct: (upperLight128 / upperN) * 100,
      coreDarkPct: (coreDark128 / coreN) * 100,
      rimDarkPct: (rimDark55 / Math.max(1, rimN)) * 100,
    };
  };

  const day = measure(1.0);
  const dusk = measure(0.867); // Park Ave dusk lightTint
  assert.ok(day.opaque > 2400, `stepped circular silhouette populated (${day.opaque} px)`);
  assert.ok(day.dark55 >= 900 && day.mid >= 900 && day.bright235 >= 250, `day 3-value bands present: ${JSON.stringify(day)}`);
  assert.ok(day.rimDarkPct >= 95, `complete dark outer rim (${day.rimDarkPct.toFixed(1)}%)`);
  for (const [label, m] of [['day', day], ['dusk', dusk]]) {
    assert.ok(m.lightPct >= 12 && m.lightPct <= 35, `${label} light share ${m.lightPct.toFixed(1)}% avoids uniform white disk`);
    assert.ok(m.lowerDarkPct >= 90, `${label} lower half stays dark (${m.lowerDarkPct.toFixed(1)}%)`);
    assert.ok(m.upperLightPct >= 20, `${label} upper half keeps bright rim & glint (${m.upperLightPct.toFixed(1)}%)`);
    assert.ok(m.coreDarkPct >= 75, `${label} inner aqua mass stays <128 so glint separates (${m.coreDarkPct.toFixed(1)}%)`);
  }
});

test('W2-S2-08: pickup collection bounds (1.9 m) stay unchanged — empty slot consumes, full slot passes without consuming', () => {
  const hw = new Track(JSON.parse(fs.readFileSync(new URL('../data/tracks/hill-wheatley.json', import.meta.url), 'utf8')));
  const battle = makeBattle(hw, { human: 'engine-six', classId: 'soak', seed: 7 });
  battle.phase = 'race';
  const me = battle.karts[battle.player];
  const b0 = battle.items.bubbles[0];

  // Just outside 1.9 m bound (1.98 m) -> does NOT collect
  me.held = null; me.heldN = 0; b0.on = true;
  Object.assign(me, { x: b0.x + 1.98, y: b0.y, z: b0.z, state: 'run' });
  stepItems(battle, hw, [{}], DT);
  assert.equal(b0.on, true, '1.98 m stays outside 1.9 m collection radius');
  assert.equal(me.held, null);

  // Inside 1.9 m bound (1.82 m) with empty slot -> consumes & grants item
  Object.assign(me, { x: b0.x + 1.82, y: b0.y, z: b0.z });
  stepItems(battle, hw, [{}], DT);
  assert.equal(b0.on, false, '1.82 m inside 1.9 m radius consumes bubble when empty');
  assert.ok(!!me.held, `granted item ${me.held}`);

  // Full slot right on top of next bubble (0 m) -> does NOT consume
  const b1 = battle.items.bubbles[1];
  const prevHeld = me.held;
  b1.on = true;
  Object.assign(me, { x: b1.x, y: b1.y, z: b1.z });
  stepItems(battle, hw, [{}], DT);
  assert.equal(b1.on, true, 'full-slot pass leaves bubble active');
  assert.equal(me.held, prevHeld, 'held item preserved');

  // Verify Park Ave circuit keeps all 16 bubbles across 4 rows
  const pa = new Track(JSON.parse(fs.readFileSync(new URL('../data/tracks/park-avenue.json', import.meta.url), 'utf8')));
  const paRace = makeRace(pa, { player: 'engine-six', count: 1, classId: 'soak', seed: 42 });
  assert.equal(paRace.items.bubbles.length, 16, 'Park Ave retains 16 pickup bubbles across 4 rows');
});
